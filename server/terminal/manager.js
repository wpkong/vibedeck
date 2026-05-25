// TerminalManager: persistent PTY sessions.
//
// A TermSession is the server-side container for one terminal. It owns:
//   - a node-pty IPty instance (the actual shell process)
//   - an outputBuffer of recent PTY output chunks (for reconnect replay)
//   - the set of currently-attached WebSocket sinks (broadcast targets)
//
// Frontends address TermSessions by `termId` (uuid v4). Multiple browser
// tabs can attach to the same TermSession and share the I/O stream.
//
// Lifecycle:
//   created  → PTY spawned, buffer starts filling
//   attached → sinks added, buffer replayed to new client
//   idle     → no attached sinks, but PTY keeps running
//   gc'd     → PTY killed, session removed from map and disk
//
// Persistence: metadata (id, projectId, cols, rows, pid, timestamps) is
// stored in ~/.vibedeck/terminals.json so that page-refresh reconnect works.
// PTY output is NOT persisted — only the in-memory buffer is replayed.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node-pty';
import os from 'node:os';
import { getProject } from '../config.js';
import { loadTermSessions, saveTermSessions } from './store.js';
import { info, warn, debug } from '../util/logger.js';

const MAX_BUFFER_CHARS = 200_000;

const DEFAULT_SHELL = os.platform() === 'win32'
  ? 'powershell.exe'
  : (process.env.SHELL || '/bin/bash');

// ---- TermSession -----------------------------------------------------------

export class TermSession {
  constructor({ id, projectId, cols = 80, rows = 24, createdAt = Date.now(), lastActiveAt = Date.now(), pid = null }) {
    this.id = id;
    this.projectId = projectId;
    this.cols = cols;
    this.rows = rows;
    this.createdAt = createdAt;
    this.lastActiveAt = lastActiveAt;
    this.pid = pid;

    /** @type {import('node-pty').IPty | null} */
    this.ptyProcess = null;
    /** @type {{data:string}[]} */
    this.outputBuffer = [];
    this._bufferChars = 0;
    /** @type {Set<function>} */
    this.sinks = new Set();
    this._exited = false;
    this._exitCode = null;
    this._exitSignal = null;
  }

  /** Spawn the PTY. Called once, either at creation time or on first attach
   *  after hydration (if the old PTY died). */
  spawn() {
    if (this.ptyProcess) return; // already running

    const project = getProject(this.projectId);
    if (!project) throw new Error(`project ${this.projectId} not found`);

    const cwd = project.path;

    this.ptyProcess = spawn(DEFAULT_SHELL, [], {
      name: 'xterm-256color',
      cols: this.cols,
      rows: this.rows,
      cwd,
      env: Object.assign({}, process.env, {
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
      }),
    });

    this.pid = this.ptyProcess.pid;
    this._exited = false;
    this._exitCode = null;
    this._exitSignal = null;

    info('terminal', 'pty spawned', { termId: this.id, pid: this.pid, cwd, cols: this.cols, rows: this.rows });

    this.ptyProcess.onData((data) => {
      this.outputBuffer.push({ data });
      this._bufferChars += data.length;
      // Trim head when buffer exceeds limit
      while (this._bufferChars > MAX_BUFFER_CHARS && this.outputBuffer.length > 1) {
        const removed = this.outputBuffer.shift();
        this._bufferChars -= removed.data.length;
      }
      // Broadcast to all attached sinks
      for (const sink of this.sinks) {
        try { sink({ type: 'term_data', termId: this.id, data }); } catch {}
      }
    });

    this.ptyProcess.onExit(({ exitCode, signal }) => {
      this._exited = true;
      this._exitCode = exitCode;
      this._exitSignal = signal || null;
      info('terminal', 'pty exited', { termId: this.id, pid: this.pid, exitCode, signal });
      for (const sink of this.sinks) {
        try { sink({ type: 'term_exit', termId: this.id, exitCode, signal: signal || undefined }); } catch {}
      }
      this.ptyProcess = null;
    });

    _scheduleSave();
  }

  /** Write input to the PTY. */
  write(data) {
    if (!this.ptyProcess || this._exited) return;
    try { this.ptyProcess.write(data); } catch {}
  }

  /** Resize the PTY. */
  resize(cols, rows) {
    if (cols) this.cols = cols;
    if (rows) this.rows = rows;
    if (!this.ptyProcess || this._exited) return;
    try { this.ptyProcess.resize(this.cols, this.rows); } catch {}
    _scheduleSave();
  }

  /** Attach a WebSocket sink. Replays the output buffer so the new client
   *  sees current terminal state. */
  attach(sink) {
    this.sinks.add(sink);

    // Replay buffered output in chunks (4KB each) to avoid huge messages
    const CHUNK = 4096;
    let buf = '';
    for (const chunk of this.outputBuffer) {
      buf += chunk.data;
      while (buf.length >= CHUNK) {
        try { sink({ type: 'term_data', termId: this.id, data: buf.slice(0, CHUNK) }); } catch {}
        buf = buf.slice(CHUNK);
      }
    }
    if (buf.length > 0) {
      try { sink({ type: 'term_data', termId: this.id, data: buf }); } catch {}
    }

    // If the PTY already exited, notify the new client
    if (this._exited) {
      try { sink({ type: 'term_exit', termId: this.id, exitCode: this._exitCode, signal: this._exitSignal || undefined }); } catch {}
    }

    debug('terminal', 'sink attached', { termId: this.id, sinks: this.sinks.size });
  }

  /** Detach a sink. Terminals are never auto-GC'd — only explicit tab close
   *  (via DELETE /api/terminals/:id) destroys a session. */
  detach(sink) {
    this.sinks.delete(sink);
    debug('terminal', 'sink detached', { termId: this.id, sinks: this.sinks.size });
  }

  /** Kill the PTY and clean up. */
  destroy() {
    if (this.ptyProcess) {
      try { this.ptyProcess.kill(); } catch {}
      this.ptyProcess = null;
    }
    // Notify sinks
    for (const sink of this.sinks) {
      try { sink({ type: 'term_exit', termId: this.id, exitCode: -1, signal: 'SIGTERM' }); } catch {}
    }
    this.sinks.clear();
    this.outputBuffer = [];
    this._bufferChars = 0;
    this._exited = true;
    info('terminal', 'session destroyed', { termId: this.id });
  }

  /** Check if the PTY process is still alive. */
  isAlive() {
    if (!this.pid) return false;
    if (this._exited) return false;
    try {
      // Signal 0 is a null signal — just checks if the process exists
      process.kill(this.pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  /** Snapshot for persistence (metadata only, no buffer). */
  snapshot() {
    return {
      id: this.id,
      projectId: this.projectId,
      cols: this.cols,
      rows: this.rows,
      pid: this.pid,
      createdAt: this.createdAt,
      lastActiveAt: this.lastActiveAt,
    };
  }

}

// ---- TerminalManager -------------------------------------------------------

/** @type {Map<string, TermSession>} */
const sessions = new Map();

/** Resolver for project records (set by server/index.js). */
let _projectResolver = null;
export function setTermProjectResolver(fn) { _projectResolver = fn; }

export function createTermSession({ projectId, cols = 80, rows = 24 }) {
  const id = randomUUID();
  const session = new TermSession({ id, projectId, cols, rows });
  session.spawn(); // immediately start the PTY
  sessions.set(id, session);
  _scheduleSave();
  info('terminal', 'session created', { termId: id, projectId, cols, rows });
  return session;
}

export function getTermSession(id) {
  return sessions.get(id) || null;
}

export function deleteTermSession(id) {
  const session = sessions.get(id);
  if (!session) return false;
  session.destroy();
  sessions.delete(id);
  _scheduleSave();
  return true;
}

/** List all active TermSessions for a given project. */
export function listTermSessions(projectId) {
  const result = [];
  for (const s of sessions.values()) {
    if (s.projectId === projectId) {
      result.push({
        id: s.id,
        projectId: s.projectId,
        cols: s.cols,
        rows: s.rows,
        pid: s.pid,
        alive: s.isAlive(),
        createdAt: s.createdAt,
        lastActiveAt: s.lastActiveAt,
        attachedClients: s.sinks.size,
      });
    }
  }
  return result;
}

/** Hydrate TermSessions from disk on server startup.
 *  PTY processes don't survive server restart, so hydrated sessions are
 *  "dead" shells — they show up in the list but need a re-spawn when
 *  a client attaches. Return count of hydrated sessions. */
export function hydrateTermSessions() {
  const snapshots = loadTermSessions();
  let count = 0;
  for (const snap of snapshots) {
    if (sessions.has(snap.id)) continue;
    const session = new TermSession({
      id: snap.id,
      projectId: snap.projectId,
      cols: snap.cols || 80,
      rows: snap.rows || 24,
      createdAt: snap.createdAt,
      lastActiveAt: snap.lastActiveAt,
      pid: snap.pid,
    });
    // Check if the old PTY is still alive (unlikely after restart, but possible
    // if the server was SIGKILL'd and the child wasn't reaped).
    if (snap.pid && session.isAlive()) {
      // We can't reattach to a PTY we didn't spawn, but we track it as alive.
      // The session won't be functional — mark it as dead so clients know.
      session._exited = true;
      session._exitCode = null;
    } else {
      session._exited = true;
      session._exitCode = null;
    }
    sessions.set(session.id, session);
    count++;
  }
  if (count > 0) info('terminal', 'hydrated sessions from disk', { count });
  return count;
}

// ---- persistence -----------------------------------------------------------

let saveTimer = null;
let pendingSnapshots = null;

function _scheduleSave() {
  pendingSnapshots = [...sessions.values()].map(s => s.snapshot());
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const snap = pendingSnapshots;
    pendingSnapshots = null;
    if (!snap) return;
    try { saveTermSessions(snap); } catch (e) {
      console.error('[vibe] failed to save terminals.json:', e.message);
    }
  }, 500);
}

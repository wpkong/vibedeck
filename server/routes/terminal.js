// Terminal WebSocket bridge — multi-tab, persistent PTY sessions.
//
// Each WebSocket connection can attach to one TermSession at a time.
// TermSessions outlive individual WebSocket connections; multiple viewers
// can attach to the same session and share the I/O stream.
//
// Protocol:
//
//   Client → Server:
//     { type: 'term_create', projectId, cols?, rows? }
//         Create a new TermSession (spawns PTY), then attach.
//     { type: 'term_attach',  termId }
//         Attach to an existing TermSession.
//     { type: 'term_detach' }
//         Detach without closing socket.
//     { type: 'term_input',   data: string }
//     { type: 'term_resize',  cols: number, rows: number }
//     { type: 'ping' }
//
//   Server → Client:
//     { type: 'hello' }
//     { type: 'term_attached', termId, pid, cols, rows, alive }
//         Sent after create or attach. alive=false means the PTY has exited
//         and the client should show a "dead" terminal.
//     { type: 'term_data',     termId, data: string }
//     { type: 'term_exit',     termId, exitCode, signal? }
//     { type: 'term_detached', termId }
//     { type: 'pong' }
//     { type: 'error',         message: string }
//
import { WebSocketServer } from 'ws';
import {
  createTermSession,
  getTermSession,
} from '../terminal/manager.js';
import { info, warn } from '../util/logger.js';

// Type-only reference — used for JSDoc.
import { TermSession } from '../terminal/manager.js';

export function attachTerminalWS(server, opts = {}) {
  const wss = new WebSocketServer({ noServer: true });
  const path = opts.path || '/ws/term';

  if (server) {
    server.on('upgrade', (request, socket, head) => {
      if (request.url === path || request.url.startsWith(path + '?')) {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    });
  }

  wss.on('connection', (ws) => {
    /** @type {TermSession | null} */
    let session = null;
    let sink = null;
    const clientId = `term_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    function safeSend(payload) {
      if (ws.readyState !== ws.OPEN) return;
      try { ws.send(JSON.stringify(payload)); } catch {}
    }

    function attachTo(s) {
      detachFrom();
      session = s;
      sink = (evt) => safeSend(evt);
      s.attach(sink);
      safeSend({
        type: 'term_attached',
        termId: s.id,
        pid: s.pid,
        cols: s.cols,
        rows: s.rows,
        alive: s.isAlive() && !s._exited,
      });
      info('terminal-ws', 'attached to session', { clientId, termId: s.id, sinks: s.sinks.size });
    }

    function detachFrom() {
      if (!session) return;
      const detachedId = session.id;
      if (sink) {
        try { session.detach(sink); } catch {}
      }
      session = null;
      sink = null;
      safeSend({ type: 'term_detached', termId: detachedId });
    }

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }

      if (msg.type === 'ping') {
        safeSend({ type: 'pong' });
        return;
      }

      if (msg.type === 'term_create') {
        const projectId = String(msg.projectId || '');
        const cols = Number(msg.cols) || 80;
        const rows = Number(msg.rows) || 24;

        try {
          const s = createTermSession({ projectId, cols, rows });
          info('terminal-ws', 'session created', { clientId, termId: s.id, projectId });
          attachTo(s);
        } catch (e) {
          warn('terminal-ws', 'create failed', { clientId, error: e.message });
          safeSend({ type: 'error', message: e.message });
        }
        return;
      }

      if (msg.type === 'term_attach') {
        const termId = String(msg.termId || '');
        const s = getTermSession(termId);
        if (!s) {
          safeSend({ type: 'error', message: 'terminal session not found' });
          return;
        }
        // If the session was hydrated from disk and the PTY died, respawn it
        if (!s.ptyProcess && !s._exited) {
          try {
            s.spawn();
          } catch (e) {
            safeSend({ type: 'error', message: `failed to respawn: ${e.message}` });
            return;
          }
        }
        attachTo(s);
        return;
      }

      if (msg.type === 'term_detach') {
        detachFrom();
        return;
      }

      if (!session) {
        safeSend({ type: 'error', message: 'not attached — send term_create or term_attach first' });
        return;
      }

      if (msg.type === 'term_input') {
        session.write(msg.data);
        return;
      }

      if (msg.type === 'term_resize') {
        session.resize(Number(msg.cols) || 80, Number(msg.rows) || 24);
        return;
      }
    });

    ws.on('close', () => {
      if (session && sink) {
        try { session.detach(sink); } catch {}
      }
      info('terminal-ws', 'client disconnected', { clientId, termId: session?.id });
      session = null;
      sink = null;
    });

    safeSend({ type: 'hello' });
  });

  return wss;
}

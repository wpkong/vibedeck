// Terminal session persistence.
//
// TermSession metadata is persisted to ~/.vibedeck/terminals.json so that
// page-refresh reconnect works. Only metadata (id, projectId, cols, rows,
// pid, timestamps) is stored — the PTY process and output buffer are
// in-memory only.
//
// File shape:
//   { terminals: [{ id, projectId, cols, rows, pid, createdAt, lastActiveAt }] }
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const STORE_DIR = path.join(os.homedir(), '.vibedeck');
const STORE_FILE = path.join(STORE_DIR, 'terminals.json');

function ensureDir() {
  if (!fs.existsSync(STORE_DIR)) fs.mkdirSync(STORE_DIR, { recursive: true });
}

export function loadTermSessions() {
  ensureDir();
  if (!fs.existsSync(STORE_FILE)) return [];
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const obj = JSON.parse(raw);
    if (!obj || !Array.isArray(obj.terminals)) return [];
    return obj.terminals;
  } catch (e) {
    const backup = `${STORE_FILE}.corrupted.${Date.now()}`;
    try { fs.renameSync(STORE_FILE, backup); } catch {}
    console.error('[vibe] terminals.json corrupted, backed up to', backup);
    return [];
  }
}

function writeAtomic(data) {
  ensureDir();
  const tmp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ terminals: data }, null, 2));
  fs.renameSync(tmp, STORE_FILE);
}

export function saveTermSessions(snapshots) {
  try {
    writeAtomic(snapshots);
  } catch (e) {
    console.error('[vibe] failed to save terminals.json:', e.message);
  }
}

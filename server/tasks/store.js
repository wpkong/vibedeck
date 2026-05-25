// Task metadata persistence.
//
// Tasks are persisted to ~/.vibedeck/tasks.json so that they survive process
// restarts. Only the *meta* (taskId, projectId, adapterId, sessionId, title,
// timestamps) is stored — the adapter instance and the in-memory eventBuffer
// are reconstructed lazily the next time someone attaches.
//
// File shape:
//   { tasks: [{ id, projectId, adapterId, sessionId, title, permissionMode,
//                createdAt, lastActiveAt }] }
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const STORE_DIR = path.join(os.homedir(), '.vibedeck');
const STORE_FILE = path.join(STORE_DIR, 'tasks.json');

function ensureDir() {
  if (!fs.existsSync(STORE_DIR)) fs.mkdirSync(STORE_DIR, { recursive: true });
}

// Best-effort cleanup of leftover tmp files from crashed writes.
function cleanupTmpFiles() {
  try {
    const files = fs.readdirSync(STORE_DIR);
    for (const f of files) {
      if (f.endsWith('.tmp')) {
        try { fs.unlinkSync(path.join(STORE_DIR, f)); } catch {}
      }
    }
  } catch {}
}
// Run once at module load.
cleanupTmpFiles();

export function loadTaskSnapshots() {
  ensureDir();
  if (!fs.existsSync(STORE_FILE)) return [];
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const obj = JSON.parse(raw);
    if (!obj || !Array.isArray(obj.tasks)) return [];
    return obj.tasks;
  } catch (e) {
    // Corrupted file — back it up so the user can inspect it, then start fresh.
    const backup = `${STORE_FILE}.corrupted.${Date.now()}`;
    try {
      fs.renameSync(STORE_FILE, backup);
      console.error('[vibe] tasks.json corrupted, backed up to', backup);
    } catch {
      // If rename fails, leave it in place and still return empty.
    }
    return [];
  }
}

let saveTimer = null;
let pendingSnapshots = null;

// Coalesce rapid writes (e.g. several events updating lastActiveAt in a single
// turn) into one disk write per ~500 ms.
function writeAtomic(data) {
  ensureDir();
  const tmp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ tasks: data }, null, 2));
  fs.renameSync(tmp, STORE_FILE);
}

export function saveTaskSnapshots(snapshots) {
  pendingSnapshots = snapshots;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const snap = pendingSnapshots;
    pendingSnapshots = null;
    if (!snap) return;
    try {
      writeAtomic(snap);
    } catch (e) {
      console.error('[vibe] failed to save tasks.json:', e.message);
    }
  }, 500);
}

// Synchronous variant for shutdown paths.
export function saveTaskSnapshotsSync(snapshots) {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    pendingSnapshots = null;
  }
  try {
    writeAtomic(snapshots);
  } catch (e) {
    console.error('[vibe] failed to save tasks.json:', e.message);
  }
}

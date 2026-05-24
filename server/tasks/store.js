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

// Migrate leftover state from the previous project name (~/.web-vibe).
// We migrate at the *file* level rather than the directory level so that a
// previous half-migration (e.g. ~/.vibedeck/ created by config.js while a
// later writer dropped tasks.json back into ~/.web-vibe/) can still self-heal.
const OLD_STORE_DIR = path.join(os.homedir(), '.web-vibe');
const OLD_STORE_FILE = path.join(OLD_STORE_DIR, 'tasks.json');
if (fs.existsSync(OLD_STORE_FILE)) {
  try {
    if (!fs.existsSync(STORE_DIR)) fs.mkdirSync(STORE_DIR, { recursive: true });
    if (!fs.existsSync(STORE_FILE)) {
      fs.renameSync(OLD_STORE_FILE, STORE_FILE);
      console.log('[vibe] migrated tasks.json from ~/.web-vibe to ~/.vibedeck');
    } else {
      // Conflict: keep the new file untouched, rename the old one so the user
      // can decide whether to merge by hand. Never silently overwrite.
      const stamped = `${OLD_STORE_FILE}.bak.${Date.now()}`;
      fs.renameSync(OLD_STORE_FILE, stamped);
      console.log(`[vibe] kept ~/.vibedeck/tasks.json; old file moved to ${stamped}`);
    }
  } catch (e) {
    console.error('[vibe] failed to migrate tasks.json:', e.message);
  }
}
// Clean up the old directory if it's empty after the file-level moves above.
if (fs.existsSync(OLD_STORE_DIR)) {
  try {
    const remaining = fs.readdirSync(OLD_STORE_DIR);
    if (remaining.length === 0) {
      fs.rmdirSync(OLD_STORE_DIR);
      console.log('[vibe] removed empty ~/.web-vibe');
    }
  } catch {
    // best effort
  }
}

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

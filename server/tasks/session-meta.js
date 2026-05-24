// Session env meta: maps adapter session IDs to their env preset info.
// Survives task GC so that reopening a cold session from the session list
// can restore environment variables without a hot task in memory.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const META_FILE = path.join(os.homedir(), '.vibedeck', 'session-meta.json');

let cache = null;
let dirty = false;

function load() {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(META_FILE, 'utf8');
    cache = JSON.parse(raw);
  } catch {
    cache = {};
  }
  return cache;
}

function save() {
  if (!dirty) return;
  const dir = path.dirname(META_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(META_FILE + '.tmp', JSON.stringify(cache, null, 2));
  fs.renameSync(META_FILE + '.tmp', META_FILE);
  dirty = false;
}

// Debounced save: flush within 500ms
let _saveTimer = null;
function _scheduleSave() {
  dirty = true;
  if (_saveTimer) return;
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    save();
  }, 500);
}

export function setSessionEnvMeta(adapterId, sessionId, { envPresetName, envVars }) {
  if (!sessionId) return;
  const key = `${adapterId}:${sessionId}`;
  const meta = load();
  meta[key] = { envPresetName, envVars };
  _scheduleSave();
}

export function getSessionEnvMeta(adapterId, sessionId) {
  if (!sessionId) return null;
  return load()[`${adapterId}:${sessionId}`] || null;
}

export function deleteSessionEnvMeta(adapterId, sessionId) {
  if (!sessionId) return;
  const key = `${adapterId}:${sessionId}`;
  const meta = load();
  if (meta[key]) {
    delete meta[key];
    _scheduleSave();
  }
}

// Flush any pending writes (called on graceful shutdown)
export function flushSessionMeta() {
  if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
  save();
}

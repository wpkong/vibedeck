import { state, storageKey } from './core.js';

export function persistFileState() {
  if (state.restoring) return;
  const k = storageKey('openFiles');
  if (!k) return;
  const lite = state.openFiles.map((f) => ({
    key: f.key, kind: f.kind, path: f.path,
    repo: f.repo || '', cached: !!f.cached,
    preview: !!f.preview,
  }));
  try {
    localStorage.setItem(k, JSON.stringify({ openFiles: lite, activeKey: state.activeKey, previewKey: state.previewKey }));
  } catch {}
}

export function persistSessionState() {
  if (state.restoring) return;
  const k = storageKey('sessions');
  if (!k) return;
  const ids = [];
  for (const [id, s] of state.sessions) {
    if (!s.isNew) ids.push(id);
  }
  try {
    localStorage.setItem(k, JSON.stringify({
      taskIds: ids,
      activeTaskId: state.activeSessionId && state.sessions.get(state.activeSessionId) && !state.sessions.get(state.activeSessionId).isNew
        ? state.activeSessionId
        : null,
    }));
  } catch {}
}

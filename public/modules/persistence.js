import { state, storageKey, gitStateKey } from './core.js';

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

export function persistChatState() {
  if (state.restoring) return;
  const k = storageKey('chats');
  if (!k) return;
  const ids = [];
  for (const [id, s] of state.chats) {
    if (!s.isNew) ids.push(id);
  }
  try {
    localStorage.setItem(k, JSON.stringify({
      taskIds: ids,
      activeTaskId: state.activeChatId && state.chats.get(state.activeChatId) && !state.chats.get(state.activeChatId).isNew
        ? state.activeChatId
        : null,
    }));
  } catch {}
}

export function persistGitState() {
  if (state.restoring) return;
  const k = gitStateKey();
  if (!k) return;
  try {
    localStorage.setItem(k, JSON.stringify({
      collapsedRepos: [...state.collapsedRepos],
    }));
  } catch {}
}

export function readGitState() {
  const k = gitStateKey();
  if (!k) return;
  try {
    const raw = localStorage.getItem(k);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed.collapsedRepos && Array.isArray(parsed.collapsedRepos)) {
      state.collapsedRepos = new Set(parsed.collapsedRepos);
    }
  } catch {}
}

export const $  = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// crypto.randomUUID() requires a secure context (HTTPS or localhost).
// When serving over HTTP via LAN IP, we need a manual fallback.
export function generateUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try { return crypto.randomUUID(); } catch {}
  }
  // Manual UUID v4 fallback
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

export const state = {
  projects: [],
  adapters: [],
  current: null,
  adapter: null,
  permission: 'acceptEdits',
  currentAdapter: 'claude',
  // each entry: { key, kind: 'file'|'diff', path, preview?, ... }
  openFiles: [],
  activeKey: null,
  previewKey: null,
  // git
  gitRepos: [],
  gitFileStatus: {},   // path -> 'M'|'A'|'D'|'?'|'R'|'U'
  collapsedRepos: new Set(),  // set of repo paths that are collapsed in the git status view
  // Chats are keyed by *taskId* (uuid v4 issued by the backend TaskManager).
  // The frontend treats the taskId as the only identity it ever sees;
  // adapter sessionId (Claude SDK session_id, Kimi `kimi -r <id>`, ...) is
  // an internal detail kept on the entry for display purposes only.
  // Map<taskId, chatEntry>
  chats: new Map(),
  activeChatId: null,
  // available historical sessions on disk (loaded from /sessions endpoint).
  // Each entry may carry `taskId` if a hot task is already bound to it.
  availableSessions: [],
  sessionOffset: 0,
  sessionHasMore: false,
  sessionLoading: false,
  // thinking: expanded by default; saved in localStorage globally
  thinkingOpen: (() => { try { return localStorage.getItem('vibedeck:thinking-open') !== '0'; } catch { return true; } })(),
  // Environment variable presets
  currentEnvPreset: '',
  envPresets: {},        // id -> { name, vars }
  // restoring flag to prevent persisting during snapshot restore
  restoring: false,
};

export async function api(path, opts = {}) {
  const r = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!r.ok) {
    const text = await r.text();
    let msg;
    try { msg = JSON.parse(text).error; } catch { msg = text; }
    throw new Error(msg || `HTTP ${r.status}`);
  }
  return r.json();
}

export function escapeHtml(s) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(s).replace(/[&<>"']/g, (c) => map[c] || c);
}

export function formatBytes(n) {
  if (n == null) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

// Lazy i18n lookup for modules that cannot import i18n.js eagerly.
function _t(key) {
  if (typeof window !== 'undefined' && window.__vibedeck_i18n_t) {
    return window.__vibedeck_i18n_t(key);
  }
  return key;
}

export function formatRelativeTime(ts) {
  if (!ts) return '';
  if (ts > 1e12) ts = ts / 1000;
  const diff = Date.now() / 1000 - ts;
  if (diff < 60) return _t('justNow');
  if (diff < 3600) return Math.floor(diff / 60) + ' ' + _t('minutesAgo');
  if (diff < 86400) return Math.floor(diff / 3600) + ' ' + _t('hoursAgo');
  if (diff < 604800) return Math.floor(diff / 86400) + ' ' + _t('daysAgo');
  return new Date(ts * 1000).toLocaleDateString();
}

export function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

export function storageKey(suffix) {
  return state.current ? `vibedeck:project:${state.current}:${suffix}` : null;
}

export function gitStateKey() { return storageKey('gitState'); }

export function isAbsolutePath(p) {
  if (!p || typeof p !== 'string') return false;
  return p.startsWith('/') || p.startsWith('~') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');
}

export function getCurrentProjectPath() {
  if (!state.current) return null;
  const proj = state.projects.find((p) => p.id === state.current);
  return proj?.path || null;
}

export function stripTrailingSlash(p) { return p.replace(/[/\\]+$/, ''); }

export function pathStartsWith(p, prefix) {
  const a = stripTrailingSlash(p).replace(/\\/g, '/');
  const b = stripTrailingSlash(prefix).replace(/\\/g, '/');
  if (a === b) return true;
  return a.startsWith(b + '/');
}

export function toRelativePath(p) {
  if (!p || typeof p !== 'string') return p;
  if (!isAbsolutePath(p)) return p; // already relative
  const root = getCurrentProjectPath();
  if (!root) return p;
  if (pathStartsWith(p, root)) {
    const rest = p.slice(root.length).replace(/^[/\\]+/, '');
    return rest || '.';
  }
  return p; // outside the project root
}

export function isInsideCurrentProject(p) {
  if (!p || typeof p !== 'string') return false;
  if (!isAbsolutePath(p)) return true;
  const root = getCurrentProjectPath();
  return root ? pathStartsWith(p, root) : false;
}

export function displayPath(p) {
  if (!p || typeof p !== 'string') return p;
  return toRelativePath(p);
}

export function extOf(p) {
  const m = String(p).match(/\.([a-zA-Z0-9]+)$/);
  return m ? m[1].toLowerCase() : '';
}

export function activeChat() {
  return state.activeChatId ? state.chats.get(state.activeChatId) : null;
}

export function adapterLabel(id) {
  if (id === 'claude') return 'Claude Code';
  if (id === 'deepseek') return 'DeepSeek TUI';
  if (id === 'kimi') return 'Kimi Code';
  if (id === 'codex') return 'Codex';
  return id || '';
}

export function adapterRole(id) {
  if (id === 'claude') return 'Claude';
  if (id === 'deepseek') return 'DeepSeek';
  if (id === 'kimi') return 'Kimi';
  if (id === 'codex') return 'Codex';
  return 'AI';
}

export function adapterBadge(id) {
  if (id === 'claude') return '<span class="adapter-badge claude">C</span>';
  if (id === 'deepseek') return '<span class="adapter-badge deepseek">D</span>';
  if (id === 'kimi') return '<span class="adapter-badge kimi">K</span>';
  if (id === 'codex') return '<span class="adapter-badge codex">X</span>';
  return '';
}

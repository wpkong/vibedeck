import { $, $$, state, activeSession, adapterLabel, clamp } from './core.js';

export function setActive(panel) {
  document.body.dataset.active = panel;
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === panel));
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === panel));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${panel}`));
  closeDrawer();
}

export function setSidePanel(side) {
  $$('.side-tab').forEach((b) => b.classList.toggle('active', b.dataset.side === side));
  $$('.side-panel').forEach((p) => p.classList.toggle('active', p.id === `side-${side}`));
}

export function openDrawer() {
  document.body.dataset.drawer = 'open';
  $('#drawer-backdrop').hidden = false;
}
export function closeDrawer() {
  delete document.body.dataset.drawer;
  $('#drawer-backdrop').hidden = true;
}
export function toggleDrawer() {
  if (document.body.dataset.drawer === 'open') closeDrawer();
  else openDrawer();
}

export function updateTabStatus(sessionId) {
  const s = state.sessions.get(sessionId);
  if (!s) return;
  for (const tab of $$('.chat-tab')) {
    if (tab.dataset.id === sessionId) {
      const dot = tab.querySelector('.tab-status-dot');
      if (!dot) return;
      let cls = '';
      if (s.wsBusy) { cls = 'busy'; }
      else if (s.ws && s.ws.readyState === 1) { cls = 'live'; }
      dot.className = 'tab-status-dot ' + cls;
      // Unread badge
      let badge = tab.querySelector('.tab-unread-badge');
      if (s.unreadCount > 0 && sessionId !== state.activeSessionId) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'tab-unread-badge';
          tab.insertBefore(badge, tab.querySelector('.tab-close'));
        }
        badge.textContent = s.unreadCount > 99 ? '99+' : String(s.unreadCount);
        badge.hidden = false;
      } else if (badge) {
        badge.hidden = true;
      }
      return;
    }
  }
}

export function updateProviderUI() {
  const s = activeSession();
  const label = $('#provider-label');
  if (!label) return;
  if (!s) {
    label.textContent = '';
    label.title = '';
    return;
  }
  const name = adapterLabel(s.adapter || state.currentAdapter);
  label.textContent = name;
  label.title = `当前: ${name}`;
}

export function updateThinkingToggleUI() {
  const btn = $('#btn-thinking-toggle');
  btn.style.opacity = state.thinkingOpen ? '1' : '0.45';
}

// ---- theme toggle ----
const THEME_MODES = ['auto', 'light', 'dark'];
const THEME_STORAGE_KEY = 'web-vibe:theme';
let themeMode = 'auto';
const sysThemeMQ = (typeof window !== 'undefined' && window.matchMedia)
  ? window.matchMedia('(prefers-color-scheme: light)')
  : null;

function isThemeLight(mode) {
  if (mode === 'light') return true;
  if (mode === 'dark') return false;
  return !!(sysThemeMQ && sysThemeMQ.matches);
}

export function applyThemeMode(mode, persist = true) {
  if (!THEME_MODES.includes(mode)) mode = 'auto';
  themeMode = mode;
  document.body.classList.toggle('light', isThemeLight(mode));
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, mode); } catch {}
  }
  // Sync mobile browser chrome bar to the active theme.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isThemeLight(mode) ? '#f8fafc' : '#0d1117');
  updateThemeToggleUI();
  updateThemeModeButtons();
}

export function updateThemeToggleUI() {
  const btn = $('#btn-theme-toggle');
  if (!btn) return;
  const icon = themeMode === 'light' ? '☀️' : themeMode === 'dark' ? '🌙' : '🌓';
  const label =
    themeMode === 'auto' ? '跟随系统' :
    themeMode === 'light' ? '浅色' : '深色';
  btn.textContent = icon;
  btn.title = `主题：${label}（点击切换）`;
  btn.setAttribute('aria-label', `主题：${label}`);
}

export function updateThemeModeButtons() {
  $$('.theme-mode-group .theme-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.theme === themeMode);
  });
}

(function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem(THEME_STORAGE_KEY); } catch {}
  themeMode = THEME_MODES.includes(saved) ? saved : 'auto';
  applyThemeMode(themeMode, /*persist*/ false);

  if (sysThemeMQ) {
    const onSysChange = () => {
      if (themeMode === 'auto') applyThemeMode('auto', false);
    };
    if (sysThemeMQ.addEventListener) sysThemeMQ.addEventListener('change', onSysChange);
    else if (sysThemeMQ.addListener) sysThemeMQ.addListener('change', onSysChange);
  }
})();

$('#btn-theme-toggle').addEventListener('click', () => {
  const idx = THEME_MODES.indexOf(themeMode);
  const next = THEME_MODES[(idx + 1) % THEME_MODES.length];
  applyThemeMode(next);
});

$$('.theme-mode-group .theme-btn').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const m = btn.dataset.theme;
    if (THEME_MODES.includes(m)) applyThemeMode(m);
  });
});

// ---- settings panel ----
const FONT_SIZE = {
  chat: 14,
  code: 12,
  min: 10,
  max: 24,
};

function applyFontSize(target, size) {
  if (target === 'chat') {
    document.documentElement.style.setProperty('--chat-font-size', size + 'px');
  } else if (target === 'code') {
    document.documentElement.style.setProperty('--code-font-size', size + 'px');
  }
}

function updateFontSizeDisplay(target) {
  const display = $(`#${target}-font-size-display`);
  if (display) display.textContent = FONT_SIZE[target];
}

function persistFontSizes() {
  try {
    localStorage.setItem('web-vibe:font-sizes', JSON.stringify({ chat: FONT_SIZE.chat, code: FONT_SIZE.code }));
  } catch {}
}

(function initFontSizes() {
  try {
    const saved = localStorage.getItem('web-vibe:font-sizes');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed.chat != null) FONT_SIZE.chat = clamp(parsed.chat, FONT_SIZE.min, FONT_SIZE.max);
      if (parsed.code != null) FONT_SIZE.code = clamp(parsed.code, FONT_SIZE.min, FONT_SIZE.max);
    }
  } catch {}
  applyFontSize('chat', FONT_SIZE.chat);
  applyFontSize('code', FONT_SIZE.code);
  updateFontSizeDisplay('chat');
  updateFontSizeDisplay('code');
})();

export function toggleSettingsPanel(show) {
  const panel = $('#settings-panel');
  if (show == null) {
    panel.hidden = !panel.hidden;
  } else {
    panel.hidden = !show;
  }
}

$('#btn-settings').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleSettingsPanel();
});

$('#btn-settings-close').addEventListener('click', () => {
  toggleSettingsPanel(false);
});

// Close settings panel when clicking outside
document.addEventListener('click', (e) => {
  const panel = $('#settings-panel');
  if (!panel.hidden && !panel.contains(e.target) && e.target.id !== 'btn-settings') {
    toggleSettingsPanel(false);
  }
});

// Font size +/- buttons
$$('#settings-panel .font-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.target;
    const delta = parseInt(btn.dataset.delta, 10);
    if (!target || isNaN(delta)) return;
    FONT_SIZE[target] = clamp(FONT_SIZE[target] + delta, FONT_SIZE.min, FONT_SIZE.max);
    applyFontSize(target, FONT_SIZE[target]);
    updateFontSizeDisplay(target);
    persistFontSizes();
  });
});

// ---- thinking toggle ----
$('#btn-thinking-toggle').addEventListener('click', () => {
  state.thinkingOpen = !state.thinkingOpen;
  try { localStorage.setItem('web-vibe:thinking-open', state.thinkingOpen ? '1' : '0'); } catch {}
  updateThinkingToggleUI();
  if (state.thinkingOpen) {
    // Expand only the newest thinking block
    const all = $$('.thinking-details');
    all.forEach((d) => d.removeAttribute('open'));
    if (all.length) all[all.length - 1].setAttribute('open', '');
  } else {
    // Collapse all
    $$('.thinking-details').forEach((d) => d.removeAttribute('open'));
  }
});

// ----------------- nav wiring -----------------
$$('.nav-btn').forEach((b) => b.addEventListener('click', () => setActive(b.dataset.nav)));
$$('.tab').forEach((t) => t.addEventListener('click', () => setActive(t.dataset.tab)));
$$('.side-tab').forEach((t) => t.addEventListener('click', () => setSidePanel(t.dataset.side)));
$('#btn-files').addEventListener('click', toggleDrawer);
$('#drawer-backdrop').addEventListener('click', closeDrawer);

// ----------------- sidebar resize (desktop only) -----------------
(function initSidebarResize() {
  const handle = $('#sidebar-resize');
  if (!handle) return;

  const MIN_W = 200;
  const MAX_W = 600;
  const DEFAULT_W = 280;

  // Restore saved width
  try {
    const saved = localStorage.getItem('web-vibe:sidebar-width');
    if (saved) {
      const w = parseInt(saved, 10);
      if (!isNaN(w) && w >= MIN_W && w <= MAX_W) {
        document.documentElement.style.setProperty('--sidebar-w', w + 'px');
      }
    }
  } catch {}

  let isDragging = false;

  handle.addEventListener('mousedown', (e) => {
    // Only on desktop
    if (!window.matchMedia('(min-width: 768px)').matches) return;
    isDragging = true;
    handle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    let w = e.clientX;
    w = Math.max(MIN_W, Math.min(MAX_W, w));
    document.documentElement.style.setProperty('--sidebar-w', w + 'px');
  });

  document.addEventListener('mouseup', () => {
    if (!isDragging) return;
    isDragging = false;
    handle.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    try {
      const current = getComputedStyle(document.documentElement)
        .getPropertyValue('--sidebar-w')
        .trim();
      localStorage.setItem('web-vibe:sidebar-width', parseInt(current, 10));
    } catch {}
  });
})();

import { $, $$, state, activeChat, adapterLabel, clamp } from './core.js';
import { setPageTitle } from './chats.js';
import {
  populateStyleSelector,
  applyStyle,
  saveCurrentAsStyle,
  deleteStyle,
  updateDeleteButton,
  getActiveStyleId,
  findStyle,
} from './styles.js';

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

export function updateTabStatus(chatId) {
  const s = state.chats.get(chatId);
  if (!s) return;
  for (const tab of $$('.chat-tab')) {
    if (tab.dataset.id === chatId) {
      const dot = tab.querySelector('.tab-status-dot');
      if (!dot) return;
      let cls = '';
      if (s.wsBusy) { cls = 'busy'; }
      else if (s.ws && s.ws.readyState === 1) { cls = 'live'; }
      dot.className = 'tab-status-dot ' + cls;
      // Unread badge
      let badge = tab.querySelector('.tab-unread-badge');
      if (s.unreadCount > 0 && chatId !== state.activeChatId) {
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

function formatTokens(n) {
  if (n == null) return '0';
  if (n < 1000) return String(n);
  return (n / 1000).toFixed(1) + 'K';
}

export function updateProviderUI() {
  const s = activeChat();
  const label = $('#provider-label');
  const usageEl = $('#context-usage');
  if (!label) return;
  if (!s) {
    label.textContent = '';
    label.title = '';
    if (usageEl) usageEl.textContent = '';
    return;
  }
  const name = adapterLabel(s.adapter || state.currentAdapter);
  label.textContent = name;
  label.title = `当前: ${name}`;
  if (usageEl) {
    const input = s.usage?.inputTokens ?? s.pendingInputTokens;
    if (input != null) {
      const parts = [];
      parts.push(`${formatTokens(input)} in`);
      const out = s.usage?.outputTokens ?? s.pendingOutputTokens;
      if (out != null && out > 0) parts.push(`${formatTokens(out)} out`);
      const cache = s.usage?.cacheReadTokens ?? s.pendingCacheReadTokens;
      if (cache) parts.push(`${formatTokens(cache)} cache`);
      usageEl.textContent = `· ${parts.join(' / ')}`;
      const realIn = s.usage?.inputTokens ?? input;
      const realOut = s.usage?.outputTokens ?? out ?? 0;
      const realCache = s.usage?.cacheReadTokens ?? cache ?? 0;
      const realCacheCreate = s.usage?.cacheCreationTokens ?? s.pendingCacheCreationTokens ?? 0;
      usageEl.title = `上下文: ${formatTokens(realIn)} input / ${formatTokens(realOut)} output${realCacheCreate ? ` / ${formatTokens(realCacheCreate)} cache creation` : ''}${realCache ? ` / ${formatTokens(realCache)} cache read` : ''}`;
    } else {
      usageEl.textContent = '';
      usageEl.title = '';
    }
  }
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
  updateThemeModeButtons();
}

// ---- theme mode buttons (settings panel) ----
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

/** Read font sizes from computed styles and sync FONT_SIZE + display. */
function syncFontSizeFromDOM() {
  const styles = getComputedStyle(document.documentElement);
  const chatSz = parseInt(styles.getPropertyValue('--chat-font-size').trim(), 10);
  const codeSz = parseInt(styles.getPropertyValue('--code-font-size').trim(), 10);
  if (!isNaN(chatSz)) FONT_SIZE.chat = clamp(chatSz, FONT_SIZE.min, FONT_SIZE.max);
  if (!isNaN(codeSz)) FONT_SIZE.code = clamp(codeSz, FONT_SIZE.min, FONT_SIZE.max);
  updateFontSizeDisplay('chat');
  updateFontSizeDisplay('code');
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
  if (!panel.hidden) {
    populateStyleSelector();
    // Sync font size displays with computed values (a style may have changed them).
    syncFontSizeFromDOM();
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

// ---- style selector & save/delete buttons ----
const styleSelect = $('#setting-style-select');
if (styleSelect) {
  styleSelect.addEventListener('change', () => {
    applyStyle(styleSelect.value);
    updateDeleteButton(styleSelect.value);
  });
}

const btnStyleSave = $('#btn-style-save');
if (btnStyleSave) {
  btnStyleSave.addEventListener('click', async () => {
    // Simple inline prompt — avoid heavy dialog lib.
    const name = prompt('请输入样式名称：');
    if (!name || !name.trim()) return;
    saveCurrentAsStyle(name.trim());
    populateStyleSelector();
  });
}

const btnStyleDelete = $('#btn-style-delete');
if (btnStyleDelete) {
  btnStyleDelete.addEventListener('click', () => {
    const id = getActiveStyleId();
    const style = findStyle(id);
    if (!style || style.builtin) return;
    if (!confirm(`确定要删除样式「${style.name}」吗？`)) return;
    deleteStyle(id);
    populateStyleSelector();
  });
}

// ---- thinking toggle (in settings panel) ----
const thinkingCheckbox = $('#setting-thinking-toggle');
if (thinkingCheckbox) {
  thinkingCheckbox.checked = state.thinkingOpen;
  thinkingCheckbox.addEventListener('change', () => {
    state.thinkingOpen = thinkingCheckbox.checked;
    try { localStorage.setItem('web-vibe:thinking-open', state.thinkingOpen ? '1' : '0'); } catch {}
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
}

// ---- page title (in settings panel) ----
const pageTitleInput = $('#setting-page-title');
if (pageTitleInput) {
  const DEFAULT_TITLE = 'VibeDeck';
  try {
    const saved = localStorage.getItem('web-vibe:page-title');
    if (saved) {
      pageTitleInput.value = saved;
      setPageTitle(saved);
    } else {
      pageTitleInput.value = document.title || DEFAULT_TITLE;
    }
  } catch { pageTitleInput.value = document.title || DEFAULT_TITLE; }
  pageTitleInput.addEventListener('change', () => {
    const title = pageTitleInput.value.trim() || DEFAULT_TITLE;
    pageTitleInput.value = title;
    setPageTitle(title);
    try { localStorage.setItem('web-vibe:page-title', title); } catch {}
  });
}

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

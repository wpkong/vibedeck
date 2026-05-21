// Style management — built-in disguise styles + user-saved styles.
//
// A Style defines:
//   dark / light   — CSS variable overrides for colour palette
//   css            — optional raw CSS for structural changes (layout, typography,
//                    spacing, border-radius, etc.)
//
// - Default style (id="default") is a no-op: styles.css provides everything.
// - Non-default styles inject a <style id="vibedeck-style-overrides">.
// - The existing auto/light/dark theme toggle still controls which set
//   (dark=:root vs light=body.light) of variables is active.

import { $, clamp } from './core.js';

// ---------------------------------------------------------------------------
// Storage keys
// ---------------------------------------------------------------------------
const STYLES_KEY = 'web-vibe:styles';
const ACTIVE_STYLE_KEY = 'web-vibe:active-style';

// CSS variable names that are part of a style's colour palette.
// We snapshot these when saving a custom style.
const COLOR_VARS = [
  '--bg',
  '--bg-2',
  '--bg-3',
  '--bg-elevated',
  '--fg',
  '--fg-muted',
  '--border',
  '--border-subtle',
  '--accent',
  '--accent-2',
  '--accent-glow',
  '--warn',
  '--danger',
  '--ok',
  '--shadow',
  '--shadow-sm',
  '--shadow-inset',
];

// ---------------------------------------------------------------------------
// Built-in styles
// ---------------------------------------------------------------------------
const BUILTIN_STYLES = [
  {
    id: 'default',
    name: '默认',
    builtin: true,
    dark: {},
    light: {},
  },

  // =========================================================================
  // Confluence — blue topbar, grey sidebar, white content area
  // =========================================================================
  {
    id: 'confluence',
    name: 'Confluence',
    builtin: true,
    dark: {
      '--bg': '#1e2230',          // main content area
      '--bg-2': '#252938',        // cards / messages
      '--bg-3': '#2c3040',        // hover / active states
      '--bg-elevated': '#2c3040',
      '--fg': '#d0d5e0',
      '--fg-muted': '#8b909e',
      '--border': '#323646',
      '--border-subtle': '#2a2e3c',
      '--accent': '#2684ff',
      '--accent-2': '#0065ff',
      '--accent-glow': 'rgba(38,132,255,0.10)',
      '--warn': '#ffab00',
      '--danger': '#ff5630',
      '--ok': '#36b37e',
      '--shadow': '0 1px 6px rgba(0,0,0,0.35)',
      '--shadow-sm': '0 1px 3px rgba(0,0,0,0.2)',
      '--shadow-inset': 'inset 0 1px 0 rgba(255,255,255,0.03)',
    },
    light: {
      '--bg': '#ffffff',          // main content area — white
      '--bg-2': '#ffffff',        // cards / messages
      '--bg-3': '#f1f3f5',        // hover / active states
      '--bg-elevated': '#ffffff',
      '--fg': '#172b4d',
      '--fg-muted': '#5e6c84',
      '--border': '#dfe1e6',
      '--border-subtle': '#ebecf0',
      '--accent': '#0052cc',
      '--accent-2': '#0747a6',
      '--accent-glow': 'rgba(0,82,204,0.07)',
      '--warn': '#ff8b00',
      '--danger': '#de350b',
      '--ok': '#00875a',
      '--shadow': '0 1px 6px rgba(0,0,0,0.08), 0 0 1px rgba(0,0,0,0.1)',
      '--shadow-sm': '0 1px 2px rgba(0,0,0,0.05)',
      '--shadow-inset': 'inset 0 1px 0 rgba(255,255,255,0.8)',
    },
    css: `
/* ====== Confluence: blue topbar, grey sidebar, white content ====== */

/* ---- Topbar — always blue ---- */
#topbar {
  background: #0747a6;
  border-bottom: none;
  box-shadow: 0 1px 0 rgba(0,0,0,0.08);
  border-radius: 0;
  color: #fff;
}
#topbar select {
  background: rgba(255,255,255,0.15);
  border-color: rgba(255,255,255,0.2);
  color: #fff;
}
#topbar select option { color: #172b4d; background: #fff; }
#topbar .logo { color: #fff; }
#topbar .icon-btn {
  color: rgba(255,255,255,0.85);
  border-color: rgba(255,255,255,0.2);
}
#topbar .icon-btn:hover {
  background: rgba(255,255,255,0.15);
  color: #fff;
}
.conn-dot.live { box-shadow: 0 0 0 2px #0747a6, 0 0 8px var(--ok); }
.conn-dot.busy { box-shadow: 0 0 0 2px #0747a6, 0 0 8px var(--warn); }

/* ---- Sidebar — dark mode base (dark grey) ---- */
#sidebar { background: #1a1d26; border-right: 1px solid #2d3140; border-radius: 0; box-shadow: none; }
.side-tabs { background: #1a1d26; }
.side-tab {
  border-radius: 0 20px 20px 0; margin: 1px 8px 1px 0;
  padding: 6px 12px; font-size: 13px; color: #8b909e;
  transition: background 0.1s;
}
.side-tab:hover:not(.active) { background: #242836; }
.side-tab.active { background: rgba(38,132,255,0.12); color: #2684ff; font-weight: 600; box-shadow: none; }
.side-tab.active::after { display: none; }

/* ---- Content — dark mode base ---- */
.pane { background: #1e2230; }
.chat-assistant { border-radius: 3px; border: 1px solid #323646; box-shadow: 0 1px 2px rgba(0,0,0,0.15); background: #252938; }
.chat-form { border-radius: 3px; border-top: 1px solid #323646; box-shadow: 0 -1px 4px rgba(0,0,0,0.15); background: #1e2230; }
.chat-user { border-radius: 3px; box-shadow: none; }

/* ---- Panels — dark ---- */
.settings-panel, .plans-panel {
  border-radius: 3px; box-shadow: 0 4px 16px rgba(0,0,0,0.3), 0 0 1px rgba(0,0,0,0.15);
  border: 1px solid #323646;
}
.edit-file-block { border-radius: 3px; border: 1px solid #323646; }

/* Sidebar resize */
.sidebar-resize { background: transparent; }
.sidebar-resize:hover, .sidebar-resize.dragging { background: rgba(38,132,255,0.25); }

/* ======================================================= */
/* ---- LIGHT MODE overrides ---- */
/* ======================================================= */
body.light #sidebar { background: #f4f5f7; border-right: 1px solid #dfe1e6; }
body.light .side-tabs { background: #f4f5f7; }
body.light .side-tab { color: #42526e; }
body.light .side-tab:hover:not(.active) { background: #ebecf0; }
body.light .side-tab.active { background: rgba(0,82,204,0.08); color: #0052cc; }

body.light .pane { background: #ffffff; }
body.light .chat-assistant { background: #ffffff; border-color: #dfe1e6; box-shadow: 0 1px 2px rgba(0,0,0,0.04); }
body.light .chat-form { background: #ffffff; border-top-color: #dfe1e6; box-shadow: 0 -1px 4px rgba(0,0,0,0.04); }

body.light .settings-panel, body.light .plans-panel {
  box-shadow: 0 4px 16px rgba(0,0,0,0.10), 0 0 1px rgba(0,0,0,0.08);
  border-color: #dfe1e6;
}
body.light .edit-file-block { border-color: #dfe1e6; }
body.light .sidebar-resize:hover, body.light .sidebar-resize.dragging { background: rgba(0,82,204,0.15); }

/* ---- Global 3px radius ---- */
nav, button, input, select, textarea, .icon-btn, .font-btn,
.theme-mode-group, .theme-mode-group .theme-btn,
.toggle-track, .toggle-track::after,
.chat-tab, .tab-close,
.status-tag, .path-entry,
.sm-btn, .md-toggle-btn, .dialog-actions button {
  border-radius: 3px !important;
}
`,
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Load user-saved styles (excluding builtins). */
function loadUserStyles() {
  try {
    const raw = localStorage.getItem(STYLES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/** Save user styles array to localStorage. */
function saveUserStyles(styles) {
  try {
    localStorage.setItem(STYLES_KEY, JSON.stringify(styles));
  } catch {}
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Return all styles: builtins first, then user-saved. */
export function getAllStyles() {
  return [...BUILTIN_STYLES, ...loadUserStyles()];
}

/** Get the currently active style id. */
export function getActiveStyleId() {
  try {
    return localStorage.getItem(ACTIVE_STYLE_KEY) || 'default';
  } catch {
    return 'default';
  }
}

/** Persist the active style id. */
function setActiveStyleId(id) {
  try {
    localStorage.setItem(ACTIVE_STYLE_KEY, id);
  } catch {}
}

/** Look up a style definition by id. */
export function findStyle(id) {
  return getAllStyles().find((s) => s.id === id);
}

/**
 * Apply a style to the current page.
 * - "default" clears all overrides (pure styles.css).
 * - Any other style injects a <style> block that overrides:
 *   1. :root / body.light CSS custom properties
 *   2. Optional structural CSS (typography, spacing, border-radius, etc.)
 *   3. Font family / size overrides via CSS variables on <html>
 */
export function applyStyle(id) {
  const style = findStyle(id);
  if (!style) return;

  setActiveStyleId(id);

  // Remove previous injected style block.
  const prev = document.getElementById('vibedeck-style-overrides');
  if (prev) prev.remove();

  // Clear font overrides from a previous style.
  document.documentElement.style.removeProperty('--font-family');
  document.documentElement.style.removeProperty('--code-font-family');
  // Reset font sizes to what ui.js manages.
  const savedFonts = loadSavedFontSizes();
  document.documentElement.style.setProperty('--chat-font-size', savedFonts.chat + 'px');
  document.documentElement.style.setProperty('--code-font-size', savedFonts.code + 'px');

  if (id === 'default') {
    return;
  }

  // Build CSS: variables first, then structural CSS.
  const darkVars = varsToCss(style.dark);
  const lightVars = varsToCss(style.light);
  let css = `:root { ${darkVars} } body.light { ${lightVars} }`;
  if (style.css) {
    css += '\n' + style.css;
  }

  const el = document.createElement('style');
  el.id = 'vibedeck-style-overrides';
  el.textContent = css;
  document.head.appendChild(el);

  // Font family overrides.
  if (style.fontFamily) {
    document.documentElement.style.setProperty('--font-family', style.fontFamily);
  }
  if (style.codeFontFamily) {
    document.documentElement.style.setProperty('--code-font-family', style.codeFontFamily);
  }
  if (style.chatFontSize != null) {
    document.documentElement.style.setProperty('--chat-font-size', clamp(style.chatFontSize, 10, 24) + 'px');
  }
  if (style.codeFontSize != null) {
    document.documentElement.style.setProperty('--code-font-size', clamp(style.codeFontSize, 10, 24) + 'px');
  }
}

/**
 * Snapshot the current visual style and save it as a user style.
 * Reads current CSS variable values from getComputedStyle.
 */
export function saveCurrentAsStyle(name) {
  const htmlStyles = getComputedStyle(document.documentElement);
  const darkVars = {};
  for (const v of COLOR_VARS) {
    darkVars[v] = htmlStyles.getPropertyValue(v).trim();
  }

  const lightVars = {};
  const wasLight = document.body.classList.contains('light');
  if (!wasLight) document.body.classList.add('light');
  const bodyStyles = getComputedStyle(document.body);
  for (const v of COLOR_VARS) {
    lightVars[v] = bodyStyles.getPropertyValue(v).trim();
  }
  if (!wasLight) document.body.classList.remove('light');

  const fontFamily = htmlStyles.getPropertyValue('--font-family').trim();
  const codeFontFamily = htmlStyles.getPropertyValue('--code-font-family').trim();
  const chatSz = parseInt(htmlStyles.getPropertyValue('--chat-font-size').trim(), 10) || 14;
  const codeSz = parseInt(htmlStyles.getPropertyValue('--code-font-size').trim(), 10) || 12;

  const newStyle = {
    id: 'user-' + Date.now(),
    name,
    builtin: false,
    dark: darkVars,
    light: lightVars,
    fontFamily,
    codeFontFamily,
    chatFontSize: chatSz,
    codeFontSize: codeSz,
  };

  const userStyles = loadUserStyles();
  userStyles.push(newStyle);
  saveUserStyles(userStyles);

  setActiveStyleId(newStyle.id);
  applyStyle(newStyle.id);

  return newStyle;
}

/** Delete a user style. Builtin styles cannot be deleted. */
export function deleteStyle(id) {
  const style = findStyle(id);
  if (!style || style.builtin) return false;

  let userStyles = loadUserStyles();
  userStyles = userStyles.filter((s) => s.id !== id);
  saveUserStyles(userStyles);

  if (getActiveStyleId() === id) {
    applyStyle('default');
  }
  return true;
}

/** Populate the style selector <select> in the settings panel. */
export function populateStyleSelector() {
  const sel = $('#setting-style-select');
  if (!sel) return;
  sel.innerHTML = '';
  const activeId = getActiveStyleId();
  for (const s of getAllStyles()) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.name + (s.builtin ? '' : ' ✎');
    if (s.id === activeId) opt.selected = true;
    sel.appendChild(opt);
  }
  updateDeleteButton(activeId);
}

/** Enable/disable the delete button based on whether the active style is builtin. */
export function updateDeleteButton(activeId) {
  const btn = $('#btn-style-delete');
  if (!btn) return;
  const style = findStyle(activeId || getActiveStyleId());
  btn.disabled = !style || style.builtin;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function varsToCss(vars) {
  return Object.entries(vars)
    .map(([k, v]) => `${k}: ${v};`)
    .join(' ');
}

function loadSavedFontSizes() {
  try {
    const raw = localStorage.getItem('web-vibe:font-sizes');
    if (raw) return JSON.parse(raw);
  } catch {}
  return { chat: 14, code: 12 };
}

// ---------------------------------------------------------------------------
// Boot: apply the saved active style on page load.
// ---------------------------------------------------------------------------
(function bootStyle() {
  const id = getActiveStyleId();
  if (id && id !== 'default') {
    applyStyle(id);
  }
})();

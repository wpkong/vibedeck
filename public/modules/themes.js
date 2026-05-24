// Theme management — built-in theme files (public/themes/) + user-saved themes.
//
// A Theme defines:
//   dark / light   — CSS variable overrides for colour palette
//   css            — optional raw CSS for structural changes (layout, typography,
//                    spacing, border-radius, etc.)
//
// - Default theme (id="default") is a no-op: styles.css provides everything.
// - Non-default themes inject a <style id="vibedeck-theme-overrides">.
// - The existing auto/light/dark colour-scheme toggle still controls which set
//   (dark=:root vs light=body.light) of variables is active.

import { $, clamp } from './core.js';

// ---------------------------------------------------------------------------
// Storage keys (with migration from old "style" keys)
// ---------------------------------------------------------------------------
const OLD_STYLES_KEY = 'web-vibe:styles';
const OLD_ACTIVE_STYLE_KEY = 'web-vibe:active-style';
const THEMES_KEY = 'web-vibe:themes';
const ACTIVE_THEME_KEY = 'web-vibe:active-theme';

// Migrate old keys on first access.
(function migrateKeys() {
  try {
    // active-style → active-theme
    if (localStorage.getItem(OLD_ACTIVE_STYLE_KEY) !== null &&
        localStorage.getItem(ACTIVE_THEME_KEY) === null) {
      localStorage.setItem(ACTIVE_THEME_KEY, localStorage.getItem(OLD_ACTIVE_STYLE_KEY));
      localStorage.removeItem(OLD_ACTIVE_STYLE_KEY);
    }
    // styles → themes
    if (localStorage.getItem(OLD_STYLES_KEY) !== null &&
        localStorage.getItem(THEMES_KEY) === null) {
      localStorage.setItem(THEMES_KEY, localStorage.getItem(OLD_STYLES_KEY));
      localStorage.removeItem(OLD_STYLES_KEY);
    }
  } catch {}
})();

// CSS variable names that are part of a theme's colour palette.
// We snapshot these when saving a custom theme.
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
// Theme registry — builtins loaded from server, user from localStorage.
// ---------------------------------------------------------------------------

/** Map<id, theme> of all known themes. Built on first call to getAllThemes(). */
let _themeMap = null;
let _loadPromise = null;

/** Fetch theme list from server and dynamically import each file. */
async function loadBuiltinThemes() {
  try {
    const list = await (await fetch('/api/themes')).json();
    const modules = await Promise.all(list.map((entry) =>
      import('/themes/' + entry.file).then((mod) => ({ ...mod.default }))
    ));
    const map = new Map();
    for (const theme of modules) {
      map.set(theme.id, theme);
    }
    return map;
  } catch (err) {
    console.error('[vibedeck] Failed to load built-in themes:', err);
    // Fallback: return a minimal default theme.
    const map = new Map();
    map.set('default', { id: 'default', name: '默认', dark: {}, light: {} });
    return map;
  }
}

/** Ensure themes are loaded (idempotent). */
function ensureLoaded() {
  if (!_loadPromise) {
    _loadPromise = loadBuiltinThemes().then((map) => {
      _themeMap = map;
      return map;
    });
  }
  return _loadPromise;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Load user-saved themes (excluding builtins). */
function loadUserThemes() {
  try {
    const raw = localStorage.getItem(THEMES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/** Save user themes array to localStorage. */
function saveUserThemes(themes) {
  try {
    localStorage.setItem(THEMES_KEY, JSON.stringify(themes));
  } catch {}
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Return all themes: builtins first, then user-saved. */
export async function getAllThemes() {
  await ensureLoaded();
  const builtins = [..._themeMap.values()];
  return [...builtins, ...loadUserThemes()];
}

/** Synchronous variant — returns builtins only (user themes not included until loaded). */
export function getBuiltinThemesSync() {
  if (!_themeMap) return [];
  return [..._themeMap.values()];
}

/** Get the currently active theme id. */
export function getActiveThemeId() {
  try {
    return localStorage.getItem(ACTIVE_THEME_KEY) || 'default';
  } catch {
    return 'default';
  }
}

/** Persist the active theme id. */
function setActiveThemeId(id) {
  try {
    localStorage.setItem(ACTIVE_THEME_KEY, id);
  } catch {}
}

/** Look up a theme definition by id. */
export async function findTheme(id) {
  const all = await getAllThemes();
  return all.find((t) => t.id === id);
}

/**
 * Apply a theme to the current page.
 * - "default" clears all overrides (pure styles.css).
 * - Any other theme injects a <style> block that overrides:
 *   1. :root / body.light CSS custom properties
 *   2. Optional structural CSS (typography, spacing, border-radius, etc.)
 *   3. Font family / scale overrides via CSS variables on <html>
 */
export async function applyTheme(id) {
  const theme = await findTheme(id);
  if (!theme) return;

  setActiveThemeId(id);

  // Remove previous injected style block.
  const prev = document.getElementById('vibedeck-theme-overrides');
  if (prev) prev.remove();

  // Clear font overrides from a previous theme.
  document.documentElement.style.removeProperty('--font-family');
  document.documentElement.style.removeProperty('--code-font-family');
  // Reset font scales to what ui.js manages.
  const savedFonts = loadSavedFontSizes();
  document.documentElement.style.setProperty('--chat-font-scale', savedFonts.chat);
  document.documentElement.style.setProperty('--code-font-scale', savedFonts.code);
  document.documentElement.style.setProperty('--ui-font-scale', savedFonts.ui);

  // Terminal theme is dark-only: force dark mode and tag body.
  const wasTerminal = document.body.classList.contains('terminal-style');
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  document.body.classList.remove('terminal-style');
  if (id === 'terminal') {
    document.body.classList.remove('light');
    document.body.classList.add('terminal-style');
    if (themeMeta) themeMeta.setAttribute('content', '#000000');
  } else if (wasTerminal) {
    // Switching away from terminal — restore saved colour scheme.
    try {
      const saved = localStorage.getItem('web-vibe:theme');
      const mode = (saved === 'light' || saved === 'dark' || saved === 'auto') ? saved : 'auto';
      const sysLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
      const isLight = mode === 'light' || (mode === 'auto' && sysLight);
      document.body.classList.toggle('light', isLight);
      if (themeMeta) themeMeta.setAttribute('content', isLight ? '#f8fafc' : '#0d1117');
    } catch {}
  }

  if (id === 'default') {
    return;
  }

  // Build CSS: variables first, then structural CSS.
  const darkVars = varsToCss(theme.dark);
  const lightVars = varsToCss(theme.light);
  let css = `:root { ${darkVars} } body.light { ${lightVars} }`;
  if (theme.css) {
    css += '\n' + theme.css;
  }

  const el = document.createElement('style');
  el.id = 'vibedeck-theme-overrides';
  el.textContent = css;
  document.head.appendChild(el);

  // Font family overrides.
  if (theme.fontFamily) {
    document.documentElement.style.setProperty('--font-family', theme.fontFamily);
  }
  if (theme.codeFontFamily) {
    document.documentElement.style.setProperty('--code-font-family', theme.codeFontFamily);
  }
  if (theme.chatFontScale != null) {
    document.documentElement.style.setProperty('--chat-font-scale', clamp(theme.chatFontScale, 0.2, 4.0));
  }
  if (theme.codeFontScale != null) {
    document.documentElement.style.setProperty('--code-font-scale', clamp(theme.codeFontScale, 0.2, 4.0));
  }
  if (theme.uiScale != null) {
    document.documentElement.style.setProperty('--ui-font-scale', clamp(theme.uiScale, 0.2, 4.0));
  }
}

/**
 * Snapshot the current visual theme and save it as a user theme.
 * Reads current CSS variable values from getComputedStyle.
 */
export async function saveCurrentAsTheme(name) {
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
  const chatScale = parseFloat(htmlStyles.getPropertyValue('--chat-font-scale').trim()) || 1.0;
  const codeScale = parseFloat(htmlStyles.getPropertyValue('--code-font-scale').trim()) || 1.0;
  const uiScale = parseFloat(htmlStyles.getPropertyValue('--ui-font-scale').trim()) || 1.0;

  const newTheme = {
    id: 'user-' + Date.now(),
    name,
    builtin: false,
    dark: darkVars,
    light: lightVars,
    fontFamily,
    codeFontFamily,
    chatFontScale: chatScale,
    codeFontScale: codeScale,
    uiScale,
  };

  const userThemes = loadUserThemes();
  userThemes.push(newTheme);
  saveUserThemes(userThemes);

  setActiveThemeId(newTheme.id);
  await applyTheme(newTheme.id);

  return newTheme;
}

/** Delete a user theme. Builtin themes cannot be deleted. */
export async function deleteTheme(id) {
  const theme = await findTheme(id);
  if (!theme || theme.builtin !== false) return false;

  let userThemes = loadUserThemes();
  userThemes = userThemes.filter((t) => t.id !== id);
  saveUserThemes(userThemes);

  if (getActiveThemeId() === id) {
    await applyTheme('default');
  }
  return true;
}

/** Populate the theme selector <select> in the settings panel. */
export async function populateThemeSelector() {
  const sel = $('#setting-theme-select');
  if (!sel) return;
  sel.innerHTML = '';
  const all = await getAllThemes();
  const activeId = getActiveThemeId();
  for (const t of all) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.name + (t.builtin !== false ? '' : ' ✎');
    if (t.id === activeId) opt.selected = true;
    sel.appendChild(opt);
  }
  updateDeleteButton(activeId);
}

/** Enable/disable the delete button based on whether the active theme is builtin. */
export async function updateDeleteButton(activeId) {
  const btn = $('#btn-theme-delete');
  if (!btn) return;
  const theme = await findTheme(activeId || getActiveThemeId());
  btn.disabled = !theme || theme.builtin !== false;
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
    if (raw) {
      const parsed = JSON.parse(raw);
      // Backward compat: old px values (>2) → divide by base.
      const chat = parsed.chat != null ? (Number(parsed.chat) > 2 ? Number(parsed.chat) / 14 : Number(parsed.chat)) : 1.0;
      const code = parsed.code != null ? (Number(parsed.code) > 2 ? Number(parsed.code) / 12 : Number(parsed.code)) : 1.0;
      const ui = parsed.ui != null ? Number(parsed.ui) : (parsed.uiScale != null ? Number(parsed.uiScale) : 1.0);
      return { chat, code, ui };
    }
  } catch {}
  return { chat: 1.0, code: 1.0, ui: 1.0 };
}

// ---------------------------------------------------------------------------
// Boot: load themes then apply the saved active theme on page load.
// ---------------------------------------------------------------------------
(async function bootTheme() {
  await ensureLoaded();
  const id = getActiveThemeId();
  if (id && id !== 'default') {
    await applyTheme(id);
  }
})();

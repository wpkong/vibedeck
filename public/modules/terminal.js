// Terminal frontend — multi-tab xterm.js + WebSocket → node-pty backend.
//
// Each terminal tab has its own xterm.js Terminal + WebSocket connection
// attached to a persistent TermSession on the server. TermSessions survive
// page refreshes — reconnect replays the output buffer.
//
// Tabs are persisted in localStorage per project:
//   vibedeck:project:<id>:termTabs  →  { termIds: [...], activeTermId }
//
// Protocol: see server/routes/terminal.js
//
// Deps (loaded as <script> tags):
//   /vendor/xterm/xterm.js    → window.Terminal
//   /vendor/xterm/addon-fit.js → window.FitAddon.FitAddon

import { $, $$, state, api } from './core.js';

const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';

// ---- xterm.js themes (dark / light) ----------------------------------------

const TERM_THEME_DARK = {
  background: '#0d1117',
  foreground: '#c9d1d9',
  cursor: '#c9d1d9',
  selectionBackground: '#264f78',
  black:   '#484f58',
  red:     '#ff7b72',
  green:   '#3fb950',
  yellow:  '#d29922',
  blue:    '#58a6ff',
  magenta: '#bc8cff',
  cyan:    '#39c5bb',
  white:   '#b1bac4',
  brightBlack:   '#6e7681',
  brightRed:     '#ffa198',
  brightGreen:   '#56d364',
  brightYellow:  '#e3b341',
  brightBlue:    '#79c0ff',
  brightMagenta: '#d2a8ff',
  brightCyan:    '#56d4dd',
  brightWhite:   '#f0f6fc',
};

const TERM_THEME_LIGHT = {
  background: '#ffffff',
  foreground: '#1f2328',
  cursor: '#1f2328',
  selectionBackground: '#b6e3ff',
  black:   '#6e7781',
  red:     '#cf222e',
  green:   '#1a7f37',
  yellow:  '#9a6700',
  blue:    '#0969da',
  magenta: '#8250df',
  cyan:    '#1b7c83',
  white:   '#656d76',
  brightBlack:   '#8b949e',
  brightRed:     '#c93c37',
  brightGreen:   '#298e46',
  brightYellow:  '#bf8700',
  brightBlue:    '#1165d1',
  brightMagenta: '#9968cf',
  brightCyan:    '#2da4ae',
  brightWhite:   '#24292f',
};

const isLightMode = () => document.body.classList.contains('light');

function termTheme() {
  return isLightMode() ? TERM_THEME_LIGHT : TERM_THEME_DARK;
}

/** Convert hex #rrggbb → OSC-11 RGB spec for notifying the shell. */
function hexToOsc11(hex) {
  const r = parseInt(hex.slice(1, 3), 16).toString(16).padStart(2, '0');
  const g = parseInt(hex.slice(3, 5), 16).toString(16).padStart(2, '0');
  const b = parseInt(hex.slice(5, 7), 16).toString(16).padStart(2, '0');
  return `\x1b]11;rgb:${r}/${g}/${b}\x1b\\`;
}

/** Push the background colour to the PTY so the shell can adjust its palette. */
function notifyShellBackground(entry) {
  if (!entry?.wsConnected) return;
  const osc = hexToOsc11(termTheme().background);
  safeTermSend(entry, { type: 'term_input', data: osc });
}

/** Update the theme on a single xterm.js instance. */
function applyThemeToTerm(entry) {
  if (!entry?.term) return;
  try { entry.term.options.theme = termTheme(); } catch {}
}

/** Update all existing terminal instances when the theme toggles. */
function syncAllTermThemes() {
  for (const [, entry] of termTabs) {
    applyThemeToTerm(entry);
    // Notify shell of new background so tools like bat/lsd/eza pick up the change
    notifyShellBackground(entry);
  }
}

// ---- key code lookup -------------------------------------------------------

/** Symbolic key names → actual byte sequences sent to the PTY. */
const KEY_MAP = {
  esc:    '\x1b',
  tab:    '\t',
  up:     '\x1b[A',
  down:   '\x1b[B',
  right:  '\x1b[C',
  left:   '\x1b[D',
  home:   '\x1b[H',
  end:    '\x1b[F',
  pgup:   '\x1b[5~',
  pgdn:   '\x1b[6~',
  del:    '\x1b[3~',
  bksp:   '\x7f',
  // Literal characters pass through as-is
};

function decodeKey(name) {
  if (KEY_MAP[name] !== undefined) return KEY_MAP[name];
  // Single-character literal like / - |
  if (name.length === 1) return name;
  return null;
}

// ---- modifier state (shared across all terminal tabs) -----------------------
let modCtrl = false;
let modAlt  = false;

function clearMods() {
  if (modCtrl) { modCtrl = false; updateModUI(); }
  if (modAlt)  { modAlt  = false; updateModUI(); }
}

function updateModUI() {
  const ctrlBtn = $('.key-btn[data-mod="ctrl"]');
  const altBtn  = $('.key-btn[data-mod="alt"]');
  if (ctrlBtn) ctrlBtn.classList.toggle('active', modCtrl);
  if (altBtn)  altBtn.classList.toggle('active', modAlt);
}

/** Get the active terminal entry's WebSocket-send function, or null. */
function activeEntry() {
  return activeTermId ? termTabs.get(activeTermId) : null;
}

/** Send data to the active terminal's PTY. */
function sendToActiveTerm(data) {
  const entry = activeEntry();
  if (entry) safeTermSend(entry, { type: 'term_input', data });
}

// ---- persistence helpers ---------------------------------------------------

const STORAGE_PREFIX = 'vibedeck:project:';

function readStored(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function writeStored(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

function termStorageKey() {
  return state.current ? `${STORAGE_PREFIX}${state.current}:termTabs` : null;
}

// ---- internal state --------------------------------------------------------

// Map<termId, termEntry>
const termTabs = new Map();
let activeTermId = null;
let restoring = false;

// Each entry:
// { id, ws, term, fitAddon, container, wsConnected, title, reconnectTimer, reconnectDelay }

// ---- DOM helpers -----------------------------------------------------------

function renderTermTabs() {
  const bar = $('#term-tabs');
  if (!bar) return;
  bar.innerHTML = '';

  for (const [id, entry] of termTabs) {
    const tab = document.createElement('button');
    tab.className = 'term-tab';
    if (id === activeTermId) tab.classList.add('active');
    tab.dataset.termId = id;
    tab.title = entry.title || `终端 ${id.slice(0, 8)}`;
    tab.innerHTML = `<span class="term-tab-label">${escapeHtml(entry.title || id.slice(0, 8))}</span><span class="term-tab-close" data-action="close" data-term-id="${id}">&times;</span>`;
    tab.addEventListener('click', (e) => {
      if (e.target.dataset.action === 'close') {
        e.stopPropagation();
        closeTermTab(id);
        return;
      }
      activateTermTab(id);
    });
    bar.appendChild(tab);
  }

  // "+" button to create new terminal
  const addBtn = document.createElement('button');
  addBtn.className = 'term-tab term-tab-add';
  addBtn.textContent = '+';
  addBtn.title = '新终端';
  addBtn.addEventListener('click', () => newTermTab());
  bar.appendChild(addBtn);
}

function renderTermContainer() {
  const container = $('#term-container');
  if (!container) return;

  // Show/hide terminal instances based on active tab
  for (const el of $$('.term-instance', container)) {
    const tid = el.dataset.termId;
    el.style.display = tid === activeTermId ? 'flex' : 'none';
  }

  // Fit the active terminal
  const entry = activeTermId ? termTabs.get(activeTermId) : null;
  if (entry && entry.fitAddon && entry.term) {
    requestAnimationFrame(() => {
      try { entry.fitAddon.fit(); } catch {}
    });
  }
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---- tab management --------------------------------------------------------

async function newTermTab() {
  if (!state.current) return;

  // Create TermSession on server via REST
  let session;
  try {
    session = await api(`/api/projects/${state.current}/terminals`, { method: 'POST' });
  } catch (e) {
    console.error('[terminal] failed to create session:', e);
    return;
  }

  // Add local tab entry and attach WebSocket
  addTermTabEntry(session.id, '新终端');
  connectTermWS(session.id);
  activateTermTab(session.id);
  persistTermTabs();
}

function addTermTabEntry(id, title) {
  if (termTabs.has(id)) return;

  // Create container element for xterm.js
  const parent = $('#term-container');
  const container = document.createElement('div');
  container.className = 'term-instance';
  container.dataset.termId = id;
  container.style.display = 'none';
  if (parent) parent.appendChild(container);

  termTabs.set(id, {
    id,
    ws: null,
    term: null,
    fitAddon: null,
    container,
    wsConnected: false,
    title: title || `终端 ${id.slice(0, 8)}`,
    reconnectTimer: null,
    reconnectDelay: 1000,
  });
}

function activateTermTab(id) {
  if (activeTermId === id) return;

  // Deactivate current
  if (activeTermId) {
    const prev = termTabs.get(activeTermId);
    if (prev?.container) prev.container.style.display = 'none';
  }

  activeTermId = id;

  // Activate new — create xterm if not yet initialized
  const entry = termTabs.get(id);
  if (entry) {
    if (!entry.term) {
      createTermInstance(entry);
    }
    if (entry.container) entry.container.style.display = 'flex';
    // Fit after layout
    if (entry.fitAddon) {
      requestAnimationFrame(() => {
        try { entry.fitAddon.fit(); } catch {}
      });
    }
  }

  renderTermTabs();
  renderTermContainer();
  persistTermTabs();
}

function closeTermTab(id) {
  const entry = termTabs.get(id);
  if (!entry) return;

  // Clean up
  if (entry.term) {
    try { entry.term.dispose(); } catch {}
  }
  if (entry.ws) {
    try { entry.ws.close(); } catch {}
  }
  if (entry.reconnectTimer) {
    clearTimeout(entry.reconnectTimer);
  }
  if (entry.container) {
    try { entry.container.remove(); } catch {}
  }

  termTabs.delete(id);

  // Delete TermSession on server (fire-and-forget)
  api(`/api/terminals/${id}`, { method: 'DELETE' }).catch(() => {});

  // Switch to another tab if we closed the active one
  if (activeTermId === id) {
    const remaining = [...termTabs.keys()];
    if (remaining.length > 0) {
      activateTermTab(remaining[remaining.length - 1]);
    } else {
      activeTermId = null;
    }
  }

  renderTermTabs();
  renderTermContainer();
  persistTermTabs();
}

// ---- xterm.js instance management ------------------------------------------

function createTermInstance(entry) {
  const container = entry.container;
  if (!container) return;

  const fitAddon = new window.FitAddon.FitAddon();
  const term = new window.Terminal({
    cursorBlink: true,
    cursorStyle: 'bar',
    fontSize: 14,
    fontFamily: 'Menlo, Monaco, "Courier New", monospace',
    theme: termTheme(),
  });

  term.loadAddon(fitAddon);
  term.open(container);

  // Forward keystrokes to PTY
  term.onData((data) => {
    safeTermSend(entry, { type: 'term_input', data });
  });

  // Intercept keyboard events when Ctrl/Alt modifiers are toggled on.
  // xterm.js's attachCustomKeyEventHandler fires BEFORE xterm processes the
  // event — returning false prevents xterm from handling it.
  term.attachCustomKeyEventHandler((e) => {
    if (!modCtrl && !modAlt) return true; // no modifier — let xterm handle

    const key = e.key;
    // Only intercept printable single characters
    if (key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) return true;

    e.preventDefault();

    if (modCtrl) {
      const cc = key.charCodeAt(0);
      if (cc >= 0x40 && cc <= 0x5f) {
        // @ A-Z [ \ ] ^ _ → 0x00-0x1f
        safeTermSend(entry, { type: 'term_input', data: String.fromCharCode(cc - 0x40) });
      } else if (cc >= 0x61 && cc <= 0x7a) {
        // a-z → 0x01-0x1a
        safeTermSend(entry, { type: 'term_input', data: String.fromCharCode(cc - 0x60) });
      }
    } else if (modAlt) {
      // Alt+letter: ESC prefix + letter
      safeTermSend(entry, { type: 'term_input', data: '\x1b' + key });
    }

    clearMods();
    return false; // prevent xterm from processing this key
  });

  entry.term = term;
  entry.fitAddon = fitAddon;

  // If we already have a WS connected, send resize
  if (entry.wsConnected) {
    const dims = fitAddon.proposeDimensions();
    if (dims) {
      safeTermSend(entry, { type: 'term_resize', cols: dims.cols, rows: dims.rows });
    }
  }
}

// ---- WebSocket --------------------------------------------------------------

function connectTermWS(termId) {
  const entry = termTabs.get(termId);
  if (!entry) return;
  if (entry.ws && (entry.ws.readyState === WebSocket.OPEN || entry.ws.readyState === WebSocket.CONNECTING)) return;

  const url = `${wsProto}//${location.host}/ws/term`;

  let ws;
  try {
    ws = new WebSocket(url);
  } catch (e) {
    console.error('[terminal] WS construction failed:', e);
    scheduleTermReconnect(entry);
    return;
  }

  entry.ws = ws;

  ws.onopen = () => {
    entry.reconnectDelay = 1000;
    entry.wsConnected = true;

    // Attach to the existing TermSession
    safeTermSend(entry, { type: 'term_attach', termId });
  };

  ws.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }

    switch (msg.type) {
      case 'hello':
        break;

      case 'term_attached':
        console.log('[terminal] attached to', msg.termId, 'pid:', msg.pid, 'alive:', msg.alive);
        if (!msg.alive && entry.term) {
          entry.term.write('\r\n\x1b[33m[终端进程已退出]\x1b[0m\r\n');
        }
        // Let the shell know the current background colour
        notifyShellBackground(entry);
        // Clear any stale reconnect message
        if (entry._reconnectShown && entry.term) {
          entry.term.write('\r\n\x1b[32m[已重新连接]\x1b[0m\r\n');
          entry._reconnectShown = false;
        }
        // Send current dimensions
        if (entry.fitAddon) {
          requestAnimationFrame(() => {
            try { entry.fitAddon.fit(); } catch {}
            const dims = entry.fitAddon.proposeDimensions();
            if (dims) {
              safeTermSend(entry, { type: 'term_resize', cols: dims.cols, rows: dims.rows });
            }
          });
        }
        break;

      case 'term_data':
        if (entry.term) {
          try { entry.term.write(msg.data); } catch {}
        }
        break;

      case 'term_exit':
        if (entry.term) {
          try {
            entry.term.write(`\r\n\x1b[33m[进程已退出, 代码: ${msg.exitCode}${msg.signal ? ', 信号: ' + msg.signal : ''}]\x1b[0m\r\n`);
          } catch {}
        }
        break;

      case 'term_detached':
        break;

      case 'error':
        console.error('[terminal] server error:', msg.message);
        if (msg.message.includes('not found') || msg.message.includes('not attached')) {
          // Terminal session doesn't exist on server — stop reconnecting
          if (entry.term) {
            try {
              entry.term.write(`\r\n\x1b[31m[${msg.message} — 请关闭此标签页]\x1b[0m\r\n`);
            } catch {}
          }
          // Flag to prevent reconnect on close
          entry._dead = true;
          if (entry.reconnectTimer) {
            clearTimeout(entry.reconnectTimer);
            entry.reconnectTimer = null;
          }
          try { ws.close(); } catch {}
          return;
        }
        break;

      case 'pong':
        break;
    }
  };

  ws.onclose = () => {
    const wasConnected = entry.wsConnected;
    entry.ws = null;
    entry.wsConnected = false;
    if (entry._dead) return; // terminal no longer exists on server
    if (termTabs.has(termId) && state.current) {
      if (wasConnected && activeTermId === termId && entry.term) {
        entry.term.write('\r\n\x1b[33m[连接断开, 重连中...]\x1b[0m\r\n');
        entry._reconnectShown = true;
      }
      scheduleTermReconnect(entry);
    }
  };

  ws.onerror = () => {
    entry.wsConnected = false;
    // onclose will fire next — reconnect handled there
  };
}

function scheduleTermReconnect(entry) {
  if (entry._dead) return;                                      // terminal gone on server
  if (entry.reconnectTimer) return;                             // already pending
  if (entry.ws && entry.ws.readyState === WebSocket.OPEN) return; // already connected
  entry.reconnectTimer = setTimeout(() => {
    entry.reconnectTimer = null;
    if (!termTabs.has(entry.id)) return;
    if (entry.ws && entry.ws.readyState === WebSocket.OPEN) return;
    connectTermWS(entry.id);
  }, entry.reconnectDelay);
  entry.reconnectDelay = Math.min(entry.reconnectDelay * 2, 15000);
}

function safeTermSend(entry, obj) {
  if (entry.ws && entry.ws.readyState === WebSocket.OPEN) {
    try { entry.ws.send(JSON.stringify(obj)); } catch {}
  }
}

// ---- persistence & restore -------------------------------------------------

function persistTermTabs() {
  if (restoring) return;
  const key = termStorageKey();
  if (!key) return;
  writeStored(key, {
    termIds: [...termTabs.keys()],
    activeTermId,
  });
}

async function restoreTermTabs() {
  const key = termStorageKey();
  if (!key) return;

  const saved = readStored(key);
  if (!saved || !Array.isArray(saved.termIds) || saved.termIds.length === 0) return;

  restoring = true;

  // Verify each term still exists on the server
  const validIds = [];
  for (const termId of saved.termIds) {
    try {
      const resp = await api(`/api/projects/${state.current}/terminals`);
      const found = resp.terminals?.find(t => t.id === termId);
      if (found) {
        validIds.push(termId);
      }
    } catch {
      // Skip invalid
    }
  }

  // Create tab entries and connect
  for (const termId of validIds) {
    addTermTabEntry(termId, '终端');
    connectTermWS(termId);
  }

  // Activate the previously active tab
  if (saved.activeTermId && validIds.includes(saved.activeTermId)) {
    activateTermTab(saved.activeTermId);
  } else if (validIds.length > 0) {
    activateTermTab(validIds[0]);
  }

  renderTermTabs();
  renderTermContainer();
  restoring = false;
  persistTermTabs();
}

function cleanupAllTermTabs() {
  for (const [id, entry] of termTabs) {
    if (entry.ws) {
      try { entry.ws.close(); } catch {}
      entry.ws = null;
    }
    if (entry.reconnectTimer) {
      clearTimeout(entry.reconnectTimer);
    }
    if (entry.term) {
      try { entry.term.dispose(); } catch {}
    }
    if (entry.container) {
      try { entry.container.remove(); } catch {}
    }
  }
  termTabs.clear();
  activeTermId = null;
}

// ---- public API ------------------------------------------------------------

let initDone = false;

export function initTerminal() {
  if (initDone) return;
  initDone = true;

  // Set up "new terminal" button in the empty state
  const container = $('#term-container');
  if (!container) return;

  // Observe panel activation
  const panel = $('#panel-term');
  if (!panel) return;

  const observer = new MutationObserver(() => {
    if (panel.classList.contains('active')) {
      if (termTabs.size === 0 && state.current && !restoring) {
        restoreTermTabs().then(() => {
          // If still no tabs after restore, auto-create one
          if (termTabs.size === 0) {
            newTermTab();
          }
        });
      }
      // Re-fit active terminal
      const entry = activeTermId ? termTabs.get(activeTermId) : null;
      if (entry?.fitAddon) {
        requestAnimationFrame(() => {
          try { entry.fitAddon.fit(); } catch {}
        });
      }
    }
  });
  observer.observe(panel, { attributes: true, attributeFilter: ['class'] });

  // Follow VibeDeck light/dark mode — update all terminals when body class toggles
  const bodyObserver = new MutationObserver(() => {
    syncAllTermThemes();
  });
  bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // ResizeObserver on the terminal container for auto-fit
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => {
      const entry = activeTermId ? termTabs.get(activeTermId) : null;
      if (entry?.fitAddon && panel.classList.contains('active')) {
        try { entry.fitAddon.fit(); } catch {}
      }
    });
    ro.observe(panel);
  }

  // Project switch: save current tabs (they survive on server), load new project's
  document.addEventListener('project-changed', () => {
    cleanupAllTermTabs();
    renderTermTabs();
    renderTermContainer();
    if (state.current) {
      restoreTermTabs().then(() => {
        if (termTabs.size === 0) {
          newTermTab();
        }
      });
    }
  });

  // ---- key bar ----------------------------------------------------------

  const keyBar = $('#term-keybar');
  if (!keyBar) return;

  // Direct key-stroke buttons (arrows, Esc, Tab, etc.)
  // Prevent key bar buttons from stealing focus from the terminal textarea.
  keyBar.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.key-btn')) e.preventDefault();
  });

  keyBar.addEventListener('click', (e) => {
    const btn = e.target.closest('.key-btn');
    if (!btn) return;

    // Keep focus on the terminal so the on-screen keyboard stays open
    const entry = activeEntry();
    if (entry?.term?.textarea) {
      entry.term.textarea.focus({ preventScroll: true });
    }

    // Modifier toggle
    if (btn.classList.contains('key-mod')) {
      const mod = btn.dataset.mod;
      if (mod === 'ctrl') { modCtrl = !modCtrl; modAlt = false; }
      else if (mod === 'alt') { modAlt = !modAlt; modCtrl = false; }
      updateModUI();
      return;
    }

    // Direct stroke — decode symbolic name and send to PTY
    if (btn.classList.contains('key-stroke')) {
      const raw = decodeKey(btn.dataset.key);
      if (raw) {
        sendToActiveTerm(raw);
      }
      clearMods();
    }
  });

  // Clear modifiers when tapping outside the key bar and terminal panel
  document.addEventListener('click', (e) => {
    if (!modCtrl && !modAlt) return;
    if (!e.target.closest('#term-keybar') && !e.target.closest('#panel-term')) {
      clearMods();
    }
  });
}

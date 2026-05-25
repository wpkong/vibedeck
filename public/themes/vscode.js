// VSCode — Visual Studio Code style: flat surfaces, activity-bar sidebar, blue accent.
export default {
  id: "vscode",
  name: "VSCode",
  dark: {
    "--bg": "#1e1e1e",
    "--bg-2": "#252526",
    "--bg-3": "#2d2d30",
    "--bg-elevated": "#383838",
    "--fg": "#cccccc",
    "--fg-muted": "#858585",
    "--border": "#3c3c3c",
    "--border-subtle": "#2d2d30",
    "--accent": "#007acc",
    "--accent-2": "#0098ff",
    "--accent-glow": "rgba(0, 122, 204, 0.12)",
    "--warn": "#cca700",
    "--danger": "#f44747",
    "--ok": "#4ec9b0",
    "--shadow": "0 4px 16px rgba(0,0,0,0.35)",
    "--shadow-sm": "0 1px 4px rgba(0,0,0,0.2)",
    "--shadow-inset": "inset 0 1px 0 rgba(255,255,255,0.03)",
  },
  light: {
    "--bg": "#ffffff",
    "--bg-2": "#f3f3f3",
    "--bg-3": "#ececec",
    "--bg-elevated": "#ffffff",
    "--fg": "#1f1f1f",
    "--fg-muted": "#616161",
    "--border": "#e7e7e7",
    "--border-subtle": "#ececec",
    "--accent": "#005fb8",
    "--accent-2": "#0078d4",
    "--accent-glow": "rgba(0, 95, 184, 0.08)",
    "--warn": "#b89500",
    "--danger": "#d1242f",
    "--ok": "#1a7f37",
    "--shadow": "0 2px 8px rgba(0,0,0,0.08)",
    "--shadow-sm": "0 1px 3px rgba(0,0,0,0.05)",
    "--shadow-inset": "inset 0 1px 0 rgba(255,255,255,0.8)",
  },
  codeFontFamily: '"Cascadia Code", "Fira Code", "JetBrains Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
  css: `
/* ====== VSCode: flat surfaces, activity-bar inspired sidebar ====== */

/* ---- Zero radius everywhere (VSCode is flat) ---- */
nav, button, input, select, textarea, .icon-btn, .font-btn,
.theme-mode-group, .theme-mode-group .theme-btn,
.toggle-track, .toggle-track::after,
.chat-tab, .tab-close,
.status-tag, .path-entry,
.sm-btn, .md-toggle-btn, .dialog-actions button,
.settings-panel, .plans-panel, .project-menu, .more-menu,
.edit-file-block, .badge, .chat-user, .chat-assistant,
.chat-input-wrap textarea, code, pre, .hljs {
  border-radius: 0 !important;
}

/* ---- Topbar — dark title-bar style ---- */
#topbar {
  background: #323233;
  border-bottom: 1px solid #3c3c3c;
  box-shadow: none;
  color: #cccccc;
}
#topbar select {
  background: #3c3c3c;
  border-color: #3c3c3c;
  color: #cccccc;
}
#topbar select option { color: #cccccc; background: #252526; }
#topbar .icon-btn {
  background: transparent;
  border-color: transparent;
  color: #cccccc;
}
#topbar .icon-btn:hover {
  background: rgba(255,255,255,0.08);
  color: #ffffff;
}
.conn-dot.live { box-shadow: 0 0 0 2px #323233, 0 0 8px var(--ok); }
.conn-dot.busy { box-shadow: 0 0 0 2px #323233, 0 0 8px var(--warn); }

/* ---- Sidebar — activity-bar look ---- */
#sidebar { background: #252526; border-right: 1px solid #3c3c3c; border-radius: 0; box-shadow: none; }
.side-tabs {
  background: #333333;
  border-bottom: 1px solid #3c3c3c;
  gap: 0;
}
.side-tab {
  border-radius: 0;
  margin: 0;
  padding: 7px 14px;
  font-size: 12px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #858585;
  transition: background 0.1s;
  border-bottom: 2px solid transparent;
}
.side-tab:hover:not(.active) { background: #2a2d2e; color: #cccccc; }
.side-tab.active {
  background: #37373d;
  color: #ffffff;
  font-weight: 600;
  border-bottom-color: var(--accent);
  box-shadow: none;
}
.side-tab.active::after { display: none; }

/* ---- Content area ---- */
.pane { background: #1e1e1e; }
.pane-head {
  background: #252526;
  border-bottom: 1px solid #3c3c3c;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #858585;
}

/* ---- Tabs (code/diff) ---- */
.tabs { background: #252526; border-bottom: 1px solid #3c3c3c; border-radius: 0; gap: 0; }
.tab {
  border-radius: 0;
  margin: 0;
  padding: 5px 12px;
  font-size: 12px;
  color: #858585;
}
.tab:hover:not(.active) { color: #cccccc; background: #2a2d2e; }
.tab.active { color: #ffffff; background: #1e1e1e; }
.tab.active::after { display: none; }

/* ---- Chat tabs — editor-tab style ---- */
.chat-tabs {
  background: #252526;
  border-bottom: 1px solid #3c3c3c;
  gap: 0;
}
.chat-tab {
  border-radius: 0;
  margin: 0;
  padding: 6px 12px;
  font-size: 12px;
  color: #858585;
  border-right: 1px solid #3c3c3c;
}
.chat-tab:hover { background: #2a2d2e; color: #cccccc; }
.chat-tab.active {
  color: #ffffff;
  background: #1e1e1e;
  box-shadow: none;
  border-top: 1px solid var(--accent);
  border-right: 1px solid #3c3c3c;
}
.chat-tab.active .tab-label { color: #ffffff; }
.chat-tab .tab-close:hover { background: rgba(255,255,255,0.1); }

/* ---- Chat messages ---- */
.chat-user {
  background: #2d2d30 !important;
  border: 1px solid #3c3c3c !important;
  box-shadow: none !important;
}
.chat-user .chat-body { color: #cccccc !important; }
.chat-user .chat-role { color: #858585 !important; }
.chat-assistant {
  background: #1e1e1e !important;
  border: 1px solid #3c3c3c !important;
  box-shadow: none !important;
}
.chat-assistant .chat-role { color: #569cd6 !important; }
.chat-assistant .chat-body pre {
  background: #1e1e1e;
  border: 1px solid #3c3c3c;
  box-shadow: none;
}
.chat-assistant .chat-body code { background: #2d2d30; }

/* ---- Chat form ---- */
.chat-form {
  background: #252526 !important;
  border-top: 1px solid #3c3c3c !important;
  box-shadow: none !important;
}
.chat-input-wrap textarea {
  background: #3c3c3c;
  border-color: transparent;
  color: #cccccc;
  border-radius: 0 !important;
}
.chat-input-wrap textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
.chat-input-wrap textarea::placeholder { color: #858585; }

/* ---- Buttons ---- */
.icon-btn {
  background: transparent;
  border-color: transparent;
  color: #858585;
}
.icon-btn:hover {
  background: rgba(255,255,255,0.08);
  border-color: transparent;
  color: #cccccc;
}
.font-btn {
  background: transparent;
  border-color: var(--border);
  color: #858585;
}
.font-btn:hover { background: rgba(255,255,255,0.08); border-color: var(--accent); }
.font-btn:active { background: rgba(255,255,255,0.12); }

/* ---- Settings / Plans panels ---- */
.settings-panel, .plans-panel {
  background: #252526;
  border: 1px solid #3c3c3c;
  box-shadow: 0 8px 32px rgba(0,0,0,0.4);
}
.settings-head { border-bottom: 1px solid #3c3c3c; }
.theme-mode-group {
  background: #1e1e1e;
  border-color: #3c3c3c;
}
.theme-mode-group .theme-btn:hover {
  background: rgba(255,255,255,0.08);
  color: #cccccc;
}
.theme-mode-group .theme-btn.active {
  background: rgba(0, 122, 204, 0.15);
  color: var(--accent);
  border-color: var(--accent);
  box-shadow: none;
}

/* ---- Dropdowns / Menus ---- */
.project-menu, .more-menu {
  background: #252526;
  border: 1px solid #3c3c3c;
}
.project-menu-item:hover { background: rgba(255,255,255,0.06); }

/* ---- Sidebar resize ---- */
.sidebar-resize { background: transparent; width: 4px; }
.sidebar-resize:hover, .sidebar-resize.dragging { background: var(--accent); }

/* ---- File tree ---- */
.tree-item:hover { background: #2a2d2e; }
.tree-item:active { background: #37373d; }
.tree-item.selected {
  background: rgba(0, 122, 204, 0.15);
  color: #ffffff;
  box-shadow: none;
}
.tree-item.dir > .icon::before { color: #569cd6; }

/* ---- Edit file blocks ---- */
.edit-file-block {
  background: #1e1e1e;
  border: 1px solid #3c3c3c;
}
.edit-file-header {
  background: #252526;
  border-bottom: 1px solid #3c3c3c;
}

/* ---- Code view ---- */
#code-view { background: #1e1e1e; }
#code-view code { color: #cccccc; }

/* ---- Session list ---- */
.session-list li:hover { background: #2a2d2e; }
.session-list li:active { background: #37373d; }

/* ---- Git status/log ---- */
.status-list li:hover, .log-list li:hover { background: #2a2d2e; }
.status-list li:active, .log-list li:active { background: #37373d; }
.status-list li.selected { background: rgba(0, 122, 204, 0.15); }

/* ---- Scrollbar (VSCode style) ---- */
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb {
  background: rgba(121, 121, 121, 0.4);
  border-radius: 0;
}
::-webkit-scrollbar-thumb:hover { background: rgba(100, 100, 100, 0.7); }
::-webkit-scrollbar-corner { background: transparent; }

/* ---- Highlight.js — VSCode Dark+ palette ---- */
.hljs { background: #1e1e1e !important; color: #d4d4d4 !important; }
.hljs-keyword { color: #569cd6 !important; }
.hljs-built_in { color: #4ec9b0 !important; }
.hljs-type { color: #4ec9b0 !important; }
.hljs-literal { color: #569cd6 !important; }
.hljs-number { color: #b5cea8 !important; }
.hljs-regexp { color: #d16969 !important; }
.hljs-string { color: #ce9178 !important; }
.hljs-subst { color: #d4d4d4 !important; }
.hljs-symbol { color: #4ec9b0 !important; }
.hljs-class { color: #4ec9b0 !important; }
.hljs-function { color: #dcdcaa !important; }
.hljs-title { color: #dcdcaa !important; }
.hljs-title.class_ { color: #4ec9b0 !important; }
.hljs-title.function_ { color: #dcdcaa !important; }
.hljs-params { color: #d4d4d4 !important; }
.hljs-comment { color: #6a9955 !important; }
.hljs-doctag { color: #608b4e !important; }
.hljs-meta { color: #569cd6 !important; }
.hljs-meta .hljs-keyword { color: #569cd6 !important; }
.hljs-meta .hljs-string { color: #ce9178 !important; }
.hljs-section { color: #569cd6 !important; }
.hljs-tag { color: #569cd6 !important; }
.hljs-name { color: #569cd6 !important; }
.hljs-attr { color: #9cdcfe !important; }
.hljs-attribute { color: #9cdcfe !important; }
.hljs-variable { color: #9cdcfe !important; }
.hljs-variable.language_ { color: #569cd6 !important; }
.hljs-selector-tag { color: #569cd6 !important; }
.hljs-selector-id { color: #d7ba7d !important; }
.hljs-selector-class { color: #d7ba7d !important; }
.hljs-selector-attr { color: #9cdcfe !important; }
.hljs-selector-pseudo { color: #569cd6 !important; }
.hljs-template-tag { color: #569cd6 !important; }
.hljs-template-variable { color: #9cdcfe !important; }
.hljs-addition { color: #4ec9b0 !important; }
.hljs-deletion { color: #f44747 !important; }
.hljs-quote { color: #6a9955 !important; }
.hljs-operator { color: #d4d4d4 !important; }
.hljs-emphasis { font-style: italic; color: #d4d4d4 !important; }
.hljs-strong { font-weight: bold; color: #d4d4d4 !important; }
.hljs-link { color: #569cd6 !important; text-decoration: underline; }
.hljs-bullet { color: #4ec9b0 !important; }
.hljs-code { color: #ce9178 !important; }
.hljs-formula { color: #d4d4d4 !important; }

/* ---- Misc ---- */
.badge {
  background: var(--accent) !important;
  color: #ffffff !important;
  box-shadow: none;
  border-radius: 0 !important;
}
input:focus, select:focus, textarea:focus, button:focus-visible {
  outline: none;
  border-color: var(--accent) !important;
  box-shadow: 0 0 0 1px var(--accent) !important;
}
.perm-select { background: #3c3c3c; border-color: #3c3c3c; color: #cccccc; }
.setting-input { background: #3c3c3c; border-color: #3c3c3c; color: #cccccc; }
#setting-style-select { background: #3c3c3c; border-color: #3c3c3c; color: #cccccc; }
.sm-btn {
  background: transparent;
  border-color: var(--border);
  color: #858585;
}
.sm-btn:hover { background: rgba(255,255,255,0.08); border-color: var(--accent); }
.context-usage { color: #858585 !important; }

/* ---- Status tags (file tree git status) ---- */
.status-tag {
  padding: 1px 5px;
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

/* ======================================================= */
/* ---- LIGHT MODE overrides ---- */
/* ======================================================= */
body.light #topbar {
  background: #dddddd;
  border-bottom: 1px solid #d0d0d0;
  color: #1f1f1f;
}
body.light #topbar select {
  background: #ececec;
  border-color: #d0d0d0;
  color: #1f1f1f;
}
body.light #topbar select option { color: #1f1f1f; background: #f3f3f3; }
body.light #topbar .icon-btn { color: #424242; }
body.light #topbar .icon-btn:hover {
  background: rgba(0,0,0,0.06);
  color: #1f1f1f;
}
body.light .conn-dot.live { box-shadow: 0 0 0 2px #dddddd, 0 0 8px var(--ok); }
body.light .conn-dot.busy { box-shadow: 0 0 0 2px #dddddd, 0 0 8px var(--warn); }

body.light #sidebar { background: #f3f3f3; border-right-color: #e7e7e7; }
body.light .side-tabs { background: #e8e8e8; border-bottom-color: #d0d0d0; }
body.light .side-tab { color: #616161; }
body.light .side-tab:hover:not(.active) { background: #dfdfdf; color: #1f1f1f; }
body.light .side-tab.active {
  background: #ececec;
  color: #1f1f1f;
  border-bottom-color: var(--accent);
}

body.light .pane { background: #ffffff; }
body.light .pane-head { background: #f3f3f3; border-bottom-color: #e7e7e7; }
body.light .tabs { background: #f3f3f3; border-bottom-color: #e7e7e7; }
body.light .tab { color: #616161; }
body.light .tab:hover:not(.active) { color: #1f1f1f; background: #dfdfdf; }
body.light .tab.active { color: #1f1f1f; background: #ffffff; }

body.light .chat-tabs { background: #f3f3f3; border-bottom-color: #e7e7e7; }
body.light .chat-tab { color: #616161; border-right-color: #e7e7e7; }
body.light .chat-tab:hover { background: #dfdfdf; color: #1f1f1f; }
body.light .chat-tab.active {
  color: #1f1f1f;
  background: #ffffff;
  border-top-color: var(--accent);
  border-right-color: #e7e7e7;
}

body.light .chat-user {
  background: #f3f3f3 !important;
  border-color: #e7e7e7 !important;
}
body.light .chat-user .chat-body { color: #1f1f1f !important; }
body.light .chat-user .chat-role { color: #616161 !important; }
body.light .chat-assistant {
  background: #ffffff !important;
  border-color: #e7e7e7 !important;
}
body.light .chat-assistant .chat-body pre {
  background: #ffffff;
  border-color: #e7e7e7;
}
body.light .chat-assistant .chat-body code { background: #f3f3f3; }

body.light .chat-form {
  background: #f3f3f3 !important;
  border-top-color: #e7e7e7 !important;
}
body.light .chat-input-wrap textarea {
  background: #ffffff;
  border-color: #d0d0d0;
  color: #1f1f1f;
}
body.light .chat-input-wrap textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
body.light .chat-input-wrap textarea::placeholder { color: #8e8e8e; }

body.light .settings-panel, body.light .plans-panel {
  background: #f3f3f3;
  border-color: #d0d0d0;
  box-shadow: 0 4px 16px rgba(0,0,0,0.1);
}
body.light .settings-head { border-bottom-color: #e7e7e7; }
body.light .theme-mode-group { background: #ffffff; border-color: #e7e7e7; }
body.light .theme-mode-group .theme-btn:hover { background: rgba(0,0,0,0.04); }
body.light .theme-mode-group .theme-btn.active {
  background: rgba(0, 95, 184, 0.1);
  color: var(--accent);
  border-color: var(--accent);
}

body.light .project-menu, body.light .more-menu {
  background: #f3f3f3;
  border-color: #d0d0d0;
}
body.light .project-menu-item:hover { background: rgba(0,0,0,0.04); }

body.light .tree-item:hover { background: #e8e8e8; }
body.light .tree-item:active { background: #dfdfdf; }
body.light .tree-item.selected {
  background: rgba(0, 95, 184, 0.1);
  color: #1f1f1f;
}

body.light .edit-file-block { background: #ffffff; border-color: #e7e7e7; }
body.light .edit-file-header { background: #f3f3f3; border-bottom-color: #e7e7e7; }

body.light #code-view { background: #ffffff; }
body.light #code-view code { color: #1f1f1f; }

body.light .session-list li:hover { background: #e8e8e8; }
body.light .session-list li:active { background: #dfdfdf; }
body.light .status-list li:hover, body.light .log-list li:hover { background: #e8e8e8; }
body.light .status-list li:active, body.light .log-list li:active { background: #dfdfdf; }
body.light .status-list li.selected { background: rgba(0, 95, 184, 0.1); }

body.light .sidebar-resize:hover, body.light .sidebar-resize.dragging { background: var(--accent); }

body.light .icon-btn:hover { background: rgba(0,0,0,0.06); }
body.light .font-btn:hover { background: rgba(0,0,0,0.06); }
body.light .font-btn:active { background: rgba(0,0,0,0.1); }
body.light .sm-btn:hover { background: rgba(0,0,0,0.06); }
body.light .perm-select { background: #ffffff; border-color: #d0d0d0; color: #1f1f1f; }
body.light .setting-input { background: #ffffff; border-color: #d0d0d0; color: #1f1f1f; }
body.light #setting-style-select { background: #ffffff; border-color: #d0d0d0; color: #1f1f1f; }

/* ---- Light mode HLJS — VSCode Light+ palette ---- */
body.light .hljs { background: #ffffff !important; color: #1f1f1f !important; }
body.light .hljs-keyword { color: #0000ff !important; }
body.light .hljs-built_in { color: #267f99 !important; }
body.light .hljs-type { color: #267f99 !important; }
body.light .hljs-literal { color: #0000ff !important; }
body.light .hljs-number { color: #098658 !important; }
body.light .hljs-regexp { color: #811f3f !important; }
body.light .hljs-string { color: #a31515 !important; }
body.light .hljs-subst { color: #1f1f1f !important; }
body.light .hljs-symbol { color: #267f99 !important; }
body.light .hljs-class { color: #267f99 !important; }
body.light .hljs-function { color: #795e26 !important; }
body.light .hljs-title { color: #795e26 !important; }
body.light .hljs-title.class_ { color: #267f99 !important; }
body.light .hljs-title.function_ { color: #795e26 !important; }
body.light .hljs-params { color: #1f1f1f !important; }
body.light .hljs-comment { color: #008000 !important; }
body.light .hljs-doctag { color: #6a9955 !important; }
body.light .hljs-meta { color: #0000ff !important; }
body.light .hljs-meta .hljs-keyword { color: #0000ff !important; }
body.light .hljs-meta .hljs-string { color: #a31515 !important; }
body.light .hljs-section { color: #0000ff !important; }
body.light .hljs-tag { color: #800000 !important; }
body.light .hljs-name { color: #800000 !important; }
body.light .hljs-attr { color: #0451a5 !important; }
body.light .hljs-attribute { color: #0451a5 !important; }
body.light .hljs-variable { color: #001080 !important; }
body.light .hljs-variable.language_ { color: #0000ff !important; }
body.light .hljs-selector-tag { color: #800000 !important; }
body.light .hljs-selector-id { color: #800000 !important; }
body.light .hljs-selector-class { color: #800000 !important; }
body.light .hljs-selector-attr { color: #0451a5 !important; }
body.light .hljs-selector-pseudo { color: #800000 !important; }
body.light .hljs-template-tag { color: #800000 !important; }
body.light .hljs-template-variable { color: #001080 !important; }
body.light .hljs-addition { color: #098658 !important; }
body.light .hljs-deletion { color: #a31515 !important; }
body.light .hljs-quote { color: #008000 !important; }
body.light .hljs-operator { color: #1f1f1f !important; }
body.light .hljs-emphasis { font-style: italic; color: #1f1f1f !important; }
body.light .hljs-strong { font-weight: bold; color: #1f1f1f !important; }
body.light .hljs-link { color: #0000ff !important; }
body.light .hljs-bullet { color: #267f99 !important; }
body.light .hljs-code { color: #a31515 !important; }
body.light .hljs-formula { color: #1f1f1f !important; }
`,
};

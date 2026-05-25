# VibeDeck

<p align="center">
  <img src="public/logo.png" alt="VibeDeck" width="120" height="120">
</p>

<p align="center">
  <b>VibeDeck</b> — Self-hosted web-based "vibe coding" tool
</p>

<p align="center">
  <a href="README.zh-CN.md">🇨🇳 简体中文</a>
</p>

---

## What is VibeDeck?

**VibeDeck** (npm package `vibedeck`, CLI entry `vibe`) runs on your own machine and exposes local AI tools (Claude Code, DeepSeek-TUI, Kimi Code) through a web interface. Open it in your browser — on desktop or mobile — and chat with AI while browsing file trees, reading code, and checking git status / diffs in real time.

Your code stays local. Your AI credentials stay local. The browser is just a window into your own machine.

## Why VibeDeck?

| Benefit | What it means for you |
|---------|----------------------|
| **Self-hosted** | No code or credentials ever leave your machine. Your projects, your API keys, your data. |
| **Mobile-first** | Vibe code from your phone or iPad on the same WiFi. The responsive UI adapts from desktop sidebar to mobile drawer layout automatically. |
| **Multi-adapter** | Claude (SDK), DeepSeek-TUI, Kimi Code in one interface. Switch adapters per project or even per chat. |
| **Shared sessions** | Open the same conversation on your laptop and phone simultaneously. Both see the same live stream, same file edits, same git status. |
| **Zero frontend build** | No webpack, no vite, no build step. The frontend is plain HTML/CSS/JS served directly from `public/`. Hack it instantly. |
| **Git-native** | Multi-repo awareness (root + subdirectories). See status, log, diff — including synthesized diffs for untracked files. |
| **Interactive permissions** | Tool calls (file edits, bash commands) can be approved or denied interactively. Switch between `acceptEdits`, `plan`, `bypassPermissions`, and `default` modes on the fly. |

## Screenshots

| Desktop | Mobile |
|---------|--------|
| ![Desktop Screenshot](assets/screenshot-desktop.png) | ![Mobile Screenshot](assets/screenshot-mobile.jpg) |

## Feature Highlights

### 🤖 Multi-Adapter AI Support
Connect to **Claude Code** (via `@anthropic-ai/claude-agent-sdk`), **DeepSeek-TUI**, or **Kimi Code CLI** — all from the same web UI. Switch adapters per project or per chat. Historical sessions from all three providers are listed in one unified sidebar.

### 💬 Real-Time Streaming Chat
- Streamed responses with live rendering of **thinking**, **tool_use**, and **tool_result** blocks
- **Multi-Chat tabs** — run multiple conversations in parallel
- **Queue system** — if a turn is in progress, new messages queue up instead of being rejected
- **Scroll-back hint** — auto-shows a shortcut bar to jump back to the latest user message when it scrolls out of view

### 📁 File Tree & Code Viewer
- Browse the full project file tree with **git status coloring** (modified / added / deleted / untracked)
- Click any file to view source with **syntax highlighting** (highlight.js)
- **Diff rendering** — unified or side-by-side view for tracked and untracked files
- **Markdown preview** with proxy-rewritten links
- File tree **auto-refreshes** when files change on disk

### 🌿 Deep Git Integration
- Multi-repo awareness (project root + one level of subdirectories)
- `git status`, `log`, and `diff` in real time
- Synthesized "new file" diffs for **untracked** files
- Branch name and upstream status shown in the sidebar

### 🖥️ In-Browser Terminal
A real PTY terminal (powered by `node-pty` + xterm.js) inside the "Terminal" tab:
- **Multi-tab** support
- **Persistent sessions** — survive page refreshes
- Follows the app's light / dark theme
- On-screen modifier key bar for mobile

### 🎨 Themes & Customization
- Built-in theme discovery from `public/themes/`
- Save your current visual state (colors, fonts, spacing) as a **custom user theme**
- Light / dark / auto color scheme toggle
- Global font-size controls (chat, code, UI)
- **Custom page title** and draggable sidebar width
- **Language switch** (简体中文 / English) in the settings panel

### ⚡ Project Functions
Drop a `.vibe/functions.json` in your project root to define one-click commands (e.g. run tests, build, lint). Functions appear in the ⚡ menu and execute on the server with output streamed back.

### 📋 Plans, TODOs & Logs
- **Plans preview** — browse `.md` plan files in the project
- **TODO panel** — AI-generated TODO lists are extracted and displayed in a dedicated panel
- **Logs panel** — view server-side logs by date, streamed via REST

### 🔌 Environment Presets
Define named environment variable presets (e.g. API keys, feature flags) and inject them into the AI adapter's process on a per-chat basis.

### 💰 API Balance Tracking
Built-in balance panels for **DeepSeek** and **Kimi** — paste request headers from the browser devtools to monitor token usage and remaining quota.

## Quick Start

Prerequisites: Node.js ≥ 18, logged in to Claude Code (valid credentials in `~/.claude/`), `git` optional.

```bash
npm install -g vibedeck   # or: npm install + npm start
vibe                      # http://0.0.0.0:5174
```

Then open `http://localhost:5174` on your computer, or `http://<your-lan-ip>:5174` on your phone (same WiFi).

## Production Deployment

For the best experience (auto-restart on crash, public access, HTTPS), we recommend:

### PM2 Process Guarding

Keep VibeDeck alive with [PM2](https://pm2.keymetrics.io/):

```bash
npm install -g pm2

# Start with PM2
pm2 start "$(which vibe)" --name vibedeck

# Or with custom env
pm2 start "$(which vibe)" --name vibedeck --env production

# Save PM2 config so it auto-starts on boot
pm2 save
pm2 startup
```

View logs: `pm2 logs vibedeck` · Restart: `pm2 restart vibedeck` · Stop: `pm2 stop vibedeck`

### FRP Public Network Mapping

To access VibeDeck from outside your LAN, use [FRP](https://github.com/fatedier/frp) (Fast Reverse Proxy):

**On your server (frps.ini):**
```ini
[common]
bind_port = 7000
```

**On your local machine (frpc.ini):**
```ini
[common]
server_addr = your-server-ip
server_port = 7000

[vibedeck]
type = http
local_port = 5174
custom_domains = vibe.yourdomain.com
```

Then put nginx in front with HTTPS (Let's Encrypt) and Basic Auth for security. The frontend already auto-selects `wss://` / `ws://` based on `location.protocol`, so no extra WebSocket handling is needed.

> ⚠️ **Security reminder:** VibeDeck exposes your local AI tools and file system. Always add authentication (e.g. nginx Basic Auth) when exposing to the public internet.

## How to Use

### 1. Add a project

Click "⋯ → Add Project", enter the local path to your repo. VibeDeck will index the file tree and git state.

### 2. Start a chat

Select your AI adapter from the dropdown (Claude / DeepSeek / Kimi), then click "+ New Chat". Each chat is a **Task** — a persistent conversation container with its own event history.

### 3. Chat with files and git in context

Type your prompt and hit send. While the AI responds, you can:
- Browse the file tree on the left
- Click any file to view its contents (with syntax highlighting)
- Switch to the Git tab to see modified files and diffs
- Pin the latest message to keep context visible
- Queue additional messages while a turn is running

### 4. Permission modes

The permission dropdown controls how aggressive the AI can be:
- **`acceptEdits`** — Automatically approve file edits; ask for bash commands
- **`plan`** — AI describes what it would do; you confirm step by step
- **`bypassPermissions`** — Allow everything (use with caution)
- **`default`** — Ask for every tool call

When a tool needs approval, a card appears in the chat. Approve, deny, or modify the tool input before allowing it.

### 5. Multi-device sync

Open the same Task on another device: it attaches to the same backend Task, replays all history events, and receives the live stream. You can start coding on your laptop and continue monitoring from your phone.

### 6. Resume history sessions

The sidebar shows past sessions from disk (Claude jsonl, DeepSeek json, Kimi wire). Click one to attach to its Task — or create a new Task bound to that session ID. Your conversation history is always recoverable.

### 7. Terminal panel

The "Terminal" tab gives you an in-browser terminal for the project directory, powered by `node-pty` + xterm.js. Open multiple tabs; sessions persist across page reloads.

### 8. Explore the extras

- **⚡ Functions** — define `.vibe/functions.json` for one-click project commands
- **📋 Plans** — preview markdown plan files
- **✅ TODO** — view AI-extracted task lists
- **📄 Logs** — inspect server logs
- **💰 API Balance** — track DeepSeek / Kimi token usage
- **⚙️ Settings** — themes, font sizes, language, custom title, sidebar width

## Development

```bash
git clone <repo>
cd vibedeck
npm install
npm run dev    # node --watch auto-reload. No manual restart needed.
```

The server runs on Express + WebSocket (`ws`). The frontend is vanilla ES modules — edit any file in `public/` and refresh.

## Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `VIBEDECK_PORT` | `5174` | Listen port |
| `VIBEDECK_HOST` | `0.0.0.0` | Listen address (`127.0.0.1` to restrict to localhost) |
| `VIBEDECK_DEEPSEEK_BIN` | `deepseek-tui` | DeepSeek-TUI binary path |
| `VIBEDECK_KIMI_BIN` | `kimi` | Kimi CLI binary path |
| `VIBEDECK_CODEX_BIN` | `codex` | Codex CLI binary path (reserved) |

## Adapter Status

| Adapter | Status | Connection |
|---------|--------|------------|
| Claude | ✅ Battle-tested | `@anthropic-ai/claude-agent-sdk` (in-process, no CLI spawn) |
| DeepSeek | ✅ Basic support | Spawn `deepseek-tui` CLI |
| Kimi | ✅ Basic support | Spawn `kimi` CLI |
| Codex | 🔜 Reserved | Not yet implemented |

> **Note:** Only the **Claude** adapter has been used extensively in daily development. DeepSeek and Kimi adapters work but have not gone through heavy real-world testing. If you run into issues or improvements, PRs are very welcome!

## Architecture Notes

- **Task** (backend) = one conversation entity. Owned by the server, persisted to `~/.vibedeck/tasks.json`.
- **Chat** (frontend) = one browser tab attached to a Task. Many Chats can attach to one Task.
- **Session** (adapter) = the AI's own conversation identifier (Claude `session_id`, Kimi `--resume`, etc.). Bound to a Task after the first message.

Events flow: Adapter → Task buffer → broadcast to all attached Chat sinks. New Chat attach = instant buffer replay + live events.

## License

MIT

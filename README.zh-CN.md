# VibeDeck

<p align="center">
  <img src="public/logo.png" alt="VibeDeck" width="120" height="120">
</p>

<p align="center">
  <b>VibeDeck</b> — 自托管的网页版 "vibe coding" 工具
</p>

<p align="center">
  <a href="README.md">🇺🇸 English</a>
</p>

---

## VibeDeck 是什么？

**VibeDeck**（npm 包名 `vibedeck`，可执行入口 `vibe`）跑在你的本机上，把本地 AI 工具（Claude Code、DeepSeek-TUI、Kimi Code）的能力通过一个网页界面暴露出来。在浏览器里（电脑或手机）与 AI 对话，同时实时浏览文件树、查看代码、检查 git 状态 / diff。

你的代码留在本地。你的 AI 凭证留在本地。浏览器只是你本机的一扇窗。

## 为什么选择 VibeDeck？

| 优势 | 对你的意义 |
|------|-----------|
| **自托管** | 代码和凭证永远不会离开你的机器。你的项目、你的 API Key、你的数据。 |
| **移动优先** | 在同一 WiFi 下用手机或 iPad 也能 vibe coding。响应式 UI 自动适配：桌面端固定侧边栏，移动端抽屉式布局。 |
| **多适配器** | Claude（SDK）、DeepSeek-TUI、Kimi Code 统一在一个界面。可以按项目甚至按对话切换适配器。 |
| **会话共享** | 同一对话同时在笔记本和手机上打开，两边看到完全一致的实时流、文件编辑、git 状态。 |
| **前端零构建** | 没有 webpack、没有 vite、没有构建步骤。前端就是纯 HTML/CSS/JS，直接从 `public/` 提供。想改就改，即时生效。 |
| **原生 Git 感知** | 多仓库感知（项目根 + 子目录）。查看 status、log、diff —— 包括为 untracked 文件合成的新文件 diff。 |
| **交互式权限** | 工具调用（文件编辑、bash 命令）可以交互式审批。随时在 `acceptEdits`、`plan`、`bypassPermissions`、`default` 四种模式间切换。 |

## 功能亮点

### 🤖 多适配器 AI 支持
统一接入 **Claude Code**（`@anthropic-ai/claude-agent-sdk`）、**DeepSeek-TUI**、**Kimi Code CLI**。可按项目或按对话切换适配器。三种适配器的历史 session 在同一个侧边栏中统一展示。

### 💬 实时流式对话
- 流式输出，实时渲染 **thinking**、**tool_use**、**tool_result** 块
- **多 Chat 标签页** —— 同时运行多段对话
- **排队发送** —— 当前 turn 运行时，新消息自动排队而非被拒
- **快捷回滚提示** —— 最新消息滚出视野后，顶部自动出现快捷条，点击即可跳回

### 📁 文件树 & 代码查看
- 完整项目文件树，带 **git 状态着色**（修改/新增/删除/未跟踪）
- 点击任意文件查看源码，带 **语法高亮**（highlight.js）
- **Diff 渲染** —— 支持统一格式和并排格式，tracked 和 untracked 文件均可
- **Markdown 预览**，聊天中的外部链接自动走代理
- 文件树在磁盘变更时**自动刷新**

### 🌿 深度 Git 集成
- 多仓库感知（项目根 + 一层子目录）
- 实时 `git status`、`log`、`diff`
- 为 **untracked** 文件合成 "new file" diff
- 侧边栏显示分支名和 upstream 状态

### 🖥️ 浏览器内终端
"终端" 标签页提供真正的 PTY 终端（`node-pty` + xterm.js）：
- **多标签**支持
- **持久化 session** —— 刷新页面不丢失
- 跟随应用的浅色/深色主题
- 移动端专用 modifier 按键栏

### 🎨 主题与个性化
- 从 `public/themes/` 自动发现内置主题
- 将当前视觉状态保存为**自定义用户主题**（颜色、字体、间距）
- 浅色 / 深色 / 自动 色彩模式切换
- 独立调节聊天、代码、UI 字体大小
- **自定义页面标题**、侧边栏宽度拖拽调整
- 设置面板支持**语言切换**（简体中文 / English）

### ⚡ 项目功能（Functions）
在项目根目录放置 `.vibe/functions.json`，定义一键执行命令（如测试、构建、lint）。功能出现在 ⚡ 菜单中，服务端执行，输出实时回流。

### 📋 计划预览、TODO 与日志
- **计划预览** —— 浏览项目中的 `.md` plan 文件
- **TODO 面板** —— AI 生成的 TODO 列表自动提取，独立面板展示
- **日志面板** —— 按日期查看服务端日志，REST 流式加载

### 🔌 环境变量预设
定义具名的环境变量预设（如 API Key、功能开关），按对话注入到 AI 适配器进程中。

### 💰 API 余额追踪
内置 **DeepSeek** 和 **Kimi** 余额面板：从浏览器开发者工具复制请求头，即可监控 token 用量和剩余额度。

## 快速开始

前置：Node.js ≥ 18，已登录过 Claude Code（即 `~/.claude/` 中有有效凭证），`git` 可选。

```bash
npm install -g vibedeck   # 或：npm install + npm start
vibe                      # http://0.0.0.0:5174
```

然后在电脑打开 `http://localhost:5174`，或在手机（同一 WiFi）打开 `http://<本机局域网 IP>:5174`。

## 生产部署

为了获得最佳体验（崩溃自动重启、公网访问、HTTPS），我们建议：

### PM2 进程守护

使用 [PM2](https://pm2.keymetrics.io/) 保持 VibeDeck 持续运行：

```bash
npm install -g pm2

# 用 PM2 启动
pm2 start "$(which vibe)" --name vibedeck

# 或带自定义环境变量
pm2 start "$(which vibe)" --name vibedeck --env production

# 保存 PM2 配置，开机自启
pm2 save
pm2 startup
```

查看日志：`pm2 logs vibedeck` · 重启：`pm2 restart vibedeck` · 停止：`pm2 stop vibedeck`

### FRP 公网映射

要从外网访问 VibeDeck，使用 [FRP](https://github.com/fatedier/frp)（Fast Reverse Proxy）：

**服务端（frps.ini）：**
```ini
[common]
bind_port = 7000
```

**本地机器（frpc.ini）：**
```ini
[common]
server_addr = your-server-ip
server_port = 7000

[vibedeck]
type = http
local_port = 5174
custom_domains = vibe.yourdomain.com
```

然后在前面套上 nginx + HTTPS（Let's Encrypt）+ Basic Auth。前端已按 `location.protocol` 自动选择 `wss://` / `ws://`，无需额外处理 WebSocket。

> ⚠️ **安全提醒：** VibeDeck 暴露了你本地的 AI 工具和文件系统。公开到互联网时，**务必**添加身份认证（如 nginx Basic Auth）。

## 使用指南

### 1. 添加项目

点击顶部 "⋯ → 添加项目"，输入本地仓库路径。VibeDeck 会自动索引文件树和 git 状态。

### 2. 开始对话

在下拉框中选择 AI 提供商（Claude / DeepSeek / Kimi），然后点击 "+ 新对话"。每个对话是一个 **Task** —— 一个持久的对话容器，拥有独立的事件历史。

### 3. 带着文件和 git 上下文聊天

输入提示并发送。AI 回复时，你可以：
- 在左侧浏览文件树
- 点击任意文件查看内容（带语法高亮）
- 切换到 Git 标签页查看变更文件和 diff
- 点击 pinned 提示条，快速定位到最新消息
- 当前 turn 运行时，新消息自动排队等待

### 4. 权限模式

权限下拉框控制 AI 的"手脚"有多大胆：
- **`acceptEdits`** —— 自动批准文件编辑；bash 命令仍需询问
- **`plan`** —— AI 只描述它打算做什么；你逐条确认
- **`bypassPermissions`** —— 全部放行（谨慎使用）
- **`default`** —— 每个工具调用都询问

当工具需要审批时，对话中会出现审批卡片。你可以批准、拒绝，或修改输入后再放行。

### 5. 多设备同步

在另一台设备上打开同一个 Task：它会 attach 到同一个后端 Task，回放全部历史事件，并接入实时流。你可以在笔记本上开始编码，在手机上继续旁观或参与。

### 6. 恢复历史会话

侧边栏展示磁盘上的历史 session（Claude 的 jsonl、DeepSeek 的 json、Kimi 的 wire）。点击即可 attach 到对应的 Task —— 或创建一个绑定到该 session ID 的新 Task。对话历史永远可恢复。

### 7. 终端面板

"终端" 标签页提供项目目录下的浏览器内终端，基于 `node-pty` + xterm.js。支持多标签，session 在页面刷新后仍然保留。

### 8. 探索更多功能

- **⚡ 功能** —— 在项目根放置 `.vibe/functions.json` 定义一键命令
- **📋 计划预览** —— 浏览 Markdown 计划文件
- **✅ TODO** —— 查看 AI 提取的任务列表
- **📄 日志** —— 查看服务端日志
- **💰 API 余额** —— 追踪 DeepSeek / Kimi 的 token 用量
- **⚙️ 设置** —— 主题、字体大小、语言、自定义标题、侧边栏宽度

## 开发

```bash
git clone <repo>
cd vibedeck
npm install
npm run dev    # node --watch 自动重载，无需手动重启
```

后端基于 Express + WebSocket（`ws`）。前端是原生 ES 模块 —— 直接修改 `public/` 下的文件，刷新页面即可。

## 环境变量

| 变量 | 默认值 | 用途 |
|------|--------|------|
| `VIBEDECK_PORT` | `5174` | 监听端口 |
| `VIBEDECK_HOST` | `0.0.0.0` | 监听地址（设为 `127.0.0.1` 可限制仅本机访问） |
| `VIBEDECK_DEEPSEEK_BIN` | `deepseek-tui` | DeepSeek-TUI 二进制路径 |
| `VIBEDECK_KIMI_BIN` | `kimi` | Kimi CLI 二进制路径 |
| `VIBEDECK_CODEX_BIN` | `codex` | Codex CLI 二进制路径（预留） |

## 适配器状态

| 适配器 | 状态 | 连接方式 |
|--------|------|---------|
| Claude | ✅ 久经实战 | `@anthropic-ai/claude-agent-sdk`（同进程，不 spawn CLI） |
| DeepSeek | ✅ 基础支持 | 启动 `deepseek-tui` CLI |
| Kimi | ✅ 基础支持 | 启动 `kimi` CLI |
| Codex | 🔜 预留 | 尚未实现 |

> **说明：** 目前只有 **Claude** 适配器在日常开发中被大量、长期使用。DeepSeek 和 Kimi 适配器虽然可用，但尚未经过充分的实战测试。如果你在使用过程中发现问题，或有改进建议，非常欢迎提交 PR！

## 架构说明

- **Task**（后端）= 一个对话实体。由服务端持有，持久化到 `~/.vibedeck/tasks.json`。
- **Chat**（前端）= 一个浏览器标签页 attach 到某个 Task。多个 Chat 可以同时 attach 到同一个 Task。
- **Session**（适配器）= AI 底层的会话标识（Claude 的 `session_id`、Kimi 的 `--resume` 等）。首条消息后绑定到 Task。

事件流向：适配器 → Task buffer → 广播给所有 attach 的 Chat sink。新 Chat attach = 立即回放 buffer + 接入实时增量。

## License

MIT

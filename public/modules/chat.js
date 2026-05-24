import { state, $, $$, escapeHtml, activeChat, adapterRole, displayPath } from './core.js';
import { renderMarkdown, stripIdeTags, looksLikeFilePath, highlightToolCode } from './markdown.js';
import { openFile, isPlanFile } from './files.js';
import { openPlan, togglePlansPanel } from './plans.js';
import { setActive } from './ui.js';

export function currentChatContainer() {
  const s = activeChat();
  if (s && s.chatRoot) return s.chatRoot;
  return $('#chat-log');
}

export function appendOrPrepend(el, opts) {
  const container = currentChatContainer();
  if (opts && opts.prepend && opts.before) {
    container.insertBefore(el, opts.before.nextSibling);
  } else {
    container.appendChild(el);
  }
}

let _msgIdSeq = 0;

export function addUser(text, opts) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-user';
  el.id = `msg-${++_msgIdSeq}`;
  el.dataset.msgId = el.id;
  el.innerHTML = '<div class="chat-role">你</div><div class="chat-body"></div>';
  el.querySelector('.chat-body').textContent = stripIdeTags(text);
  appendOrPrepend(el, opts);
  if (!opts) scrollChatToBottom();
  return el;
}

export function addAssistant(text, kind, opts) {
  const el = document.createElement('div');
  const isThinking = kind === 'thinking';
  el.className = `chat-msg ${isThinking ? 'chat-thinking' : 'chat-assistant'}`;

  if (isThinking) {
    // Collapse all previous thinking blocks — only the newest stays open
    currentChatContainer().querySelectorAll('.thinking-details').forEach((d) => d.removeAttribute('open'));
    el.innerHTML = `
      <details class="thinking-details" ${state.thinkingOpen ? 'open' : ''}>
        <summary class="chat-role">💭 思考</summary>
        <div class="chat-body"></div>
      </details>`;
    const body = el.querySelector('.chat-body');
    body.textContent = (text || '').trim();
  } else {
    const s = activeChat();
    const roleAdapter = s?.adapter || state.currentAdapter;
    el.innerHTML = `<div class="chat-role">${adapterRole(roleAdapter)}</div><div class="chat-body"></div>`;
    const body = el.querySelector('.chat-body');
    if (text) {
      body.innerHTML = renderMarkdown(text);
      // Mark code elements that look like file paths for visual cue
      body.querySelectorAll('code').forEach((c) => {
        if (looksLikeFilePath(c.textContent.trim())) c.classList.add('file-ref');
      });
    }
  }
  appendOrPrepend(el, opts);
  if (!opts) maybeScrollChatToBottom();
  return el;
}

export function addSystem(text, opts) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-system';
  el.textContent = text;
  appendOrPrepend(el, opts);
  if (!opts) maybeScrollChatToBottom();
  return el;
}

// Explicit turn-end separator. Always rendered when a turn finishes, regardless of
// whether the model produced final text — this makes round boundaries obvious.
export function addTurnEnd(meta, opts) {
  const el = document.createElement('div');
  const isError = meta && meta.isError;
  el.className = 'chat-msg chat-turn-end' + (isError ? ' is-error' : '');
  const parts = [];
  parts.push(isError ? '本轮异常结束' : '本轮结束');
  if (meta && typeof meta.durationMs === 'number' && meta.durationMs > 0) {
    parts.push(`${(meta.durationMs / 1000).toFixed(1)}s`);
  }
  if (meta && typeof meta.costUsd === 'number' && meta.costUsd > 0) {
    parts.push(`$${meta.costUsd.toFixed(4)}`);
  }
  const label = document.createElement('span');
  label.className = 'turn-end-label';
  label.textContent = parts.join(' · ');
  el.appendChild(label);
  appendOrPrepend(el, opts);
  if (!opts) maybeScrollChatToBottom();
  return el;
}

export function addError(text) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-error';
  el.textContent = '⚠ ' + text;
  currentChatContainer().appendChild(el);
  scrollChatToBottom();
}

// --- TODO tracking (for the floating panel) ---
export function addTodoList(items) {
  if (!items || !items.length) return;
  // Refresh the floating panel if it's open
  renderTodosPanel();

  const el = document.createElement('div');
  el.className = 'chat-msg chat-todo';
  const done = items.filter((i) => i.status === 'completed').length;
  const total = items.length;
  const parts = items.map((i) => {
    const icon = i.status === 'completed' ? '✓' : i.status === 'in_progress' ? '○' : '·';
    const cls = i.status === 'completed' ? 'done' : i.status === 'in_progress' ? 'active' : '';
    return `<span class="todo-item ${cls}">${icon} ${escapeHtml(i.content || i.activeForm || '')}</span>`;
  });
  el.innerHTML = `
    <div class="chat-role">📋 任务 (${done}/${total})</div>
    <div class="chat-body todo-body">${parts.join('\n')}</div>`;
  currentChatContainer().appendChild(el);
  scrollChatToBottom();
}

// --- floating TODO panel ---
export function toggleTodosPanel(show) {
  const panel = $('#todos-panel');
  if (!panel) return;
  if (show == null) {
    panel.hidden = !panel.hidden;
  } else {
    panel.hidden = !show;
  }
  if (!panel.hidden) {
    renderTodosPanel();
  }
}

export function refreshTodosPanel() {
  const panel = $('#todos-panel');
  if (!panel || panel.hidden) return;
  renderTodosPanel();
}

function renderTodosPanel() {
  const panel = $('#todos-panel');
  const content = $('#todos-content');
  if (!panel || panel.hidden || !content) return;

  // Find the latest todo_list from the active chat's events
  const s = activeChat();
  let items = null;
  if (s && s.events) {
    for (let i = s.events.length - 1; i >= 0; i--) {
      if (s.events[i].type === 'todo_list') {
        items = s.events[i].items;
        break;
      }
    }
  }

  if (!items || !items.length) {
    content.innerHTML = '<div class="todos-empty">暂无 TODO</div>';
    return;
  }

  const done = items.filter((i) => i.status === 'completed').length;
  const total = items.length;
  const parts = items.map((i) => {
    const icon = i.status === 'completed' ? '✅' : i.status === 'in_progress' ? '🔄' : '⬜';
    const cls = i.status === 'completed' ? 'done' : i.status === 'in_progress' ? 'active' : 'pending';
    return `<div class="todos-item ${cls}">
      <span class="todos-item-icon">${icon}</span>
      <span class="todos-item-text">${escapeHtml(i.content || i.activeForm || '')}</span>
    </div>`;
  });

  content.innerHTML = `
    <div class="todos-summary">共 ${total} 项，已完成 ${done} 项</div>
    ${parts.join('')}`;
}

$('#btn-todos-close')?.addEventListener('click', () => toggleTodosPanel(false));

export function addAskUserQuestion(questions, toolUseId) {
  if (!questions || !questions.length) return;
  const el = document.createElement('div');
  el.className = 'chat-msg chat-ask-user';
  el.dataset.toolUseId = toolUseId || '';

  const answers = {}; // question text -> answer

  // Build HTML for each question
  const parts = [];
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    parts.push(`<div class="ask-question-item" data-idx="${i}">`);
    parts.push(`<div class="ask-question-text">${escapeHtml(q.question || '')}</div>`);

    if (q.options && q.options.length) {
      // Multiple choice
      const inputType = q.multiSelect ? 'checkbox' : 'radio';
      const name = `ask-q-${i}-${toolUseId || Date.now()}`;
      parts.push(`<div class="ask-options">`);
      for (let j = 0; j < q.options.length; j++) {
        const opt = q.options[j];
        parts.push(`
          <label class="ask-option">
            <input type="${inputType}" name="${name}" value="${escapeHtml(opt.label || '')}" data-qidx="${i}">
            <span class="ask-opt-label">${escapeHtml(opt.label || '')}</span>
            ${opt.description ? `<span class="ask-opt-desc">${escapeHtml(opt.description)}</span>` : ''}
          </label>`);
      }
      parts.push(`</div>`);
    } else {
      // Free text
      parts.push(`<input type="text" class="ask-answer-input" placeholder="输入回答..." data-qidx="${i}" autocomplete="off">`);
    }
    parts.push(`</div>`);
  }

  parts.push(`<button class="ask-answer-btn">回答</button>`);

  el.innerHTML = `
    <div class="chat-role">❓ 提问</div>
    <div class="ask-questions-wrap">${parts.join('')}</div>`;

  const btn = el.querySelector('.ask-answer-btn');

  const collectAnswers = () => {
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const key = q.question;
      if (q.options && q.options.length) {
        if (q.multiSelect) {
          const checked = el.querySelectorAll(`input[data-qidx="${i}"]:checked`);
          answers[key] = Array.from(checked).map(c => c.value).join(', ');
        } else {
          const checked = el.querySelector(`input[data-qidx="${i}"]:checked`);
          answers[key] = checked ? checked.value : '';
        }
      } else {
        const input = el.querySelector(`input[data-qidx="${i}"]`);
        answers[key] = input ? input.value.trim() : '';
      }
    }
  };

  const submitAnswer = () => {
    collectAnswers();
    // Check all questions have answers
    for (const q of questions) {
      if (!answers[q.question]) {
        addError(`请回答: ${q.question}`);
        return;
      }
    }
    const s = activeChat();
    if (s && s.ws && s.ws.readyState === 1) {
      s.ws.send(JSON.stringify({
        type: 'tool_approve',
        toolUseId,
        behavior: 'allow',
        updatedInput: { questions, answers },
      }));
      btn.disabled = true;
      btn.textContent = '已发送';
      el.querySelectorAll('input').forEach(i => i.disabled = true);
    } else {
      addError('无法发送回答 — WebSocket 未连接');
    }
  };

  btn.addEventListener('click', submitAnswer);
  el.querySelectorAll('input[type="text"]').forEach(inp => {
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAnswer(); });
  });

  currentChatContainer().appendChild(el);
  scrollChatToBottom();
  const firstInput = el.querySelector('input');
  if (firstInput) firstInput.focus();
  return el;
}

export function addPermissionRequest(msg) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-permission-request';
  el.dataset.toolUseId = msg.toolUseId || '';

  const title = msg.title || msg.displayName || `${msg.toolName || 'Tool'}`;
  const desc = msg.description || '';
  const inputPreview = msg.input
    ? `<pre class="permission-request-input"><code>${escapeHtml(JSON.stringify(msg.input, null, 2).slice(0, 300))}</code></pre>`
    : '';

  el.innerHTML = `
    <div class="chat-role">🔒 权限请求</div>
    <div class="permission-request-body">
      <div class="permission-request-title">${escapeHtml(title)}</div>
      ${desc ? `<div class="permission-request-desc">${escapeHtml(desc)}</div>` : ''}
      ${inputPreview}
      <div class="permission-request-actions">
        <button class="perm-btn perm-allow" data-action="allow">允许一次</button>
        <button class="perm-btn perm-allow-perm" data-action="allowPermanent">始终允许</button>
        <button class="perm-btn perm-deny" data-action="deny">拒绝</button>
      </div>
    </div>`;

  const toolUseId = msg.toolUseId;
  const suggestions = msg.suggestions || [];

  const sendApproval = (action) => {
    const s = activeChat();
    if (!s || !s.ws || s.ws.readyState !== 1) {
      addError('WebSocket 未连接');
      return;
    }

    if (action === 'allow') {
      s.ws.send(JSON.stringify({ type: 'tool_approve', toolUseId, behavior: 'allow' }));
    } else if (action === 'allowPermanent') {
      const updatedPermissions = suggestions.length
        ? suggestions.map(s => ({ ...s, destination: 'session' }))
        : undefined;
      s.ws.send(JSON.stringify({
        type: 'tool_approve',
        toolUseId,
        behavior: 'allow',
        updatedPermissions,
      }));
    } else if (action === 'deny') {
      s.ws.send(JSON.stringify({ type: 'tool_deny', toolUseId, message: 'denied by user' }));
    }

    // Disable all buttons
    el.querySelectorAll('.perm-btn').forEach(b => { b.disabled = true; });
    const clicked = el.querySelector(`[data-action="${action}"]`);
    if (clicked) clicked.textContent = action === 'deny' ? '已拒绝' : '已允许';
  };

  el.querySelectorAll('.perm-btn').forEach(btn => {
    btn.addEventListener('click', () => sendApproval(btn.dataset.action));
  });

  currentChatContainer().appendChild(el);
  scrollChatToBottom();
  return el;
}

export function addPermissionDenied(text, toolInput) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-permission-denied';
  let html = `<div class="chat-role">⛔ 权限被拒绝</div><div class="chat-body">${escapeHtml(text)}</div>`;
  if (toolInput) {
    const inputStr = typeof toolInput === 'string' ? toolInput : JSON.stringify(toolInput, null, 2);
    html += `<pre class="permission-denied-input"><code>${escapeHtml(inputStr.slice(0, 300))}</code></pre>`;
  }
  html += `<div class="permission-hint">提示: 可在顶栏将权限模式切换为 acceptEdits 或 bypassPermissions 来跳过权限检查</div>`;
  el.innerHTML = html;
  currentChatContainer().appendChild(el);
  scrollChatToBottom();
  return el;
}

export function addPlanPreview(planText, onApprove, onReject) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-plan-preview';

  const html = `
    <div class="chat-role">📋 执行计划</div>
    <div class="plan-preview-body">
      <div class="plan-preview-text"></div>
      <div class="plan-preview-actions">
        <button class="plan-btn plan-approve">✅ 批准执行</button>
        <button class="plan-btn plan-reject">❌ 拒绝</button>
      </div>
    </div>`;
  el.innerHTML = html;

  const textEl = el.querySelector('.plan-preview-text');
  textEl.innerHTML = renderMarkdown(planText);

  const approveBtn = el.querySelector('.plan-approve');
  const rejectBtn = el.querySelector('.plan-reject');

  approveBtn.addEventListener('click', () => {
    approveBtn.disabled = true;
    rejectBtn.disabled = true;
    approveBtn.textContent = '已批准';
    if (onApprove) {
      onApprove();
    } else {
      // Fallback for replayed plans: use active session's WS
      const s = activeChat();
      if (s && s.ws && s.ws.readyState === 1) {
        s.ws.send(JSON.stringify({ type: 'plan_approve' }));
      }
    }
  });

  rejectBtn.addEventListener('click', () => {
    approveBtn.disabled = true;
    rejectBtn.disabled = true;
    rejectBtn.textContent = '已拒绝';
    if (onReject) {
      onReject();
    } else {
      const s = activeChat();
      if (s && s.ws && s.ws.readyState === 1) {
        s.ws.send(JSON.stringify({ type: 'plan_reject' }));
      }
    }
  });

  currentChatContainer().appendChild(el);
  scrollChatToBottom();
  return el;
}

export function addPlanModeEnter(msg, opts) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-plan-enter';
  const question = msg.input?.plan || msg.input?.question || '';
  el.innerHTML = `<div class="chat-role">📋 计划模式</div>
    <div class="chat-body">
      <div class="plan-enter-text">AI 正在制定执行计划...</div>
      ${question ? `<div class="plan-enter-question">${escapeHtml(question)}</div>` : ''}
    </div>`;
  appendOrPrepend(el, opts);
  if (!opts) maybeScrollChatToBottom();
  return el;
}

export function addPlanSaved(msg, opts) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-plan-saved';
  const safe = escapeHtml(msg.filename || '');
  el.innerHTML = `<div class="chat-role">✅ 计划已保存</div>
    <div class="chat-body">
      <div class="plan-saved-text">
        计划文件: <code class="plan-ref" data-plan="${safe}">${safe}</code>
      </div>
    </div>`;
  appendOrPrepend(el, opts);
  if (!opts) maybeScrollChatToBottom();
  return el;
}

export function addEditFile(filename, snippet, diff) {
  const el = document.createElement('div');
  el.className = 'chat-msg';

  // Backend may forward either an absolute path (Claude SDK default) or a
  // project-relative one. Render the friendly form but keep the original for
  // the click handler — `openFile` is already absolute-aware, so either works.
  const fullPath = filename || '';
  const shownName = displayPath(fullPath);

  // Prefer the unified diff from the backend if available.
  const hasDiff = diff && typeof diff === 'string' && diff.trim();
  const hasSnippet = snippet && typeof snippet === 'string' && snippet.trim();

  if (hasDiff) {
    el.innerHTML = `
      <div class="edit-file-block">
        <div class="edit-file-header" title="${escapeHtml(fullPath)}">
          <span class="edit-icon">✏️</span>
          <span class="edit-name"></span>
        </div>
        <div class="edit-file-body"></div>
      </div>`;
    el.querySelector('.edit-name').textContent = shownName;
    el.querySelector('.edit-file-body').innerHTML = renderUnifiedDiff(diff);
    el.querySelector('.edit-file-header').addEventListener('click', () => {
      if (fullPath) { openFile(fullPath); if (!isPlanFile(fullPath)) setActive('code'); }
    });
  } else if (hasSnippet) {
    // Fallback: show the snippet as a plain numbered code block.
    el.innerHTML = `
      <div class="edit-file-block">
        <div class="edit-file-header" title="${escapeHtml(fullPath)}">
          <span class="edit-icon">✏️</span>
          <span class="edit-name"></span>
        </div>
        <pre class="edit-snippet-plain"></pre>
      </div>`;
    el.querySelector('.edit-name').textContent = shownName;
    el.querySelector('.edit-snippet-plain').textContent = snippet;
    el.querySelector('.edit-file-header').addEventListener('click', () => {
      if (fullPath) { openFile(fullPath); if (!isPlanFile(fullPath)) setActive('code'); }
    });
  } else {
    // No snippet/diff — compact fallback.
    el.classList.add('chat-system');
    el.innerHTML = `✏️ 编辑了 <code class="file-ref" title="${escapeHtml(fullPath)}">${escapeHtml(shownName)}</code>`;
    el.querySelector('code').addEventListener('click', (e) => {
      e.stopPropagation();
      if (fullPath) { openFile(fullPath); if (!isPlanFile(fullPath)) setActive('code'); }
    });
  }

  currentChatContainer().appendChild(el);
  scrollChatToBottom();
}

// Render a unified diff string with red/green backgrounds and line numbers.
export function renderUnifiedDiff(diffText) {
  const lines = diffText.split('\n');
  const out = [];
  let oldLine = 0, newLine = 0;

  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (!line) continue;

    // Hunk header: @@ -oldStart,oldCount +newStart,newCount @@
    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/);
    if (hunkMatch) {
      oldLine = parseInt(hunkMatch[1], 10);
      newLine = parseInt(hunkMatch[2], 10);
      out.push(`<div class="edit-line hunk"><div class="edit-line-code">${escapeHtml(line)}</div></div>`);
      continue;
    }

    const marker = line[0];
    if (marker === '-') {
      out.push(`<div class="edit-line del">
        <div class="edit-line-num">${oldLine}</div>
        <div class="edit-line-num right"></div>
        <div class="edit-line-code">${escapeHtml(line.slice(1))}</div>
      </div>`);
      oldLine++;
    } else if (marker === '+') {
      out.push(`<div class="edit-line add">
        <div class="edit-line-num"></div>
        <div class="edit-line-num right">${newLine}</div>
        <div class="edit-line-code">${escapeHtml(line.slice(1))}</div>
      </div>`);
      newLine++;
    } else if (marker === ' ') {
      out.push(`<div class="edit-line ctx">
        <div class="edit-line-num">${oldLine}</div>
        <div class="edit-line-num right">${newLine}</div>
        <div class="edit-line-code">${escapeHtml(line.slice(1))}</div>
      </div>`);
      oldLine++; newLine++;
    } else if (line.startsWith('\\')) {
      // "\ No newline at end of file"
      out.push(`<div class="edit-line meta"><div class="edit-line-code">${escapeHtml(line)}</div></div>`);
    }
    // Skip anything else (shouldn't happen in a clean unified diff).
  }

  return out.join('');
}

// Unified tool block: merges tool_use + tool_result.
export function upsertToolBlock(msg, opts) {
  // msg.kind === 'use' or 'result'
  const isResult = msg.kind === 'result';
  const container = currentChatContainer();
  let block;

  function findToolBlock(id) {
    if (!id) return null;
    let b = container.querySelector(`.chat-tool[data-tool-use-id="${id}"]`);
    if (b) return b;
    for (const group of container.querySelectorAll('.chat-tool-group')) {
      b = group.querySelector(`.chat-tool[data-tool-use-id="${id}"]`);
      if (b) return b;
    }
    return null;
  }

  function updateGroupSummary(group) {
    const tools = group.querySelectorAll('.chat-tool');
    const summary = group.querySelector('.tool-group-summary');
    if (!summary) return;
    if (tools.length === 1) {
      const name = tools[0].querySelector('.tool-name')?.textContent || 'Tool';
      summary.textContent = `🔧 ${name}`;
    } else {
      summary.textContent = `🔧 使用了 ${tools.length} 个工具`;
    }
  }

  if (isResult) {
    block = findToolBlock(msg.toolUseId);
  }

  if (isResult && block) {
    // Append output to existing block
    const toolNameText = block.querySelector('.tool-name')?.textContent || '';
    const isBash = toolNameText === 'Bash';
    const isRead = toolNameText === 'Read' || toolNameText === 'READFILE' || toolNameText === 'ReadFile';
    if (isRead) {
      // Read tool: no output section, just mark error
      if (msg.isError) block.classList.add('chat-error');
      return block;
    }
    const body = block.querySelector('.chat-body');
    const out = (msg.output || '').toString();
    const outHtml = isBash
      ? `<pre><code>${highlightToolCode(out, 'bash')}</code></pre>`
      : `<pre><code>${highlightToolCode(out)}</code></pre>`;
    const details = document.createElement('details');
    details.className = 'tool-section';
    details.innerHTML = `<summary>${msg.isError ? '⚠ 输出（错误）' : '输出'}</summary>${outHtml}`;
    body.appendChild(details);
    if (!isBash) {
      // Non-Bash: expand the whole tool block so user sees the output
      block.querySelector('.tool-details')?.setAttribute('open', '');
    }
    if (msg.isError) block.classList.add('chat-error');
    const group = block.closest('.chat-tool-group');
    if (group) updateGroupSummary(group);
    return block;
  } else if (!isResult) {
    // Create new tool_use block
    block = document.createElement('div');
    block.className = 'chat-msg chat-tool';
    if (msg.id) block.dataset.toolUseId = msg.id;
    const toolName = msg.name || 'Tool';
    const inputStr = typeof msg.input === 'string' ? msg.input : JSON.stringify(msg.input, null, 2);
    const isBash = toolName === 'Bash' && msg.input && typeof msg.input === 'object' && msg.input.command;
    const isRead = toolName === 'Read' || toolName === 'READFILE' || toolName === 'ReadFile';
    let inputHtml = '';
    if (isBash) {
      inputHtml = `<div class="tool-cmd"><span class="tool-cmd-label">$</span> ${escapeHtml(msg.input.command)}</div>`;
      if (msg.input.description) {
        inputHtml += `<div class="tool-cmd-desc">${escapeHtml(msg.input.description)}</div>`;
      }
    } else {
      inputHtml = `<pre><code>${highlightToolCode(inputStr, 'json')}</code></pre>`;
    }
    // Show file path for Read/Edit/Write/NotebookEdit tools. Tool inputs from
    // Claude Code are typically absolute (`/home/user/project/file.js`); shorten to a
    // project-relative form for the chat UI but keep the original on a data
    // attribute so the click handler can fall back to it if needed.
    let roleExtra = '';
    if (msg.input && typeof msg.input === 'object') {
      const fp = msg.input.file_path || msg.input.filePath || msg.input.path || msg.input.notebook_path;
      if (fp) {
        const full = String(fp);
        const shown = displayPath(full);
        roleExtra = ` <code class="tool-file" title="${escapeHtml(full)}" data-fullpath="${escapeHtml(full)}">${escapeHtml(shown)}</code>`;
      }
    } else if (isRead && typeof msg.input === 'string') {
      // Kimi may emit an incomplete JSON string for READFILE arguments.
      // Try to extract the file path with a loose regex.
      const m = msg.input.match(/["']?(?:file_path|path)["']?\s*:\s*["']([^"']+)["']/);
      if (m) {
        const full = m[1];
        const shown = displayPath(full);
        roleExtra = ` <code class="tool-file" title="${escapeHtml(full)}" data-fullpath="${escapeHtml(full)}">${escapeHtml(shown)}</code>`;
      }
    }
    // Bash: show command directly; Read: no body; others: wrap input in a collapsible section
    let bodyHtml = '';
    if (isBash) {
      bodyHtml = inputHtml;
    } else if (!isRead) {
      bodyHtml = `<details class="tool-section">
           <summary>输入</summary>
           ${inputHtml}
         </details>`;
    }
    const icon = isRead ? '📄' : '🔧';
    block.innerHTML = `
      <details class="tool-details">
        <summary class="chat-role">${icon} <span class="tool-name"></span>${roleExtra}</summary>
        <div class="chat-body">
          ${bodyHtml}
        </div>
      </details>`;
    block.querySelector('.tool-name').textContent = toolName;

    // Group consecutive tool calls into a single collapsible block
    if (!opts || !opts.prepend) {
      const last = container.lastElementChild;
      if (last && last.classList.contains('chat-tool-group')) {
        const body = last.querySelector('.tool-group-body');
        body.appendChild(block);
        updateGroupSummary(last);
        block.querySelector('.tool-details')?.setAttribute('open', '');
        maybeScrollChatToBottom();
        return block;
      }
      if (last && last.classList.contains('chat-tool')) {
        const group = document.createElement('div');
        group.className = 'chat-msg chat-tool-group';
        group.innerHTML = `
          <details class="tool-group-details">
            <summary class="tool-group-summary"></summary>
            <div class="tool-group-body"></div>
          </details>`;
        container.replaceChild(group, last);
        const body = group.querySelector('.tool-group-body');
        body.appendChild(last);
        last.querySelector('.tool-details')?.removeAttribute('open');
        body.appendChild(block);
        block.querySelector('.tool-details')?.setAttribute('open', '');
        updateGroupSummary(group);
        maybeScrollChatToBottom();
        return block;
      }
    }

    // Fallback: standalone tool block
    block.querySelector('.tool-details')?.setAttribute('open', '');
    appendOrPrepend(block, opts);
    maybeScrollChatToBottom();
    return block;
  } else if (isResult) {
    // tool_result without matching tool_use — standalone block
    block = document.createElement('div');
    block.className = 'chat-msg chat-tool' + (msg.isError ? ' chat-error' : '');
    const out = (msg.output || '').toString();
    block.innerHTML = `
      <details class="tool-details">
        <summary class="chat-role">🔧 工具结果</summary>
        <div class="chat-body">
          <details class="tool-section">
            <summary>${msg.isError ? '⚠ 输出（错误）' : '输出'}</summary>
            <pre><code>${highlightToolCode(out)}</code></pre>
          </details>
        </div>
      </details>`;
    if (opts && opts.prepend) {
      appendOrPrepend(block, opts);
    } else {
      container.appendChild(block);
      maybeScrollChatToBottom();
    }
  }
  return block;
}

export function addToolUse(msg, opts) {
  return upsertToolBlock({ kind: 'use', ...msg }, opts);
}

export function addToolResult(msg, opts) {
  if (msg.isPermissionError) {
    const toolName = msg.toolUseId ? '(tool)' : 'Tool';
    return addPermissionDenied(
      `⛔ ${toolName} 权限被拒绝: ${msg.output?.slice(0, 200) || ''}`,
      msg.output
    );
  }
  return upsertToolBlock({ kind: 'result', ...msg }, opts);
}

export function addChatEndDivider(taskId, opts) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-end-divider';
  el.innerHTML = `
    <div class="chat-end-line"></div>
    <div class="chat-end-id" title="${escapeHtml(taskId)}">${escapeHtml(taskId)}</div>
    <div class="chat-end-line"></div>`;
  appendOrPrepend(el, opts);
  if (!opts) maybeScrollChatToBottom();
  return el;
}

export function scrollChatToBottom() {
  const log = $('#chat-log');
  log.scrollTop = log.scrollHeight;
}

/**
 * Check if the user's scroll position is near the bottom of the chat log.
 * Returns true if the user is within `threshold` pixels of the bottom,
 * meaning they are "following along" and auto-scroll should be active.
 */
export function isUserNearBottom(threshold = 80) {
  const log = $('#chat-log');
  return log.scrollHeight - log.scrollTop - log.clientHeight <= threshold;
}

/**
 * Conditional auto-scroll: only scrolls to bottom if the user is already
 * near the bottom. Use this during streaming so that a user who has scrolled
 * up to read earlier content isn't forcibly dragged back down.
 */
export function maybeScrollChatToBottom(threshold = 80) {
  if (isUserNearBottom(threshold)) {
    scrollChatToBottom();
  }
}

// -------- message queue panel --------
const QUEUE_LONG_PRESS_MS = 500;

export function renderQueuePanel() {
  const s = activeChat();
  const panel = $('#queue-panel');
  const list = panel?.querySelector('.queue-list');
  const countEl = panel?.querySelector('.queue-count');
  if (!panel || !list) return;

  if (!s || !s.queue || !s.queue.length) {
    panel.hidden = true;
    return;
  }

  panel.hidden = false;
  countEl.textContent = s.queue.length;
  list.innerHTML = '';

  s.queue.forEach((item, idx) => {
    const li = document.createElement('li');
    li.className = 'queue-item';
    li.dataset.messageId = item.id;
    li.dataset.idx = String(idx);
    li.draggable = false;

    const textSpan = document.createElement('span');
    textSpan.className = 'queue-item-text';
    textSpan.textContent = item.text.length > 80 ? item.text.slice(0, 80) + '…' : item.text;
    textSpan.title = item.text;
    li.appendChild(textSpan);

    const actions = document.createElement('span');
    actions.className = 'queue-item-actions';

    const upBtn = document.createElement('button');
    upBtn.className = 'queue-btn queue-up';
    upBtn.title = '上移';
    upBtn.textContent = '↑';
    if (idx === 0) upBtn.disabled = true;
    upBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      moveQueueItem(idx, idx - 1);
    });

    const downBtn = document.createElement('button');
    downBtn.className = 'queue-btn queue-down';
    downBtn.title = '下移';
    downBtn.textContent = '↓';
    if (idx === s.queue.length - 1) downBtn.disabled = true;
    downBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      moveQueueItem(idx, idx + 1);
    });

    const removeBtn = document.createElement('button');
    removeBtn.className = 'queue-btn queue-remove';
    removeBtn.title = '移除';
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (s.ws && s.ws.readyState === 1) {
        s.ws.send(JSON.stringify({ type: 'queue_remove', messageId: item.id }));
      }
    });

    const sendNowBtn = document.createElement('button');
    sendNowBtn.className = 'queue-btn queue-send-now';
    sendNowBtn.title = '立即发送（打断当前对话）';
    sendNowBtn.textContent = '⚡';
    sendNowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (s.ws && s.ws.readyState === 1) {
        s.ws.send(JSON.stringify({ type: 'queue_send_now', messageId: item.id }));
      }
    });

    actions.appendChild(upBtn);
    actions.appendChild(downBtn);
    actions.appendChild(removeBtn);
    actions.appendChild(sendNowBtn);
    li.appendChild(actions);

    // Long-press to enter reorder mode (mobile)
    let longPressTimer = null;
    let reorderActive = false;
    let touchStartY = 0;

    li.addEventListener('touchstart', (e) => {
      touchStartY = e.touches[0].clientY;
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        reorderActive = true;
        li.classList.add('reordering');
        // Vibrate on mobile for haptic feedback
        if (navigator.vibrate) navigator.vibrate(15);
      }, QUEUE_LONG_PRESS_MS);
    }, { passive: true });

    li.addEventListener('touchmove', (e) => {
      if (longPressTimer) {
        // If finger moved significantly, cancel long press
        const dy = Math.abs(e.touches[0].clientY - touchStartY);
        if (dy > 10) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        return;
      }
      if (!reorderActive) return;
      e.preventDefault();
      // Find which item we're hovering over
      const touchY = e.touches[0].clientY;
      const items = list.querySelectorAll('.queue-item');
      for (const other of items) {
        if (other === li) continue;
        const rect = other.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        other.classList.remove('drag-above', 'drag-below');
        if (touchY < mid) {
          other.classList.add('drag-above');
        } else {
          other.classList.add('drag-below');
        }
      }
      // Actually swap when crossing midpoint
      const target = document.elementFromPoint(e.touches[0].clientX, touchY);
      const targetItem = target?.closest('.queue-item');
      if (targetItem && targetItem !== li) {
        const targetIdx = parseInt(targetItem.dataset.idx, 10);
        if (!isNaN(targetIdx) && targetIdx !== idx) {
          moveQueueItem(idx, targetIdx);
          idx = targetIdx;
          // Reset drag indicators
          list.querySelectorAll('.queue-item').forEach(el => {
            el.classList.remove('drag-above', 'drag-below');
          });
        }
      }
    });

    li.addEventListener('touchend', () => {
      if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
      if (reorderActive) {
        reorderActive = false;
        li.classList.remove('reordering');
        list.querySelectorAll('.queue-item').forEach(el => {
          el.classList.remove('drag-above', 'drag-below');
        });
      }
    });

    list.appendChild(li);
  });
}

function moveQueueItem(fromIdx, toIdx) {
  const s = activeChat();
  if (!s || !s.queue || !s.ws || s.ws.readyState !== 1) return;
  const ids = s.queue.map(m => m.id);
  if (toIdx < 0 || toIdx >= ids.length) return;
  // Swap in the local array for immediate feedback
  const tmp = ids[fromIdx];
  ids[fromIdx] = ids[toIdx];
  ids[toIdx] = tmp;
  s.ws.send(JSON.stringify({ type: 'queue_reorder', messageIds: ids }));
}

// Queue panel header click: toggle collapse
(function bindQueueHeader() {
  const header = document.querySelector('.queue-header');
  if (header) {
    header.addEventListener('click', () => {
      const panel = document.getElementById('queue-panel');
      if (panel) panel.classList.toggle('collapsed');
    });
  }
})();

// ---- agent block (sub-agent launched via Agent tool) ----

export function addAgentBlock(msg, opts) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-agent';
  if (msg.toolUseId) el.dataset.toolUseId = msg.toolUseId;

  const subagentType = msg.subagentType || '';
  const description = msg.description || msg.prompt || '';
  const agentId = msg.agentId || '';
  const outputFile = msg.outputFile || '';
  const output = msg.output || '';
  const hasOutputFile = !!(agentId && outputFile);

  // Build details sections
  let detailsHtml = '';
  if (description) {
    const shortDesc = description.length > 200 ? description.slice(0, 200) + '…' : description;
    detailsHtml += `<div class="agent-desc">${escapeHtml(shortDesc)}</div>`;
  }
  if (subagentType) {
    detailsHtml += `<div class="agent-meta-row"><span class="agent-meta-label">类型</span> <code>${escapeHtml(subagentType)}</code></div>`;
  }
  if (agentId) {
    detailsHtml += `<div class="agent-meta-row"><span class="agent-meta-label">ID</span> <code class="agent-id" title="${escapeHtml(agentId)}">${escapeHtml(agentId.slice(0, 16))}…</code></div>`;
  }
  if (outputFile) {
    const shortPath = outputFile.split('/').slice(-3).join('/');
    detailsHtml += `<div class="agent-meta-row"><span class="agent-meta-label">输出</span> <code class="agent-ofile" title="${escapeHtml(outputFile)}">…/${escapeHtml(shortPath)}</code></div>`;
  }

  // Action buttons
  let actionsHtml = '';
  if (hasOutputFile) {
    actionsHtml = `<button class="agent-btn agent-view-btn" data-agent-id="${escapeHtml(agentId)}" data-output-file="${escapeHtml(outputFile)}">📄 查看输出</button>`;
  }

  // For sync agents (no outputFile) show the raw output directly
  let outputHtml = '';
  if (!hasOutputFile && output) {
    const shortOutput = output.length > 600 ? output.slice(0, 600) + '…' : output;
    outputHtml = `<details class="tool-section">
      <summary>Agent 输出</summary>
      <pre><code>${escapeHtml(shortOutput)}</code></pre>
    </details>`;
  }

  el.innerHTML = `
    <details class="agent-details" open>
      <summary class="chat-role">🤖 <span class="agent-label">Sub-agent</span></summary>
      <div class="chat-body">
        ${detailsHtml}
        ${outputHtml}
        ${actionsHtml ? `<div class="agent-actions">${actionsHtml}</div>` : ''}
      </div>
    </details>`;

  // Bind "View Output" button
  if (hasOutputFile) {
    el.querySelector('.agent-view-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      showAgentOutput(agentId, outputFile, description);
    });
  }

  appendOrPrepend(el, opts);
  if (!opts) maybeScrollChatToBottom();
  return el;
}

// ---- agent output modal ----

let _agentPollTimer = null;
let _agentModalEl = null;

export function showAgentOutput(agentId, outputFile, title) {
  // Remove any existing modal
  closeAgentModal();

  const overlay = document.createElement('div');
  overlay.className = 'agent-modal-overlay';
  overlay.id = 'agent-modal-overlay';

  const shortId = agentId ? agentId.slice(0, 12) : 'agent';
  const modalTitle = title
    ? (title.length > 40 ? title.slice(0, 40) + '…' : title)
    : `Agent ${shortId}`;

  overlay.innerHTML = `
    <div class="agent-modal" id="agent-modal">
      <div class="agent-modal-header">
        <span class="agent-modal-title">🤖 ${escapeHtml(modalTitle)}</span>
        <span class="agent-modal-status" id="agent-modal-status">加载中…</span>
        <button class="agent-modal-close" id="agent-modal-close">✕</button>
      </div>
      <div class="agent-modal-body" id="agent-modal-body">
        <div class="agent-modal-loading">正在加载 agent 输出…</div>
      </div>
    </div>`;

  document.body.appendChild(overlay);
  _agentModalEl = overlay;

  // Close handlers
  overlay.querySelector('#agent-modal-close').addEventListener('click', closeAgentModal);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeAgentModal();
  });
  document.addEventListener('keydown', onAgentModalKey);

  // Start polling
  let lastLineCount = 0;
  let eof = false;

  async function poll() {
    if (!_agentModalEl) return; // Modal was closed
    try {
      const url = `/api/agent-output?file=${encodeURIComponent(outputFile)}&after=${lastLineCount}`;
      const res = await fetch(url);
      if (!res.ok) {
        updateAgentStatus(`错误: ${res.status}`);
        return;
      }
      const data = await res.json();
      eof = data.eof;

      if (data.lines && data.lines.length > 0) {
        const body = _agentModalEl?.querySelector('#agent-modal-body');
        if (!body) return;

        // Remove loading placeholder on first data
        const loadingEl = body.querySelector('.agent-modal-loading');
        if (loadingEl) loadingEl.remove();

        for (const evt of data.lines) {
          renderAgentOutputEvent(evt, body);
        }

        // Auto-scroll the modal body
        body.scrollTop = body.scrollHeight;

        lastLineCount = data.lineCount;
      }

      if (eof) {
        updateAgentStatus('已完成');
        stopAgentPoll();
      } else {
        updateAgentStatus('运行中…');
      }
    } catch (err) {
      updateAgentStatus(`连接错误: ${err.message}`);
    }
  }

  function updateAgentStatus(text) {
    const statusEl = _agentModalEl?.querySelector('#agent-modal-status');
    if (statusEl) statusEl.textContent = text;
  }

  // Initial fetch, then poll every 2s
  poll();
  _agentPollTimer = setInterval(() => {
    if (eof) {
      stopAgentPoll();
      return;
    }
    poll();
  }, 2000);
}

export function closeAgentModal() {
  if (_agentPollTimer) {
    clearInterval(_agentPollTimer);
    _agentPollTimer = null;
  }
  if (_agentModalEl) {
    _agentModalEl.remove();
    _agentModalEl = null;
  }
  document.removeEventListener('keydown', onAgentModalKey);
}

function stopAgentPoll() {
  if (_agentPollTimer) {
    clearInterval(_agentPollTimer);
    _agentPollTimer = null;
  }
}

function onAgentModalKey(e) {
  if (e.key === 'Escape') {
    closeAgentModal();
  }
}

// Render a single event from agent output into the modal body.
// Reuses existing rendering patterns (assistant, thinking, tool_use, etc.)
function renderAgentOutputEvent(evt, container) {
  const el = document.createElement('div');

  switch (evt.type) {
    case 'user': {
      el.className = 'chat-msg chat-user';
      el.innerHTML = `<div class="chat-role">你</div><div class="chat-body"></div>`;
      el.querySelector('.chat-body').textContent = stripIdeTags(evt.text || '');
      break;
    }
    case 'assistant': {
      el.className = 'chat-msg chat-assistant';
      el.innerHTML = `<div class="chat-role">Agent</div><div class="chat-body"></div>`;
      const body = el.querySelector('.chat-body');
      body.innerHTML = renderMarkdown(evt.text || '');
      body.querySelectorAll('code').forEach((c) => {
        // Import looksLikeFilePath locally equivalent
        if (looksLikeFilePath(c.textContent.trim())) c.classList.add('file-ref');
      });
      break;
    }
    case 'thinking': {
      el.className = 'chat-msg chat-thinking';
      el.innerHTML = `
        <details class="thinking-details" open>
          <summary class="chat-role">💭 思考</summary>
          <div class="chat-body"></div>
        </details>`;
      el.querySelector('.chat-body').textContent = (evt.text || '').trim();
      break;
    }
    case 'tool_use': {
      el.className = 'chat-msg chat-tool';
      const toolName = evt.name || 'Tool';
      const inputStr = typeof evt.input === 'string' ? evt.input : JSON.stringify(evt.input, null, 2);
      const isBash = toolName === 'Bash' && evt.input?.command;
      let bodyHtml = '';
      if (isBash) {
        bodyHtml = `<div class="tool-cmd"><span class="tool-cmd-label">$</span> ${escapeHtml(evt.input.command)}</div>`;
      } else {
        bodyHtml = `<details class="tool-section"><summary>输入</summary><pre><code>${escapeHtml(inputStr)}</code></pre></details>`;
      }
      el.innerHTML = `
        <details class="tool-details" open>
          <summary class="chat-role">🔧 <span class="tool-name">${escapeHtml(toolName)}</span></summary>
          <div class="chat-body">${bodyHtml}</div>
        </details>`;
      break;
    }
    case 'tool_result': {
      el.className = 'chat-msg chat-tool' + (evt.isError ? ' chat-error' : '');
      const out = (evt.output || '').toString();
      el.innerHTML = `
        <details class="tool-details">
          <summary class="chat-role">🔧 工具结果</summary>
          <div class="chat-body">
            <details class="tool-section">
              <summary>输出</summary>
              <pre><code>${escapeHtml(out)}</code></pre>
            </details>
          </div>
        </details>`;
      break;
    }
    case 'turn_end': {
      el.className = 'chat-msg chat-turn-end';
      const parts = ['Agent 完成'];
      if (evt.durationMs) parts.push(`${(evt.durationMs / 1000).toFixed(1)}s`);
      if (evt.costUsd) parts.push(`$${evt.costUsd.toFixed(4)}`);
      el.innerHTML = `<span class="turn-end-label">${parts.join(' · ')}</span>`;
      break;
    }
    case 'system': {
      el.className = 'chat-msg chat-system';
      el.textContent = evt.text || '';
      break;
    }
    case 'edit_file': {
      el.className = 'chat-msg chat-system';
      el.innerHTML = `✏️ 编辑了 <code>${escapeHtml(evt.filename || '')}</code>`;
      break;
    }
    case 'todo_list': {
      if (!evt.items?.length) { el.remove(); return; }
      el.className = 'chat-msg chat-todo';
      const done = evt.items.filter((i) => i.status === 'completed').length;
      const total = evt.items.length;
      const items = evt.items.map((i) => {
        const icon = i.status === 'completed' ? '✓' : i.status === 'in_progress' ? '○' : '·';
        const cls = i.status === 'completed' ? 'done' : i.status === 'in_progress' ? 'active' : '';
        return `<span class="todo-item ${cls}">${icon} ${escapeHtml(i.content || i.activeForm || '')}</span>`;
      });
      el.innerHTML = `
        <div class="chat-role">📋 任务 (${done}/${total})</div>
        <div class="chat-body todo-body">${items.join('\n')}</div>`;
      break;
    }
    default: {
      // Unknown/fallback: show as system message
      el.className = 'chat-msg chat-system';
      el.textContent = JSON.stringify(evt);
      break;
    }
  }

  container.appendChild(el);
}

// ---- streaming agent block (Kimi SubagentEvent) ----

const _agentStreamBlocks = new Map(); // toolUseId -> { textEl, thinkingEl, text: '', thinking: '' }

export function addStreamingAgentBlock(msg) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-agent';
  if (msg.toolUseId) el.dataset.toolUseId = msg.toolUseId;

  const subagentType = msg.subagentType || '';
  const description = msg.description || msg.prompt || '';

  let detailsHtml = '';
  if (description) {
    const shortDesc = description.length > 200 ? description.slice(0, 200) + '…' : description;
    detailsHtml += `<div class="agent-desc">${escapeHtml(shortDesc)}</div>`;
  }
  if (subagentType) {
    detailsHtml += `<div class="agent-meta-row"><span class="agent-meta-label">类型</span> <code>${escapeHtml(subagentType)}</code></div>`;
  }

  el.innerHTML = `
    <details class="agent-details" open>
      <summary class="chat-role">🤖 <span class="agent-label">Sub-agent</span> <span class="agent-status" data-agent-status>运行中…</span></summary>
      <div class="chat-body">
        ${detailsHtml}
        <div class="agent-stream-body" data-agent-stream></div>
        <div class="agent-thinking-body" data-agent-thinking style="display:none;"></div>
      </div>
    </details>`;

  currentChatContainer().appendChild(el);
  maybeScrollChatToBottom();

  const streamBody = el.querySelector('[data-agent-stream]');
  const thinkingBody = el.querySelector('[data-agent-thinking]');
  _agentStreamBlocks.set(msg.toolUseId, {
    el,
    streamBody,
    thinkingBody,
    text: '',
    thinking: '',
  });
  return el;
}

export function appendAgentDelta(msg) {
  const block = _agentStreamBlocks.get(msg.parentToolCallId);
  if (!block) return;

  if (msg.kind === 'thinking') {
    block.thinking += msg.text;
    block.thinkingBody.style.display = '';
    block.thinkingBody.textContent = block.thinking.trim();
  } else {
    block.text += msg.text;
    // Render markdown incrementally — for streaming we just show plain text
    // to avoid flicker, and finalize in finalizeAgentBlock.
    block.streamBody.textContent = block.text;
  }
  maybeScrollChatToBottom();
}

export function finalizeAgentBlock(msg) {
  const block = _agentStreamBlocks.get(msg.toolUseId);
  if (!block) return;

  // Final render with markdown
  if (block.text) {
    block.streamBody.innerHTML = renderMarkdown(block.text);
    block.streamBody.querySelectorAll('code').forEach((c) => {
      if (looksLikeFilePath(c.textContent.trim())) c.classList.add('file-ref');
    });
  }

  // Update status label
  const statusEl = block.el.querySelector('[data-agent-status]');
  if (statusEl) {
    statusEl.textContent = '已完成';
    statusEl.classList.add('agent-status-done');
  }

  _agentStreamBlocks.delete(msg.toolUseId);
  maybeScrollChatToBottom();
}

// Click file paths in assistant messages or tool blocks to open them in code tab
$('#chat-log').addEventListener('click', (e) => {
  if (!state.current) return;
  // Plan file references in plan_saved blocks
  const planRef = e.target.closest('.plan-ref');
  if (planRef) {
    e.preventDefault();
    e.stopPropagation();
    const filename = planRef.dataset.plan || planRef.textContent.trim();
    if (filename) {
      togglePlansPanel(true);
      openPlan(filename);
    }
    return;
  }
  // Tool file paths in chat-tool headers
  const tf = e.target.closest('.tool-file');
  if (tf) {
    e.preventDefault();
    e.stopPropagation();
    // Prefer the canonical full path (set when rendering); fall back to the
    // visible text for older blocks rendered before the data attribute existed.
    const full = tf.dataset?.fullpath || tf.textContent.trim();
    openFile(full);
    if (!isPlanFile(full)) setActive('code');
    return;
  }
  // Only handle clicks inside assistant bodies (not tool blocks, not thinking)
  const body = e.target.closest('.chat-assistant .chat-body');
  if (!body) return;
  // Check if clicked on a <code> element (backtick-wrapped in markdown)
  const code = e.target.closest('code');
  if (!code) return;
  const text = code.textContent.trim();
  if (!looksLikeFilePath(text)) return;
  e.preventDefault();
  e.stopPropagation();
  openFile(text);
  if (!isPlanFile(text)) setActive('code');
});

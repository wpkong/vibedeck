import { state, $, $$, escapeHtml, activeChat, adapterRole, displayPath } from './core.js';
import { renderMarkdown, stripIdeTags, looksLikeFilePath, highlightToolCode } from './markdown.js';
import { openFile } from './files.js';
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
  if (!opts) scrollChatToBottom();
  return el;
}

export function addSystem(text, opts) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-system';
  el.textContent = text;
  appendOrPrepend(el, opts);
  if (!opts) scrollChatToBottom();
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
  if (!opts) scrollChatToBottom();
  return el;
}

export function addError(text) {
  const el = document.createElement('div');
  el.className = 'chat-msg chat-error';
  el.textContent = '⚠ ' + text;
  currentChatContainer().appendChild(el);
  scrollChatToBottom();
}

export function addTodoList(items) {
  if (!items || !items.length) return;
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
  if (!opts) scrollChatToBottom();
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
  if (!opts) scrollChatToBottom();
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
      if (fullPath) { openFile(fullPath); setActive('code'); }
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
      if (fullPath) { openFile(fullPath); setActive('code'); }
    });
  } else {
    // No snippet/diff — compact fallback.
    el.classList.add('chat-system');
    el.innerHTML = `✏️ 编辑了 <code class="file-ref" title="${escapeHtml(fullPath)}">${escapeHtml(shownName)}</code>`;
    el.querySelector('code').addEventListener('click', (e) => {
      e.stopPropagation();
      if (fullPath) { openFile(fullPath); setActive('code'); }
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

  if (isResult) {
    block = msg.toolUseId ? container.querySelector(`.chat-tool[data-tool-use-id="${msg.toolUseId}"]`) : null;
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
  } else if (!isResult) {
    // Create new tool_use block — expand this one, collapse previous
    container.querySelectorAll('.tool-details').forEach((d) => d.removeAttribute('open'));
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
      <details class="tool-details" open>
        <summary class="chat-role">${icon} <span class="tool-name"></span>${roleExtra}</summary>
        <div class="chat-body">
          ${bodyHtml}
        </div>
      </details>`;
    block.querySelector('.tool-name').textContent = toolName;
    appendOrPrepend(block, opts);
    scrollChatToBottom();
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
      scrollChatToBottom();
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
  if (!opts) scrollChatToBottom();
  return el;
}

export function scrollChatToBottom() {
  const log = $('#chat-log');
  log.scrollTop = log.scrollHeight;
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
    setActive('code');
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
  setActive('code');
});

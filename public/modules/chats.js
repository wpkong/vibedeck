import {
  api, state, $, $$, escapeHtml, formatRelativeTime, formatBytes, storageKey,
  activeChat, adapterLabel, adapterBadge, generateUUID,
} from './core.js';
import { updateTabStatus, updateProviderUI } from './ui.js';
import {
  addUser, addAssistant, addSystem, addTurnEnd, addError, addTodoList,
  addAskUserQuestion, addPermissionRequest, addPermissionDenied, addEditFile,
  addPlanPreview, addPlanModeEnter, addPlanSaved, addChatEndDivider,
  upsertToolBlock, addToolUse, addToolResult, addAgentBlock, scrollChatToBottom, maybeScrollChatToBottom,
  currentChatContainer, renderQueuePanel, refreshTodosPanel,
  addStreamingAgentBlock, appendAgentDelta, finalizeAgentBlock,
} from './chat.js';
import { renderMarkdown, stripIdeTags, looksLikeFilePath } from './markdown.js';
import { loadTree, refreshTree, openFile, openDiff, closeOpen, renderTabs, renderActiveFile, refreshActiveFile } from './files.js';
import { loadGit } from './git.js';
import { persistFileState, persistChatState } from './persistence.js';

// ----------------- chat history (lazy load) -----------------
const HISTORY_PAGE = 150;
const SESSION_PAGE = 20;

export async function loadSessionList() {
  if (!state.current) return;
  try {
    const r = await api(`/api/projects/${state.current}/sessions?offset=0&limit=${SESSION_PAGE}`);
    state.availableSessions = r.sessions || [];
    state.sessionOffset = 0;
    state.sessionHasMore = r.hasMore || false;
    renderSessionList();
  } catch (e) {
    console.error('loadSessionList failed', e);
    state.availableSessions = [];
    state.sessionHasMore = false;
    renderSessionList();
  }
}

export async function loadMoreSessions() {
  if (!state.current || !state.sessionHasMore || state.sessionLoading) return;
  state.sessionLoading = true;
  updateLoadMoreButton();
  const offset = state.sessionOffset + SESSION_PAGE;
  try {
    const r = await api(`/api/projects/${state.current}/sessions?offset=${offset}&limit=${SESSION_PAGE}`);
    const more = r.sessions || [];
    state.availableSessions.push(...more);
    state.sessionOffset = offset;
    state.sessionHasMore = r.hasMore || false;
    renderSessionList();
  } catch (e) {
    console.error('loadMoreSessions failed', e);
  } finally {
    state.sessionLoading = false;
    updateLoadMoreButton();
  }
}

function updateLoadMoreButton() {
  const btn = $('#btn-load-more-sessions');
  const container = $('#session-load-more');
  if (!btn || !container) return;
  if (state.sessionLoading) {
    btn.textContent = '加载中…';
    btn.disabled = true;
  } else {
    btn.textContent = '加载更多…';
    btn.disabled = false;
  }
  container.hidden = !state.sessionHasMore && !state.sessionLoading;
}

function renderSessionItem(s) {
  const li = document.createElement('li');
  li.dataset.id = s.id;
  li.innerHTML = `
    <button class="session-delete-btn" title="删除对话">&times;</button>
    <div class="session-title"></div>
    <div class="session-meta">
      <span class="ts"></span>
      <span class="msgs"></span>
      <span class="size muted"></span>
      <span class="env-preset-badge muted"></span>
    </div>
  `;
  const ad = adapterBadge(s.adapter || '');
  li.querySelector('.session-title').innerHTML = (ad ? ad + ' ' : '') + escapeHtml(s.title || '(无标题)');
  li.querySelector('.ts').textContent = formatRelativeTime(s.lastTs || s.mtime);
  li.querySelector('.msgs').textContent = s.messageCount != null ? `${s.messageCount} 条` : '';
  li.querySelector('.size').textContent = formatBytes(s.size);
  const envBadge = li.querySelector('.env-preset-badge');
  if (s.envPresetName) {
    envBadge.textContent = `⚙ ${s.envPresetName}`;
  } else {
    envBadge.style.display = 'none';
  }

  // Delete button handler
  const delBtn = li.querySelector('.session-delete-btn');
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();

    // Dismiss any existing popover first
    const existing = li.querySelector('.session-delete-confirm');
    if (existing) {
      existing.remove();
      return;
    }

    // Build inline confirmation popover
    const popover = document.createElement('div');
    popover.className = 'session-delete-confirm';
    popover.innerHTML = `
      <span class="session-delete-confirm-text">确定删除此对话？</span>
      <div class="session-delete-confirm-actions">
        <button class="session-delete-confirm-cancel">取消</button>
        <button class="session-delete-confirm-ok">删除</button>
      </div>
    `;
    li.appendChild(popover);

    // Cancel button
    popover.querySelector('.session-delete-confirm-cancel').addEventListener('click', (ev) => {
      ev.stopPropagation();
      popover.remove();
    });

    // Confirm button
    popover.querySelector('.session-delete-confirm-ok').addEventListener('click', async (ev) => {
      ev.stopPropagation();
      popover.remove();
      try {
        await api(`/api/projects/${state.current}/sessions`, {
          method: 'DELETE',
          body: { adapter: s.adapter, sessionId: s.id },
        });
        // Close any open chat tab bound to this session
        const toClose = [];
        for (const [taskId, chat] of state.chats) {
          if (chat.sessionId === s.id && chat.adapter === s.adapter) {
            toClose.push(taskId);
          }
        }
        for (const id of toClose) closeChatTab(id);
        // Remove from local list without resetting lazy-loaded pages
        const idx = state.availableSessions.findIndex(
          x => x.id === s.id && x.adapter === (s.adapter || 'claude')
        );
        if (idx !== -1) state.availableSessions.splice(idx, 1);
        renderSessionList();
      } catch (e) {
        addError('删除对话失败: ' + e.message);
      }
    });

    // Dismiss on outside click (deferred so current click doesn't trigger it)
    setTimeout(() => {
      const dismiss = (ev) => {
        if (!popover.contains(ev.target) && ev.target !== delBtn) {
          popover.remove();
          document.removeEventListener('click', dismiss);
        }
      };
      document.addEventListener('click', dismiss);
    }, 0);
  });

  // Double-click session title to rename
  const titleEl = li.querySelector('.session-title');
  titleEl.addEventListener('dblclick', (e) => {
    e.stopPropagation(); // prevent opening the chat
    const current = s.title || '';
    const newTitle = prompt('新标题', current);
    if (newTitle && newTitle.trim() && newTitle.trim() !== current) {
      const trimmed = newTitle.trim();
      api(`/api/projects/${state.current}/sessions`, {
        method: 'PATCH',
        body: { adapter: s.adapter || 'claude', sessionId: s.id, title: trimmed },
      }).then(() => {
        s.title = trimmed;
        renderSessionList();
        // Sync to any open Chat tab bound to this session
        for (const [tid, chat] of state.chats) {
          if (chat.sessionId === s.id && chat.adapter === (s.adapter || 'claude')) {
            chat.title = trimmed;
            if (chat.ws && chat.ws.readyState === 1) {
              chat.ws.send(JSON.stringify({ type: 'rename_title', title: trimmed }));
            }
          }
        }
        renderChatTabs();
      }).catch(() => {});
    }
  });

  li.addEventListener('click', () => openHistoryChatTab(s));
  return li;
}

export function renderSessionList() {
  const ul = $('#session-list-items');
  if (!ul) return;
  ul.innerHTML = '';
  if (!state.availableSessions.length) {
    const empty = document.createElement('li');
    empty.className = 'muted';
    empty.style.cursor = 'default';
    empty.textContent = '还没有任何对话 — 点 + 新对话 开始一段。';
    ul.appendChild(empty);
    $('#session-load-more').hidden = true;
    return;
  }
  for (const s of state.availableSessions) {
    ul.appendChild(renderSessionItem(s));
  }
  updateLoadMoreButton();
  // If the list is too short to scroll, auto-load more immediately
  autoLoadIfShort();
}

function autoLoadIfShort() {
  if (!state.sessionHasMore || state.sessionLoading) return;
  const list = $('#session-list');
  if (!list) return;
  // Content shorter than container means no scrollbar — load more
  if (list.scrollHeight <= list.clientHeight + 10) {
    loadMoreSessions();
  }
}

export function showSessionList() {
  hidePinnedContext();
  state.activeChatId = null;
  renderChatTabs();
  $('#session-list').hidden = false;
  $('#chat-active').hidden = true;
}

export function showActiveChat() {
  $('#session-list').hidden = true;
  $('#chat-active').hidden = false;
}

export async function openHistoryChatTab(entry) {
  const existingTaskId = entry.taskId;
  if (existingTaskId && state.chats.has(existingTaskId)) {
    setActiveChat(existingTaskId);
    try {
      await connectChatWS(existingTaskId);
    } catch (e) {
      console.error('openHistoryChatTab reconnect failed', e);
    }
    showActiveChat();
    return;
  }
  // Create a task backed by the existing sessionId so the adapter resumes.
  const payload = { adapter: entry.adapter || state.currentAdapter, sessionId: entry.id };
  try {
    const t = await api(`/api/projects/${state.current}/tasks`, { method: 'POST', body: payload });
    // Backend may reuse an existing task for this sessionId. If we already have
    // a chat entry for it, just activate rather than overwriting state.
    if (state.chats.has(t.id)) {
      setActiveChat(t.id);
      try { await connectChatWS(t.id); } catch (e) { console.error('openHistoryChatTab reconnect failed', e); }
      showActiveChat();
      renderChatTabs();
      return;
    }
    const s = newChatEntry(t.id, false);
    s.sessionId = entry.id;
    s.adapter = entry.adapter || state.currentAdapter;
    s.title = entry.title || '历史对话';
    s.envPresetName = entry.envPresetName || t.envPresetName || null;
    state.chats.set(t.id, s);
    setActiveChat(t.id);
    try {
      await connectChatWS(t.id);
    } catch (e) {
      closeChatTab(t.id);
      throw e;
    }
    showActiveChat();
    renderChatTabs();
    // Load history into the tab
    await refreshChatMessages(t.id);
  } catch (e) {
    addError('打开历史对话失败: ' + e.message);
  }
}

export async function openChatTab(taskId) {
  try {
    const t = await api(`/api/tasks/${taskId}`);
    if (!t || !t.id) throw new Error('task not found');
    const s = newChatEntry(t.id, false);
    s.sessionId = t.sessionId || null;
    s.adapter = t.adapter || state.currentAdapter;
    s.title = t.title || '对话';
    s.busy = t.busy || false;
    s.envPresetName = t.envPresetName || null;
    state.chats.set(t.id, s);
    setActiveChat(t.id);
    try {
      await connectChatWS(t.id);
    } catch (e) {
      closeChatTab(s.id);
      throw e;
    }
    showActiveChat();
    renderChatTabs();
    await refreshChatMessages(t.id);
  } catch (e) {
    console.error('openChatTab failed', e);
  }
}

export function newChatEntry(id, isNew) {
  return {
    id,
    sessionId: null,
    adapter: state.currentAdapter,
    isNew,
    title: '新对话',
    events: [],
    history: { total: 0, start: 0, end: 0, loading: false },
    streamBlocks: new Map(),
    ws: null,
    wsBusy: false,
    wsConnected: false,
    reconnectTimer: null,
    reconnectDelay: 1000,
    pendingCreate: null,
    lastResultMeta: null,
    chatRoot: null,
    unreadCount: 0,
    lastAccessed: Date.now(),
    queue: [],
    envPresetName: null,
    envVars: null,
    _connectGen: 0,
    _pingTimer: null,
  };
}

export async function makeNewChatTab() {
  const id = generateUUID();
  const s = newChatEntry(id, true);
  const envPresetId = state.currentEnvPreset || '';
  const envPresetName = envPresetId ? (state.envPresets[envPresetId]?.name || null) : null;
  const envVars = envPresetId ? (state.envPresets[envPresetId]?.vars || null) : null;
  s.envPresetName = envPresetName;
  s.envVars = envVars;
  s.pendingCreate = {
    adapter: state.currentAdapter,
    sessionId: null,
    envPresetName,
    envVars,
  };
  state.chats.set(id, s);
  setActiveChat(id);
  showActiveChat();
  renderChatTabs();
  try {
    await connectChatWS(id);
  } catch (e) {
    console.error('makeNewChatTab connect failed', e);
    closeChatTab(s.id);
  }
}

export function setActiveChat(id) {
  const oldS = activeChat();
  if (oldS && oldS.chatRoot) {
    oldS.chatRoot.style.display = 'none';
  } else if (!oldS) {
    // Transitioning from session-list (no active chat): hide all chat roots
    // so old content doesn't bleed through when the new chat is shown.
    for (const entry of state.chats.values()) {
      if (entry.chatRoot) entry.chatRoot.style.display = 'none';
    }
  }
  state.activeChatId = id;
  const newS = activeChat();
  if (newS) {
    newS.unreadCount = 0;
    newS.lastAccessed = Date.now();
  }
  showActiveChat();
  renderChatTabs();
  if (newS) {
    if (!newS.chatRoot) {
      newS.chatRoot = document.createElement('div');
      newS.chatRoot.className = 'chat-root';
      newS.chatRoot.dataset.chatId = newS.id;
      $('#chat-log').appendChild(newS.chatRoot);
    }
    newS.chatRoot.style.display = '';
    const needsRender = !newS.chatRoot.hasChildNodes() || newS.events.length !== (newS._renderedCount || 0);
    if (needsRender) {
      renderActiveChat();
    }
    requestAnimationFrame(() => {
      scrollChatToBottom();
      pinLastUserMessage();
    });
  } else {
    $('#chat-log').innerHTML = '';
  }
  updateProviderUI();
  renderQueuePanel();
  refreshTodosPanel();
  persistChatState();
  requestAnimationFrame(() => pinLastUserMessage());
}

export function closeChatTab(id) {
  const s = state.chats.get(id);
  if (s) {
    if (s.ws) { try { s.ws.close(); } catch {} s.ws = null; }
    if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null; }
    if (s._pingTimer) { clearInterval(s._pingTimer); s._pingTimer = null; }
    if (s.chatRoot) { s.chatRoot.remove(); s.chatRoot = null; }
    state.chats.delete(id);
  }
  if (state.activeChatId === id || !state.chats.has(state.activeChatId)) {
    const remaining = Array.from(state.chats.keys());
    state.activeChatId = remaining.length ? remaining[remaining.length - 1] : null;
    if (state.activeChatId) {
      setActiveChat(state.activeChatId);
    } else {
      showSessionList();
      $('#chat-log').innerHTML = '';
    }
  }
  renderChatTabs();
  persistChatState();
}

function getOrderedChatIds() {
  return Array.from(state.chats.entries())
    .sort((a, b) => b[1].lastAccessed - a[1].lastAccessed)
    .map(([id]) => id);
}

export function renderChatTabs() {
  const container = $('#chat-tabs');
  if (!container) return;
  container.innerHTML = '';
  // Session-list toggle button — placed at the very start so it stays anchored
  // to the left as tabs grow rightward.
  const listBtn = document.createElement('button');
  listBtn.className = 'chat-tab list-btn';
  listBtn.title = '对话列表';
  listBtn.textContent = '💬';
  listBtn.addEventListener('click', () => showSessionList());
  container.appendChild(listBtn);
  // Render tabs in Map insertion order (i.e. creation order), so newly created
  // tabs land on the right end. MRU-based Ctrl/Cmd+Tab still uses
  // getOrderedChatIds().
  for (const id of state.chats.keys()) {
    const s = state.chats.get(id);
    if (!s) continue;
    const btn = document.createElement('button');
    btn.className = 'chat-tab' + (id === state.activeChatId ? ' active' : '');
    btn.dataset.id = id;
    const label = document.createElement('span');
    label.className = 'tab-label';
    label.textContent = s.title || '新对话';
    const dot = document.createElement('span');
    dot.className = 'tab-status-dot';
    const close = document.createElement('span');
    close.className = 'tab-close';
    close.textContent = '×';
    close.title = '关闭';
    btn.appendChild(dot);
    btn.appendChild(label);
    btn.appendChild(close);
    btn.addEventListener('click', (e) => {
      if (e.target.closest('.tab-close')) {
        e.stopPropagation();
        closeChatTab(id);
        return;
      }
      setActiveChat(id);
    });
    // Desktop right-click context menu
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showTabContextMenu(id, e.clientX, e.clientY);
    });
    // Mobile long-press context menu
    let touchTimer = null;
    btn.addEventListener('touchstart', (e) => {
      touchTimer = setTimeout(() => {
        touchTimer = null;
        const touch = e.touches[0];
        showTabContextMenu(id, touch.clientX, touch.clientY);
      }, 600);
    }, { passive: true });
    btn.addEventListener('touchend', () => {
      if (touchTimer) { clearTimeout(touchTimer); touchTimer = null; }
    });
    btn.addEventListener('touchmove', () => {
      if (touchTimer) { clearTimeout(touchTimer); touchTimer = null; }
    });
    container.appendChild(btn);
  }
  for (const id of state.chats.keys()) updateTabStatus(id);
}

export function renderActiveChat() {
  const s = activeChat();
  if (!s) return;
  if (!s.chatRoot) {
    s.chatRoot = document.createElement('div');
    s.chatRoot.className = 'chat-root';
    s.chatRoot.dataset.chatId = s.id;
    $('#chat-log').appendChild(s.chatRoot);
  }
  s.chatRoot.innerHTML = '';
  for (const evt of s.events) {
    renderEventToLog(evt);
  }
  s._renderedCount = s.events.length;
  requestAnimationFrame(() => {
    scrollChatToBottom();
    pinLastUserMessage();
  });
}

export function renderHistoryHeader(s) {
  if (!s || !s.history) return;
  const header = $('#chat-history-header');
  if (!header) return;
  const { total, start, end } = s.history;
  if (total <= 0) {
    header.innerHTML = '';
    return;
  }
  header.innerHTML = `
    <div class="history-meta">${start + 1}-${end} / ${total}</div>
    <button class="history-load-more" ${start <= 0 ? 'disabled' : ''}>加载更早</button>
  `;
  const btn = header.querySelector('.history-load-more');
  if (btn && !btn.disabled) {
    btn.addEventListener('click', loadOlderHistory);
  }
}

export async function loadOlderHistory() {
  const s = activeChat();
  if (!s || !s.sessionId || s.history.loading || s.history.start <= 0) return;
  s.history.loading = true;
  const before = s.history.start;
  try {
    const r = await api(`/api/projects/${state.current}/history?session=${encodeURIComponent(s.sessionId)}&before=${before}&limit=${HISTORY_PAGE}`);
    const messages = r.messages || [];
    if (messages.length) {
      const scrollBottom = $('#chat-log').scrollHeight - $('#chat-log').scrollTop;
      const container = currentChatContainer();
      const beforeEl = container.firstChild;
      // Prepend in reverse order so first old message ends up on top
      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        renderEventToLog(msg, { prepend: true, before: beforeEl });
      }
      s.history.start = r.start;
      s.history.end = r.end;
      $('#chat-log').scrollTop = $('#chat-log').scrollHeight - scrollBottom;
    }
  } catch (e) {
    console.error('loadOlderHistory failed', e);
  } finally {
    s.history.loading = false;
    renderHistoryHeader(s);
  }
}

export function renderEventToLog(evt, opts) {
  switch (evt.type) {
    case 'user': addUser(evt.text, opts); break;
    case 'assistant': addAssistant(evt.text, 'assistant', opts); break;
    case 'thinking': addAssistant(evt.text, 'thinking', opts); break;
    case 'system': addSystem(evt.text, opts); break;
    case 'turn_end': addTurnEnd(evt, opts); break;
    case 'tool_use': addToolUse(evt, opts); break;
    case 'tool_result': addToolResult(evt, opts); break;
    case 'permission_request': addPermissionRequest(evt, opts); break;
    case 'permission_denied': addPermissionDenied(evt.text, evt.toolInput, opts); break;
    case 'ask_user_question': addAskUserQuestion(evt.questions, evt.toolUseId, opts); break;
    case 'plan_preview': addPlanPreview(evt.planText); break;
    case 'plan_rejected': addSystem('计划已被拒绝'); break;
    case 'plan_mode_enter': addPlanModeEnter(evt, opts); break;
    case 'plan_saved': addPlanSaved(evt, opts); break;
    case 'edit_file': addEditFile(evt.filename, evt.snippet, evt.diff); break;
    case 'agent': addAgentBlock(evt); break;
    case 'todo_list': addTodoList(evt.items); break;
    case 'error': addError(evt.text); break;
    case 'session_end_divider': addChatEndDivider(evt.taskId, opts); break;
    default: break;
  }
}

const MAX_CLIENT_EVENTS = 3000;

export function recordEvent(chatId, evt) {
  const s = state.chats.get(chatId);
  if (!s) return;
  s.events.push(evt);
  if (s.events.length > MAX_CLIENT_EVENTS) {
    const overflow = s.events.length - MAX_CLIENT_EVENTS;
    s.events.splice(0, overflow);
    s._renderedCount = Math.max(0, (s._renderedCount || 0) - overflow);
  }
}

export async function refreshChatMessages(taskId) {
  const s = state.chats.get(taskId);
  if (!s || s.isNew) return;
  if (!s.sessionId) return;
  try {
    const r = await api(`/api/projects/${state.current}/history?session=${encodeURIComponent(s.sessionId)}&limit=${HISTORY_PAGE}`);
    s.history = { total: r.total, start: r.start, end: r.end, loading: false };
    // Preserve pending permission events from the in-memory buffer replay.
    // History (JSONL session files) doesn't contain permission_request /
    // ask_user_question because they're synthetic events generated by the
    // adapter layer.  Without this merge the approval window disappears
    // after a reconnect or page refresh.
    const pendingPerms = s.events.filter(e => e.type === 'permission_request' || e.type === 'ask_user_question');
    s.events = r.messages || [];
    for (const pe of pendingPerms) {
      const exists = s.events.some(e => e.type === pe.type && e.toolUseId === pe.toolUseId);
      if (!exists) s.events.push(pe);
    }
    if (state.activeChatId === taskId) {
      renderActiveChat();
      updateProviderUI();
      requestAnimationFrame(() => pinLastUserMessage());
    }
  } catch (e) {
    addError('刷新消息失败: ' + e.message);
  }
}

// ----------------- websocket -----------------
export function connectChatWS(chatId) {
  const s = state.chats.get(chatId);
  if (!s) return Promise.reject(new Error('no chat'));
  if (s.ws && s.ws.readyState === 1 && s.wsConnected) return Promise.resolve();
  if (s.ws) { try { s.ws.close(); } catch {} s.ws = null; }
  if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null; }
  if (!state.current) return Promise.reject(new Error('no project'));

  return new Promise((resolve, reject) => {
    const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${wsProto}//${location.host}/ws`);
    s.ws = ws;
    s.wsConnected = false;
    s._connectGen += 1;
    const myConnectId = s._connectGen;
    updateTabStatus(s.id);

    const sessionRef = { id: chatId };
    let resolved = false;
    let handshaked = false;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'attach', taskId: chatId }));
      if (s._pingTimer) { clearInterval(s._pingTimer); s._pingTimer = null; }
      s._pingTimer = setInterval(() => {
        if (ws.readyState === 1) {
          try { ws.send(JSON.stringify({ type: 'ping' })); } catch {}
        }
      }, 30000);
    };
    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }

      if (!handshaked) {
        if (msg.type === 'task_attached') {
          handshaked = true;
          s.wsConnected = true;
          s.reconnectDelay = 1000;
          updateTabStatus(s.id);
          if (!resolved) { resolved = true; resolve(); }
          handleWSMessage(msg, sessionRef);
          return;
        }
        if (msg.type === 'error' && msg.message === 'task not found') {
          ws.send(JSON.stringify({
            type: 'create',
            projectId: state.current,
            adapter: s.adapter || state.currentAdapter,
            sessionId: s.sessionId || null,
            envPresetName: s.envPresetName || null,
            envVars: s.envVars || null,
          }));
          return;
        }
      }
      handleWSMessage(msg, sessionRef);
    };
    ws.onclose = () => {
      if (s._pingTimer) { clearInterval(s._pingTimer); s._pingTimer = null; }
      if (s._connectGen !== myConnectId) return; // stale callback, ignore
      s.wsConnected = false;
      s.wsBusy = false;
      updateTabStatus(s.id);
      if (s.id === state.activeChatId) {
        $('#btn-send').disabled = false;
        $('#btn-abort').disabled = true;
      }
      scheduleReconnect(s.id);
      if (!resolved) { resolved = true; reject(new Error('closed')); }
    };
    ws.onerror = () => {
      if (s._pingTimer) { clearInterval(s._pingTimer); s._pingTimer = null; }
      if (s._connectGen !== myConnectId) return; // stale callback, ignore
      s.wsConnected = false;
      updateTabStatus(s.id);
      scheduleReconnect(s.id);
      if (s.id === state.activeChatId) {
        $('#btn-send').disabled = false;
        $('#btn-abort').disabled = true;
      }
      if (!resolved) { resolved = true; reject(new Error('error')); }
    };
  });
}

export function scheduleReconnect(chatId) {
  const s = state.chats.get(chatId);
  if (!s) return;
  if (s.reconnectTimer) return;
  if (s.ws && s.ws.readyState === 1) return;
  s.reconnectTimer = setTimeout(() => {
    s.reconnectTimer = null;
    if (s.ws && s.ws.readyState === 1) return;
    connectChatWS(chatId).catch(() => {
      // onclose/onerror will schedule the next retry
    });
  }, s.reconnectDelay);
  s.reconnectDelay = Math.min(s.reconnectDelay * 2, 30000);
}

let _refreshDebounce = null;
export function debouncedRefreshAll() {
  if (_refreshDebounce) clearTimeout(_refreshDebounce);
  _refreshDebounce = setTimeout(() => {
    _refreshDebounce = null;
    refreshTree();
    loadGit();
    if (state.activeKey) refreshActiveFile();
  }, 300);
}

let _titleFlashTimer = null;
let _originalTitle = document.title;

export function setPageTitle(title) {
  document.title = title;
  _originalTitle = title;
}

function bumpUnread(chatId) {
  if (chatId === state.activeChatId) return;
  const s = state.chats.get(chatId);
  if (!s) return;
  s.unreadCount = (s.unreadCount || 0) + 1;
  updateTabStatus(chatId);
  _flashTitle();
}

function _flashTitle() {
  if (_titleFlashTimer) return;
  _originalTitle = document.title;
  let flash = true;
  _titleFlashTimer = setInterval(() => {
    const total = Array.from(state.chats.values()).reduce((sum, s) => sum + (s.unreadCount || 0), 0);
    if (total === 0) {
      clearInterval(_titleFlashTimer);
      _titleFlashTimer = null;
      document.title = _originalTitle;
      return;
    }
    document.title = flash ? `(${total}) 新消息 — ${_originalTitle}` : _originalTitle;
    flash = !flash;
  }, 1200);
}

function sendDesktopNotification(title, body, chatId) {
  if (chatId === state.activeChatId) return;
  if (document.visibilityState === 'visible') return;
  if (!('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    const n = new Notification(title, { body, icon: '/icon.png', tag: chatId });
    n.onclick = () => { window.focus(); setActiveChat(chatId); };
  } else if (Notification.permission !== 'denied') {
    Notification.requestPermission().then((p) => {
      if (p === 'granted') sendDesktopNotification(title, body, chatId);
    });
  }
}

export function handleWSMessage(msg, sessionRef) {
  const chatId = msg.taskId || sessionRef.id;
  const s = state.chats.get(chatId) || state.chats.get(sessionRef.id);
  const isActive = (chatId === state.activeChatId) || (sessionRef.id === state.activeChatId);
  switch (msg.type) {
    case 'files_changed':
      debouncedRefreshAll();
      break;
    case 'hello':
      if (s) { updateTabStatus(chatId); }
      break;
    case 'task_attached': {
      if (s) {
        if (msg.taskId && msg.taskId !== s.id) {
          const oldId = s.id;
          state.chats.delete(oldId);
          s.id = msg.taskId;
          state.chats.set(msg.taskId, s);
          if (state.activeChatId === oldId) state.activeChatId = msg.taskId;
          sessionRef.id = msg.taskId;
        }
        s.wsConnected = true;
        const planBusy = msg.planState === 'pending_approval' || msg.planState === 'executing';
        s.wsBusy = msg.busy || planBusy;
        if (msg.sessionId) s.sessionId = msg.sessionId;
        if (msg.adapter) s.adapter = msg.adapter;
        if (msg.title) s.title = msg.title;
        if (msg.envPresetName) s.envPresetName = msg.envPresetName;
        s.isNew = false;
        if (Array.isArray(msg.queue)) { s.queue = msg.queue; if (isActive) renderQueuePanel(); }
        updateTabStatus(s.id);
        if (s.id === state.activeChatId) {
          $('#btn-send').disabled = s.wsBusy;
          $('#btn-abort').disabled = !s.wsBusy;
        }
        renderChatTabs();
        persistChatState();
      }
      break;
    }
    case 'queue_updated':
      if (s) {
        s.queue = Array.isArray(msg.queue) ? msg.queue : [];
        if (isActive) renderQueuePanel();
      }
      break;
    case 'task_meta': {
      if (s) {
        if (msg.sessionId) s.sessionId = msg.sessionId;
        if (msg.title) s.title = msg.title;
        renderChatTabs();
        persistChatState();
      }
      break;
    }
    case 'env_updated': {
      if (s && msg.envPresetName) {
        s.envPresetName = msg.envPresetName;
      }
      break;
    }
    case 'detached': break;
    case 'ai_title':
      if (s) applyChatTitle(msg.title, s);
      break;
    case 'todo_list':
      if (s) s.events.push({ type: 'todo_list', items: msg.items });
      if (isActive) addTodoList(msg.items);
      break;
    case 'edit_file':
      if (isActive) addEditFile(msg.filename, msg.snippet, msg.diff);
      else bumpUnread(chatId);
      break;
    case 'user': {
      if (s) s.events.push({ type: 'user', text: msg.text });
      if (isActive) {
        const el = addUser(msg.text);
        setPinnedContext(el, stripIdeTags(msg.text));
      }
      setBusy(true, chatId);
      break;
    }
    case 'system':
      if (msg.subtype === 'init') {
        if (s && msg.sessionId) s.sessionId = msg.sessionId;
        const evt = { type: 'system', text: `session ${msg.sessionId?.slice(0,8)} · 模型 ${msg.info?.model || '?'} · 权限 ${msg.info?.permissionMode || state.permission}` };
        if (s) s.events.push(evt);
        if (isActive) addSystem(evt.text);
      }
      break;
    case 'stream_message_start':
      if (s) {
        s.streamBlocks = new Map();
        delete s.pendingOutputTokens;
        delete s.pendingInputTokens;
        delete s.pendingCacheReadTokens;
        delete s.pendingCacheCreationTokens;
        // If we receive a stream start while wsBusy is false, it means a turn
        // was incorrectly marked as done (e.g. premature turn_done or stale
        // history turn_end). Strip the bogus markers so new content renders
        // cleanly and the UI busy state is restored.
        if (!s.wsBusy) {
          while (s.events.length >= 2 &&
                 s.events[s.events.length - 1].type === 'session_end_divider' &&
                 s.events[s.events.length - 2].type === 'turn_end') {
            s.events.pop();
            s.events.pop();
          }
          while (s.events.length && s.events[s.events.length - 1].type === 'turn_end') {
            s.events.pop();
          }
          s.wsBusy = true;
          if (isActive) {
            const root = currentChatContainer();
            const turnEnds = root?.querySelectorAll('.chat-turn-end');
            const dividers = root?.querySelectorAll('.chat-session-end');
            if (turnEnds?.length) turnEnds[turnEnds.length - 1].remove();
            if (dividers?.length) dividers[dividers.length - 1].remove();
            setBusy(true, chatId);
          }
        }
      }
      break;
    case 'stream_block_start': {
      let el, body;
      if (isActive) {
        el = msg.kind === 'thinking' ? addAssistant('', 'thinking') : addAssistant('', 'assistant');
        body = el.querySelector('.chat-body');
      }
      if (s) {
        s.streamBlocks ||= new Map();
        s.streamBlocks.set(msg.index, { kind: msg.kind, el: el || null, body: body || null, text: '' });
      }
      break;
    }
    case 'stream_delta': {
      let block = s?.streamBlocks?.get(msg.index);
      if (!block) {
        if (s) {
          s.streamBlocks ||= new Map();
          if (isActive) {
            const el = msg.kind === 'thinking' ? addAssistant('', 'thinking') : addAssistant('', 'assistant');
            const body = el.querySelector('.chat-body');
            block = { kind: msg.kind, el, body, text: '' };
            s.streamBlocks.set(msg.index, block);
          } else {
            block = { kind: msg.kind, el: null, body: null, text: '' };
            s.streamBlocks.set(msg.index, block);
          }
        }
      }
      if (block) {
        block.text += msg.text;
        if (isActive && block.body) {
          block.body.textContent = block.text;
          maybeScrollChatToBottom();
        }
        // Rough real-time output token estimate while streaming
        if (s && s.streamBlocks) {
          let chars = 0;
          for (const b of s.streamBlocks.values()) {
            if (b.kind === 'text' || b.kind === 'thinking') chars += b.text.length;
          }
          s.pendingOutputTokens = Math.ceil(chars / 3);
          if (isActive) updateProviderUI();
        }
      }
      break;
    }
    case 'stream_block_stop': break;
    case 'stream_message_stop': {
      if (s) {
        delete s.pendingOutputTokens;
        delete s.pendingInputTokens;
        delete s.pendingCacheReadTokens;
        delete s.pendingCacheCreationTokens;
      }
      break;
    }
    case 'usage': {
      if (s) {
        s.usage = {
          inputTokens: msg.inputTokens,
          outputTokens: msg.outputTokens,
          cacheCreationTokens: msg.cacheCreationTokens,
          cacheReadTokens: msg.cacheReadTokens,
        };
        delete s.pendingOutputTokens;
        delete s.pendingInputTokens;
        delete s.pendingCacheReadTokens;
        delete s.pendingCacheCreationTokens;
        if (isActive) updateProviderUI();
      }
      break;
    }
    case 'stream_finalize': {
      const map = s?.streamBlocks;
      const toDelete = [];
      if (map && map.size > 0) {
        for (const [idx, block] of map) {
          if (block.kind === msg.kind) {
            block.text = msg.text;
            if (isActive && block.body) {
              if (block.kind === 'thinking') {
                block.body.textContent = (msg.text || '').trim();
              } else {
                block.body.innerHTML = renderMarkdown(msg.text);
                block.body.querySelectorAll('code').forEach((c) => {
                  if (looksLikeFilePath(c.textContent.trim())) c.classList.add('file-ref');
                });
              }
            }
            toDelete.push(idx);
          }
        }
        for (const idx of toDelete) map.delete(idx);
      } else if (isActive) {
        addAssistant(msg.text, msg.kind === 'thinking' ? 'thinking' : 'assistant');
      }
      if (s) s.events.push({ type: msg.kind === 'thinking' ? 'thinking' : 'assistant', text: msg.text });
      break;
    }
    case 'assistant': {
      if (s) s.events.push({ type: 'assistant', text: msg.text });
      if (isActive) {
        // If a stream already rendered this text block, finalize it in-place
        // instead of creating a duplicate DOM element.
        let finalized = false;
        if (s?.streamBlocks) {
          for (const [idx, block] of s.streamBlocks) {
            if (block.kind === 'text' && block.body) {
              block.body.innerHTML = renderMarkdown(msg.text);
              block.body.querySelectorAll('code').forEach((c) => {
                if (looksLikeFilePath(c.textContent.trim())) c.classList.add('file-ref');
              });
              finalized = true;
            }
          }
          s.streamBlocks.clear();
        }
        if (!finalized) addAssistant(msg.text, 'assistant');
      } else {
        if (s?.streamBlocks) s.streamBlocks.clear();
        bumpUnread(chatId);
      }
      break;
    }
    case 'thinking': {
      if (s) s.events.push({ type: 'thinking', text: msg.text });
      if (isActive) {
        // If a stream already rendered this thinking block, finalize it in-place
        // instead of creating a duplicate DOM element.
        let finalized = false;
        if (s?.streamBlocks) {
          for (const [idx, block] of s.streamBlocks) {
            if (block.kind === 'thinking' && block.body) {
              block.body.textContent = (msg.text || '').trim();
              finalized = true;
            }
          }
          s.streamBlocks.clear();
        }
        if (!finalized) addAssistant(msg.text, 'thinking');
      } else {
        if (s?.streamBlocks) s.streamBlocks.clear();
      }
      break;
    }
    case 'tool_use':
      if (s) s.events.push({ type: 'tool_use', id: msg.id, name: msg.name, input: msg.input });
      if (isActive) addToolUse(msg);
      break;
    case 'agent':
      if (s) s.events.push({ type: 'agent', ...msg });
      if (isActive) addAgentBlock(msg);
      else bumpUnread(chatId);
      break;
    case 'agent_start': {
      if (s) s.events.push({ type: 'agent_start', ...msg });
      if (isActive) addStreamingAgentBlock(msg);
      else bumpUnread(chatId);
      break;
    }
    case 'agent_delta': {
      if (s) s.events.push({ type: 'agent_delta', ...msg });
      if (isActive) appendAgentDelta(msg);
      break;
    }
    case 'agent_stop': {
      if (s) s.events.push({ type: 'agent_stop', ...msg });
      if (isActive) finalizeAgentBlock(msg);
      break;
    }
    case 'tool_result':
      if (s) s.events.push({ type: 'tool_result', toolUseId: msg.toolUseId, output: msg.output, isError: msg.isError });
      if (isActive) addToolResult(msg);
      else bumpUnread(chatId);
      break;
    case 'result': {
      if (s) {
        s.lastResultMeta = {
          durationMs: msg.durationMs,
          costUsd: msg.costUsd,
          isError: Boolean(msg.isError),
        };
      }
      break;
    }
    case 'turn_done': {
      const cached = (s && s.lastResultMeta) || {};
      const meta = {
        durationMs: cached.durationMs != null ? cached.durationMs : msg.durationMs,
        costUsd: cached.costUsd,
        isError: cached.isError || Boolean(msg.aborted),
      };
      if (s) {
        s.wsBusy = false;
        s.history.total = (s.history.total || 0) + 1;
        s.streamBlocks = new Map();
        const evt = {
          type: 'turn_end',
          durationMs: meta.durationMs,
          costUsd: meta.costUsd,
          isError: meta.isError,
        };
        s.events.push(evt);
        s.events.push({ type: 'session_end_divider', taskId: chatId });
        s.lastResultMeta = null;
      }
      if (isActive) {
        addTurnEnd(meta);
        addChatEndDivider(chatId);
        setBusy(false, chatId);
        loadGit();
        refreshTree();
        if (state.activeKey) refreshActiveFile();
      } else {
        bumpUnread(chatId);
        sendDesktopNotification(
          s?.title || 'VibeDeck',
          meta.isError ? '对话出错' : 'AI 回复完成',
          chatId
        );
      }
      loadSessionList();
      break;
    }
    case 'permission_request':
      if (s) s.events.push({ type: 'permission_request', ...msg });
      if (isActive) addPermissionRequest(msg);
      break;
    case 'permission_denied': {
      const pd = msg.toolName
        ? `⛔ ${msg.toolName} 权限被拒绝${msg.toolInput ? ' · 输入: ' + JSON.stringify(msg.toolInput).slice(0, 80) : ''}`
        : '⛔ 工具权限被拒绝';
      if (s) s.events.push({ type: 'permission_denied', text: pd });
      if (isActive) addPermissionDenied(pd, msg.toolInput);
      break;
    }
    case 'ask_user_question':
      if (s) s.events.push({ type: 'ask_user_question', questions: msg.questions, toolUseId: msg.toolUseId });
      if (isActive) addAskUserQuestion(msg.questions, msg.toolUseId);
      break;
    case 'plan_preview': {
      if (s) {
        s.events.push({ type: 'plan_preview', planText: msg.planText, originalText: msg.originalText });
        s.wsBusy = false;
      }
      if (isActive) {
        setBusy(false, chatId);
        addPlanPreview(msg.planText, () => {
          if (s && s.ws && s.ws.readyState === 1) {
            s.ws.send(JSON.stringify({ type: 'plan_approve' }));
            setBusy(true, s.id);
          }
        }, () => {
          if (s && s.ws && s.ws.readyState === 1) {
            s.ws.send(JSON.stringify({ type: 'plan_reject' }));
          }
        });
      }
      break;
    }
    case 'plan_rejected': {
      if (s) {
        s.events.push({ type: 'plan_rejected' });
        s.wsBusy = false;
      }
      if (isActive) {
        setBusy(false, chatId);
        addSystem('计划已被拒绝');
      }
      break;
    }
    case 'plan_mode_enter':
      if (s) s.events.push({ type: 'plan_mode_enter', id: msg.id, input: msg.input });
      if (isActive) addPlanModeEnter(msg);
      break;
    case 'plan_saved':
      if (s) s.events.push({ type: 'plan_saved', filename: msg.filename, planText: msg.planText });
      if (isActive) addPlanSaved(msg);
      break;
    case 'error':
      if (s) {
        s.wsBusy = false;
        s.events.push({ type: 'session_end_divider', taskId: chatId });
      }
      if (isActive) {
        addError(msg.message || 'unknown error');
        addChatEndDivider(chatId);
        setBusy(false, chatId);
      }
      break;
    default: break;
  }
}

export function applyChatTitle(title, s) {
  if (!s || !title) return;
  s.title = title.slice(0, 60);
  renderChatTabs();
  persistChatState();
}

export function renameChat(taskId, newTitle) {
  const s = state.chats.get(taskId);
  if (!s) return;
  if (s.ws && s.ws.readyState === 1) {
    s.ws.send(JSON.stringify({ type: 'rename_title', title: newTitle }));
  }
}

export function setBusy(busy, chatId) {
  const s = chatId ? state.chats.get(chatId) : activeChat();
  if (s) s.wsBusy = busy;
  updateTabStatus(chatId || state.activeChatId);
  if (s && s.id === state.activeChatId) {
    $('#btn-send').disabled = busy;
    $('#btn-abort').disabled = !busy;
  }
}

// ---- pinned context (latest user message shown at top) ----
let _pinnedTargetId = null;

export function setPinnedContext(msgEl, text) {
  const pc = $('#pinned-context');
  if (!pc) return;
  _pinnedTargetId = msgEl.id;
  pc.querySelector('.pinned-text').textContent = text;
  pc.hidden = false;
  requestAnimationFrame(() => checkPinnedVisibility());
}

export function hidePinnedContext() {
  const pc = $('#pinned-context');
  if (pc) pc.hidden = true;
  _pinnedTargetId = null;
}

export function pinLastUserMessage() {
  const s = activeChat();
  if (!s) return;
  let lastText = '';
  for (let i = s.events.length - 1; i >= 0; i--) {
    if (s.events[i].type === 'user') { lastText = s.events[i].text || ''; break; }
  }
  if (!lastText) return;
  const text = stripIdeTags(lastText);
  const container = currentChatContainer();
  const users = container ? container.querySelectorAll('.chat-user') : [];
  const el = users.length ? users[users.length - 1] : null;
  if (el) {
    setPinnedContext(el, text);
  } else {
    const pc = $('#pinned-context');
    if (!pc) return;
    _pinnedTargetId = null;
    pc.querySelector('.pinned-text').textContent = text;
    pc.hidden = false;
  }
}

export function checkPinnedVisibility() {
  const container = currentChatContainer();
  const users = container ? container.querySelectorAll('.chat-user') : [];
  const log = $('#chat-log');
  const pc = $('#pinned-context');
  if (!users.length || !log) { hidePinnedContext(); return; }
  const logRect = log.getBoundingClientRect();

  let target = null;
  for (const u of users) {
    const r = u.getBoundingClientRect();
    if (r.bottom <= logRect.top + 4) {
      target = u;
    } else {
      break;
    }
  }

  if (target) {
    if (target.id !== _pinnedTargetId) {
      const text = target.querySelector('.chat-body')?.textContent || '';
      setPinnedContext(target, text);
    }
  } else {
    hidePinnedContext();
  }
}

$('#pinned-context').addEventListener('click', () => {
  if (!_pinnedTargetId) return;
  const target = document.getElementById(_pinnedTargetId);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(checkPinnedVisibility, 400);
  }
});

// Update pinned visibility on scroll
$('#chat-log').addEventListener('scroll', () => {
  const log = $('#chat-log');
  if (log.scrollTop < 60) loadOlderHistory();
  checkPinnedVisibility();
});

// showSessionList already includes hidePinnedContext() above.

// ----------------- chat input -----------------
$('#chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ta = $('#chat-input');
  const text = ta.value.trim();
  if (!text) return;
  const s = activeChat();
  if (!s) { addError('请先选择或新建一个对话'); return; }
  if (!s.ws || s.ws.readyState !== 1) {
    try { await connectChatWS(s.id); }
    catch { addError('WebSocket 未连接'); return; }
  }
  if (s.wsBusy) {
    // Enqueue the message instead of dropping it.
    s.ws.send(JSON.stringify({ type: 'enqueue', text }));
    ta.value = '';
    ta.style.height = '';
    return;
  }
  if (s.title === '新对话') {
    s.title = stripIdeTags(text).slice(0, 40);
    renderChatTabs();
  }
  s.ws.send(JSON.stringify({ type: 'send', text }));
  ta.value = '';
  ta.style.height = '';
  setBusy(true, s.id);
  persistChatState();
});

$('#btn-send').disabled = true;
$('#btn-new-chat').addEventListener('click', () => makeNewChatTab());
$('#btn-load-more-sessions').addEventListener('click', () => loadMoreSessions());

// Auto-load more sessions when scrolling near the bottom of the session list
$('#session-list').addEventListener('scroll', () => {
  if (!state.sessionHasMore || state.sessionLoading) return;
  const el = $('#session-list');
  if (!el) return;
  // Trigger when within 120px of the bottom
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
    loadMoreSessions();
  }
});

$('#chat-input').addEventListener('input', () => {
  const ta = $('#chat-input');
  const hasText = !!ta.value.trim();
  $('#btn-send').disabled = !hasText;
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 150) + 'px';
});

$('#btn-reconnect').addEventListener('click', async () => {
  const s = activeChat();
  if (!s) return;
  // Tear down the current socket + local render state so the user gets a
  // visible "refresh flicker" on just this tab (we don't reload the page).
  if (s.ws) { try { s.ws.close(); } catch {} s.ws = null; }
  if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null; }
  s.wsConnected = false;
  s.wsBusy = false;
  s.events = [];
  s.streamBlocks = new Map();
  s.history = { total: 0, start: 0, end: 0, loading: false };
  s.lastResultMeta = null;
  if (s.chatRoot) {
    s.chatRoot.innerHTML = '<div class="chat-msg system"><div class="chat-body muted">正在重连…</div></div>';
  }
  updateTabStatus(s.id);
  try {
    // Re-attach: server replays the task's eventBuffer; handleWSMessage will
    // re-populate events + DOM as the replay arrives.
    await connectChatWS(s.id);
    // Drop the placeholder so subsequent buffer-replay events append into a
    // clean root.
    if (s.chatRoot) s.chatRoot.innerHTML = '';
    // If we know the underlying adapter sessionId, prefer the persistent
    // jsonl history (more complete than the in-memory buffer of 5000 events).
    if (s.sessionId) await refreshChatMessages(s.id);
  } catch (e) {
    addError('重连失败: ' + (e?.message || e));
  }
});

$('#btn-abort').addEventListener('click', () => {
  const s = activeChat();
  if (s && s.ws && s.ws.readyState === 1) s.ws.send(JSON.stringify({ type: 'abort' }));
});

// ---- keyboard shortcuts ----
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'w') {
    if (document.body.dataset.active === 'code' && state.activeKey) {
      e.preventDefault();
      closeOpen(state.activeKey);
      return;
    }
    if (document.body.dataset.active === 'chat' && state.activeChatId) {
      e.preventDefault();
      closeChatTab(state.activeChatId);
      return;
    }
  }
  // MRU tab switch: Ctrl/Cmd+Tab cycles through sessions by lastAccessed
  if ((e.metaKey || e.ctrlKey) && e.key === 'Tab') {
    e.preventDefault();
    const ids = getOrderedChatIds();
    if (ids.length < 2) return;
    const idx = ids.indexOf(state.activeChatId);
    let nextIdx;
    if (e.shiftKey) {
      nextIdx = idx <= 0 ? ids.length - 1 : idx - 1;
    } else {
      nextIdx = idx < 0 || idx >= ids.length - 1 ? 0 : idx + 1;
    }
    setActiveChat(ids[nextIdx]);
  }
});

// ---- tab context menu ----
const tabContextMenu = document.getElementById('tab-context-menu');

function showTabContextMenu(taskId, x, y) {
  if (!tabContextMenu) return;
  tabContextMenu.dataset.taskId = taskId;
  tabContextMenu.hidden = false;
  const rect = tabContextMenu.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = x;
  let top = y;
  if (left + rect.width > vw - 8) left = vw - rect.width - 8;
  if (top + rect.height > vh - 8) top = y - rect.height;
  if (top < 8) top = 8;
  tabContextMenu.style.left = `${left}px`;
  tabContextMenu.style.top = `${top}px`;
}

function hideTabContextMenu() {
  if (tabContextMenu) tabContextMenu.hidden = true;
}

if (tabContextMenu) {
  tabContextMenu.addEventListener('click', (e) => {
    const item = e.target.closest('.ctx-item');
    if (!item) return;
    const action = item.dataset.action;
    const taskId = tabContextMenu.dataset.taskId;
    if (action === 'rename-title' && taskId) {
      const s = state.chats.get(taskId);
      const current = s?.title || '';
      const newTitle = prompt('新标题', current);
      if (newTitle && newTitle.trim() && newTitle.trim() !== current) {
        renameChat(taskId, newTitle.trim());
      }
    }
    if (action === 'copy-task-id' && taskId) {
      navigator.clipboard.writeText(taskId).catch(() => {});
    }
    hideTabContextMenu();
  });
}

// Dismiss menu on any click / touch / scroll outside
document.addEventListener('click', (e) => {
  if (!tabContextMenu || tabContextMenu.hidden) return;
  if (!e.target.closest('#tab-context-menu')) hideTabContextMenu();
});
document.addEventListener('scroll', () => hideTabContextMenu(), true);

// ----------------- persistence helpers -----------------
export async function restoreFromSnapshot(savedFiles, savedChats) {
  if (savedFiles && Array.isArray(savedFiles.openFiles)) {
    for (const f of savedFiles.openFiles) {
      if (f.kind === 'file') await openFile(f.path);
      else if (f.kind === 'diff') await openDiff(f.path, { cached: f.cached, repo: f.repo || '' });
    }
    for (const f of state.openFiles) {
      const saved = savedFiles.openFiles.find((sf) => sf.key === f.key);
      if (saved && !saved.preview) f.preview = false;
    }
    if (savedFiles.activeKey && state.openFiles.find((x) => x.key === savedFiles.activeKey)) {
      state.activeKey = savedFiles.activeKey;
    }
    if (savedFiles.previewKey && state.openFiles.find((x) => x.key === savedFiles.previewKey && x.preview)) {
      state.previewKey = savedFiles.previewKey;
    } else {
      state.previewKey = null;
    }
    renderTabs(); renderActiveFile();
  }
  if (savedChats && Array.isArray(savedChats.taskIds)) {
    for (const tid of savedChats.taskIds) {
      await openChatTab(tid);
    }
    if (savedChats.activeTaskId && state.chats.has(savedChats.activeTaskId)) {
      setActiveChat(savedChats.activeTaskId);
    } else {
      const remaining = Array.from(state.chats.keys());
      if (remaining.length) setActiveChat(remaining[remaining.length - 1]);
    }
  }
}

import {
  api, state, $, $$, storageKey, activeChat, formatBytes, escapeHtml,
} from './core.js';
import { setActive, openDrawer, updateProviderUI } from './ui.js';
import { t } from './i18n.js';
import { loadTree, refreshTree, renderTabs, renderActiveFile } from './files.js';
import { loadGit } from './git.js';
import { loadSessionList, showSessionList, renderChatTabs, restoreFromSnapshot } from './chats.js';
import { loadFunctions } from './functions.js';
import { persistFileState, persistChatState, readGitState } from './persistence.js';
import { loadEnvPresets, renderEnvPresetDropdown, initEnvPresetDialog, openEnvPresetDialog } from './env-presets.js';

// ----------------- topbar / projects -----------------

function getProjectQueryParam() {
  try {
    const params = new URLSearchParams(window.location.search);
    const v = params.get('project');
    return v ? v.trim() : null;
  } catch { return null; }
}

function findProjectByQuery(query) {
  if (!query) return null;
  const q = String(query).toLowerCase();
  return state.projects.find((p) => {
    if (p.id === query) return true;
    if (p.name && p.name.toLowerCase() === q) return true;
    try {
      const base = p.path ? p.path.split(/[/\\]/).filter(Boolean).pop() : '';
      if (base && base.toLowerCase() === q) return true;
    } catch {}
    return false;
  }) || null;
}

function syncProjectToURL(project) {
  try {
    const url = new URL(window.location.href);
    if (project) {
      url.searchParams.set('project', project.name || project.id);
    } else {
      url.searchParams.delete('project');
    }
    window.history.replaceState(null, '', url);
  } catch {}
}

function readStored(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export async function loadProjects() {
  const r = await api('/api/projects');
  state.projects = r.projects;
  state.adapters = r.adapters;

  const sel = $('#project-select');
  sel.innerHTML = '';
  if (!state.projects.length) {
    const opt = document.createElement('option');
    opt.value = ''; opt.textContent = `— ${t('addProject')} —`;
    sel.appendChild(opt);
  } else {
    for (const p of state.projects) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      sel.appendChild(opt);
    }
  }

  // Restore saved adapter preference
  const savedAdapter = localStorage.getItem('vibedeck:adapter');
  if (savedAdapter && state.adapters.some(a => a.id === savedAdapter && a.available)) {
    state.currentAdapter = savedAdapter;
  }
  // Populate adapter selector
  const asel = $('#adapter-select');
  if (asel && state.adapters.length) {
    asel.innerHTML = '';
    for (const a of state.adapters) {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.textContent = a.label + (a.available ? '' : ' (未安装)');
      opt.disabled = !a.available;
      asel.appendChild(opt);
    }
    asel.value = state.currentAdapter;
  }
  updateProviderUI();

  // Restore saved env preset preference
  const savedEnvPreset = localStorage.getItem('vibedeck:env-preset');
  if (savedEnvPreset) state.currentEnvPreset = savedEnvPreset;

  // Load env presets and init dialog
  loadEnvPresets().then(() => {
    renderEnvPresetDropdown();
  });
  initEnvPresetDialog();

  const queryProject = findProjectByQuery(getProjectQueryParam());
  const last = localStorage.getItem('vibedeck:last-project');
  const initial = queryProject || state.projects.find((p) => p.id === last) || state.projects[0];
  if (initial) {
    sel.value = initial.id;
    selectProject(initial.id);
  } else {
    setEmptyState(t('noProjectsYet'));
  }

  // Toggle edit/delete menu items based on whether any project exists
  const hasProjects = !!state.projects.length;
  $$('.project-menu-item[data-action="edit"]').forEach((el) => { el.disabled = !hasProjects; });
  $$('.project-menu-item[data-action="delete"]').forEach((el) => { el.disabled = !hasProjects; });
}

export function setEmptyState(msg) {
  $('#chat-log').innerHTML = `<div class="empty-state"><div>${msg}</div></div>`;
  $('#tree-list').innerHTML = '';
  state.openFiles = [];
  state.activeKey = null;
  state.previewKey = null;
  renderTabs(); renderActiveFile();
  $('#git-status-list').innerHTML = '';
  $('#git-log-list').innerHTML = '';
  const fw = $('#functions-wrap');
  if (fw) fw.hidden = true;
}

export async function selectProject(id) {
  const proj = state.projects.find((p) => p.id === id);
  if (!proj) return;
  state.current = id;
  state.adapter = proj.adapter || 'claude';
  state.permission = proj.permissionMode || 'acceptEdits';
  // Read previously persisted state BEFORE we clear, otherwise the renderTabs
  // call below would overwrite it with the empty initial state.
  const savedFiles = readStored(`vibedeck:project:${id}:openFiles`);
  const savedChats = readStored(`vibedeck:project:${id}:chats`)
    || readStored(`vibedeck:project:${id}:sessions`);
  state.restoring = true;
  state.openFiles = [];
  state.activeKey = null;
  state.previewKey = null;
  // Close all per-chat websockets when switching projects, and detach
  // their chatRoot DOM nodes so messages from the previous project's tabs
  // don't bleed into the new project's chat log.
  for (const s of state.chats.values()) {
    if (s.ws) { try { s.ws.close(); } catch {} s.ws = null; }
    if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null; }
    if (s.chatRoot) { try { s.chatRoot.remove(); } catch {} s.chatRoot = null; }
  }
  state.chats = new Map();
  state.activeChatId = null;
  // Belt and suspenders: ensure no orphan chat content lingers in the DOM.
  $('#chat-log').innerHTML = '';
  state.availableSessions = [];
  state.gitRepos = [];
  state.collapsedRepos = new Set();
  localStorage.setItem('vibedeck:last-project', id);
  syncProjectToURL(proj);

  $('#permission-select').value = state.permission;
  renderTabs(); renderActiveFile();
  renderChatTabs();
  showSessionList();

  readGitState();  // restore collapsed repo state before rendering git status

  await Promise.all([loadGit(), loadSessionList(), loadFunctions(), loadEnvPresets()]);
  await loadTree('');
  await restoreFromSnapshot(savedFiles, savedChats);
  state.restoring = false;
  // now persist current (possibly restored) state
  persistFileState();
  persistChatState();
  document.dispatchEvent(new CustomEvent('project-changed', { detail: { id } }));
}

// ----------------- event listeners -----------------

$('#project-select').addEventListener('change', (e) => {
  if (e.target.value) selectProject(e.target.value);
});

$('#adapter-select').addEventListener('change', (e) => {
  state.currentAdapter = e.target.value;
  try { localStorage.setItem('vibedeck:adapter', state.currentAdapter); } catch {}
  updateProviderUI();
});

$('#env-preset-select').addEventListener('change', (e) => {
  state.currentEnvPreset = e.target.value;
  try { localStorage.setItem('vibedeck:env-preset', state.currentEnvPreset); } catch {}
});

$('#btn-settings-env-presets').addEventListener('click', () => {
  openEnvPresetDialog();
});

$('#permission-select').addEventListener('change', async (e) => {
  state.permission = e.target.value;
  if (state.current) {
    try { await api(`/api/projects/${state.current}`, { method: 'PUT', body: { permissionMode: state.permission } }); } catch {}
    // Propagate the new permission mode to the backend Task + adapter in-place,
    // so the next send() uses the updated mode. No need to reconnect WS.
    const s = activeChat();
    if (s && s.ws && s.ws.readyState === 1) {
      s.ws.send(JSON.stringify({ type: 'set_permission', mode: state.permission }));
    }
  }
});

// ----------------- project menu dropdown -----------------
const menuToggle = $('#btn-project-menu');
const menu = $('#project-menu');

function openProjectMenu() {
  menu.hidden = false;
}
function closeProjectMenu() {
  menu.hidden = true;
}
function toggleProjectMenu() {
  if (menu.hidden) openProjectMenu();
  else closeProjectMenu();
}

menuToggle.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleProjectMenu();
});

// Close on outside click
document.addEventListener('click', (e) => {
  if (!menu.hidden && !menu.contains(e.target) && e.target !== menuToggle) {
    closeProjectMenu();
  }
});

// Menu item actions
menu.addEventListener('click', (e) => {
  const item = e.target.closest('.project-menu-item');
  if (!item) return;
  const action = item.dataset.action;
  closeProjectMenu();

  if (action === 'add') {
    const dlg = $('#dlg-add-project');
    $('#add-path').value = ''; $('#add-name').value = '';
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    hidePathAutocomplete();
  } else if (action === 'edit') {
    const proj = state.projects.find((p) => p.id === state.current);
    if (!proj) return;
    $('#edit-path').value = proj.path;
    $('#edit-name').value = proj.name || '';
    const dlg = $('#dlg-edit-project');
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  } else if (action === 'delete') {
    const proj = state.projects.find((p) => p.id === state.current);
    if (!proj) return;
    const msgEl = $('#confirm-delete-msg');
    const okBtn = $('#btn-confirm-delete-ok');
    const cancelBtn = $('#btn-confirm-delete-cancel');
    const dlg = $('#dlg-confirm-delete');

    msgEl.innerHTML = `确定删除项目 "<strong>${escapeHtml(proj.name)}</strong>" 吗？<br>这不会删除本地文件。`;
    okBtn.disabled = false;
    okBtn.textContent = '删除';

    const cleanup = () => {
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      dlg.close();
    };

    cancelBtn.onclick = cleanup;
    okBtn.onclick = async () => {
      okBtn.disabled = true;
      okBtn.textContent = '删除中…';
      try {
        await api(`/api/projects/${state.current}`, { method: 'DELETE' });
        state.current = null;
        cleanup();
        await loadProjects();
      } catch (err) {
        okBtn.disabled = false;
        okBtn.textContent = '删除';
        msgEl.innerHTML = `<span style="color:var(--danger)">删除失败：${escapeHtml(err.message)}</span>`;
      }
    };

    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }
});

// ---- path autocomplete ----
let _autocompleteTimer = null;
let _autocompleteIdx = -1;
const AC_DEBOUNCE_MS = 200;

function hidePathAutocomplete() {
  const ac = $('#path-autocomplete');
  ac.hidden = true;
  ac.innerHTML = '';
  _autocompleteIdx = -1;
}

async function doPathAutocomplete() {
  const input = $('#add-path');
  const val = input.value;
  if (val.length < 2) { hidePathAutocomplete(); return; }

  let entries;
  try {
    const r = await api(`/api/fs/ls?path=${encodeURIComponent(val)}`);
    entries = r.entries || [];
  } catch {
    entries = [];
  }

  const ac = $('#path-autocomplete');
  if (!entries.length) {
    hidePathAutocomplete();
    return;
  }

  _autocompleteIdx = -1;
  ac.innerHTML = '';
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const row = document.createElement('div');
    row.className = `path-entry ${e.type === 'dir' ? 'dir' : 'file'}`;
    row.dataset.idx = i;
    row.dataset.fullpath = e.path;
    const icon = e.type === 'dir' ? '▸' : '•';
    const sizeStr = e.size != null ? formatBytes(e.size) : '';
    row.innerHTML = `<span class="entry-icon">${icon}</span><span class="entry-name"></span><span class="entry-size">${sizeStr}</span>`;
    row.querySelector('.entry-name').textContent = e.name;
    row.addEventListener('mousedown', (ev) => {
      ev.preventDefault(); // prevent blur before click fires
      input.value = e.path + (e.type === 'dir' ? '/' : '');
      input.focus();
      hidePathAutocomplete();
    });
    ac.appendChild(row);
  }
  ac.hidden = false;
}

function moveAutocompleteSelection(delta) {
  const ac = $('#path-autocomplete');
  const rows = $$('.path-entry', ac);
  if (!rows.length) return;
  if (_autocompleteIdx >= 0 && _autocompleteIdx < rows.length) {
    rows[_autocompleteIdx].classList.remove('active');
  }
  _autocompleteIdx += delta;
  if (_autocompleteIdx >= rows.length) _autocompleteIdx = 0;
  if (_autocompleteIdx < 0) _autocompleteIdx = rows.length - 1;
  rows[_autocompleteIdx].classList.add('active');
  rows[_autocompleteIdx].scrollIntoView({ block: 'nearest' });
}

function acceptAutocompleteSelection() {
  const ac = $('#path-autocomplete');
  const rows = $$('.path-entry', ac);
  let target;
  if (_autocompleteIdx >= 0 && _autocompleteIdx < rows.length) {
    target = rows[_autocompleteIdx];
  } else if (rows.length === 1) {
    target = rows[0];
  }
  if (target) {
    const input = $('#add-path');
    input.value = target.dataset.fullpath + (target.classList.contains('dir') ? '/' : '');
    input.focus();
  }
  hidePathAutocomplete();
}

$('#add-path').addEventListener('input', () => {
  if (_autocompleteTimer) clearTimeout(_autocompleteTimer);
  _autocompleteTimer = setTimeout(doPathAutocomplete, AC_DEBOUNCE_MS);
});

$('#add-path').addEventListener('keydown', (e) => {
  const ac = $('#path-autocomplete');
  if (ac.hidden) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); moveAutocompleteSelection(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveAutocompleteSelection(-1); }
  else if (e.key === 'Enter' || e.key === 'Tab') {
    if (_autocompleteIdx >= 0) {
      e.preventDefault();
      acceptAutocompleteSelection();
    }
  }
  else if (e.key === 'Escape') { e.preventDefault(); hidePathAutocomplete(); }
});

$('#add-path').addEventListener('blur', () => {
  // Small delay to allow mousedown on autocomplete entries to fire first
  setTimeout(hidePathAutocomplete, 150);
});

// Hide autocomplete when dialog is closed (cancel or escape)
$('#dlg-add-project').addEventListener('close', hidePathAutocomplete);

// Hide autocomplete when clicking outside
document.addEventListener('click', (e) => {
  const dlg = $('#dlg-add-project');
  if (dlg.open && !dlg.contains(e.target)) hidePathAutocomplete();
});

$('#form-add-project').addEventListener('submit', async (e) => {
  e.preventDefault();
  const dlg = $('#dlg-add-project');
  if (e.submitter && e.submitter.value === 'cancel') { dlg.close(); return; }
  const path = $('#add-path').value.trim();
  const name = $('#add-name').value.trim();
  if (!path) return;
  try {
    const proj = await api('/api/projects', { method: 'POST', body: { path, name: name || undefined } });
    dlg.close();
    await loadProjects();
    $('#project-select').value = proj.id;
    selectProject(proj.id);
  } catch (err) {
    alert('添加失败: ' + err.message);
  }
});

// ---- edit form submission stays, bound to the dialog form ----
$('#form-edit-project').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.current) return;
  const name = $('#edit-name').value.trim();
  try {
    await api(`/api/projects/${state.current}`, { method: 'PUT', body: { name } });
    $('#dlg-edit-project').close();
    await loadProjects();
  } catch (err) {
    alert('编辑项目失败: ' + err.message);
  }
});

// delete project now handled by project-menu dropdown above

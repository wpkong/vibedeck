// Environment variable preset management UI.
// Handles the preset dropdown, dialog, and API calls.
import { api, state, $, $$, activeChat } from './core.js';

// --- API ---
export async function loadEnvPresets() {
  try {
    const r = await api('/api/env-presets');
    state.envPresets = r.presets || {};
  } catch {
    state.envPresets = {};
  }
}

async function savePreset(id, name, vars) {
  const r = await api(`/api/env-presets/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: { name, vars },
  });
  if (!r.ok) throw new Error(r.error || '保存失败');
}

async function deletePreset(id) {
  const r = await api(`/api/env-presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!r.ok && r.error) throw new Error(r.error);
}

// --- Dropdown ---
export function renderEnvPresetDropdown() {
  const sel = $('#env-preset-select');
  if (!sel) return;
  const currentVal = sel.value || state.currentEnvPreset || '';
  sel.innerHTML = '';

  const defaultOpt = document.createElement('option');
  defaultOpt.value = '';
  defaultOpt.textContent = 'Default';
  sel.appendChild(defaultOpt);

  for (const [id, p] of Object.entries(state.envPresets)) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = p.name || id;
    sel.appendChild(opt);
  }

  // Restore selection if it still exists; otherwise fall back to ''
  if (currentVal && Object.prototype.hasOwnProperty.call(state.envPresets, currentVal)) {
    sel.value = currentVal;
  } else {
    sel.value = '';
  }
}

function resolveEnvVars(presetId) {
  if (!presetId) return null;
  const p = state.envPresets[presetId];
  return p?.vars || null;
}

// --- Dialog: Preset List ---
export function openEnvPresetDialog() {
  const dlg = $('#dlg-env-presets');
  if (!dlg) return;
  renderEnvPresetList();
  dlg.showModal();
}

function renderEnvPresetList() {
  const list = $('#env-presets-list');
  if (!list) return;

  const entries = Object.entries(state.envPresets);
  if (entries.length === 0) {
    list.innerHTML = '<p class="muted" style="text-align:center;padding:20px;">暂无环境变量预设</p>';
  } else {
    list.innerHTML = entries.map(([id, p]) => {
      const count = p.vars ? Object.keys(p.vars).length : 0;
      return `
        <div class="env-preset-row">
          <span class="preset-name">${escapeHTML(p.name || id)}</span>
          <span class="preset-var-count">${count} 个变量</span>
          <button class="sm-btn" data-action="inject-preset" data-id="${escapeHTML(id)}">注入</button>
          <button class="sm-btn" data-action="edit-preset" data-id="${escapeHTML(id)}">编辑</button>
          <button class="sm-btn danger" data-action="delete-preset" data-id="${escapeHTML(id)}">删除</button>
        </div>`;
    }).join('');
  }

  // Bind buttons
  list.querySelectorAll('[data-action="inject-preset"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const s = activeChat();
      if (!s || !s.ws || s.ws.readyState !== 1) { alert('当前没有打开的会话或未连接'); return; }
      const p = state.envPresets[btn.dataset.id];
      if (!p) return;
      s.envPresetName = p.name || null;
      s.envVars = p.vars || null;
      s.ws.send(JSON.stringify({
        type: 'set_env',
        envPresetName: s.envPresetName,
        envVars: s.envVars,
      }));
      $('#dlg-env-presets')?.close();
    });
  });
  list.querySelectorAll('[data-action="edit-preset"]').forEach(btn => {
    btn.addEventListener('click', () => openPresetEditDialog(btn.dataset.id));
  });
  list.querySelectorAll('[data-action="delete-preset"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm(`确定要删除预设「${state.envPresets[btn.dataset.id]?.name || btn.dataset.id}」吗？\n已使用该预设的会话不会受影响。`)) return;
      try {
        await deletePreset(btn.dataset.id);
        await loadEnvPresets();
        renderEnvPresetDropdown();
        renderEnvPresetList();
      } catch (e) {
        alert(`删除失败: ${e.message}`);
      }
    });
  });
}

// --- Dialog: Edit Preset ---
function slugify(name) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s/\\]+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'preset';
}

export function openPresetEditDialog(presetId) {
  const dlg = $('#dlg-env-preset-edit');
  if (!dlg) return;

  const isNew = !presetId;
  const title = $('#env-preset-edit-title');
  if (title) title.textContent = isNew ? '添加环境变量预设' : '编辑环境变量预设';

  const nameInput = $('#env-preset-edit-name');
  const varList = $('#env-var-list');

  if (isNew) {
    if (nameInput) nameInput.value = '';
    if (varList) varList.innerHTML = '';
  } else {
    const p = state.envPresets[presetId];
    if (!p) return;
    if (nameInput) nameInput.value = p.name || '';
    if (varList) {
      const vars = p.vars || {};
      const entries = Object.keys(vars).length > 0
        ? Object.entries(vars).map(([k, v]) => renderVarRow(k, v)).join('')
        : '';
      varList.innerHTML = entries;
      bindVarRowButtons(varList);
    }
  }

  dlg.dataset.editId = presetId || '';
  dlg.showModal();
}

function renderVarRow(key, value) {
  return `
    <div class="env-var-row">
      <input type="text" class="var-key" placeholder="变量名" value="${escapeHTML(key || '')}" />
      <input type="text" class="var-val" placeholder="变量值" value="${escapeHTML(value || '')}" />
      <button type="button" class="btn-remove-var" title="删除此变量">×</button>
    </div>`;
}

function bindVarRowButtons(container) {
  container.querySelectorAll('.btn-remove-var').forEach(btn => {
    btn.addEventListener('click', () => {
      btn.closest('.env-var-row')?.remove();
    });
  });
}

function collectVarRows() {
  const rows = $$('.env-var-row', $('#env-var-list'));
  const vars = {};
  for (const row of rows) {
    const keyInput = row.querySelector('.var-key');
    const valInput = row.querySelector('.var-val');
    const k = (keyInput?.value || '').trim();
    if (k) vars[k] = valInput?.value || '';
  }
  return vars;
}

// --- Preset Dialog Event Bindings ---
export function initEnvPresetDialog() {
  // Close buttons
  $('#btn-env-presets-close')?.addEventListener('click', () => {
    $('#dlg-env-presets')?.close();
  });

  // Add new preset button
  $('#btn-env-preset-add')?.addEventListener('click', () => {
    openPresetEditDialog(null);
  });

  // Edit form: cancel button
  $('#btn-env-preset-edit-cancel')?.addEventListener('click', () => {
    $('#dlg-env-preset-edit')?.close();
  });

  // Edit form: save button
  $('#btn-env-preset-edit-save')?.addEventListener('click', async () => {
    const dlg = $('#dlg-env-preset-edit');
    if (!dlg) return;

    const name = $('#env-preset-edit-name')?.value?.trim();
    const vars = collectVarRows();

    if (!name) { alert('请输入名称'); return; }

    const existingId = dlg.dataset.editId || '';
    const id = existingId || slugify(name);

    try {
      await savePreset(id, name, vars);
      await loadEnvPresets();
      renderEnvPresetDropdown();
      renderEnvPresetList();
      dlg.close();
    } catch (e) {
      alert('保存失败: ' + (e.message || e));
    }
  });

  // Add var row button
  $('#btn-env-var-add-row')?.addEventListener('click', () => {
    const list = $('#env-var-list');
    if (!list) return;
    const row = document.createElement('div');
    row.innerHTML = renderVarRow('', '');
    const rowEl = row.firstElementChild;
    list.appendChild(rowEl);
    bindVarRowButtons(list);
  });

  // Parse button: handles "KEY=VAL" lines, "export KEY=VAL", "KEY=VAL;KEY2=VAL2",
  // and quoted/shell-referenced values like KEY="$OTHER_VAR"
  $('#btn-env-parse')?.addEventListener('click', () => {
    const raw = $('#env-parse-input')?.value?.trim();
    if (!raw) return;

    // Split by semicolons or newlines, strip optional "export " prefix
    const pairs = raw
      .split(/[;\n]+/)
      .map(s => s.trim())
      .map(s => s.replace(/^export\s+/i, ''))
      .filter(s => s.includes('='));

    if (pairs.length === 0) {
      alert('未找到 KEY=VALUE 格式的内容');
      return;
    }

    const list = $('#env-var-list');
    if (!list) return;
    list.innerHTML = '';

    for (const pair of pairs) {
      const eq = pair.indexOf('=');
      const k = pair.slice(0, eq).trim();
      let v = pair.slice(eq + 1).trim();
      // Strip surrounding single/double quotes (shell-style: KEY="val with spaces")
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (!k) continue;
      const row = document.createElement('div');
      row.innerHTML = renderVarRow(k, v);
      list.appendChild(row.firstElementChild);
    }
    bindVarRowButtons(list);
  });
}

// --- Helpers ---
function escapeHTML(str) {
  const div = document.createElement('div');
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

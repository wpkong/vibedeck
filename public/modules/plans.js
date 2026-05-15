import { $, $$, api, state } from './core.js';
import { renderMarkdown } from './markdown.js';

let currentPlanFile = null;

export function togglePlansPanel(show) {
  const panel = $('#plans-panel');
  if (!panel) return;
  if (show == null) {
    panel.hidden = !panel.hidden;
  } else {
    panel.hidden = !show;
  }
  if (!panel.hidden) {
    fetchPlans();
  }
}

function renderPlanItem(p) {
  const d = new Date(p.mtime);
  const dateStr = d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const sizeStr = p.size < 1024 ? `${p.size} B` : p.size < 1048576 ? `${(p.size / 1024).toFixed(1)} KB` : `${(p.size / 1048576).toFixed(1)} MB`;
  return `<li class="plans-item" data-file="${escapeHtml(p.filename)}">
    <span class="plans-item-name">${escapeHtml(p.filename)}</span>
    <span class="plans-item-meta">${dateStr} · ${sizeStr}</span>
  </li>`;
}

async function fetchPlans() {
  const list = $('#plans-list');
  const content = $('#plans-content');
  if (!list || !content) return;

  // Always reset to list view when opening
  list.hidden = false;
  content.hidden = true;
  currentPlanFile = null;

  const taskId = state.activeChatId;
  if (!taskId) {
    list.innerHTML = '<li class="plans-empty">请先打开一个对话</li>';
    return;
  }

  try {
    const data = await api(`/api/tasks/${encodeURIComponent(taskId)}/plans`);
    const plans = data.plans || [];
    const otherPlans = data.otherPlans || [];

    if (plans.length === 0 && otherPlans.length === 0) {
      list.innerHTML = '<li class="plans-empty">暂无计划文件</li>';
      return;
    }

    let html = '';
    for (const p of plans) {
      html += renderPlanItem(p);
    }
    if (otherPlans.length > 0) {
      html += '<li class="plans-section-label">本项目的其他计划</li>';
      for (const p of otherPlans) {
        html += renderPlanItem(p);
      }
    }
    list.innerHTML = html;
  } catch (err) {
    list.innerHTML = `<li class="plans-error">加载失败: ${escapeHtml(err.message)}</li>`;
  }
}

export async function openPlan(filename) {
  const list = $('#plans-list');
  const content = $('#plans-content');
  const render = $('#plans-render');
  const label = $('#plans-filename');
  if (!list || !content || !render || !label) return;

  label.textContent = filename;
  render.innerHTML = '<div class="plans-loading">加载中...</div>';
  list.hidden = true;
  content.hidden = false;
  currentPlanFile = filename;

  try {
    const taskId = state.activeChatId;
    let data;
    if (taskId) {
      data = await api(`/api/tasks/${encodeURIComponent(taskId)}/plans/${encodeURIComponent(filename)}`);
    } else {
      data = await api(`/api/plans/${encodeURIComponent(filename)}`);
    }
    render.innerHTML = renderMarkdown(data.content);
  } catch (err) {
    render.innerHTML = `<div class="plans-error">加载失败: ${escapeHtml(err.message)}</div>`;
  }
}

function backToList() {
  const list = $('#plans-list');
  const content = $('#plans-content');
  if (!list || !content) return;
  list.hidden = false;
  content.hidden = true;
  currentPlanFile = null;
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// --- event wiring ---

$('#btn-plans').addEventListener('click', (e) => {
  e.stopPropagation();
  togglePlansPanel();
});

$('#btn-plans-close').addEventListener('click', () => {
  togglePlansPanel(false);
});

$('#btn-plans-back').addEventListener('click', () => {
  backToList();
});

// Click on a plan file in the list
$('#plans-list').addEventListener('click', (e) => {
  const item = e.target.closest('.plans-item');
  if (!item) return;
  const file = item.dataset.file;
  if (file) openPlan(file);
});

// Close plans panel when clicking outside
document.addEventListener('click', (e) => {
  const panel = $('#plans-panel');
  if (!panel || panel.hidden) return;
  if (!panel.contains(e.target) && e.target.id !== 'btn-plans') {
    togglePlansPanel(false);
  }
});

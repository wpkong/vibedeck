import { $, api } from './core.js';
import { togglePlansPanel } from './plans.js';
import { toggleTodosPanel } from './chat.js';

let currentDate = new Date().toISOString().slice(0, 10);

function toggleMoreMenu(show) {
  const menu = $('#more-menu');
  if (!menu) return;
  menu.hidden = show != null ? !show : !menu.hidden;
}

function closeMoreMenu() {
  const menu = $('#more-menu');
  if (menu) menu.hidden = true;
}

export function toggleLogsPanel(show) {
  const panel = $('#logs-panel');
  if (!panel) return;
  if (show == null) {
    panel.hidden = !panel.hidden;
  } else {
    panel.hidden = !show;
  }
  if (!panel.hidden) fetchLogs();
}

async function fetchLogs() {
  const content = $('#logs-content');
  const dateLabel = $('#logs-date');
  if (!content) return;
  content.innerHTML = '<div class="logs-empty">加载中...</div>';
  try {
    const data = await api(`/api/logs?date=${encodeURIComponent(currentDate)}&limit=300`);
    if (dateLabel) dateLabel.textContent = data.date;
    if (data.lines.length === 0) {
      content.innerHTML = '<div class="logs-empty">暂无日志</div>';
      return;
    }
    content.innerHTML = data.lines.map(renderLogEntry).join('');
  } catch (err) {
    content.innerHTML = `<div class="logs-empty">加载失败: ${escapeHtml(err.message)}</div>`;
  }
}

function renderLogEntry(line) {
  const level = line.level || 'INFO';
  const comp = line.component || '?';
  const time = line.time ? line.time.split('T')[1] || line.time : '';
  const msg = line.msg || line.raw || '';
  const meta = {};
  for (const [k, v] of Object.entries(line)) {
    if (k !== 'time' && k !== 'level' && k !== 'component' && k !== 'msg') {
      meta[k] = v;
    }
  }
  const metaKeys = Object.keys(meta);
  const metaHtml = metaKeys.length
    ? `<div class="log-entry-meta">${metaKeys.map((k) => `${k}: ${JSON.stringify(meta[k])}`).join(' · ')}</div>`
    : '';
  return `<div class="log-entry" data-level="${level}">
    <div style="display:flex;gap:6px;align-items:center;margin-bottom:2px;flex-wrap:wrap;">
      <span class="log-entry-time">${time}</span>
      <span class="log-entry-comp">${comp}</span>
      <span style="font-size:10px;color:var(--fg-muted);">${level}</span>
    </div>
    <div class="log-entry-msg">${escapeHtml(msg)}</div>
    ${metaHtml}
  </div>`;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// --- event wiring ---

$('#btn-more')?.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMoreMenu();
});

$('#more-menu')?.addEventListener('click', (e) => {
  e.stopPropagation();
  const item = e.target.closest('.more-menu-item');
  if (!item) return;
  closeMoreMenu();
  const action = item.dataset.action;
  if (action === 'plans') togglePlansPanel();
  if (action === 'todos') toggleTodosPanel();
  if (action === 'logs') toggleLogsPanel();
  if (action === 'env-presets') {
    import('./env-presets.js').then(m => m.openEnvPresetDialog());
  }
});

$('#btn-logs-close')?.addEventListener('click', () => toggleLogsPanel(false));
$('#btn-logs-refresh')?.addEventListener('click', () => fetchLogs());

// Close menus/panels when clicking outside
document.addEventListener('click', (e) => {
  const moreMenu = $('#more-menu');
  const moreBtn = $('#btn-more');
  if (moreMenu && !moreMenu.hidden && !moreMenu.contains(e.target) && e.target !== moreBtn) {
    closeMoreMenu();
  }
  const logsPanel = $('#logs-panel');
  if (logsPanel && !logsPanel.hidden && !logsPanel.contains(e.target)) {
    toggleLogsPanel(false);
  }
  const todosPanel = $('#todos-panel');
  if (todosPanel && !todosPanel.hidden && !todosPanel.contains(e.target)) {
    toggleTodosPanel(false);
  }
});

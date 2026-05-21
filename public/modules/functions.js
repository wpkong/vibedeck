import { api, state, $, $$ } from './core.js';

// ----------------- functions menu -----------------

const functionsWrap = $('#functions-wrap');
const functionsBtn = $('#btn-functions');
const functionsMenu = $('#functions-menu');

export async function loadFunctions() {
  state.projectFunctions = [];
  if (!state.current) {
    hideFunctionsMenu();
    return;
  }
  try {
    const r = await api(`/api/projects/${state.current}/functions`);
    state.projectFunctions = r.functions || [];
  } catch (e) {
    console.error('loadFunctions failed', e);
    state.projectFunctions = [];
  }
  renderFunctionsMenu();
}

function renderFunctionsMenu() {
  const list = state.projectFunctions || [];
  if (!list.length) {
    hideFunctionsMenu();
    return;
  }
  functionsWrap.hidden = false;
  functionsMenu.innerHTML = '';
  for (const f of list) {
    const btn = document.createElement('button');
    btn.className = 'project-menu-item';
    btn.textContent = f.name;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFunctionsMenu();
      runFunction(f.name);
    });
    functionsMenu.appendChild(btn);
  }
}

function hideFunctionsMenu() {
  functionsWrap.hidden = true;
  closeFunctionsMenu();
}

function openFunctionsMenu() {
  functionsMenu.hidden = false;
}
function closeFunctionsMenu() {
  functionsMenu.hidden = true;
}
function toggleFunctionsMenu() {
  if (functionsMenu.hidden) openFunctionsMenu();
  else closeFunctionsMenu();
}

functionsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleFunctionsMenu();
});

// Close on outside click
document.addEventListener('click', (e) => {
  if (!functionsMenu.hidden && !functionsMenu.contains(e.target) && e.target !== functionsBtn) {
    closeFunctionsMenu();
  }
});

const resultPanel = $('#function-result-panel');
const resultTitle = $('#function-result-title');
const resultStatus = $('#function-result-status');
const resultLog = $('#function-result-log');
const resultClose = $('#btn-function-result-close');

function openResultPanel(name, ok, exitCode, stdout, stderr, errorMsg) {
  resultTitle.textContent = name;
  const statusText = errorMsg ? `执行出错` : (ok ? '执行成功' : `执行失败 (exit ${exitCode})`);
  resultStatus.textContent = statusText;
  resultStatus.className = 'function-result-status ' + (errorMsg || !ok ? 'err' : 'ok');

  const parts = [];
  if (stdout) parts.push(stdout);
  if (stderr) parts.push('stderr:\n' + stderr);
  if (errorMsg) parts.push('error: ' + errorMsg);
  resultLog.querySelector('code').textContent = parts.join('\n\n') || '(无输出)';

  resultPanel.hidden = false;
}

function closeResultPanel() {
  resultPanel.hidden = true;
}

resultClose.addEventListener('click', closeResultPanel);

document.addEventListener('click', (e) => {
  if (!resultPanel.hidden && !resultPanel.contains(e.target)) {
    closeResultPanel();
  }
});

async function runFunction(name) {
  try {
    const r = await api(`/api/projects/${state.current}/functions/${encodeURIComponent(name)}/run`, {
      method: 'POST',
    });
    openResultPanel(name, r.ok, r.exitCode, r.stdout, r.stderr, null);
  } catch (err) {
    openResultPanel(name, false, null, '', '', err.message);
  }
}

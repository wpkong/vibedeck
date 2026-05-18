// DeepSeek balance monitor panel.
// Paste raw HTTP request headers → auto-parse cookie + authorization + extras → fetch balance.

import { $, api, escapeHtml } from './core.js';

// ---- Panel toggle ----

export function toggleDeepseekPanel(show) {
  const panel = $('#deepseek-panel');
  if (!panel) return;
  if (show == null) {
    panel.hidden = !panel.hidden;
  } else {
    panel.hidden = !show;
  }
  if (!panel.hidden) {
    checkStatus();
  }
}

// ---- Status check → show paste or balance ----

async function checkStatus() {
  try {
    const status = await api('/api/deepseek/status');
    if (status.hasAuth && !status.expired) {
      showBalanceSection();
      fetchBalance();
    } else {
      showPasteSection();
      if (status.hasAuth && status.expired) showError('会话已过期，请重新粘贴请求头');
    }
  } catch (e) {
    showPasteSection();
  }
}

function showPasteSection() {
  const paste = $('#deepseek-login-section');
  const balance = $('#deepseek-balance-section');
  if (paste) paste.hidden = false;
  if (balance) balance.hidden = true;
}

function showBalanceSection() {
  const paste = $('#deepseek-login-section');
  const balance = $('#deepseek-balance-section');
  if (paste) paste.hidden = true;
  if (balance) balance.hidden = false;
}

// ---- Balance fetch ----

async function fetchBalance() {
  const loading = $('#deepseek-balance-loading');
  const content = $('#deepseek-balance-content');
  const errorEl = $('#deepseek-balance-error');

  if (loading) loading.hidden = false;
  if (content) content.hidden = true;
  if (errorEl) errorEl.hidden = true;

  try {
    const data = await api('/api/deepseek/balance');
    renderBalance(data.balance);
    if (loading) loading.hidden = true;
    if (content) content.hidden = false;

    const updated = $('#deepseek-balance-updated');
    if (updated) {
      updated.textContent = `更新于 ${new Date(data.updatedAt).toLocaleTimeString('zh-CN')}`;
    }
  } catch (e) {
    if (loading) loading.hidden = true;
    if (content) content.hidden = true;
    const msg = e.message || '未知错误';
    if (msg.includes('not authenticated') || msg.includes('expired') || msg.includes('auth')) {
      showPasteSection();
      showError('认证已失效，请重新粘贴请求头');
    } else {
      showError(msg);
    }
  }
}

// ---- Balance rendering (real DeepSeek API structure) ----

function renderBalance(data) {
  const grid = $('#deepseek-balance-grid');
  if (!grid) return;

  const normalWallet = data.normal_wallets && data.normal_wallets[0];
  const bonusWallet = data.bonus_wallets && data.bonus_wallets[0];
  const normalBalance = normalWallet ? parseFloat(normalWallet.balance) : 0;
  const bonusBalance = bonusWallet ? parseFloat(bonusWallet.balance) : 0;
  const totalBalance = normalBalance + bonusBalance;

  const monthlyCost = data.monthly_costs && data.monthly_costs[0]
    ? parseFloat(data.monthly_costs[0].amount) : 0;

  const totalTokens = data.total_available_token_estimation
    ? parseInt(data.total_available_token_estimation, 10) : null;
  const monthlyTokens = data.monthly_token_usage
    ? parseInt(data.monthly_token_usage, 10) : null;

  const fmtCNY = v => `¥${v.toFixed(2)}`;
  const fmtTokens = v => {
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
    return String(v);
  };

  let html = '';

  html += `<div class="balance-item primary">
    <span class="balance-label">总余额</span>
    <span class="balance-value">${escapeHtml(fmtCNY(totalBalance))}</span>
  </div>`;

  if (normalWallet) {
    html += `<div class="balance-item">
      <span class="balance-label">充值余额 (${escapeHtml(normalWallet.currency)})</span>
      <span class="balance-value">${escapeHtml(fmtCNY(normalBalance))}</span>
    </div>`;
  }

  if (bonusWallet) {
    html += `<div class="balance-item">
      <span class="balance-label">赠送余额 (${escapeHtml(bonusWallet.currency)})</span>
      <span class="balance-value">${escapeHtml(fmtCNY(bonusBalance))}</span>
    </div>`;
  }

  html += `<div class="balance-item">
    <span class="balance-label">本月费用</span>
    <span class="balance-value">${escapeHtml(fmtCNY(monthlyCost))}</span>
  </div>`;

  if (totalTokens !== null) {
    html += `<div class="balance-item">
      <span class="balance-label">可用 Token</span>
      <span class="balance-value">${escapeHtml(fmtTokens(totalTokens))}</span>
    </div>`;
  }

  if (monthlyTokens !== null) {
    html += `<div class="balance-item">
      <span class="balance-label">本月 Token 用量</span>
      <span class="balance-value">${escapeHtml(fmtTokens(monthlyTokens))}</span>
    </div>`;
  }

  if (normalWallet && normalWallet.token_estimation) {
    html += `<div class="balance-item">
      <span class="balance-label">充值可兑换 Token</span>
      <span class="balance-value">${escapeHtml(fmtTokens(parseInt(normalWallet.token_estimation, 10)))}</span>
    </div>`;
  }

  if (bonusWallet && bonusWallet.token_estimation && parseInt(bonusWallet.token_estimation, 10) > 0) {
    html += `<div class="balance-item">
      <span class="balance-label">赠送可兑换 Token</span>
      <span class="balance-value">${escapeHtml(fmtTokens(parseInt(bonusWallet.token_estimation, 10)))}</span>
    </div>`;
  }

  if (!html) {
    html = '<div class="balance-item" style="grid-column:1/-1;"><span class="balance-label">暂无数据</span></div>';
  }

  grid.innerHTML = html;
}

function showError(msg) {
  const el = $('#deepseek-balance-error');
  if (el) {
    el.hidden = false;
    el.textContent = msg;
  }
}

function hideError() {
  const el = $('#deepseek-balance-error');
  if (el) el.hidden = true;
}

// ---- Save headers ----

async function saveHeaders() {
  const input = $('#deepseek-cookie-input');
  if (!input) return;
  const text = input.value.trim();
  if (!text) {
    showPasteSection();
    showError('请粘贴 HTTP 请求头');
    return;
  }

  try {
    await api('/api/deepseek/headers', {
      method: 'POST',
      body: { text },
    });
    showBalanceSection();
    hideError();
    fetchBalance();
  } catch (e) {
    showError(`保存失败: ${e.message}`);
  }
}

// ---- Clear auth ----

async function clearStoredAuth() {
  try {
    await api('/api/deepseek/headers', { method: 'DELETE' });
    showPasteSection();
    hideError();
    const input = $('#deepseek-cookie-input');
    if (input) input.value = '';
  } catch (e) {
    showError(`清除失败: ${e.message}`);
  }
}

// ---- Event wiring ----

$('#btn-deepseek').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleDeepseekPanel();
});

$('#btn-deepseek-close').addEventListener('click', () => {
  toggleDeepseekPanel(false);
});

$('#btn-deepseek-save-cookies').addEventListener('click', (e) => {
  e.preventDefault();
  saveHeaders();
});

$('#btn-deepseek-refresh').addEventListener('click', (e) => {
  e.preventDefault();
  fetchBalance();
});

$('#btn-deepseek-clear').addEventListener('click', (e) => {
  e.preventDefault();
  clearStoredAuth();
});

// ---- Click-outside-to-close ----

document.addEventListener('click', (e) => {
  const panel = $('#deepseek-panel');
  if (!panel || panel.hidden) return;
  if (!panel.contains(e.target) && e.target.id !== 'btn-deepseek') {
    toggleDeepseekPanel(false);
  }
});

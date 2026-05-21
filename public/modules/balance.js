// Combined API balance panel: DeepSeek (top) + Kimi (bottom).
// Each provider manages its own auth independently via the "copy header" pattern.
// Paste raw HTTP request headers → auto-parse cookie + authorization → fetch balance.

import { $, api, escapeHtml } from './core.js';

// ---- Panel toggle ----

export function toggleBalancePanel(show) {
  const panel = $('#balance-panel');
  if (!panel) return;
  if (show == null) {
    panel.hidden = !panel.hidden;
  } else {
    panel.hidden = !show;
  }
  if (!panel.hidden) {
    checkAllStatus();
  }
}

// ---- Per-provider helpers ----

const PROVIDERS = {
  deepseek: {
    prefix: 'ds',
    label: 'DeepSeek',
    apiPrefix: '/api/deepseek',
    helpUrl: 'https://platform.deepseek.com/usage',
    helpApiName: 'get_user_summary',
  },
  kimi: {
    prefix: 'kimi',
    label: 'Kimi',
    apiPrefix: '/api/kimi',
    helpUrl: 'https://www.kimi.com/code/console',
    helpApiName: 'GetUsages',
  },
};

function el(provider, suffix) {
  return $(`#${provider.prefix}-${suffix}`);
}

// ---- Status checks ----

async function checkAllStatus() {
  for (const p of Object.values(PROVIDERS)) {
    await checkProviderStatus(p);
  }
}

async function checkProviderStatus(prov) {
  try {
    const status = await api(`${prov.apiPrefix}/status`);
    updateStatusDot(prov, status.hasAuth && !status.expired);
    if (status.hasAuth && !status.expired) {
      showBalanceSection(prov);
      fetchProviderBalance(prov);
    } else {
      showPasteSection(prov);
      if (status.hasAuth && status.expired) showProviderError(prov, '会话已过期，请重新粘贴请求头');
    }
  } catch (e) {
    showPasteSection(prov);
  }
}

function updateStatusDot(prov, authed) {
  const dot = el(prov, 'status-dot');
  if (!dot) return;
  dot.classList.toggle('authed', authed);
  dot.title = authed ? '已认证' : '未认证';
}

function showPasteSection(prov) {
  const paste = el(prov, 'login-section');
  const balance = el(prov, 'balance-section');
  if (paste) paste.hidden = false;
  if (balance) balance.hidden = true;
}

function showBalanceSection(prov) {
  const paste = el(prov, 'login-section');
  const balance = el(prov, 'balance-section');
  if (paste) paste.hidden = true;
  if (balance) balance.hidden = false;
}

// ---- Balance fetch ----

async function fetchProviderBalance(prov) {
  const loading = el(prov, 'balance-loading');
  const content = el(prov, 'balance-content');
  const errorEl = el(prov, 'balance-error');

  if (loading) loading.hidden = false;
  if (content) content.hidden = true;
  if (errorEl) errorEl.hidden = true;

  try {
    const data = await api(`${prov.apiPrefix}/balance`);
    if (prov.prefix === 'ds') {
      renderDeepseekBalance(data.balance);
    } else {
      renderKimiBalance(data.balance);
    }
    if (loading) loading.hidden = true;
    if (content) content.hidden = false;

    const updated = el(prov, 'balance-updated');
    if (updated && data.updatedAt) {
      updated.textContent = `更新于 ${new Date(data.updatedAt).toLocaleTimeString('zh-CN')}`;
    }
  } catch (e) {
    if (loading) loading.hidden = true;
    if (content) content.hidden = true;
    const msg = e.message || '未知错误';
    if (msg.includes('not authenticated') || msg.includes('expired') || msg.includes('auth')) {
      showPasteSection(prov);
      showProviderError(prov, '认证已失效，请重新粘贴请求头');
    } else {
      showProviderError(prov, msg);
    }
  }
}

// ---- Balance rendering ----

function renderDeepseekBalance(data) {
  const grid = $('#ds-balance-grid');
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
      <span class="balance-label">充值余额</span>
      <span class="balance-value">${escapeHtml(fmtCNY(normalBalance))}</span>
    </div>`;
  }
  if (bonusWallet) {
    html += `<div class="balance-item">
      <span class="balance-label">赠送余额</span>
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
      <span class="balance-label">本月 Token</span>
      <span class="balance-value">${escapeHtml(fmtTokens(monthlyTokens))}</span>
    </div>`;
  }

  if (!html) {
    html = '<div class="balance-item" style="grid-column:1/-1;"><span class="balance-label">暂无数据</span></div>';
  }

  grid.innerHTML = html;
}

function renderKimiBalance(data) {
  const grid = $('#kimi-balance-grid');
  if (!grid) return;

  if (!data) {
    grid.innerHTML = '<div class="balance-item" style="grid-column:1/-1;"><span class="balance-label">暂无数据</span></div>';
    return;
  }

  const fmtNum = v => {
    if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1)}B`;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
    return String(v);
  };
  const fmtPct = pct => `${pct.toFixed(1)}%`;

  const weekly = data.weekly || {};
  const rateLimit = data.rateLimit || {};

  let html = '';

  html += `<div class="balance-item primary kimi-primary">
    <span class="balance-label">周剩余</span>
    <span class="balance-value">${escapeHtml(fmtNum(weekly.remaining || 0))}</span>
  </div>`;

  html += `<div class="balance-item">
    <span class="balance-label">周已用</span>
    <span class="balance-value">${escapeHtml(fmtNum(weekly.used || 0))}</span>
  </div>`;
  html += `<div class="balance-item">
    <span class="balance-label">周限额</span>
    <span class="balance-value">${escapeHtml(fmtNum(weekly.limit || 0))}</span>
  </div>`;

  if (rateLimit.limit > 0) {
    html += `<div class="balance-item">
      <span class="balance-label">5h 已用</span>
      <span class="balance-value">${escapeHtml(fmtNum(rateLimit.used || 0))}</span>
    </div>`;
    html += `<div class="balance-item">
      <span class="balance-label">5h 限额</span>
      <span class="balance-value">${escapeHtml(fmtNum(rateLimit.limit))}</span>
    </div>`;
    html += `<div class="balance-item">
      <span class="balance-label">5h 剩余</span>
      <span class="balance-value">${escapeHtml(fmtNum(rateLimit.remaining || 0))}</span>
    </div>`;
  }

  if (weekly.resetTime) {
    const d = new Date(weekly.resetTime);
    html += `<div class="balance-item wide">
      <span class="balance-label">周重置</span>
      <span class="balance-value" style="font-size:12px;">${escapeHtml(d.toLocaleDateString('zh-CN'))} ${escapeHtml(d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))}</span>
    </div>`;
  }
  if (rateLimit.resetTime) {
    const d = new Date(rateLimit.resetTime);
    html += `<div class="balance-item wide">
      <span class="balance-label">5h 重置</span>
      <span class="balance-value" style="font-size:12px;">${escapeHtml(d.toLocaleDateString('zh-CN'))} ${escapeHtml(d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))}</span>
    </div>`;
  }

  grid.innerHTML = html;
}

function showProviderError(prov, msg) {
  const eel = el(prov, 'balance-error');
  if (eel) {
    eel.hidden = false;
    eel.textContent = msg;
  }
}

function hideProviderError(prov) {
  const eel = el(prov, 'balance-error');
  if (eel) eel.hidden = true;
}

// ---- Save headers ----

async function saveHeaders(prov) {
  const input = el(prov, 'cookie-input');
  if (!input) return;
  const text = input.value.trim();
  if (!text) {
    showPasteSection(prov);
    showProviderError(prov, '请粘贴 HTTP 请求头');
    return;
  }

  try {
    await api(`${prov.apiPrefix}/headers`, {
      method: 'POST',
      body: { text },
    });
    showBalanceSection(prov);
    hideProviderError(prov);
    fetchProviderBalance(prov);
    updateStatusDot(prov, true);
  } catch (e) {
    showProviderError(prov, `保存失败: ${e.message}`);
  }
}

// ---- Clear auth ----

async function clearAuth(prov) {
  try {
    await api(`${prov.apiPrefix}/headers`, { method: 'DELETE' });
    showPasteSection(prov);
    hideProviderError(prov);
    updateStatusDot(prov, false);
    const input = el(prov, 'cookie-input');
    if (input) input.value = '';
  } catch (e) {
    showProviderError(prov, `清除失败: ${e.message}`);
  }
}

// ---- Event wiring ----

$('#btn-balance').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleBalancePanel();
});

$('#btn-balance-close').addEventListener('click', () => {
  toggleBalancePanel(false);
});

// Per-provider save / clear / refresh
for (const prov of Object.values(PROVIDERS)) {
  const pfx = prov.prefix;

  const saveBtn = $(`#btn-${pfx}-save`);
  if (saveBtn) {
    saveBtn.addEventListener('click', (e) => {
      e.preventDefault();
      saveHeaders(prov);
    });
  }

  const refreshBtn = $(`#btn-${pfx}-refresh`);
  if (refreshBtn) {
    refreshBtn.addEventListener('click', (e) => {
      e.preventDefault();
      fetchProviderBalance(prov);
    });
  }

  const clearBtn = $(`#btn-${pfx}-clear`);
  if (clearBtn) {
    clearBtn.addEventListener('click', (e) => {
      e.preventDefault();
      clearAuth(prov);
    });
  }
}

// ---- Click-outside-to-close ----

document.addEventListener('click', (e) => {
  const panel = $('#balance-panel');
  if (!panel || panel.hidden) return;
  if (!panel.contains(e.target) && e.target.id !== 'btn-balance') {
    toggleBalancePanel(false);
  }
});

// Lightweight i18n for VibeDeck. No build step — plain JS dictionary lookup.
// Usage:
//   import { t, setLanguage, applyI18n } from './i18n.js';
//   t('settings') // => "设置" or "Settings"
//
// HTML elements that need translation should carry:
//   data-i18n="key"                — translates textContent
//   data-i18n="key" data-i18n-attr="placeholder" — translates the given attribute
//
// Call applyI18n() after DOM is ready and again whenever language changes.

const STORAGE_KEY = 'vibedeck:language';

const dict = {
  'zh-CN': {
    // Settings panel
    settings: '设置',
    color: '色彩',
    theme: '主题',
    pageTitle: '页面标题',
    defaultExpandThinking: '默认展开思考',
    systemFontSize: '系统字体大小',
    chatFontSize: '聊天字体大小',
    codeFontSize: '代码字体大小',
    envPresets: '环境变量预设',
    managePresets: '管理预设…',
    language: '语言',
    auto: '自动',
    light: '浅色',
    dark: '深色',
    followSystem: '跟随系统',
    controlledByTheme: '（由主题控制）',

    // Top bar / nav
    projectOperations: '项目操作',
    sidebar: '侧栏',
    functions: '功能',
    apiBalance: 'API 余额',

    // Tabs
    chat: '对话',
    code: '代码',
    terminal: '终端',
    files: '文件',

    // Session list
    conversations: '对话',
    newChat: '+ 新对话',
    loadMore: '加载更多…',
    selectAIProvider: '选择 AI 提供商',
    selectEnvPreset: '选择环境变量预设',
    permissionMode: '权限模式',

    // Chat actions
    send: '发送',
    reconnect: '重连',
    abort: '停止',
    more: '更多',

    // Code empty state
    noFileSelected: '未选择文件',
    clickFileTreeToView: '点击左侧文件树或 Git 变更查看代码',

    // Side panels
    changes: '变更',
    recentCommits: '最近提交',
    refresh: '刷新',

    // Pinned context
    latestMessage: '最新消息',
    clickToScroll: '点击滚动到该消息',

    // Queue
    waitingSend: '等待发送',
    expandCollapse: '展开/折叠',

    // Tab context menu
    rename: '重命名',
    copyTaskId: '复制 task id',

    // Dialogs
    addProject: '添加项目',
    editProject: '编辑项目',
    deleteProject: '删除项目',
    localPath: '本地路径',
    nameOptional: '名称（可选）',
    name: '名称',
    cancel: '取消',
    add: '添加',
    save: '保存',
    delete: '删除',
    confirmDeleteProjectMsg: '确定删除该项目吗？',
    envVarPresets: '环境变量预设',
    addPreset: '+ 添加预设',
    close: '关闭',
    editPreset: '编辑预设',
    parseFill: '解析填充',
    addVariable: '+ 添加变量',

    // Panels
    plansPreview: '计划预览',
    todos: 'TODO',
    logs: '日志',
    injectEnvVars: '注入环境变量',
    backToList: '返回列表',

    // Balance
    unauthenticated: '未认证',
    loading: '加载中...',
    availableTokens: '可用 Token',
    monthlyTokens: '本月 Token',
    clearAuth: '清除认证',
    saveAndGetBalance: '保存并获取余额',
    functionExecution: '功能执行',

    // Misc
    dragToResize: '拖动调整宽度',
    noProjectsYet: '请添加一个本地项目以开始',
    diffCached: '切换暂存区/工作区 diff',
    preview: '预览',
    source: '源码',
    fileOutsideProject: '该文件不在当前项目目录内，无法打开',
    noDiff: '没有 diff',
    loading: '加载中…',
    openFailed: '打开失败',
    binaryFile: '二进制文件',
    binaryFileHidden: '二进制文件不显示内容',
    staged: '暂存区',
    working: '工作区',
    switchToWorking: '切换到工作区 diff',
    switchToStaged: '切换到暂存区 diff',

    // Relative time
    justNow: '刚刚',
    minutesAgo: '分钟前',
    hoursAgo: '小时前',
    daysAgo: '天前',

    // Git status labels
    gitModified: '修改',
    gitAdded: '新增',
    gitDeleted: '删除',
    gitRenamed: '重命名',
    gitUntracked: '未跟踪',
  },
  en: {
    // Settings panel
    settings: 'Settings',
    color: 'Color',
    theme: 'Theme',
    pageTitle: 'Page title',
    defaultExpandThinking: 'Expand thinking by default',
    systemFontSize: 'System font size',
    chatFontSize: 'Chat font size',
    codeFontSize: 'Code font size',
    envPresets: 'Env presets',
    managePresets: 'Manage presets…',
    language: 'Language',
    auto: 'Auto',
    light: 'Light',
    dark: 'Dark',
    followSystem: 'Follow system',
    controlledByTheme: '(controlled by theme)',

    // Top bar / nav
    projectOperations: 'Project operations',
    sidebar: 'Sidebar',
    functions: 'Functions',
    apiBalance: 'API Balance',

    // Tabs
    chat: 'Chat',
    code: 'Code',
    terminal: 'Terminal',
    files: 'Files',

    // Session list
    conversations: 'Conversations',
    newChat: '+ New chat',
    loadMore: 'Load more…',
    selectAIProvider: 'Select AI provider',
    selectEnvPreset: 'Select env preset',
    permissionMode: 'Permission mode',

    // Chat actions
    send: 'Send',
    reconnect: 'Reconnect',
    abort: 'Stop',
    more: 'More',

    // Code empty state
    noFileSelected: 'No file selected',
    clickFileTreeToView: 'Click a file in the tree or a Git change to view code',

    // Side panels
    changes: 'Changes',
    recentCommits: 'Recent commits',
    refresh: 'Refresh',

    // Pinned context
    latestMessage: '📌 Latest message',
    clickToScroll: 'Click to scroll to this message',

    // Queue
    waitingSend: 'Waiting',
    expandCollapse: 'Expand / Collapse',

    // Tab context menu
    rename: 'Rename',
    copyTaskId: 'Copy task id',

    // Dialogs
    addProject: '＋ Add project',
    editProject: '✏️ Edit project',
    deleteProject: '🗑️ Delete project',
    localPath: 'Local path',
    nameOptional: 'Name (optional)',
    name: 'Name',
    cancel: 'Cancel',
    add: 'Add',
    save: 'Save',
    delete: 'Delete',
    confirmDeleteProjectMsg: 'Are you sure you want to delete this project?',
    envVarPresets: 'Environment presets',
    addPreset: '+ Add preset',
    close: 'Close',
    editPreset: 'Edit preset',
    parseFill: 'Parse & fill',
    addVariable: '+ Add variable',

    // Panels
    plansPreview: '📋 Plans preview',
    todos: 'TODO',
    logs: '📄 Logs',
    injectEnvVars: '🌐 Inject env vars',
    backToList: 'Back to list',

    // Balance
    unauthenticated: 'Unauthenticated',
    loading: 'Loading...',
    availableTokens: 'Available tokens',
    monthlyTokens: 'Monthly tokens',
    clearAuth: 'Clear auth',
    saveAndGetBalance: 'Save & fetch balance',
    functionExecution: 'Function execution',

    // Misc
    dragToResize: 'Drag to resize',
    noProjectsYet: 'Add a local project to get started',
    diffCached: 'Toggle staged / working diff',
    preview: 'Preview',
    source: 'Source',
    fileOutsideProject: 'This file is outside the current project directory',
    noDiff: 'no diff',
    loading: 'Loading...',
    openFailed: 'Open failed',
    binaryFile: 'Binary file',
    binaryFileHidden: 'Binary file content hidden',
    staged: 'Staged',
    working: 'Working',
    switchToWorking: 'Switch to working diff',
    switchToStaged: 'Switch to staged diff',

    // Relative time
    justNow: 'just now',
    minutesAgo: 'min ago',
    hoursAgo: 'hours ago',
    daysAgo: 'days ago',

    // Git status labels
    gitModified: 'modified',
    gitAdded: 'added',
    gitDeleted: 'deleted',
    gitRenamed: 'renamed',
    gitUntracked: 'untracked',
  },
};

let currentLang = 'zh-CN';
const listeners = new Set();

function detectLanguage() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'zh-CN' || saved === 'en') return saved;
  } catch {}
  // Default to browser language
  const nav = (navigator.language || navigator.userLanguage || 'zh-CN').toLowerCase();
  if (nav.startsWith('en')) return 'en';
  return 'zh-CN';
}

export function getLanguage() {
  return currentLang;
}

export function t(key, fallback) {
  const val = dict[currentLang]?.[key];
  if (val !== undefined) return val;
  if (fallback !== undefined) return fallback;
  // Fallback to zh-CN dictionary, then key itself
  return dict['zh-CN']?.[key] ?? key;
}

export function setLanguage(lang) {
  if (!dict[lang]) return;
  if (lang === currentLang) return;
  currentLang = lang;
  try { localStorage.setItem(STORAGE_KEY, lang); } catch {}
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  applyI18n();
  for (const fn of listeners) {
    try { fn(lang); } catch {}
  }
}

export function onLanguageChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Scan the document for [data-i18n] elements and update their text/attributes.
 * Call this once after DOM is ready and again after language changes.
 */
export function applyI18n(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const key = el.dataset.i18n;
    const translated = t(key);
    const attrs = [];
    if (el.dataset.i18nAttr) attrs.push(el.dataset.i18nAttr);
    if (el.dataset.i18nAttr2) attrs.push(el.dataset.i18nAttr2);
    if (attrs.length) {
      for (const a of attrs) el.setAttribute(a, translated);
    } else {
      // For elements that also have child elements (like buttons with icons),
      // be careful not to wipe them. If the element has no element children,
      // replace textContent directly. Otherwise only replace the first text node.
      if (el.children.length === 0) {
        el.textContent = translated;
      } else {
        // Replace the first text node only, keep child elements
        const textNode = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
        if (textNode) {
          textNode.textContent = translated;
        } else {
          el.insertBefore(document.createTextNode(translated), el.firstChild);
        }
      }
    }
  }

  // Update lang attribute on html
  document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
}

export function initI18n() {
  currentLang = detectLanguage();
  document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
  // Expose t() globally so core.js (which cannot import i18n eagerly) can use it.
  if (typeof window !== 'undefined') {
    window.__vibedeck_i18n_t = t;
  }
  // applyI18n is called by app.js after DOM is ready
}

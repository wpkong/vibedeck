import {
  api, state, $, $$, escapeHtml, formatBytes, extOf,
  toRelativePath, getCurrentProjectPath, isInsideCurrentProject, isAbsolutePath, displayPath,
} from './core.js';
import { setActive } from './ui.js';
import { t } from './i18n.js';
import { persistFileState } from './persistence.js';
import { renderMarkdown } from './markdown.js';
import { openPlan, togglePlansPanel } from './plans.js';

// ----------------- file tree -----------------
export async function loadTree(rel) {
  if (!state.current) return;
  try {
    const r = await api(`/api/projects/${state.current}/files/tree?path=${encodeURIComponent(rel || '')}`);
    if (!rel) {
      $('#tree-path').textContent = state.projects.find((p) => p.id === state.current)?.name || '/';
      $('#tree-list').innerHTML = '';
      renderTreeNode($('#tree-list'), '', r.entries);
    }
    return r.entries;
  } catch (e) { console.error(e); }
}

export function renderTreeNode(parent, parentRel, entries) {
  parent.dataset.rel = parentRel;
  for (const e of entries) {
    const li = document.createElement('li');
    const gitCls = gitStatusClass(e.path, e.type);
    const ignoredCls = e.ignored ? ' git-ignored' : '';
    li.className = `tree-item ${e.type === 'dir' ? 'dir' : 'file'}${gitCls ? ' ' + gitCls : ''}${ignoredCls}`;
    li.dataset.path = e.path;
    li.dataset.type = e.type;
    li.innerHTML = `
      <span class="icon"></span>
      <span class="name"></span>
      ${e.size != null ? `<span class="size">${formatBytes(e.size)}</span>` : ''}
    `;
    li.querySelector('.name').textContent = e.name;
    li.addEventListener('click', (ev) => { ev.stopPropagation(); onTreeItemClick(li, e); });
    parent.appendChild(li);
    if (e.type === 'dir') {
      const sub = document.createElement('ul');
      sub.style.display = 'none';
      sub.dataset.rel = e.path;
      parent.appendChild(sub);
    }
  }
}

export async function onTreeItemClick(li, entry) {
  if (entry.type === 'dir') {
    const sub = li.nextElementSibling;
    // Defensive: if DOM got out of sync, bail out rather than mutating the wrong node.
    if (!sub || sub.tagName !== 'UL' || sub.dataset.rel !== entry.path) {
      console.warn('Tree DOM mismatch for', entry.path, li, sub);
      return;
    }
    if (li.classList.contains('open')) {
      li.classList.remove('open');
      sub.style.display = 'none';
    } else {
      li.classList.add('open');
      sub.style.display = '';
      if (!sub.dataset.loaded) {
        try {
          const r = await api(`/api/projects/${state.current}/files/tree?path=${encodeURIComponent(entry.path)}`);
          renderTreeNode(sub, entry.path, r.entries);
          sub.dataset.loaded = '1';
        } catch (e) { console.error(e); }
      }
    }
  } else {
    $$('.tree-item.selected').forEach((x) => x.classList.remove('selected'));
    li.classList.add('selected');
    await openFile(entry.path);
    if (!isPlanFile(entry.path)) setActive('code');
  }
}

$('#btn-tree-refresh').addEventListener('click', () => loadTree(''));

// Create a new tree-item DOM node (and optional subdir <ul>).
export function createTreeItemNode(e) {
  const li = document.createElement('li');
  const gitCls = gitStatusClass(e.path, e.type);
  const ignoredCls = e.ignored ? ' git-ignored' : '';
  li.className = `tree-item ${e.type === 'dir' ? 'dir' : 'file'}${gitCls ? ' ' + gitCls : ''}${ignoredCls}`;
  li.dataset.path = e.path;
  li.dataset.type = e.type;
  li.innerHTML = `
    <span class="icon"></span>
    <span class="name"></span>
    ${e.size != null ? `<span class="size">${formatBytes(e.size)}</span>` : ''}
  `;
  li.querySelector('.name').textContent = e.name;
  li.addEventListener('click', (ev) => { ev.stopPropagation(); onTreeItemClick(li, e); });
  let sub = null;
  if (e.type === 'dir') {
    sub = document.createElement('ul');
    sub.style.display = 'none';
    sub.dataset.rel = e.path;
  }
  return { li, sub };
}

// Update an existing tree-item in place (class, name, size) without rebuilding.
export function updateTreeItem(li, e) {
  if (li.dataset.type !== e.type) {
    const parent = li.parentNode;
    const newItem = createTreeItemNode(e);
    // Must read oldSub BEFORE replaceChild, because li leaves the DOM afterwards.
    const oldSub = li.nextElementSibling?.tagName === 'UL' ? li.nextElementSibling : null;
    parent.replaceChild(newItem.li, li);
    if (newItem.sub) {
      if (oldSub) {
        parent.replaceChild(newItem.sub, oldSub);
      } else {
        parent.insertBefore(newItem.sub, newItem.li.nextElementSibling);
      }
    } else if (oldSub) {
      oldSub.remove();
    }
    return;
  }
  const gitCls = gitStatusClass(e.path, e.type);
  const ignoredCls = e.ignored ? ' git-ignored' : '';
  // Preserve the 'open' state class; only refresh structural + git classes.
  const hadOpen = li.classList.contains('open');
  li.className = `tree-item ${e.type === 'dir' ? 'dir' : 'file'}${gitCls ? ' ' + gitCls : ''}${ignoredCls}`;
  if (hadOpen) li.classList.add('open');
  const nameEl = li.querySelector('.name');
  if (nameEl) nameEl.textContent = e.name;
  const sizeEl = li.querySelector('.size');
  if (e.size != null) {
    const sizeText = formatBytes(e.size);
    if (sizeEl) { sizeEl.textContent = sizeText; }
    else {
      const span = document.createElement('span');
      span.className = 'size';
      span.textContent = sizeText;
      li.appendChild(span);
    }
  } else if (sizeEl) {
    sizeEl.remove();
  }
}

// Sync container children with new entries: update in place, insert new, remove stale.
export function syncTreeNodes(container, entries) {
  // Build a map of ULs by their dataset.rel so we can match them to li items
  // by path rather than by fragile nextElementSibling adjacency.
  const ulByRel = new Map();
  for (const child of Array.from(container.children)) {
    if (child.tagName === 'UL' && child.dataset.rel) {
      ulByRel.set(child.dataset.rel, child);
    }
  }
  const existingMap = new Map();
  for (const child of Array.from(container.children)) {
    if (child.classList.contains('tree-item')) {
      const sub = child.dataset.type === 'dir'
        ? (ulByRel.get(child.dataset.path) || null)
        : null;
      existingMap.set(child.dataset.path, { li: child, sub });
    }
  }
  const seen = new Set();
  let lastItem = null;
  for (const e of entries) {
    seen.add(e.path);
    const old = existingMap.get(e.path);
    if (old) {
      updateTreeItem(old.li, e);
      if (lastItem) {
        const ref = lastItem.sub || lastItem.li;
        const expectedNext = ref.nextElementSibling;
        if (expectedNext !== old.li) {
          container.insertBefore(old.li, expectedNext);
          if (old.sub) container.insertBefore(old.sub, old.li.nextElementSibling);
        }
      } else if (container.firstChild !== old.li) {
        container.insertBefore(old.li, container.firstChild);
        if (old.sub) container.insertBefore(old.sub, old.li.nextElementSibling);
      }
      // Defensive: if the UL somehow got detached from its li (e.g. prior bug),
      // re-attach it immediately after the li so nextElementSibling stays correct.
      if (old.sub && old.sub !== old.li.nextElementSibling) {
        container.insertBefore(old.sub, old.li.nextElementSibling);
      }
      lastItem = old;
    } else {
      const newItem = createTreeItemNode(e);
      if (lastItem) {
        const ref = lastItem.sub || lastItem.li;
        container.insertBefore(newItem.li, ref.nextElementSibling);
        if (newItem.sub) container.insertBefore(newItem.sub, newItem.li.nextElementSibling);
      } else {
        container.insertBefore(newItem.li, container.firstChild);
        if (newItem.sub) container.insertBefore(newItem.sub, newItem.li.nextElementSibling);
      }
      lastItem = newItem;
    }
  }
  for (const [path, item] of existingMap) {
    if (!seen.has(path)) {
      item.li.remove();
      if (item.sub) item.sub.remove();
    }
  }
}

// Incrementally refresh the file tree without full rebuild.
export async function refreshTree() {
  if (!state.current) return;
  const selectedPath = $('.tree-item.selected')?.dataset.path || null;
  try {
    const r = await api(`/api/projects/${state.current}/files/tree?path=`);
    $('#tree-path').textContent = state.projects.find((p) => p.id === state.current)?.name || '/';
    syncTreeNodes($('#tree-list'), r.entries);
  } catch (e) { console.error(e); return; }
  const openDirs = Array.from($$('.tree-item.open'))
    .sort((a, b) => a.dataset.path.split('/').length - b.dataset.path.split('/').length);
  for (const li of openDirs) {
    const sub = li.nextElementSibling;
    if (!sub || sub.tagName !== 'UL' || sub.dataset.rel !== li.dataset.path || !sub.dataset.loaded) continue;
    try {
      const r = await api(`/api/projects/${state.current}/files/tree?path=${encodeURIComponent(li.dataset.path)}`);
      syncTreeNodes(sub, r.entries);
    } catch (e) { console.error(e); }
  }
  if (selectedPath) {
    const li = findTreeItem(selectedPath);
    if (li) li.classList.add('selected');
  }
}

export function findTreeItem(path) {
  for (const li of $$('.tree-item')) {
    if (li.dataset.path === path) return li;
  }
  return null;
}

// Lightweight pass: update only git-status CSS classes without rebuilding nodes.
export function updateTreeGitStatus() {
  for (const li of $$('.tree-item')) {
    const cls = gitStatusClass(li.dataset.path, li.dataset.type);
    li.classList.remove('git-modified', 'git-added', 'git-deleted', 'git-untracked', 'git-renamed');
    if (cls) li.classList.add(cls);
  }
}

// Map git status code to CSS class for file tree coloring
export function gitStatusClass(filePath, type) {
  const status = state.gitFileStatus || {};
  if (type === 'file') {
    const st = status[filePath];
    if (st === 'M' || st === 'M ' || st === ' M') return 'git-modified';
    if (st === 'A') return 'git-added';
    if (st === 'D') return 'git-deleted';
    if (st === '?') return 'git-untracked';
    if (st === 'R') return 'git-renamed';
    if (st === 'U') return 'git-deleted';
    return '';
  }
  // Directory: check if any child has git changes
  const prefix = filePath + '/';
  for (const [p, st] of Object.entries(status)) {
    if (p.startsWith(prefix)) {
      if (st === 'M' || st === 'M ' || st === ' M') return 'git-modified';
      if (st === 'A') return 'git-added';
      if (st === 'D') return 'git-deleted';
      if (st === '?') return 'git-untracked';
      if (st === 'R') return 'git-renamed';
    }
  }
  return '';
}

// ----------------- code + diff tabs -----------------
const MAX_OPEN_FILES = 16;

export function fileKey(path) { return `file:${path}`; }
export function diffKey(path) { return `diff:${path}`; }

function placePreviewEntry(entry) {
  if (state.restoring) {
    state.openFiles.push({ ...entry, preview: false });
    state.activeKey = entry.key;
    return;
  }
  if (state.previewKey) {
    const idx = state.openFiles.findIndex((f) => f.key === state.previewKey);
    if (idx !== -1) {
      state.openFiles[idx] = entry;
      state.activeKey = entry.key;
      state.previewKey = entry.key;
      return;
    }
  }
  if (state.openFiles.length >= MAX_OPEN_FILES) {
    const previewIdx = state.openFiles.findIndex((f) => f.preview);
    if (previewIdx !== -1) {
      state.openFiles.splice(previewIdx, 1);
    } else {
      state.openFiles.shift();
    }
    if (state.activeKey && !state.openFiles.find((f) => f.key === state.activeKey)) {
      state.activeKey = state.openFiles[state.openFiles.length - 1]?.key || null;
    }
  }
  state.openFiles.push(entry);
  state.activeKey = entry.key;
  state.previewKey = entry.key;
}

export function isPlanFile(rel) {
  if (typeof rel !== 'string' || !rel.trim()) return false;
  return /(?:^|\/)\.claude\/plans\/([^/]+\.md)$/.test(rel);
}

export function pinTab(key) {
  const f = state.openFiles.find((f) => f.key === key);
  if (!f || !f.preview) return;
  f.preview = false;
  state.previewKey = null;
  renderTabs();
}

export async function openFile(rel) {
  if (typeof rel !== 'string' || !rel.trim()) return;
  const original = rel;
  // The chat surface forwards paths from `Read`/`Write`/`Edit` tool inputs,
  // which Claude almost always emits as absolute. Normalize to project-relative
  // before hitting the REST API; bail out for paths outside the project so the
  // user sees a clear error tab instead of a confusing 404.
  if (isAbsolutePath(rel) && !isInsideCurrentProject(rel)) {
    // Detect plan files (~/.claude/plans/*.md) and open them via the plans panel
    const planMatch = rel.match(/(?:^|\/)\.claude\/plans\/([^/]+\.md)$/);
    if (planMatch) {
      togglePlansPanel(true);
      openPlan(planMatch[1]);
      return;
    }
    const key = fileKey(original);
    const entry = {
      key,
      kind: 'file',
      path: original,
      preview: true,
      error: t('fileOutsideProject'),
    };
    const existing = state.openFiles.find((f) => f.key === key);
    if (existing) { state.activeKey = key; renderTabs(); renderActiveFile(); return; }
    placePreviewEntry(entry);
    renderTabs(); renderActiveFile();
    return;
  }
  rel = toRelativePath(rel);
  const key = fileKey(rel);
  const existing = state.openFiles.find((f) => f.key === key);
  if (existing) {
    state.activeKey = key;
    renderTabs(); renderActiveFile();
    return;
  }
  const entry = { key, kind: 'file', path: rel, loading: true, preview: true };
  placePreviewEntry(entry);
  renderTabs(); renderActiveFile();
  try {
    const r = await api(`/api/projects/${state.current}/files/file?path=${encodeURIComponent(rel)}`);
    const idx = state.openFiles.findIndex((f) => f.key === key);
    if (idx === -1) return;
    state.openFiles[idx] = {
      key, kind: 'file', path: rel, preview: true,
      size: r.size, mime: r.mime, ext: r.ext,
      content: r.content, binary: !!r.binary,
    };
    if (state.activeKey === key) renderActiveFile();
  } catch (e) {
    const idx = state.openFiles.findIndex((f) => f.key === key);
    if (idx !== -1) state.openFiles[idx] = { key, kind: 'file', path: rel, preview: true, error: e.message };
    if (state.activeKey === key) renderActiveFile();
  }
}

export async function openDiff(rel, { cached = false, repo = '' } = {}) {
  const repoTag = repo ? `${repo}:` : '';
  const key = `diff:${repoTag}${rel}${cached ? ':cached' : ''}`;
  const existing = state.openFiles.find((f) => f.key === key);
  if (existing) {
    state.activeKey = key;
    renderTabs(); renderActiveFile();
    return;
  }
  const entry = { key, kind: 'diff', path: rel, repo, cached, loading: true, preview: true };
  placePreviewEntry(entry);
  renderTabs(); renderActiveFile();
  try {
    const params = new URLSearchParams();
    params.set('path', rel);
    if (cached) params.set('cached', '1');
    if (repo) params.set('repo', repo);
    const url = `/api/projects/${state.current}/git/diff?${params.toString()}`;
    const r = await api(url);
    const idx = state.openFiles.findIndex((f) => f.key === key);
    if (idx === -1) return;
    state.openFiles[idx] = { key, kind: 'diff', path: rel, repo, cached, content: r.diff || `— ${t('noDiff')} —`, preview: true };
    if (state.activeKey === key) renderActiveFile();
  } catch (e) {
    const idx = state.openFiles.findIndex((f) => f.key === key);
    if (idx !== -1) state.openFiles[idx] = { key, kind: 'diff', path: rel, repo, cached, error: e.message, preview: true };
    if (state.activeKey === key) renderActiveFile();
  }
}

export function closeOpen(key) {
  const idx = state.openFiles.findIndex((f) => f.key === key);
  if (idx === -1) return;
  state.openFiles.splice(idx, 1);
  if (state.previewKey === key) state.previewKey = null;
  if (state.activeKey === key) {
    const next = state.openFiles[idx] || state.openFiles[idx - 1] || null;
    state.activeKey = next ? next.key : null;
  }
  renderTabs(); renderActiveFile();
}

export function renderTabs() {
  const tabs = $('#code-tabs');
  // Build desired state.
  const desired = state.openFiles.map((f) => ({
    key: f.key,
    kind: f.kind,
    path: f.path,
    repo: f.repo || '',
    active: f.key === state.activeKey,
    preview: !!f.preview,
    loading: !!f.loading,
  }));

  // Collect existing buttons in order.
  const existing = Array.from(tabs.querySelectorAll('.code-tab'));
  const existingMap = new Map();
  for (const btn of existing) {
    const key = btn.dataset.key;
    if (key) existingMap.set(key, btn);
  }

  // Remove tabs that are no longer open.
  for (const btn of existing) {
    const key = btn.dataset.key;
    if (!desired.find((d) => d.key === key)) {
      btn.remove();
    }
  }

  // Re-order / update / insert in desired order.
  let lastEl = null;
  for (const d of desired) {
    let btn = existingMap.get(d.key);
    const baseName = (d.path || '').split('/').pop() || d.path;
    const needsCreate = !btn;
    if (needsCreate) {
      btn = document.createElement('button');
      btn.dataset.key = d.key;
      const tag = d.kind === 'diff' ? `<span class="kind">diff</span>` : '';
      btn.innerHTML = `${tag}<span class="name"></span><span class="close" aria-label="关闭" title="关闭">×</span>`;
      btn.addEventListener('click', (e) => {
        if (e.target.closest('.close')) {
          e.stopPropagation();
          closeOpen(d.key);
          return;
        }
        state.activeKey = d.key;
        renderTabs(); renderActiveFile();
        if (d.kind === 'file') {
          highlightInTree(d.path);
        } else if (d.kind === 'diff') {
          highlightInGitStatus(d.path, d.repo);
        }
      });
      btn.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        pinTab(d.key);
      });
    }
    // Update mutable properties.
    const targetCls = 'code-tab'
      + (d.kind === 'diff' ? ' diff' : '')
      + (d.active ? ' active' : '')
      + (d.preview ? ' preview' : '');
    if (btn.className !== targetCls) btn.className = targetCls;
    btn.title = d.path + (d.kind === 'diff' ? ' (diff)' : '');
    const nameEl = btn.querySelector('.name');
    const nameText = baseName + (d.loading ? ' …' : '');
    if (nameEl && nameEl.textContent !== nameText) nameEl.textContent = nameText;

    // Ensure correct DOM order.
    if (lastEl && lastEl.nextElementSibling !== btn) {
      tabs.insertBefore(btn, lastEl.nextElementSibling);
    } else if (!lastEl && tabs.firstChild !== btn) {
      tabs.insertBefore(btn, tabs.firstChild);
    }
    lastEl = btn;
  }
  persistFileState();
}

export function highlightInTree(path) {
  $$('.tree-item.selected').forEach((x) => x.classList.remove('selected'));
  if (!path) return;
  const parts = path.split('/');
  let currentPath = '';

  async function expandAndHighlight() {
    for (let i = 0; i < parts.length - 1; i++) {
      currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
      const dirLi = Array.from($$('.tree-item.dir')).find((el) => el.dataset.path === currentPath);
      if (!dirLi) continue;
      const sub = dirLi.nextElementSibling;
      if (!sub || sub.tagName !== 'UL' || sub.dataset.rel !== currentPath) continue;
      if (!dirLi.classList.contains('open')) {
        dirLi.classList.add('open');
        sub.style.display = '';
        if (!sub.dataset.loaded) {
          try {
            const r = await api(`/api/projects/${state.current}/files/tree?path=${encodeURIComponent(currentPath)}`);
            renderTreeNode(sub, currentPath, r.entries);
            sub.dataset.loaded = '1';
          } catch (e) { console.error(e); }
        }
      }
    }
    const fileLi = Array.from($$('.tree-item.file')).find((el) => el.dataset.path === path);
    if (fileLi) {
      fileLi.classList.add('selected');
      fileLi.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
  expandAndHighlight();
}

export function highlightInGitStatus(path, repo) {
  $$('#git-status-list li.selected').forEach((x) => x.classList.remove('selected'));
  if (!path) return;
  const items = Array.from($$('#git-status-list li'));
  const target = items.find((li) => li.dataset.path === path && li.dataset.repo === (repo || ''));
  if (target) {
    target.classList.add('selected');
    target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

export async function refreshActiveFile() {
  const key = state.activeKey;
  if (!key) return;
  const entry = state.openFiles.find((f) => f.key === key);
  if (!entry) return;
  if (entry.kind === 'file') {
    try {
      const r = await api(`/api/projects/${state.current}/files/file?path=${encodeURIComponent(entry.path)}`);
      const idx = state.openFiles.findIndex((f) => f.key === key);
      if (idx === -1) return;
      state.openFiles[idx] = {
        key, kind: 'file', path: entry.path, preview: entry.preview,
        size: r.size, mime: r.mime, ext: r.ext,
        content: r.content, binary: !!r.binary,
      };
      if (state.activeKey === key) renderActiveFile();
    } catch {}
  } else if (entry.kind === 'diff') {
    // Silent refresh: keep showing the existing diff while we re-fetch in the
    // background. Flipping `entry.loading = true` here would clear the block
    // before the fetch completes, and watchers fire often enough that even
    // unchanged files would flash on every save.
    try {
      const params = new URLSearchParams();
      params.set('path', entry.path);
      if (entry.cached) params.set('cached', '1');
      if (entry.repo) params.set('repo', entry.repo);
      const url = `/api/projects/${state.current}/git/diff?${params.toString()}`;
      const r = await api(url);
      const idx = state.openFiles.findIndex((f) => f.key === key);
      if (idx === -1) return;
      state.openFiles[idx] = {
        key, kind: 'diff', path: entry.path, repo: entry.repo, cached: entry.cached,
        content: r.diff || `— ${t('noDiff')} —`, preview: entry.preview,
      };
      if (state.activeKey === key) renderActiveFile();
    } catch (e) {
      const idx = state.openFiles.findIndex((f) => f.key === key);
      if (idx !== -1) state.openFiles[idx] = { key, kind: 'diff', path: entry.path, repo: entry.repo, cached: entry.cached, error: e.message, preview: entry.preview };
      if (state.activeKey === key) renderActiveFile();
    }
  }
}

// Replace the code block with plain text and invalidate per-renderer caches.
// renderDiffInto / applyHighlight short-circuit when the new payload matches
// their `_last*` cache; that's only safe while the block's innerHTML still
// holds the previously rendered output. As soon as we clear it, those caches
// must be reset or the next render with identical content will be skipped
// and leave the block blank.
export function setBlockPlain(block, text, className = 'hljs') {
  block.textContent = text;
  block.className = className;
  block.removeAttribute('data-highlighted');
  block._lastDiff = null;
  block._lastDiffExt = null;
  block._lastDiffMode = null;
  block._lastCode = null;
  block._lastLang = null;
}

export function renderActiveFile() {
  const key = state.activeKey;
  const block = $('#code-block');
  const emptyEl = $('#code-empty');
  const viewEl = $('#code-view');
  if (!key) {
    $('#code-path').textContent = t('noFileSelected');
    $('#code-meta').textContent = '';
    setBlockPlain(block, '');
    block._renderCache = null;
    viewEl.style.display = 'none';
    emptyEl.style.display = 'flex';
    const mdView = $('#md-view');
    const toggleBtn = $('#md-toggle-btn');
    const diffCachedBtn = $('#btn-diff-cached');
    if (mdView) mdView.style.display = 'none';
    if (toggleBtn) toggleBtn.style.display = 'none';
    if (diffCachedBtn) diffCachedBtn.style.display = 'none';
    return;
  }
  emptyEl.style.display = 'none';
  const f = state.openFiles.find((x) => x.key === key);
  if (!f) return;

  // Determine code-view / md-view visibility early so that markdown preview
  // never leaves an empty #code-view <pre> taking up layout space — even
  // during loading or other early-return paths.
  const mdView = $('#md-view');
  const toggleBtn = $('#md-toggle-btn');
  const isMd = isMarkdownFile(f.path);
  const showSource = isMd && f.sourceView === true;

  // Markdown preview applies only to regular file views, not diffs or binary.
  const useMdPreview = isMd && !showSource && f.kind !== 'diff' && !f.binary;

  if (useMdPreview) {
    // Markdown preview: hide the code <pre>, show the rendered-md container.
    viewEl.style.display = 'none';
    if (mdView) mdView.style.display = '';
  } else {
    // Source-code view (including non-markdown files, md source mode, diffs, binary).
    viewEl.style.display = '';
    if (mdView) mdView.style.display = 'none';
  }

  // Cache to skip re-rendering identical content.
  const cache = block._renderCache;
  const cacheKey = { key: f.key, kind: f.kind, loading: !!f.loading, error: f.error || null, cached: !!f.cached, binary: !!f.binary, ext: f.ext || null, content: f.content || null, size: f.size || null, mime: f.mime || null, sourceView: !!f.sourceView };
  if (cache && cache.key === cacheKey.key && cache.kind === cacheKey.kind && cache.loading === cacheKey.loading && cache.error === cacheKey.error && cache.cached === cacheKey.cached && cache.binary === cacheKey.binary && cache.ext === cacheKey.ext && cache.content === cacheKey.content && cache.size === cacheKey.size && cache.mime === cacheKey.mime && cache.sourceView === cacheKey.sourceView) {
    return; // identical — skip
  }
  block._renderCache = cacheKey;

  $('#code-path').textContent = f.path + (f.kind === 'diff' ? '  (diff)' : '');
  if (f.loading) {
    $('#code-meta').textContent = t('loading');
    setBlockPlain(block, '');
    if (toggleBtn) toggleBtn.style.display = 'none';
    const diffCachedBtn = $('#btn-diff-cached');
    if (diffCachedBtn) diffCachedBtn.style.display = 'none';
    // For markdown preview, keep mdView visible (shows previous content
    // rather than a jarring blank area).  The header "加载中…" is enough feedback.
    return;
  }
  if (f.error) {
    $('#code-meta').textContent = '';
    // Ensure error text is visible even when md-preview had hidden code-view.
    viewEl.style.display = '';
    if (mdView) mdView.style.display = 'none';
    setBlockPlain(block, `${t('openFailed')}: ${f.error}`);
    if (toggleBtn) toggleBtn.style.display = 'none';
    const diffCachedBtn = $('#btn-diff-cached');
    if (diffCachedBtn) diffCachedBtn.style.display = 'none';
    return;
  }
  if (f.kind === 'diff') {
    $('#code-meta').textContent = f.cached ? 'staged diff' : 'working tree diff';
    if (toggleBtn) toggleBtn.style.display = 'none';
    updateDiffCachedToggle(f);
    renderDiffInto(block, f.content || '— 没有 diff —', extOf(f.path));
    return;
  }
  if (f.binary) {
    $('#code-meta').textContent = `${t('binaryFile')} (${formatBytes(f.size)})`;
    if (toggleBtn) toggleBtn.style.display = 'none';
    const diffCachedBtn = $('#btn-diff-cached');
    if (diffCachedBtn) diffCachedBtn.style.display = 'none';
    setBlockPlain(block, `— ${t('binaryFileHidden')} —`);
    return;
  }
  $('#code-meta').textContent = `${f.ext || f.mime} · ${formatBytes(f.size)}`;

  // Hide diff toggle for non-diff files.
  const diffCachedBtn2 = $('#btn-diff-cached');
  if (diffCachedBtn2) diffCachedBtn2.style.display = 'none';

  if (!isMd) {
    if (toggleBtn) toggleBtn.style.display = 'none';
  }

  if (isMd) {
    renderMarkdownFile(block, f);
  } else {
    applyHighlight(block, f.content, f.ext);
  }
}

// ---- markdown file rendering ----

// Whether a file path points to a Markdown document.
function isMarkdownFile(p) {
  const ext = extOf(p);
  return ext === 'md' || ext === 'markdown' || ext === 'mdown' || ext === 'mkd' || ext === 'mkdn';
}

// Render a markdown file in either preview (rendered HTML) or source (highlighted code) mode.
function renderMarkdownFile(block, f) {
  const mdView = $('#md-view');
  const codeView = $('#code-view');
  const showSource = f.sourceView === true;

  if (showSource) {
    // Clear applyHighlight's internal cache so it re-renders when toggling back to source.
    block._lastCode = null;
    block._lastLang = null;
    if (mdView) mdView.style.display = 'none';
    if (codeView) codeView.style.display = '';
    applyHighlight(block, f.content, f.ext);
  } else {
    // Preview mode: render markdown to HTML.
    if (codeView) codeView.style.display = 'none';
    if (mdView) {
      mdView.style.display = '';
      mdView.innerHTML = renderMarkdown(f.content);
    }
  }

  updateMdToggleBtn(f);
}

// Show / hide / update the "源码"/"预览" toggle button inside #code-head.
function updateMdToggleBtn(f) {
  let btn = $('#md-toggle-btn');
  if (!isMarkdownFile(f.path)) {
    if (btn) btn.style.display = 'none';
    return;
  }
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'md-toggle-btn';
    btn.className = 'md-toggle-btn';
    const head = $('#code-head');
    if (head) head.appendChild(btn);
  }
  btn.onclick = () => {
    f.sourceView = !f.sourceView;
    renderActiveFile();
  };
  btn.style.display = '';
  btn.textContent = f.sourceView ? t('preview') : t('source');
}

// Show / hide / update the staged ↔ working tree toggle for diff views.
function updateDiffCachedToggle(f) {
  const btn = $('#btn-diff-cached');
  if (!btn) return;
  if (f.kind !== 'diff') {
    btn.style.display = 'none';
    return;
  }
  btn.style.display = '';
  btn.textContent = f.cached ? `📦 ${t('staged')}` : `📦 ${t('working')}`;
  btn.title = f.cached ? t('switchToWorking') : t('switchToStaged');
  btn.onclick = async () => {
    const idx = state.openFiles.indexOf(f);
    if (idx === -1) return;
    const newCached = !f.cached;
    const repoTag = f.repo ? `${f.repo}:` : '';
    const oldKey = f.key;
    const newKey = `diff:${repoTag}${f.path}${newCached ? ':cached' : ''}`;
    // Update in-place: flip cached flag and re-fetch
    f.cached = newCached;
    f.key = newKey;
    f.loading = true;
    if (state.activeKey === oldKey) state.activeKey = newKey;
    renderTabs(); renderActiveFile();
    try {
      const params = new URLSearchParams();
      params.set('path', f.path);
      if (newCached) params.set('cached', '1');
      if (f.repo) params.set('repo', f.repo);
      const url = `/api/projects/${state.current}/git/diff?${params.toString()}`;
      const r = await api(url);
      const cur = state.openFiles.find((x) => x.key === newKey);
      if (!cur) return;
      cur.content = r.diff || `— ${t('noDiff')} —`;
      cur.loading = false;
      if (state.activeKey === newKey) renderActiveFile();
    } catch (e) {
      const cur = state.openFiles.find((x) => x.key === newKey);
      if (!cur) return;
      cur.error = e.message;
      cur.loading = false;
      if (state.activeKey === newKey) renderActiveFile();
    }
  };
}

// Highlight a code block by setting innerHTML to the colourised output. Avoids
// hljs.highlightElement's "data-highlighted=yes" cache that turns subsequent
// re-renders into no-ops.
export function applyHighlight(block, code, lang) {
  block.removeAttribute('data-highlighted');
  // Skip if identical to last rendered.
  if (block._lastCode === code && block._lastLang === lang) return;
  block._lastCode = code;
  block._lastLang = lang;
  if (!window.hljs) {
    block.innerHTML = wrapCodeWithLineNumbers(escapeHtml(code));
    block.className = 'hljs';
    return;
  }
  let result;
  if (lang && window.hljs.getLanguage && window.hljs.getLanguage(lang)) {
    try { result = window.hljs.highlight(code, { language: lang, ignoreIllegals: true }); } catch {}
  }
  if (!result) {
    try { result = window.hljs.highlightAuto(code); } catch {}
  }
  if (result) {
    block.innerHTML = wrapCodeWithLineNumbers(result.value);
    block.className = 'hljs' + (result.language ? ` language-${result.language}` : '');
  } else {
    block.innerHTML = wrapCodeWithLineNumbers(escapeHtml(code));
    block.className = 'hljs';
  }
}

export function wrapCodeWithLineNumbers(highlightedHtml) {
  let lines = highlightedHtml.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines.map((line, i) =>
    `<div class="code-line"><span class="line-num">${i + 1}</span><span class="line-code">${line || ' '}</span></div>`
  ).join('');
}

// Diff renderer. Wide screens (>=768px) get side-by-side layout;
// narrow screens get unified view with +/- markers.
export function renderDiffInto(block, diffText, ext) {
  block.removeAttribute('data-highlighted');
  const wide = window.matchMedia('(min-width: 768px)').matches;
  const mode = wide ? 'side' : 'unified';
  if (block._lastDiff === diffText && block._lastDiffExt === ext && block._lastDiffMode === mode) return;
  block._lastDiff = diffText;
  block._lastDiffExt = ext;
  block._lastDiffMode = mode;
  if (wide) {
    renderDiffSideBySide(block, diffText, ext);
  } else {
    renderDiffUnified(block, diffText, ext);
  }
}

// Unified diff (narrow screens): each line shown with +/- marker and colored background.
export function renderDiffUnified(block, diffText, ext) {
  block.className = 'hljs diff-block';
  const out = [];
  const lines = diffText.split('\n');
  let oldLine = 0, newLine = 0;
  for (const line of lines) {
    if (!line) { out.push('<div class="diff-line"></div>'); continue; }
    const cls = classifyDiffLine(line);
    if (cls === 'meta') {
      out.push(`<div class="diff-line diff-${cls}">${escapeHtml(line)}</div>`);
      continue;
    }
    if (cls === 'hunk') {
      const hunk = parseHunkHeader(line);
      if (hunk) { oldLine = hunk.oldStart; newLine = hunk.newStart; }
      out.push(`<div class="diff-line diff-${cls}">${escapeHtml(line)}</div>`);
      continue;
    }
    const marker = line[0] === '+' || line[0] === '-' ? line[0] : (line[0] === ' ' ? ' ' : ' ');
    const code = line[0] === '+' || line[0] === '-' || line[0] === ' ' ? line.slice(1) : line;
    const html = highlightSnippet(code, ext);
    let oldNum = '', newNum = '';
    if (line[0] === ' ') { oldNum = oldLine; newNum = newLine; oldLine++; newLine++; }
    else if (line[0] === '-') { oldNum = oldLine; oldLine++; }
    else if (line[0] === '+') { newNum = newLine; newLine++; }
    out.push(
      `<div class="diff-line diff-${cls}">` +
        `<span class="diff-line-num old">${oldNum}</span>` +
        `<span class="diff-line-num new">${newNum}</span>` +
        `<span class="diff-marker">${marker}</span>` +
        `<span class="diff-code">${html}</span>` +
      `</div>`
    );
  }
  block.innerHTML = out.join('');
}

export function classifyDiffLine(line) {
  if (/^@@ /.test(line)) return 'hunk';
  if (/^(diff --git|index |new file|deleted file|rename |similarity |dissimilarity |old mode|new mode|--- |\+\+\+ |Binary files )/.test(line)) return 'meta';
  if (line[0] === '+') return 'add';
  if (line[0] === '-') return 'del';
  return 'ctx';
}

export function parseHunkHeader(line) {
  const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
  if (!m) return null;
  return {
    oldStart: parseInt(m[1], 10),
    oldCount: parseInt(m[2] || '1', 10),
    newStart: parseInt(m[3], 10),
    newCount: parseInt(m[4] || '1', 10),
  };
}

// Side-by-side diff (wide screens >=768px): pairs deletions (left) with
// additions (right), context lines span both columns.
export function renderDiffSideBySide(block, diffText, ext) {
  block.className = 'hljs diff-block diff-side-by-side';
  const lines = diffText.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line) { i++; continue; }

    // Meta lines (file headers, mode changes, etc.) — full width
    if (/^(diff --git|index |new file|deleted file|rename |similarity |dissimilarity |old mode|new mode|--- |\+\+\+ |Binary files )/.test(line)) {
      out.push(`<div class="diff-row full-width diff-meta">${escapeHtml(line)}</div>`);
      i++;
      continue;
    }

    // Hunk header — full width, then process its body
    if (/^@@ /.test(line)) {
      const hunk = parseHunkHeader(line);
      let oldLine = hunk ? hunk.oldStart : 0;
      let newLine = hunk ? hunk.newStart : 0;
      out.push(`<div class="diff-row full-width diff-hunk">${escapeHtml(line)}</div>`);
      i++;

      // Collect hunk body lines until next meta/hunk or EOF
      const body = [];
      while (i < lines.length && lines[i]) {
        const l = lines[i];
        if (/^@@ /.test(l) || /^(diff --git|index |new file|deleted file|rename |similarity |dissimilarity |old mode|new mode|--- |\+\+\+ |Binary files )/.test(l)) break;
        body.push(l);
        i++;
      }

      // Pair deletions and additions within this hunk
      let j = 0;
      while (j < body.length) {
        const bl = body[j];
        if (!bl) { j++; continue; }
        const m = bl[0];

        if (m === ' ') {
          // Context line — show same content on both sides
          const code = bl.slice(1);
          const html = highlightSnippet(code, ext);
          const num = `<span class="diff-row-num">${oldLine}</span>`;
          out.push(`<div class="diff-row"><div class="diff-left diff-ctx">${num}<span class="diff-code">${html}</span></div><div class="diff-right diff-ctx">${num}<span class="diff-code">${html}</span></div></div>`);
          oldLine++; newLine++; j++;
        } else if (m === '-') {
          // Collect consecutive deletions
          const delBlock = [];
          while (j < body.length && body[j] && body[j][0] === '-') {
            delBlock.push(body[j].slice(1));
            j++;
          }
          // Check if followed by additions (modified lines)
          const addBlock = [];
          while (j < body.length && body[j] && body[j][0] === '+') {
            addBlock.push(body[j].slice(1));
            j++;
          }
          const maxLen = Math.max(delBlock.length, addBlock.length);
          for (let k = 0; k < maxLen; k++) {
            const hasDel = k < delBlock.length;
            const hasAdd = k < addBlock.length;
            const leftHtml = hasDel
              ? `<span class="diff-row-num">${oldLine}</span><span class="diff-code">${highlightSnippet(delBlock[k], ext)}</span>`
              : '';
            const rightHtml = hasAdd
              ? `<span class="diff-row-num">${newLine}</span><span class="diff-code">${highlightSnippet(addBlock[k], ext)}</span>`
              : '';
            const leftCls = hasDel ? 'diff-del' : 'diff-empty';
            const rightCls = hasAdd ? 'diff-add' : 'diff-empty';
            if (hasDel) oldLine++;
            if (hasAdd) newLine++;
            out.push(`<div class="diff-row"><div class="diff-left ${leftCls}">${leftHtml}</div><div class="diff-right ${rightCls}">${rightHtml}</div></div>`);
          }
        } else if (m === '+') {
          // Standalone additions (no preceding deletions)
          const addBlock = [];
          while (j < body.length && body[j] && body[j][0] === '+') {
            addBlock.push(body[j].slice(1));
            j++;
          }
          for (const code of addBlock) {
            const html = highlightSnippet(code, ext);
            out.push(`<div class="diff-row"><div class="diff-left diff-empty"></div><div class="diff-right diff-add"><span class="diff-row-num">${newLine}</span><span class="diff-code">${html}</span></div></div>`);
            newLine++;
          }
        } else {
          // Unknown line (e.g. \ No newline at end of file)
          out.push(`<div class="diff-row full-width diff-meta">${escapeHtml(bl)}</div>`);
          j++;
        }
      }
    } else {
      i++;
    }
  }

  block.innerHTML = out.join('');
}

export function highlightSnippet(code, lang) {
  if (!window.hljs) return escapeHtml(code);
  if (lang && window.hljs.getLanguage && window.hljs.getLanguage(lang)) {
    try {
      return window.hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    } catch { /* fall through */ }
  }
  return escapeHtml(code);
}

import { api, state, $, $$, formatRelativeTime } from './core.js';
import { openDiff, refreshTree, updateTreeGitStatus } from './files.js';
import { setActive } from './ui.js';
import { persistGitState } from './persistence.js';

export async function loadGit() {
  if (!state.current) return;
  try {
    const status = await api(`/api/projects/${state.current}/git/status`);
    const repos = status.repos || [];
    state.gitRepos = repos;
    // Build path -> status map for file tree coloring
    const map = {};
    for (const repo of repos) {
      const prefix = repo.path ? repo.path + '/' : '';
      for (const e of (repo.entries || [])) {
        const st = e.worktree === '?' ? '?' : e.worktree || e.index || ' ';
        map[prefix + e.path] = st;
      }
    }
    state.gitFileStatus = map;
    updateTreeGitStatus();
    if (!repos.length) {
      $('#git-branch').textContent = '没有找到 git 仓库';
      $('#git-status-list').innerHTML = '';
      $('#git-log-list').innerHTML = '';
      setBadge(0);
      return;
    }
    // Header summary: total changes across repos
    const totalChanges = repos.reduce((n, r) => n + (r.entries?.length || 0), 0);
    setBadge(totalChanges);
    $('#git-branch').textContent = repos.length === 1
      ? formatRepoBranchSummary(repos[0])
      : `${repos.length} 个仓库 · ${totalChanges} 处变更`;
    renderRepoStatusList(repos);
    // Logs: fetch asynchronously so initial page render isn't blocked.
    // A large repo's `git log -n30` can take hundreds of ms.
    (async () => {
      const projectId = state.current;
      try {
        const repoArg = repos[0].path ? `?repo=${encodeURIComponent(repos[0].path)}` : '';
        const log = await api(`/api/projects/${projectId}/git/log${repoArg ? repoArg + '&' : '?'}limit=30`);
        if (projectId === state.current) renderLog(log.commits || []);
      } catch { if (projectId === state.current) renderLog([]); }
    })();
  } catch (e) {
    $('#git-branch').textContent = `加载失败: ${e.message}`;
    setBadge(0);
  }
}

function formatRepoBranchSummary(repo) {
  const ahead = repo.ahead || 0, behind = repo.behind || 0;
  let suffix = '';
  if (ahead) suffix += ` ↑${ahead}`;
  if (behind) suffix += ` ↓${behind}`;
  const head = repo.branch || '(detached)';
  return repo.path ? `${repo.path}: ${head}${suffix}` : `${head}${suffix}`;
}

function renderRepoStatusList(repos) {
  const list = $('#git-status-list');
  list.innerHTML = '';
  const multi = repos.length > 1;
  for (const repo of repos) {
    const repoPath = repo.path || '';
    const collapsed = multi && state.collapsedRepos.has(repoPath);
    if (multi) {
      const header = document.createElement('li');
      header.className = 'repo-header';
      header.dataset.repo = repoPath;
      const branchInfo = formatRepoBranchSummary(repo);
      header.innerHTML = `
        <span class="repo-collapse-arrow"></span>
        <span class="repo-name"></span>
        <span class="repo-meta"></span>
      `;
      header.querySelector('.repo-name').textContent = repo.path || '(root)';
      header.querySelector('.repo-meta').textContent = `${branchInfo} · ${repo.entries?.length || 0}`;
      if (collapsed) header.classList.add('collapsed');
      header.addEventListener('click', () => {
        toggleRepoCollapse(repoPath, header);
      });
      list.appendChild(header);
    }
    const entries = repo.entries || [];
    if (!entries.length) {
      const li = document.createElement('li');
      li.className = 'muted';
      if (multi) li.classList.add('repo-entry');
      if (collapsed) li.classList.add('collapsed');
      if (multi) li.dataset.repo = repoPath;
      li.textContent = '工作区干净';
      list.appendChild(li);
      continue;
    }
    for (const e of entries) {
      const li = document.createElement('li');
      if (multi) li.classList.add('repo-entry');
      if (collapsed) li.classList.add('collapsed');
      li.dataset.path = e.path;
      li.dataset.repo = repoPath;
      const tag = describeStatus(e);
      const tagEl = document.createElement('span');
      tagEl.className = `status-tag ${tag.cls}`;
      tagEl.textContent = tag.label;
      const path = document.createElement('span');
      path.className = 'path-cell';
      path.textContent = e.path;
      li.appendChild(tagEl); li.appendChild(path);
      li.addEventListener('click', () => {
        $$('#git-status-list li.selected').forEach((x) => x.classList.remove('selected'));
        li.classList.add('selected');
        // If the change is ONLY in staging (index has status, worktree is clean),
        // default to cached (staged) diff. Otherwise show working tree diff.
        const stagedOnly = e.index !== ' ' && e.index !== '?' && e.worktree === ' ';
        openDiff(e.path, { cached: stagedOnly, repo: repo.path || '' });
        setActive('code');
      });
      list.appendChild(li);
    }
  }
}

function toggleRepoCollapse(repoPath, headerEl) {
  const collapsed = !state.collapsedRepos.has(repoPath);
  if (collapsed) {
    state.collapsedRepos.add(repoPath);
    headerEl.classList.add('collapsed');
  } else {
    state.collapsedRepos.delete(repoPath);
    headerEl.classList.remove('collapsed');
  }
  // Toggle all entries belonging to this repo
  $$(`#git-status-list li.repo-entry[data-repo="${CSS.escape(repoPath)}"]`).forEach(
    (el) => el.classList.toggle('collapsed', collapsed)
  );
  persistGitState();
}

function setBadge(n) {
  const b = $('#git-badge');
  if (!n) { b.hidden = true; b.textContent = ''; }
  else { b.hidden = false; b.textContent = n > 99 ? '99+' : String(n); }
}

function describeStatus(e) {
  if (e.index === '?') return { label: '??', cls: 'untracked' };
  if (e.renamed) return { label: 'R', cls: 'renamed' };
  if (e.index === 'A' || e.worktree === 'A') return { label: 'A', cls: 'added' };
  if (e.index === 'D' || e.worktree === 'D') return { label: 'D', cls: 'deleted' };
  if (e.worktree === 'M' || e.index === 'M') return { label: 'M', cls: 'modified' };
  if (e.index === 'U' || e.worktree === 'U') return { label: 'U', cls: 'deleted' };
  return { label: (e.index + e.worktree).trim() || ' ', cls: '' };
}

function renderLog(commits) {
  const list = $('#git-log-list');
  list.innerHTML = '';
  for (const c of commits) {
    const li = document.createElement('li');
    li.innerHTML = `
      <span class="log-short"></span>
      <span class="log-subject"></span>
      <span class="log-author"></span>
    `;
    li.querySelector('.log-short').textContent = c.short;
    li.querySelector('.log-subject').textContent = c.subject;
    li.querySelector('.log-author').textContent = c.author;
    list.appendChild(li);
  }
}

$('#btn-git-refresh').addEventListener('click', () => { loadGit(); refreshTree(); });

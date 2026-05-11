// Git endpoints. We shell out to `git` to keep the dependency surface small.
//
// Multi-repo aware: a project root may itself be a repo, OR may contain
// multiple sibling repos one level down (e.g. /home/user/projects/<repo-A>,
// /home/user/projects/<repo-B>). All endpoints accept ?repo=<relative> to scope
// to a particular repo within the project. Defaults to the root repo if any.
import express from 'express';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { getProject } from '../config.js';
import { safeJoin, isHidden } from '../util/path-safe.js';

const execFileP = promisify(execFile);
const router = express.Router({ mergeParams: true });

function getProjectOr404(req, res) {
  const proj = getProject(req.params.id);
  if (!proj) { res.status(404).json({ error: 'project not found' }); return null; }
  if (!fs.existsSync(proj.path)) { res.status(410).json({ error: 'project path is gone' }); return null; }
  return proj;
}

async function git(cwd, args, opts = {}) {
  return execFileP('git', args, { cwd, maxBuffer: 10 * 1024 * 1024, ...opts });
}

async function isRepo(cwd) {
  try {
    await git(cwd, ['rev-parse', '--git-dir']);
    return true;
  } catch { return false; }
}

// True only if `<dir>` is the root of a repo or a worktree (i.e. has a `.git`
// entry directly). Avoids false positives where a subdir of a repo would also
// pass `git rev-parse --git-dir`.
async function isRepoRoot(p) {
  try {
    const stat = await fsp.stat(path.join(p, '.git'));
    return stat.isDirectory() || stat.isFile();
  } catch { return false; }
}

// Scan project root + one level deep for repos.
async function findRepos(root) {
  const repos = [];
  if (await isRepoRoot(root)) repos.push({ relPath: '', absPath: root });
  try {
    const entries = await fsp.readdir(root, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory() || isHidden(e.name)) continue;
      const sub = path.join(root, e.name);
      if (await isRepoRoot(sub)) repos.push({ relPath: e.name, absPath: sub });
    }
  } catch {}
  return repos;
}

async function resolveRepo(proj, repoRel) {
  if (!repoRel) {
    const repos = await findRepos(proj.path);
    return repos[0] || null;
  }
  const abs = safeJoin(proj.path, repoRel);
  if (!(await isRepo(abs))) return null;
  return { relPath: repoRel, absPath: abs };
}

function parsePorcelainV2(text) {
  const out = { branch: null, upstream: null, ahead: 0, behind: 0, entries: [] };
  if (!text) return out;
  for (const line of text.split('\n')) {
    if (!line) continue;
    if (line.startsWith('# branch.head ')) {
      out.branch = line.slice('# branch.head '.length);
    } else if (line.startsWith('# branch.upstream ')) {
      out.upstream = line.slice('# branch.upstream '.length);
    } else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(-?\d+)\s+-(-?\d+)/);
      if (m) { out.ahead = Number(m[1]); out.behind = Number(m[2]); }
    } else if (line.startsWith('1 ')) {
      const segs = line.split(' ');
      const xy = segs[1];
      out.entries.push({
        index: xy[0] === '.' ? ' ' : xy[0],
        worktree: xy[1] === '.' ? ' ' : xy[1],
        path: segs.slice(8).join(' '),
      });
    } else if (line.startsWith('2 ')) {
      const segs = line.split(' ');
      const xy = segs[1];
      const rest = segs.slice(9).join(' ');
      const [newPath, origPath] = rest.split('\t');
      out.entries.push({
        index: xy[0] === '.' ? ' ' : xy[0],
        worktree: xy[1] === '.' ? ' ' : xy[1],
        path: newPath,
        renamed: true,
        origPath: origPath || null,
      });
    } else if (line.startsWith('? ')) {
      out.entries.push({ index: '?', worktree: '?', path: line.slice(2) });
    } else if (line.startsWith('! ')) {
      out.entries.push({ index: '!', worktree: '!', path: line.slice(2) });
    } else if (line.startsWith('u ')) {
      const segs = line.split(' ');
      out.entries.push({ index: 'U', worktree: 'U', path: segs.slice(10).join(' '), conflict: segs[1] });
    }
  }
  return out;
}

router.get('/status', async (req, res) => {
  const proj = getProjectOr404(req, res); if (!proj) return;
  const repos = await findRepos(proj.path);
  if (!repos.length) return res.json({ repos: [] });
  const out = [];
  for (const r of repos) {
    try {
      const { stdout } = await git(r.absPath, [
        'status', '--porcelain=v2', '-b', '--untracked-files=all',
      ]);
      out.push({ path: r.relPath, isRepo: true, ...parsePorcelainV2(stdout) });
    } catch (e) {
      out.push({ path: r.relPath, isRepo: true, error: e.stderr?.toString() || e.message });
    }
  }
  res.json({ repos: out });
});

router.get('/log', async (req, res) => {
  const proj = getProjectOr404(req, res); if (!proj) return;
  let repo;
  try { repo = await resolveRepo(proj, req.query.repo ? String(req.query.repo) : null); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  if (!repo) return res.json({ isRepo: false, commits: [] });
  const limit = Math.min(Number(req.query.limit) || 30, 200);
  try {
    const fmt = '%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s';
    const { stdout } = await git(repo.absPath, ['log', `-n${limit}`, `--pretty=format:${fmt}`]);
    const commits = stdout.split('\n').filter(Boolean).map((line) => {
      const [hash, short, an, ae, date, subject] = line.split('\x1f');
      return { hash, short, author: an, email: ae, date, subject };
    });
    res.json({ isRepo: true, repo: repo.relPath, commits });
  } catch (e) {
    res.status(500).json({ error: e.stderr?.toString() || e.message });
  }
});

router.get('/diff', async (req, res) => {
  const proj = getProjectOr404(req, res); if (!proj) return;
  let repo;
  try { repo = await resolveRepo(proj, req.query.repo ? String(req.query.repo) : null); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  if (!repo) return res.json({ isRepo: false, diff: '' });
  const rel = req.query.path ? String(req.query.path) : null;
  const cached = req.query.cached === '1' || req.query.staged === '1';
  if (!rel) {
    try {
      const args = ['diff', '--no-color'];
      if (cached) args.push('--cached');
      const { stdout } = await git(repo.absPath, args);
      return res.json({ isRepo: true, repo: repo.relPath, cached, path: null, diff: stdout });
    } catch (e) {
      return res.status(500).json({ error: e.stderr?.toString() || e.message });
    }
  }
  let abs;
  try { abs = safeJoin(repo.absPath, rel); } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    const diff = await diffForPath(repo.absPath, abs, rel, cached);
    res.json({ isRepo: true, repo: repo.relPath, cached, path: rel, diff });
  } catch (e) {
    res.status(500).json({ error: e.stderr?.toString() || e.message });
  }
});

async function isTracked(cwd, rel) {
  try { await git(cwd, ['ls-files', '--error-unmatch', '--', rel]); return true; }
  catch { return false; }
}

async function diffForPath(cwd, abs, rel, cached) {
  if (cached) return (await git(cwd, ['diff', '--cached', '--no-color', '--', rel])).stdout;
  if (await isTracked(cwd, rel)) return (await git(cwd, ['diff', '--no-color', '--', rel])).stdout;
  let stat;
  try { stat = await fsp.stat(abs); } catch (e) {
    return `--- /dev/null\n+++ b/${rel}\n(file unreadable: ${e.message})\n`;
  }
  if (stat.isDirectory()) return `--- /dev/null\n+++ b/${rel}\n(untracked directory)\n`;
  const MAX = 1 * 1024 * 1024;
  if (stat.size > MAX) {
    return `--- /dev/null\n+++ b/${rel}\n(file too large to diff: ${stat.size} bytes)\n`;
  }
  const buf = await fsp.readFile(abs);
  if (buf.includes(0)) return `--- /dev/null\n+++ b/${rel}\n(binary file)\n`;
  const text = buf.toString('utf8');
  const lines = text.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const header = `diff --git a/${rel} b/${rel}\nnew file mode 100${(stat.mode & 0o111) ? '755' : '644'}\n--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${lines.length} @@\n`;
  return header + lines.map((l) => '+' + l).join('\n') + (lines.length ? '\n' : '');
}

router.get('/branch', async (req, res) => {
  const proj = getProjectOr404(req, res); if (!proj) return;
  let repo;
  try { repo = await resolveRepo(proj, req.query.repo ? String(req.query.repo) : null); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  if (!repo) return res.json({ isRepo: false });
  try {
    const head = (await git(repo.absPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
    const all = (await git(repo.absPath, ['branch', '--list', '--format=%(refname:short)\t%(upstream:short)'])).stdout
      .split('\n').filter(Boolean).map((l) => {
        const [name, upstream] = l.split('\t');
        return { name, upstream: upstream || null, current: name === head };
      });
    res.json({ isRepo: true, repo: repo.relPath, head, branches: all });
  } catch (e) {
    res.status(500).json({ error: e.stderr?.toString() || e.message });
  }
});

export default router;

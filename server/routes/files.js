// File tree + file read endpoints scoped to a single project.
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import mime from 'mime-types';
import { getProject } from '../config.js';
import { safeJoin, isHidden } from '../util/path-safe.js';

// Ask git which of these names (relative to absDir) are gitignored.
// exit 0: at least one ignored; 1: none ignored; 128: not in a git repo.
// Anything else (git missing, etc.) is treated as "no info" and entries pass through.
function markGitIgnored(absDir, entries) {
  if (entries.length === 0) return Promise.resolve(entries);
  return new Promise((resolve) => {
    let cp;
    try {
      cp = spawn('git', ['-C', absDir, 'check-ignore', '--stdin'], {
        stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch {
      return resolve(entries);
    }
    let stdout = '';
    cp.stdout.on('data', (d) => { stdout += d; });
    cp.on('error', () => resolve(entries));
    cp.on('close', (code) => {
      if (code !== 0 && code !== 1) return resolve(entries);
      const ignored = new Set(stdout.split('\n').filter(Boolean));
      resolve(entries.map((e) => ignored.has(e.name) ? { ...e, ignored: true } : e));
    });
    for (const e of entries) cp.stdin.write(e.name + '\n');
    cp.stdin.end();
  });
}

const router = express.Router({ mergeParams: true });

const MAX_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB cap for file viewer

function getProjectOr404(req, res) {
  const proj = getProject(req.params.id);
  if (!proj) {
    res.status(404).json({ error: 'project not found' });
    return null;
  }
  if (!fs.existsSync(proj.path)) {
    res.status(410).json({ error: 'project path is gone' });
    return null;
  }
  return proj;
}

router.get('/tree', async (req, res) => {
  const proj = getProjectOr404(req, res);
  if (!proj) return;
  const rel = String(req.query.path || '');
  let abs;
  try { abs = safeJoin(proj.path, rel); } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    const stat = await fsp.stat(abs);
    if (!stat.isDirectory()) return res.status(400).json({ error: 'not a directory' });
  } catch (e) {
    return res.status(404).json({ error: e.message });
  }
  try {
    const entries = await fsp.readdir(abs, { withFileTypes: true });
    const out = [];
    for (const e of entries) {
      if (isHidden(e.name)) continue;
      const childAbs = path.join(abs, e.name);
      let size = null;
      try { if (e.isFile()) size = (await fsp.stat(childAbs)).size; } catch {}
      out.push({
        name: e.name,
        path: path.relative(proj.path, childAbs),
        type: e.isDirectory() ? 'dir' : e.isSymbolicLink() ? 'link' : 'file',
        size,
      });
    }
    out.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    const enriched = await markGitIgnored(abs, out);
    res.json({ path: path.relative(proj.path, abs) || '.', entries: enriched });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/file', async (req, res) => {
  const proj = getProjectOr404(req, res);
  if (!proj) return;
  const rel = String(req.query.path || '');
  if (!rel) return res.status(400).json({ error: 'path required' });
  let abs;
  try { abs = safeJoin(proj.path, rel); } catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    const stat = await fsp.stat(abs);
    if (stat.isDirectory()) return res.status(400).json({ error: 'is a directory' });
    if (stat.size > MAX_TEXT_BYTES) {
      return res.status(413).json({ error: 'file too large', size: stat.size, limit: MAX_TEXT_BYTES });
    }
    const buf = await fsp.readFile(abs);
    const looksBinary = buf.includes(0);
    const mimeType = mime.lookup(abs) || 'application/octet-stream';
    if (looksBinary) {
      return res.json({
        path: rel,
        size: stat.size,
        mime: mimeType,
        binary: true,
      });
    }
    res.json({
      path: rel,
      size: stat.size,
      mime: mimeType,
      content: buf.toString('utf8'),
      ext: path.extname(abs).slice(1),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;

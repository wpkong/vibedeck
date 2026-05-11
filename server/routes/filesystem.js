// Filesystem listing endpoint for path autocomplete (no project needed).
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const router = express.Router();

const MAX_ENTRIES = 64;

// Normalise a user-typed path: strip trailing space, collapse duplicate slashes
// but preserve a single trailing slash as signal.
function normalisePath(raw) {
  let s = raw.trim();
  // collapse multiple consecutive slashes (except protocol-like //)
  s = s.replace(/\/{2,}/g, '/');
  return s;
}

// Split path into (parentDir, prefixToFilter).
// - If path ends with "/" → parentDir = path, prefix = ""
// - Otherwise → parentDir = dirname(path), prefix = basename(path)
function splitPath(raw) {
  if (!raw || raw === '/') return { dir: '/', prefix: '' };
  if (raw.endsWith('/')) return { dir: raw, prefix: '' };

  const d = path.dirname(raw);
  const b = path.basename(raw);
  // path.dirname('/foo') → '/', path.dirname('/') → '/'
  return { dir: d === '.' ? '/' : d, prefix: b };
}

router.get('/ls', async (req, res) => {
  const raw = String(req.query.path || '');
  const norm = normalisePath(raw);
  if (!norm || !norm.startsWith('/')) {
    return res.json({ entries: [] });
  }

  const { dir, prefix } = splitPath(norm);

  // Safety: only allow listing absolute paths
  if (!dir.startsWith('/')) return res.json({ entries: [] });

  let stat;
  try { stat = await fsp.stat(dir); } catch {
    return res.json({ entries: [] });
  }
  if (!stat.isDirectory()) return res.json({ entries: [] });

  try {
    const dirents = await fsp.readdir(dir, { withFileTypes: true });
    const out = [];
    for (const e of dirents) {
      if (e.name.startsWith('.')) continue; // skip hidden
      if (prefix && !e.name.toLowerCase().startsWith(prefix.toLowerCase())) continue;

      let size = null;
      try { if (e.isFile()) size = (await fsp.stat(path.join(dir, e.name))).size; } catch {}

      const fullPath = path.join(dir, e.name);
      out.push({
        name: e.name,
        path: fullPath,
        type: e.isDirectory() ? 'dir' : e.isSymbolicLink() ? 'link' : 'file',
        size,
      });

      if (out.length >= MAX_ENTRIES) break;
    }
    out.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    res.json({ entries: out });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;

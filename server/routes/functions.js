// REST: project functions from .vibe/functions.json
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getProject } from '../config.js';

const router = express.Router({ mergeParams: true });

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

async function readFunctionsJson(projPath) {
  const abs = path.join(projPath, '.vibe', 'functions.json');
  if (!fs.existsSync(abs)) return [];
  const raw = await fsp.readFile(abs, 'utf8');
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('functions.json must be an array');
  return parsed.map((f) => ({
    name: String(f.name || ''),
    env: f.env && typeof f.env === 'object' ? f.env : undefined,
    command: String(f.command || ''),
  })).filter((f) => f.name && f.command);
}

router.get('/', async (req, res) => {
  const proj = getProjectOr404(req, res);
  if (!proj) return;
  try {
    const functions = await readFunctionsJson(proj.path);
    res.json({ functions });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.post('/:name/run', async (req, res) => {
  const proj = getProjectOr404(req, res);
  if (!proj) return;
  let functions;
  try {
    functions = await readFunctionsJson(proj.path);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const func = functions.find((f) => f.name === req.params.name);
  if (!func) return res.status(404).json({ error: 'function not found' });

  const env = { ...process.env, ...(func.env || {}) };
  const cp = spawn(func.command, {
    shell: true,
    cwd: proj.path,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  cp.stdout.on('data', (d) => { stdout += d; });
  cp.stderr.on('data', (d) => { stderr += d; });

  const timeoutMs = 60000;
  const timeout = setTimeout(() => {
    try { cp.kill('SIGTERM'); } catch {}
    setTimeout(() => {
      try { cp.kill('SIGKILL'); } catch {}
    }, 5000);
  }, timeoutMs);

  cp.on('error', (err) => {
    clearTimeout(timeout);
    res.status(500).json({ ok: false, error: err.message });
  });

  cp.on('close', (code) => {
    clearTimeout(timeout);
    res.json({ ok: code === 0, exitCode: code, stdout, stderr });
  });
});

export default router;

// Plan files browser: list & read ~/.claude/plans/*.md
import express from 'express';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { getPlanFilenamesByProject, getTask } from '../tasks/manager.js';

const router = express.Router();
const PLANS_DIR = path.join(os.homedir(), '.claude', 'plans');

// Shared helper — read a single plan file by safe filename
async function readOnePlan(safe) {
  const st = await fsp.stat(path.join(PLANS_DIR, safe));
  if (!st.isFile()) return null;
  const content = await fsp.readFile(path.join(PLANS_DIR, safe), 'utf-8');
  return { filename: safe, content, size: st.size, mtime: st.mtime.toISOString() };
}

// GET /api/plans — list all .md plan files
router.get('/', async (_req, res) => {
  try {
    const entries = await fsp.readdir(PLANS_DIR, { withFileTypes: true });
    const plans = [];
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.md')) continue;
      try {
        const st = await fsp.stat(path.join(PLANS_DIR, e.name));
        plans.push({
          filename: e.name,
          size: st.size,
          mtime: st.mtime.toISOString(),
        });
      } catch {}
    }
    plans.sort((a, b) => b.mtime.localeCompare(a.mtime)); // newest first
    res.json({ plans });
  } catch (err) {
    if (err.code === 'ENOENT') {
      return res.json({ plans: [] });
    }
    res.status(500).json({ error: err.message });
  }
});

// GET /api/plans/:filename — read a single plan file (global, deprecated fallback)
router.get('/:filename', async (req, res) => {
  const name = req.params.filename;
  const safe = path.basename(name);
  if (safe !== name || !safe.endsWith('.md')) {
    return res.status(400).json({ error: 'invalid filename' });
  }
  try {
    const plan = await readOnePlan(safe);
    if (!plan) return res.status(404).json({ error: 'not found' });
    res.json(plan);
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ error: 'not found' });
    res.status(500).json({ error: err.message });
  }
});

// ---- task-scoped router ----
export const taskPlansRouter = express.Router();

// GET /api/tasks/:taskId/plans — list plans for a task (own + other project plans)
taskPlansRouter.get('/:taskId/plans', async (req, res) => {
  const task = getTask(req.params.taskId);
  if (!task) return res.status(404).json({ error: 'task not found' });

  const ownNames = new Set(task.planFiles || []);
  const otherNames = new Set(getPlanFilenamesByProject(task.projectId, task.id));

  try {
    const entries = await fsp.readdir(PLANS_DIR, { withFileTypes: true });
    const plans = [];
    const otherPlans = [];
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith('.md')) continue;
      try {
        const st = await fsp.stat(path.join(PLANS_DIR, e.name));
        const plan = { filename: e.name, size: st.size, mtime: st.mtime.toISOString() };
        if (ownNames.has(e.name)) {
          plans.push(plan);
        } else if (otherNames.has(e.name)) {
          otherPlans.push(plan);
        }
      } catch {}
    }
    plans.sort((a, b) => b.mtime.localeCompare(a.mtime));
    otherPlans.sort((a, b) => b.mtime.localeCompare(a.mtime));
    res.json({ plans, otherPlans });
  } catch (err) {
    if (err.code === 'ENOENT') return res.json({ plans: [], otherPlans: [] });
    res.status(500).json({ error: err.message });
  }
});

// GET /api/tasks/:taskId/plans/:filename — read a single plan file
taskPlansRouter.get('/:taskId/plans/:filename', async (req, res) => {
  const name = req.params.filename;
  const safe = path.basename(name);
  if (safe !== name || !safe.endsWith('.md')) {
    return res.status(400).json({ error: 'invalid filename' });
  }
  try {
    const plan = await readOnePlan(safe);
    if (!plan) return res.status(404).json({ error: 'not found' });
    res.json(plan);
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ error: 'not found' });
    res.status(500).json({ error: err.message });
  }
});

export default router;

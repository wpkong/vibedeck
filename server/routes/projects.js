// REST: /api/projects, /api/projects/:id, /api/projects/:id (PUT, DELETE)
import express from 'express';
import { addProject, loadConfig, removeProject, getProject, updateProject } from '../config.js';
import { listAdapters } from '../adapters/index.js';

const router = express.Router();

router.get('/', (req, res) => {
  const cfg = loadConfig();
  res.json({ projects: cfg.projects, adapters: listAdapters(), defaultAdapter: cfg.defaultAdapter });
});

router.post('/', (req, res) => {
  try {
    const { path: p, name, adapter } = req.body || {};
    if (!p) return res.status(400).json({ error: 'path required' });
    const project = addProject({ path: p, name, adapter });
    res.json(project);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.get('/:id', (req, res) => {
  const p = getProject(req.params.id);
  if (!p) return res.status(404).json({ error: 'not found' });
  res.json(p);
});

router.put('/:id', (req, res) => {
  const p = updateProject(req.params.id, req.body || {});
  if (!p) return res.status(404).json({ error: 'not found' });
  res.json(p);
});

router.delete('/:id', (req, res) => {
  const ok = removeProject(req.params.id);
  if (!ok) return res.status(404).json({ error: 'not found' });
  res.json({ ok: true });
});

export default router;

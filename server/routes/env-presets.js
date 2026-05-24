// REST: /api/env-presets — environment variable preset CRUD
import express from 'express';
import { getEnvPresets, upsertEnvPreset, deleteEnvPreset } from '../config.js';

const router = express.Router();

// GET /api/env-presets — list all presets (with full vars for frontend use)
router.get('/', (_req, res) => {
  try {
    const presets = getEnvPresets();
    res.json({ presets });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// PUT /api/env-presets/:id — create or update a preset
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { name, vars } = req.body || {};

    if (id === 'default') {
      return res.status(400).json({ error: '不能修改默认预设' });
    }
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: '预设名称不能为空' });
    }
    if (!id || typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) {
      return res.status(400).json({ error: '标识符仅允许字母、数字、下划线和连字符' });
    }

    const result = upsertEnvPreset(id, {
      name: name.trim(),
      vars: vars && typeof vars === 'object' ? vars : {},
    });
    res.json({ ok: true, id, name: result.name, varCount: Object.keys(result.vars).length });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// DELETE /api/env-presets/:id
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    if (id === 'default') {
      return res.status(400).json({ error: '不能删除默认预设' });
    }
    const removed = deleteEnvPreset(id);
    if (!removed) {
      return res.status(404).json({ error: '预设不存在' });
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;

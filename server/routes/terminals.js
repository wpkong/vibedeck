// Terminal REST API — list, create, delete terminal sessions.
import { Router } from 'express';
import { listTermSessions, createTermSession, getTermSession, deleteTermSession } from '../terminal/manager.js';

const router = Router();

// GET /api/projects/:id/terminals — list active terminals for a project
router.get('/api/projects/:id/terminals', (req, res) => {
  try {
    const list = listTermSessions(req.params.id);
    res.json({ terminals: list });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/projects/:id/terminals — create a new terminal
router.post('/api/projects/:id/terminals', (req, res) => {
  try {
    const { cols, rows } = req.body;
    const session = createTermSession({
      projectId: req.params.id,
      cols: Number(cols) || 80,
      rows: Number(rows) || 24,
    });
    res.json({
      id: session.id,
      projectId: session.projectId,
      cols: session.cols,
      rows: session.rows,
      pid: session.pid,
      alive: session.isAlive(),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/terminals/:termId — destroy a terminal
router.delete('/api/terminals/:termId', (req, res) => {
  try {
    const ok = deleteTermSession(req.params.termId);
    if (!ok) {
      res.status(404).json({ error: 'terminal not found' });
    } else {
      res.json({ ok: true });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;

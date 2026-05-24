// REST API for Tasks.
//
// Tasks are the persistent backend container around an AI conversation. The
// frontend talks to tasks by `taskId` (uuid v4); it never sees the underlying
// adapter sessionId.
//
// Endpoints exported via two routers:
//
//   projectsRouter (mount at /api/projects/:id):
//     GET    /tasks                   — list active tasks for this project
//     POST   /tasks { adapter, sessionId?, permissionMode? }
//                                     — create a new task; optionally bind to
//                                       an existing adapter sessionId so that
//                                       opening a historical conversation
//                                       resumes it transparently.
//
//   byIdRouter (mount at /api/tasks):
//     GET    /:taskId                 — task metadata
//     DELETE /:taskId                 — dispose adapter and forget the task
import express from 'express';
import { getProject } from '../config.js';
import {
  createTask,
  getTask,
  deleteTask,
  listTasksByProject,
  findTaskBySessionId,
} from '../tasks/manager.js';
import { getSessionEnvMeta } from '../tasks/session-meta.js';

export const projectsRouter = express.Router({ mergeParams: true });
export const byIdRouter = express.Router();

projectsRouter.get('/tasks', (req, res) => {
  const proj = getProject(req.params.id);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  const list = listTasksByProject(proj.id).map((t) => t.toMeta());
  // Newest-active first so the UI can show "recent tasks" easily.
  list.sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  res.json({ tasks: list });
});

projectsRouter.post('/tasks', (req, res) => {
  const proj = getProject(req.params.id);
  if (!proj) return res.status(404).json({ error: 'project not found' });

  const adapterId = req.body?.adapter || proj.adapter || 'claude';
  const sessionId = req.body?.sessionId || null;
  const permissionMode = req.body?.permissionMode || null;
  let envPresetName = req.body?.envPresetName || null;
  let envVars = req.body?.envVars || null;

  // Restore env from session meta if reopening a cold session without explicit env
  if (sessionId && !envVars) {
    const meta = getSessionEnvMeta(adapterId, sessionId);
    if (meta) {
      envPresetName = meta.envPresetName;
      envVars = meta.envVars;
    }
  }

  // If a sessionId was supplied (historical-conversation case) and a task is
  // already bound to it, reuse instead of creating a duplicate.
  if (sessionId) {
    const existing = findTaskBySessionId(proj.id, adapterId, sessionId);
    if (existing) return res.json(existing.toMeta());
  }

  try {
    const task = createTask({
      projectId: proj.id,
      adapterId,
      sessionId,
      permissionMode,
      envPresetName,
      envVars,
    });
    res.json(task.toMeta());
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

byIdRouter.get('/:taskId', (req, res) => {
  const task = getTask(req.params.taskId);
  if (!task) return res.status(404).json({ error: 'task not found' });
  res.json(task.toMeta());
});

byIdRouter.delete('/:taskId', (req, res) => {
  const ok = deleteTask(req.params.taskId);
  if (!ok) return res.status(404).json({ error: 'task not found' });
  res.json({ ok: true });
});

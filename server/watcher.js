// File-system watcher for auto-refreshing the file tree.
// Each project gets one fs.watch (recursive on macOS).  All WebSocket clients
// connected to that project receive a debounced { type: 'files_changed' } event.
import fs from 'node:fs';
import { getProject } from './config.js';

const watchers = new Map();       // projectId -> { watcher, clients: Set<ws> }
const debounceTimers = new Map(); // projectId -> timeout

export function addClient(projectId, ws) {
  const proj = getProject(projectId);
  if (!proj) return;

  if (!watchers.has(projectId)) {
    startWatching(projectId, proj.path);
  }
  watchers.get(projectId).clients.add(ws);
}

export function removeClient(projectId, ws) {
  const entry = watchers.get(projectId);
  if (!entry) return;
  entry.clients.delete(ws);
  if (entry.clients.size === 0) {
    stopWatching(projectId);
  }
}

function startWatching(projectId, projectPath) {
  try {
    const watcher = fs.watch(projectPath, { recursive: true }, (_eventType, filename) => {
      if (!filename) return;
      // Skip noisy hidden / build directories
      const skip = filename.includes('/node_modules/') ||
        filename.includes('/.next/') ||
        filename.includes('/.cache/') ||
        filename.includes('/.turbo/') ||
        filename.includes('/__pycache__/') ||
        filename.includes('/.venv/') ||
        filename.includes('/vendor/') ||
        filename.includes('/dist/') ||
        filename.includes('/build/');
      if (skip) return;
      // Debounce rapid events into a single broadcast
      if (debounceTimers.has(projectId)) {
        clearTimeout(debounceTimers.get(projectId));
      }
      debounceTimers.set(projectId, setTimeout(() => {
        debounceTimers.delete(projectId);
        broadcast(projectId);
      }, 300));
    });
    watchers.set(projectId, { watcher, clients: new Set() });
  } catch (e) {
    console.error(`[vibe] failed to watch project ${projectId}:`, e.message);
  }
}

function stopWatching(projectId) {
  const entry = watchers.get(projectId);
  if (!entry) return;
  try { entry.watcher.close(); } catch {}
  watchers.delete(projectId);
  if (debounceTimers.has(projectId)) {
    clearTimeout(debounceTimers.get(projectId));
    debounceTimers.delete(projectId);
  }
}

function broadcast(projectId) {
  const entry = watchers.get(projectId);
  if (!entry) return;
  const payload = JSON.stringify({ type: 'files_changed' });
  for (const ws of entry.clients) {
    if (ws.readyState === ws.OPEN) {
      try { ws.send(payload); } catch {}
    } else if (ws.readyState === ws.CLOSED) {
      entry.clients.delete(ws);
    }
  }
}

// WebSocket chat bridge — task-oriented protocol.
//
// A WebSocket connection is a *viewer* attached to a Task. Tasks live in the
// TaskManager and outlive any individual WebSocket; multiple viewers can
// attach to the same Task and they all share the same event stream.
//
// Client → Server messages (JSON):
//   { type: 'attach', taskId }
//        Attach this socket to an existing task. Server replies with
//        `task_attached` then replays the task's eventBuffer.
//   { type: 'create', projectId, adapter, sessionId?, permissionMode?, envPresetName?, envVars? }
//        Create a new task (optionally bound to an existing adapter
//        sessionId for "open historical conversation"), then attach.
//   { type: 'detach' }              Detach without closing the socket.
//   { type: 'send', text }          Send a user message into the attached task.
//   { type: 'abort' }               Abort the current turn of the attached task.
//   { type: 'enqueue', text }        Enqueue a message for later sending.
//   { type: 'queue_remove', messageId }         Remove a queued message.
//   { type: 'queue_reorder', messageIds }       Reorder the message queue.
//   { type: 'queue_send_now', messageId }       Force-send a queued message now.
//   { type: 'tool_approve', toolUseId, behavior?, updatedInput?, updatedPermissions? }
//   { type: 'tool_deny',    toolUseId, message? }
//   { type: 'plan_approve' }        Approve a pending plan (plan mode only).
//   { type: 'plan_reject' }         Reject a pending plan (plan mode only).
//   { type: 'ping' }
//
// Server → Client messages:
//   { type: 'hello' }
//   { type: 'task_attached', taskId, sessionId, adapter, busy, title, envPresetName? }
//   ... then the buffered events (each tagged with taskId), then live events.
//   { type: 'task_meta', taskId, sessionId?, title? }   on rolling updates
//   { type: 'detached', taskId }                        on detach
//   { type: 'pong' }
//   { type: 'error', message }                          for protocol errors
//
// All adapter-emitted events (assistant/tool_use/permission_request/...) are
// forwarded as-is, with `taskId` added by the Task on ingest.
import { WebSocketServer } from 'ws';
import { getProject } from '../config.js';
import { addClient, removeClient } from '../watcher.js';
import { createTask, getTask, findTaskBySessionId } from '../tasks/manager.js';
import { getSessionEnvMeta } from '../tasks/session-meta.js';
import { info, warn, debug } from '../util/logger.js';

export function attachChatWS(server, opts = {}) {
  // noServer: true to avoid conflict when multiple WebSocketServer instances
  // share the same HTTP server (e.g. chat + terminal).  The main server
  // entrypoint manually routes upgrade events by path.
  const wss = new WebSocketServer({ noServer: true });
  const path = opts.path || '/ws';

  if (server) {
    server.on('upgrade', (request, socket, head) => {
      if (request.url === path || request.url.startsWith(path + '?')) {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    });
  }

  wss.on('connection', (ws) => {
    /** @type {import('../tasks/manager.js').Task | null} */
    let task = null;
    let watchedProjectId = null;
    // Sink we registered with the task — kept around so we can detach cleanly.
    let sink = null;
    let _clientId = `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    info('chat-ws', 'client connected', { clientId: _clientId });

    function safeSend(payload) {
      if (ws.readyState !== ws.OPEN) return;
      try { ws.send(JSON.stringify(payload)); } catch {}
    }

    function attachToTask(t) {
      detachFromTask();

      task = t;
      info('chat-ws', 'attachToTask', { clientId: _clientId, taskId: t.id, sessionId: t.sessionId, adapter: t.adapterId, busy: t.busy, attachedClients: t.sinks.size });
      if (watchedProjectId !== t.projectId) {
        if (watchedProjectId) removeClient(watchedProjectId, ws);
        addClient(t.projectId, ws);
        watchedProjectId = t.projectId;
      }
      sink = (evt) => safeSend(evt);

      // Send the attached marker first, then hook the live sink so no events
      // are missed, then replay the buffer. Node.js is single-threaded, so
      // no adapter event can be ingested between attach() and replayInto().
      safeSend({
        type: 'task_attached',
        taskId: t.id,
        sessionId: t.sessionId,
        adapter: t.adapterId,
        busy: t.busy,
        status: t.status,
        title: t.title,
        planState: t.planState,
        queue: t._queueSnapshot(),
        envPresetName: t.envPresetName,
      });
      t.attach(sink);
      t.replayInto(sink);
    }

    function detachFromTask() {
      if (!task) return;
      const detachedId = task.id;
      info('chat-ws', 'detachFromTask', { clientId: _clientId, taskId: detachedId, attachedClientsBefore: task.sinks.size });
      if (sink) {
        try { task.detach(sink); } catch {}
      }
      task = null;
      sink = null;
      safeSend({ type: 'detached', taskId: detachedId });
    }

    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }

      if (msg.type === 'ping') {
        safeSend({ type: 'pong' });
        return;
      }

      if (msg.type === 'attach') {
        const t = getTask(String(msg.taskId || ''));
        if (!t) { safeSend({ type: 'error', message: 'task not found' }); return; }
        attachToTask(t);
        return;
      }

      if (msg.type === 'create') {
        const project = getProject(msg.projectId);
        if (!project) { safeSend({ type: 'error', message: 'project not found' }); return; }
        const adapterId = msg.adapter || project.adapter || 'claude';
        const sessionId = msg.sessionId || null;
        let envPresetName = msg.envPresetName || null;
        let envVars = msg.envVars || null;

        // Restore env from session meta if reopening a cold session without explicit env
        if (sessionId && !envVars) {
          const meta = getSessionEnvMeta(adapterId, sessionId);
          if (meta) {
            envPresetName = meta.envPresetName;
            envVars = meta.envVars;
          }
        }

        debug('chat-ws', 'create task request', { clientId: _clientId, projectId: msg.projectId, adapterId, sessionId, permissionMode: msg.permissionMode, envPresetName, envVarsKeys: envVars ? Object.keys(envVars) : null });

        // If a sessionId is supplied and a task already binds it, reuse —
        // otherwise we'd dup hot tasks every time someone reopened history.
        let t = sessionId ? findTaskBySessionId(project.id, adapterId, sessionId) : null;
        if (t) {
          info('chat-ws', 'reusing existing task for session', { clientId: _clientId, taskId: t.id, sessionId });
        } else {
          try {
            t = createTask({
              projectId: project.id,
              adapterId,
              sessionId,
              permissionMode: msg.permissionMode || null,
              envPresetName,
              envVars,
            });
            info('chat-ws', 'task created', { clientId: _clientId, taskId: t.id, adapterId, sessionId, envPresetName });
          } catch (e) {
            safeSend({ type: 'error', message: e.message });
            return;
          }
        }
        attachToTask(t);
        return;
      }

      if (msg.type === 'detach') {
        detachFromTask();
        return;
      }

      if (!task) {
        safeSend({ type: 'error', message: 'not attached — send attach or create first' });
        return;
      }

      if (msg.type === 'abort') {
        info('chat-ws', 'abort requested', { clientId: _clientId, taskId: task.id });
        try { task.abort(); } catch {}
        return;
      }

      if (msg.type === 'set_env') {
        task.setEnvVars(msg.envPresetName || null, msg.envVars || null);
        // Broadcast env update so all attached clients see the change
        safeSend({ type: 'env_updated', taskId: task.id, envPresetName: task.envPresetName });
        return;
      }

      if (msg.type === 'rename_title') {
        const newTitle = String(msg.title || '').trim();
        if (!newTitle) { safeSend({ type: 'error', message: 'title is required' }); return; }
        task.setTitle(newTitle);
        return;
      }

      if (msg.type === 'tool_approve') {
        console.log('[vibe/chat] tool_approve received:', msg.toolUseId, 'behavior:', msg.behavior);
        const ok = task.resolveApproval(msg.toolUseId, {
          behavior: msg.behavior || 'allow',
          updatedInput: msg.updatedInput,
          updatedPermissions: msg.updatedPermissions,
        });
        if (!ok) safeSend({ type: 'error', message: 'tool request not found or already resolved' });
        return;
      }

      if (msg.type === 'tool_deny') {
        console.log('[vibe/chat] tool_deny received:', msg.toolUseId);
        const ok = task.resolveApproval(msg.toolUseId, {
          behavior: 'deny',
          message: msg.message || 'denied by user',
        });
        if (!ok) safeSend({ type: 'error', message: 'tool request not found or already resolved' });
        return;
      }

      if (msg.type === 'plan_approve') {
        const startedTask = task;
        try {
          const ok = await startedTask.approvePlan();
          if (!ok) safeSend({ type: 'error', message: 'no pending plan' });
        } catch (e) {
          safeSend({ type: 'error', message: e.message || 'plan approval failed' });
        }
        return;
      }

      if (msg.type === 'plan_reject') {
        const ok = task.rejectPlan();
        if (!ok) safeSend({ type: 'error', message: 'no pending plan' });
        return;
      }

      if (msg.type === 'enqueue') {
        const text = msg.text;
        if (!text || !text.trim()) { safeSend({ type: 'error', message: 'empty message' }); return; }
        const item = task.enqueueMessage(text);
        if (item) safeSend({ type: 'queue_updated', queue: task._queueSnapshot(), taskId: task.id });
        return;
      }

      if (msg.type === 'queue_remove') {
        if (!msg.messageId) { safeSend({ type: 'error', message: 'missing messageId' }); return; }
        task.removeFromQueue(msg.messageId);
        return;
      }

      if (msg.type === 'queue_reorder') {
        if (!Array.isArray(msg.messageIds)) { safeSend({ type: 'error', message: 'missing messageIds' }); return; }
        task.reorderQueue(msg.messageIds);
        return;
      }

      if (msg.type === 'queue_send_now') {
        if (!msg.messageId) { safeSend({ type: 'error', message: 'missing messageId' }); return; }
        task.sendQueuedNow(msg.messageId);
        return;
      }

      if (msg.type === 'set_permission') {
        const mode = msg.mode;
        if (!mode) { safeSend({ type: 'error', message: 'missing permission mode' }); return; }
        task.setPermissionMode(mode);
        info('chat-ws', 'permission mode updated', { clientId: _clientId, taskId: task.id, mode });
        return;
      }

      if (msg.type === 'send') {
        const text = msg.text;
        if (!text || !text.trim()) { safeSend({ type: 'error', message: 'empty message' }); return; }
        info('chat-ws', 'send requested', { clientId: _clientId, taskId: task.id, textLength: text.length, busy: task.busy });
        // Capture the task id at send-time so a detach mid-turn doesn't crash us.
        const startedTask = task;
        try {
          await startedTask.send(text);
        } catch (e) {
          if (e?.code === 'TURN_BUSY') {
            // Auto-enqueue: task is busy, queue the message instead of erroring.
            const item = startedTask.enqueueMessage(text);
            if (item) safeSend({ type: 'queue_updated', queue: startedTask._queueSnapshot(), taskId: startedTask.id });
            else safeSend({ type: 'error', message: 'turn in progress' });
          } else if (e?.code === 'PLAN_PENDING') {
            safeSend({ type: 'error', message: 'plan pending approval — approve or reject before sending' });
          } else if (e?.code === 'PLAN_EXECUTING') {
            safeSend({ type: 'error', message: 'plan is being executed, please wait' });
          } else {
            // Adapter-side errors are already broadcast as `error` events via
            // Task._ingest; nothing else to do here.
          }
        }
        return;
      }
    });

    ws.on('close', () => {
      // Detach but DO NOT abort — other viewers (or a reconnect) keep the turn.
      info('chat-ws', 'client disconnected', { clientId: _clientId, hadTask: !!task, taskId: task?.id });
      if (task && sink) {
        try { task.detach(sink); } catch {}
      }
      task = null;
      sink = null;
      if (watchedProjectId) {
        removeClient(watchedProjectId, ws);
        watchedProjectId = null;
      }
    });

    safeSend({ type: 'hello' });
  });

  return wss;
}

// TaskManager: every conversation is a Task.
//
// A Task is the persistent backend container for one logical conversation.
// It owns:
//   - one AI adapter instance (lazily created on first attach/send)
//   - the underlying adapter sessionId (claudeSessionId for Claude SDK,
//     `kimi -r <id>` for Kimi, etc.) — internal only, frontends never see it
//   - an eventBuffer of every event the adapter has emitted, replayed to
//     newly-attached WebSocket clients
//   - the set of currently-attached client sinks (broadcast targets)
//
// Frontends address Tasks by `taskId` (uuid v4). They never see, send, or
// store the adapter sessionId.
//
// Lifecycle:
//   created  → hydrated (snapshot only, no adapter, empty buffer)
//   attached → adapter built lazily, sinks added, buffer streamed back
//   busy     → adapter.send() running; new sinks still get the live stream
//   idle     → adapter still alive; further send/attach is OK
//   closed   → removed from map and persisted store
import { randomUUID } from 'node:crypto';
import { createAdapter } from '../adapters/index.js';
import { loadTaskSnapshots, saveTaskSnapshots } from './store.js';
import { setSessionEnvMeta } from './session-meta.js';
import { info, warn, debug } from '../util/logger.js';

// Cap on per-task buffer to avoid unbounded memory growth. Older events drop
// off the front. `/api/projects/:id/history` is the system of record for
// long-term scrollback (it reads adapter-native session files), so the in-
// memory buffer only needs to cover "events since this task became hot".
const MAX_BUFFER_EVENTS = 5000;

// Also cap total serialized size so a single huge diff doesn't blow up memory.
const MAX_BUFFER_CHARS = 500_000;

// How many tail events to persist to disk so that a restarted server can
// replay recent context to re-attaching clients.
const MAX_BUFFER_TAIL = 200;

// How long a task must be idle (not busy + no attached clients) before it is
// automatically garbage-collected. 5 minutes is long enough for a quick phone
// lock or tab switch, short enough to avoid leaking memory overnight.
const TASK_GC_IDLE_MS = 5 * 60 * 1000;

export class Task {
  constructor({
    id,
    projectId,
    adapterId,
    project,
    sessionId = null,
    title = null,
    permissionMode = null,
    createdAt = Date.now(),
    lastActiveAt = Date.now(),
    envPresetName = null,
    envVars = null,
  }) {
    this.id = id;
    this.projectId = projectId;
    this.adapterId = adapterId;
    this.project = project;       // project record (cached for lazy adapter init)
    this.sessionId = sessionId;
    this.title = title;
    this.permissionMode = permissionMode;
    this.createdAt = createdAt;
    this.lastActiveAt = lastActiveAt;
    this.envPresetName = envPresetName;
    this.envVars = envVars;

    this.adapter = null;
    this.eventBuffer = [];
    this._bufferChars = 0;
    this.sinks = new Set();
    this.busy = false;
    // Subscribed at most once per adapter instance:
    this._adapterSink = null;
    // Idle GC timer — set when the task becomes eligible for collection.
    this._gcTimer = null;

    // Plan mode state
    this.planState = 'idle'; // 'idle' | 'pending_approval'
    this.pendingPlan = null; // { originalText: string, planText: string } | null

    // Rich status for UI (idle | streaming | tool_executing | completed | error)
    this.status = 'idle';

    // Message queue: messages enqueued while the task is busy. Drains
    // automatically after each turn ends (FIFO unless reordered / moved
    // to front via the queue API). Persisted in tasks.json so that the
    // queue survives server restarts. Each item: { id, text, addedAt }.
    this.messageQueue = [];

    // Plan files discovered during this task's session (filenames like
    // 'velvet-bouncing-bumblebee.md'). Persisted in tasks.json.
    this.planFiles = [];
  }

  /** Schedule GC if the task is idle (not busy and no clients). Cancelled on
   *  attach/send/turn-start so that a reconnect or quick follow-up keeps it alive. */
  _maybeScheduleGc() {
    this._cancelGc();
    if (this.busy || this.sinks.size > 0) {
      debug('task', 'GC skipped', { taskId: this.id, busy: this.busy, sinks: this.sinks.size });
      return;
    }
    debug('task', 'GC scheduled', { taskId: this.id, delayMs: TASK_GC_IDLE_MS });
    this._gcTimer = setTimeout(() => {
      // Double-check conditions at fire time — things may have changed.
      if (!this.busy && this.sinks.size === 0) {
        info('task', 'GC firing', { taskId: this.id, busy: this.busy, sinks: this.sinks.size });
        deleteTask(this.id);
      } else {
        debug('task', 'GC cancelled at fire time', { taskId: this.id, busy: this.busy, sinks: this.sinks.size });
      }
    }, TASK_GC_IDLE_MS);
  }

  _cancelGc() {
    if (this._gcTimer) {
      clearTimeout(this._gcTimer);
      this._gcTimer = null;
    }
  }

  /** Update the permission mode for this task and its adapter (if already created).
   *  Called when the user changes the permission dropdown mid-conversation. */
  setPermissionMode(mode) {
    if (!mode) return;
    this.permissionMode = mode;
    // Propagate to the adapter so the next send() uses the new mode.
    // Task-level "plan" is handled by Task itself — don't pass it to the adapter/SDK.
    if (this.adapter) {
      this.adapter.permissionMode = mode === 'plan' ? 'default' : mode;
    }
    _scheduleSave();
  }

  /** Inject/update environment variables for this task mid-conversation.
   *  Propagates to the adapter so the next send() uses the new env. */
  setEnvVars(envPresetName, envVars) {
    this.envPresetName = envPresetName || null;
    this.envVars = envVars || null;
    if (this.adapter) {
      this.adapter.env = expandEnvVars(envVars) || null;
    }
    _scheduleSave();
  }

  /** Rename this task's title. Broadcasts to all attached chats and, for
   *  Claude sessions, persists the custom title to the SDK's JSONL file. */
  setTitle(title) {
    const trimmed = String(title || '').slice(0, 120).trim();
    if (!trimmed) return;
    this.title = trimmed;
    _scheduleSave();
    // Broadcast so all attached chats see the new title immediately
    this._broadcast({ type: 'task_meta', title: trimmed, sessionId: this.sessionId });
    // Persist to Claude SDK session file (best-effort, async)
    if (this.adapterId === 'claude' && this.sessionId && this.project?.path) {
      import('@anthropic-ai/claude-agent-sdk').then(({ renameSession }) => {
        renameSession(this.sessionId, trimmed, { dir: this.project.path }).catch(() => {});
      });
    }
  }

  /** Record a plan file discovered during this task's session. */
  addPlanFile(filename) {
    if (typeof filename !== 'string' || !filename.endsWith('.md')) return false;
    if (!this.planFiles.includes(filename)) {
      this.planFiles.push(filename);
      _scheduleSave();
      return true;
    }
    return false;
  }

  /** Lazily build the adapter and start ingesting its events into our buffer. */
  ensureAdapter() {
    if (this.adapter) return this.adapter;
    if (!this.project) throw new Error(`task ${this.id} has no project record`);
    // Task-level plan mode is handled by Task itself (two-phase prompt).
    // Don't let the adapter / SDK also enter plan mode, which would conflict.
    const adapterPermission = this.permissionMode === 'plan' ? 'default' : this.permissionMode;
    // Expand $VAR references in env vars against process.env before passing to adapter
    const expandedEnv = expandEnvVars(this.envVars);
    this.adapter = createAdapter(this.adapterId, {
      projectPath: this.project.path,
      sessionId: this.sessionId,
      permissionMode: adapterPermission || this.project.permissionMode || 'acceptEdits',
      env: expandedEnv || undefined,
    });
    this._adapterSink = (evt) => this._ingest(evt);
    this.adapter.addEventSink(this._adapterSink);
    return this.adapter;
  }

  /** Internal: an event arrived from the adapter (or was injected by Task). */
  _ingest(evt) {
    // Track sessionId rolling forward (Claude SDK assigns it mid-turn).
    if (evt && evt.sessionId && evt.sessionId !== this.sessionId) {
      this.sessionId = evt.sessionId;
      if (this.envVars) {
        setSessionEnvMeta(this.adapterId, this.sessionId, {
          envPresetName: this.envPresetName,
          envVars: this.envVars,
        });
      }
      _scheduleSave();
    }
    if (evt && evt.type === 'ai_title' && typeof evt.title === 'string' && evt.title) {
      this.title = evt.title;
      _scheduleSave();
      // Also broadcast task_meta so the frontend tab title bar always updates
      this._broadcast({ type: 'task_meta', title: this.title, sessionId: this.sessionId });
    }
    // Fallback: use first user message as title if none set yet
    if (evt && evt.type === 'user' && !this.title && evt.text) {
      this.title = evt.text.slice(0, 60);
      _scheduleSave();
      // Broadcast so tab bar updates from '新对话' to the provisional title
      this._broadcast({ type: 'task_meta', title: this.title, sessionId: this.sessionId });
    }
    this.lastActiveAt = Date.now();

    // Status machine transitions
    if (evt && evt.type === 'stream_message_start') {
      this.status = 'streaming';
    } else if (evt && evt.type === 'tool_use') {
      this.status = 'tool_executing';
    } else if (evt && evt.type === 'turn_done') {
      this.status = 'completed';
      this._maybeScheduleGc();
    } else if (evt && evt.type === 'error') {
      this.status = 'error';
    } else if (evt && evt.type === 'user') {
      // New user message starts a new turn
      this.status = 'streaming';
    }

    // Track plan files discovered during this session
    if (evt && evt.type === 'plan_saved' && evt.filename) {
      this.addPlanFile(evt.filename);
    }

    // Tag every event with our taskId so the frontend never has to guess
    // which task it belongs to (helps multi-task multi-tab sanity-checking).
    const tagged = (evt && typeof evt === 'object') ? { ...evt, taskId: this.id } : evt;
    const serialized = JSON.stringify(tagged);
    this._bufferChars += serialized.length;

    this.eventBuffer.push(tagged);
    this._trimBuffer();
    for (const sink of this.sinks) {
      try { sink(tagged); } catch {}
    }
  }

  _trimBuffer() {
    // Trim by event count first
    if (this.eventBuffer.length > MAX_BUFFER_EVENTS) {
      const dropped = this.eventBuffer.splice(0, this.eventBuffer.length - MAX_BUFFER_EVENTS);
      for (const e of dropped) {
        this._bufferChars -= JSON.stringify(e).length;
      }
    }
    // Then trim by total serialized size
    while (this._bufferChars > MAX_BUFFER_CHARS && this.eventBuffer.length > 0) {
      const e = this.eventBuffer.shift();
      this._bufferChars -= JSON.stringify(e).length;
    }
    if (this._bufferChars < 0) this._bufferChars = 0;
  }

  attach(sink) {
    this.sinks.add(sink);
    this._cancelGc();
    info('task', 'sink attached', { taskId: this.id, sinkCount: this.sinks.size, busy: this.busy });
    // Surface the current queue state to the newcomer (task_attached itself
    // already carries this, but a fresh sink should also see it via a regular
    // queue_updated so it can run the same reducer path).
    if (this.messageQueue.length > 0) {
      try { sink({ type: 'queue_updated', queue: this._queueSnapshot(), taskId: this.id }); } catch {}
    }
    // If we're idle but have queued messages waiting (e.g. after a server
    // restart or after a turn ended while no clients were attached), drain.
    this._drainQueue();
  }

  detach(sink) {
    const had = this.sinks.has(sink);
    this.sinks.delete(sink);
    info('task', 'sink detached', { taskId: this.id, sinkCount: this.sinks.size, hadSink: had, busy: this.busy });
    this._maybeScheduleGc();
  }

  /** Replay the buffered events to a single sink (used when a client attaches).
   *  Stream deltas from completed turns are collapsed so the client renders the
   *  final text directly instead of re-animating character-by-character.
   *  Only the most recent `limit` events are replayed to keep attach fast.
   *
   *  Turn-boundary filtering: when the buffer spans multiple turns (e.g. a
   *  previous turn's `turn_done` followed by the current turn's `user`), we
   *  skip turn-end markers (`turn_done`, `result`) from completed turns so the
   *  frontend doesn't render a premature "本轮结束" while the task is still
   *  busy.  We locate the last `user` event in the replay window — everything
   *  before that belongs to an earlier, already-completed turn. */
  replayInto(sink, limit = 100, upToIndex = null) {
    const buf = this.eventBuffer;
    const end = upToIndex != null ? Math.min(upToIndex, buf.length) : buf.length;
    const start = Math.max(0, end - limit);

    // Locate the last user event in the replay range.  Events before this
    // point belong to earlier turns and should not reset the frontend's
    // busy state or render turn-end markers.
    let currentTurnStart = -1;
    for (let i = end - 1; i >= start; i--) {
      if (buf[i]?.type === 'user') {
        currentTurnStart = i;
        break;
      }
    }
    const TURN_END_TYPES = new Set(['turn_done', 'result']);

    // Find the last ongoing stream (stream_message_start with no following stop).
    let lastMsgStart = -1;
    for (let i = end - 1; i >= start; i--) {
      const t = buf[i]?.type;
      if (t === 'stream_message_stop') break;
      if (t === 'stream_message_start') {
        lastMsgStart = i;
        break;
      }
    }
    // If the task is still busy and we can locate the current turn's user event,
    // treat the stream as ongoing even when stream_message_start was trimmed out
    // of the replay window (can happen with high-frequency delta streams like
    // Kimi wire-protocol where every token is a separate ContentPart).
    let ongoing = lastMsgStart !== -1 || (this.busy && currentTurnStart !== -1);
    // Fallback: if busy but both starts were trimmed, check whether the replay
    // window itself contains any turn-end markers. If not, everything in the
    // window belongs to the current ongoing turn.
    if (!ongoing && this.busy) {
      const hasTurnEnd = buf.slice(start, end).some((e) => TURN_END_TYPES.has(e?.type));
      if (!hasTurnEnd) ongoing = true;
    }
    const STREAM_TYPES = new Set([
      'stream_message_start',
      'stream_block_start',
      'stream_delta',
      'stream_block_stop',
      'stream_message_stop',
      'stream_finalize',
    ]);
    for (let i = start; i < end; i++) {
      const evt = buf[i];
      if (STREAM_TYPES.has(evt?.type)) {
        // Skip stream events from completed turns.
        if (!ongoing || i < lastMsgStart) continue;
      }
      // Skip turn-end markers (`turn_done`, `result`) from completed turns so
      // the frontend doesn't render a premature "本轮结束" or cache stale
      // cost/duration metadata that would be picked up by the next turn.
      if (currentTurnStart !== -1 && i < currentTurnStart && TURN_END_TYPES.has(evt?.type)) {
        continue;
      }
      // If the turn-start user event was trimmed out of the buffer but the
      // task is still busy, every turn_done/result in the window belongs to
      // an earlier completed turn — skip them all.
      if (currentTurnStart === -1 && this.busy && TURN_END_TYPES.has(evt?.type)) {
        continue;
      }
      try { sink(evt); } catch {}
    }
  }

  async send(text) {
    if (this.busy) {
      const e = new Error('turn in progress');
      e.code = 'TURN_BUSY';
      throw e;
    }

    // Plan mode: first turn generates a plan, second turn (after approval) executes.
    if (this.permissionMode === 'plan' && this.planState === 'idle') {
      return this._sendPlanMode(text);
    }

    if (this.permissionMode === 'plan' && this.planState === 'pending_approval') {
      const e = new Error('plan pending approval');
      e.code = 'PLAN_PENDING';
      throw e;
    }

    if (this.permissionMode === 'plan' && this.planState === 'executing') {
      const e = new Error('plan executing');
      e.code = 'PLAN_EXECUTING';
      throw e;
    }

    return this._executeSend(text);
  }

  /** Generate a plan without executing tools. */
  async _sendPlanMode(text) {
    this._cancelGc();
    const adapter = this.ensureAdapter();
    this.busy = true;

    // Echo the original user message so all clients render it.
    this._ingest({ type: 'user', text, sessionId: this.sessionId });

    const planPrompt = this._buildPlanPrompt(text);
    const turnStart = Date.now();
    let result = null;
    try {
      result = await adapter.send(planPrompt);
    } catch (e) {
      this._ingest({ type: 'error', message: e.message || String(e), sessionId: this.sessionId });
    } finally {
      this.busy = false;
      this.planState = 'pending_approval';
      if (adapter) adapter.permissionMode = savedAdapterMode;
      this.pendingPlan = { originalText: text, planText: result?.finalText || '' };
      this._ingest({
        type: 'plan_preview',
        originalText: text,
        planText: result?.finalText || '',
        sessionId: result?.sessionId || this.sessionId,
      });
      this._ingest({
        type: 'turn_done',
        sessionId: result?.sessionId || this.sessionId,
        durationMs: Date.now() - turnStart,
        aborted: Boolean(result?.aborted),
      });
      this._drainQueue();
    }
  }

  /** Execute a normal turn (used after plan approval or in non-plan modes). */
  async _executeSend(text) {
    this._cancelGc();
    const adapter = this.ensureAdapter();
    this.busy = true;
    info('task', 'turn started', { taskId: this.id, sessionId: this.sessionId, adapter: this.adapterId, textLength: text.length });

    this._ingest({ type: 'user', text, sessionId: this.sessionId });

    const turnStart = Date.now();
    let result = null;
    try {
      result = await adapter.send(text);
      info('task', 'turn completed', { taskId: this.id, sessionId: this.sessionId, durationMs: Date.now() - turnStart, aborted: Boolean(result?.aborted) });
    } catch (e) {
      warn('task', 'turn error', { taskId: this.id, sessionId: this.sessionId, error: e?.message });
      this._ingest({ type: 'error', message: e.message || String(e), sessionId: this.sessionId });
    } finally {
      this.busy = false;
      this._ingest({
        type: 'turn_done',
        sessionId: result?.sessionId || this.sessionId,
        durationMs: Date.now() - turnStart,
        aborted: Boolean(result?.aborted),
      });
      this._drainQueue();
    }
  }

  _buildPlanPrompt(originalText) {
    return `You are in PLAN MODE. Please analyze the following user request and produce a detailed step-by-step execution plan. Do NOT use any tools, do NOT read or write files, do NOT run commands. Only describe what you would do.

User request: ${originalText}

Please format your response as a clear numbered list of steps, including:
- Files you will read or modify
- Tools/commands you will use
- Expected outcomes

Your plan:`;
  }

  _buildExecutePrompt(originalText, planText) {
    return `The user has approved the following plan. Please execute it step by step now.

Plan:
${planText}

Original request: ${originalText}

Proceed with execution.`;
  }

  async approvePlan() {
    if (this.planState !== 'pending_approval' || !this.pendingPlan) return false;
    const { originalText, planText } = this.pendingPlan;
    this.pendingPlan = null;
    this.planState = 'executing';

    // Temporarily switch to acceptEdits so file edits auto-approve while still
    // requiring explicit permission for Bash and other dangerous tools.
    const savedMode = this.adapter?.permissionMode;
    if (this.adapter) this.adapter.permissionMode = 'acceptEdits';

    this._cancelGc();
    const adapter = this.ensureAdapter();
    this.busy = true;

    const executePrompt = this._buildExecutePrompt(originalText, planText);
    const turnStart = Date.now();
    let result = null;
    try {
      result = await adapter.send(executePrompt);
    } catch (e) {
      this._ingest({ type: 'error', message: e.message || String(e), sessionId: this.sessionId });
    } finally {
      this.busy = false;
      this.planState = 'idle';
      if (this.adapter) this.adapter.permissionMode = savedMode;
      this._ingest({
        type: 'turn_done',
        sessionId: result?.sessionId || this.sessionId,
        durationMs: Date.now() - turnStart,
        aborted: Boolean(result?.aborted),
      });
      this._drainQueue();
    }
    return true;
  }

  rejectPlan() {
    if (this.planState !== 'pending_approval') return false;
    this.planState = 'idle';
    this.pendingPlan = null;
    this._ingest({ type: 'plan_rejected', sessionId: this.sessionId });
    return true;
  }

  abort() {
    info('task', 'abort requested', { taskId: this.id, busy: this.busy, hasAdapter: !!this.adapter });
    if (this.adapter) {
      try { this.adapter.abort(); } catch {}
    }
  }

  // ---- Message queue ---------------------------------------------------
  //
  // Messages enqueued while the task is busy. Drains FIFO after each turn
  // ends. `queue_updated` is broadcast (not buffered) on every mutation;
  // the current snapshot is also bundled into `task_attached` so newly
  // attaching clients see the queue immediately.

  _queueSnapshot() {
    return this.messageQueue.map((m) => ({ id: m.id, text: m.text, addedAt: m.addedAt }));
  }

  /** Broadcast an event to all sinks WITHOUT touching the event buffer.
   *  Use this for ephemeral state-snapshot signals (e.g. queue_updated)
   *  whose value is always the latest snapshot rather than a log entry. */
  _broadcast(evt) {
    const tagged = (evt && typeof evt === 'object') ? { ...evt, taskId: this.id } : evt;
    for (const sink of this.sinks) {
      try { sink(tagged); } catch {}
    }
  }

  _emitQueueUpdate() {
    this._broadcast({ type: 'queue_updated', queue: this._queueSnapshot() });
    _scheduleSave();
  }

  enqueueMessage(text) {
    const trimmed = String(text == null ? '' : text).trim();
    if (!trimmed) return null;
    const item = { id: randomUUID(), text: trimmed, addedAt: Date.now() };
    this.messageQueue.push(item);
    this._emitQueueUpdate();
    return item;
  }

  removeFromQueue(messageId) {
    const idx = this.messageQueue.findIndex((m) => m.id === messageId);
    if (idx === -1) return false;
    this.messageQueue.splice(idx, 1);
    this._emitQueueUpdate();
    return true;
  }

  reorderQueue(messageIds) {
    if (!Array.isArray(messageIds)) return false;
    const currentIds = this.messageQueue.map((m) => m.id);
    if (messageIds.length !== currentIds.length) return false;
    const wanted = new Set(messageIds);
    if (wanted.size !== currentIds.length) return false;
    for (const id of currentIds) if (!wanted.has(id)) return false;
    const byId = new Map(this.messageQueue.map((m) => [m.id, m]));
    this.messageQueue = messageIds.map((id) => byId.get(id));
    this._emitQueueUpdate();
    return true;
  }

  moveQueuedToFront(messageId) {
    const idx = this.messageQueue.findIndex((m) => m.id === messageId);
    if (idx === -1) return false;
    if (idx === 0) return true;
    const [item] = this.messageQueue.splice(idx, 1);
    this.messageQueue.unshift(item);
    this._emitQueueUpdate();
    return true;
  }

  /** Force a queued message to be sent immediately, aborting the current
   *  turn if necessary. If the task is idle, sends the message directly. */
  sendQueuedNow(messageId) {
    const item = this.messageQueue.find((m) => m.id === messageId);
    if (!item) return false;
    if (this.busy) {
      // Move to front so when the abort lands the drain picks this up first.
      this.moveQueuedToFront(messageId);
      try { this.abort(); } catch {}
      return true;
    }
    if (this.permissionMode === 'plan' && this.planState !== 'idle') {
      // Can't take over a pending plan; just move it to the front so user
      // sees it'll go next.
      this.moveQueuedToFront(messageId);
      return true;
    }
    // Idle: pop and send. _drainQueue path keeps the semantics consistent.
    this.removeFromQueue(messageId);
    this.send(item.text).catch((e) => {
      console.warn('[task] sendQueuedNow direct send failed:', e?.message || e);
    });
    return true;
  }

  /** Pop the next queued message (if any) and start sending it. Safe to
   *  call from a turn's finally — `send()` sets busy synchronously, so the
   *  next external send observes the new busy=true and enqueues. */
  _drainQueue() {
    if (this.busy) return;
    if (this.permissionMode === 'plan' && this.planState !== 'idle') return;
    if (this.messageQueue.length === 0) return;
    const next = this.messageQueue.shift();
    this._emitQueueUpdate();
    // Fire and forget; if it throws synchronously (PLAN_PENDING etc.) we log
    // and the remaining queue waits for the next opportunity.
    this.send(next.text).catch((e) => {
      console.warn('[task] queue drain send failed:', e?.message || e);
    });
  }

  resolveApproval(toolUseId, result) {
    return this.adapter?.resolveApproval?.(toolUseId, result) ?? false;
  }

  /** Tear the adapter down and clear sinks/buffer. Caller is responsible
   *  for removing the task from the manager map. */
  dispose() {
    this._cancelGc();
    if (this.adapter) {
      try { this.adapter.abort(); } catch {}
      if (this._adapterSink) {
        try { this.adapter.removeEventSink(this._adapterSink); } catch {}
      }
    }
    this.adapter = null;
    this._adapterSink = null;
    this.sinks.clear();
    this.eventBuffer = [];
    this._bufferChars = 0;
  }

  toSnapshot() {
    const tail = this.eventBuffer.slice(-MAX_BUFFER_TAIL);
    // Validate each tail event before persisting
    const bufferTail = tail.filter((e) => e && typeof e === 'object' && e.type && e.taskId === this.id);
    return {
      id: this.id,
      projectId: this.projectId,
      adapterId: this.adapterId,
      sessionId: this.sessionId,
      title: this.title,
      permissionMode: this.permissionMode,
      createdAt: this.createdAt,
      lastActiveAt: this.lastActiveAt,
      envPresetName: this.envPresetName,
      envVars: this.envVars,
      bufferTail,
      messageQueue: this.messageQueue.map((m) => ({ id: m.id, text: m.text, addedAt: m.addedAt })),
      planFiles: [...this.planFiles],
    };
  }

  toMeta() {
    return {
      id: this.id,
      projectId: this.projectId,
      adapter: this.adapterId,
      sessionId: this.sessionId,
      title: this.title,
      busy: this.busy,
      status: this.status,
      planState: this.planState,
      queueSize: this.messageQueue.length,
      createdAt: this.createdAt,
      lastActiveAt: this.lastActiveAt,
      hasAdapter: Boolean(this.adapter),
      attachedClients: this.sinks.size,
      envPresetName: this.envPresetName,
    };
  }
}

const tasks = new Map(); // taskId -> Task
let projectResolver = null; // (projectId) => project record

export function setProjectResolver(fn) {
  projectResolver = fn;
}

function _scheduleSave() {
  saveTaskSnapshots([...tasks.values()].map((t) => t.toSnapshot()));
}

export function hydrateFromDisk() {
  const snaps = loadTaskSnapshots();
  for (const s of snaps) {
    if (!s || !s.id || !s.projectId || !s.adapterId) continue;
    const project = projectResolver ? projectResolver(s.projectId) : null;
    if (!project) {
      // The project was deleted; drop the orphaned task. saving once at the
      // end is enough.
      continue;
    }
    const task = new Task({
      id: s.id,
      projectId: s.projectId,
      adapterId: s.adapterId,
      project,
      sessionId: s.sessionId || null,
      title: s.title || null,
      permissionMode: s.permissionMode || null,
      createdAt: s.createdAt || Date.now(),
      lastActiveAt: s.lastActiveAt || Date.now(),
      envPresetName: s.envPresetName || null,
      envVars: s.envVars || null,
    });
    // Restore persisted buffer tail so re-attaching clients see recent context.
    if (Array.isArray(s.bufferTail)) {
      const valid = s.bufferTail.filter((e) => e && typeof e === 'object' && e.type && e.taskId === task.id);
      task.eventBuffer.push(...valid);
    }
    // Restore persisted message queue so queued messages survive restarts.
    if (Array.isArray(s.messageQueue)) {
      task.messageQueue = s.messageQueue.filter((m) => m && m.id && m.text);
    }
    // Restore plan file associations.
    if (Array.isArray(s.planFiles)) {
      task.planFiles = s.planFiles.filter((f) => typeof f === 'string' && f.endsWith('.md'));
    }
    tasks.set(task.id, task);
    task._maybeScheduleGc();
  }
  // Re-persist if we dropped any orphans.
  if (snaps.length !== tasks.size) _scheduleSave();
  return tasks.size;
}

/** Expand $VAR / ${VAR} references in preset env values.
 *  Two-pass: first against process.env (system env), then against the
 *  already-expanded preset vars themselves (self-referencing). */
export function expandEnvVars(envVars) {
  if (!envVars || typeof envVars !== 'object') return envVars;

  function _replace(v, lookup) {
    if (typeof v !== 'string') return v;
    return v.replace(/\$(\{)?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (_, brace, name) => {
      const resolved = lookup[name];
      return resolved !== undefined ? resolved : (brace ? `\$\{${name}\}` : `$${name}`);
    });
  }

  // Pass 1: expand against process.env
  const out = {};
  for (const [k, v] of Object.entries(envVars)) {
    out[k] = _replace(v, process.env);
  }
  // Pass 2: expand against self (already-expanded values), but skip circular refs
  for (const [k, v] of Object.entries(out)) {
    out[k] = _replace(v, out);
  }
  return out;
}

export function createTask({ projectId, adapterId, sessionId = null, permissionMode = null, envPresetName = null, envVars = null }) {
  const project = projectResolver ? projectResolver(projectId) : null;
  if (!project) throw new Error(`project not found: ${projectId}`);
  const task = new Task({
    id: randomUUID(),
    projectId,
    adapterId,
    project,
    sessionId,
    permissionMode,
    envPresetName,
    envVars,
  });
  tasks.set(task.id, task);
  task._maybeScheduleGc();
  _scheduleSave();
  // Persist session env meta if sessionId is already known (e.g. history reopen)
  if (sessionId && envVars) {
    setSessionEnvMeta(adapterId, sessionId, { envPresetName, envVars });
  }
  info('task', 'created', { taskId: task.id, projectId, adapterId, envPresetName, sessionId: sessionId || null });
  return task;
}

export function getTask(id) {
  return tasks.get(id) || null;
}

export function listTasksByProject(projectId) {
  return [...tasks.values()].filter((t) => t.projectId === projectId);
}

/** Collect plan filenames from all tasks in a project, optionally excluding one. */
export function getPlanFilenamesByProject(projectId, excludeTaskId) {
  const names = new Set();
  for (const t of tasks.values()) {
    if (t.projectId === projectId && Array.isArray(t.planFiles)) {
      if (excludeTaskId && t.id === excludeTaskId) continue;
      for (const f of t.planFiles) names.add(f);
    }
  }
  return [...names];
}

/** Find an existing task that is already bound to this adapter sessionId. */
export function findTaskBySessionId(projectId, adapterId, sessionId) {
  if (!sessionId) return null;
  for (const t of tasks.values()) {
    if (t.projectId === projectId && t.adapterId === adapterId && t.sessionId === sessionId) {
      return t;
    }
  }
  return null;
}

export function deleteTask(id) {
  const task = tasks.get(id);
  if (!task) return false;
  info('task', 'disposing', { taskId: id, adapterId: task.adapterId, sessionId: task.sessionId || null, reason: 'gc' });
  task.dispose();
  tasks.delete(id);
  _scheduleSave();
  info('task', 'deleted', { taskId: id, adapterId: task.adapterId, remainingTasks: tasks.size });
  return true;
}

/** Re-bind a task's project record (used after config changes). */
export function rebindProject(projectId, project) {
  for (const t of tasks.values()) {
    if (t.projectId === projectId) t.project = project;
  }
}

export function _allTasksForDebug() {
  return [...tasks.values()];
}

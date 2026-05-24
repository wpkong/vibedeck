// Kimi Code adapter: drives the local Kimi CLI via @moonshot-ai/kimi-agent-sdk.
//
// Uses SDK createSession() which spawns the CLI in wire-protocol mode and returns
// structured StreamEvent objects. Replaces the previous spawn + NDJSON parsing approach.
//
// Reference: https://github.com/MoonshotAI/kimi-agent-sdk
import { readFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { join } from 'node:path';
import { createPatch } from 'diff';
import { AIAdapter } from './base.js';
import { info, warn, error, debug } from '../util/logger.js';

let createSession;
let parseConfig;
let isModelThinking;
let SDK_AVAILABLE = false;

try {
  const sdk = await import('@moonshot-ai/kimi-agent-sdk');
  createSession = sdk.createSession;
  parseConfig = sdk.parseConfig;
  isModelThinking = sdk.isModelThinking;
  SDK_AVAILABLE = true;
} catch {
  SDK_AVAILABLE = false;
}

export class KimiAdapter extends AIAdapter {
  static id = 'kimi';
  static label = 'Kimi Code';
  static get available() {
    return SDK_AVAILABLE;
  }

  /** Delete a session directory from disk. Kimi sessions are directories under ~/.kimi/sessions/<md5(cwd)>/. */
  static async deleteSession(cwd, sessionId) {
    const hash = crypto.createHash('md5').update(cwd).digest('hex');
    const base = path.join(os.homedir(), '.kimi', 'sessions', hash);
    const dir = path.join(base, sessionId);
    await fsp.rm(dir, { recursive: true, force: true });
  }

  constructor(opts) {
    super(opts);
    this.session = null;
    this.turn = null;
    this.aborted = false;
    this.permissionMode = opts?.permissionMode || 'default';
    this.fileCache = new Map();
    // Pending approvals: toolUseId -> { type: 'approval'|'question', requestId, turn }
    this.pendingApprovals = new Map();
    // Pending tool calls: toolCallId -> { name, args }
    this.pendingToolCalls = new Map();
    // Pending agent calls: toolCallId -> { name, input }
    this.pendingAgents = new Map();
    this.planModeInitialized = false;
    this._streamBlock = null; // { kind: 'text'|'thinking', text: string }
    this._lastFinalText = '';
    info('kimi', 'adapter constructed', { sessionId: this.sessionId, permissionMode: this.permissionMode });
  }

  _ensureSession() {
    if (this.session) {
      debug('kimi', '_ensureSession: reusing existing session', { sessionId: this.session.sessionId });
      return this.session;
    }

    const executable = process.env.WEB_VIBE_KIMI_BIN || 'kimi';
    info('kimi', 'creating new session', { workDir: this.projectPath || process.cwd(), sessionId: this.sessionId || null, executable });

    // Read CLI config to respect user's default_model / default_thinking settings
    let thinking = false;
    let model = undefined;
    try {
      const cfg = parseConfig?.();
      if (cfg) {
        model = cfg.defaultModel || undefined;
        thinking = cfg.defaultThinking || false;
        if (model && cfg.models && isModelThinking) {
          thinking = isModelThinking(cfg.models, model);
        }
      }
    } catch {
      /* ignore config read errors */
    }

    this.session = createSession({
      workDir: this.projectPath || process.cwd(),
      sessionId: this.sessionId || undefined,
      model,
      thinking,
      executable,
      env: { ...process.env, FORCE_COLOR: '0', ...(this._expandEnv(this.env) || {}) },
    });

    info('kimi', 'session created', {
      sessionId: this.session.sessionId || null,
      model: this.session.model || null,
      thinking,
      yoloMode: (this.permissionMode === 'acceptEdits' || this.permissionMode === 'bypassPermissions'),
    });

    // yoloMode mapping
    this.session.yoloMode = (this.permissionMode === 'acceptEdits' || this.permissionMode === 'bypassPermissions');

    return this.session;
  }

  async send(text) {
    if (!SDK_AVAILABLE) throw new Error('kimi-agent-sdk not available');
    if (!text || !text.trim()) throw new Error('empty message');
    this.aborted = false;
    info('kimi', 'send start', { sessionId: this.sessionId || null, textLength: text.length, hasSession: !!this.session });

    // Warm file cache for diff generation
    for (const [path, cached] of this.fileCache) {
      try {
        const current = readFileSync(path, 'utf8');
        this.fileCache.set(path, current);
      } catch {
        this.fileCache.delete(path);
      }
    }

    const session = this._ensureSession();
    // Ensure sessionId is synced immediately so Task persistence picks it up
    if (session.sessionId && !this.sessionId) {
      this.sessionId = session.sessionId;
      info('kimi', 'sessionId synced from new session', { sessionId: this.sessionId });
      try {
        this.onEvent?.({
          type: 'system',
          subtype: 'init',
          sessionId: this.sessionId,
          info: {
            model: session.model || null,
            permissionMode: this.permissionMode,
          },
        });
      } catch {}
    }

    // Handle plan mode on first send
    if (this.permissionMode === 'plan' && !this.planModeInitialized) {
      try {
        // setPlanMode requires an active client; trigger it lazily by
        // calling prompt first and then setting plan mode as soon as
        // the client comes online. We do this inside the event loop.
      } catch {
        /* ignore */
      }
    }

    const turn = session.prompt(text);
    this.turn = turn;
    info('kimi', 'turn created', { sessionId: this.sessionId, hasTurn: !!this.turn });

    let finalText = '';
    let clientStarted = false;
    let eventCount = 0;

    try {
      for await (const event of turn) {
        eventCount++;
        if (this.aborted) {
          info('kimi', 'turn loop breaking due to abort', { sessionId: this.sessionId, eventsProcessed: eventCount });
          try { this.onEvent?.({ type: 'error', message: 'aborted' }); } catch {}
          break;
        }

        // Lazy plan-mode toggle once client is online
        if (!clientStarted && session.state === 'active') {
          clientStarted = true;
          debug('kimi', 'session state active', { sessionId: this.sessionId });
          if (this.permissionMode === 'plan' && !this.planModeInitialized) {
            try {
              await session.setPlanMode(true);
              this.planModeInitialized = true;
              info('kimi', 'plan mode enabled', { sessionId: this.sessionId });
            } catch (e) {
              warn('kimi', 'plan mode enable failed', { sessionId: this.sessionId, error: e?.message });
            }
          }
        }

        // Sync sessionId back so Task persistence picks it up
        if (session.sessionId && session.sessionId !== this.sessionId) {
          this.sessionId = session.sessionId;
          info('kimi', 'sessionId updated mid-turn', { sessionId: this.sessionId });
          try {
            this.onEvent?.({
              type: 'system',
              subtype: 'init',
              sessionId: this.sessionId,
              info: {
                model: session.model || null,
                permissionMode: this.permissionMode,
              },
            });
          } catch {}
        }

        debug('kimi', 'raw event', { type: event?.type, sessionId: this.sessionId });
        const evt = this._convertEvent(event, turn);
        if (!evt) continue;
        debug('kimi', 'converted event', { type: evt.type, sessionId: this.sessionId });
        try { this.onEvent?.(evt); } catch {}
      }
      info('kimi', 'turn loop ended normally', { sessionId: this.sessionId, eventsProcessed: eventCount });
    } catch (err) {
      error('kimi', 'turn loop error', { sessionId: this.sessionId, eventsProcessed: eventCount, error: err?.message, stack: err?.stack });
      if (!this.aborted) {
        try { this.onEvent?.({ type: 'error', message: err.message || String(err) }); } catch {}
        throw err;
      }
    } finally {
      this.turn = null;
      info('kimi', 'send finally', { sessionId: this.sessionId, aborted: this.aborted, eventsProcessed: eventCount });
      // Finalize any dangling stream block
      const finalEvt = this._finalizeStreamBlock();
      if (finalEvt) {
        try { this.onEvent?.(finalEvt); } catch {}
      }
      this._streamBlock = null;
      // Clean up any unresolved pending approvals
      const unresolvedApprovals = [...this.pendingApprovals.entries()].filter(([, p]) => !p.resolved);
      if (unresolvedApprovals.length) {
        warn('kimi', 'cleaning unresolved approvals in finally', { sessionId: this.sessionId, count: unresolvedApprovals.length });
      }
      for (const [id, pending] of this.pendingApprovals) {
        if (!pending.resolved) {
          pending.resolved = true;
          if (pending.type === 'approval') {
            try { turn.approve(pending.requestId, 'reject'); } catch {}
          }
        }
      }
      this.pendingApprovals.clear();
      this.pendingToolCalls.clear();
      this.pendingAgents.clear();
      // If aborted, close the session so the next send() starts a fresh
      // CLI process. The new session will reuse the same sessionId.
      if (this.aborted && this.session) {
        info('kimi', 'closing session after abort', { sessionId: this.sessionId });
        try { this.session.close(); } catch {}
        this.session = null;
      }
    }

    try { this.onEvent?.({ type: 'done', sessionId: this.sessionId }); } catch {}
    return { sessionId: this.sessionId, finalText: this._getFinalText(), aborted: this.aborted };
  }

  /** Finalize and emit the current stream block, then clear it. */
  _flushStreamBlock() {
    const fin = this._finalizeStreamBlock();
    if (fin) {
      try { this.onEvent?.(fin); } catch {}
    }
    this._streamBlock = null;
  }

  /** Convert SDK StreamEvent to VibeDeck wire format. */
  _convertEvent(event, turn) {
    if (!event || !event.type) return null;

    // ParseError
    if (event.type === 'ParseError') {
      return { type: 'error', message: event.payload?.message || 'parse error' };
    }

    // WireEvent types
    if (event.type === 'TurnBegin') {
      this._streamBlock = null;
      return { type: 'stream_message_start', messageId: null };
    }
    if (event.type === 'TurnEnd') {
      this._flushStreamBlock();
      try { this.onEvent?.({ type: 'stream_message_stop' }); } catch {}
      return null;
    }
    if (event.type === 'StepBegin') {
      // Could emit progress info; ignore for now
      return null;
    }
    if (event.type === 'StepInterrupted') {
      return null;
    }
    if (event.type === 'CompactionBegin' || event.type === 'CompactionEnd') {
      return null;
    }

    if (event.type === 'ContentPart') {
      const p = event.payload;
      if (!p) return null;
      const kind = p.type === 'think' ? 'thinking' : 'text';
      const text = p.type === 'think' ? p.think : p.text;
      if (!text) return null;

      // If the kind changed, finalize the previous block so the frontend
      // tears down the old DOM element before we start streaming into a
      // new one.
      if (this._streamBlock && this._streamBlock.kind !== kind) {
        this._flushStreamBlock();
      }

      if (!this._streamBlock) {
        this._streamBlock = { kind, text: '' };
        // Emit block start so frontend creates a new DOM element
        try { this.onEvent?.({ type: 'stream_block_start', kind, index: 0 }); } catch {}
      }
      this._streamBlock.text += text;
      return { type: 'stream_delta', kind, index: 0, text };
    }

    // Non-ContentPart events (tool calls, approvals, etc.) break the
    // current stream block so the next ContentPart starts fresh.
    if (event.type === 'ToolCall' || event.type === 'ToolCallPart' || event.type === 'ToolResult' || event.type === 'ApprovalRequest' || event.type === 'QuestionRequest') {
      this._flushStreamBlock();
    }

    if (event.type === 'ToolCall') {
      const p = event.payload;
      if (p?.type === 'function' && p.function) {
        const id = p.id;
        const name = p.function.name;
        let args = p.function.arguments || '';

        // Merge with any previously accumulated args for this tool call
        const pending = this.pendingToolCalls.get(id);
        if (pending) {
          const trimmed = args.trim();
          if (trimmed && !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
            args = pending.args + args;
          }
        }

        let input;
        try {
          input = JSON.parse(args);
          this.pendingToolCalls.delete(id);
        } catch {
          this.pendingToolCalls.set(id, { name, args });
          return null; // wait for more data
        }

        // Agent tool: track it and emit agent_start instead of plain tool_use
        if (name.toLowerCase() === 'agent') {
          info('kimi', 'detected agent tool_call', { toolCallId: id, name, inputKeys: Object.keys(input || {}) });
          this.pendingAgents.set(id, { name, input });
          return {
            type: 'agent_start',
            toolUseId: id,
            name,
            input,
            description: input?.description || '',
            prompt: input?.prompt || '',
            subagentType: input?.subagent_type || '',
          };
        }

        return { type: 'tool_use', id, name, input };
      }
      return null;
    }

    if (event.type === 'ToolCallPart') {
      const p = event.payload;
      const part = p?.arguments_part;
      if (!part) return null;

      // Append to the last pending tool call
      const entries = Array.from(this.pendingToolCalls.entries());
      if (entries.length === 0) return null;

      const [lastId, lastPending] = entries[entries.length - 1];
      const newArgs = lastPending.args + part;

      let input;
      try {
        input = JSON.parse(newArgs);
        this.pendingToolCalls.delete(lastId);

        // Agent tool: track it and emit agent_start instead of plain tool_use
        if (lastPending.name.toLowerCase() === 'agent') {
          info('kimi', 'detected agent tool_call (from parts)', { toolCallId: lastId, name: lastPending.name, inputKeys: Object.keys(input || {}) });
          this.pendingAgents.set(lastId, { name: lastPending.name, input });
          return {
            type: 'agent_start',
            toolUseId: lastId,
            name: lastPending.name,
            input,
            description: input?.description || '',
            prompt: input?.prompt || '',
            subagentType: input?.subagent_type || '',
          };
        }

        return { type: 'tool_use', id: lastId, name: lastPending.name, input };
      } catch {
        this.pendingToolCalls.set(lastId, { name: lastPending.name, args: newArgs });
        return null;
      }
    }

    if (event.type === 'ToolResult') {
      const p = event.payload;
      if (!p) return null;

      // If the matching tool_use was never emitted (args incomplete), emit it
      // now with the best-effort accumulated args so the frontend can render it.
      const pending = this.pendingToolCalls.get(p.tool_call_id);
      if (pending) {
        let input;
        try {
          input = JSON.parse(pending.args);
        } catch {
          input = pending.args;
        }
        this.pendingToolCalls.delete(p.tool_call_id);
        try {
          this.onEvent?.({ type: 'tool_use', id: p.tool_call_id, name: pending.name, input });
        } catch {}
      }

      // If this ToolResult belongs to an agent call, emit agent_stop and clean up
      if (this.pendingAgents.has(p.tool_call_id)) {
        this.pendingAgents.delete(p.tool_call_id);
        try {
          this.onEvent?.({ type: 'agent_stop', toolUseId: p.tool_call_id });
        } catch {}
      } else {
        // Fallback: if the pending tool call is an agent but wasn't tracked
        // (e.g. no SubagentEvent arrived), retroactively emit agent_start + agent_stop.
        const pendingAgent = this.pendingToolCalls.get(p.tool_call_id);
        if (pendingAgent && pendingAgent.name.toLowerCase() === 'agent') {
          let input;
          try {
            input = JSON.parse(pendingAgent.args);
          } catch {
            input = pendingAgent.args;
          }
          this.pendingToolCalls.delete(p.tool_call_id);
          try {
            this.onEvent?.({
              type: 'agent_start',
              toolUseId: p.tool_call_id,
              name: pendingAgent.name,
              input,
              description: input?.description || '',
              prompt: input?.prompt || '',
              subagentType: input?.subagent_type || '',
            });
          } catch {}
          try {
            this.onEvent?.({ type: 'agent_stop', toolUseId: p.tool_call_id });
          } catch {}
        }
      }

      const rv = p.return_value || {};
      const output = formatOutput(rv.output);
      // Extract display blocks (diff, todo, etc.)
      const displayEvents = this._extractDisplayBlocks(rv.display);
      if (displayEvents.length) {
        // Emit display events first, then the tool_result
        for (const de of displayEvents) {
          try { this.onEvent?.(de); } catch {}
        }
      }
      return {
        type: 'tool_result',
        toolUseId: p.tool_call_id,
        output: output || rv.message || '',
        isError: !!rv.is_error,
      };
    }

    if (event.type === 'StatusUpdate') {
      const p = event.payload;
      if (p?.token_usage) {
        return {
          type: 'usage',
          inputTokens: p.token_usage.input_other || 0,
          outputTokens: p.token_usage.output || 0,
          cacheCreationTokens: p.token_usage.input_cache_creation || 0,
          cacheReadTokens: p.token_usage.input_cache_read || 0,
        };
      }
      return null;
    }

    if (event.type === 'SubagentEvent') {
      const p = event.payload;
      if (!p) return null;
      const parentId = p.parent_tool_call_id;
      const inner = p.event;
      if (!parentId || !inner) return null;

      // If we haven't tracked this as an agent yet, try to recover:
      // 1. It may still be in pendingToolCalls (args incomplete)
      // 2. It may have been emitted as a plain tool_use already
      // In either case, the existence of SubagentEvent proves this is an agent.
      if (!this.pendingAgents.has(parentId)) {
        const pending = this.pendingToolCalls.get(parentId);
        if (pending && pending.name.toLowerCase() === 'agent') {
          // Try to parse accumulated args
          let input;
          try {
            input = JSON.parse(pending.args);
          } catch {
            input = pending.args;
          }
          this.pendingToolCalls.delete(parentId);
          this.pendingAgents.set(parentId, { name: pending.name, input });
          info('kimi', 'SubagentEvent recovered pending agent', { toolCallId: parentId });
          try {
            this.onEvent?.({
              type: 'agent_start',
              toolUseId: parentId,
              name: pending.name,
              input,
              description: input?.description || '',
              prompt: input?.prompt || '',
              subagentType: input?.subagent_type || '',
            });
          } catch {}
        } else {
          // ToolCall was already emitted as plain tool_use; retroactively track it
          this.pendingAgents.set(parentId, { name: 'agent', input: {} });
          info('kimi', 'SubagentEvent retroactively tracking agent', { toolCallId: parentId });
          try {
            this.onEvent?.({
              type: 'agent_start',
              toolUseId: parentId,
              name: 'agent',
              input: {},
              description: '',
              prompt: '',
              subagentType: '',
            });
          } catch {}
        }
      }

      // Recursively convert the inner event. We only care about ContentPart
      // (text/thinking stream) for now; other nested events are skipped.
      if (inner.type === 'ContentPart') {
        const cp = inner.payload;
        if (!cp) return null;
        const kind = cp.type === 'think' ? 'thinking' : 'text';
        const text = cp.type === 'think' ? cp.think : cp.text;
        if (!text) return null;
        return {
          type: 'agent_delta',
          parentToolCallId: parentId,
          kind,
          text,
        };
      }

      // NOTE: We intentionally do NOT map TurnEnd to agent_stop here.
      // The sub-agent may have its own internal turn structure;
      // the definitive end signal is the ToolResult for the parent tool call.
      return null;
    }

    // WireRequest types
    if (event.type === 'ApprovalRequest') {
      const p = event.payload;
      if (!p) return null;
      const toolUseId = p.tool_call_id || p.id;
      this.pendingApprovals.set(toolUseId, {
        type: 'approval',
        requestId: p.id,
        turn,
        resolved: false,
      });
      return {
        type: 'permission_request',
        toolName: p.sender || 'unknown',
        input: {},
        toolUseId,
        displayName: p.action || '',
        description: p.description || '',
        title: p.action || '',
        suggestions: [],
      };
    }

    if (event.type === 'QuestionRequest') {
      const p = event.payload;
      if (!p) return null;
      const toolUseId = p.tool_call_id || p.id;
      this.pendingApprovals.set(toolUseId, {
        type: 'question',
        requestId: p.id,
        turn,
        resolved: false,
      });
      return {
        type: 'ask_user_question',
        questions: p.questions || [],
        toolUseId,
      };
    }

    if (event.type === 'HookRequest' || event.type === 'ToolCallRequest') {
      // Handled internally by SDK or ignored
      return null;
    }

    return null;
  }

  _extractDisplayBlocks(display) {
    const events = [];
    if (!Array.isArray(display)) return events;
    for (const block of display) {
      if (!block) continue;
      if (block.type === 'diff' && block.path) {
        const diff = generateFileDiff(this.projectPath, block.path, this.fileCache);
        events.push({
          type: 'edit_file',
          filename: block.path,
          snippet: null,
          diff: diff || null,
        });
      } else if (block.type === 'todo' && Array.isArray(block.items)) {
        events.push({
          type: 'todo_list',
          items: block.items,
        });
      } else if (block.type === 'brief' && block.text) {
        // Brief blocks are usually summaries; skip or emit as system
        // events.push({ type: 'system', text: block.text });
      }
    }
    return events;
  }

  _finalizeStreamBlock() {
    if (!this._streamBlock) return null;
    if (this._streamBlock.kind === 'text') {
      this._lastFinalText = this._streamBlock.text;
    }
    const evt = {
      type: 'stream_finalize',
      kind: this._streamBlock.kind,
      text: this._streamBlock.text,
    };
    return evt;
  }

  _getFinalText() {
    return this._lastFinalText;
  }

  /** Resolve a pending tool approval or question response. */
  resolveApproval(toolUseId, result) {
    const pending = this.pendingApprovals.get(toolUseId);
    info('kimi', 'resolveApproval', { toolUseId, behavior: result?.behavior, found: !!pending, resolved: pending?.resolved });
    if (!pending || pending.resolved) return false;
    pending.resolved = true;

    if (pending.type === 'approval') {
      const response = result?.behavior === 'allow' ? 'approve' : 'reject';
      try {
        pending.turn.approve(pending.requestId, response);
        info('kimi', 'approval resolved', { toolUseId, response });
      } catch (err) {
        warn('kimi', 'approve failed', { toolUseId, error: err?.message });
      }
      this.pendingApprovals.delete(toolUseId);
      return true;
    }

    if (pending.type === 'question') {
      const answers = result?.updatedInput?.answers || {};
      try {
        // In the current SDK (0.1.8) respondQuestion needs rpcRequestId and
        // questionRequestId. We assume payload.id is also used as the JSON-RPC
        // request id by the CLI, which matches how ApprovalRequest works.
        pending.turn.respondQuestion(pending.requestId, pending.requestId, answers);
        info('kimi', 'question resolved', { toolUseId });
      } catch (err) {
        warn('kimi', 'respondQuestion failed', { toolUseId, error: err?.message });
      }
      this.pendingApprovals.delete(toolUseId);
      return true;
    }

    return false;
  }

  abort() {
    info('kimi', 'abort called', { sessionId: this.sessionId, hasTurn: !!this.turn, pendingApprovals: this.pendingApprovals.size });
    this.aborted = true;
    if (this.turn) {
      this.turn.interrupt().catch((e) => {
        warn('kimi', 'turn.interrupt() failed', { sessionId: this.sessionId, error: e?.message });
      });
    }
    // Resolve any pending approvals as denied
    for (const [id, pending] of this.pendingApprovals) {
      if (!pending.resolved) {
        pending.resolved = true;
        if (pending.type === 'approval') {
          try { pending.turn.approve(pending.requestId, 'reject'); } catch {}
        }
      }
    }
    this.pendingApprovals.clear();
    this.pendingToolCalls.clear();
    this.pendingAgents.clear();
  }
}

function formatOutput(output) {
  if (typeof output === 'string') return output;
  if (Array.isArray(output)) {
    return output.map((o) => (typeof o === 'string' ? o : o.text || '')).join('');
  }
  return JSON.stringify(output);
}

function generateFileDiff(projectPath, filename, fileCache) {
  if (!projectPath || !filename) return null;
  const filePath = filename.startsWith('/') ? filename : join(projectPath, filename);
  let oldContent = fileCache.get(filePath);
  let newContent;
  try {
    newContent = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  fileCache.set(filePath, newContent);
  if (oldContent === undefined) return null;
  if (oldContent === newContent) return null;
  const patch = createPatch(filename, oldContent, newContent, 'before', 'after', { context: 3 });
  const lines = patch.split('\n');
  const startIdx = lines.findIndex((l) => l.startsWith('@@'));
  if (startIdx === -1) return patch;
  return lines.slice(startIdx).join('\n');
}

// Claude Code adapter: drives the local Claude via @anthropic-ai/claude-agent-sdk.
//
// Uses SDK query() which returns an async iterable of SDKMessage objects.
// Session continuity is preserved via resume: sessionId.
// Tool permissions are handled interactively via canUseTool callback.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { readFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { join } from 'node:path';
import { createPatch } from 'diff';
import { AIAdapter } from './base.js';

export class ClaudeAdapter extends AIAdapter {
  static id = 'claude';
  static label = 'Claude Code';
  static get available() {
    try {
      // SDK is installed if import succeeds.
      return true;
    } catch {
      return false;
    }
  }

  /** Delete a session file from disk. */
  static async deleteSession(cwd, sessionId) {
    const encoded = cwd.replace(/\//g, '-');
    const dir = path.join(os.homedir(), '.claude', 'projects', encoded);
    const file = path.join(dir, sessionId + '.jsonl');
    try {
      await fsp.unlink(file);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }

  constructor(opts) {
    super(opts);
    this.aborted = false;
    this.abortController = null;
    // Pending tool approvals: toolUseId -> { resolve, toolName, input, resolved }
    this.pendingApprovals = new Map();
    // Track tool names and inputs by toolUseId so we can disambiguate tool_result events
    this._toolNameByUseId = new Map();
    this._toolInputByUseId = new Map();
    // 'acceptEdits' | 'plan' | 'bypassPermissions' | 'default' | 'auto' | 'dontAsk'
    // Task-level plan mode is handled by Task itself; don't let the SDK also
    // enter plan mode, which would conflict with the two-phase prompt logic.
    const mode = opts?.permissionMode || 'default';
    this.permissionMode = mode === 'plan' ? 'default' : mode;
    this.allowedTools = opts?.allowedTools || null;
    this.disallowedTools = opts?.disallowedTools || null;
    // Cache file contents to generate diffs when files are edited externally
    this.fileCache = new Map();
    // Accumulated usage for the current turn (across tool-use loop iterations)
    this._lastUsage = null;
  }

  async send(text) {
    if (!text || !text.trim()) throw new Error('empty message');
    this.aborted = false;
    this.abortController = new AbortController();
    this._lastUsage = null;

    // Warm the file cache by reading files that have been edited before.
    for (const [path, cached] of this.fileCache) {
      try {
        const current = readFileSync(path, 'utf8');
        this.fileCache.set(path, current);
      } catch {
        this.fileCache.delete(path);
      }
    }

    const options = {
      abortController: this.abortController,
      cwd: this.projectPath || process.cwd(),
      env: { ...process.env, FORCE_COLOR: '0', ...(this._expandEnv(this.env) || {}) },
      permissionMode: this.permissionMode,
      canUseTool: this._handleCanUseTool.bind(this),
      includePartialMessages: true,
    };

    if (this.sessionId) options.resume = this.sessionId;
    if (this.allowedTools?.length) options.allowedTools = this.allowedTools;
    if (this.disallowedTools?.length) options.disallowedTools = this.disallowedTools;

    let finalText = '';
    let lastSessionId = this.sessionId;

    try {
      const q = query({ prompt: text, options });

      for await (const msg of q) {
        if (this.aborted) {
          try { this.onEvent?.({ type: 'error', message: 'aborted' }); } catch {}
          break;
        }
        const evt = this._convertMessage(msg);
        if (!evt) continue;
        if (evt.sessionId) {
          lastSessionId = evt.sessionId;
          this.sessionId = evt.sessionId;
        }
        if (evt.type === 'assistant' && evt.text) finalText = evt.text;
        try { this.onEvent?.(evt); } catch {}
      }
    } catch (err) {
      if (!this.aborted) {
        try { this.onEvent?.({ type: 'error', message: err.message || String(err) }); } catch {}
        throw err;
      }
    } finally {
      // Clean up any leftover pending approvals and tool metadata
      for (const [id, pending] of this.pendingApprovals) {
        if (!pending.resolved) {
          pending.resolved = true;
          pending.resolve({ behavior: 'deny', message: 'session ended' });
        }
      }
      this.pendingApprovals.clear();
      this._toolNameByUseId.clear();
      this._toolInputByUseId.clear();
    }

    try { this.onEvent?.({ type: 'done', sessionId: lastSessionId }); } catch {}
    return { sessionId: lastSessionId, finalText, aborted: this.aborted };
  }

  /** Handle canUseTool callback from the SDK. Returns a Promise that resolves when the user responds. */
  _handleCanUseTool(toolName, input, opts) {
    return new Promise((resolve) => {
      const id = opts.toolUseID || opts.toolUseId;
      this.pendingApprovals.set(id, { resolve, toolName, input, resolved: false });
      console.log('[vibe/claude] canUseTool pending:', id, toolName, 'pending count:', this.pendingApprovals.size);

      if (toolName === 'AskUserQuestion') {
        try {
          this.onEvent?.({
            type: 'ask_user_question',
            questions: input.questions || [],
            toolUseId: id,
          });
        } catch {}
      } else {
        try {
          this.onEvent?.({
            type: 'permission_request',
            toolName,
            input,
            toolUseId: id,
            displayName: opts.displayName,
            description: opts.description,
            title: opts.title,
            suggestions: opts.suggestions,
          });
        } catch {}
      }
    });
  }

  /** Resolve a pending tool approval. Called from chat.js when frontend sends tool_approve/tool_deny. */
  resolveApproval(toolUseId, result) {
    const pending = this.pendingApprovals.get(toolUseId);
    console.log('[vibe/claude] resolveApproval:', toolUseId, 'behavior:', result?.behavior, 'found:', !!pending, 'pending count:', this.pendingApprovals.size);
    if (!pending || pending.resolved) return false;
    pending.resolved = true;
    // The SDK's Zod schema requires `updatedInput` to be a Record (not optional
    // at runtime, despite what the TS type declaration says). Always supply a
    // record so the union validation passes.
    const cleaned = { toolUseID: toolUseId };
    for (const [k, v] of Object.entries(result)) {
      if (v !== undefined) cleaned[k] = v;
    }
    if (cleaned.behavior === 'allow' && !cleaned.updatedInput) {
      cleaned.updatedInput = {};
    }
    console.log('[vibe/claude] resolveApproval cleaned:', JSON.stringify(cleaned));
    pending.resolve(cleaned);
    this.pendingApprovals.delete(toolUseId);
    return true;
  }

  abort() {
    this.aborted = true;
    if (this.abortController) {
      try { this.abortController.abort(); } catch {}
    }
    for (const [id, pending] of this.pendingApprovals) {
      if (!pending.resolved) {
        pending.resolved = true;
        pending.resolve({ behavior: 'deny', message: 'aborted' });
      }
    }
    this.pendingApprovals.clear();
    this._toolNameByUseId.clear();
    this._toolInputByUseId.clear();
  }

  /** Convert SDK message to the wire format used by the frontend. */
  _convertMessage(msg) {
    if (!msg || !msg.type) return null;

    switch (msg.type) {
      case 'system': {
        return {
          type: 'system',
          subtype: msg.subtype,
          sessionId: msg.session_id,
          info: msg,
        };
      }
      case 'ai-title': {
        return { type: 'ai_title', title: msg.title, sessionId: msg.session_id };
      }
      case 'attachment': {
        const a = msg.attachment;
        if (!a) return null;
        if (a.type === 'todo_reminder' && Array.isArray(a.content)) {
          return { type: 'todo_list', items: a.content, sessionId: msg.session_id };
        }
        if (a.type === 'edited_text_file' && a.filename) {
          const diff = generateFileDiff(this.projectPath, a.filename, this.fileCache);
          return {
            type: 'edit_file',
            filename: a.filename,
            snippet: a.snippet || null,
            diff: diff || null,
            sessionId: msg.session_id,
          };
        }
        return null;
      }
      case 'stream_event': {
        const e = msg.event;
        if (!e) return null;
        if (e.type === 'message_start') {
          const usage = e.message?.usage;
          if (usage) {
            this._lastUsage = {
              inputTokens: usage.input_tokens || 0,
              outputTokens: this._lastUsage?.outputTokens || 0,
              cacheCreationTokens: usage.cache_creation_input_tokens || 0,
              cacheReadTokens: usage.cache_read_input_tokens || 0,
            };
            try {
              this.onEvent?.({ type: 'usage', ...this._lastUsage });
            } catch {}
          }
          return { type: 'stream_message_start', messageId: e.message?.id };
        }
        if (e.type === 'content_block_start') {
          const cb = e.content_block;
          if (cb && (cb.type === 'text' || cb.type === 'thinking')) {
            return { type: 'stream_block_start', kind: cb.type, index: e.index };
          }
        }
        if (e.type === 'content_block_delta') {
          const d = e.delta;
          if (d?.type === 'text_delta' && d.text) {
            return { type: 'stream_delta', kind: 'text', index: e.index, text: d.text };
          }
          if (d?.type === 'thinking_delta' && d.thinking) {
            return { type: 'stream_delta', kind: 'thinking', index: e.index, text: d.thinking };
          }
        }
        if (e.type === 'content_block_stop') {
          return { type: 'stream_block_stop', index: e.index };
        }
        if (e.type === 'message_delta') {
          const usage = e.usage;
          if (usage) {
            this._lastUsage = {
              inputTokens: usage.input_tokens || 0,
              outputTokens: (this._lastUsage?.outputTokens || 0) + (usage.output_tokens || 0),
              cacheCreationTokens: usage.cache_creation_input_tokens || 0,
              cacheReadTokens: usage.cache_read_input_tokens || 0,
            };
            try {
              this.onEvent?.({ type: 'usage', ...this._lastUsage });
            } catch {}
          }
          return { type: 'stream_message_stop' };
        }
        if (e.type === 'message_stop') {
          return { type: 'stream_message_stop' };
        }
        return null;
      }
      case 'user': {
        const blocks = msg.message?.content || [];
        const toolResults = [];
        for (const b of blocks) {
          if (b.type === 'tool_result') {
            const toolName = this._toolNameByUseId.get(b.tool_use_id);
            const toolInput = this._toolInputByUseId.get(b.tool_use_id);
            const outputStr = extractTextFromContent(b.content);

            // Agent tool: emit a custom agent event with parsed metadata.
            if (toolName === 'Agent' && toolInput) {
              const agentIdMatch = outputStr.match(/agentId:\s*(\S+)/);
              const outputFileMatch = outputStr.match(/output_file:\s*(.+)/);
              const agentEvent = {
                type: 'agent',
                toolUseId: b.tool_use_id,
                agentId: agentIdMatch?.[1] || null,
                outputFile: outputFileMatch?.[1]?.trim() || null,
                description: toolInput.description || '',
                prompt: toolInput.prompt || '',
                subagentType: toolInput.subagent_type || '',
                output: outputStr,
              };
              try {
                this.onEvent?.(agentEvent);
              } catch {}
              this._toolNameByUseId.delete(b.tool_use_id);
              this._toolInputByUseId.delete(b.tool_use_id);
              continue;
            }

            const result = {
              type: 'tool_result',
              toolUseId: b.tool_use_id,
              output: outputStr,
              isError: Boolean(b.is_error),
            };
            // Detect ExitPlanMode completion — extract plan filename from output
            if (toolName === 'ExitPlanMode') {
              const planMatch = outputStr.match(/\.claude\/plans\/([^\s)\]]+\.md)/);
              if (planMatch) {
                try {
                  this.onEvent?.({
                    type: 'plan_saved',
                    filename: planMatch[1],
                    planText: outputStr,
                    toolUseId: b.tool_use_id,
                  });
                } catch {}
              }
            }
            this._toolNameByUseId.delete(b.tool_use_id);
            this._toolInputByUseId.delete(b.tool_use_id);
            toolResults.push(result);
          }
        }
        if (toolResults.length === 1) return toolResults[0];
        if (toolResults.length > 1) return { type: 'tool_results', items: toolResults };
        return null;
      }
      case 'assistant': {
        const blocks = msg.message?.content || [];
        const events = [];
        for (const b of blocks) {
          if (b.type === 'text' && b.text) {
            events.push({ type: 'assistant', text: b.text });
          } else if (b.type === 'thinking' && b.thinking) {
            events.push({ type: 'thinking', text: b.thinking });
          } else if (b.type === 'tool_use') {
            this._toolNameByUseId.set(b.id, b.name);
            this._toolInputByUseId.set(b.id, b.input);
            if (b.name === 'EnterPlanMode') {
              events.push({
                type: 'plan_mode_enter',
                id: b.id,
                input: b.input,
              });
            } else if (b.name === 'Agent') {
              // Agent tool_use is handled together with its tool_result
              // — emit nothing here; the agent event will come from the result.
            } else {
              events.push({
                type: 'tool_use',
                id: b.id,
                name: b.name,
                input: b.input,
              });
            }
          }
        }
        if (events.length === 1) return events[0];
        if (events.length > 1) return { type: 'multi', events };
        return null;
      }
      case 'result': {
        const evt = {
          type: 'result',
          subtype: msg.subtype,
          isError: Boolean(msg.is_error),
          durationMs: msg.duration_ms,
          costUsd: msg.total_cost_usd,
          sessionId: msg.session_id,
          text: msg.result,
        };
        // Forward permission denials as separate events
        if (Array.isArray(msg.permission_denials) && msg.permission_denials.length) {
          for (const pd of msg.permission_denials) {
            try {
              this.onEvent?.({
                type: 'permission_denied',
                toolName: pd.tool_name,
                toolUseId: pd.tool_use_id,
                toolInput: pd.tool_input,
              });
            } catch {}
          }
        }
        return evt;
      }
      default:
        return { type: 'raw', event: msg };
    }
  }
}

// Generate a unified diff when a file is edited externally.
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

function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((c) => (typeof c === 'string' ? c : c.text || '')).join('');
  }
  return JSON.stringify(content);
}

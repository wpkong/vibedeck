// Codex adapter: drives OpenAI Codex via @openai/codex-sdk.
//
// Uses the Codex SDK's Thread API with runStreamed() for event streaming.
// Session continuity is preserved via resumeThread(sessionId).
// Codex handles tool approvals internally via approvalPolicy; there is no
// interactive canUseTool callback, so resolveApproval is a no-op.
import { Codex } from '@openai/codex-sdk';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { AIAdapter } from './base.js';

export class CodexAdapter extends AIAdapter {
  static id = 'codex';
  static label = 'Codex';
  static get available() {
    // The package is listed in dependencies; if it fails to import the module
    // load itself would throw before this getter is reached.
    return true;
  }

  /** Delete a session file from disk. Codex sessions are .jsonl files in a date-based directory tree. */
  static async deleteSession(cwd, sessionId) {
    const baseDir = path.join(os.homedir(), '.codex', 'sessions');
    if (!fs.existsSync(baseDir)) return;

    // Recursively find and delete the matching .jsonl file
    const queue = [baseDir];
    while (queue.length) {
      const dir = queue.shift();
      let entries;
      try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
      for (const ent of entries) {
        const fp = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          queue.push(fp);
        } else if (ent.name.endsWith('.jsonl') && ent.name.includes(sessionId)) {
          // Verify cwd from first line of the file
          let sessionCwd = null;
          try {
            const rl = readline.createInterface({ input: fs.createReadStream(fp), crlfDelay: Infinity });
            for await (const line of rl) {
              if (!line.trim()) continue;
              try {
                const o = JSON.parse(line);
                if (o.type === 'session_meta' && o.payload?.cwd) {
                  sessionCwd = o.payload.cwd;
                }
              } catch {}
              break;
            }
          } catch {}
          if (sessionCwd === cwd) {
            await fsp.unlink(fp);
          }
        }
      }
    }

    // Also remove the entry from session_index.jsonl
    const indexPath = path.join(os.homedir(), '.codex', 'session_index.jsonl');
    if (!fs.existsSync(indexPath)) return;
    const lines = [];
    try {
      const rl = readline.createInterface({ input: fs.createReadStream(indexPath), crlfDelay: Infinity });
      for await (const line of rl) {
        if (!line.trim()) continue;
        try {
          const o = JSON.parse(line);
          if (o.id !== sessionId) lines.push(line);
        } catch {
          lines.push(line);
        }
      }
    } catch {}
    // Write back filtered lines
    const tmp = indexPath + '.tmp';
    await fsp.writeFile(tmp, lines.join('\n') + (lines.length ? '\n' : ''));
    await fsp.rename(tmp, indexPath);
  }

  constructor(opts) {
    super(opts);
    this.aborted = false;
    this.abortController = null;
    this.codex = new Codex({
      env: { ...process.env, FORCE_COLOR: '0', ...(this._expandEnv(this.env) || {}) },
    });
    this.thread = null;
    // Map item.id -> { kind, index, lastText, hasStreamBlock }
    this._itemStates = new Map();
    this._nextIndex = 0;

    // Permission mode mapping to Codex approvalPolicy
    const mode = opts?.permissionMode || 'default';
    this.permissionMode = mode === 'plan' ? 'default' : mode;
  }

  _threadOptions() {
    return {
      workingDirectory: this.projectPath || process.cwd(),
      approvalPolicy: this._mapPermissionMode(this.permissionMode),
    };
  }

  _mapPermissionMode(mode) {
    switch (mode) {
      case 'bypassPermissions':
      case 'dontAsk':
        return 'never';
      case 'acceptEdits':
        return 'on-request';
      case 'default':
      case 'auto':
      default:
        return 'on-failure';
    }
  }

  async send(text) {
    if (!text || !text.trim()) throw new Error('empty message');
    this.aborted = false;
    this.abortController = new AbortController();
    this._itemStates.clear();
    this._nextIndex = 0;

    // Create or resume thread
    if (!this.thread) {
      if (this.sessionId) {
        this.thread = this.codex.resumeThread(this.sessionId, this._threadOptions());
      } else {
        this.thread = this.codex.startThread(this._threadOptions());
      }
    }

    let finalText = '';
    let lastSessionId = this.sessionId;

    try {
      const { events } = await this.thread.runStreamed(text, {
        signal: this.abortController.signal,
      });

      for await (const event of events) {
        if (this.aborted) {
          try { this.onEvent?.({ type: 'error', message: 'aborted' }); } catch {}
          break;
        }
        const evts = this._convertEvent(event);
        if (!evts) continue;
        const arr = Array.isArray(evts) ? evts : [evts];
        for (const evt of arr) {
          if (evt.sessionId) {
            lastSessionId = evt.sessionId;
            this.sessionId = evt.sessionId;
          }
          if (evt.type === 'assistant' && evt.text) finalText = evt.text;
          try { this.onEvent?.(evt); } catch {}
        }
      }
    } catch (err) {
      if (!this.aborted) {
        try { this.onEvent?.({ type: 'error', message: err.message || String(err) }); } catch {}
        throw err;
      }
    }

    try { this.onEvent?.({ type: 'done', sessionId: lastSessionId }); } catch {}
    return { sessionId: lastSessionId, finalText, aborted: this.aborted };
  }

  _convertEvent(event) {
    if (!event || !event.type) return null;

    switch (event.type) {
      case 'thread.started': {
        this.sessionId = event.thread_id;
        return { type: 'system', subtype: 'init', sessionId: event.thread_id };
      }
      case 'turn.started': {
        return { type: 'stream_message_start', messageId: null };
      }
      case 'item.started': {
        const item = event.item;
        const kind = this._itemKind(item);
        const index = this._nextIndex++;
        const hasStreamBlock = item.type === 'agent_message' || item.type === 'reasoning';
        this._itemStates.set(item.id, { kind, index, lastText: '', hasStreamBlock });

        if (item.type === 'command_execution') {
          return {
            type: 'tool_use',
            id: item.id,
            name: 'Bash',
            input: { command: item.command },
          };
        }
        if (item.type === 'mcp_tool_call') {
          return {
            type: 'tool_use',
            id: item.id,
            name: item.tool || 'McpTool',
            input: item.arguments || {},
          };
        }
        if (item.type === 'web_search') {
          return {
            type: 'tool_use',
            id: item.id,
            name: 'WebSearch',
            input: { query: item.query },
          };
        }
        return { type: 'stream_block_start', kind, index };
      }
      case 'item.updated': {
        const state = this._itemStates.get(event.item.id);
        if (!state) return null;
        const item = event.item;
        if (item.type === 'agent_message' || item.type === 'reasoning') {
          const text = item.text || '';
          const prev = state.lastText;
          if (text !== prev) {
            state.lastText = text;
            // If the text grew and still starts with previous text, emit only the delta.
            // Otherwise emit the full text as a fallback (frontend may duplicate, but
            // it's better than dropping content).
            const delta = (text.length > prev.length && text.startsWith(prev))
              ? text.slice(prev.length)
              : text;
            return { type: 'stream_delta', kind: state.kind, index: state.index, text: delta };
          }
        }
        return null;
      }
      case 'item.completed': {
        const state = this._itemStates.get(event.item.id);
        const index = state?.index ?? this._nextIndex++;
        const item = event.item;
        const events = [];

        if (state?.hasStreamBlock) {
          events.push({ type: 'stream_block_stop', index });
        }

        switch (item.type) {
          case 'agent_message': {
            events.push({ type: 'assistant', text: item.text || '' });
            break;
          }
          case 'reasoning': {
            events.push({ type: 'thinking', text: item.text || '' });
            break;
          }
          case 'command_execution': {
            events.push({
              type: 'tool_result',
              toolUseId: item.id,
              output: item.aggregated_output || '',
              isError: item.status === 'failed' || (item.exit_code !== undefined && item.exit_code !== 0),
            });
            break;
          }
          case 'file_change': {
            const filenames = (item.changes || []).map((c) => `${c.kind}: ${c.path}`).join('\n');
            events.push({
              type: 'edit_file',
              filename: (item.changes || []).map((c) => c.path).join(', '),
              snippet: null,
              diff: filenames || null,
            });
            break;
          }
          case 'todo_list': {
            events.push({ type: 'todo_list', items: item.items || [] });
            break;
          }
          case 'mcp_tool_call': {
            const output = item.result
              ? JSON.stringify(item.result)
              : item.error?.message || '';
            events.push({
              type: 'tool_result',
              toolUseId: item.id,
              output,
              isError: !!item.error,
            });
            break;
          }
          case 'web_search': {
            events.push({
              type: 'tool_result',
              toolUseId: item.id,
              output: `Searched: ${item.query}`,
              isError: false,
            });
            break;
          }
          case 'error': {
            events.push({ type: 'error', message: item.message });
            break;
          }
          default:
            break;
        }
        this._itemStates.delete(event.item.id);
        return events;
      }
      case 'turn.completed': {
        const usage = event.usage;
        if (usage) {
          try {
            this.onEvent?.({
              type: 'usage',
              inputTokens: usage.input_tokens || 0,
              outputTokens: usage.output_tokens || 0,
              cacheCreationTokens: 0,
              cacheReadTokens: 0,
            });
          } catch {}
        }
        return {
          type: 'result',
          subtype: 'success',
          isError: false,
          durationMs: 0,
          costUsd: 0,
          sessionId: this.sessionId,
          text: '',
        };
      }
      case 'turn.failed': {
        return { type: 'error', message: event.error?.message || 'Turn failed' };
      }
      case 'error': {
        return { type: 'error', message: event.message };
      }
      default:
        return null;
    }
  }

  _itemKind(item) {
    if (item.type === 'agent_message') return 'text';
    if (item.type === 'reasoning') return 'thinking';
    return 'text';
  }

  abort() {
    this.aborted = true;
    if (this.abortController) {
      try { this.abortController.abort(); } catch {}
    }
  }

  resolveApproval() {
    // Codex handles approvals internally via approvalPolicy; there is no
    // interactive resolve mechanism exposed by the SDK.
    return false;
  }
}

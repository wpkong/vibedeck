// Kimi Code CLI adapter: drives the local `kimi` CLI in non-interactive stream-json mode.
//
// Kimi CLI supports `-p` for one-shot prompts and `--output-format stream-json`
// for structured streaming output, similar to Claude Code.
//
// Reference: https://moonshotai.github.io/kimi-cli/en/reference/kimi-command.html
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPatch } from 'diff';
import { AIAdapter } from './base.js';

function findKimiBinary() {
  if (process.env.WEB_VIBE_KIMI_BIN) return process.env.WEB_VIBE_KIMI_BIN;
  const r = spawnSync('which', ['kimi'], { encoding: 'utf8' });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  return null;
}

const KIMI_BIN = findKimiBinary();

export class KimiAdapter extends AIAdapter {
  static id = 'kimi';
  static label = 'Kimi Code';
  static get available() {
    return Boolean(KIMI_BIN);
  }

  constructor(opts) {
    super(opts);
    this.proc = null;
    this.aborted = false;
    this.permissionMode = opts?.permissionMode || 'default';
    this.fileCache = new Map();
  }

  async send(text) {
    if (!KIMI_BIN) throw new Error('kimi CLI not found in PATH');
    if (!text || !text.trim()) throw new Error('empty message');
    this.aborted = false;

    for (const [path, cached] of this.fileCache) {
      try {
        const current = readFileSync(path, 'utf8');
        this.fileCache.set(path, current);
      } catch {
        this.fileCache.delete(path);
      }
    }

    const args = [
      '-p', text,
      '--print',
      '--output-format', 'stream-json',
    ];

    // Permission mode mapping
    if (this.permissionMode === 'acceptEdits' || this.permissionMode === 'bypassPermissions') {
      args.push('--yolo');
    } else if (this.permissionMode === 'plan') {
      args.push('--plan');
    }

    if (this.sessionId) {
      args.push('--resume', this.sessionId);
    }

    const cwd = this.projectPath || process.cwd();

    return new Promise((resolve, reject) => {
      const proc = spawn(KIMI_BIN, args, {
        cwd,
        env: { ...process.env, FORCE_COLOR: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.proc = proc;

      let buf = '';
      let stderr = '';
      let finalText = '';
      let lastSessionId = this.sessionId;
      const messages = [];

      proc.stdout.setEncoding('utf8');
      proc.stderr.setEncoding('utf8');

      proc.stdout.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let evt;
          try { evt = JSON.parse(line); } catch { continue; }
          messages.push(evt);
        }
      });

      proc.stderr.on('data', (d) => {
        stderr += d;
        const m = d.match(/To resume this session: kimi -r ([a-f0-9-]+)/);
        if (m && m[1]) {
          lastSessionId = m[1];
          this.sessionId = m[1];
        }
      });

      proc.on('error', (err) => {
        try { this.onEvent?.({ type: 'error', message: err.message }); } catch {}
        reject(err);
      });

      proc.on('close', async (code) => {
        if (buf.trim()) {
          try {
            const evt = JSON.parse(buf.trim());
            messages.push(evt);
          } catch {}
        }
        if (this.aborted) {
          try { this.onEvent?.({ type: 'error', message: 'aborted' }); } catch {}
          resolve({ sessionId: lastSessionId, finalText, aborted: true });
          return;
        }
        if (code !== 0 && messages.length === 0) {
          const msg = stderr.trim() || `kimi exited with code ${code}`;
          try { this.onEvent?.({ type: 'error', message: msg }); } catch {}
          reject(new Error(msg));
          return;
        }

        try {
          for (const msg of messages) {
            if (msg.role === 'assistant') {
              await streamAssistant(msg, this.onEvent, (t) => { finalText = t; });
            } else if (msg.role === 'tool') {
              handleToolResult(msg, this.onEvent);
            }
          }
        } catch (err) {
          // ignore streaming errors
        }

        try { this.onEvent?.({ type: 'done', sessionId: lastSessionId }); } catch {}
        resolve({ sessionId: lastSessionId, finalText });
      });
    });
  }

  abort() {
    this.aborted = true;
    if (this.proc && this.proc.exitCode === null) {
      try { this.proc.kill('SIGTERM'); } catch {}
    }
  }
}

async function streamAssistant(evt, onEvent, setFinalText) {
  const content = evt.content || [];
  const toolCalls = evt.tool_calls || [];

  onEvent?.({ type: 'stream_message_start', messageId: null });

  let blockIndex = 0;
  for (const block of content) {
    if (block.type === 'think' && block.think) {
      setFinalText(block.think);
      onEvent?.({ type: 'stream_block_start', kind: 'thinking', index: blockIndex });
      await emitStreamDeltas(block.think, 'thinking', blockIndex, onEvent);
      onEvent?.({ type: 'stream_block_stop', index: blockIndex });
      blockIndex++;
    } else if (block.type === 'text' && block.text) {
      setFinalText(block.text);
      onEvent?.({ type: 'stream_block_start', kind: 'text', index: blockIndex });
      await emitStreamDeltas(block.text, 'text', blockIndex, onEvent);
      onEvent?.({ type: 'stream_block_stop', index: blockIndex });
      blockIndex++;
    }
  }

  onEvent?.({ type: 'stream_message_stop' });

  // finalize
  for (const block of content) {
    if (block.type === 'text' && block.text) {
      onEvent?.({ type: 'stream_finalize', kind: 'text', text: block.text });
    } else if (block.type === 'think' && block.think) {
      onEvent?.({ type: 'stream_finalize', kind: 'thinking', text: block.think });
    }
  }

  // tool calls
  for (const tc of toolCalls) {
    if (tc.type === 'function' && tc.function) {
      let input;
      try {
        input = JSON.parse(tc.function.arguments);
      } catch {
        input = tc.function.arguments;
      }
      onEvent?.({
        type: 'tool_use',
        id: tc.id,
        name: tc.function.name,
        input,
      });
    }
  }
}

async function emitStreamDeltas(text, kind, index, onEvent) {
  const chunkSize = kind === 'thinking' ? 4 : 2;
  for (let i = 0; i < text.length; i += chunkSize) {
    onEvent?.({ type: 'stream_delta', kind, index, text: text.slice(i, i + chunkSize) });
    // yield to event loop every ~40 chars so the frontend can render progressively
    if (i > 0 && i % 40 === 0) {
      await new Promise((r) => setImmediate(r));
    }
  }
}

function handleToolResult(evt, onEvent) {
  const content = evt.content || [];
  let output = '';
  for (const block of content) {
    if (block.type === 'text' && block.text) {
      output += block.text;
    }
  }
  onEvent?.({
    type: 'tool_result',
    toolUseId: evt.tool_call_id,
    output,
    isError: false,
  });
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

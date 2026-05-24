// DeepSeek-TUI adapter: drives `deepseek-tui` CLI in -p one-shot mode.
//
// Unlike Claude Code, deepseek-tui does not output structured JSON streams.
// It returns plain text. We capture stdout and emit a single `assistant` event.
import { spawn, spawnSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { AIAdapter } from './base.js';

function findBinary() {
  if (process.env.WEB_VIBE_DEEPSEEK_BIN) return process.env.WEB_VIBE_DEEPSEEK_BIN;
  const r = spawnSync('which', ['deepseek-tui'], { encoding: 'utf8' });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  return null;
}

const BIN = findBinary();

export class DeepSeekAdapter extends AIAdapter {
  static id = 'deepseek';
  static label = 'DeepSeek TUI';
  static get available() {
    return Boolean(BIN);
  }

  /** Delete a session file from disk. DeepSeek sessions are .json files keyed by metadata.id or filename stem. */
  static async deleteSession(cwd, sessionId) {
    const dir = path.join(os.homedir(), '.deepseek', 'sessions');
    let files;
    try { files = await fsp.readdir(dir); } catch { return; }
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const p = path.join(dir, f);
      let data;
      try { data = JSON.parse(await fsp.readFile(p, 'utf8')); } catch { continue; }
      if ((data.metadata?.id === sessionId || path.basename(f, '.json') === sessionId)
          && data.metadata?.workspace === cwd) {
        await fsp.unlink(p);
        return;
      }
    }
  }

  constructor(opts) {
    super(opts);
    this.proc = null;
    this.aborted = false;
    this.permissionMode = opts?.permissionMode || 'default';
  }

  async send(text) {
    if (!BIN) throw new Error('deepseek-tui not found in PATH');
    if (!text || !text.trim()) throw new Error('empty message');
    this.aborted = false;

    const args = ['-p', text];
    if (this.sessionId) args.push('--resume', this.sessionId);
    const cwd = this.projectPath || process.cwd();

    return new Promise((resolve, reject) => {
      const proc = spawn(BIN, args, {
        cwd,
        env: { ...process.env, FORCE_COLOR: '0', ...(this._expandEnv(this.env) || {}) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.proc = proc;

      let stdout = '';
      let stderr = '';

      proc.stdout.setEncoding('utf8');
      proc.stderr.setEncoding('utf8');

      proc.stdout.on('data', (chunk) => { stdout += chunk; });
      proc.stderr.on('data', (chunk) => { stderr += chunk; });

      proc.on('error', (err) => {
        try { this.onEvent?.({ type: 'error', message: err.message }); } catch {}
        reject(err);
      });

      proc.on('close', (code) => {
        if (this.aborted) {
          try { this.onEvent?.({ type: 'error', message: 'aborted' }); } catch {}
          resolve({ sessionId: this.sessionId, finalText: '', aborted: true });
          return;
        }
        if (code !== 0 && !stdout.trim()) {
          const msg = stderr.trim() || `deepseek-tui exited with code ${code}`;
          try { this.onEvent?.({ type: 'error', message: msg }); } catch {}
          reject(new Error(msg));
          return;
        }
        const finalText = stdout.trim();
        if (finalText) {
          try { this.onEvent?.({ type: 'assistant', text: finalText }); } catch {}
        }
        try { this.onEvent?.({ type: 'done', sessionId: this.sessionId }); } catch {}
        resolve({ sessionId: this.sessionId, finalText });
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

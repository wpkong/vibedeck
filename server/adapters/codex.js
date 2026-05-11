// Placeholder slot for Codex / other future tools. Not wired up yet.
import { spawnSync } from 'node:child_process';
import { AIAdapter } from './base.js';

function detectCodex() {
  if (process.env.WEB_VIBE_CODEX_BIN) return process.env.WEB_VIBE_CODEX_BIN;
  const r = spawnSync('which', ['codex'], { encoding: 'utf8' });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  return null;
}

const CODEX_BIN = detectCodex();

export class CodexAdapter extends AIAdapter {
  static id = 'codex';
  static label = 'Codex (planned)';
  // Reserved slot. Mark unavailable until the adapter is implemented even if
  // the binary is on PATH.
  static available = false;

  async send(_text, { onEvent } = {}) {
    onEvent?.({ type: 'error', message: 'Codex adapter not implemented yet' });
    throw new Error('Codex adapter not implemented yet');
  }
}

export const CODEX_BINARY = CODEX_BIN;

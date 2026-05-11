// Adapter registry. New adapters drop in here and become selectable in the UI.
import { ClaudeAdapter } from './claude.js';
import { CodexAdapter } from './codex.js';
import { DeepSeekAdapter } from './deepseek.js';
import { KimiAdapter } from './kimi.js';

const REGISTRY = [ClaudeAdapter, DeepSeekAdapter, KimiAdapter, CodexAdapter];

export function listAdapters() {
  return REGISTRY.map((cls) => ({
    id: cls.id,
    label: cls.label,
    available: Boolean(cls.available),
  }));
}

export function createAdapter(id, opts) {
  const cls = REGISTRY.find((c) => c.id === id);
  if (!cls) throw new Error(`unknown adapter: ${id}`);
  if (!cls.available) throw new Error(`adapter not available: ${id}`);
  return new cls(opts);
}

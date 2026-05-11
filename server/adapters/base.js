// Adapter base. Each AI tool (Claude Code, Codex, ...) implements this surface.
//
// Lifecycle:
//   - constructor({ projectPath, sessionId? })
//   - setOnEvent(fn)        replace all sinks (single-client backward compat)
//   - addEventSink(fn)      add another sink (multi-client)
//   - removeEventSink(fn)   remove a sink
//   - send(text) -> Promise<{ sessionId, finalText }>
//   - abort() -> void
//
// Events are multicast to all registered sinks via this.onEvent?.(event):
//   { type: 'system', subtype, ... }
//   { type: 'assistant_delta', text }
//   { type: 'assistant', text }
//   { type: 'tool_use', name, input }
//   { type: 'tool_result', name, output, isError }
//   { type: 'error', message }
//   { type: 'done', sessionId }
export class AIAdapter {
  static id = 'base';
  static label = 'Base';
  static available = false;

  constructor({ projectPath, sessionId } = {}) {
    this.projectPath = projectPath;
    this.sessionId = sessionId || null;
    this._sinks = new Set();
    this.busy = false;
  }

  get onEvent() {
    if (this._sinks.size === 0) return null;
    return (evt) => {
      for (const sink of this._sinks) {
        try { sink(evt); } catch {}
      }
    };
  }

  // Backward compat: replace all sinks with a single one.
  setOnEvent(fn) {
    this._sinks.clear();
    if (fn) this._sinks.add(fn);
  }

  addEventSink(fn) {
    this._sinks.add(fn);
  }

  removeEventSink(fn) {
    this._sinks.delete(fn);
  }

  // Send a single user message. Implementations must call `this.onEvent?.(evt)`
  // with the event types listed above and resolve when the turn is complete.
  async send(_text) {
    throw new Error('not implemented');
  }

  abort() {}
}

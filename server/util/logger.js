// Structured file logger for VibeDeck.
// Writes to ~/.vibedeck/logs/YYYY-MM-DD.log with millisecond timestamps.
// Lightweight: fs.appendFileSync with buffering to avoid blocking every call.
import { appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const LOG_DIR = join(homedir(), '.vibedeck', 'logs');

let _buffer = '';
let _bufferSize = 0;
const BUFFER_LIMIT = 16 * 1024; // flush every 16KB
let _lastDate = '';

function _logFilePath() {
  const d = new Date();
  const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { path: join(LOG_DIR, `${dateStr}.log`), dateStr };
}

function _ensureDir() {
  if (!existsSync(LOG_DIR)) {
    try { mkdirSync(LOG_DIR, { recursive: true }); } catch {}
  }
}

function _flush(force = false) {
  if (_bufferSize === 0) return;
  if (!force && _bufferSize < BUFFER_LIMIT) return;
  _ensureDir();
  const { path, dateStr } = _logFilePath();
  if (_lastDate && _lastDate !== dateStr) {
    // Date rolled over while buffer was holding data — write old buffer to old file,
    // then reset and let next flush go to new file. Simplification: just append to
    // new file; day-boundary straddling a single buffer is rare enough.
  }
  _lastDate = dateStr;
  try {
    appendFileSync(path, _buffer, 'utf8');
  } catch (err) {
    // If we can't write, emit to stderr once per flush so we don't spam.
    if (_bufferSize > 0) {
      process.stderr.write(`[vibe-logger] failed to write log: ${err.message}\n`);
    }
  }
  _buffer = '';
  _bufferSize = 0;
}

function _ts() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

/** Write a structured log line. Level: DEBUG | INFO | WARN | ERROR. */
export function log(level, component, message, meta = null) {
  const line = JSON.stringify({
    time: _ts(),
    level: String(level).toUpperCase(),
    component: String(component),
    msg: String(message),
    ...(meta && typeof meta === 'object' ? meta : {}),
  });
  _buffer += line + '\n';
  _bufferSize += line.length + 1;
  _flush();
}

/** Convenience helpers. */
export function debug(component, message, meta) { log('DEBUG', component, message, meta); }
export function info(component, message, meta) { log('INFO', component, message, meta); }
export function warn(component, message, meta) { log('WARN', component, message, meta); }
export function error(component, message, meta) { log('ERROR', component, message, meta); }

/** Force flush pending buffered logs to disk. Call on graceful shutdown. */
export function flushLogs() {
  _flush(true);
}

// Periodic flush every 5s so crashes don't lose too much.
setInterval(() => _flush(true), 5000).unref?.();

// Also flush on exit signals.
['SIGINT', 'SIGTERM', 'exit'].forEach((sig) => {
  process.once(sig, () => _flush(true));
});

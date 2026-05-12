// Read Claude Code session history out of ~/.claude/projects/<encoded-cwd>/<session>.jsonl
//
// GET /api/projects/:id/history?session=<sid>&before=<n>&limit=<n>
//   - default session = most recent jsonl in the project's sessions dir
//   - returns messages in their original order, paginated by index from the end
//   - { sessionId, total, start, end, messages, sessions[] }
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { getProject } from '../config.js';
import { findTaskBySessionId } from '../tasks/manager.js';

const router = express.Router({ mergeParams: true });

function sessionsDir(cwd) {
  const encoded = cwd.replace(/\//g, '-');
  return path.join(os.homedir(), '.claude', 'projects', encoded);
}

async function listSessions(cwd) {
  const dir = sessionsDir(cwd);
  if (!fs.existsSync(dir)) return [];
  const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.jsonl'));
  const out = [];
  for (const f of files) {
    try {
      const st = await fsp.stat(path.join(dir, f));
      out.push({
        id: f.slice(0, -'.jsonl'.length),
        file: path.join(dir, f),
        mtime: st.mtimeMs,
        size: st.size,
      });
    } catch {}
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

// Quick title scan: reads only the first 64 KB of each jsonl to extract
// the ai-title or first user message. Avoids reading multi-MB files in full
// just for the session list view.
// Returns { title, firstTs } — messageCount and lastTs are left null because
// scanning the whole file for them is too expensive at list time.
const META_SCAN_BYTES = 64 * 1024; // 64 KB

async function scanSessionMeta(file) {
  const out = { title: null, firstUser: null, firstTs: null };
  try {
    const fd = await fsp.open(file, 'r');
    const buf = Buffer.alloc(META_SCAN_BYTES);
    const { bytesRead } = await fd.read(buf, 0, META_SCAN_BYTES, 0);
    await fd.close();

    const chunk = buf.toString('utf8', 0, bytesRead);
    const lines = chunk.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.timestamp && !out.firstTs) {
        out.firstTs = o.timestamp;
      }
      if (o.type === 'ai-title' && typeof o.title === 'string' && !out.title) {
        out.title = o.title;
      }
      if (o.type === 'user' && o.message && !out.firstUser) {
        const c = o.message.content;
        if (typeof c === 'string') out.firstUser = stripIdeTags(c);
        else if (Array.isArray(c)) {
          const t = c.filter((b) => b && b.type === 'text').map((b) => stripIdeTags(b.text || '')).join('');
          if (t) out.firstUser = t;
        }
      }
      // Stop once we have both title and firstTs — the rest is irrelevant for
      // the session list.
      if (out.title && out.firstTs) break;
    }
  } catch {}
  if (!out.title && out.firstUser) {
    out.title = out.firstUser.slice(0, 60).replace(/\s+/g, ' ').trim();
  }
  if (!out.title) out.title = '(空对话)';
  return out;
}

async function readSession(file) {
  const rl = readline.createInterface({
    input: fs.createReadStream(file),
    crlfDelay: Infinity,
  });
  const events = [];
  for await (const line of rl) {
    if (!line.trim()) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    const out = convertEvent(obj);
    if (out) {
      if (Array.isArray(out)) events.push(...out);
      else events.push(out);
    }
  }
  return injectTurnEnds(events);
}

// Reconstruct turn boundaries for historic replay. JSONL files don't store the
// `result` event that drives turn_end live, so we infer boundaries from the
// stream itself: a real user text message starts a new turn, and the file's
// last turn ends at EOF.
function injectTurnEnds(events) {
  const out = [];
  let pendingContent = false;
  for (const evt of events) {
    if (evt.type === 'user') {
      if (pendingContent) out.push({ type: 'turn_end', ts: evt.ts });
      out.push(evt);
      pendingContent = false;
    } else {
      out.push(evt);
      // ai_title is a sidecar event, not turn content. Tool results / assistant
      // text / thinking / edits all count as actual turn content.
      if (evt.type !== 'ai_title') pendingContent = true;
    }
  }
  if (pendingContent) out.push({ type: 'turn_end' });
  return out;
}

// Strip injected XML tags from user messages (e.g. <ide_selection>, <turn_meta>).
function stripIdeTags(text) {
  if (!text || typeof text !== 'string') return text;
  // Paired tags: <ide_xxx>...</ide_xxx>, <turn_meta>...</turn_meta>
  let out = text.replace(/<(?:ide_\w+|turn_meta)[^>]*>[\s\S]*?<\/(?:ide_\w+|turn_meta)>/gi, '');
  // Self-closing: <xxx />
  out = out.replace(/<(?:ide_\w+|turn_meta)[^>]*\/>/gi, '');
  // Unclosed fragments
  out = out.replace(/<(?:ide_\w+|turn_meta)[^>]*>/gi, '');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

// Map raw jsonl entries into the chat event shape the WebSocket also uses.
function convertEvent(o) {
  const ts = o.timestamp;
  if (o.type === 'ai-title' && typeof o.title === 'string') {
    return { type: 'ai_title', title: o.title, ts };
  }
  // attachment: todo_reminder / edited_text_file
  if (o.type === 'attachment' && o.attachment) {
    const a = o.attachment;
    if (a.type === 'todo_reminder' && Array.isArray(a.content)) {
      return { type: 'todo_list', items: a.content, ts };
    }
    if (a.type === 'edited_text_file' && a.filename) {
      return { type: 'edit_file', filename: a.filename, snippet: a.snippet || null, diff: a.diff || null, ts };
    }
  }
  if (o.type === 'user' && o.message) {
    const c = o.message.content;
    if (typeof c === 'string') return { type: 'user', text: stripIdeTags(c), ts };
    if (Array.isArray(c)) {
      const out = [];
      const text = c.filter((b) => b && b.type === 'text').map((b) => stripIdeTags(b.text || '')).join('');
      if (text) out.push({ type: 'user', text, ts });
      for (const b of c) {
        if (b && b.type === 'tool_result') {
          out.push({
            type: 'tool_result',
            toolUseId: b.tool_use_id,
            output: typeof b.content === 'string' ? b.content : extractText(b.content),
            isError: !!b.is_error,
            ts,
          });
        }
      }
      return out.length ? out : null;
    }
  }
  if (o.type === 'assistant' && o.message) {
    const c = o.message.content;
    if (Array.isArray(c)) {
      const out = [];
      for (const b of c) {
        if (!b) continue;
        if (b.type === 'text' && b.text) out.push({ type: 'assistant', text: b.text, ts });
        else if (b.type === 'thinking' && b.thinking) out.push({ type: 'thinking', text: b.thinking, ts });
        else if (b.type === 'tool_use') out.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input, ts });
      }
      return out.length ? out : null;
    }
  }
  return null;
}

// Kimi sessions stored in ~/.kimi/sessions/<md5(cwd)>/<uuid>/
// Each session dir contains state.json (metadata) and wire.jsonl (messages).
function kimiSessionsDir(cwd) {
  const hash = crypto.createHash('md5').update(cwd).digest('hex');
  return path.join(os.homedir(), '.kimi', 'sessions', hash);
}

async function listKimiSessions(cwd) {
  const dir = kimiSessionsDir(cwd);
  if (!fs.existsSync(dir)) return [];
  const entries = (await fsp.readdir(dir)).filter((f) => {
    // Session dirs are UUIDs (with hyphens). Skip non-dir entries.
    const fp = path.join(dir, f);
    try { return fs.statSync(fp).isDirectory(); } catch { return false; }
  });
  const out = [];
  for (const id of entries) {
    const sessionDir = path.join(dir, id);
    try {
      // Title from state.json; mtime from wire.jsonl (or state.json fallback)
      const statePath = path.join(sessionDir, 'state.json');
      let title = null;
      if (fs.existsSync(statePath)) {
        const stateRaw = await fsp.readFile(statePath, 'utf8');
        const state = JSON.parse(stateRaw);
        title = state.custom_title || null;
      }
      // Get mtime from wire.jsonl if present, else state.json
      let mtime = 0;
      const wirePath = path.join(sessionDir, 'wire.jsonl');
      if (fs.existsSync(wirePath)) {
        const st = await fsp.stat(wirePath);
        mtime = st.mtimeMs;
      } else if (fs.existsSync(statePath)) {
        const st = await fsp.stat(statePath);
        mtime = st.mtimeMs;
      }
      // Count wire lines as a rough message-count proxy
      let size = 0;
      if (fs.existsSync(wirePath)) {
        const st = await fsp.stat(wirePath);
        size = st.size;
      }
      if (!title) {
        // Fallback: scan first user message from wire.jsonl
        title = await scanKimiFirstUser(wirePath);
      }
      if (!title) title = '(空对话)';
      out.push({ id, adapter: 'kimi', title, mtime, size });
    } catch { /* skip broken dirs */ }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

async function scanKimiFirstUser(wirePath) {
  if (!fs.existsSync(wirePath)) return null;
  try {
    const fd = await fsp.open(wirePath, 'r');
    const buf = Buffer.alloc(8 * 1024);
    const { bytesRead } = await fd.read(buf, 0, buf.length, 0);
    await fd.close();
    const chunk = buf.toString('utf8', 0, bytesRead);
    const lines = chunk.split('\n');
    for (const line of lines) {
      if (!line) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.message?.type === 'TurnBegin' && o.message.payload?.user_input) {
        return stripIdeTags(o.message.payload.user_input).slice(0, 60).replace(/\s+/g, ' ').trim();
      }
    }
  } catch {}
  return null;
}

async function readKimiSession(baseDir, sessionId) {
  const sessionDir = path.join(baseDir, sessionId);
  const wirePath = path.join(sessionDir, 'wire.jsonl');
  if (!fs.existsSync(wirePath)) return [];
  const events = [];
  const rl = readline.createInterface({
    input: fs.createReadStream(wirePath),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    const out = convertKimiEvent(obj);
    if (out) {
      if (Array.isArray(out)) events.push(...out);
      else events.push(out);
    }
  }
  return injectTurnEnds(events);
}

function convertKimiEvent(o) {
  const ts = o.timestamp;
  const m = o.message;
  if (!m) return null;
  switch (m.type) {
    case 'TurnBegin': {
      const input = m.payload?.user_input;
      if (input) return { type: 'user', text: stripIdeTags(input), ts };
      return null;
    }
    case 'ContentPart': {
      const p = m.payload;
      if (!p) return null;
      if (p.type === 'text' && p.text) {
        return { type: 'assistant', text: p.text, ts };
      }
      if (p.type === 'think' && p.think) {
        return { type: 'thinking', text: p.think, ts };
      }
      return null;
    }
    case 'ToolCall': {
      const p = m.payload;
      if (p?.type === 'function' && p.function) {
        let input;
        try {
          input = JSON.parse(p.function.arguments);
        } catch {
          input = p.function.arguments;
        }
        return { type: 'tool_use', id: p.id, name: p.function.name, input, ts };
      }
      return null;
    }
    case 'ToolResult': {
      const p = m.payload;
      if (p) {
        const rv = p.return_value || {};
        return {
          type: 'tool_result',
          toolUseId: p.tool_call_id,
          output: rv.output || rv.message || '',
          isError: !!rv.is_error,
          ts,
        };
      }
      return null;
    }
    default:
      return null;
  }
}

// Read DeepSeek-TUI session (JSON format: { messages: [{role, content}] })
// Content can be string or array of [{type:'text', text:'...'}]
function extractDeepSeekText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && b.type === 'text' && b.text)
      .map((b) => stripIdeTags(b.text))
      .join('')
      .trim();
  }
  return '';
}

async function readDeepSeekSession(file) {
  let data;
  try {
    const raw = await fsp.readFile(file, 'utf8');
    data = JSON.parse(raw);
  } catch { return []; }
  const messages = data.messages || [];
  const events = [];
  for (const m of messages) {
    const role = m.role;
    const text = extractDeepSeekText(m.content);
    if (!text) continue;
    if (role === 'user') {
      events.push({ type: 'user', text });
    } else if (role === 'assistant') {
      events.push({ type: 'assistant', text });
    }
  }
  return injectTurnEnds(events);
}

function extractText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === 'string' ? c : c.text || '')).join('');
  return JSON.stringify(content);
}

// DeepSeek-TUI sessions stored in ~/.deepseek/sessions/*.json
function deepSeekSessionsDir() {
  return path.join(os.homedir(), '.deepseek', 'sessions');
}

async function listDeepSeekSessions(cwd) {
  const dir = deepSeekSessionsDir();
  if (!fs.existsSync(dir)) return [];
  const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    const fp = path.join(dir, f);
    try {
      const raw = await fsp.readFile(fp, 'utf8');
      const data = JSON.parse(raw);
      const meta = data.metadata || {};
      // Filter by workspace matching the project path
      if (meta.workspace !== cwd) continue;
      const st = await fsp.stat(fp);

      // Extract title: use metadata.title unless it's a placeholder
      let title = meta.title || null;
      if (!title || title.startsWith('<')) {
        // Fall back to user messages — search from end for most recent non-empty
        const msgs = data.messages || [];
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i].role !== 'user') continue;
          const t = extractDeepSeekText(msgs[i].content);
          if (t) { title = t.slice(0, 60).replace(/\s+/g, ' ').trim(); break; }
        }
      }
      if (!title) title = '(空对话)';

      out.push({
        id: meta.id || f.slice(0, -'.json'.length),
        file: fp,
        adapter: 'deepseek',
        mtime: st.mtimeMs,
        size: st.size,
        title,
        messageCount: meta.message_count || null,
        firstTs: meta.created_at || null,
      });
    } catch { /* skip broken files */ }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

router.get('/sessions', async (req, res) => {
  const proj = getProject(req.params.id);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  if (!fs.existsSync(proj.path)) return res.status(410).json({ error: 'project path is gone' });
  try {
    // Claude sessions
    const claudeSessions = await listSessions(proj.path);
    const out = [];
    for (const s of claudeSessions) {
      const meta = await scanSessionMeta(s.file);
      const linked = findTaskBySessionId(proj.id, 'claude', s.id);
      out.push({
        id: s.id,
        adapter: 'claude',
        title: meta.title,
        messageCount: null,
        firstTs: meta.firstTs,
        lastTs: s.mtime,
        mtime: s.mtime,
        size: s.size,
        taskId: linked?.id || null,
      });
    }
    // DeepSeek sessions
    const dsSessions = await listDeepSeekSessions(proj.path);
    for (const s of dsSessions) {
      const linked = findTaskBySessionId(proj.id, s.adapter, s.id);
      out.push({
        id: s.id,
        adapter: s.adapter,
        title: s.title,
        messageCount: s.messageCount,
        firstTs: s.firstTs,
        lastTs: s.mtime,
        mtime: s.mtime,
        size: s.size,
        taskId: linked?.id || null,
      });
    }
    // Kimi sessions
    const kimiSessions = await listKimiSessions(proj.path);
    for (const s of kimiSessions) {
      const linked = findTaskBySessionId(proj.id, s.adapter, s.id);
      out.push({
        id: s.id,
        adapter: s.adapter,
        title: s.title,
        messageCount: null,
        firstTs: null,
        lastTs: s.mtime,
        mtime: s.mtime,
        size: s.size,
        taskId: linked?.id || null,
      });
    }
    // Sort by mtime descending
    out.sort((a, b) => b.mtime - a.mtime);
    res.json({ sessions: out });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/history', async (req, res) => {
  const proj = getProject(req.params.id);
  if (!proj) return res.status(404).json({ error: 'project not found' });
  if (!fs.existsSync(proj.path)) return res.status(410).json({ error: 'project path is gone' });

  try {
    const claudeSessions = await listSessions(proj.path);
    const dsSessions = await listDeepSeekSessions(proj.path);
    const kimiSessions = await listKimiSessions(proj.path);
    // Merge all adapters
    const all = [
      ...claudeSessions.map((s) => ({ ...s, adapter: 'claude' })),
      ...dsSessions,
      ...kimiSessions,
    ].sort((a, b) => b.mtime - a.mtime);

    if (!all.length) {
      return res.json({ sessionId: null, total: 0, start: 0, end: 0, messages: [], sessions: [] });
    }
    const sid = String(req.query.session || all[0].id);
    const session = all.find((s) => s.id === sid) || all[0];

    let events;
    if (session.adapter === 'deepseek') {
      events = await readDeepSeekSession(session.file);
    } else if (session.adapter === 'kimi') {
      events = await readKimiSession(kimiSessionsDir(proj.path), session.id);
    } else {
      events = await readSession(session.file);
    }

    // If this session is currently bound to a busy hot task, the turn is still
    // ongoing — strip the synthesized trailing turn_end so the frontend doesn't
    // render a premature "本轮结束" while new events are still streaming in.
    const linkedTask = findTaskBySessionId(proj.id, session.adapter, session.id);
    if (linkedTask?.busy && events.length && events[events.length - 1].type === 'turn_end') {
      events.pop();
    }

    const total = events.length;
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
    const before = req.query.before != null ? Math.max(0, Math.min(total, Number(req.query.before))) : total;
    const start = Math.max(0, before - limit);
    const messages = events.slice(start, before);

    res.json({
      sessionId: session.id,
      adapter: session.adapter || 'claude',
      total,
      start,
      end: before,
      messages,
      sessions: all.map((s) => ({ id: s.id, adapter: s.adapter, mtime: s.mtime, size: s.size })),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;

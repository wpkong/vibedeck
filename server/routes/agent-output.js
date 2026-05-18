// Read output from a sub-agent (launched via the Agent tool).
//
// GET /api/agent-output?file=<absPath>&after=<lineIndex>
//   - file: absolute path to the agent's output JSONL file
//   - after: optional line index to fetch only new lines (for polling)
//
// Returns { lines: [...], lineCount, eof }.
// Each line object has { type, ... } in the frontend event format.
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import readline from 'node:readline';
import path from 'node:path';

const router = express.Router();

function stripIdeTags(text) {
  if (!text || typeof text !== 'string') return text;
  let out = text.replace(/<(?:ide_\w+|turn_meta)[^>]*>[\s\S]*?<\/(?:ide_\w+|turn_meta)>/gi, '');
  out = out.replace(/<(?:ide_\w+|turn_meta)[^>]*\/>/gi, '');
  out = out.replace(/<(?:ide_\w+|turn_meta)[^>]*>/gi, '');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

function extractText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === 'string' ? c : c.text || '')).join('');
  return JSON.stringify(content);
}

// Convert a raw JSONL line into frontend-compatible event(s).
// Same logic as history.js convertEvent but also handles stream_event for live-like rendering.
function convertLine(o) {
  const ts = o.timestamp;

  // system event
  if (o.type === 'system') {
    return { type: 'system', text: o.subtype || 'system', ts };
  }

  // ai-title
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
      return { type: 'edit_file', filename: a.filename, snippet: a.snippet || null, diff: null, ts };
    }
  }

  // user message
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
            output: extractText(b.content),
            isError: !!b.is_error,
            ts,
          });
        }
      }
      return out.length ? out : null;
    }
  }

  // assistant message
  if (o.type === 'assistant' && o.message) {
    const c = o.message.content;
    if (Array.isArray(c)) {
      const out = [];
      for (const b of c) {
        if (!b) continue;
        if (b.type === 'text' && b.text) out.push({ type: 'assistant', text: b.text, ts });
        else if (b.type === 'thinking' && b.thinking) out.push({ type: 'thinking', text: b.thinking, ts });
        else if (b.type === 'tool_use') {
          if (b.name === 'Agent') {
            // Sub-agent within sub-agent: emit a simplified info event.
            out.push({
              type: 'system',
              text: `Agent 工具调用: ${b.name} — ${b.input?.description || ''}`,
              ts,
            });
          } else {
            out.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input, ts });
          }
        }
      }
      return out.length ? out : null;
    }
  }

  // result
  if (o.type === 'result') {
    const out = {
      type: 'turn_end',
      durationMs: o.duration_ms,
      costUsd: o.total_cost_usd,
      isError: Boolean(o.is_error),
      ts,
    };
    return out;
  }

  return null;
}

async function readAgentOutput(filePath, afterLine) {
  if (!fs.existsSync(filePath)) return { lines: [], lineCount: 0, eof: true };

  const lines = [];
  let lineIdx = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath),
    crlfDelay: Infinity,
  });

  for await (const raw of rl) {
    if (lineIdx < afterLine) { lineIdx++; continue; }

    const line = raw.trim();
    if (!line) { lineIdx++; continue; }

    let obj;
    try { obj = JSON.parse(line); } catch { lineIdx++; continue; }

    const converted = convertLine(obj);
    if (converted) {
      if (Array.isArray(converted)) {
        for (const evt of converted) {
          lines.push({ ...evt, _lineIdx });
        }
      } else {
        lines.push({ ...converted, _lineIdx });
      }
    }
    lineIdx++;
  }

  // Check if file is still growing (agent hasn't written a "result" line yet)
  const eof = lines.some((l) => l.type === 'turn_end');

  return { lines, lineCount: lineIdx, eof };
}

// Simple path validation: only allow files under /tmp/ or ~/.claude/
function isValidAgentOutput(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  const resolved = path.resolve(filePath);
  // Must be an absolute path
  if (resolved !== filePath) return false;
  // Allow /tmp/ and home directory paths
  if (resolved.startsWith('/tmp/')) return true;
  if (resolved.startsWith('/private/tmp/')) return true;
  // Also allow within ~/.claude/ (Claude's own agent outputs)
  if (resolved.includes('/.claude/') || resolved.includes('/claude-')) return true;
  return false;
}

router.get('/agent-output', async (req, res) => {
  const filePath = req.query.file;
  const afterLine = Math.max(0, parseInt(req.query.after) || 0);

  if (!filePath) {
    return res.status(400).json({ error: 'missing file parameter' });
  }

  if (!isValidAgentOutput(filePath)) {
    return res.status(403).json({ error: 'invalid file path' });
  }

  try {
    const result = await readAgentOutput(filePath, afterLine);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;

import { Router } from 'express';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const LOG_DIR = join(homedir(), '.vibedeck', 'logs');
const router = Router();

router.get('/', (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const limit = Math.min(parseInt(req.query.limit, 10) || 500, 2000);
  const filePath = join(LOG_DIR, `${date}.log`);
  if (!existsSync(filePath)) {
    return res.json({ lines: [], date, total: 0 });
  }
  const content = readFileSync(filePath, 'utf8');
  const all = content.trim().split('\n').filter(Boolean);
  // Return the most recent `limit` lines in reverse chronological order
  const lines = all.slice(-limit).reverse().map((l) => {
    try { return JSON.parse(l); } catch { return { raw: l }; }
  });
  res.json({ lines, date, total: all.length });
});

export default router;

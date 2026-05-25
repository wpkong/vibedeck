// Theme discovery — scans public/themes/ for .js files and extracts metadata.
import { Router } from 'express';
import { readdirSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = new URL('.', import.meta.url).pathname;
const THEMES_DIR = join(__dirname, '..', '..', 'public', 'themes');

const router = Router();

// GET /api/themes — list available theme files.
// Returns [{ id, name, file }] for each .js file found on disk.
router.get('/', (_req, res) => {
  try {
    const entries = readdirSync(THEMES_DIR, { withFileTypes: true });
    const themes = [];
    for (const ent of entries) {
      if (!ent.isFile() || extname(ent.name) !== '.js') continue;
      const id = ent.name.replace(/\.js$/, '');
      const filePath = join(THEMES_DIR, ent.name);
      const content = readFileSync(filePath, 'utf8');
      // Extract the `name` field from the default export.
      const nameMatch = content.match(/name\s*:\s*"([^"]+)"/) ||
                        content.match(/name\s*:\s*'([^']+)'/) ||
                        content.match(/"name"\s*:\s*"([^"]+)"/);
      const name = nameMatch ? nameMatch[1] : id;
      themes.push({ id, name, file: ent.name });
    }
    // Sort: default first, then alphabetical.
    themes.sort((a, b) => {
      if (a.id === 'default') return -1;
      if (b.id === 'default') return 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
    res.json(themes);
  } catch (err) {
    console.error('[vibe] /api/themes error:', err.message);
    res.status(500).json({ error: 'Failed to list themes' });
  }
});

export default router;

// Config: persisted to ~/.vibedeck/config.json
// Holds the registered projects and adapter preferences.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const CONFIG_DIR = path.join(os.homedir(), '.vibedeck');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

// Migrate old config dir from the previous project name.
const OLD_CONFIG_DIR = path.join(os.homedir(), '.web-vibe');
if (fs.existsSync(OLD_CONFIG_DIR) && !fs.existsSync(CONFIG_DIR)) {
  try {
    fs.renameSync(OLD_CONFIG_DIR, CONFIG_DIR);
    console.log('[vibe] migrated config from ~/.web-vibe to ~/.vibedeck');
  } catch (e) {
    console.error('[vibe] failed to migrate config dir:', e.message);
  }
}

const DEFAULT_CONFIG = {
  projects: [],
  defaultAdapter: 'claude',
  defaultPermissionMode: 'acceptEdits',
  port: 5174,
};

function ensureDir() {
  if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

export function loadConfig() {
  ensureDir();
  if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2));
    return { ...DEFAULT_CONFIG };
  }
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(cfg) {
  ensureDir();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}

export function addProject(p) {
  const cfg = loadConfig();
  const abs = path.resolve(p.path);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw new Error(`Path is not a directory: ${abs}`);
  }
  if (cfg.projects.some((x) => x.path === abs)) {
    return cfg.projects.find((x) => x.path === abs);
  }
  const project = {
    id: crypto.createHash('sha1').update(abs).digest('hex').slice(0, 16),
    name: p.name || path.basename(abs),
    path: abs,
    adapter: p.adapter || cfg.defaultAdapter,
    permissionMode: p.permissionMode || cfg.defaultPermissionMode || 'acceptEdits',
  };
  cfg.projects.push(project);
  saveConfig(cfg);
  return project;
}

export function removeProject(id) {
  const cfg = loadConfig();
  const before = cfg.projects.length;
  cfg.projects = cfg.projects.filter((p) => p.id !== id);
  saveConfig(cfg);
  return before !== cfg.projects.length;
}

export function getProject(id) {
  return loadConfig().projects.find((p) => p.id === id);
}

export function updateProject(id, patch) {
  const cfg = loadConfig();
  const idx = cfg.projects.findIndex((p) => p.id === id);
  if (idx === -1) return null;
  cfg.projects[idx] = { ...cfg.projects[idx], ...patch, id, path: cfg.projects[idx].path };
  saveConfig(cfg);
  return cfg.projects[idx];
}

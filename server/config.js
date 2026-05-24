// Config: persisted to ~/.vibedeck/config.json
// Holds the registered projects and adapter preferences.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const CONFIG_DIR = path.join(os.homedir(), '.vibedeck');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

// Migrate leftover config from the previous project name (~/.web-vibe).
// File-level so a partial migration (one file moved, another left behind by
// a stale writer) can finish itself on the next start. We never overwrite an
// existing new file — conflicts are renamed to `.bak.<ts>` for manual review.
const OLD_CONFIG_DIR = path.join(os.homedir(), '.web-vibe');
const OLD_CONFIG_FILE = path.join(OLD_CONFIG_DIR, 'config.json');
if (fs.existsSync(OLD_CONFIG_FILE)) {
  try {
    if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
    if (!fs.existsSync(CONFIG_FILE)) {
      fs.renameSync(OLD_CONFIG_FILE, CONFIG_FILE);
      console.log('[vibe] migrated config.json from ~/.web-vibe to ~/.vibedeck');
    } else {
      const stamped = `${OLD_CONFIG_FILE}.bak.${Date.now()}`;
      fs.renameSync(OLD_CONFIG_FILE, stamped);
      console.log(`[vibe] kept ~/.vibedeck/config.json; old file moved to ${stamped}`);
    }
  } catch (e) {
    console.error('[vibe] failed to migrate config.json:', e.message);
  }
}
// Drop the old dir if there's nothing left in it.
if (fs.existsSync(OLD_CONFIG_DIR)) {
  try {
    const remaining = fs.readdirSync(OLD_CONFIG_DIR);
    if (remaining.length === 0) {
      fs.rmdirSync(OLD_CONFIG_DIR);
      console.log('[vibe] removed empty ~/.web-vibe');
    }
  } catch {
    // best effort
  }
}

const DEFAULT_CONFIG = {
  projects: [],
  defaultAdapter: 'claude',
  defaultPermissionMode: 'acceptEdits',
  port: 5174,
  envPresets: {},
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

// Environment variable presets
export function getEnvPresets() {
  return loadConfig().envPresets || {};
}

export function upsertEnvPreset(id, { name, vars }) {
  if (!id || !name) throw new Error('id and name are required');
  const cfg = loadConfig();
  if (!cfg.envPresets) cfg.envPresets = {};
  cfg.envPresets[id] = { name, vars: vars || {} };
  saveConfig(cfg);
  return cfg.envPresets[id];
}

export function deleteEnvPreset(id) {
  const cfg = loadConfig();
  if (!cfg.envPresets || !cfg.envPresets[id]) return false;
  delete cfg.envPresets[id];
  saveConfig(cfg);
  return true;
}

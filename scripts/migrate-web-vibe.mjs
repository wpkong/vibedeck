#!/usr/bin/env node
// One-shot migration helper.
//
// Combines leftover ~/.web-vibe/tasks.json into ~/.vibedeck/tasks.json,
// de-duplicating tasks by id (preferring whichever has the newer
// lastActiveAt). The old ~/.web-vibe directory is removed once empty.
//
// Usage:  node scripts/migrate-web-vibe.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const OLD_DIR = path.join(HOME, '.web-vibe');
const NEW_DIR = path.join(HOME, '.vibedeck');
const OLD_TASKS = path.join(OLD_DIR, 'tasks.json');
const NEW_TASKS = path.join(NEW_DIR, 'tasks.json');
const OLD_CONFIG = path.join(OLD_DIR, 'config.json');
const NEW_CONFIG = path.join(NEW_DIR, 'config.json');

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch { return null; }
}

function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, p);
}

function backup(p) {
  const dst = `${p}.bak.${Date.now()}`;
  fs.copyFileSync(p, dst);
  return dst;
}

function mergeTasks(oldArr, newArr) {
  const merged = new Map();
  for (const t of newArr || []) {
    if (t && t.id) merged.set(t.id, t);
  }
  let added = 0;
  let kept = 0;
  for (const t of oldArr || []) {
    if (!t || !t.id) continue;
    const existing = merged.get(t.id);
    if (!existing) {
      merged.set(t.id, t);
      added++;
    } else {
      const oldTs = Number(t.lastActiveAt || t.createdAt || 0);
      const newTs = Number(existing.lastActiveAt || existing.createdAt || 0);
      if (oldTs > newTs) {
        merged.set(t.id, t);
        kept++;
      }
    }
  }
  return { merged: Array.from(merged.values()), added, replaced: kept };
}

console.log('--- vibedeck migration ---');
console.log('OLD:', OLD_DIR);
console.log('NEW:', NEW_DIR);

let dirty = false;

// ---- tasks.json ----
if (fs.existsSync(OLD_TASKS)) {
  console.log('\n[tasks.json]');
  const oldData = readJson(OLD_TASKS);
  if (!oldData || !Array.isArray(oldData.tasks)) {
    console.log('  old tasks.json is empty/invalid, skipping merge');
  } else if (!fs.existsSync(NEW_TASKS)) {
    fs.mkdirSync(NEW_DIR, { recursive: true });
    fs.renameSync(OLD_TASKS, NEW_TASKS);
    console.log(`  moved ${oldData.tasks.length} task(s) → new location`);
    dirty = true;
  } else {
    const newData = readJson(NEW_TASKS) || { tasks: [] };
    const oldTasks = oldData.tasks;
    const newTasks = Array.isArray(newData.tasks) ? newData.tasks : [];
    const { merged, added, replaced } = mergeTasks(oldTasks, newTasks);
    const backupPath = backup(NEW_TASKS);
    writeJson(NEW_TASKS, { tasks: merged });
    fs.unlinkSync(OLD_TASKS);
    console.log(`  merged: ${oldTasks.length} old × ${newTasks.length} new → ${merged.length} total`);
    console.log(`           +${added} unique from old, ${replaced} replaced by newer old version`);
    console.log(`  backup of pre-merge new file: ${backupPath}`);
    dirty = true;
  }
} else {
  console.log('\n[tasks.json] no old file, nothing to migrate');
}

// ---- config.json ----
if (fs.existsSync(OLD_CONFIG)) {
  console.log('\n[config.json]');
  if (!fs.existsSync(NEW_CONFIG)) {
    fs.mkdirSync(NEW_DIR, { recursive: true });
    fs.renameSync(OLD_CONFIG, NEW_CONFIG);
    console.log('  moved → new location');
    dirty = true;
  } else {
    const stamped = `${OLD_CONFIG}.bak.${Date.now()}`;
    fs.renameSync(OLD_CONFIG, stamped);
    console.log(`  new config already exists; renamed old to ${stamped} (manual review)`);
    dirty = true;
  }
} else {
  console.log('\n[config.json] no old file');
}

// ---- attempt to remove ~/.web-vibe if empty ----
if (fs.existsSync(OLD_DIR)) {
  try {
    const remaining = fs.readdirSync(OLD_DIR);
    if (remaining.length === 0) {
      fs.rmdirSync(OLD_DIR);
      console.log(`\n[cleanup] removed empty ${OLD_DIR}`);
    } else {
      console.log(`\n[cleanup] ${OLD_DIR} still has files, leaving in place: ${remaining.join(', ')}`);
    }
  } catch (e) {
    console.log(`\n[cleanup] could not inspect/remove ${OLD_DIR}: ${e.message}`);
  }
}

console.log(`\nDone. ${dirty ? 'Filesystem changed.' : 'No changes.'}`);

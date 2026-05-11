#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readPkgVersion() {
  const pkgPath = path.join(__dirname, '..', 'package.json');
  try {
    const raw = fs.readFileSync(pkgPath, 'utf8');
    return JSON.parse(raw).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const VERSION = readPkgVersion();

function showHelp() {
  console.log(`
vibe — VibeDeck server

Usage: vibe [options]

Options:
  -p, --port <number>      Server port (default: 5174)
      --host <address>     Bind address (default: 0.0.0.0)
  -a, --adapter <name>     Default adapter: claude | deepseek | kimi
  -h, --help               Show this help
  -v, --version            Show version

Examples:
  vibe                   # Start on default port
  vibe -p 8080           # Start on port 8080
  vibe --host 127.0.0.1  # Bind to localhost only
`);
}

async function main() {
  let args;
  try {
    args = parseArgs({
      options: {
        port: { type: 'string', short: 'p' },
        host: { type: 'string' },
        adapter: { type: 'string', short: 'a' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
      allowPositionals: false,
    });
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  }

  if (args.values.help) {
    showHelp();
    process.exit(0);
  }

  if (args.values.version) {
    console.log(VERSION);
    process.exit(0);
  }

  const opts = {};

  if (args.values.port) {
    const p = Number(args.values.port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      console.error(`Error: invalid port "${args.values.port}"`);
      process.exit(1);
    }
    opts.port = p;
  }

  if (args.values.host) {
    opts.host = args.values.host;
  }

  if (args.values.adapter) {
    const valid = ['claude', 'deepseek', 'kimi'];
    if (!valid.includes(args.values.adapter)) {
      console.error(`Error: unknown adapter "${args.values.adapter}". Valid: ${valid.join(', ')}`);
      process.exit(1);
    }
    opts.defaultAdapter = args.values.adapter;
  }

  // Resolve server/index.js from package root, regardless of where we're installed
  const serverPath = path.join(__dirname, '..', 'server', 'index.js');
  const { startServer } = await import(serverPath);
  await startServer(opts);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

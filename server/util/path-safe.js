// Path safety helpers shared by file/git routes. Every request must resolve
// to a path inside the configured project — never above its root.
import path from 'node:path';
import os from 'node:os';

// Detect Windows-style absolute paths regardless of the host platform —
// `path.isAbsolute()` on POSIX wouldn't recognize `C:\foo`, so handle it here.
function isAbsolutePath(p) {
  if (!p) return false;
  if (path.isAbsolute(p)) return true;
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');
}

// Normalize a few "absolute-ish" inputs into a real absolute path:
//   /home/user/project/foo  -> as is
//   ~/foo                   -> $HOME/foo
//   ~                       -> $HOME
function expandAbsolute(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function safeJoin(root, rel) {
  const rootResolved = path.resolve(root);
  const expanded = expandAbsolute(rel);
  let abs;
  if (isAbsolutePath(expanded)) {
    // Caller already gave us an absolute path. Accept it as-is so long as the
    // boundary check below confirms it is inside the project. This makes the
    // server forgiving when the frontend forwards absolute paths (e.g. from
    // `Read`/`Write` tool inputs surfaced in the chat UI).
    abs = path.resolve(expanded);
  } else {
    const norm = path.normalize(expanded || '.').replace(/^[/\\]+/, '');
    abs = path.resolve(root, norm);
  }
  if (abs !== rootResolved && !abs.startsWith(rootResolved + path.sep)) {
    throw new Error('path escapes project root');
  }
  return abs;
}

// Always hidden from the tree (huge or noisy). Dotfiles like .gitignore,
// .eslintrc remain visible — users want to see them.
const ALWAYS_HIDDEN = new Set([
  '.git',
  '.DS_Store',
  '.next',
  '.turbo',
  '.cache',
  '.venv',
  '__pycache__',
]);

export function isHidden(name) {
  return ALWAYS_HIDDEN.has(name);
}

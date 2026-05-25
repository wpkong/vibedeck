// vibedeck frontend entry point. Imports all modules to register their
// side-effects (event listeners, initialisation IIFEs) then boots the app.

// One-time migration: old web-vibe: localStorage keys → vibedeck:
(function migrateWebVibeKeys() {
  try {
    if (localStorage.getItem('__vibedeck_migrated')) return;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith('web-vibe:')) {
        const newKey = 'vibedeck:' + key.slice('web-vibe:'.length);
        if (localStorage.getItem(newKey) === null) {
          localStorage.setItem(newKey, localStorage.getItem(key));
        }
        localStorage.removeItem(key);
      }
    }
    localStorage.setItem('__vibedeck_migrated', '1');
  } catch {}
})();

import { initI18n, applyI18n } from './modules/i18n.js';
initI18n();

import './modules/core.js';
import { setActive, setSidePanel } from './modules/ui.js';
import { loadProjects } from './modules/projects.js';
import './modules/files.js';
import './modules/git.js';
import './modules/chat.js';
import './modules/markdown.js';
import './modules/chats.js';
import './modules/persistence.js';
import './modules/plans.js';
import './modules/logs.js';
import './modules/balance.js';
import './modules/themes.js';
import './modules/functions.js';
import './modules/env-presets.js';
import { initTerminal } from './modules/terminal.js';

// Prevent viewport scroll on mobile (iOS Safari ignores overflow:hidden on body).
// Only prevent default when the touch target is NOT inside a scrollable container
// that has room to scroll. This allows chat-log, file-tree, code-view etc. to
// scroll normally while locking the viewport chrome.
document.addEventListener('touchmove', function (e) {
  let el = e.target;
  while (el && el !== document.documentElement) {
    const s = window.getComputedStyle(el);
    const oy = s.overflowY;
    if (oy === 'auto' || oy === 'scroll') {
      // Let the scrollable element handle the event natively.
      return;
    }
    el = el.parentElement;
  }
  e.preventDefault();
}, { passive: false });

// ----------------- boot -----------------
setActive('chat');
setSidePanel('files');
applyI18n();
loadProjects();
initTerminal();

// Logo easter egg
(function initLogoEasterEgg() {
  const logo = document.querySelector('.topbar-logo');
  const egg = document.getElementById('logo-easter-egg');
  if (!logo || !egg) return;
  logo.addEventListener('click', (e) => {
    e.preventDefault();
    if (egg.classList.contains('active')) return;
    egg.classList.add('active');
    setTimeout(() => egg.classList.remove('active'), 1000);
  });
})();

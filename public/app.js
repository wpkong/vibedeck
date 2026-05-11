// VibeDeck frontend entry point. Imports all modules to register their
// side-effects (event listeners, initialisation IIFEs) then boots the app.

import './modules/core.js';
import { setActive, setSidePanel, updateThinkingToggleUI } from './modules/ui.js';
import { loadProjects } from './modules/projects.js';
import './modules/files.js';
import './modules/git.js';
import './modules/chat.js';
import './modules/markdown.js';
import './modules/sessions.js';
import './modules/persistence.js';

// ----------------- boot -----------------
setActive('chat');
setSidePanel('files');
updateThinkingToggleUI();
loadProjects();

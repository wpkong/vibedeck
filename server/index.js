// vibedeck server entry. Express + ws on the same port.
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import projects from './routes/projects.js';
import files from './routes/files.js';
import git from './routes/git.js';
import history from './routes/history.js';
import filesystem from './routes/filesystem.js';
import plans, { taskPlansRouter } from './routes/plans.js';
import deepseek from './routes/deepseek.js';
import kimi from './routes/kimi.js';
import functions from './routes/functions.js';
import envPresets from './routes/env-presets.js';
import agentOutput from './routes/agent-output.js';
import logs from './routes/logs.js';
import proxy, { pathProxyMiddleware, handleLegacyUrlParam, attachProxyWS } from './routes/proxy.js';
import themes from './routes/themes.js';
import { projectsRouter as tasksOnProjects, byIdRouter as tasksById } from './routes/tasks.js';
import { attachChatWS } from './routes/chat.js';
import { attachTerminalWS } from './routes/terminal.js';
import terminalRoutes from './routes/terminals.js';
import { loadConfig, getProject } from './config.js';
import { listAdapters } from './adapters/index.js';
import { setProjectResolver, hydrateFromDisk } from './tasks/manager.js';
import { hydrateTermSessions, setTermProjectResolver } from './terminal/manager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Request timing log — helps diagnose slow endpoints
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const dt = Date.now() - start;
      if (req.path.startsWith('/api/')) {
        const slow = dt > 500 ? ' ⚠ SLOW' : '';
        console.log(`[vibe] ${res.statusCode} ${req.method} ${req.originalUrl}  ${dt}ms${slow}`);
      }
    });
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, adapters: listAdapters() });
  });

  app.use('/api/projects', projects);
  app.use('/api/projects/:id/files', files);
  app.use('/api/projects/:id/git', git);
  app.use('/api/projects/:id', history);
  app.use('/api/projects/:id', tasksOnProjects);
  app.use('/api/tasks', tasksById);
  app.use('/api/tasks', taskPlansRouter);
  app.use('/api/fs', filesystem);
  app.use('/api/env-presets', envPresets);
  app.use('/api/plans', plans);
  app.use('/api/deepseek', deepseek);
  app.use('/api/kimi', kimi);
  app.use('/api/projects/:id/functions', functions);
  app.use('/api/logs', logs);
app.use('/api/themes', themes);
  app.use(terminalRoutes);
  app.use('/api', agentOutput);

  // URL proxy
  //   /p/<encoded-url>  — path-based (middleware, all methods, primary scheme)
  //   /proxy?url=...    — legacy query-param (redirects to /p/ scheme)
  app.use('/p', pathProxyMiddleware);
  app.get('/proxy', (req, res) => {
    if (req.query.url) return handleLegacyUrlParam(req, res);
    res.status(400).json({ error: 'missing url parameter' });
  });

  // Intercept GET /?url= before express.static serves index.html
  app.get('/', (req, res, next) => {
    if (req.query.url) return handleLegacyUrlParam(req, res);
    next();
  });

  app.use(express.static(PUBLIC_DIR, { index: 'index.html', extensions: ['html'] }));

  // SPA fallback for any unknown GET that isn't /api/*, /ws, /p/, or /proxy
  app.get(/^\/(?!api\/|ws|p\/|proxy).*/, (req, res) => {
    if (req.query.url) {
      return handleLegacyUrlParam(req, res);
    }
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  return app;
}

export async function startServer(opts = {}) {
  const cfg = loadConfig();

  const envPort = process.env.VIBEDECK_PORT ? Number(process.env.VIBEDECK_PORT) : null;
  const PORT = opts.port ?? envPort ?? cfg.port ?? 5174;
  const HOST = opts.host ?? process.env.VIBEDECK_HOST ?? '0.0.0.0';

  if (opts.defaultAdapter) {
    cfg.defaultAdapter = opts.defaultAdapter;
    const { saveConfig } = await import('./config.js');
    saveConfig(cfg);
  }

  // TaskManager needs a way to look up project records by id (used both at
  // hydrate time and on every createTask). Wire it up before hydrating.
  setProjectResolver((id) => getProject(id));
  const restored = hydrateFromDisk();

  // TerminalManager: wire up project resolver and hydrate from disk
  setTermProjectResolver((id) => getProject(id));
  const restoredTerms = hydrateTermSessions();

  const app = createApp();
  const server = http.createServer(app);
  const chatWss = attachChatWS(null, { path: '/ws' });
  const termWss = attachTerminalWS(null, { path: '/ws/term' });
  const { wss: proxyWss, resolveTarget: resolveProxyTarget, pipeProxy } = attachProxyWS(null);

  server.on('upgrade', (request, socket, head) => {
    if (request.url === '/ws' || request.url.startsWith('/ws?')) {
      chatWss.handleUpgrade(request, socket, head, (ws) => {
        chatWss.emit('connection', ws, request);
      });
    } else if (request.url === '/ws/term' || request.url.startsWith('/ws/term?')) {
      termWss.handleUpgrade(request, socket, head, (ws) => {
        termWss.emit('connection', ws, request);
      });
    } else {
      const targetUrl = resolveProxyTarget(request);
      if (targetUrl) {
        proxyWss.handleUpgrade(request, socket, head, (clientWs) => {
          pipeProxy(clientWs, targetUrl);
        });
      } else {
        socket.destroy();
      }
    }
  });

  return new Promise((resolve) => {
    server.listen(PORT, HOST, () => {
      const adapters = listAdapters();
      const available = adapters.filter((a) => a.available).map((a) => a.label).join(', ') || '(none)';
      console.log(`[vibe] listening on http://${HOST}:${PORT}`);
      console.log(`[vibe] adapters available: ${available}`);
      if (restored > 0) console.log(`[vibe] hydrated ${restored} task(s) from ~/.vibedeck/tasks.json`);
      if (restoredTerms > 0) console.log(`[vibe] hydrated ${restoredTerms} terminal(s) from ~/.vibedeck/terminals.json`);
      if (cfg.projects.length === 0) {
        console.log('[vibe] no projects configured yet — add one in the UI');
      } else {
        console.log(`[vibe] ${cfg.projects.length} project(s) registered`);
      }
      resolve({ server, port: PORT, host: HOST });
    });
  });
}

// When run directly (not imported), start with defaults
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}

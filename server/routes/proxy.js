// URL proxy — reverse-proxy arbitrary HTTP/HTTPS URLs, rewriting HTML/CSS
// so that all sub-resources and navigation stay within the proxy.
//
// URL schemes:
//   Path-based (primary):  /p/<encoded-target-url>
//     The full target URL is URI-encoded into the path so the browser can
//     resolve relative URLs (JS modules, CSS images, etc.) correctly.
//   Query-based (legacy):  /proxy?url=<target>  and  /?url=<target>
//     Redirect to the path-based form; kept for backward compat.
//
//   WS  /p/<encoded-url>   — WebSocket proxy (bidirectional message pipe)

import { Router } from 'express';
import http from 'node:http';
import https from 'node:https';
import { WebSocketServer, WebSocket } from 'ws';

const router = Router();

// ── constants ────────────────────────────────────────────────────────────────

const MAX_BODY = 50 * 1024 * 1024; // 50 MB
const TIMEOUT_MS = 30_000;

// Hop-by-hop headers we strip from both directions
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection',
  'transfer-encoding', 'upgrade', 'host',
]);

// ── URL encoding / decoding for path-based proxy ─────────────────────────────

/**
 * Encode a full URL so it can be placed in a URL path segment.
 * Uses encodeURIComponent so that /, :, ?, #, & etc. are all escaped —
 * this makes the whole URL a single path segment whose "directory" is
 * determined by any trailing slash in the original.
 */
function encodeUrlForPath(url) {
  return encodeURIComponent(url);
}

/**
 * Extract the target URL from a path-based proxy request.
 * `originalUrl` is the raw request URL (e.g. /p/http%3A%2F%2F...%2Fapp.js?query).
 * Returns { targetUrl, mountPrefix } or null.
 */
function extractUrlFromPath(originalUrl) {
  // Strip mount prefix: /p/ or /proxy/
  let encoded;
  if (originalUrl.startsWith('/p/')) {
    encoded = originalUrl.slice(3);
  } else if (originalUrl.startsWith('/proxy/')) {
    encoded = originalUrl.slice(7);
  } else {
    return null;
  }

  // The import map prefix-resolution may append a query string from the
  // module specifier (e.g. /src/Foo.ts?t=123).  Split on the FIRST literal
  // '?' so we can decode the path separately and then re-attach the query.
  // (Any '?' that belongs to the original target URL is already encoded as
  // %3F, so indexOf('?') only matches import-map-added query strings.)
  const qIdx = encoded.indexOf('?');
  let targetPath = encoded;
  let targetQuery = '';
  if (qIdx >= 0) {
    targetPath = encoded.slice(0, qIdx);
    targetQuery = encoded.slice(qIdx); // includes leading '?'
  }

  // Strip a trailing literal "/" that was added by the trailing-slash
  // redirect for root pages (/p/<encoded>%2F/).  decodeURIComponent would
  // otherwise produce http://host//  (double slash).
  if (targetPath.endsWith('/')) {
    targetPath = targetPath.slice(0, -1);
  }

  try {
    let targetUrl = decodeURIComponent(targetPath) + targetQuery;
    // Normalise double slashes from import-map prefix replacement:
    // /p/<encoded>%2F/node_modules → decode → http://host:port//node_modules
    // The %2F (encoded "/") + literal "/" from the import map → "//".
    targetUrl = targetUrl.replace(/(https?:\/\/[^\/]+\/)\/+/g, '$1');
    return { targetUrl, mountPrefix: '/p' };
  } catch {
    return null;
  }
}

// ── helpers ──────────────────────────────────────────────────────────────────

/**
 * Resolve a (possibly relative) URL against a base URL, then rewrite it to the
 * path-based proxy form.  Returns the rewritten URL string.
 */
function rewriteUrl(raw, baseUrl) {
  if (!raw) return raw;
  const trimmed = raw.trim();
  // Skip data: blob: javascript: mailto: anchors
  if (/^(data:|blob:|javascript:|mailto:|#)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('#')) return trimmed;

  let absolute;
  try {
    absolute = new URL(trimmed, baseUrl).href;
  } catch {
    return trimmed; // unparseable — leave as-is
  }

  // Only proxy http/https
  if (!absolute.startsWith('http://') && !absolute.startsWith('https://')) {
    return absolute;
  }

  return `/p/${encodeURIComponent(absolute)}`;
}

/**
 * Rewrite url() references inside a CSS string.
 */
function rewriteCssUrls(css, baseUrl) {
  return css.replace(/url\(\s*["']?([^"')]+?)["']?\s*\)/gi, (match, raw) => {
    const rewritten = rewriteUrl(raw, baseUrl);
    return `url("${rewritten}")`;
  });
}

/**
 * Rewrite a srcset attribute value — each entry is "URL descriptor".
 */
function rewriteSrcset(srcset, baseUrl) {
  if (!srcset) return srcset;
  return srcset.replace(/(\S+)(\s+[-\d.]+[xw])?/g, (match, url, desc) => {
    const rewritten = rewriteUrl(url, baseUrl);
    return desc ? `${rewritten}${desc}` : rewritten;
  });
}

/**
 * Rewrite inline style="…" attribute value — handles url() inside.
 */
function rewriteStyleAttr(style, baseUrl) {
  if (!style) return style;
  return rewriteCssUrls(style, baseUrl);
}

// ── HTML rewriting (regex-based, no extra parser dependency) ─────────────────

const ATTR_PATTERNS = [
  // [tag-pattern, attr]
  // Order matters: srcset before src so we don't double-process
  { tag: /\b(img|source)\b[^>]*?\bsrcset\s*=\s*["']([^"']*)["']/gi,  attr: 'srcset', idx: 2 },
  { tag: /\b(img|source)\b[^>]*?\bsrcset\s*=\s*([^\s>"']+)/gi,        attr: 'srcset', idx: 2 },
  { tag: /\b(img|script|iframe|video|audio|source|embed|track)\b[^>]*?\bsrc\s*=\s*["']([^"']*)["']/gi, attr: 'src', idx: 2 },
  { tag: /\b(img|script|iframe|video|audio|source|embed|track)\b[^>]*?\bsrc\s*=\s*([^\s>"']+)/gi, attr: 'src', idx: 2 },
  { tag: /\b(a|link)\b[^>]*?\bhref\s*=\s*["']([^"']*)["']/gi,         attr: 'href', idx: 2 },
  { tag: /\b(a|link)\b[^>]*?\bhref\s*=\s*([^\s>"']+)/gi,               attr: 'href', idx: 2 },
  { tag: /\b(form)\b[^>]*?\baction\s*=\s*["']([^"']*)["']/gi,          attr: 'action', idx: 2 },
  { tag: /\b(form)\b[^>]*?\baction\s*=\s*([^\s>"']+)/gi,               attr: 'action', idx: 2 },
];

function rewriteHtml(html, baseUrl) {
  let out = html;

  // Rewrite tag attributes
  for (const { tag, attr, idx } of ATTR_PATTERNS) {
    tag.lastIndex = 0;
    out = out.replace(tag, (match, ...args) => {
      const raw = args[idx - 1];
      let rewritten;
      if (attr === 'srcset') {
        rewritten = rewriteSrcset(raw, baseUrl);
      } else {
        rewritten = rewriteUrl(raw, baseUrl);
      }
      return match.replace(raw, rewritten);
    });
  }

  // Rewrite url() inside <style> blocks
  out = out.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, open, css, close) => {
    return open + rewriteCssUrls(css, baseUrl) + close;
  });

  // Rewrite url() inside inline style="..." attributes
  out = out.replace(/\bstyle\s*=\s*["']([^"']*)["']/gi, (m, styleVal) => {
    const rewritten = rewriteStyleAttr(styleVal, baseUrl);
    return m.replace(styleVal, rewritten);
  });

  return out;
}

// ── Import map injection (fixes absolute JS module imports) ───────────────────
//
// JS modules that use absolute imports like `import "/src/foo.js"` resolve
// against the *origin* (http://vibedeck:5174), NOT through the proxy path.
// The &lt;base&gt; tag doesn't help — path-absolute references always use the
// origin root per the URL spec.  The only standards-compliant fix is an
// **import map** that remaps all `/...` prefixes to `/p/<encoded-target>/...`.
//
// If the page already has a Vite import map, we rewrite its bare-specifier
// values to also go through the proxy, then inject our catch-all `/` key
// (lower priority — only catches what Vite's map didn't handle).

function rewriteImportMapJson(jsonText, encodedTargetBase) {
  try {
    const map = JSON.parse(jsonText);
    if (!map.imports || typeof map.imports !== 'object') return jsonText;

    const rewritten = {};
    for (const [key, val] of Object.entries(map.imports)) {
      if (typeof val === 'string' && val.startsWith('/') && !val.startsWith('/p/')) {
        // Rewrite absolute paths to relative ones (./…).  The browser
        // resolves ./<path> against the document's base URL, which is
        // /p/<encoded-target>, so the result goes through the proxy.
        // We MUST NOT put %2F in the import map JSON — browsers reject it.
        rewritten[key] = `.${val}`;
      } else {
        rewritten[key] = val;
      }
    }

    // Add our catch-all as the LAST key (import map spec: first match wins).
    // Only add if Vite didn't already have its own "/" key (which we already
    // rewrote above).  Use "./" so it inherits %2F from the page URL.
    if (!('/' in rewritten)) {
      rewritten['/'] = './';
    }

    return JSON.stringify({ imports: rewritten });
  } catch {
    return jsonText;
  }
}

function injectImportMap(html, baseUrl) {
  const encodedBase = encodeURIComponent(baseUrl);

  // 1. If the page already has a <script type="importmap"> (e.g. Vite's),
  //    rewrite its bare-specifier values to go through the proxy.
  const importMapRegex = /<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/gi;
  html = html.replace(importMapRegex, (match, json) => {
    const rewritten = rewriteImportMapJson(json, encodedBase);
    return match.replace(json, rewritten);
  });

  // 2. Inject our catch-all import map as the FIRST element inside <head>.
  //    This MUST be before any <script type="module"> so that ALL module
  //    scripts (including Vite's @vite/client at the top of <head>) can
  //    resolve absolute imports through the proxy.
  //    Per spec, multiple import maps are merged in document order; later
  //    entries override earlier ones for the same key, so Vite's specific
  //    keys take priority over our catch-all "/" if they overlap.
  //
  //    Key insight: use "./" as the value, NOT "/p/<encoded-target>".
  //    "./" resolves relative to the current page URL (which is already
  //    /p/<encoded-target>), so the resolved import-map value inherits the
  //    %2F encoding from the page URL.  Putting %2F directly in the import
  //    map JSON causes browsers to reject the value as null.
  const ourImportMap = `<script type="importmap">\n${JSON.stringify({ imports: { '/': './' } })}\n</script>`;

  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/(<head[^>]*>)/i, `$1\n${ourImportMap}`);
  } else if (/<html[^>]*>/i.test(html)) {
    html = html.replace(/(<html[^>]*>)/i, `$1\n<head>${ourImportMap}</head>`);
  } else {
    html = ourImportMap + '\n' + html;
  }

  return html;
}

// ── Injected navigation interceptor ──────────────────────────────────────────

const INTERCEPTOR_SCRIPT = `
<script data-vibedeck-proxy>
(function(){
  if (window.__vibedeckProxyInjected) return;
  window.__vibedeckProxyInjected = true;

  var rew = function(u) {
    if (!u || /^(data:|blob:|javascript:|mailto:|#)/i.test(u)) return u;
    try {
      var abs = new URL(u, location.href).href;
      if (/^https?:/i.test(abs)) return '/p/' + encodeURIComponent(abs);
    } catch(e) {}
    return u;
  };

  // Intercept clicks on <a> — rewrite href before navigation
  document.addEventListener('click', function(e) {
    var a = e.target.closest('a');
    if (!a || !a.href) return;
    var rewritten = rew(a.getAttribute('href') || a.href);
    if (rewritten !== a.getAttribute('href')) {
      e.preventDefault();
      e.stopPropagation();
      window.open(rewritten, a.target || '_self');
    }
  }, true);

  // Intercept form submissions — rewrite action
  document.addEventListener('submit', function(e) {
    var form = e.target.closest('form');
    if (!form || !form.action) return;
    try {
      var act = form.getAttribute('action') || '';
      if (!act || act === '#') return;
      var rewritten = rew(act);
      if (rewritten !== act) {
        e.preventDefault();
        e.stopPropagation();
        form.setAttribute('action', rewritten);
        HTMLFormElement.prototype.submit.call(form);
      }
    } catch(ex) {}
  }, true);

  // Override history.pushState / replaceState
  var _push = history.pushState;
  var _replace = history.replaceState;
  history.pushState = function(state, title, url) {
    return _push.call(this, state, title, url ? rew(url) : url);
  };
  history.replaceState = function(state, title, url) {
    return _replace.call(this, state, title, url ? rew(url) : url);
  };

  // Override window.open
  var _open = window.open;
  window.open = function(url, target, features) {
    if (url && typeof url === 'string') url = rew(url);
    return _open.call(window, url, target, features);
  };

  // Patch Emscripten / WASM locateFile.  The URL parser treats %2F as a
  // regular character (not "/"), so new URL(".", proxyUrl) resolves to /p/
  // instead of /p/<encoded-target>/...  This causes WASM fetches to hit
  // https://vibe.making.cool/p/lgk_module.wasm (missing the encoded target).
  // The fix: override locateFile to use location.href (the proxy page URL)
  // which the browser resolves naturally.
  // Use window.LgkModule to avoid var hoisting shadowing the global.
  if (typeof window.LgkModule === 'function') {
    var _origLgk = window.LgkModule;
    var patchedLgk = function(opts) {
      opts = opts || {};
      var _locate = opts.locateFile;
      opts.locateFile = function(path) {
        if (_locate) return _locate(path);
        return new URL(path, location.href).href;
      };
      return _origLgk(opts);
    };
    window.LgkModule = patchedLgk;
    // Also expose as bare global for code that doesn't use window. prefix
    try { LgkModule = patchedLgk; } catch(e) {}
  }
})();
</script>`;

function injectInterceptor(html) {
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, INTERCEPTOR_SCRIPT + '\n</body>');
  }
  return html + '\n' + INTERCEPTOR_SCRIPT;
}

// ── Frame-blocker stripping ──────────────────────────────────────────────────

function stripFrameBlockers(headers) {
  const out = { ...headers };
  delete out['x-frame-options'];
  if (out['content-security-policy']) {
    out['content-security-policy'] = out['content-security-policy']
      .replace(/frame-ancestors\s+[^;]+;?/gi, '')
      .replace(/;;/g, ';')
      .trim();
    if (!out['content-security-policy'] || out['content-security-policy'] === ';') {
      delete out['content-security-policy'];
    }
  }
  return out;
}

// ── URL validation ───────────────────────────────────────────────────────────

function validateUrl(raw) {
  if (!raw || typeof raw !== 'string') return { error: 'missing url parameter', status: 400 };

  let urlStr = raw.trim();
  if (!/^https?:\/\//i.test(urlStr)) {
    urlStr = 'http://' + urlStr;
  }

  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return { error: `invalid url: ${raw}`, status: 400 };
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { error: `unsupported protocol: ${parsed.protocol}`, status: 400 };
  }

  return { url: parsed.href, parsed };
}

// ── Core fetch-and-proxy logic (shared by all entry points) ──────────────────

/**
 * Fetch `targetUrl`, optionally rewrite the response body (HTML / CSS), and
 * send it to `res`.  `baseUrl` is used for HTML/CSS URL resolution; it's
 * typically the same as targetUrl but may differ after redirects.
 */
async function fetchAndProxy(targetRaw, res, baseUrlOverride) {
  const valid = validateUrl(targetRaw);
  if (valid.error) {
    return res.status(valid.status).json({ error: valid.error });
  }

  const targetUrl = valid.url;
  const targetParsed = valid.parsed;
  const baseUrl = baseUrlOverride || targetUrl;

  console.log(`[proxy] → ${targetUrl}`);

  const mod = targetParsed.protocol === 'https:' ? https : http;

  const outHeaders = {};
  for (const [k, v] of Object.entries(res.req?.headers || {})) {
    const lk = k.toLowerCase();
    if (HOP_BY_HOP.has(lk)) continue;
    if (lk === 'origin' || lk === 'referer') continue;
    outHeaders[k] = v;
  }
  if (!outHeaders['user-agent']) {
    outHeaders['user-agent'] = 'VibeDeck-Proxy/1.0';
  }

  const proxyReq = mod.request({
    method: 'GET',
    hostname: targetParsed.hostname,
    port: targetParsed.port || (targetParsed.protocol === 'https:' ? 443 : 80),
    path: targetParsed.pathname + targetParsed.search,
    headers: outHeaders,
    rejectUnauthorized: false,
    timeout: TIMEOUT_MS,
  }, (proxyRes) => {
    const statusCode = proxyRes.statusCode || 502;
    const contentType = proxyRes.headers['content-type'] || '';
    const isHtml = /text\/html|application\/xhtml/i.test(contentType);
    const isCss = /text\/css/i.test(contentType);

    let respHeaders = { ...proxyRes.headers };
    respHeaders = stripFrameBlockers(respHeaders);

    // Rewrite Location header on redirects
    if (respHeaders['location']) {
      const newLoc = rewriteUrl(respHeaders['location'], targetUrl);
      // For redirects, follow if it's the first page load (HTML), otherwise
      // let the browser follow with the rewritten Location.
      respHeaders['location'] = newLoc;
    }

    const willRewrite = isHtml || isCss;
    if (willRewrite) {
      delete respHeaders['content-length'];
      delete respHeaders['content-encoding'];
    }

    if (!willRewrite) {
      // Pass through — stream directly (JS, images, fonts, etc.)
      let size = 0;
      proxyRes.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) {
          proxyReq.destroy();
          if (!res.headersSent) {
            res.status(413).json({ error: 'response too large' });
          }
        }
      });
      res.writeHead(statusCode, proxyRes.statusMessage || '', respHeaders);
      proxyRes.pipe(res);
      return;
    }

    // Buffer for rewriting
    const chunks = [];
    let size = 0;
    proxyRes.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        proxyReq.destroy();
        if (!res.headersSent) {
          res.status(413).json({ error: 'response too large' });
        }
        return;
      }
      chunks.push(chunk);
    });
    proxyRes.on('end', () => {
      if (res.headersSent) return;
      let body = Buffer.concat(chunks).toString('utf-8');

      if (isHtml) {
        body = rewriteHtml(body, targetUrl);
        body = injectImportMap(body, baseUrl);
        body = injectInterceptor(body);
      } else if (isCss) {
        body = rewriteCssUrls(body, targetUrl);
      }

      const buf = Buffer.from(body, 'utf-8');
      respHeaders['content-length'] = buf.length;
      res.writeHead(statusCode, proxyRes.statusMessage || '', respHeaders);
      res.end(buf);
    });
  });

  proxyReq.on('error', (e) => {
    console.error(`[proxy] error fetching ${targetUrl}: ${e.message}`);
    if (!res.headersSent) {
      if (e.code === 'ENOTFOUND') {
        res.status(502).json({ error: `host not found: ${targetParsed.hostname}` });
      } else if (e.code === 'ECONNREFUSED') {
        res.status(502).json({ error: `connection refused: ${targetParsed.hostname}:${targetParsed.port || 80}` });
      } else if (e.code === 'ETIMEDOUT' || e.code === 'ECONNRESET') {
        res.status(504).json({ error: `timeout connecting to ${targetUrl}` });
      } else {
        res.status(502).json({ error: `proxy error: ${e.message}` });
      }
    } else {
      res.end();
    }
  });

  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    if (!res.headersSent) {
      res.status(504).json({ error: `timeout fetching ${targetUrl}` });
    }
  });

  proxyReq.end();
}

// ── Path-based proxy middleware (used in index.js via app.use) ────────────────
//
// This is a plain Express middleware, NOT a Router route.  The Router catch-all
// (`router.get('*', ...)`) can be unreliable with percent-encoded paths
// containing %2F (%2F → / after decoding confuses Express's path-to-regexp
// matcher).  By using a raw middleware mounted at `/p`, we get ALL requests
// without Express trying to pattern-match the (potentially decoded) path.
export function pathProxyMiddleware(req, res) {
  // req.originalUrl is the full raw request URL, preserved by Express.
  // e.g. /p/http%3A%2F%2F127.0.0.1%3A5170%2Fsrc%2Fmain.ts
  const extracted = extractUrlFromPath(req.originalUrl);
  if (!extracted) {
    return res.status(400).json({ error: 'invalid proxy path' });
  }

  const targetUrl = extracted.targetUrl;

  // If the proxy path ends with %2F but not a literal "/", and the target
  // URL is a root page (path is just "/"), redirect to add a trailing "/".
  // Without a literal trailing slash, url("./") in the import map resolves
  // to /p/ (the parent) instead of /p/<encoded-target>/ (the current page).
  const proxyPath = req.originalUrl;
  if (proxyPath.endsWith('%2F') && !proxyPath.endsWith('/')) {
    try {
      const parsed = new URL(targetUrl);
      if (parsed.pathname === '/' || parsed.pathname === '') {
        return res.redirect(301, proxyPath + '/');
      }
    } catch {}
  }

  return fetchAndProxy(targetUrl, res, targetUrl);
}

// ── Legacy query-param handler (kept for backward compat) ────────────────────

/**
 * Handle legacy /?url=<target> and /proxy?url=<target> requests.
 * Redirects to the path-based form.
 */
export async function handleLegacyUrlParam(req, res) {
  const targetRaw = req.query.url;
  if (!targetRaw) {
    // No url param — this wasn't actually a proxy request
    return false;
  }
  const valid = validateUrl(targetRaw);
  if (valid.error) {
    res.status(valid.status).json({ error: valid.error });
    return true;
  }
  // Redirect to path-based form
  res.redirect(302, `/p/${encodeURIComponent(valid.url)}`);
  return true;
}

// ── WebSocket proxy ──────────────────────────────────────────────────────────

export function attachProxyWS(server) {
  const wss = new WebSocketServer({ noServer: true });

  /** Parse a proxy target URL from an upgrade request. Returns null if not a proxy request. */
  function resolveTarget(request) {
    let targetUrl;

    // Check for path-based WS: /p/<encoded-url>
    if (request.url && request.url.startsWith('/p/')) {
      const extracted = extractUrlFromPath(request.url);
      if (extracted) {
        targetUrl = extracted.targetUrl;
      }
    }

    // Check for legacy query-param WS: /proxy?url=... or /?url=...
    if (!targetUrl) {
      try {
        const reqUrl = new URL(request.url, 'http://localhost');
        if ((reqUrl.pathname === '/proxy' || reqUrl.pathname === '/') && reqUrl.searchParams.has('url')) {
          targetUrl = reqUrl.searchParams.get('url');
        }
      } catch {}
    }

    if (!targetUrl) return null;

    const valid = validateUrl(targetUrl);
    if (valid.error) return null;

    return valid.url;
  }

  /** Bidirectionally pipe clientWs ↔ target WebSocket. */
  function pipeProxy(clientWs, targetUrl) {
    let wsTarget = targetUrl;
    if (wsTarget.startsWith('http://')) wsTarget = 'ws://' + wsTarget.slice(7);
    else if (wsTarget.startsWith('https://')) wsTarget = 'wss://' + wsTarget.slice(8);

    console.log(`[proxy:ws] → ${targetUrl}`);

    let targetWs;
    try {
      targetWs = new WebSocket(wsTarget, {
        rejectUnauthorized: false,
        handshakeTimeout: TIMEOUT_MS,
      });
    } catch (e) {
      console.error(`[proxy:ws] failed to create WebSocket to ${wsTarget}: ${e.message}`);
      try { clientWs.close(1011, 'target connect failed'); } catch {}
      return;
    }

    let targetOpen = false;
    let clientOpen = true;
    let targetClosed = false;
    const pending = [];

    targetWs.on('open', () => {
      targetOpen = true;
      for (const data of pending) {
        try { targetWs.send(data); } catch {}
      }
      pending.length = 0;
    });

    targetWs.on('message', (data) => {
      if (clientOpen && clientWs.readyState === WebSocket.OPEN) {
        try { clientWs.send(typeof data === 'string' ? data : data); } catch {}
      }
    });

    targetWs.on('close', (code, reason) => {
      targetClosed = true;
      if (clientOpen && clientWs.readyState === WebSocket.OPEN) {
        try { clientWs.close(code || 1000, reason || ''); } catch {}
      }
    });

    targetWs.on('error', (e) => {
      console.error(`[proxy:ws] target error: ${e.message}`);
      if (clientOpen && clientWs.readyState === WebSocket.OPEN) {
        try { clientWs.close(1011, 'target error'); } catch {}
      }
    });

    clientWs.on('message', (data) => {
      if (targetClosed) return;
      if (targetOpen && targetWs.readyState === WebSocket.OPEN) {
        try { targetWs.send(data); } catch {}
      } else if (!targetClosed) {
        if (pending.length < 1000) {
          pending.push(typeof data === 'string' ? data : Buffer.from(data));
        }
      }
    });

    clientWs.on('close', (code, reason) => {
      clientOpen = false;
      if (!targetClosed && targetWs.readyState === WebSocket.OPEN) {
        try { targetWs.close(code || 1000, reason || ''); } catch {}
      } else if (!targetClosed) {
        try { targetWs.terminate(); } catch {}
      }
    });

    clientWs.on('error', () => {
      clientOpen = false;
      if (!targetClosed) {
        try { targetWs.terminate(); } catch {}
      }
    });
  }

  if (server) {
    server.on('upgrade', (request, socket, head) => {
      const targetUrl = resolveTarget(request);
      if (!targetUrl) return;

      wss.handleUpgrade(request, socket, head, (clientWs) => {
        pipeProxy(clientWs, targetUrl);
      });
    });
  }

  return { wss, resolveTarget, pipeProxy };
}

export default router;

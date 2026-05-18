// DeepSeek platform integration: proxy (for embedded login), balance API, auth management.
// Auth is stored as { cookies, authorization, extraHeaders } parsed from raw HTTP headers.

import { Router } from 'express';
import https from 'node:https';
import http from 'node:http';
import { URL } from 'node:url';
import {
  loadCookies, saveAuth, clearCookies,
  parseSetCookie, mergeCookies, formatCookies,
  parseRawHeaders,
} from '../util/cookie-store.js';

const DEEPSEEK_HOST = 'platform.deepseek.com';
const DEEPSEEK_ORIGIN = `https://${DEEPSEEK_HOST}`;
const COOKIE_DOMAIN = 'platform.deepseek.com';
const PROXY_BASE = '/api/deepseek/proxy';

const router = Router();

// ---- helpers ----

function rewriteLocation(location) {
  if (!location) return location;
  if (location.startsWith(DEEPSEEK_ORIGIN)) {
    return PROXY_BASE + location.slice(DEEPSEEK_ORIGIN.length);
  }
  if (location.startsWith('https://platform.deepseek.com')) {
    return PROXY_BASE + location.slice('https://platform.deepseek.com'.length);
  }
  return location;
}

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

// ---- POST /api/deepseek/headers (raw HTTP headers input) ----
router.post('/headers', (req, res) => {
  try {
    const { text } = req.body;
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: '请粘贴 HTTP 请求头' });
    }

    const parsed = parseRawHeaders(text);
    if (!parsed.cookies.length && !parsed.authorization) {
      return res.status(400).json({ error: '未找到 cookie 或 authorization 头' });
    }

    saveAuth(COOKIE_DOMAIN, parsed.cookies, parsed.authorization, parsed.extraHeaders);
    res.json({
      ok: true,
      cookies: parsed.cookies.length,
      hasAuth: !!parsed.authorization,
      extraHeaders: parsed.extraHeaders ? Object.keys(parsed.extraHeaders) : [],
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---- DELETE /api/deepseek/headers ----
router.delete('/headers', (_req, res) => {
  try {
    clearCookies(COOKIE_DOMAIN);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---- GET /api/deepseek/status ----
router.get('/status', (_req, res) => {
  try {
    const { cookies, authorization, extraHeaders, updatedAt } = loadCookies(COOKIE_DOMAIN);
    const now = Date.now();
    const expired = cookies.length > 0 && cookies.every(
      c => c.expires && new Date(c.expires).getTime() <= now
    );
    const hasAny = cookies.length > 0 || !!authorization;
    res.json({
      hasAuth: hasAny,
      hasCookies: cookies.length > 0,
      hasAuthorization: !!authorization,
      hasExtraHeaders: !!extraHeaders && Object.keys(extraHeaders).length > 0,
      cookieCount: cookies.length,
      updatedAt,
      expired,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---- GET /api/deepseek/balance ----
router.get('/balance', (_req, res) => {
  (async () => {
    try {
      const { cookies, authorization, extraHeaders } = loadCookies(COOKIE_DOMAIN);

      const hasAny = cookies.length > 0 || !!authorization;
      if (!hasAny) {
        return res.status(401).json({ error: 'not authenticated — provide cookies or authorization token', hasAuth: false });
      }

      // Build request headers from stored auth
      const reqHeaders = {
        'host': DEEPSEEK_HOST,
        'accept': 'application/json',
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
      };

      if (cookies.length > 0) {
        reqHeaders['cookie'] = formatCookies(cookies);
      }
      if (authorization) {
        reqHeaders['authorization'] = authorization.startsWith('Bearer ') ? authorization : `Bearer ${authorization}`;
      }
      // Apply user-provided extra headers (may override defaults)
      if (extraHeaders) {
        for (const [k, v] of Object.entries(extraHeaders)) {
          if (k && v) reqHeaders[k.toLowerCase()] = v;
        }
      }

      // Call DeepSeek API
      const apiUrl = `${DEEPSEEK_ORIGIN}/api/v0/users/get_user_summary`;
      const { data, statusCode } = await new Promise((resolve, reject) => {
        const url = new URL(apiUrl);
        const req = https.request({
          method: 'GET',
          hostname: url.hostname,
          port: 443,
          path: url.pathname + url.search,
          headers: reqHeaders,
          timeout: 10000,
        }, (apiRes) => {
          let body = '';
          apiRes.on('data', chunk => body += chunk);
          apiRes.on('end', () => {
            try {
              const json = JSON.parse(body);
              resolve({ data: json, statusCode: apiRes.statusCode });
            } catch {
              reject({ status: 502, message: 'invalid response from DeepSeek API' });
            }
          });
        });

        req.on('error', (e) => {
          reject({ status: 502, message: `failed to reach DeepSeek API: ${e.message}` });
        });
        req.on('timeout', () => {
          req.destroy();
          reject({ status: 504, message: 'DeepSeek API timed out' });
        });
        req.end();
      });

      // Check for errors
      if (statusCode >= 400) {
        if (statusCode === 401 || statusCode === 403) {
          clearCookies(COOKIE_DOMAIN);
          return res.status(401).json({ error: 'session expired', hasAuth: false });
        }
        return res.status(statusCode).json({ error: data.error || data.msg || `HTTP ${statusCode}` });
      }

      if (data.code && data.code >= 40000) {
        clearCookies(COOKIE_DOMAIN);
        return res.status(401).json({ error: data.msg || 'auth failed', hasAuth: false });
      }

      if (data.code !== 0) {
        return res.status(400).json({ error: data.msg || `API error code ${data.code}` });
      }

      // Normalize: extract biz_data
      const biz = data.data && data.data.biz_data ? data.data.biz_data : data;
      res.json({ balance: biz, updatedAt: new Date().toISOString() });
    } catch (e) {
      const status = e.status || 500;
      const message = e.message || 'unknown error';
      if (status === 401) {
        res.status(401).json({ error: message, hasAuth: false });
      } else {
        res.status(status).json({ error: message });
      }
    }
  })();
});

// ---- ALL /api/deepseek/proxy/* (reverse proxy) ----
router.all('/proxy/*', (req, res) => {
  const proxyPath = '/' + (req.params[0] || '');
  const targetUrl = DEEPSEEK_ORIGIN + proxyPath + (req.url.includes('?') ? '?' + req.url.split('?')[1] : '');

  // Security: only allow proxying to platform.deepseek.com
  try {
    const u = new URL(targetUrl);
    if (!u.hostname.endsWith('.deepseek.com') && u.hostname !== 'deepseek.com') {
      res.status(403).json({ error: 'proxy restricted to deepseek.com domains' });
      return;
    }
  } catch {
    res.status(400).json({ error: 'invalid proxy URL' });
    return;
  }

  const { cookies: storedCookies } = loadCookies(COOKIE_DOMAIN);

  // Build outgoing request headers (browser → proxy → deepseek)
  const outHeaders = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lk = k.toLowerCase();
    if (['host', 'connection', 'keep-alive', 'transfer-encoding', 'origin', 'referer'].includes(lk)) {
      continue;
    }
    if (lk === 'cookie') continue;
    outHeaders[k] = v;
  }
  // Inject stored cookies for returning users
  if (storedCookies.length > 0) {
    outHeaders['cookie'] = formatCookies(storedCookies);
  }

  const url = new URL(targetUrl);
  const proxyReq = https.request({
    method: req.method,
    hostname: url.hostname,
    port: 443,
    path: url.pathname + url.search,
    headers: outHeaders,
    rejectUnauthorized: true,
  }, (proxyRes) => {
    // Capture Set-Cookie headers
    const setCookieHeaders = proxyRes.headers['set-cookie'];
    if (setCookieHeaders) {
      try {
        const newCookies = parseSetCookie(setCookieHeaders, targetUrl);
        if (newCookies.length > 0) {
          const merged = mergeCookies(storedCookies, newCookies);
          const { authorization, extraHeaders } = loadCookies(COOKIE_DOMAIN);
          saveAuth(COOKIE_DOMAIN, merged, authorization, extraHeaders);
        }
      } catch (e) {
        console.error('[deepseek-proxy] cookie parse error:', e.message);
      }
    }

    let respHeaders = { ...proxyRes.headers };
    respHeaders = stripFrameBlockers(respHeaders);
    if (respHeaders['location']) {
      respHeaders['location'] = rewriteLocation(respHeaders['location']);
    }

    res.writeHead(proxyRes.statusCode, proxyRes.statusMessage, respHeaders);
    proxyRes.pipe(res);
  });

  proxyReq.on('error', (e) => {
    if (!res.headersSent) {
      res.status(502).json({ error: `proxy error: ${e.message}` });
    } else {
      res.end();
    }
  });

  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
    req.pipe(proxyReq);
  } else {
    proxyReq.end();
  }
});

export default router;

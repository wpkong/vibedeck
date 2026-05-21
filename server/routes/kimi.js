// Kimi billing integration: balance API via "copy header" auth.
// Auth is stored as { cookies, authorization, extraHeaders } parsed from raw HTTP headers.
// References the same pattern as LimitBar: replicate browser headers to call
// kimi.gateway.billing.v1.BillingService/GetUsages (Connect RPC protocol).

import { Router } from 'express';
import https from 'node:https';
import { URL } from 'node:url';
import {
  loadCookies, saveAuth, clearCookies,
  formatCookies,
  parseRawHeaders,
} from '../util/cookie-store.js';

const KIMI_HOST = 'www.kimi.com';
const KIMI_ORIGIN = `https://${KIMI_HOST}`;
const COOKIE_DOMAIN = 'www.kimi.com';

const router = Router();

// ---- POST /api/kimi/headers (raw HTTP headers input) ----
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

// ---- DELETE /api/kimi/headers ----
router.delete('/headers', (_req, res) => {
  try {
    clearCookies(COOKIE_DOMAIN);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---- GET /api/kimi/status ----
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

// ---- GET /api/kimi/balance ----
router.get('/balance', (_req, res) => {
  (async () => {
    try {
      const { cookies, authorization, extraHeaders } = loadCookies(COOKIE_DOMAIN);

      const hasAny = cookies.length > 0 || !!authorization;
      if (!hasAny) {
        return res.status(401).json({ error: 'not authenticated — provide cookies or authorization token', hasAuth: false });
      }

      // Build request headers — replicate browser headers (the "copy header" pattern)
      const reqHeaders = {
        'host': KIMI_HOST,
        'accept': '*/*',
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
        'origin': KIMI_ORIGIN,
        'referer': `${KIMI_ORIGIN}/code/console`,
        'connect-protocol-version': '1',
        'x-msh-platform': 'web',
        'x-language': 'en-US',
      };

      if (cookies.length > 0) {
        reqHeaders['cookie'] = formatCookies(cookies);
      }
      if (authorization) {
        reqHeaders['authorization'] = authorization.startsWith('Bearer ') ? authorization : `Bearer ${authorization}`;
      }
      // Also set kimi-auth cookie from authorization if present
      if (authorization && !cookies.some(c => c.name === 'kimi-auth')) {
        const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : authorization;
        const existingCookie = reqHeaders['cookie'] || '';
        reqHeaders['cookie'] = existingCookie
          ? `${existingCookie}; kimi-auth=${token}`
          : `kimi-auth=${token}`;
      }
      // Apply user-provided extra headers (may override defaults)
      if (extraHeaders) {
        for (const [k, v] of Object.entries(extraHeaders)) {
          if (k && v) reqHeaders[k.toLowerCase()] = v;
        }
      }

      // Call Kimi billing API (Connect RPC protocol — POST with JSON body)
      const apiPath = '/apiv2/kimi.gateway.billing.v1.BillingService/GetUsages';
      const body = JSON.stringify({ scope: ['FEATURE_CODING'] });

      const { data, statusCode } = await new Promise((resolve, reject) => {
        const url = new URL(apiPath, KIMI_ORIGIN);
        const req = https.request({
          method: 'POST',
          hostname: url.hostname,
          port: 443,
          path: url.pathname + url.search,
          headers: {
            ...reqHeaders,
            'content-length': Buffer.byteLength(body),
          },
          timeout: 10000,
        }, (apiRes) => {
          let bodyStr = '';
          apiRes.on('data', chunk => bodyStr += chunk);
          apiRes.on('end', () => {
            try {
              const json = JSON.parse(bodyStr);
              resolve({ data: json, statusCode: apiRes.statusCode });
            } catch {
              reject({ status: 502, message: 'invalid response from Kimi API' });
            }
          });
        });

        req.on('error', (e) => {
          reject({ status: 502, message: `failed to reach Kimi API: ${e.message}` });
        });
        req.on('timeout', () => {
          req.destroy();
          reject({ status: 504, message: 'Kimi API timed out' });
        });
        req.write(body);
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

      // Parse response: usages[0].detail (weekly) + usages[0].limits[0].detail (rate limit)
      const usages = data.usages || [];
      if (usages.length === 0) {
        return res.json({ balance: null, updatedAt: new Date().toISOString(), error: '无用量数据' });
      }

      const usage = usages[0];
      const weeklyDetail = usage.detail || {};
      const rateLimitDetail = usage.limits && usage.limits[0] ? (usage.limits[0].detail || {}) : {};

      const weeklyLimit = parseInt(weeklyDetail.limit, 10) || 0;
      const weeklyUsed = parseInt(weeklyDetail.used, 10) || 0;
      const rateLimitLimit = parseInt(rateLimitDetail.limit, 10) || 0;
      const rateLimitRemaining = parseInt(rateLimitDetail.remaining, 10) || 0;
      const rateLimitUsed = rateLimitLimit - rateLimitRemaining;

      const balance = {
        weekly: {
          limit: weeklyLimit,
          used: weeklyUsed,
          remaining: Math.max(0, weeklyLimit - weeklyUsed),
          pct: weeklyLimit > 0 ? ((weeklyUsed / weeklyLimit) * 100) : 0,
          resetTime: weeklyDetail.resetTime || null,
        },
        rateLimit: {
          limit: rateLimitLimit,
          used: rateLimitUsed,
          remaining: rateLimitRemaining,
          pct: rateLimitLimit > 0 ? ((rateLimitUsed / rateLimitLimit) * 100) : 0,
          resetTime: rateLimitDetail.resetTime || null,
        },
      };

      res.json({ balance, updatedAt: new Date().toISOString() });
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

export default router;

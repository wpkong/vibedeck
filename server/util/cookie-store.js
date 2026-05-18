// Auth persistence for third-party services (DeepSeek, etc).
// Stores cookies + authorization + extra headers per-domain in ~/.vibedeck/cookies-<domain>.json
// Used by proxy routes and API callers that need server-side auth.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE_DIR = path.join(os.homedir(), '.vibedeck');

function storePath(domain) {
  return path.join(BASE_DIR, `cookies-${domain.replace(/[^a-zA-Z0-9.-]/g, '_')}.json`);
}

// ---- load / save / clear ----

export function loadCookies(domain) {
  const file = storePath(domain);
  try {
    const raw = fs.readFileSync(file, 'utf-8');
    const data = JSON.parse(raw);
    const cookies = Array.isArray(data.cookies) ? data.cookies : [];
    const now = Date.now();
    const valid = cookies.filter(c => !c.expires || new Date(c.expires).getTime() > now);
    if (valid.length < cookies.length) {
      saveAuth(domain, valid, data.authorization || null, data.extraHeaders || null);
    }
    return {
      cookies: valid,
      authorization: data.authorization || null,
      extraHeaders: data.extraHeaders || null,
      updatedAt: data.updatedAt || null,
    };
  } catch {
    return { cookies: [], authorization: null, extraHeaders: null, updatedAt: null };
  }
}

export function saveAuth(domain, cookies, authorization, extraHeaders) {
  const file = storePath(domain);
  try {
    if (!fs.existsSync(BASE_DIR)) fs.mkdirSync(BASE_DIR, { recursive: true });
    const data = { cookies, updatedAt: new Date().toISOString() };
    if (authorization) data.authorization = authorization;
    if (extraHeaders && Object.keys(extraHeaders).length > 0) data.extraHeaders = extraHeaders;
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error(`[cookie-store] failed to save auth for ${domain}:`, e.message);
  }
}

export function saveCookies(domain, cookies) {
  const { authorization, extraHeaders } = loadCookies(domain);
  return saveAuth(domain, cookies, authorization, extraHeaders);
}

export function clearCookies(domain) {
  const file = storePath(domain);
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch (e) {
    console.error(`[cookie-store] failed to clear cookies for ${domain}:`, e.message);
  }
}

// ---- parsing / formatting ----

/**
 * Parse raw HTTP request headers text into structured components.
 * Input looks like:
 *   cookie: smidV2=...; .thumbcache=...
 *   authorization: Bearer n8Yc...
 *   x-app-version: 1.0.0
 *
 * Returns { cookies, authorization, extraHeaders } where:
 *   - cookies: parsed cookie array (for the Cookie header)
 *   - authorization: raw value of the authorization header (or null)
 *   - extraHeaders: map of all other non-hop-by-hop headers
 */
export function parseRawHeaders(text) {
  if (!text || typeof text !== 'string') {
    return { cookies: [], authorization: null, extraHeaders: null };
  }

  const lines = text.split(/\r?\n/);
  const rawCookie = [];
  let authorization = null;
  const extra = {};

  // Hop-by-hop or auto-set headers to skip
  const skipHeaders = new Set([
    'host', 'connection', 'content-length', 'transfer-encoding',
    'keep-alive', 'upgrade', 'te', 'trailer',
    'origin', 'referer', 'sec-fetch-dest', 'sec-fetch-mode',
    'sec-fetch-site', 'sec-fetch-user', 'pragma', 'cache-control',
    'accept-encoding', 'priority',
  ]);

  // Parse :method etc pseudo-headers too (from HAR / Chrome copy)
  const pseudoHeaders = new Set([
    ':method', ':scheme', ':authority', ':path',
  ]);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx < 0) continue;

    const name = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const value = trimmed.slice(colonIdx + 1).trim();

    if (!name || !value) continue;

    // Skip pseudo-headers
    if (pseudoHeaders.has(name)) continue;

    if (name === 'cookie') {
      rawCookie.push(value);
    } else if (name === 'authorization') {
      authorization = value;
    } else if (!skipHeaders.has(name)) {
      extra[name] = value;
    }
  }

  // Parse raw cookie strings into structured cookie array
  const cookies = [];
  for (const cookieStr of rawCookie) {
    const pairs = cookieStr.split(';');
    for (const pair of pairs) {
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      const cName = pair.slice(0, eq).trim();
      const cValue = pair.slice(eq + 1).trim();
      if (cName && cValue) {
        cookies.push({ name: cName, value: cValue, domain: '', path: '/' });
      }
    }
  }

  return {
    cookies,
    authorization,
    extraHeaders: Object.keys(extra).length > 0 ? extra : null,
  };
}

/**
 * Parse raw Set-Cookie header strings into structured objects.
 */
export function parseSetCookie(setCookieHeaders, responseUrl) {
  if (!setCookieHeaders) return [];
  const headers = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  const urlHost = (() => { try { return new URL(responseUrl).hostname; } catch { return ''; } })();
  const cookies = [];

  for (const raw of headers) {
    const parts = raw.split(';').map(s => s.trim());
    const [first, ...rest] = parts;
    const eq = first.indexOf('=');
    if (eq < 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();

    const attrs = {};
    for (const p of rest) {
      const aeq = p.indexOf('=');
      if (aeq >= 0) {
        attrs[p.slice(0, aeq).trim().toLowerCase()] = p.slice(aeq + 1).trim();
      } else {
        attrs[p.toLowerCase()] = true;
      }
    }

    cookies.push({
      name,
      value,
      domain: attrs.domain || urlHost,
      path: attrs.path || '/',
      expires: attrs.expires || null,
      httpOnly: !!attrs.httponly,
      secure: !!attrs.secure,
      sameSite: attrs.samesite || null,
    });
  }

  return cookies;
}

/**
 * Merge new cookies into existing cookie jar (replace by name+domain+path).
 */
export function mergeCookies(existing, incoming) {
  const map = new Map();
  for (const c of existing) {
    map.set(key(c), c);
  }
  for (const c of incoming) {
    map.set(key(c), c);
  }
  return Array.from(map.values());
}

function key(c) {
  return `${c.name}@${c.domain}@${c.path}`;
}

/**
 * Format cookies array into a Cookie header value string.
 */
export function formatCookies(cookies) {
  return cookies.map(c => `${c.name}=${c.value}`).join('; ');
}

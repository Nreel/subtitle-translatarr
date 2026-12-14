'use strict';

const crypto = require('node:crypto');

const DEFAULT_SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const SESSION_COOKIE = 'st_session';

function normalizeUsername(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 64);
}

function createCredentials(username, password) {
  const normalized = normalizeUsername(username);
  if (!normalized) throw new Error('Username is required');
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password is required');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return {
    username: normalized,
    salt,
    hash,
    updatedAt: new Date().toISOString(),
  };
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length % 2 !== 0) return false;
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function verifyCredentials(creds, username, password) {
  if (!creds || typeof creds !== 'object') return false;
  if (typeof username !== 'string' || typeof password !== 'string') return false;
  if (typeof creds.username !== 'string' || typeof creds.salt !== 'string' || typeof creds.hash !== 'string') {
    return false;
  }
  const normalized = normalizeUsername(username);
  if (!normalized || normalized !== normalizeUsername(creds.username)) return false;
  const actual = crypto.scryptSync(password, creds.salt, 64).toString('hex');
  return safeEqualHex(actual, creds.hash);
}

function createSessionToken(secret, username, { ttlMs = DEFAULT_SESSION_TTL_MS, now = Date.now } = {}) {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new Error('Secret is required');
  }
  const normalized = normalizeUsername(username);
  if (!normalized) throw new Error('Username is required');
  const issuedAt = typeof now === 'function' ? now() : now;
  const payload = {
    u: normalized,
    iat: issuedAt,
    exp: issuedAt + ttlMs,
    n: crypto.randomBytes(16).toString('hex'),
  };
  const payloadPart = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(payloadPart).digest('base64url');
  return `${payloadPart}.${signature}`;
}

function verifySessionToken(secret, token, { now = Date.now } = {}) {
  const fail = { ok: false };
  if (typeof secret !== 'string' || secret.length === 0) return fail;
  if (typeof token !== 'string' || !token) return fail;
  const parts = token.split('.');
  if (parts.length !== 2) return fail;
  const [payloadPart, signature] = parts;
  if (!payloadPart || !signature) return fail;
  const expected = crypto.createHmac('sha256', secret).update(payloadPart).digest('base64url');
  if (!safeEqualBase64Url(signature, expected)) return fail;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    return fail;
  }
  if (!payload || typeof payload !== 'object') return fail;
  if (typeof payload.u !== 'string' || !payload.u) return fail;
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return fail;
  const current = typeof now === 'function' ? now() : now;
  if (payload.exp <= current) return fail;
  return { ok: true, username: payload.u, exp: payload.exp };
}

function safeEqualBase64Url(a, b) {
  const ba = Buffer.from(a, 'base64url');
  const bb = Buffer.from(b, 'base64url');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function generateSecret(bytes = 32) {
  const size = Number.isInteger(bytes) && bytes > 0 ? bytes : 32;
  return crypto.randomBytes(size).toString('hex');
}

function parseCookies(header) {
  const result = {};
  if (typeof header !== 'string' || !header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    const raw = part.slice(index + 1).trim();
    let value;
    try {
      value = decodeURIComponent(raw);
    } catch {
      value = raw;
    }
    result[name] = value;
  }
  return result;
}

function serializeSessionCookie(token, { maxAgeMs = DEFAULT_SESSION_TTL_MS, secure = false } = {}) {
  const maxAge = Math.max(0, Math.floor(maxAgeMs / 1000));
  let cookie = `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  if (secure) cookie += '; Secure';
  return cookie;
}

function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

module.exports = {
  DEFAULT_SESSION_TTL_MS,
  normalizeUsername,
  createCredentials,
  verifyCredentials,
  createSessionToken,
  verifySessionToken,
  generateSecret,
  parseCookies,
  serializeSessionCookie,
  clearSessionCookie,
};

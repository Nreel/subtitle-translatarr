'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { App } = require('../core/app');
const {
  createSessionToken,
  verifySessionToken,
  parseCookies,
  serializeSessionCookie,
  clearSessionCookie,
  DEFAULT_SESSION_TTL_MS,
} = require('../core/auth');

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https: http:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
};

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, statusCode, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(statusCode, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-cache',
    ...SECURITY_HEADERS,
  });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        failed = true;
        reject(httpError(413, 'request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', (error) => {
      if (failed) return;
      failed = true;
      reject(error);
    });
    req.on('end', () => {
      if (failed) return;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}

async function readJsonBody(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('body must be a JSON object');
    }
    return parsed;
  } catch (error) {
    throw httpError(400, `invalid JSON body: ${error.message}`);
  }
}

function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw httpError(400, 'invalid URL encoding');
  }
}

function createHttpServer({ app, staticDir = path.join(__dirname, '..', 'web') }) {
  const loginAttempts = new Map();

  function sessionOf(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const token = cookies.st_session;
    if (!token) return null;
    const result = verifySessionToken(app.settings.getSessionSecret(), token);
    return result.ok ? result : null;
  }

  function requireSession(req) {
    const session = sessionOf(req);
    if (!session) throw httpError(401, 'unauthorized');
    return session;
  }

  function checkLoginRate(ip) {
    const now = Date.now();
    const entry = loginAttempts.get(ip);
    if (!entry || entry.resetAt <= now) {
      const fresh = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
      loginAttempts.set(ip, fresh);
      return fresh;
    }
    return entry;
  }

  function cookieHeader(req, token) {
    const secure = process.env.COOKIE_SECURE === '1' || Boolean(req.socket.encrypted);
    return serializeSessionCookie(token, { maxAgeMs: DEFAULT_SESSION_TTL_MS, secure });
  }

  async function handleApi(req, res, url) {
    const method = req.method || 'GET';
    const pathname = url.pathname;

    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, app.health());
      return true;
    }

    if (method === 'POST' && pathname === '/api/login') {
      const ip = req.socket.remoteAddress || 'unknown';
      const rate = checkLoginRate(ip);
      if (rate.count >= LOGIN_MAX_ATTEMPTS) {
        sendJson(res, 429, { error: 'Too many login attempts. Try again later.' });
        return true;
      }
      const body = await readJsonBody(req);
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!username || !password || !app.settings.verifyLogin(username, password)) {
        rate.count += 1;
        sendJson(res, 401, { error: 'Invalid username or password.' });
        return true;
      }
      rate.count = 0;
      const storedUsername = app.settings.getAuth().username;
      const token = createSessionToken(app.settings.getSessionSecret(), storedUsername);
      sendJson(res, 200, { ok: true, username: storedUsername }, {
        'Set-Cookie': cookieHeader(req, token),
      });
      return true;
    }

    if (method === 'POST' && pathname === '/api/logout') {
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
      return true;
    }

    // Everything below requires an authenticated session.
    const session = requireSession(req);

    if (method === 'GET' && pathname === '/api/me') {
      sendJson(res, 200, { username: session.username });
      return true;
    }

    if (method === 'POST' && pathname === '/api/account') {
      const body = await readJsonBody(req);
      const result = app.changeAccount(body);
      const token = createSessionToken(app.settings.getSessionSecret(), result.username);
      sendJson(res, 200, { ok: true, username: result.username }, {
        'Set-Cookie': cookieHeader(req, token),
      });
      return true;
    }

    if (method === 'GET' && pathname === '/api/overview') {
      sendJson(res, 200, app.overview());
      return true;
    }

    if (method === 'GET' && pathname === '/api/settings') {
      sendJson(res, 200, app.settingsView());
      return true;
    }

    if (method === 'PUT' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      const settings = await app.updateSettings(body);
      sendJson(res, 200, { ok: true, settings });
      return true;
    }

    if (method === 'POST' && pathname === '/api/audio/test') {
      const body = await readJsonBody(req);
      sendJson(res, 200, await app.testAudioConnection(body?.audio ?? {}));
      return true;
    }

    if (method === 'POST' && pathname === '/api/backends/test') {
      const body = await readJsonBody(req);
      const result = await app.testBackend(body.backend);
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/library/scan') {
      const body = await readJsonBody(req);
      if (body.force !== undefined && typeof body.force !== 'boolean') {
        throw httpError(400, 'force must be a boolean');
      }
      const result = app.scanAllFiles({ force: body.force === true });
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/library/scan/cancel') {
      sendJson(res, 200, app.cancelScan());
      return true;
    }

    if (method === 'POST' && pathname === '/api/arr/sync') {
      const body = await readJsonBody(req);
      let sources = null;
      if (body.source !== undefined && body.source !== null && body.source !== '') {
        if (body.source !== 'sonarr' && body.source !== 'radarr') {
          throw httpError(400, 'invalid arr source');
        }
        sources = [body.source];
      }
      const result = await app.syncArr({ sources });
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/bazarr/test') {
      const result = await app.testBazarr();
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/metadata/test') {
      const body = await readJsonBody(req);
      const providerId = typeof body.providerId === 'string' ? body.providerId.trim() : '';
      if (!providerId) throw httpError(400, 'providerId is required');
      const override = body.credentials && typeof body.credentials === 'object' && !Array.isArray(body.credentials)
        ? body.credentials
        : null;
      const result = await app.testMetadataProvider(providerId, override);
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/arr/test') {
      const body = await readJsonBody(req);
      const source = typeof body.source === 'string' ? body.source.trim() : '';
      if (!['sonarr', 'radarr', 'bazarr'].includes(source)) throw httpError(400, 'source must be sonarr, radarr or bazarr');
      const override = {};
      if (typeof body.url === 'string' && body.url.trim()) override.url = body.url.trim();
      if (typeof body.apiKey === 'string' && body.apiKey.trim()) override.apiKey = body.apiKey.trim();
      const result = await app.testArrConnection(
        source,
        Object.keys(override).length ? override : null,
      );
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/arr/tokens/regenerate') {
      const body = await readJsonBody(req);
      const source = typeof body.source === 'string' ? body.source.trim() : '';
      if (!['sonarr', 'radarr', 'bazarr'].includes(source)) {
        throw httpError(400, 'invalid webhook source');
      }
      app.settings.regenerateWebhookToken(source);
      sendJson(res, 200, { ok: true, settings: app.settingsView() });
      return true;
    }

    let match = /^\/api\/titles\/([^/]+)$/.exec(pathname);
    if (match && method === 'GET') {
      const id = decodeSegment(match[1]);
      const title = app.titleView(id);
      if (!title) throw httpError(404, 'Title not found');
      sendJson(res, 200, { title });
      return true;
    }

    match = /^\/api\/titles\/([^/]+)\/rescan$/.exec(pathname);
    if (match && method === 'POST') {
      const id = decodeSegment(match[1]);
      const files = await app.refreshTitle(id);
      sendJson(res, 200, { ok: true, files });
      return true;
    }

    match = /^\/api\/titles\/([^/]+)\/context$/.exec(pathname);
    if (match && method === 'PUT') {
      const id = decodeSegment(match[1]);
      const body = await readJsonBody(req);
      const title = app.saveContext(id, body.profile, body.season);
      sendJson(res, 200, { ok: true, title });
      return true;
    }

    match = /^\/api\/titles\/([^/]+)\/context\/generate$/.exec(pathname);
    if (match && method === 'POST') {
      const id = decodeSegment(match[1]);
      const body = await readJsonBody(req);
      const result = app.queueContext(id, body.season);
      sendJson(res, 200, {
        ok: true,
        jobId: result.jobId,
        queued: result.queued,
        seasonNumber: result.seasonNumber ?? null,
        seasonLabel: result.seasonLabel ?? null,
        ...(result.reason ? { reason: result.reason } : {}),
      });
      return true;
    }

    match = /^\/api\/titles\/([^/]+)\/queue$/.exec(pathname);
    if (match && method === 'POST') {
      const id = decodeSegment(match[1]);
      const body = await readJsonBody(req);
      if (!Array.isArray(body.files)) throw httpError(400, 'files must be an array');
      const result = app.queueSelectedTranslations(id, body.files);
      sendJson(res, 200, result);
      return true;
    }

    match = /^\/api\/titles\/([^/]+)\/files\/([^/]+)\/audio-cache$/.exec(pathname);
    if (match && method === 'DELETE') {
      const result = await app.clearAudioCache(decodeSegment(match[1]), decodeSegment(match[2]));
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    match = /^\/api\/titles\/([^/]+)\/files\/([^/]+)\/translate$/.exec(pathname);
    if (match && method === 'POST') {
      const id = decodeSegment(match[1]);
      const fileId = decodeSegment(match[2]);
      const body = await readJsonBody(req);
      const result = app.queueTranslation(id, fileId, body.trackId, {
        replaceTarget: body.replaceTarget === true,
        identifySpeakers: body.identifySpeakers === true,
        refreshAudio: body.refreshAudio === true,
      });
      sendJson(res, 200, { ok: true, jobId: result.jobId });
      return true;
    }

    match = /^\/api\/titles\/([^/]+)\/files\/([^/]+)\/tracks\/([^/]+)\/(analysis|request)$/.exec(pathname);
    if (match && method === 'GET') {
      const data = await app.inspectTrack(decodeSegment(match[1]), decodeSegment(match[2]), decodeSegment(match[3]), match[4]);
      sendJson(res, 200, data);
      return true;
    }

    match = /^\/api\/titles\/([^/]+)\/files\/([^/]+)\/tracks\/([^/]+)\/preview$/.exec(pathname);
    if (match && method === 'GET') {
      const id = decodeSegment(match[1]);
      const fileId = decodeSegment(match[2]);
      const trackId = decodeSegment(match[3]);
      const preview = await app.previewTrack(id, fileId, trackId);
      sendJson(res, 200, { ok: true, ...preview });
      return true;
    }

    if (method === 'POST' && pathname === '/api/queue/missing') {
      const body = await readJsonBody(req);
      if (body.titleId !== undefined && body.titleId !== null && typeof body.titleId !== 'string') {
        throw httpError(400, 'titleId must be a string');
      }
      const result = app.queueMissingTranslations({
        titleId: typeof body.titleId === 'string' ? body.titleId : null,
      });
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/queue/mismatches') {
      const body = await readJsonBody(req);
      if (body.titleId !== undefined && body.titleId !== null && typeof body.titleId !== 'string') {
        throw httpError(400, 'titleId must be a string');
      }
      if (body.fileId !== undefined && body.fileId !== null && typeof body.fileId !== 'string') {
        throw httpError(400, 'fileId must be a string');
      }
      const result = app.queueMismatchedTranslations({
        titleId: typeof body.titleId === 'string' ? body.titleId : null,
        fileId: typeof body.fileId === 'string' ? body.fileId : null,
      });
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/queue/clear') {
      sendJson(res, 200, app.clearQueue());
      return true;
    }

    if (method === 'GET' && pathname === '/api/queue/history') {
      sendJson(res, 200, app.searchHistory(Object.fromEntries(url.searchParams)));
      return true;
    }

    if (method === 'POST' && pathname === '/api/queue/history/clear') {
      sendJson(res, 200, app.clearHistory());
      return true;
    }

    if (method === 'POST' && pathname === '/api/queue/requeue') {
      sendJson(res, 200, app.requeueQueue());
      return true;
    }

    match = /^\/api\/queue\/([^/]+)\/cancel$/.exec(pathname);
    if (match && method === 'POST') {
      const jobId = decodeSegment(match[1]);
      app.cancelJob(jobId);
      sendJson(res, 200, { ok: true });
      return true;
    }

    return false;
  }

  async function handleRequest(req, res) {
    const method = req.method || 'GET';
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'invalid URL' });
      return;
    }
    const pathname = url.pathname;

    // Webhook endpoints (token-authenticated, no session cookie).
    const hookMatch = /^\/hooks\/(sonarr|radarr|bazarr)(?:\/([^/]+))?$/.exec(pathname);
    if (hookMatch && method === 'POST') {
      const source = hookMatch[1];
      const pathToken = hookMatch[2] ? decodeSegment(hookMatch[2]) : '';
      const body = await readJsonBody(req);
      const query = Object.fromEntries(url.searchParams.entries());
      const token = pathToken
        || (typeof body.token === 'string' ? body.token : '')
        || (typeof query.token === 'string' ? query.token : '')
        || (typeof req.headers['x-webhook-token'] === 'string' ? req.headers['x-webhook-token'] : '');
      const result = app.acceptWebhook(source, token, body, query);
      sendJson(res, 200, result);
      return;
    }

    // Bazarr Apprise JSON notifications post to the service root.
    if (method === 'POST' && pathname === '/') {
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const body = await readJsonBody(req);
        const query = Object.fromEntries(url.searchParams.entries());
        const token = (typeof body.token === 'string' ? body.token : '')
          || (typeof query.token === 'string' ? query.token : '')
          || (typeof req.headers['x-webhook-token'] === 'string' ? req.headers['x-webhook-token'] : '');
        const result = app.acceptWebhook('bazarr', token, body, query);
        sendJson(res, 200, result);
        return;
      }
    }

    if (pathname.startsWith('/api/')) {
      const handled = await handleApi(req, res, url);
      if (!handled) throw httpError(404, 'not found');
      return;
    }

    if (method === 'GET' || method === 'HEAD') {
      const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      if (/^[A-Za-z0-9._/-]+$/.test(relative) && !relative.split('/').includes('..')) {
        const rootDir = path.resolve(staticDir);
        const filePath = path.resolve(rootDir, relative);
        const allowed = filePath.startsWith(rootDir + path.sep);
        const type = STATIC_TYPES[path.extname(filePath).toLowerCase()];
        if (allowed && type) {
          let content;
          try {
            content = fs.readFileSync(filePath);
          } catch {
            sendText(res, 404, 'not found');
            return;
          }
          res.writeHead(200, {
            'Content-Type': type,
            'Content-Length': content.length,
            'Cache-Control': 'no-cache',
            ...SECURITY_HEADERS,
          });
          if (method === 'HEAD') res.end();
          else res.end(content);
          return;
        }
      }
    }

    throw httpError(404, 'not found');
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
      if (statusCode >= 500) {
        console.error(`[server] ${req.method} ${req.url} failed:`, error);
      }
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          // ignore
        }
        return;
      }
      sendJson(res, statusCode, { error: error?.message || 'internal error' });
    });
  });

  return server;
}

async function main() {
  const dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
  const port = Number(process.env.PORT) || 5760;
  const host = process.env.HOST || '0.0.0.0';
  const app = new App({ dataDir, env: process.env, logger: console });
  app.start();
  const server = createHttpServer({ app });
  server.listen(port, host, () => {
    console.log(`subtitle-translatarr listening on http://${host}:${port}`);
    console.log(`Data directory: ${dataDir}`);
  });

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`Received ${signal}, shutting down…`);
    try {
      await app.stop();
    } catch (error) {
      console.error('error while stopping app:', error);
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  main().catch((error) => {
    console.error('fatal startup error:', error);
    process.exit(1);
  });
}

module.exports = { createHttpServer, main };

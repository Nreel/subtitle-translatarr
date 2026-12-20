'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { App } = require('../src/core/app');
const { createHttpServer } = require('../src/server/index');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

const fakeTools = { ffmpeg: '/usr/bin/ffmpeg', ffprobe: '/usr/bin/ffprobe', version: 'test', error: null };
const silentLogger = { info() {}, warn() {}, error() {} };

async function startTestServer({ dir: existingDir = null } = {}) {
  const dir = existingDir || fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-server-'));
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret-password' },
    tools: fakeTools,
    fetchImpl: (url, options) => {
      const text = String(url);
      if (text.includes('127.0.0.1') || text.includes('localhost')) return fetch(url, options);
      return Promise.reject(new Error('external disabled'));
    },
    logger: silentLogger,
  });
  app.start();
  const server = createHttpServer({ app });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  return {
    app,
    base,
    dir,
    async close() {
      await app.stop();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function login(base, username = 'admin', password = 'secret-password') {
  const response = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await response.json();
  const cookie = (response.headers.get('set-cookie') || '').split(';')[0];
  return { response, body, cookie };
}

function authed(base, cookie) {
  return async (pathname, options = {}) => {
    const headers = { ...(options.headers || {}), Cookie: cookie };
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    return fetch(`${base}${pathname}`, { ...options, headers });
  };
}

test('server requires login and serves the SPA', async () => {
  const ctx = await startTestServer();
  try {
    const health = await fetch(`${ctx.base}/api/health`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.ffmpeg, true);

    const unauthorized = await fetch(`${ctx.base}/api/overview`);
    assert.equal(unauthorized.status, 401);
    assert.equal((await unauthorized.json()).error, 'unauthorized');

    const page = await fetch(`${ctx.base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /<title>/i);

    const moduleResponse = await fetch(`${ctx.base}/js/main.js`);
    assert.equal(moduleResponse.status, 200);
    assert.match(moduleResponse.headers.get('content-type'), /javascript/);

    const cssResponse = await fetch(`${ctx.base}/css/base.css`);
    assert.equal(cssResponse.status, 200);
    assert.match(cssResponse.headers.get('content-type'), /text\/css/);

    const traversal = await fetch(`${ctx.base}/..%2f..%2fpackage.json`);
    assert.equal(traversal.status, 404);
  } finally {
    await ctx.close();
  }
});

test('login, session, overview, logout and account password change', async () => {
  const ctx = await startTestServer();
  try {
    const bad = await login(ctx.base, 'admin', 'wrong');
    assert.equal(bad.response.status, 401);
    assert.equal(bad.cookie, '');

    const good = await login(ctx.base);
    assert.equal(good.response.status, 200);
    assert.equal(good.body.ok, true);
    assert.match(good.cookie, /^st_session=/);
    const call = authed(ctx.base, good.cookie);

    const me = await call('/api/me');
    assert.equal(me.status, 200);
    assert.deepEqual(await me.json(), { username: 'admin' });

    const overview = await call('/api/overview');
    assert.equal(overview.status, 200);
    const data = await overview.json();
    for (const key of ['worker', 'backends', 'tools', 'languageProfile', 'activeJobs', 'history', 'titles', 'events', 'statusBar']) {
      assert.ok(key in data, `overview has ${key}`);
    }
    assert.equal(data.statusBar.notificationSeconds, 10);
    assert.equal(data.worker.waitingForBackend, false);

    const wrongCurrent = await call('/api/account', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: 'nope', password: 'new-secret' }),
    });
    assert.equal(wrongCurrent.status, 401);

    const changed = await call('/api/account', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: 'secret-password', username: 'owner', password: 'new-secret' }),
    });
    assert.equal(changed.status, 200);
    assert.equal((await changed.json()).username, 'owner');
    const newCookie = (changed.headers.get('set-cookie') || '').split(';')[0];
    assert.match(newCookie, /^st_session=/);

    // Old password no longer works; new one does.
    const oldLogin = await login(ctx.base, 'owner', 'secret-password');
    assert.equal(oldLogin.response.status, 401);
    const newLogin = await login(ctx.base, 'owner', 'new-secret');
    assert.equal(newLogin.response.status, 200);

    const logout = await call('/api/logout', { method: 'POST' });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie') || '', /Max-Age=0/);
  } finally {
    await ctx.close();
  }
});

test('settings API redacts backend keys, saves providers/mappings and tests backends', async () => {
  const ctx = await startTestServer();
  const mock = await startMockOpenAICompatible({ catalogue: false });
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);

    const put = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        languageProfile: { targetLang: 'ru', sourceLanguages: ['ja', 'en'], preferDialogue: false },
        output: { format: 'srt' },
        backends: [{ id: 'pc1', name: 'PC 1', baseUrl: mock.url, apiKey: 'top-secret', model: 'translate-gemma-4-sub-e4b' }],
        metadata: { providers: ['tmdb', 'anilist'], credentials: { tmdb: { apiKey: 'tmdb-key' } } },
        arr: { pathMappings: [{ from: '/tv', to: '/media/tv' }] },
      }),
    });
    assert.equal(put.status, 200);
    const saved = await put.json();
    assert.equal(saved.settings.languageProfile.targetLang, 'RU');
    assert.deepEqual(saved.settings.languageProfile.sourceLanguages, ['JA', 'EN']);
    assert.equal(saved.settings.output.format, 'srt');
    assert.equal(saved.settings.backends[0].hasApiKey, true);
    assert.equal('apiKey' in saved.settings.backends[0], false);
    assert.equal(JSON.stringify(saved).includes('top-secret'), false);
    assert.equal(saved.settings.metadata.availableProviders.find((p) => p.id === 'tmdb').configured, true);
    assert.deepEqual(saved.settings.arr.pathMappings, [{ from: '/tv', to: '/media/tv' }]);
    assert.match(saved.settings.arr.webhooks.sonarr, /^\/hooks\/sonarr\//);

    const get = await call('/api/settings');
    const fetched = await get.json();
    assert.equal(fetched.backends.length, 1);
    assert.equal('apiKey' in fetched.backends[0], false);
    assert.equal(fetched.tools.ffmpeg, true);

    // Testing the saved backend draft without apiKey uses the stored key.
    const tested = await call('/api/backends/test', {
      method: 'POST',
      body: JSON.stringify({
        backend: { id: 'pc1', name: 'PC 1', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b' },
      }),
    });
    assert.equal(tested.status, 200);
    const testResult = await tested.json();
    assert.equal(testResult.ok, true);
    assert.equal(testResult.model, 'translate-gemma-4-sub-e4b');
    assert.ok(testResult.models.some((model) => model.id === 'translate-gemma-4-sub-e4b'));

    // Updating the backend without apiKey preserves the key.
    const update = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        backends: [{ id: 'pc1', name: 'Renamed', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b' }],
      }),
    });
    assert.equal(update.status, 200);
    assert.equal(ctx.app.settings.getBackends()[0].apiKey, 'top-secret');
    assert.equal(ctx.app.settings.getBackends()[0].name, 'Renamed');
  } finally {
    await mock.close();
    await ctx.close();
  }
});

test('settings API exposes and persists library monitor mode and status bar visibility', async () => {
  const ctx = await startTestServer();
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);
    const initial = await (await call('/api/settings')).json();
    assert.deepEqual(initial.library, { monitorMode: 'monitored' });
    assert.equal(initial.statusBar.show.scans, true);

    const put = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        library: { monitorMode: 'all' },
        statusBar: { show: { webhooks: false } },
      }),
    });
    assert.equal(put.status, 200);
    const saved = await put.json();
    assert.equal(saved.settings.library.monitorMode, 'all');
    assert.equal(saved.settings.statusBar.show.webhooks, false);
    assert.equal(saved.settings.statusBar.show.jobs, true);

    const invalid = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ library: { monitorMode: 'invalid' } }),
    });
    assert.equal(invalid.status, 200);
    assert.equal((await invalid.json()).settings.library.monitorMode, 'monitored');
  } finally {
    await ctx.close();
  }
});

test('queue clear and requeue routes honor library monitor mode and current profile', async () => {
  const ctx = await startTestServer();
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);
    const put = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        languageProfile: { targetLang: 'ru', sourceLanguages: ['en'], preferDialogue: true },
        library: { monitorMode: 'monitored' },
        queue: { autoContext: false },
      }),
    });
    assert.equal(put.status, 200);

    const track = (id) => ({
      id, translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass',
    });
    const now = new Date().toISOString();
    ctx.app.state.titles['sonarr:900'] = {
      id: 'sonarr:900', source: 'sonarr', kind: 'series', title: 'Monitored Show', monitored: true,
      path: '/media/show', contexts: {}, updatedAt: now,
      files: {
        f1: {
          id: 'f1', path: '/media/show/e1.mkv', exists: true, scanned: true, hasTargetSub: false,
          monitored: true, tracks: [track('t1')], manualTrackId: null,
          selectedTrackId: null, selectedSource: null, selectionReason: null,
        },
        f2: {
          id: 'f2', path: '/media/show/e2.mkv', exists: true, scanned: true, hasTargetSub: false,
          monitored: false, tracks: [track('t2')], manualTrackId: null,
          selectedTrackId: null, selectedSource: null, selectionReason: null,
        },
      },
    };
    ctx.app.state.titles['sonarr:901'] = {
      id: 'sonarr:901', source: 'sonarr', kind: 'series', title: 'Unmonitored Show', monitored: false,
      path: '/media/other', contexts: {}, updatedAt: now,
      files: {
        f3: {
          id: 'f3', path: '/media/other/e3.mkv', exists: true, scanned: true, hasTargetSub: false,
          monitored: true, tracks: [track('t3')], manualTrackId: null,
          selectedTrackId: null, selectedSource: null, selectionReason: null,
        },
      },
    };
    const oldJob = ctx.app.queue.enqueueTranslate({
      titleId: 'sonarr:900', titleName: 'Monitored Show', kind: 'series',
      filePath: '/media/show/e1.mkv', trackId: 't1', trackLabel: 'EN',
    });
    assert.equal(oldJob.created, true);

    const requeueResponse = await call('/api/queue/requeue', { method: 'POST' });
    assert.equal(requeueResponse.status, 200);
    const requeued = await requeueResponse.json();
    assert.equal(requeued.ok, true);
    assert.equal(requeued.cleared, 1);
    assert.equal(requeued.queued, 1);
    assert.equal(requeued.unmonitored, 2);
    assert.equal(requeued.unscanned, 0);
    assert.equal(requeued.files, 1);
    assert.equal(requeued.titles, 1);
    const oldHistory = ctx.app.state.history.find((entry) => entry.id === oldJob.job.id);
    assert.equal(oldHistory.state, 'skipped');
    assert.match(oldHistory.reason, /Requeued for the current library monitor mode and language profile/);
    const active = ctx.app.state.queue.filter((entry) => entry.type === 'translate');
    assert.equal(active.length, 1);
    assert.equal(active[0].filePath, '/media/show/e1.mkv');

    const clearResponse = await call('/api/queue/clear', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(clearResponse.status, 200);
    assert.deepEqual(await clearResponse.json(), { ok: true, cleared: 1 });
    assert.equal(ctx.app.state.queue.length, 0);
    const clearHistory = ctx.app.state.history.find((entry) => entry.id === active[0].id);
    assert.equal(clearHistory.state, 'cancelled');
    assert.equal(clearHistory.reason, 'Queue cleared by user');

    await call('/api/settings', { method: 'PUT', body: JSON.stringify({ library: { monitorMode: 'none' } }) });
    const noneResponse = await call('/api/queue/requeue', { method: 'POST' });
    assert.equal(noneResponse.status, 200);
    const none = await noneResponse.json();
    assert.equal(none.ok, true);
    assert.equal(none.queued, 0);
    assert.equal(none.unmonitored, 3);
    assert.equal(ctx.app.state.queue.length, 0);
  } finally {
    await ctx.close();
  }
});

test('queue mismatches route queues verified target-language mismatches', async () => {
  const ctx = await startTestServer();
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);
    const put = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        languageProfile: { targetLang: 'ru', sourceLanguages: ['en'], preferDialogue: true, verifyTargetSubtitles: true },
        library: { monitorMode: 'none' },
        queue: { autoContext: false },
      }),
    });
    assert.equal(put.status, 200);
    const now = new Date().toISOString();
    ctx.app.state.titles['sonarr:910'] = {
      id: 'sonarr:910', source: 'sonarr', kind: 'series', title: 'Mismatch Show', monitored: true,
      path: '/media/mismatch', contexts: {}, updatedAt: now,
      files: {
        f1: {
          id: 'f1', path: '/media/mismatch/e1.mkv', exists: true, scanned: true, hasTargetSub: true,
          monitored: true, manualTrackId: null, selectedTrackId: null, selectedSource: null, selectionReason: null,
          tracks: [
            { id: 'en', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'srt' },
            { id: 'ru', translatable: true, language: { code: 'RU' }, source: 'sidecar', format: 'srt', path: '/media/mismatch/e1.ru.srt' },
          ],
          targetVerification: {
            targetLang: 'RU',
            mode: 'app',
            status: 'mismatch',
            summary: 'Target subtitle language mismatch: expected Russian (RU), detected English (EN) by app detection',
            tracks: [{ trackId: 'ru', status: 'mismatch', detected: { code: 'EN', name: 'English', by: 'app' }, detectedBy: 'app' }],
          },
        },
      },
    };
    const response = await call('/api/queue/mismatches', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.ok, true);
    assert.equal(result.queued, 1);
    assert.equal(result.mismatches, 1);
    const job = ctx.app.state.queue.find((entry) => entry.type === 'translate');
    assert.ok(job && job.replaceMismatch === true);
    assert.equal(job.trackId, 'en');
  } finally {
    await ctx.close();
  }
});

test('translate route replaceTarget re-targets a file with an existing target subtitle', async () => {
  const ctx = await startTestServer();
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);
    const put = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        languageProfile: { targetLang: 'ru', sourceLanguages: ['en'], preferDialogue: true },
        library: { monitorMode: 'none' },
        queue: { autoContext: false },
      }),
    });
    assert.equal(put.status, 200);
    const now = new Date().toISOString();
    ctx.app.state.titles['sonarr:911'] = {
      id: 'sonarr:911', source: 'sonarr', kind: 'series', title: 'Replace Show', monitored: true,
      path: '/media/replace', contexts: {}, updatedAt: now,
      files: {
        f1: {
          id: 'f1', path: '/media/replace/e1.mkv', exists: true, scanned: true, hasTargetSub: true,
          monitored: true, manualTrackId: null, selectedTrackId: null, selectedSource: null, selectionReason: null,
          tracks: [
            { id: 'en', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'srt' },
            { id: 'ru', translatable: true, language: { code: 'RU' }, source: 'sidecar', format: 'srt', path: '/media/replace/e1.ru.srt' },
          ],
        },
      },
    };
    const route = '/api/titles/sonarr:911/files/f1/translate';
    const clear = '/api/titles/sonarr:911/files/f1/audio-cache';
    for (const mode of ['request', 'analysis']) {
      const endpoint = '/api/titles/sonarr:911/files/f1/tracks/en/' + mode;
      assert.equal((await fetch(ctx.base + endpoint)).status, 401);
      assert.equal((await call(endpoint.replace('/en/', '/missing/'))).status, 404);
    }
    assert.equal((await fetch(ctx.base + clear, { method: 'DELETE' })).status, 401);
    assert.equal((await call(clear.replace('f1', 'missing'), { method: 'DELETE' })).status, 404);
    assert.deepEqual(await (await call(clear, { method: 'DELETE' })).json(), { ok: true, removed: 0 });

    const rejected = await call(route, { method: 'POST', body: JSON.stringify({ trackId: 'en' }) });
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, /Target-language subtitle already exists/);
    assert.equal(ctx.app.state.queue.length, 0);

    const response = await call(route, {
      method: 'POST',
      body: JSON.stringify({ trackId: 'en', replaceTarget: true, identifySpeakers: true, refreshAudio: true }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.ok(body.jobId);
    const job = ctx.app.state.queue.find((entry) => entry.id === body.jobId)
      ?? ctx.app.state.history.find((entry) => entry.id === body.jobId);
    assert.ok(job);
    assert.equal(job.replaceTarget, true);
    assert.equal(job.identifySpeakers, true);
    assert.equal(job.refreshAudio, true);
    assert.equal((await call(clear, { method: 'DELETE' })).status, 409);
    assert.equal(ctx.app.settings.getLanguageProfile().identifySpeakers, false);
    assert.equal(job.manual, true);
    assert.equal(job.userQueued, true);
    assert.equal(job.trackId, 'en');
  } finally {
    await ctx.close();
  }
});

test('clear history route requires session and clears history/events while keeping active queue', async () => {
  const ctx = await startTestServer();
  try {
    const unauthorized = await fetch(`${ctx.base}/api/queue/history/clear`, { method: 'POST' });
    assert.equal(unauthorized.status, 401);
    assert.equal((await unauthorized.json()).error, 'unauthorized');

    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);
    const active = ctx.app.queue.enqueueTranslate({
      titleId: 'sonarr:900', titleName: 'Monitored Show', kind: 'series',
      filePath: '/media/show/e1.mkv', trackId: 't1', trackLabel: 'EN',
    });
    assert.equal(active.created, true);
    ctx.app.state.history.push(
      { id: 'tr_done', type: 'translate', titleId: 'sonarr:900', state: 'done' },
      { id: 'ctx_failed', type: 'context', titleId: 'sonarr:900', state: 'failed' },
    );
    ctx.app.recordEvent({ kind: 'webhook', source: 'sonarr', eventType: 'Test', summary: 'webhook test' });
    ctx.app.recordEvent({ kind: 'integration', source: 'radarr', eventType: 'monitor-sync', summary: 'monitor sync' });
    assert.equal(ctx.app.state.history.length, 2);
    const eventCount = ctx.app.state.events.length;
    assert.ok(eventCount >= 2, 'seeded events are present');

    const response = await call('/api/queue/history/clear', { method: 'POST' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, removedJobs: 2, removedEvents: eventCount });
    assert.deepEqual(ctx.app.state.history, []);
    assert.deepEqual(ctx.app.state.events, []);
    assert.equal(
      ctx.app.state.queue.some((job) => job.id === active.job.id),
      true,
      'active queue is untouched',
    );

    const again = await call('/api/queue/history/clear', { method: 'POST' });
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { ok: true, removedJobs: 0, removedEvents: 0 });
  } finally {
    await ctx.close();
  }
});

test('webhooks authenticate by token, accept Test events, process Sonarr actions and Bazarr root posts', async () => {
  const ctx = await startTestServer();
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);

    const badHook = await fetch(`${ctx.base}/hooks/sonarr/not-the-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'Test' }),
    });
    assert.equal(badHook.status, 401);

    const sonarrToken = ctx.app.settings.getWebhookToken('sonarr');
    const testHook = await fetch(`${ctx.base}/hooks/sonarr/${sonarrToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'Test' }),
    });
    assert.equal(testHook.status, 200);
    assert.equal((await testHook.json()).eventType, 'Test');
    await ctx.app.flushEvents();

    const overviewAfterTest = await (await call('/api/overview')).json();
    assert.ok(overviewAfterTest.events.some((event) => event.source === 'sonarr' && /Test webhook/.test(event.summary)));

    // Ignored Sonarr events are accepted and logged without changing the library.
    const grabHook = await fetch(`${ctx.base}/hooks/sonarr/${sonarrToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'Grab', series: { id: 1, title: 'X', path: '/tv/X' }, episodes: [] }),
    });
    assert.equal(grabHook.status, 200);
    await ctx.app.flushEvents();

    // Malformed JSON -> 400; unknown title -> 404.
    const badJson = await fetch(`${ctx.base}/hooks/radarr/${ctx.app.settings.getWebhookToken('radarr')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"broken"',
    });
    assert.equal(badJson.status, 400);
    const missingTitle = await call('/api/titles/nope');
    assert.equal(missingTitle.status, 404);

    // Bazarr Apprise JSON posts to the root with the token in the payload.
    const bazarrToken = ctx.app.settings.getWebhookToken('bazarr');
    const bazarr = await fetch(`${ctx.base}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: bazarrToken, path: '/tv/Unknown/Season 01/ep.mkv', eventType: 'SubtitleDownloaded' }),
    });
    assert.equal(bazarr.status, 200);
    await ctx.app.flushEvents();
    const badBazarr = await fetch(`${ctx.base}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong', path: '/tv/x.mkv' }),
    });
    assert.equal(badBazarr.status, 401);

    // Titles list is present in overview; no manual disk scan API is exposed.
    const overview = await (await call('/api/overview')).json();
    assert.ok(Array.isArray(overview.titles));
    assert.ok(overview.events.some((event) => event.source === 'bazarr'));
  } finally {
    await ctx.close();
  }
});

test('login rate limit kicks in after repeated failures', async () => {
  const ctx = await startTestServer();
  try {
    let lastStatus = 0;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const result = await login(ctx.base, 'admin', 'bad-password');
      lastStatus = result.response.status;
      if (lastStatus === 429) break;
    }
    assert.equal(lastStatus, 429);
  } finally {
    await ctx.close();
  }
});

test('arr sync route pulls titles from configured Sonarr/Radarr APIs', async () => {
  const ctx = await startTestServer();
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([{ id: 6, title: 'Re: ZERO', year: 2016, tvdbId: 305089, path: '/media/Re.Zero', images: [{ coverType: 'poster', remoteUrl: 'https://art.example/rezero.jpg' }] }]));
    } else if (url.pathname === '/api/v3/movie') {
      response.end(JSON.stringify([{ id: 3, title: 'Movie', year: 2025, tmdbId: 42, folderPath: '/movies/Movie' }]));
    } else {
      response.end(JSON.stringify({}));
    }
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);

    const notConfigured = await call('/api/arr/sync', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(notConfigured.status, 400);

    const put = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        arr: {
          sonarr: { url: arrUrl, apiKey: 's-key' },
          radarr: { url: arrUrl, apiKey: 'r-key' },
        },
      }),
    });
    assert.equal(put.status, 200);
    const saved = await put.json();
    assert.equal(saved.settings.arr.sonarr.hasApiKey, true);
    assert.equal(JSON.stringify(saved).includes('s-key'), false);

    const sync = await call('/api/arr/sync', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(sync.status, 200);
    const result = await sync.json();
    assert.equal(result.ok, true);
    assert.equal(result.sonarr.count, 1);
    assert.equal(result.radarr.count, 1);
    assert.equal(result.total, 2);

    const overview = await (await call('/api/overview')).json();
    const byId = new Map(overview.titles.map((title) => [title.id, title]));
    assert.equal(byId.get('sonarr:305089').poster, 'https://art.example/rezero.jpg');
    assert.equal(byId.get('radarr:42').kind, 'movie');
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await ctx.close();
  }
});

test('library scan cancel endpoint stops a running scan and is idempotent', async () => {
  const ctx = await startTestServer();
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);
    const file = { id: 'f1', path: '/media/never.mkv', exists: true, scanned: false, tracks: [] };
    ctx.app.state.titles['sonarr:500'] = {
      id: 'sonarr:500', title: 'Slow Scan', kind: 'series', source: 'sonarr',
      files: { f1: file }, updatedAt: new Date().toISOString(),
    };
    let scanStartedResolve;
    const scanStarted = new Promise((resolve) => { scanStartedResolve = resolve; });
    ctx.app.library.scanFileFast = async (title, entry, { signal } = {}) => {
      scanStartedResolve();
      await new Promise((resolve, reject) => {
        const fail = () => {
          const error = new Error('cancelled');
          error.cancelled = true;
          reject(error);
        };
        if (signal?.aborted) { fail(); return; }
        signal.addEventListener('abort', fail, { once: true });
      });
    };

    const scan = await call('/api/library/scan', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(scan.status, 200);
    const scanBody = await scan.json();
    assert.equal(scanBody.started, true);
    assert.equal(scanBody.files, 1);
    await scanStarted;

    const cancelResponse = await call('/api/library/scan/cancel', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(cancelResponse.status, 200);
    const cancelBody = await cancelResponse.json();
    assert.equal(cancelBody.ok, true);
    assert.equal(cancelBody.started, true);
    assert.equal(cancelBody.cancelling, true);

    assert.equal(await ctx.app.waitFor(() => ctx.app.scanProgress.running === false, { timeoutMs: 3000 }), true);
    const overview = await (await call('/api/overview')).json();
    assert.deepEqual(
      {
        running: overview.libraryScan.running,
        cancelling: overview.libraryScan.cancelling,
        cancelled: overview.libraryScan.cancelled,
        done: overview.libraryScan.done,
        total: overview.libraryScan.total,
      },
      { running: false, cancelling: false, cancelled: true, done: 0, total: 1 },
    );
    assert.equal(file.scanned, false);

    const again = await call('/api/library/scan/cancel', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(again.status, 200);
    const againBody = await again.json();
    assert.equal(againBody.ok, true);
    assert.equal(againBody.started, false);
    assert.equal(againBody.cancelling, false);
  } finally {
    await ctx.close();
  }
});

test('HTTP server restart preserves sessions and saved settings for polling clients', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-server-restart-'));
  let ctx = await startTestServer({ dir });
  try {
    const session = await login(ctx.base);
    const cookie = session.cookie;
    const call = authed(ctx.base, cookie);
    const put = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ preview: { lines: 17 } }),
    });
    assert.equal(put.status, 200);
    const overviewBefore = await (await call('/api/overview')).json();
    assert.equal(overviewBefore.libraryScan.running, false);
    await ctx.close();
    ctx = null;

    ctx = await startTestServer({ dir });
    const me = await fetch(`${ctx.base}/api/me`, { headers: { Cookie: cookie } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).username, 'admin');
    const settings = await (await fetch(`${ctx.base}/api/settings`, { headers: { Cookie: cookie } })).json();
    assert.equal(settings.preview.lines, 17);
    const overviewResp = await fetch(`${ctx.base}/api/overview`, { headers: { Cookie: cookie } });
    assert.equal(overviewResp.status, 200);
    const overviewAfter = await overviewResp.json();
    assert.equal(overviewAfter.libraryScan.running, false);
    assert.ok(Array.isArray(overviewAfter.titles));
  } finally {
    if (ctx) await ctx.close();
  }
});

test('Bazarr API test route saves/uses a separate key and webhook token regeneration invalidates the old URL', async () => {
  const ctx = await startTestServer();
  const bzCalls = [];
  const bzServer = http.createServer(async (request, response) => {
    for await (const _chunk of request) { /* drain */ }
    bzCalls.push({ method: request.method, url: request.url, key: request.headers['x-api-key'] });
    if (request.headers['x-api-key'] !== 'bz-api-key') {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message: 'Not authenticated' }));
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ data: [], total: 3 }));
  });
  await new Promise((resolve) => bzServer.listen(0, '127.0.0.1', resolve));
  const bzUrl = `http://127.0.0.1:${bzServer.address().port}`;
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);
    const put = await call('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ arr: { bazarr: { url: bzUrl, apiKey: 'bz-api-key' } } }),
    });
    assert.equal(put.status, 200);
    const saved = await put.json();
    assert.equal(saved.settings.arr.bazarr.hasApiKey, true);
    assert.equal(JSON.stringify(saved).includes('bz-api-key'), false);
    const test = await call('/api/bazarr/test', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(test.status, 200);
    assert.deepEqual(await test.json(), { ok: true, total: 3, error: null });
    assert.equal(bzCalls[0].key, 'bz-api-key');

    const monitored = await call('/api/arr/test', { method: 'POST', body: JSON.stringify({ source: 'bazarr' }) });
    assert.equal(monitored.status, 200);
    const monitoredBody = await monitored.json();
    assert.equal(monitoredBody.ok, true);
    assert.equal(monitoredBody.error, null);
    assert.equal(monitoredBody.detail.total, 3);

    const oldBazarrToken = ctx.app.settings.getWebhookToken('bazarr');
    const oldSonarrToken = ctx.app.settings.getWebhookToken('sonarr');
    const oldResponse = await fetch(`${ctx.base}/hooks/bazarr/${oldBazarrToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '/media/Show/Show.S01E01.mkv' }),
    });
    assert.equal(oldResponse.status, 200);

    const regen = await call('/api/arr/tokens/regenerate', {
      method: 'POST',
      body: JSON.stringify({ source: 'bazarr' }),
    });
    assert.equal(regen.status, 200);
    const regenBody = await regen.json();
    const newBazarrToken = ctx.app.settings.getWebhookToken('bazarr');
    assert.notEqual(newBazarrToken, oldBazarrToken);
    assert.ok(regenBody.settings.arr.webhooks.bazarr.endsWith(newBazarrToken));
    assert.equal(ctx.app.settings.getWebhookToken('sonarr'), oldSonarrToken, 'other tokens unchanged');
    assert.notEqual(newBazarrToken, 'bz-api-key', 'webhook token is separate from Bazarr API key');

    const rejected = await fetch(`${ctx.base}/hooks/bazarr/${oldBazarrToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '/media/Show/Show.S01E01.mkv' }),
    });
    assert.equal(rejected.status, 401);
    const accepted = await fetch(`${ctx.base}/hooks/bazarr/${newBazarrToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '/media/Show/Show.S01E01.mkv' }),
    });
    assert.equal(accepted.status, 200);
  } finally {
    await ctx.close();
    await new Promise((resolve) => bzServer.close(resolve));
  }
});


test('metadata and arr availability test routes validate input and answer with health status', async () => {
  const ctx = await startTestServer();
  try {
    const session = await login(ctx.base);
    const call = authed(ctx.base, session.cookie);

    const missingProvider = await call('/api/metadata/test', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(missingProvider.status, 400);
    const unknownProvider = await call('/api/metadata/test', {
      method: 'POST', body: JSON.stringify({ providerId: 'nope' }),
    });
    assert.equal(unknownProvider.status, 404);
    const missingKey = await call('/api/metadata/test', {
      method: 'POST', body: JSON.stringify({ providerId: 'tmdb' }),
    });
    assert.equal(missingKey.status, 200);
    const missingKeyBody = await missingKey.json();
    assert.equal(missingKeyBody.ok, false);
    assert.match(missingKeyBody.error, /requires an API key/);

    const invalidArr = await call('/api/arr/test', {
      method: 'POST', body: JSON.stringify({ source: 'nope' }),
    });
    assert.equal(invalidArr.status, 400);
    const unconfiguredArr = await call('/api/arr/test', {
      method: 'POST', body: JSON.stringify({ source: 'sonarr' }),
    });
    assert.equal(unconfiguredArr.status, 200);
    const unconfiguredBody = await unconfiguredArr.json();
    assert.equal(unconfiguredBody.ok, false);
    assert.match(unconfiguredBody.error, /Sonarr URL is not configured/);

    const settingsResponse = await call('/api/settings');
    const settingsBody = await settingsResponse.json();
    assert.equal(settingsBody.metadata.checkIntervalSeconds, 300);
    assert.equal(settingsBody.arr.checkIntervalSeconds, 120);
    assert.equal(settingsBody.metadata.health.tmdb.ok, false);
    assert.equal(settingsBody.arr.health.sonarr.ok, false);

    const overviewResponse = await call('/api/overview');
    const overview = await overviewResponse.json();
    assert.equal(overview.metadataHealth.tmdb.ok, false);
    assert.equal(overview.arrHealth.sonarr.ok, false);
  } finally {
    await ctx.close();
  }
});

test('audio checks authenticate, report GPU mode and isolate draft tests from saved status', async () => {
  const service = http.createServer((req, res) => {
    if (req.url !== '/health' || req.headers['x-audio-probe'] !== '1') return res.writeHead(404).end();
    if (req.headers.authorization !== 'Bearer test-private') return res.writeHead(401).end();
    res.setHeader('X-Audio-Device', 'cuda');
    res.end('ready');
  });
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  const server = await startTestServer();
  try {
    const url = 'http://127.0.0.1:' + service.address().port;
    const api = authed(server.base, (await login(server.base)).cookie);
    const put = await api('/api/settings', { method: 'PUT', body: JSON.stringify({
      audio: { url, token: 'test-private', checkIntervalSeconds: 60 },
      languageProfile: { audioSpeakers: true, audioOffline: 'wait' },
    }) });
    assert.equal(put.status, 200);
    assert.equal((await put.text()).includes('test-private'), false);
    assert.ok(await server.app.waitFor(() => server.app.overview().audioHealth?.ok));
    assert.deepEqual(server.app.overview().audioHealthCheck, { configured: true, automatic: true, checking: false });
    const testAudio = async (audio) => (await api('/api/audio/test', {
      method: 'POST', body: JSON.stringify({ audio }),
    })).json();
    assert.equal((await testAudio({ url })).detail, 'cuda');
    assert.equal((await testAudio({ url })).throttled, true);
    assert.match((await testAudio({ url, token: 'bad' })).error, /token/);
    const settings = await (await api('/api/settings')).json();
    assert.equal(settings.audio.health.detail, 'cuda');
    assert.equal(settings.languageProfile.audioOffline, 'wait');
    assert.equal(settings.audio.hasToken, true);
    assert.equal(JSON.stringify(server.app.overview()).includes('test-private'), false);
  } finally {
    service.close();
    await server.close();
  }
});

test('history search covers all retained jobs and events before paging and respects filters', async () => {
  const ctx = await startTestServer();
  try {
    const path = '/api/queue/history';
    assert.equal((await fetch(ctx.base + path)).status, 401);
    const call = authed(ctx.base, (await login(ctx.base)).cookie);
    const search = async (params) => {
      const res = await call(path + '?' + new URLSearchParams(params));
      assert.equal(res.status, 200);
      return res.json();
    };
    ctx.app.state.history = Array.from({ length: 200 }, (_, i) => ({
      id: 'job' + i, type: 'translate', state: i === 199 ? 'failed' : 'done',
      titleName: i >= 180 ? 'Old series' : 'Current', episodeLabel: 'Episode ' + i,
      warnings: i === 199 ? ['Needle'] : [], privateField: 'private',
    }));
    ctx.app.state.events = Array.from({ length: 100 }, (_, i) => ({
      id: 'evt' + i, kind: 'queue', eventType: 'done', summary: 'Event ' + i,
      ok: i !== 99, error: i === 99 ? 'Needle' : null,
    }));
    assert.equal(ctx.app.overview().history.length, 50);
    const result = await search({ q: '  NEEDLE  ' });
    assert.deepEqual(result.history.map(j => j.id), ['job199']);
    assert.deepEqual(result.events.map(e => e.id), ['evt99']);
    assert.equal(result.history[0].privateField, undefined);
    const jobs = await search({ q: 'old series', category: 'translate' });
    assert.equal(jobs.jobCount, 20);
    assert.equal(jobs.history.length, 10);
    assert.equal(jobs.history[0].id, 'job180');
    assert.equal((await search({ q: 'old series', jobLimit: 20 })).history.at(-1).id, 'job199');
    assert.equal((await search({ category: 'errors', type: '__failed_jobs__' })).eventCount, 0);
    assert.equal((await search({ category: 'errors', type: 'done' })).jobCount, 0);
    assert.equal((await search({ category: 'translate', type: 'failed' })).jobCount, 1);
    assert.equal((await search({ q: 'Episode 199', category: 'events' })).jobCount, 0);
    assert.equal((await search({ q: 'Event', eventLimit: 25 })).events.length, 25);
    assert.equal((await search({ q: 'private' })).jobCount, 0);
  } finally {
    await ctx.close();
  }
});

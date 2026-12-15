'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { App } = require('../src/core/app');
const { StateStore } = require('../src/core/state');
const { resolveTools } = require('../src/core/ffmpeg');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');
const { makeVideoFixtures, writeSidecar, SRT_EN } = require('./helpers/fixtures');

const tools = resolveTools();
const integrationSkip = !tools.ffmpeg || !tools.ffprobe;
const silentLogger = { info() {}, warn() {}, error() {} };

function localOnlyFetch(url, options) {
  const text = String(url);
  if (text.includes('127.0.0.1') || text.includes('localhost')) {
    return fetch(url, options);
  }
  return Promise.reject(new Error('external metadata disabled in tests'));
}

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function closedBackendUrl() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

function makeApp(dir, options = {}) {
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools,
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  app.start();
  return app;
}

function baseSettings(overrides = {}) {
  return {
    languageProfile: {
      targetLang: 'RU',
      sourceLanguages: ['FR', 'JA', 'EN'],
      preferDialogue: true,
    },
    queue: {
      autoTranslate: true,
      autoContext: true,
      concurrency: 1,
      backendCheckSeconds: 5,
    },
    ...overrides,
  };
}

function sonarrDownloadPayload({ videoPath, seriesId = 1, tvdbId = 101, title = 'Test Show', season = 1, episode = 2, episodeFileId = 10 }) {
  const folder = path.dirname(videoPath);
  return {
    eventType: 'Download',
    series: {
      id: seriesId,
      title,
      path: folder,
      tvdbId,
      tmdbId: 0,
      imdbId: null,
      year: 2024,
      genres: ['Drama'],
      images: [],
    },
    episodes: [{ id: 100, seasonNumber: season, episodeNumber: episode, title: 'Pilot' }],
    episodeFile: {
      id: episodeFileId,
      relativePath: path.basename(videoPath),
      path: videoPath,
      quality: 'WEBDL-1080p',
      size: 1000,
    },
    isUpgrade: false,
  };
}

async function sendWebhook(app, source, payload) {
  const token = app.settings.getWebhookToken(source);
  const result = app.acceptWebhook(source, token, payload);
  await app.flushEvents();
  return result;
}

async function waitForJob(app, predicate, timeoutMs = 20_000) {
  const ok = await app.waitFor(() => app.state.history.some(predicate), { timeoutMs });
  assert.equal(ok, true, `timed out waiting for job history (${app.state.history.map((job) => `${job.type}:${job.state}:${job.reason || job.error || ''}`).join(' | ')})`);
  return app.state.history.find(predicate);
}

test('webhook Download queues context + translation, runs in order and writes the .ass sidecar next to the video', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-e2e-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const events = app.overview().events;
    const hookEvent = events.find((event) => event.kind === 'webhook' && event.source === 'sonarr');
    assert.ok(hookEvent, 'webhook event recorded with source');
    assert.match(hookEvent.summary, /queued 1 translation/, 'webhook event reports what it did');
    assert.ok(events.some((event) => event.kind === 'queue' && event.eventType === 'queued'), 'queue changes are recorded');

    const titleId = 'sonarr:101';
    const title = app.titleView(titleId);
    assert.ok(title, 'title was created from the webhook');
    assert.equal(title.files.length, 1);
    assert.equal(title.files[0].episodeLabel, 'S01E02 - Pilot');
    assert.equal(title.contextJob?.type, 'context');

    const finished = await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.type === 'context' && job.state === 'done')
        && app.state.history.some((job) => job.type === 'translate' && job.state === 'done'),
      { timeoutMs: 25_000 },
    );
    assert.equal(finished, true, `queue did not finish: ${JSON.stringify(app.overview().activeJobs)} / ${JSON.stringify(app.overview().history)}`);

    const translateJob = app.state.history.find((job) => job.type === 'translate' && job.state === 'done');
    const contextJob = app.state.history.find((job) => job.type === 'context' && job.state === 'done');
    assert.ok(translateJob.outputPath.endsWith('video.ru.ass'));
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), true);
    assert.match(fs.readFileSync(path.join(dir, 'video.ru.ass'), 'utf8'), /ru: /);
    assert.equal(contextJob.progress.percent, 100);
    assert.ok(contextJob.finishedAt <= translateJob.startedAt, 'translation waited for context');

    const view = app.titleView(titleId);
    assert.equal(view.files[0].hasTargetSub, true);
    assert.equal(view.files[0].selectedTrackId, null);
    assert.ok(view.context.profile, 'context profile stored');
    assert.equal(view.context.profile.synopsis, 'Students run a radio club.');
    assert.ok(view.context.profile.glossary.length > 0);
    assert.ok(mock.requests.some((request) => request.contextRequest === true));
    assert.ok(mock.requests.some((request) => !request.contextRequest));

    const doneOverview = app.overview();
    const translateView = doneOverview.history.find((job) => job.id === translateJob.id);
    const contextView = doneOverview.history.find((job) => job.id === contextJob.id);
    assert.equal(translateView.target.titleId, titleId);
    assert.equal(translateView.target.seasonKey, '1');
    assert.ok(translateView.target.fileId, 'translation target includes the file id');
    assert.equal(translateView.fileId, translateView.target.fileId);
    assert.match(translateView.target.href, /^#\/titles\/sonarr%3A101\?/);
    assert.match(translateView.target.href, /focus=file/);
    assert.match(translateView.target.href, new RegExp(`file=${translateView.target.fileId}`));
    assert.equal(contextView.target.titleId, titleId);
    assert.equal(contextView.target.seasonKey, '1');
    assert.match(contextView.target.href, /focus=context/);
    const doneEvent = doneOverview.events.find((event) => event.jobId === translateJob.id && event.eventType === 'done');
    assert.equal(doneEvent.target.href, translateView.target.href, 'queue event carries the job navigation target');
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('offline backends leave jobs queued without failing and start them when a backend comes online', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-offline-');
  const { video } = await makeVideoFixtures(dir);
  const offlineUrl = await closedBackendUrl();
  const app = makeApp(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline PC', baseUrl: offlineUrl, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));

    const waiting = await app.waitFor(
      () => app.state.queue.length === 1
        && app.state.queue[0].type === 'translate'
        && app.worker.workerState.waitingForBackend === true,
      { timeoutMs: 15_000 },
    );
    assert.equal(waiting, true);
    const queuedJob = app.state.queue[0];
    assert.equal(queuedJob.state, 'queued');
    const activeJobView = app.overview().activeJobs.find((job) => job.id === queuedJob.id);
    assert.ok(activeJobView.target, 'active job exposes a title navigation target');
    assert.match(activeJobView.target.href, /^#\/titles\/sonarr%3A101\?/);
    assert.match(activeJobView.target.href, /focus=file/);
    assert.ok(activeJobView.target.fileId);
    assert.equal(queuedJob.progress.phase, 'waiting');
    assert.equal(app.state.history.length, 0, 'no failed jobs recorded while offline');
    assert.equal(app.overview().worker.waitingForBackend, true);
    assert.equal(app.overview().backends[0].health.ok, false);

    // Bring a healthy backend into the priority list; the queued job starts automatically.
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Online PC', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    const done = await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.id === queuedJob.id && job.state === 'done'),
      { timeoutMs: 25_000 },
    );
    assert.equal(done, true);
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), true);
    assert.equal(app.overview().worker.waitingForBackend, false);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('offline queue accumulates jobs and Bazarr target-sub updates prune only the satisfied file', { skip: integrationSkip }, async () => {
  const dir1 = tempDir('translatarr-app-queue-bz1-');
  const dir2 = tempDir('translatarr-app-queue-bz2-');
  const { video: video1 } = await makeVideoFixtures(dir1);
  const { video: video2 } = await makeVideoFixtures(dir2);
  const offlineUrl = await closedBackendUrl();
  const app = makeApp(dir1);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline PC', baseUrl: offlineUrl, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video1, seriesId: 1, tvdbId: 101, title: 'Show One' }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video2, seriesId: 2, tvdbId: 202, title: 'Show Two' }));

    assert.equal(await app.waitFor(
      () => app.state.queue.length === 2
        && app.state.queue.every((job) => job.state === 'queued' && job.progress.phase === 'waiting')
        && app.worker.workerState.waitingForBackend === true,
      { timeoutMs: 15_000 },
    ), true, 'both jobs accumulate while the backend is offline');
    assert.equal(app.state.history.length, 0, 'waiting jobs are not failed while offline');
    const job1 = app.state.queue.find((job) => job.titleName === 'Show One');
    const job2 = app.state.queue.find((job) => job.titleName === 'Show Two');
    assert.ok(job1 && job2);

    // Bazarr reports a target-language sidecar for the first file only.
    writeSidecar(dir1, 'video.ru.srt', SRT_EN);
    await sendWebhook(app, 'bazarr', { path: video1, language: 'ru' });
    assert.equal(app.state.queue.some((job) => job.id === job1.id), false, 'satisfied file is removed from the waiting queue');
    assert.deepEqual(app.state.queue.map((job) => job.id), [job2.id], 'unrelated waiting job stays queued');
    const pruned = app.state.history.find((job) => job.id === job1.id);
    assert.equal(pruned.state, 'skipped');
    assert.match(pruned.reason, /Target-language subtitle is already present/);

    // A healthy backend starts only the remaining job; the pruned file is never translated.
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Online PC', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    assert.equal(await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.id === job2.id && job.state === 'done'),
      { timeoutMs: 25_000 },
    ), true);
    assert.equal(fs.existsSync(path.join(dir2, 'video.ru.ass')), true);
    assert.equal(fs.existsSync(path.join(dir1, 'video.ru.ass')), false, 'pruned job never wrote a translated sidecar');
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('Bazarr target subtitle also prunes an auto context job when no files still need translation', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-ctx-prune-');
  const { video } = await makeVideoFixtures(dir);
  const offlineUrl = await closedBackendUrl();
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline PC', baseUrl: offlineUrl, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app.waitFor(
      () => app.state.queue.some((job) => job.type === 'context')
        && app.state.queue.some((job) => job.type === 'translate')
        && app.worker.workerState.waitingForBackend === true,
      { timeoutMs: 15_000 },
    ), true);
    const contextJob = app.state.queue.find((job) => job.type === 'context');
    const translateJob = app.state.queue.find((job) => job.type === 'translate');

    writeSidecar(dir, 'video.ru.srt', SRT_EN);
    await sendWebhook(app, 'bazarr', { path: video, language: 'ru' });
    assert.equal(app.state.queue.length, 0, 'both translation and auto context jobs are removed');
    for (const id of [contextJob.id, translateJob.id]) {
      const skipped = app.state.history.find((job) => job.id === id);
      assert.equal(skipped.state, 'skipped');
      assert.match(skipped.reason, /Target-language subtitle is already present/);
    }
  } finally {
    await app.stop();
  }
});

test('active translation reports live current line and latest translated results', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-live-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false, chatDelayMs: 120 });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{
        name: 'Slow Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b',
        enabled: true, maxLines: 1,
      }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));

    const sawActive = await app.waitFor(() => {
      const job = app.state.queue.find((entry) => entry.type === 'translate');
      const active = job?.progress?.live?.active;
      return Boolean(active && active.source && Number.isFinite(active.from));
    }, { timeoutMs: 10_000 });
    assert.equal(sawActive, true, 'queue progress exposed the line currently being translated');
    const activeJob = app.state.queue.find((entry) => entry.type === 'translate');
    assert.equal(activeJob.progress.live.active.from, 1);
    assert.equal(typeof activeJob.progress.live.active.total, 'number');

    const sawResults = await app.waitFor(() => {
      const job = app.state.queue.find((entry) => entry.type === 'translate');
      return Array.isArray(job?.progress?.live?.results) && job.progress.live.results.length > 0;
    }, { timeoutMs: 10_000 });
    assert.equal(sawResults, true, 'queue progress exposed translated line results as batches finished');
    const liveView = app.overview().activeJobs[0]?.progress?.live;
    assert.ok(liveView);
    assert.ok(Array.isArray(liveView.results));
    assert.ok(liveView.results.some((entry) => entry.source && entry.target && Number.isFinite(entry.line)));

    assert.equal(await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.type === 'translate' && job.state === 'done'),
      { timeoutMs: 20_000 },
    ), true);
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), true);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('Bazarr target subtitle cancels an in-progress translation and prevents output', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-live-cancel-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false, chatDelayMs: 1500 });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Slow Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app.waitFor(() => {
      const job = app.state.queue.find((entry) => entry.type === 'translate');
      return job?.state === 'running' && Boolean(job.progress?.live?.active);
    }, { timeoutMs: 10_000 }), true);
    const jobId = app.state.queue[0].id;

    writeSidecar(dir, 'video.ru.srt', SRT_EN);
    await sendWebhook(app, 'bazarr', { path: video, language: 'ru' });
    assert.equal(await app.waitFor(
      () => app.state.queue.length === 0 && app.state.history.some((job) => job.id === jobId),
      { timeoutMs: 10_000 },
    ), true);
    const skipped = app.state.history.find((job) => job.id === jobId);
    assert.equal(skipped.state, 'skipped');
    assert.match(skipped.reason, /Target-language subtitle is already present/);
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), false, 'cancelled translation writes no sidecar');
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('queueMissingTranslations queues scanned missing files globally and by title with dedupe', { skip: integrationSkip }, async () => {
  const dir1 = tempDir('translatarr-app-missing-1-');
  const dir2 = tempDir('translatarr-app-missing-2-');
  const { video: video1 } = await makeVideoFixtures(dir1);
  const { video: video2 } = await makeVideoFixtures(dir2);
  writeSidecar(dir2, 'video.ru.srt', SRT_EN);
  const app = makeApp(dir1);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video1, seriesId: 1, tvdbId: 101, title: 'Missing One' }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video2, seriesId: 2, tvdbId: 202, title: 'Has Target' }));

    const overview = app.overview();
    const missingTitle = overview.titles.find((entry) => entry.id === 'sonarr:101');
    const targetTitle = overview.titles.find((entry) => entry.id === 'sonarr:202');
    assert.equal(missingTitle.queueableMissingCount, 1);
    assert.equal(targetTitle.queueableMissingCount, 0);

    const all = app.queueMissingTranslations();
    assert.equal(all.queued, 1);
    assert.equal(all.files, 1);
    assert.equal(all.titles, 1);
    assert.equal(all.alreadyTarget, 1);
    assert.equal(app.state.queue.length, 1);
    assert.match(app.state.queue[0].filePath, /video\.mkv$/);

    const again = app.queueMissingTranslations();
    assert.equal(again.queued, 0);
    assert.equal(again.alreadyQueued, 1);
    assert.equal(again.alreadyTarget, 1);
    assert.equal(app.state.queue.length, 1, 're-running does not duplicate queued work');

    const targetOnly = app.queueMissingTranslations({ titleId: 'sonarr:202' });
    assert.equal(targetOnly.queued, 0);
    assert.equal(targetOnly.alreadyTarget, 1);
    assert.equal(app.state.queue.length, 1);
    assert.throws(() => app.queueMissingTranslations({ titleId: 'sonarr:999' }), /Title not found/);
  } finally {
    await app.stop();
  }
});

test('queueSelectedTranslations queues chosen files/tracks for a title and validates input', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-selected-');
  const { video } = await makeVideoFixtures(dir);
  const video2 = path.join(dir, 'video2.mkv');
  fs.copyFileSync(video, video2);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, seriesId: 1, tvdbId: 101, episodeFileId: 10 }));
    await sendWebhook(app, 'sonarr', {
      ...sonarrDownloadPayload({ videoPath: video2, seriesId: 1, tvdbId: 101, episodeFileId: 11, episode: 3 }),
    });
    const titleId = 'sonarr:101';
    const files = app.titleView(titleId).files;
    assert.equal(files.length, 2);
    const targets = new Map();
    for (const file of files) {
      const track = file.tracks.find((entry) => entry.translatable && entry.id !== file.selectedTrackId)
        || file.tracks.find((entry) => entry.translatable);
      assert.ok(track);
      targets.set(file.id, track.id);
    }
    const [first, second] = files;
    const result = app.queueSelectedTranslations(titleId, [
      { fileId: first.id, trackId: targets.get(first.id) },
      { fileId: second.id },
    ]);
    assert.equal(result.queued, 2);
    assert.equal(result.files, 2);
    assert.equal(app.state.queue.length, 2);
    const firstJob = app.state.queue.find((job) => job.filePath === first.path);
    assert.equal(firstJob.trackId, targets.get(first.id));
    assert.equal(firstJob.manual, true, 'explicit track choice is recorded as manual');
    const secondJob = app.state.queue.find((job) => job.filePath === second.path);
    assert.equal(secondJob.trackId, second.selectedTrackId);

    assert.throws(
      () => app.queueSelectedTranslations(titleId, 'not-an-array'),
      (error) => error.statusCode === 400,
    );
    assert.throws(
      () => app.queueSelectedTranslations(titleId, [{ nope: true }]),
      (error) => error.statusCode === 400,
    );
    assert.throws(
      () => app.queueSelectedTranslations(titleId, [{ fileId: 'missing-file' }]),
      (error) => error.statusCode === 404,
    );
  } finally {
    await app.stop();
  }
});

test('priority list fails over from an unavailable backend to the next healthy one', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-priority-');
  const { video } = await makeVideoFixtures(dir);
  const offlineUrl = await closedBackendUrl();
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [
        { name: 'Primary', baseUrl: offlineUrl, model: 'translate-gemma-4-sub-e4b', enabled: true },
        { name: 'Backup', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true },
      ],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const ok = await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.type === 'translate' && job.state === 'done'),
      { timeoutMs: 25_000 },
    );
    assert.equal(ok, true);
    const job = app.state.history.find((entry) => entry.type === 'translate' && entry.state === 'done');
    assert.equal(job.progress.backendName, 'Backup');
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('manual cancel removes queued jobs and aborts a running job', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-cancel-');
  const { video } = await makeVideoFixtures(dir);
  const offlineUrl = await closedBackendUrl();
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline', baseUrl: offlineUrl }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app.waitFor(() => app.state.queue.length === 1, { timeoutMs: 5000 }), true);
    const queuedId = app.state.queue[0].id;
    app.cancelJob(queuedId);
    assert.equal(app.state.queue.length, 0);
    const cancelled = app.state.history.find((job) => job.id === queuedId);
    assert.equal(cancelled.state, 'cancelled');
    assert.equal(cancelled.reason, 'Cancelled by user');

    // Running job: slow backend, cancel after it starts translating.
    const mock = await startMockOpenAICompatible({ catalogue: false, chatDelayMs: 400, models: [{ id: 'translate-gemma-4-sub-e4b', loaded: true, contextLength: 8192 }] });
    try {
      await app.updateSettings(baseSettings({
        queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
        backends: [{ name: 'Slow', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b' }],
      }));
      const titleView = app.titleView('sonarr:101');
      const file = titleView.files[0];
      const track = file.tracks.find((entry) => entry.translatable && entry.languageCode === 'EN');
      const { jobId } = app.queueTranslation('sonarr:101', file.id, track.id);
      const running = await app.waitFor(() => {
        const job = app.state.queue.find((entry) => entry.id === jobId);
        return job && job.state === 'running' && job.progress.phase === 'translating';
      }, { timeoutMs: 10_000 });
      assert.equal(running, true);
      app.cancelJob(jobId);
      const finished = await waitForJob(app, (job) => job.id === jobId, 15_000);
      assert.equal(finished.state, 'cancelled');
      assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), false);
    } finally {
      await mock.close();
    }
  } finally {
    await app.stop();
  }
});

test('queue adapts to Bazarr target subs, manual track selection, file deletion and series deletion', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-adapt-');
  const { video } = await makeVideoFixtures(dir);
  const offlineUrl = await closedBackendUrl();
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline', baseUrl: offlineUrl }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app.waitFor(() => app.state.queue.length === 1, { timeoutMs: 5000 }), true);
    const titleId = 'sonarr:101';

    // Manual track queue: same file, manual flag and track recorded.
    const initialView = app.titleView(titleId);
    const file = initialView.files[0];
    const track = file.tracks.find((entry) => entry.translatable);
    app.queueTranslation(titleId, file.id, track.id);
    assert.equal(app.state.queue.length, 1);
    assert.equal(app.state.queue[0].manual, true);
    assert.equal(
      await app.waitFor(() => app.state.queue[0]?.progress.phase === 'waiting', { timeoutMs: 5000 }),
      true,
    );

    // Bazarr drops a target-language sidecar -> queued translation is dropped.
    writeSidecar(dir, 'video.ru.srt', SRT_EN);
    await sendWebhook(app, 'bazarr', { path: video, language: 'ru' });
    assert.equal(app.state.queue.some((job) => job.type === 'translate'), false, 'translation job removed after target sub arrived');
    const skipped = app.state.history.find((job) => job.type === 'translate' && job.state === 'skipped');
    assert.match(skipped.reason, /Target-language subtitle is already present/);
    assert.equal(app.titleView(titleId).files[0].hasTargetSub, true);

    // With a target subtitle present, manual queuing is rejected.
    const again = app.titleView(titleId);
    assert.throws(
      () => app.queueTranslation(titleId, again.files[0].id, track.id),
      (error) => error.statusCode === 400 && /already exists/i.test(error.message),
    );

    // Remove the target sub and rescan: the auto job is queued again.
    fs.rmSync(path.join(dir, 'video.ru.srt'), { force: true });
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app.waitFor(() => app.state.queue.length === 1, { timeoutMs: 5000 }), true);
    const autoJobId = app.state.queue[0].id;

    // SeriesDelete removes the title and any queued work.
    await sendWebhook(app, 'sonarr', {
      eventType: 'SeriesDelete',
      series: { id: 1, title: 'Test Show', path: dir, tvdbId: 101 },
      deletedFiles: true,
    });
    assert.equal(app.state.titles[titleId], undefined);
    assert.equal(app.state.queue.length, 0);
    const removed = app.state.history.find((job) => job.id === autoJobId);
    assert.match(removed.reason, /removed/i);

    // Re-add the series, then delete just the episode file.
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app.waitFor(() => app.state.queue.length === 1, { timeoutMs: 5000 }), true);
    const jobId = app.state.queue[0].id;
    await sendWebhook(app, 'sonarr', {
      eventType: 'EpisodeFileDelete',
      series: { id: 1, title: 'Test Show', path: dir, tvdbId: 101 },
      episodeFile: { id: 10, relativePath: 'video.mkv', path: video },
    });
    assert.equal(app.titleView(titleId).files.length, 0);
    assert.equal(app.state.queue.some((job) => job.id === jobId), false);
    const fileRemoved = app.state.history.find((job) => job.id === jobId);
    assert.match(fileRemoved.reason, /removed/i);
  } finally {
    await app.stop();
  }
});

test('language profile prefers dialogue tracks, falls back to first track, and manual selection overrides', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-dialogue-');
  const { video } = await makeVideoFixtures(dir);
  writeSidecar(dir, 'video.fr.signs.srt', SRT_EN);
  writeSidecar(dir, 'video.fr.zz-dialogue.srt', SRT_EN);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: { targetLang: 'RU', sourceLanguages: ['FR'], preferDialogue: true },
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    let file = app.titleView(titleId).files[0];
    const frTracks = file.tracks.filter((track) => track.languageCode === 'FR');
    assert.equal(frTracks.length, 2);
    const dialogueTrack = frTracks.find((track) => track.dialogue === true);
    const signsTrack = frTracks.find((track) => track.dialogue === false);
    assert.ok(dialogueTrack && signsTrack);
    assert.equal(file.selectedTrackId, dialogueTrack.id, 'dialogue track preferred');

    await app.updateSettings({
      languageProfile: { targetLang: 'RU', sourceLanguages: ['FR'], preferDialogue: false },
    });
    file = app.titleView(titleId).files[0];
    assert.equal(file.selectedTrackId, signsTrack.id, 'first track in order when preference off');

    const result = app.queueTranslation(titleId, file.id, dialogueTrack.id);
    assert.ok(result.jobId);
    const job = app.state.queue.find((entry) => entry.id === result.jobId);
    assert.equal(job.manual, true);
    assert.equal(job.trackId, dialogueTrack.id);
    file = app.titleView(titleId).files[0];
    assert.equal(file.selectedTrackId, dialogueTrack.id);
    assert.equal(file.selectedSource, 'manual');
  } finally {
    await app.stop();
  }
});

test('Radarr Download creates a movie and translates; Rename moves the queued job to the new path', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-radarr-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: { targetLang: 'RU', sourceLanguages: ['EN'], preferDialogue: true },
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b' }],
    }));
    await sendWebhook(app, 'radarr', {
      eventType: 'Download',
      movie: {
        id: 2,
        title: 'Test Movie',
        year: 2020,
        folderPath: dir,
        tmdbId: 777,
        imdbId: 'tt0000777',
      },
      movieFile: {
        id: 20,
        relativePath: path.basename(video),
        path: video,
        quality: 'Bluray-1080p',
        size: 1234,
      },
      isUpgrade: false,
    });
    const done = await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.type === 'translate' && job.state === 'done'),
      { timeoutMs: 25_000 },
    );
    assert.equal(done, true);
    const view = app.titleView('radarr:777');
    assert.ok(view);
    assert.equal(view.kind, 'movie');
    assert.equal(view.title, 'Test Movie');
    assert.equal(view.files[0].hasTargetSub, true);
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), true);

    // Rename while a translation is queued (backend offline): job follows the file.
    const renamedDir = path.join(dir, 'renamed');
    fs.mkdirSync(renamedDir, { recursive: true });
    const renamedPath = path.join(renamedDir, 'Test Movie (2020).mkv');
    fs.renameSync(video, renamedPath);
    fs.renameSync(path.join(dir, 'video.ru.ass'), path.join(renamedDir, 'Test Movie (2020).ru.ass'));
    await app.updateSettings({
      backends: [{ name: 'Offline', baseUrl: await closedBackendUrl() }],
    });
    await sendWebhook(app, 'radarr', {
      eventType: 'Rename',
      movie: { id: 2, title: 'Test Movie', year: 2020, folderPath: dir, tmdbId: 777 },
      renamedMovieFiles: [{
        id: 20,
        relativePath: 'renamed/Test Movie (2020).mkv',
        path: renamedPath,
        previousPath: video,
        previousRelativePath: path.basename(video),
      }],
    });
    const renamedView = app.titleView('radarr:777');
    assert.equal(renamedView.files.length, 1);
    assert.ok(renamedView.files[0].path.endsWith('Test Movie (2020).mkv'));
    // Target subtitle moved alongside -> no queued translation needed.
    assert.equal(renamedView.files[0].hasTargetSub, true);
    assert.equal(app.state.queue.some((job) => job.type === 'translate'), false);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('queued jobs survive a restart and srt output format is honored', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-restart-');
  const { video } = await makeVideoFixtures(dir);
  const offlineUrl = await closedBackendUrl();
  const app1 = makeApp(dir);
  let app2 = null;
  let mock = null;
  try {
    await app1.updateSettings(baseSettings({
      output: { format: 'srt' },
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline', baseUrl: offlineUrl }],
    }));
    await sendWebhook(app1, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app1.waitFor(() => app1.state.queue.length === 1
      && app1.worker.workerState.waitingForBackend === true, { timeoutMs: 10_000 }), true);
    const queuedId = app1.state.queue[0].id;
    await app1.stop();

    mock = await startMockOpenAICompatible({ catalogue: false });
    app2 = new App({
      dataDir: path.join(dir, 'data'),
      env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
      tools,
      fetchImpl: localOnlyFetch,
      logger: silentLogger,
    });
    assert.equal(app2.state.queue.length, 1);
    assert.equal(app2.state.queue[0].id, queuedId);
    assert.equal(app2.state.queue[0].state, 'queued');
    await app2.updateSettings({
      backends: [{ name: 'Online', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b' }],
    });
    app2.start();
    const done = await app2.waitFor(
      () => app2.state.queue.length === 0
        && app2.state.history.some((job) => job.id === queuedId && job.state === 'done'),
      { timeoutMs: 25_000 },
    );
    assert.equal(done, true);
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.srt')), true);
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), false);
    assert.match(fs.readFileSync(path.join(dir, 'video.ru.srt'), 'utf8'), /ru: /);
  } finally {
    if (app2) await app2.stop();
    else await app1.stop();
    if (mock) await mock.close();
  }
});

test('context can be edited manually and manual context jobs dedupe and replace edits', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-context-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';

    const saved = app.saveContext(titleId, {
      synopsis: 'Custom synopsis',
      glossary: [{ source: 'club', target: 'клуб' }],
      style: { formality: 'formal' },
    });
    assert.equal(saved.context.profile.synopsis, 'Custom synopsis');
    assert.equal(saved.context.profile.glossary.length, 1);
    assert.equal(saved.context.profile.style.formality, 'formal');

    const first = app.queueContext(titleId);
    assert.equal(first.queued, true);
    assert.equal(app.state.queue.filter((job) => job.type === 'context').length, 1);
    const second = app.queueContext(titleId);
    assert.equal(second.queued, false);
    assert.equal(second.reason, 'already-queued');
    assert.equal(second.jobId, first.jobId);

    // Editing while a context job is queued cancels that job.
    app.saveContext(titleId, { synopsis: 'Edited again' });
    assert.equal(app.state.queue.some((job) => job.type === 'context'), false);
    const skipped = app.state.history.find((job) => job.id === first.jobId);
    assert.equal(skipped.state, 'skipped');
    assert.match(skipped.reason, /edited manually/i);
  } finally {
    await app.stop();
  }
});

test('context is stored, edited and queued independently per season', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-season-context-');
  const { video } = await makeVideoFixtures(dir);
  const video2 = path.join(dir, 'video-s02e01.mkv');
  fs.copyFileSync(video, video2);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, season: 1, episodeFileId: 10 }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: video2, season: 2, episode: 1, episodeFileId: 11,
    }));
    const titleId = 'sonarr:101';
    const initial = app.titleView(titleId);
    assert.deepEqual(initial.seasons.map((season) => season.key), ['1', '2']);
    assert.deepEqual(initial.files.map((file) => file.seasonNumber).sort(), [1, 2]);

    app.saveContext(titleId, { synopsis: 'Season one plot', glossary: [{ source: 'club', target: 'клуб' }] }, 1);
    app.saveContext(titleId, { synopsis: 'Season two plot', glossary: [{ source: 'tower', target: 'башня' }] }, 2);
    let view = app.titleView(titleId);
    assert.equal(view.contexts['1'].profile.synopsis, 'Season one plot');
    assert.equal(view.contexts['2'].profile.synopsis, 'Season two plot');
    assert.equal(view.contexts['2'].profile.glossary[0].target, 'башня');
    assert.equal(view.context.profile.synopsis, 'Season one plot', 'legacy context points at the first season');
    const summary = app.overview().titles.find((entry) => entry.id === titleId);
    assert.deepEqual(summary.contextReadyLabels, ['Season 1', 'Season 2']);
    assert.deepEqual(summary.contextStaleLabels, []);

    const first = app.queueContext(titleId, 1);
    assert.equal(first.queued, true);
    assert.equal(first.seasonNumber, 1);
    assert.equal(app.state.queue.find((job) => job.id === first.jobId).seasonNumber, 1);
    const second = app.queueContext(titleId, 2);
    assert.equal(second.queued, true);
    assert.equal(second.seasonNumber, 2);
    assert.equal(app.queueContext(titleId, 2).jobId, second.jobId, 'same-season context jobs dedupe');
    assert.equal(app.state.queue.filter((job) => job.type === 'context').length, 2, 'different seasons queue separately');

    // Editing one season only cancels that season's queued context job.
    app.saveContext(titleId, { synopsis: 'Season one rewritten' }, 1);
    assert.equal(app.state.queue.some((job) => job.id === first.jobId), false);
    const remaining = app.state.queue.find((job) => job.id === second.jobId);
    assert.ok(remaining, 'season two context job is untouched');
    assert.equal(remaining.seasonNumber, 2);
    assert.equal(app.titleView(titleId).contexts['1'].profile.synopsis, 'Season one rewritten');
    assert.equal(app.titleView(titleId).contexts['2'].profile.synopsis, 'Season two plot');
  } finally {
    await app.stop();
  }
});

test('auto context queues separate context jobs for seasons that need translation', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-season-auto-context-');
  const { video } = await makeVideoFixtures(dir);
  const video2 = path.join(dir, 'video-s02e01.mkv');
  fs.copyFileSync(video, video2);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, season: 1, episodeFileId: 10 }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: video2, season: 2, episode: 1, episodeFileId: 11,
    }));
    assert.equal(await app.waitFor(
      () => app.state.queue.filter((job) => job.type === 'context').length === 2,
      { timeoutMs: 10_000 },
    ), true);
    const contextJobs = app.state.queue.filter((job) => job.type === 'context');
    assert.deepEqual(contextJobs.map((job) => job.seasonNumber).sort(), [1, 2]);
    assert.deepEqual(contextJobs.map((job) => job.seasonLabel).sort(), ['Season 1', 'Season 2']);
    assert.equal(contextJobs.every((job) => job.titleId === 'sonarr:101'), true);
    assert.equal(app.titleView('sonarr:101').contextJobs.length, 2);
  } finally {
    await app.stop();
  }
});

test('auto context regenerates every show and season missing the current target language', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-season-target-context-');
  const { video } = await makeVideoFixtures(dir);
  const video2 = path.join(dir, 'video-s02e01.mkv');
  fs.copyFileSync(video, video2);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    // Show A: season 1 context is current RU, season 2 context is stale EN.
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, season: 1, episodeFileId: 10 }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: video2, season: 2, episode: 1, episodeFileId: 11,
    }));
    // Show B: missing context entirely.
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: video, seriesId: 2, tvdbId: 202, title: 'Missing Show', season: 1, episodeFileId: 20,
    }));
    const titleId = 'sonarr:101';
    app.saveContext(titleId, { synopsis: 'Season one RU' }, 1);
    app.saveContext(titleId, { synopsis: 'Season two EN' }, 2);
    app.state.titles[titleId].contexts['2'].profile.targetLang = 'EN';
    app.persistNow();

    let view = app.titleView(titleId);
    assert.equal(view.targetLang, 'RU');
    assert.equal(view.seasons.find((season) => season.key === '1').contextMatchesTarget, true);
    assert.equal(view.seasons.find((season) => season.key === '2').contextMatchesTarget, false);
    const summary = app.overview().titles.find((entry) => entry.id === titleId);
    assert.deepEqual(summary.contextReadyLabels, ['Season 1']);
    assert.deepEqual(summary.contextStaleLabels, ['Season 2']);

    // Turning auto context on sweeps every season of every title that needs translation.
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    const jobs = () => app.state.queue
      .filter((job) => job.type === 'context')
      .map((job) => `${job.titleId}:${job.seasonNumber}`)
      .sort();
    assert.equal(await app.waitFor(() => jobs().length === 2, { timeoutMs: 10_000 }), true);
    assert.deepEqual(jobs(), ['sonarr:101:2', 'sonarr:202:1']);
    view = app.titleView(titleId);
    assert.equal(view.seasons.find((season) => season.key === '1').contextMatchesTarget, true);
    assert.equal(view.seasons.find((season) => season.key === '2').contextMatchesTarget, false);

    // Changing the target language marks the previously matching season stale
    // and queues it without duplicating already queued seasons.
    await app.updateSettings(baseSettings({
      languageProfile: { targetLang: 'DE', sourceLanguages: ['FR', 'JA', 'EN'], preferDialogue: true },
      queue: { autoTranslate: false, autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    assert.equal(await app.waitFor(() => jobs().includes('sonarr:101:1'), { timeoutMs: 10_000 }), true);
    assert.deepEqual(jobs(), ['sonarr:101:1', 'sonarr:101:2', 'sonarr:202:1']);
  } finally {
    await app.stop();
  }
});

test('context generation targets the requested season and translation jobs use its glossary', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-season-generation-');
  const { video } = await makeVideoFixtures(dir);
  const video2 = path.join(dir, 'video-s02e01.mkv');
  fs.copyFileSync(video, video2);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, season: 1, episodeFileId: 10 }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: video2, season: 2, episode: 1, episodeFileId: 11,
    }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 2
        && app.titleView(titleId).files.every((file) => file.scanned && file.selectedTrackId),
      { timeoutMs: 15_000 },
    ), true);

    app.queueContext(titleId, 1);
    app.queueContext(titleId, 2);
    assert.equal(await app.waitFor(
      () => app.state.history.filter((job) => job.type === 'context' && job.state === 'done').length === 2,
      { timeoutMs: 25_000 },
    ), true);
    const contextRequests = mock.requests.filter((request) => request.contextRequest);
    const seasons = contextRequests.map((request) => JSON.parse(request.lastUser).metadata.seasonNumber).sort();
    assert.deepEqual(seasons, [1, 2]);
    const labels = contextRequests.map((request) => JSON.parse(request.lastUser).metadata.seasonLabel).sort();
    assert.deepEqual(labels, ['Season 1', 'Season 2']);
    const generated = app.titleView(titleId);
    assert.equal(generated.contexts['1'].profile.targetLang, 'RU');
    assert.equal(generated.contexts['2'].profile.targetLang, 'RU');

    app.saveContext(titleId, {
      synopsis: 'Season one synopsis',
      glossary: [{ source: 'club', target: 'клуб' }],
    }, 1);
    app.saveContext(titleId, {
      synopsis: 'Season two synopsis',
      glossary: [{ source: 'tower', target: 'башня' }],
    }, 2);
    const files = app.titleView(titleId).files;
    const season1File = files.find((file) => file.seasonNumber === 1);
    const season2File = files.find((file) => file.seasonNumber === 2);
    app.queueTranslation(titleId, season1File.id, season1File.selectedTrackId);
    app.queueTranslation(titleId, season2File.id, season2File.selectedTrackId);
    assert.equal(await app.waitFor(
      () => app.state.history.filter((job) => job.type === 'translate' && job.state === 'done').length === 2,
      { timeoutMs: 25_000 },
    ), true);
    const systems = mock.requests.filter((request) => !request.contextRequest).map((request) => request.system);
    assert.ok(systems.some((system) => system.includes('Season one synopsis')
      && system.includes('клуб') && !system.includes('башня')));
    assert.ok(systems.some((system) => system.includes('Season two synopsis')
      && system.includes('башня') && !system.includes('клуб')));
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('queued translation jobs expose their used season context and title-card link', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-season-used-context-');
  const { video } = await makeVideoFixtures(dir);
  const video2 = path.join(dir, 'video-s02e01.mkv');
  fs.copyFileSync(video, video2);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, season: 1, episodeFileId: 10 }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: video2, season: 2, episode: 1, episodeFileId: 11,
    }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 2
        && app.titleView(titleId).files.every((file) => file.scanned && file.selectedTrackId),
      { timeoutMs: 15_000 },
    ), true);
    app.saveContext(titleId, { synopsis: 'Season two context' }, 2);
    const files = app.titleView(titleId).files;
    const season1File = files.find((file) => file.seasonNumber === 1);
    const season2File = files.find((file) => file.seasonNumber === 2);
    app.queueTranslation(titleId, season1File.id, season1File.selectedTrackId);
    app.queueTranslation(titleId, season2File.id, season2File.selectedTrackId);

    const active = app.overview().activeJobs.filter((job) => job.type === 'translate');
    const season2Job = active.find((job) => job.seasonNumber === 2);
    assert.equal(season2Job.seasonLabel, 'Season 2');
    assert.equal(season2Job.usedContext.titleId, titleId);
    assert.equal(season2Job.usedContext.titleName, 'Test Show');
    assert.equal(season2Job.usedContext.seasonLabel, 'Season 2');
    assert.equal(season2Job.usedContext.hasProfile, true);
    assert.equal(season2Job.usedContext.matchesTarget, true);
    assert.equal(season2Job.usedContext.link, '#/titles/sonarr%3A101?season=2');

    const season1Job = active.find((job) => job.seasonNumber === 1);
    assert.equal(season1Job.seasonLabel, 'Season 1');
    assert.equal(season1Job.usedContext.hasProfile, false);
    assert.equal(season1Job.usedContext.link, '#/titles/sonarr%3A101?season=1');
  } finally {
    await app.stop();
  }
});

test('translation jobs use the context profile of the file season', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-season-translate-');
  const { video } = await makeVideoFixtures(dir);
  const video2 = path.join(dir, 'video-s02e01.mkv');
  fs.copyFileSync(video, video2);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, season: 1, episodeFileId: 10 }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: video2, season: 2, episode: 1, episodeFileId: 11,
    }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 2
        && app.titleView(titleId).files.every((file) => file.scanned && file.selectedTrackId),
      { timeoutMs: 15_000 },
    ), true);
    app.saveContext(titleId, { synopsis: 'Season one synopsis' }, 1);
    app.saveContext(titleId, { synopsis: 'Season two synopsis' }, 2);

    const files = app.titleView(titleId).files;
    const season1File = files.find((file) => file.seasonNumber === 1);
    const season2File = files.find((file) => file.seasonNumber === 2);
    app.queueTranslation(titleId, season1File.id, season1File.selectedTrackId);
    app.queueTranslation(titleId, season2File.id, season2File.selectedTrackId);

    assert.equal(await app.waitFor(
      () => app.state.history.filter((job) => job.type === 'translate' && job.state === 'done').length === 2,
      { timeoutMs: 25_000 },
    ), true);
    const systems = mock.requests.filter((request) => !request.contextRequest).map((request) => request.system);
    assert.ok(systems.some((system) => system.includes('Season one synopsis')), 'season 1 request gets season 1 context');
    assert.ok(systems.some((system) => system.includes('Season two synopsis')), 'season 2 request gets season 2 context');
    assert.ok(!systems.some((system) => system.includes('Season one synopsis') && system.includes('Season two synopsis')));
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('state load migrates legacy single-title context to per-season contexts', () => {
  const dir = tempDir('translatarr-state-migration-');
  const statePath = path.join(dir, 'state.json');
  fs.writeFileSync(statePath, JSON.stringify({
    version: 1,
    seq: 3,
    titles: {
      'sonarr:1': {
        id: 'sonarr:1',
        kind: 'series',
        title: 'Show',
        files: {
          a: { id: 'a', path: '/media/s01e01.mkv', seasonNumber: 1, tracks: [] },
          b: { id: 'b', path: '/media/s02e01.mkv', seasonNumber: 2, tracks: [] },
          c: {
            id: 'c',
            path: '/media/Season 3/episode.mkv',
            relativePath: 'Season 3/episode.mkv',
            seasonNumber: null,
            tracks: [],
          },
        },
        context: {
          profile: { synopsis: 'Legacy story', glossary: [] },
          updatedAt: '2026-01-01T00:00:00.000Z',
          generatedAt: '2026-01-01T00:00:00.000Z',
          metadata: { title: 'Show' },
        },
      },
      'radarr:2': {
        id: 'radarr:2',
        kind: 'movie',
        title: 'Movie',
        files: {},
        context: {
          profile: { synopsis: 'Movie story', glossary: [] },
          updatedAt: '2026-01-01T00:00:00.000Z',
          generatedAt: null,
          metadata: null,
        },
      },
    },
    queue: [],
    history: [],
    events: [],
  }), 'utf8');
  const store = new StateStore({ path: statePath });
  const state = store.load();
  const series = state.titles['sonarr:1'];
  assert.equal(series.context, undefined);
  assert.equal(series.contexts['1'].profile.synopsis, 'Legacy story');
  assert.equal(series.contexts['2'].profile.synopsis, 'Legacy story');
  assert.equal(series.files.c.seasonNumber, 3, 'season is inferred from the file path before context migration');
  assert.equal(series.contexts['3'].profile.synopsis, 'Legacy story');
  assert.equal(state.titles['radarr:2'].contexts.default.profile.synopsis, 'Movie story');
});

test('syncArr pulls Sonarr/Radarr titles while preserving existing files and context', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-sync-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  const otherFile = path.join(dir, 'other-episode.mkv');
  fs.copyFileSync(video, otherFile);
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([
        {
          id: 6, title: 'Re: ZERO, Starting Life in Another World', year: 2016, tvdbId: 101,
          path: dir, images: [{ coverType: 'poster', remoteUrl: 'https://art.example/rezero.jpg' }],
        },
        { id: 7, title: 'Another Show', year: 2020, tvdbId: 202, path: dir },
      ]));
    } else if (url.pathname === '/api/v3/episodefile') {
      const seriesId = url.searchParams.get('seriesId');
      if (seriesId === '7') {
        response.end(JSON.stringify([{
          id: 70, seasonNumber: 1, relativePath: 'other-episode.mkv', path: otherFile, size: 30,
        }]));
      } else {
        response.end(JSON.stringify([]));
      }
    } else if (url.pathname === '/api/v3/episode') {
      const seriesId = url.searchParams.get('seriesId');
      if (seriesId === '7') {
        response.end(JSON.stringify([
          { episodeFileId: 70, seasonNumber: 1, episodeNumber: 1, title: 'First Episode' },
        ]));
      } else {
        response.end(JSON.stringify([]));
      }
    } else if (url.pathname === '/api/v3/movie') {
      response.end(JSON.stringify([
        {
          id: 3, title: 'Another Movie', year: 2025, tmdbId: 303, folderPath: '/movies/Another Movie',
          images: [{ coverType: 'poster', remoteUrl: 'https://art.example/movie.jpg' }],
          movieFile: { id: 50, relativePath: 'Another Movie.mkv', path: '/movies/Another Movie/Another Movie.mkv', size: 500 },
        },
      ]));
    } else {
      response.end(JSON.stringify({}));
    }
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    app.saveContext('sonarr:101', { synopsis: 'Existing context' });

    await app.updateSettings({
      arr: {
        sonarr: { url: arrUrl, apiKey: 'sonarr-key' },
        radarr: { url: arrUrl, apiKey: 'radarr-key' },
      },
    });
    const result = await app.syncArr();
    assert.equal(result.ok, true);
    assert.equal(result.sonarr.count, 2);
    assert.equal(result.sonarr.files, 1);
    assert.equal(result.radarr.count, 1);
    assert.equal(result.radarr.files, 1);
    assert.equal(result.added, 2);
    assert.equal(result.updated, 1);
    assert.equal(result.total, 3);

    const view = app.titleView('sonarr:101');
    assert.equal(view.files.length, 1, 'existing files are preserved by title sync');
    assert.equal(view.files[0].episodeLabel, 'S01E02 - Pilot');
    assert.equal(view.files[0].scanned, true);
    assert.equal(view.context.profile.synopsis, 'Existing context');
    assert.equal(view.poster, 'https://art.example/rezero.jpg');

    const pulled = app.titleView('sonarr:202');
    assert.equal(pulled.files.length, 1, 'arr file lists are imported on title pull');
    assert.equal(pulled.files[0].scanned, false);
    assert.equal(pulled.files[0].exists, true);
    assert.equal(pulled.files[0].episodeLabel, 'S01E01 - First Episode');
    assert.throws(
      () => app.queueTranslation('sonarr:202', pulled.files[0].id, 'any-track'),
      (error) => error.statusCode === 400 && /not been scanned/i.test(error.message),
    );

    let overview = app.overview();
    let byId = new Map(overview.titles.map((title) => [title.id, title]));
    assert.equal(byId.get('sonarr:202').title, 'Another Show');
    assert.equal(byId.get('sonarr:202').fileCount, 1);
    assert.equal(byId.get('sonarr:202').unscannedCount, 1);
    assert.equal(byId.get('radarr:303').poster, 'https://art.example/movie.jpg');
    assert.equal(byId.get('radarr:303').fileCount, 1);

    // Background fast scan fills tracks without enqueueing translations.
    assert.equal(await app.waitFor(() => app.titleView('sonarr:202').files[0].scanned === true, { timeoutMs: 10_000 }), true);
    const scanned = app.titleView('sonarr:202').files[0];
    assert.ok(scanned.tracks.length >= 2, 'tracks are listed after background scan');
    assert.ok(scanned.selectedTrackId, 'a source track is selected');
    assert.equal(app.state.queue.length, 0, 'background scan does not auto-queue backlog jobs');
    const preview = await app.previewTrack('sonarr:202', scanned.id, scanned.tracks[0].id);
    assert.ok(Array.isArray(preview.preview) && preview.preview.length > 0, 'track preview returns subtitle lines');
    overview = app.overview();
    byId = new Map(overview.titles.map((title) => [title.id, title]));
    assert.equal(byId.get('sonarr:202').unscannedCount, 0);
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await app.stop();
  }
});

test('syncArr prunes titles deleted in Sonarr and removes their waiting queue jobs', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-sync-delete-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') response.end(JSON.stringify([]));
    else response.end(JSON.stringify([]));
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline', baseUrl: await closedBackendUrl() }],
      arr: { sonarr: { url: arrUrl, apiKey: 'sonarr-key' } },
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, seriesId: 6, tvdbId: 101 }));
    assert.equal(await app.waitFor(
      () => app.state.queue.length === 1 && app.state.queue[0].state === 'queued',
      { timeoutMs: 10_000 },
    ), true);
    const job = app.state.queue[0];

    const result = await app.syncArr({ sources: ['sonarr'] });
    assert.equal(result.ok, true);
    assert.equal(result.sonarr.count, 0);
    assert.equal(result.removed, 1);
    assert.equal(app.state.titles['sonarr:101'], undefined, 'series deleted upstream is removed from the library');
    assert.equal(app.state.queue.some((entry) => entry.id === job.id), false, 'its waiting job is removed too');
    const removed = app.state.history.find((entry) => entry.id === job.id);
    assert.equal(removed.state, 'skipped');
    assert.match(removed.reason, /removed from sonarr/i);
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await app.stop();
  }
});

test('cancelling a library scan stops cleanly, leaves unfinished files unscanned, and a later scan resumes them', async () => {
  const dir = tempDir('translatarr-scan-cancel-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    const files = {
      f1: { id: 'f1', path: '/media/a.mkv', exists: true, scanned: false, tracks: [] },
      f2: { id: 'f2', path: '/media/b.mkv', exists: true, scanned: false, tracks: [] },
      f3: { id: 'f3', path: '/media/c.mkv', exists: true, scanned: false, tracks: [] },
    };
    app.state.titles['sonarr:9'] = {
      id: 'sonarr:9', title: 'Scan Show', kind: 'series', source: 'sonarr', files,
      updatedAt: new Date().toISOString(),
    };
    let secondStartedResolve;
    const secondStarted = new Promise((resolve) => { secondStartedResolve = resolve; });
    app.library.scanFileFast = async (title, file, { signal } = {}) => {
      if (file.id === 'f1') {
        file.scanned = true;
        file.lastScannedAt = new Date().toISOString();
        file.tracks = [{ id: `${file.path}::s0`, translatable: true }];
        return file;
      }
      secondStartedResolve();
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

    const started = app.scanAllFiles();
    assert.equal(started.started, true);
    assert.equal(started.files, 3);
    await secondStarted;

    // A scan requested while the first is running becomes pending; cancelling
    // must clear it so the scan does not restart behind the user's back.
    app.scheduleFileScan();
    assert.equal(app.scanPending, true);
    const cancelled = app.cancelScan();
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.started, true);
    assert.equal(cancelled.cancelling, true);
    assert.equal(app.scanPending, false);

    assert.equal(await app.waitFor(() => app.scanProgress.running === false, { timeoutMs: 2000 }), true);
    const scan = app.overview().libraryScan;
    assert.deepEqual(
      { running: scan.running, cancelling: scan.cancelling, cancelled: scan.cancelled, done: scan.done, total: scan.total },
      { running: false, cancelling: false, cancelled: true, done: 1, total: 3 },
    );
    assert.equal(files.f1.scanned, true);
    assert.equal(files.f2.scanned, false, 'the cancelled in-progress file stays unscanned');
    assert.equal(files.f2.error ?? null, null);
    assert.equal(files.f2.tracks.length, 0);
    assert.equal(files.f3.scanned, false, 'files after the cancelled one stay unscanned');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(app.scanProgress.running, false, 'no phantom scan restart after cancel');
    assert.equal(app.scanProgress.done, 1);

    // Retrying scans only the two unfinished files and reports accurate totals.
    app.library.scanFileFast = async (title, file) => {
      file.scanned = true;
      file.lastScannedAt = new Date().toISOString();
      file.tracks = [{ id: `${file.path}::s0`, translatable: true }];
      return file;
    };
    const retry = app.scanAllFiles();
    assert.equal(retry.started, true);
    assert.equal(retry.files, 2);
    assert.equal(await app.waitFor(
      () => app.overview().libraryScan.running === false && app.scanProgress.done === 2,
      { timeoutMs: 2000 },
    ), true);
    const after = app.overview().libraryScan;
    assert.deepEqual(
      { running: after.running, cancelling: after.cancelling, cancelled: after.cancelled, done: after.done, total: after.total },
      { running: false, cancelling: false, cancelled: false, done: 2, total: 2 },
    );
    assert.equal(files.f2.scanned, true);
    assert.equal(files.f3.scanned, true);
  } finally {
    await app.stop();
  }
});

test('aborting a real fast probe leaves files untouched and force-rescan cancellation preserves existing tracks', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-scan-abort-real-');
  const { video } = await makeVideoFixtures(dir);
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools,
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    const file = {
      id: 'f1', path: video, exists: true, scanned: false, tracks: [],
      hasTargetSub: false, manualTrackId: null, selectedTrackId: null,
      selectedSource: null, selectionReason: 'not-scanned', error: null,
      lastScannedAt: null, mtimeMs: null, size: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    const title = {
      id: 'sonarr:77', title: 'Abort Show', kind: 'series', source: 'sonarr',
      path: dir, files: { f1: file }, updatedAt: new Date().toISOString(),
    };
    app.state.titles[title.id] = title;

    const controller = new AbortController();
    const aborted = app.library.scanFileFast(title, file, { signal: controller.signal });
    controller.abort();
    await assert.rejects(aborted, /cancelled/);
    assert.equal(file.scanned, false, 'aborted probe must not mark the file scanned');
    assert.equal(file.error, null);
    assert.equal(file.lastScannedAt, null);
    assert.equal(file.tracks.length, 0);

    const started = app.scanAllFiles();
    assert.equal(started.started, true);
    assert.equal(await app.waitFor(
      () => app.scanProgress.running === false && app.scanProgress.done === 1 && app.scanProgress.cancelled === false,
      { timeoutMs: 10_000 },
    ), true);
    assert.equal(file.scanned, true);
    assert.ok(file.tracks.length >= 2, 'tracks are filled when the resumed scan completes');

    const before = {
      tracks: file.tracks,
      lastScannedAt: file.lastScannedAt,
      selectedTrackId: file.selectedTrackId,
      selectionReason: file.selectionReason,
      scanned: file.scanned,
    };
    const controller2 = new AbortController();
    const abortedForce = app.library.scanFileFast(title, file, { force: true, signal: controller2.signal });
    controller2.abort();
    await assert.rejects(abortedForce, /cancelled/);
    assert.deepEqual(file.tracks, before.tracks);
    assert.equal(file.lastScannedAt, before.lastScannedAt);
    assert.equal(file.selectedTrackId, before.selectedTrackId);
    assert.equal(file.selectionReason, before.selectionReason);
    assert.equal(file.scanned, before.scanned);
  } finally {
    await app.stop();
  }
});

test('restart settles interrupted cancel-requested jobs into history instead of requeuing them', () => {
  const dir = tempDir('translatarr-state-cancel-');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const now = new Date().toISOString();
  const baseJob = {
    type: 'translate', titleId: 'sonarr:1', titleName: 'X', kind: 'series',
    state: 'running', progress: { phase: 'cancelling', percent: null, done: null, total: null, message: 'Cancelling…', backendName: null, updatedAt: now },
    cancelRequested: true, cancelState: 'cancelled', cancelReason: 'Cancelled by user',
    createdAt: now, startedAt: now, finishedAt: null, error: null, outputPath: null,
    filePath: '/x/a.mkv', trackId: 't', trackLabel: 'EN', manual: false, episodeLabel: null,
  };
  fs.writeFileSync(path.join(dataDir, 'state.json'), JSON.stringify({
    version: 1,
    seq: 4,
    titles: {},
    queue: [
      { ...baseJob, id: 'tr_1' },
      { ...baseJob, id: 'tr_2', cancelState: 'skipped', cancelReason: 'Replaced by a new track selection' },
      { ...baseJob, id: 'tr_3', cancelRequested: false, cancelState: null, cancelReason: null, progress: { ...baseJob.progress, phase: 'translating' } },
    ],
    history: [],
    events: [],
  }));
  const app = new App({
    dataDir,
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  assert.equal(app.state.queue.length, 1, 'only the non-cancelled running job is requeued');
  assert.equal(app.state.queue[0].id, 'tr_3');
  assert.equal(app.state.queue[0].state, 'queued');
  const cancelled = app.state.history.find((job) => job.id === 'tr_1');
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(cancelled.reason, 'Cancelled by user');
  assert.equal(cancelled.cancelRequested, false);
  const skipped = app.state.history.find((job) => job.id === 'tr_2');
  assert.equal(skipped.state, 'skipped');
  assert.equal(skipped.reason, 'Replaced by a new track selection');
});

test('previewTrack passes the configured preview line limit and caches per limit', async () => {
  const dir = tempDir('translatarr-preview-setting-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    const track = {
      id: 't1', translatable: true, source: 'sidecar', path: '/media/a/de.srt',
      format: 'srt', videoPath: '/media/a/v.mkv', order: 0,
    };
    app.state.titles['sonarr:1'] = {
      id: 'sonarr:1', title: 'Preview', kind: 'series', source: 'sonarr',
      files: { f1: { id: 'f1', path: '/media/a/v.mkv', exists: true, scanned: true, tracks: [track] } },
    };
    const calls = [];
    app.loader.previewTrack = async (entry, options) => {
      calls.push(options.previewLines);
      return { preview: ['one'], partial: false, timedOut: false, lineLimit: options.previewLines, guess: null, chars: null };
    };

    app.settings.save({ preview: { lines: 7 } });
    const first = await app.previewTrack('sonarr:1', 'f1', 't1');
    assert.equal(first.lineLimit, 7);
    assert.deepEqual(calls, [7]);
    await app.previewTrack('sonarr:1', 'f1', 't1');
    assert.deepEqual(calls, [7], 'cached within the same line limit');

    app.settings.save({ preview: { lines: 0 } });
    const all = await app.previewTrack('sonarr:1', 'f1', 't1');
    assert.equal(all.lineLimit, 0);
    assert.deepEqual(calls, [7, 0], 'changing the setting uses a fresh preview');

    app.updateSettings({ preview: { lines: 3 } });
    const reloaded = await app.previewTrack('sonarr:1', 'f1', 't1');
    assert.equal(reloaded.lineLimit, 3);
    assert.deepEqual(calls, [7, 0, 3]);
  } finally {
    await app.stop();
  }
});

test('translation triggers Bazarr scan-disk and Bazarr API failures never fail translation jobs', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-bazarr-');
  const { video } = await makeVideoFixtures(dir);
  const mockLm = await startMockOpenAICompatible({ catalogue: false });
  let failPatch = true;
  const bzRequests = [];
  const bzServer = http.createServer(async (request, response) => {
    for await (const _chunk of request) { /* drain body */ }
    bzRequests.push({
      method: request.method,
      url: request.url,
      key: request.headers['x-api-key'],
    });
    if (request.headers['x-api-key'] !== 'bz-secret') {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message: 'Not authenticated' }));
      return;
    }
    if (request.method === 'GET' && request.url.startsWith('/api/series')) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ data: [], total: 2 }));
      return;
    }
    if (request.method === 'PATCH') {
      if (failPatch) {
        response.writeHead(500, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ message: 'Bazarr scan failed' }));
        return;
      }
      response.writeHead(204);
      response.end();
      return;
    }
    response.writeHead(404, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ message: 'not found' }));
  });
  await new Promise((resolve) => bzServer.listen(0, '127.0.0.1', resolve));
  const bzUrl = `http://127.0.0.1:${bzServer.address().port}`;
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mockLm.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
      arr: { bazarr: { url: bzUrl, apiKey: 'bz-secret' } },
    }));
    const tested = await app.testBazarr();
    assert.deepEqual(tested, { ok: true, total: 2, error: null });
    assert.equal(bzRequests[0].method, 'GET');
    assert.equal(bzRequests[0].key, 'bz-secret');

    const monitored = await app.testArrConnection('bazarr');
    assert.equal(monitored.ok, true);
    assert.equal(monitored.detail.total, 2);
    assert.equal(app.settingsView().arr.health.bazarr.ok, true);
    assert.equal(app.overview().arrHealth.bazarr.ok, true);

    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.type === 'translate' && job.state === 'done'),
      { timeoutMs: 25_000 },
    ), true);
    assert.equal(await app.waitFor(
      () => bzRequests.some((req) => req.method === 'PATCH'),
      { timeoutMs: 3000 },
    ), true);
    const scanRequest = bzRequests.find((req) => req.method === 'PATCH');
    assert.equal(scanRequest.url, '/api/series?seriesid=1&action=scan-disk');
    assert.equal(scanRequest.key, 'bz-secret');
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), true, 'Bazarr 500 error does not fail or undo translation');
    assert.equal(await app.waitFor(() => app.pendingBazarr.size === 0, { timeoutMs: 3000 }), true);
    const failedScan = app.overview().events.find((event) => (
      event.kind === 'integration'
      && event.source === 'bazarr'
      && event.eventType === 'scan-disk'
      && event.ok === false
    ));
    assert.ok(failedScan, 'failed Bazarr scan-disk is recorded as an integration event');
    assert.match(failedScan.error, /Bazarr API returned 500/);

    failPatch = false;
    const title = app.state.titles['sonarr:101'];
    const retried = await app.queueBazarrScan(title);
    assert.equal(retried.ok, true);
    const requestedScan = app.overview().events.find((event) => (
      event.kind === 'integration'
      && event.source === 'bazarr'
      && event.eventType === 'scan-disk'
      && event.ok === true
    ));
    assert.ok(requestedScan, 'successful Bazarr scan-disk is recorded as an integration event');
    assert.match(requestedScan.summary, /Bazarr scan-disk requested for Test Show/);
    const patches = bzRequests.filter((req) => req.method === 'PATCH');
    assert.equal(patches.length >= 2, true);
    assert.equal(patches.at(-1).url, '/api/series?seriesid=1&action=scan-disk');
  } finally {
    await app.stop();
    await mockLm.close();
    await new Promise((resolve) => bzServer.close(resolve));
  }
});

test('concurrent Bazarr scan requests for a title coalesce into one follow-up scan', async () => {
  const dir = tempDir('translatarr-bazarr-coalesce-');
  let patchCount = 0;
  const server = http.createServer(async (request, response) => {
    for await (const _chunk of request) { /* drain */ }
    if (request.method === 'PATCH') {
      patchCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 80));
      response.writeHead(204);
      response.end();
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    app.settings.save({ arr: { bazarr: { url: `http://127.0.0.1:${server.address().port}`, apiKey: 'bz-secret' } } });
    const title = { id: 'sonarr:1', source: 'sonarr', arrId: 5, title: 'Show' };
    const first = app.queueBazarrScan(title);
    const second = app.queueBazarrScan(title);
    const third = app.queueBazarrScan(title);
    const [r1, r2, r3] = await Promise.all([first, second, third]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, true);
    assert.equal(patchCount, 2, 'three rapid requests become the active scan plus one coalesced follow-up');
    assert.equal(app.pendingBazarr.size, 0);
    assert.equal(app.bazarrScans.size, 0);
    const later = await app.queueBazarrScan(title);
    assert.equal(later.ok, true);
    assert.equal(patchCount, 3, 'a later request scans again');
    const scanEvents = app.overview().events.filter((event) => (
      event.kind === 'integration' && event.source === 'bazarr' && event.eventType === 'scan-disk'
    ));
    assert.equal(scanEvents.filter((event) => event.ok).length, 3, 'each actual scan request is reported');
    const skipped = await app.queueBazarrScan({ id: 'sonarr:999', source: 'sonarr', title: 'No Id' });
    assert.equal(skipped.skipped, true);
    assert.ok(app.overview().events.some((event) => (
      event.kind === 'integration'
      && event.eventType === 'scan-disk'
      && event.ok === false
      && /no numeric Sonarr\/Radarr id/.test(event.summary)
    )), 'skipped scan is reported with its reason');
  } finally {
    await app.stop();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('translation warnings are stored on the job and surfaced in queue history', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-warning-event-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 1
        && Boolean(app.titleView(titleId).files[0].selectedTrackId),
      { timeoutMs: 15_000 },
    ), true);
    app.saveContext(titleId, {
      synopsis: 'Test story',
      glossary: [{ source: 'Hello', target: 'Привет' }],
    }, 1);
    const file = app.titleView(titleId).files[0];
    app.queueTranslation(titleId, file.id, file.selectedTrackId);
    assert.equal(await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.type === 'translate' && job.state === 'done'),
      { timeoutMs: 25_000 },
    ), true);
    const job = app.state.history.find((entry) => entry.type === 'translate' && entry.state === 'done');
    assert.ok(Array.isArray(job.warnings) && job.warnings.length > 0, 'warnings are stored on the finished job');
    assert.match(job.warnings[0], /Terminology not preserved after retry/);
    const jobView = app.overview().history.find((entry) => entry.id === job.id);
    assert.deepEqual(jobView.warnings, job.warnings, 'overview exposes job warnings');
    const doneEvent = app.overview().events.find((event) => (
      event.kind === 'queue' && event.eventType === 'done' && event.jobId === job.id
    ));
    assert.ok(doneEvent);
    assert.match(doneEvent.summary, /warning.*Terminology not preserved after retry/);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('restart during an active translation fetch requeues and finishes the job cleanly', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-restart-active-translate-');
  const { video } = await makeVideoFixtures(dir);
  let resolveChat;
  const chatStarted = new Promise((resolve) => { resolveChat = resolve; });
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    chatDelayMs: 300,
    onChatRequest: () => resolveChat(),
  });
  let app1 = null;
  let app2 = null;
  try {
    app1 = makeApp(dir);
    await app1.updateSettings(baseSettings({
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Slow', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app1, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app1.waitFor(
      () => app1.state.queue.length === 1
        && app1.state.queue[0].state === 'running'
        && app1.worker.runningJobs.size === 1,
      { timeoutMs: 10_000 },
    ), true);
    const jobId = app1.state.queue[0].id;
    let chatTimer = null;
    await Promise.race([
      chatStarted,
      new Promise((_, reject) => { chatTimer = setTimeout(() => reject(new Error('mock chat request did not start')), 8000); }),
    ]);
    clearTimeout(chatTimer);
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), false, 'no output while the first process is mid-fetch');
    await app1.stop();

    app2 = new App({
      dataDir: path.join(dir, 'data'),
      env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
      tools,
      fetchImpl: localOnlyFetch,
      logger: silentLogger,
    });
    assert.equal(app2.state.queue.length, 1, 'the interrupted job is still active');
    assert.equal(app2.state.queue[0].id, jobId);
    assert.equal(app2.state.queue[0].state, 'queued');
    assert.equal(app2.state.history.some((job) => job.id === jobId), false);

    app2.start();
    assert.equal(await app2.waitFor(
      () => app2.state.queue.length === 0
        && app2.state.history.some((job) => job.id === jobId && job.state === 'done'),
      { timeoutMs: 25_000 },
    ), true);
    assert.equal(app2.state.history.filter((job) => job.id === jobId).length, 1, 'one job record, no duplicate');
    assert.equal(app2.state.history.some((job) => job.state === 'failed'), false);
    const output = path.join(dir, 'video.ru.ass');
    assert.equal(fs.existsSync(output), true);
    assert.match(fs.readFileSync(output, 'utf8'), /ru: /);
    assert.equal(app2.titleView('sonarr:101').files[0].hasTargetSub, true);
    assert.deepEqual(fs.readdirSync(dir).filter((name) => name.includes('subtitle-translator-')), []);
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.2.ass')), false, 'retry does not create a duplicate sidecar');
  } finally {
    if (app2) await app2.stop();
    else if (app1) await app1.stop();
    await mock.close();
  }
});

test('restart finishes an interrupted translation when a valid sidecar was already committed', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-recover-sidecar-');
  const { video } = await makeVideoFixtures(dir);
  const offlineUrl = await closedBackendUrl();
  const dataDir = path.join(dir, 'data');
  let app1 = makeApp(dir);
  let app2 = null;
  try {
    await app1.updateSettings(baseSettings({
      output: { format: 'srt' },
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline', baseUrl: offlineUrl }],
    }));
    await sendWebhook(app1, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app1.waitFor(
      () => app1.state.queue.length === 1 && app1.worker.workerState.waitingForBackend === true,
      { timeoutMs: 10_000 },
    ), true);
    const jobId = app1.state.queue[0].id;
    await app1.stop();
    app1 = null;

    const statePath = path.join(dataDir, 'state.json');
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const job = raw.queue.find((entry) => entry.id === jobId);
    assert.ok(job);
    job.state = 'running';
    job.startedAt = new Date().toISOString();
    job.progress = { ...job.progress, phase: 'writing', message: 'writing subtitle files' };
    const sidecar = path.join(dir, 'video.ru.srt');
    fs.writeFileSync(sidecar, '1\n00:00:01,000 --> 00:00:02,000\nru: Recovered output\n', 'utf8');
    const staleTemp = path.join(dir, 'video.ru.srt.subtitle-translator-99-abcdef12.tmp');
    fs.writeFileSync(staleTemp, 'partial write', 'utf8');
    fs.writeFileSync(statePath, JSON.stringify(raw, null, 2));

    app2 = new App({
      dataDir,
      env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
      tools,
      fetchImpl: localOnlyFetch,
      logger: silentLogger,
    });
    app2.start();
    assert.equal(await app2.waitFor(
      () => app2.state.queue.length === 0
        && app2.state.history.some((entry) => entry.id === jobId && entry.state === 'done'),
      { timeoutMs: 10_000 },
    ), true);
    const finished = app2.state.history.find((entry) => entry.id === jobId);
    assert.match(finished.outputPath, /video\.ru\.srt$/);
    assert.equal(fs.existsSync(staleTemp), false, 'stale sidecar temp removed');
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.2.srt')), false, 'no duplicate sidecar created');
    assert.match(fs.readFileSync(sidecar, 'utf8'), /Recovered output/);
    assert.equal(app2.titleView('sonarr:101').files[0].hasTargetSub, true);
  } finally {
    if (app2) await app2.stop();
    else if (app1) await app1.stop();
  }
});

test('restart quarantines a suspicious sidecar and redoes the translation', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-recover-suspect-');
  const { video } = await makeVideoFixtures(dir);
  const offlineUrl = await closedBackendUrl();
  const dataDir = path.join(dir, 'data');
  const mock = await startMockOpenAICompatible({ catalogue: false });
  let app1 = makeApp(dir);
  let app2 = null;
  try {
    await app1.updateSettings(baseSettings({
      output: { format: 'srt' },
      queue: { autoTranslate: true, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline', baseUrl: offlineUrl }],
    }));
    await sendWebhook(app1, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.equal(await app1.waitFor(
      () => app1.state.queue.length === 1 && app1.worker.workerState.waitingForBackend === true,
      { timeoutMs: 10_000 },
    ), true);
    const jobId = app1.state.queue[0].id;
    await app1.stop();
    app1 = null;

    const statePath = path.join(dataDir, 'state.json');
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const job = raw.queue.find((entry) => entry.id === jobId);
    assert.ok(job);
    job.state = 'running';
    job.startedAt = new Date().toISOString();
    job.progress = { ...job.progress, phase: 'working', message: 'writing subtitle files' };
    const sidecar = path.join(dir, 'video.ru.srt');
    fs.writeFileSync(sidecar, '', 'utf8');
    fs.writeFileSync(statePath, JSON.stringify(raw, null, 2));

    app2 = new App({
      dataDir,
      env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
      tools,
      fetchImpl: localOnlyFetch,
      logger: silentLogger,
    });
    await app2.updateSettings({
      backends: [{ name: 'Online', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b' }],
    });
    app2.start();
    assert.equal(await app2.waitFor(
      () => app2.state.queue.length === 0
        && app2.state.history.some((entry) => entry.id === jobId && entry.state === 'done'),
      { timeoutMs: 25_000 },
    ), true);
    const suspects = fs.readdirSync(dir).filter((name) => name.includes('.suspect-'));
    assert.equal(suspects.length, 1, 'suspicious sidecar kept aside for inspection');
    assert.ok(app2.overview().events.some((event) => (
      event.kind === 'queue'
      && event.eventType === 'warning'
      && event.jobId === jobId
      && /Quarantined suspicious subtitle video\.ru\.srt as /.test(event.summary)
    )), 'quarantined suspicious sidecar is recorded in queue events');
    assert.match(fs.readFileSync(sidecar, 'utf8'), /ru: /, 'translation was redone cleanly');
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.2.srt')), false);
  } finally {
    if (app2) await app2.stop();
    else if (app1) await app1.stop();
    await mock.close();
  }
});

test('restart finishes an interrupted context job when the profile was already committed', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-recover-context-');
  const { video } = await makeVideoFixtures(dir);
  const offlineUrl = await closedBackendUrl();
  const dataDir = path.join(dir, 'data');
  let app1 = makeApp(dir);
  let app2 = null;
  try {
    await app1.updateSettings(baseSettings({
      output: { format: 'srt' },
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline', baseUrl: offlineUrl }],
    }));
    await sendWebhook(app1, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    const { jobId } = app1.queueContext(titleId);
    await app1.stop();
    app1 = null;

    const statePath = path.join(dataDir, 'state.json');
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const job = raw.queue.find((entry) => entry.id === jobId);
    assert.ok(job);
    const startedAt = new Date(Date.now() - 60_000).toISOString();
    const generatedAt = new Date().toISOString();
    job.state = 'running';
    job.startedAt = startedAt;
    job.progress = { ...job.progress, phase: 'model', message: 'Generating context' };
    const seasonKey = job.seasonNumber === null || job.seasonNumber === undefined ? 'default' : String(job.seasonNumber);
    raw.titles[titleId].contexts = {
      [seasonKey]: {
        profile: {
          targetLang: 'RU',
          synopsis: 'Context already committed before the kill.',
          genre: '',
          tone: '',
          setting: '',
          notes: '',
          characters: [],
          glossary: [],
          noTranslate: [],
          style: { formality: 'default', register: '', profanity: 'default', keepLineBreaks: true, maxLineChars: null },
          window: { previousLines: 12, followingLines: 3, maxChars: 4000, sceneGapSeconds: 3, resetContinuityAtScene: true },
          updatedAt: generatedAt,
        },
        updatedAt: generatedAt,
        generatedAt,
        metadata: null,
      },
    };
    fs.writeFileSync(statePath, JSON.stringify(raw, null, 2));

    app2 = new App({
      dataDir,
      env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
      tools,
      fetchImpl: localOnlyFetch,
      logger: silentLogger,
    });
    app2.start();
    assert.equal(await app2.waitFor(
      () => app2.state.queue.length === 0
        && app2.state.history.some((entry) => entry.id === jobId && entry.state === 'done'),
      { timeoutMs: 10_000 },
    ), true);
    assert.equal(app2.titleView(titleId).context.profile.synopsis, 'Context already committed before the kill.');
  } finally {
    if (app2) await app2.stop();
    else if (app1) await app1.stop();
  }
});

test('restart during active context generation requeues and completes without partial context', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-restart-active-context-');
  const { video } = await makeVideoFixtures(dir);
  let resolveChat;
  const chatStarted = new Promise((resolve) => { resolveChat = resolve; });
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    chatDelayMs: 300,
    onChatRequest: () => resolveChat(),
  });
  let app1 = null;
  let app2 = null;
  try {
    app1 = makeApp(dir);
    await app1.updateSettings(baseSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Slow', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app1, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    const { jobId } = app1.queueContext(titleId);
    assert.equal(await app1.waitFor(
      () => app1.state.queue.some((job) => job.id === jobId && job.state === 'running')
        && app1.worker.runningJobs.size === 1,
      { timeoutMs: 10_000 },
    ), true);
    let chatTimer = null;
    await Promise.race([
      chatStarted,
      new Promise((_, reject) => { chatTimer = setTimeout(() => reject(new Error('mock context request did not start')), 8000); }),
    ]);
    clearTimeout(chatTimer);
    assert.equal(app1.titleView(titleId).context.profile, null, 'context is not committed before the model replies');
    await app1.stop();

    app2 = new App({
      dataDir: path.join(dir, 'data'),
      env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
      tools,
      fetchImpl: localOnlyFetch,
      logger: silentLogger,
    });
    assert.equal(app2.state.queue.length, 1);
    assert.equal(app2.state.queue[0].id, jobId);
    assert.equal(app2.state.queue[0].state, 'queued');
    app2.start();
    assert.equal(await app2.waitFor(
      () => app2.state.queue.length === 0
        && app2.state.history.some((job) => job.id === jobId && job.state === 'done'),
      { timeoutMs: 25_000 },
    ), true);
    const view = app2.titleView(titleId);
    assert.ok(view.context.profile, 'context was generated after restart');
    assert.equal(view.context.profile.synopsis, 'Students run a radio club.');
    assert.equal(app2.state.history.filter((job) => job.id === jobId).length, 1);
    assert.equal(app2.state.history.some((job) => job.state === 'failed'), false);
  } finally {
    if (app2) await app2.stop();
    else if (app1) await app1.stop();
    await mock.close();
  }
});

test('startup removes stale temp files and keeps intentional translated files', async () => {
  const dir = tempDir('translatarr-temp-cleanup-');
  const dataDir = path.join(dir, 'data');
  const mediaDir = path.join(dir, 'media');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  const videoPath = path.join(mediaDir, 'ep.mkv');
  const cacheDir = path.join(dataDir, 'cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const tempFiles = [
    path.join(mediaDir, 'ep.subtitle-translator-123-0.tmp.mkv'),
    path.join(mediaDir, 'ep.subtitle-translator-123-0.srt'),
    path.join(mediaDir, 'ep.subtitle-translator-123-0.tmp.mkv.probe.srt'),
    path.join(mediaDir, 'ep.ru.ass.subtitle-translator-55-abcdef12.tmp'),
    path.join(dataDir, '.subtitle-translator-state-1-abc.tmp'),
    path.join(dataDir, '.subtitle-translator-settings-1-abc.tmp'),
    path.join(cacheDir, 'extract-abcdef12.srt'),
    path.join(cacheDir, 'dialogue-abcdef12.ass'),
  ];
  const keep = path.join(mediaDir, 'ep.translated.mkv');
  fs.writeFileSync(videoPath, '', 'utf8');
  for (const file of tempFiles) fs.writeFileSync(file, 'temp', 'utf8');
  fs.writeFileSync(keep, 'kept', 'utf8');
  fs.writeFileSync(path.join(dataDir, 'state.json'), JSON.stringify({
    version: 1,
    seq: 1,
    titles: {
      'sonarr:1': {
        id: 'sonarr:1', title: 'Cleanup', kind: 'series', source: 'sonarr', path: mediaDir,
        files: {
          f1: {
            id: 'f1', path: videoPath, exists: true, scanned: true, tracks: [],
            hasTargetSub: false, lastScannedAt: new Date().toISOString(),
          },
        },
      },
    },
    queue: [],
    history: [],
    events: [],
  }));
  const app = new App({
    dataDir,
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    app.start();
    for (const file of tempFiles) assert.equal(fs.existsSync(file), false, `removed ${path.basename(file)}`);
    assert.equal(fs.existsSync(videoPath), true);
    assert.equal(fs.existsSync(keep), true, 'kept translated file is not treated as temp');
  } finally {
    await app.stop();
  }
});

test('stop waits for accepted webhook processing before persisting restart state', async () => {
  const dir = tempDir('translatarr-stop-webhook-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  app.settings.save({ queue: { autoTranslate: false, autoContext: false } });
  app.library.upsertFileFromMeta = async (title, meta) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const now = new Date().toISOString();
    const file = {
      id: 'f1', path: meta.path, exists: true, scanned: true, tracks: [],
      hasTargetSub: false, manualTrackId: null, selectedTrackId: null,
      selectedSource: null, selectionReason: 'no-source-track', error: null,
      lastScannedAt: now, mtimeMs: null, size: null,
      createdAt: now, updatedAt: now,
    };
    title.files[file.id] = file;
    return file;
  };
  app.acceptWebhook(
    'sonarr',
    app.settings.getWebhookToken('sonarr'),
    sonarrDownloadPayload({ videoPath: '/media/Show/S01E02.mkv' }),
  );
  await app.stop();

  const app2 = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  assert.ok(app2.state.titles['sonarr:101']?.files?.f1, 'in-flight webhook event was applied and persisted before stop returned');
  assert.ok(app2.state.events.some((event) => event.source === 'sonarr'), 'webhook event recorded');
});


test('metadata and arr availability tests update health, respect manual cooldown and use credential overrides', async () => {
  const dir = tempDir('subtitle-translator-avail-');
  const fetchCalls = [];
  const fetchImpl = async (url, options = {}) => {
    const raw = String(url);
    fetchCalls.push({ url: raw, method: options.method || 'GET', headers: options.headers || {}, body: options.body });
    const parsed = new URL(raw);
    if (parsed.hostname === 'graphql.anilist.co') {
      return { ok: true, status: 200, async text() { return JSON.stringify({ data: { Media: { id: 1 } } }); } };
    }
    if (parsed.hostname === 'api.themoviedb.org') {
      return { ok: true, status: 200, async text() { return JSON.stringify({ images: {} }); } };
    }
    if (parsed.hostname === 'sonarr.local') {
      return { ok: true, status: 200, async text() { return JSON.stringify({ appName: 'Sonarr', version: '4.0.0' }); } };
    }
    throw new Error(`unexpected fetch ${raw}`);
  };
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools,
    fetchImpl,
    logger: silentLogger,
  });
  app.start();
  try {
    await app.updateSettings(baseSettings({
      metadata: { providers: ['anilist'], checkIntervalSeconds: 120 },
      arr: { checkIntervalSeconds: 180, sonarr: { url: 'http://sonarr.local:8989', apiKey: 'sonarr-key' } },
    }));
    assert.equal(app.settingsView().metadata.checkIntervalSeconds, 120);
    assert.equal(app.settingsView().arr.checkIntervalSeconds, 180);

    const anilist = await app.testMetadataProvider('anilist');
    assert.equal(anilist.ok, true);
    const throttledMetadata = await app.testMetadataProvider('anilist');
    assert.equal(throttledMetadata.throttled, true);
    assert.equal(fetchCalls.filter((call) => call.url.includes('anilist')).length, 1);
    assert.equal(app.settingsView().metadata.health.anilist.ok, true);
    assert.equal(app.overview().metadataHealth.anilist.ok, true);

    const tmdb = await app.testMetadataProvider('tmdb', { apiKey: 'unsaved-key' });
    assert.equal(tmdb.ok, true);
    const tmdbCall = fetchCalls.find((call) => call.url.includes('api.themoviedb.org'));
    assert.equal(new URL(tmdbCall.url).searchParams.get('api_key'), 'unsaved-key');
    assert.equal(app.settingsView().metadata.health.tmdb.ok, true, 'unselected tested provider still visible');

    const sonarr = await app.testArrConnection('sonarr');
    assert.equal(sonarr.ok, true);
    assert.deepEqual(sonarr.detail, { appName: 'Sonarr', version: '4.0.0' });
    const sonarrCall = fetchCalls.find((call) => call.url.includes('sonarr.local'));
    assert.equal(new URL(sonarrCall.url).pathname, '/api/v3/system/status');
    assert.equal(sonarrCall.headers['X-Api-Key'], 'sonarr-key');
    assert.equal(app.settingsView().arr.health.sonarr.ok, true);
    assert.equal(app.overview().arrHealth.sonarr.ok, true);

    const throttledArr = await app.testArrConnection('sonarr', { url: 'http://other.local', apiKey: 'other' });
    assert.equal(throttledArr.throttled, true);
    assert.equal(fetchCalls.filter((call) => call.url.includes('sonarr.local')).length, 1);

    const radarr = await app.testArrConnection('radarr');
    assert.equal(radarr.ok, false);
    assert.match(radarr.error, /Radarr URL is not configured/);

    await assert.rejects(() => app.testMetadataProvider('bogus'), /Unknown metadata provider/);
    await assert.rejects(() => app.testArrConnection('bogus'), /Invalid arr source/);

    // Changing a connection clears its stale health entry; changing only intervals keeps it.
    await app.updateSettings({ arr: { sonarr: { url: 'http://changed.local:8989' } } });
    assert.equal(app.settingsView().arr.health.sonarr, null);
    const tmdbNextBefore = app.settingsView().metadata.health.tmdb.nextCheckAt;
    await app.updateSettings({ metadata: { checkIntervalSeconds: 60 } });
    const tmdbNextAfter = app.settingsView().metadata.health.tmdb.nextCheckAt;
    assert.ok(Date.parse(tmdbNextAfter) < Date.parse(tmdbNextBefore), 'interval change recalculates next check');
    await app.updateSettings({ arr: { checkIntervalSeconds: 240 } });
    assert.equal(app.settingsView().metadata.health.anilist.ok, true);
    assert.equal(app.settingsView().arr.health.radarr.ok, false);
  } finally {
    await app.stop();
  }
});


test('idle backend health checks expose overall status and follow queue.check interval', async () => {
  const dir = tempDir('subtitle-translator-backend-health-');
  let healthy = true;
  const probeCalls = [];
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools,
    fetchImpl: localOnlyFetch,
    probe: async (backend) => {
      probeCalls.push(backend.id);
      if (!healthy) return { ok: false, error: 'connection refused', unreachable: true, models: [], model: null };
      return { ok: true, model: 'idle-model', models: [{ id: 'idle-model' }], latencyMs: 4 };
    },
    logger: silentLogger,
  });
  app.start();
  try {
    await app.updateSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 12 },
      backends: [{ name: 'Idle', baseUrl: 'http://idle.local/v1', model: 'idle-model', enabled: true }],
    });
    let status = app.overview().backendHealthCheck;
    assert.equal(status.intervalSeconds, 12);
    assert.ok(status.nextCheckAt);
    app.restartBackendHealthMonitor(false);

    await app.runBackendHealthCheck();
    let overview = app.overview();
    assert.equal(probeCalls.length, 1);
    assert.equal(overview.backends[0].health.ok, true);
    assert.equal(overview.backends[0].model, 'idle-model');

    healthy = false;
    await app.runBackendHealthCheck();
    overview = app.overview();
    assert.equal(probeCalls.length, 2);
    assert.equal(overview.backends[0].health.ok, false);
    assert.equal(overview.backends[0].health.error, 'connection refused');

    await app.updateSettings({
      queue: { autoTranslate: false, autoContext: false, concurrency: 1, backendCheckSeconds: 30 },
    });
    status = app.overview().backendHealthCheck;
    assert.equal(status.intervalSeconds, 30);
    assert.ok(status.nextCheckAt);

    await app.updateSettings({
      backends: [{
        id: app.settings.getBackends()[0].id, name: 'Idle', baseUrl: 'http://idle.local/v1',
        model: 'idle-model', enabled: false,
      }],
    });
    assert.equal(app.overview().backendHealthCheck.nextCheckAt, null, 'no timer when no backend is enabled');
  } finally {
    await app.stop();
  }
});

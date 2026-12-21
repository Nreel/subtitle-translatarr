'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { App } = require('../src/core/app');
const { resolveTools } = require('../src/core/ffmpeg');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');
const {
  makeVideoFixtures,
  makeMultiSubtitleVideoFixture,
  writeSidecar,
  SRT_EN,
} = require('./helpers/fixtures');

const tools = resolveTools();
const integrationSkip = !tools.ffmpeg || !tools.ffprobe;
const silentLogger = { info() {}, warn() {}, error() {} };

const SRT_RU = `1
00:00:01,000 --> 00:00:03,000
Привет, как дела?

2
00:00:04,000 --> 00:00:06,000
Все хорошо, спасибо.
`;

function localOnlyFetch(url, options) {
  const text = String(url);
  if (text.includes('127.0.0.1') || text.includes('localhost')) return fetch(url, options);
  return Promise.reject(new Error('external metadata disabled in tests'));
}

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeApp(dir) {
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
      sourceLanguages: ['EN'],
      preferDialogue: true,
    },
    library: { monitorMode: 'none' },
    queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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

test('target subtitle verification runs from scans, reports in history/status/title, and re-verifies on profile changes', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-verify-app-');
  const { video } = await makeVideoFixtures(dir);
  writeSidecar(dir, 'video.ru.srt', SRT_EN);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: false,
      },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 1
        && app.titleView(titleId).files[0].scanned
        && app.titleView(titleId).files[0].hasTargetSub,
      { timeoutMs: 15_000 },
    ), true);
    assert.equal(app.state.history.some((job) => job.type === 'verify'), false, 'verification is off by default');

    await app.updateSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: true,
      },
    });
    const first = await waitForJob(app, (job) => job.type === 'verify' && job.state === 'done', 15_000);
    assert.equal(first.verification.mode, 'app');
    assert.equal(first.verification.detectorVersion, 2);
    assert.equal(first.verification.status, 'mismatch');
    assert.equal(first.verification.targetLang, 'RU');
    assert.equal(first.verification.tracks[0].detected.code, 'EN');
    assert.equal(first.verification.tracks[0].detectedBy, 'app');
    assert.match(first.verification.summary, /expected Russian \(RU\), detected English \(EN\) by app detection/);

    const overview = app.overview();
    const jobView = overview.history.find((job) => job.id === first.id);
    assert.equal(jobView.verification.status, 'mismatch');
    assert.ok(jobView.target && jobView.target.href.includes('focus=file'), 'verification job links to the episode card');
    const mismatchEvent = overview.events.find((event) => event.jobId === first.id && event.eventType === 'verify-mismatch');
    assert.ok(mismatchEvent, 'verification mismatch is reported as a queue event/status-bar notice');
    assert.equal(mismatchEvent.ok, false);
    assert.match(mismatchEvent.summary, /Target subtitle language mismatch/);
    const fileView = app.titleView(titleId).files[0];
    assert.equal(fileView.targetVerification.status, 'mismatch');
    assert.equal(fileView.targetVerification.mode, 'app');
    assert.match(fileView.targetVerification.summary, /detected English \(EN\)/);

    // Re-evaluating unchanged media/profile must not enqueue duplicate checks.
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(app.state.history.filter((job) => job.type === 'verify').length, 1);
    assert.equal(app.state.queue.some((job) => job.type === 'verify'), false);

    // Disabling hides the stored result and stops new verification work.
    await app.updateSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: false,
      },
    });
    assert.equal(app.titleView(titleId).files[0].targetVerification, null);

    // A target language change plus a rescan discovering a target subtitle queues a new check.
    await app.updateSettings({
      languageProfile: {
        targetLang: 'DE',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: true,
      },
    });
    writeSidecar(dir, 'video.de.srt', SRT_EN);
    await sendWebhook(app, 'bazarr', { path: video, language: 'de' });
    const second = await waitForJob(app, (job) => job.type === 'verify' && job.id !== first.id && job.state === 'done', 15_000);
    assert.equal(second.verification.targetLang, 'DE');
    assert.equal(second.verification.status, 'mismatch');
    assert.equal(app.state.history.filter((job) => job.type === 'verify').length, 2);
  } finally {
    await app.stop();
  }
});

test('target verification scope checks only monitored episodes or all episodes', async () => {
  const dir = tempDir('translatarr-verify-scope-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools,
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  app.worker.closed = true;
  const now = new Date().toISOString();
  const makeFile = (id, monitored) => ({
    id,
    path: '/media/scope/' + id + '.mkv',
    relativePath: id + '.mkv',
    seasonNumber: 1,
    episodeNumber: 1,
    episodeLabel: 'S01E01',
    monitored,
    exists: true,
    scanned: true,
    hasTargetSub: true,
    manualTrackId: null,
    selectedTrackId: null,
    selectedSource: null,
    selectionReason: 'target-subtitle-present',
    tracks: [
      { id: id + '-en', translatable: true, source: 'embedded', format: 'ass', language: { code: 'EN' }, order: 0 },
      { id: id + '-ru', translatable: true, source: 'embedded', format: 'ass', language: { code: 'RU' }, order: 1 },
    ],
  });
  app.state.titles['sonarr:scope-a'] = {
    id: 'sonarr:scope-a', source: 'sonarr', kind: 'series', title: 'Scope A', monitored: true,
    path: '/media/scope', contexts: {}, updatedAt: now,
    files: { f1: makeFile('f1', true), f2: makeFile('f2', false) },
  };
  app.state.titles['sonarr:scope-b'] = {
    id: 'sonarr:scope-b', source: 'sonarr', kind: 'series', title: 'Scope B', monitored: false,
    path: '/media/scope-b', contexts: {}, updatedAt: now,
    files: { f3: makeFile('f3', true) },
  };
  const verifyPaths = () => app.state.queue
    .filter((job) => job.type === 'verify')
    .map((job) => job.filePath.split('/').pop())
    .sort();
  try {
    await app.updateSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: true,
      },
      library: { monitorMode: 'none' },
      queue: { autoContext: false },
    });
    assert.deepEqual(verifyPaths(), ['f1.mkv'], 'default scope checks only Sonarr/Radarr-monitored title/file');

    await app.updateSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: true,
        verifyTargetScope: 'all',
      },
    });
    assert.deepEqual(verifyPaths(), ['f1.mkv', 'f2.mkv', 'f3.mkv'], 'all scope checks unmonitored title/file too');

    await app.updateSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: true,
        verifyTargetScope: 'monitored',
      },
    });
    assert.deepEqual(verifyPaths(), ['f1.mkv'], 'switching back removes queued checks for unmonitored episodes');
    const skippedReasons = app.state.history
      .filter((job) => job.type === 'verify' && job.state === 'skipped')
      .map((job) => job.reason);
    assert.ok(skippedReasons.some((reason) => /outside the target verification scope/.test(reason)));

    // Newly monitored file is picked up on evaluation.
    app.state.titles['sonarr:scope-a'].files.f2.monitored = true;
    app.library.evaluateTitle(app.state.titles['sonarr:scope-a'], { kick: false });
    assert.deepEqual(verifyPaths(), ['f1.mkv', 'f2.mkv']);
  } finally {
    app.persistNow();
  }
});

test('verified target subtitle reports success and removal of queued verification when disabled', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-verify-ok-');
  const { video } = await makeVideoFixtures(dir);
  writeSidecar(dir, 'video.ru.srt', SRT_RU);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: true,
      },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    const job = await waitForJob(app, (entry) => entry.type === 'verify' && entry.state === 'done', 15_000);
    assert.equal(job.verification.status, 'verified');
    assert.equal(job.verification.tracks[0].detected.code, 'RU');
    assert.equal(job.verification.tracks[0].detectedBy, 'app');
    const event = app.overview().events.find((entry) => entry.jobId === job.id && entry.eventType === 'verify-verified');
    assert.ok(event, 'verified result is reported in history/status bar');
    assert.equal(event.ok, true);

    const title = app.state.titles[titleId];
    const file = Object.values(title.files)[0];
    const queuedVerify = app.queue.enqueueVerify({
      titleId: title.id,
      titleName: title.title,
      kind: title.kind,
      filePath: file.path,
      episodeLabel: file.episodeLabel || null,
      seasonNumber: file.seasonNumber ?? null,
    });
    assert.equal(queuedVerify.created, true);
    await app.updateSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: false,
      },
    });
    const skipped = app.state.history.find((entry) => entry.id === queuedVerify.job.id);
    assert.ok(skipped, 'queued verification is moved out of the queue when the feature is disabled');
    assert.equal(skipped.state, 'skipped');
    assert.match(skipped.reason, /verification is disabled/i);
  } finally {
    await app.stop();
  }
});

test('target verification uses LLM mode and app detection catches an LLM answer that contradicts the text', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-verify-llm-');
  const { video } = await makeMultiSubtitleVideoFixture(dir, [
    { format: 'srt', content: SRT_EN, language: 'rus' },
  ], tools);
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    detectedLanguage: { language: 'Russian', language_name: 'Russian' },
  });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        sourceLangMode: 'guess',
        sourceLangLlmConfirm: true,
        verifyTargetSubtitles: true,
      },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const job = await waitForJob(app, (entry) => entry.type === 'verify' && entry.state === 'done', 20_000);
    assert.equal(mock.requests.filter((request) => request.languageRequest).length, 1, 'verification makes one LLM language request per target track');
    assert.equal(job.verification.mode, 'llm');
    assert.equal(job.verification.status, 'ambiguous');
    assert.equal(job.verification.tracks[0].appDetected.code, 'EN');
    assert.equal(job.verification.tracks[0].llmDetected.code, 'RU');
    assert.equal(job.verification.tracks[0].detectedBy, 'llm');
    assert.equal(job.verification.tracks[0].disagreement, true);
    assert.match(job.verification.summary, /LLM reports Russian \(RU\), app detection suggests English \(EN\)/);
    const event = app.overview().events.find((entry) => entry.jobId === job.id && entry.eventType === 'verify-ambiguous');
    assert.ok(event, 'ambiguous verification is reported in history/status bar');
    assert.equal(event.ok, false);
    assert.equal(app.titleView('sonarr:101').files[0].targetVerification.status, 'ambiguous');
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('enabling verification for a large library batches state writes and events', async () => {
  const dir = tempDir('translatarr-verify-bulk-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools,
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  app.worker.closed = true;
  const now = new Date().toISOString();
  const files = {};
  for (let index = 1; index <= 120; index += 1) {
    const id = 'f' + index;
    files[id] = {
      id,
      path: '/media/bulk/E' + String(index).padStart(3, '0') + '.mkv',
      relativePath: 'E' + String(index).padStart(3, '0') + '.mkv',
      seasonNumber: 1,
      episodeNumber: index,
      episodeTitle: 'Episode ' + index,
      episodeLabel: 'S01E' + String(index).padStart(2, '0'),
      exists: true,
      scanned: true,
      hasTargetSub: true,
      manualTrackId: null,
      selectedTrackId: null,
      selectedSource: null,
      selectionReason: 'target-subtitle-present',
      tracks: [
        { id: id + '-en', translatable: true, source: 'embedded', format: 'ass', language: { code: 'EN' }, order: 0 },
        { id: id + '-ru', translatable: true, source: 'embedded', format: 'ass', language: { code: 'RU' }, order: 1 },
      ],
    };
  }
  app.state.titles['sonarr:bulk'] = {
    id: 'sonarr:bulk',
    source: 'sonarr',
    kind: 'series',
    title: 'Bulk Show',
    monitored: true,
    path: '/media/bulk',
    contexts: {},
    files,
    updatedAt: now,
  };
  let saveCalls = 0;
  const originalSave = app.stateStore.save.bind(app.stateStore);
  app.stateStore.save = () => {
    saveCalls += 1;
    return originalSave();
  };
  try {
    await app.updateSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: true,
      },
      library: { monitorMode: 'none' },
      queue: { autoContext: false },
    });
    assert.equal(app.state.queue.filter((job) => job.type === 'verify').length, 120);
    assert.equal(saveCalls, 1, 'bulk enable persists once');
    assert.equal(app.state.events.filter((event) => event.kind === 'queue' && /verification/i.test(event.summary || '')).length, 0, 'no per-file queued-verification event flood');
    assert.equal(app.state.events.filter((event) => event.eventType === 'language-profile-changed').length, 1);

    saveCalls = 0;
    app.state.events = [];
    await app.updateSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: false,
      },
    });
    assert.equal(app.state.queue.filter((job) => job.type === 'verify').length, 0);
    assert.equal(saveCalls, 1, 'bulk disable persists once');
    assert.equal(app.state.events.filter((event) => event.kind === 'queue' && /verification/i.test(event.summary || '')).length, 0, 'no per-file skipped-verification event flood');
  } finally {
    app.persistNow();
  }
});

test('stale ambiguous verification results from an older detector are rechecked while verified ones stay current', async () => {
  const dir = tempDir('translatarr-verify-stale-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools,
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  app.worker.closed = true;
  const now = new Date().toISOString();
  const makeFile = (id) => ({
    id,
    path: '/media/stale/' + id + '.mkv',
    relativePath: id + '.mkv',
    seasonNumber: 1,
    episodeNumber: 1,
    episodeLabel: 'S01E01',
    monitored: true,
    exists: true,
    scanned: true,
    hasTargetSub: true,
    manualTrackId: null,
    selectedTrackId: null,
    selectedSource: null,
    selectionReason: 'target-subtitle-present',
    tracks: [
      { id: id + '-en', translatable: true, source: 'embedded', format: 'ass', language: { code: 'EN' }, order: 0 },
      { id: id + '-ru', translatable: true, source: 'embedded', format: 'ass', language: { code: 'RU' }, order: 1 },
    ],
  });
  const fileA = makeFile('f1');
  const fileB = makeFile('f2');
  app.state.titles['sonarr:stale'] = {
    id: 'sonarr:stale', source: 'sonarr', kind: 'series', title: 'Stale Show', monitored: true,
    path: '/media/stale', contexts: {}, updatedAt: now,
    files: { f1: fileA, f2: fileB },
  };
  try {
    await app.updateSettings({
      languageProfile: { targetLang: 'RU', sourceLanguages: ['EN'], preferDialogue: true, verifyTargetSubtitles: false },
      library: { monitorMode: 'none' },
      queue: { autoContext: false },
    });
    const profile = app.settings.getLanguageProfile();
    const sigA = app.library.targetVerificationSignature(fileA, profile);
    const sigB = app.library.targetVerificationSignature(fileB, profile);
    fileA.targetVerification = { signature: sigA, targetLang: 'RU', mode: 'llm', status: 'ambiguous', summary: 'old', tracks: [] };
    fileB.targetVerification = { signature: sigB, targetLang: 'RU', mode: 'llm', status: 'verified', summary: 'old verified', tracks: [] };

    await app.updateSettings({
      languageProfile: { targetLang: 'RU', sourceLanguages: ['EN'], preferDialogue: true, verifyTargetSubtitles: true },
    });
    const queued = app.state.queue.filter((job) => job.type === 'verify').map((job) => job.filePath.split('/').pop());
    assert.deepEqual(queued, ['f1.mkv'], 'stale ambiguous result requeues; verified legacy result stays');
  } finally {
    app.persistNow();
  }
});

test('mismatch queueing translates mismatched target files and moves the bad sidecar aside', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-mismatch-queue-');
  const { video } = await makeVideoFixtures(dir);
  const badSidecar = writeSidecar(dir, 'video.ru.srt', SRT_EN);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: true,
      },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    const verifyJob = await waitForJob(app, (job) => job.type === 'verify' && job.state === 'done', 20_000);
    assert.equal(verifyJob.verification.status, 'mismatch');

    const summary = app.queueMismatchedTranslations({ titleId });
    assert.equal(summary.queued, 1);
    assert.equal(summary.mismatches, 1);
    const queued = app.state.queue.find((job) => job.type === 'translate' && job.replaceMismatch);
    assert.ok(queued, 'mismatch translation job is queued');
    const finished = await waitForJob(app, (job) => job.id === queued.id && job.state === 'done', 20_000);
    assert.equal(finished.replaceMismatch, true);
    assert.ok(fs.existsSync(path.join(dir, 'video.ru.ass')), 'new target subtitle is written');
    assert.equal(fs.existsSync(badSidecar), false, 'the mismatched target sidecar is not left in place');
    const backups = fs.readdirSync(dir).filter((name) => name.startsWith('video.ru.srt.mismatch-') && name.endsWith('.bak'));
    assert.equal(backups.length, 1, 'the old target subtitle is preserved as a .bak file');
    const translationRequests = mock.requests.filter((request) => !request.languageRequest && !request.contextRequest);
    assert.ok(translationRequests.some((request) => /from English to Russian/.test(request.system)));
    assert.equal(finished.sourceLanguage.sent.code, 'EN');
    assert.equal(finished.sourceLanguage.sent.by, 'app');

    const secondVerify = await waitForJob(app, (job) => job.type === 'verify' && job.id !== verifyJob.id && job.state === 'done', 20_000);
    assert.notEqual(secondVerify.id, verifyJob.id);
    assert.equal(secondVerify.verification.mode, 'app');
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('mismatch queueing uses a mislabeled target track detected language as the translation source', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-mismatch-track-');
  const { video } = await makeMultiSubtitleVideoFixture(dir, [
    { format: 'srt', content: SRT_EN, language: 'rus' },
  ], tools);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        verifyTargetSubtitles: true,
      },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const verifyJob = await waitForJob(app, (job) => job.type === 'verify' && job.state === 'done', 20_000);
    assert.equal(verifyJob.verification.status, 'mismatch');
    assert.equal(verifyJob.verification.tracks[0].detected.code, 'EN');
    const summary = app.queueMismatchedTranslations({ titleId: 'sonarr:101' });
    assert.equal(summary.queued, 1);
    const queued = app.state.queue.find((job) => job.type === 'translate' && job.replaceMismatch);
    assert.ok(queued && queued.sourceLangOverride === 'EN', 'verified detected language is used for the source fetch');
    const finished = await waitForJob(app, (job) => job.id === queued.id && job.state === 'done', 20_000);
    assert.equal(finished.sourceLanguage.sent.code, 'EN');
    assert.ok(mock.requests.some((request) => !request.languageRequest && !request.contextRequest && /from English to Russian/.test(request.system)));
    assert.ok(fs.existsSync(path.join(dir, 'multi-video.ru.ass')));
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('verification retries one concurrent subtitle edit and refuses stale repairs', async () => {
  const dir = tempDir('st-recheck-');
  const app = makeApp(dir);
  try {
    app.settings.save({ languageProfile: { targetLang: 'DE', verifyTargetSubtitles: true } });
    const target = writeSidecar(dir, 'video.de.srt', SRT_EN);
    const track = { id: 'target', source: 'sidecar', path: target, format: 'srt', translatable: true, language: { code: 'DE' } };
    const file = { id: 'f', exists: true, path: path.join(dir, 'video.mkv'), tracks: [track] };
    app.state.titles.example = { id: 'example', kind: 'movie', files: { f: file } };
    const job = { id: 'check', titleId: 'example', filePath: file.path };
    app.loader.previewTrack = async () => {
      fs.appendFileSync(target, ' ');
      return { preview: ['This is the first line.'] };
    };
    const check = () => app.worker.runVerifyJob(job, {}, new AbortController());
    assert.match((await check()).nextStep, /updated track/);
    assert.equal((await check()).skip, true);
    file.targetVerification = { signature: 'previous file', status: 'mismatch', targetLang: 'DE' };
    const result = await app.worker.runTranslateJob({ ...job, replaceMismatch: true }, {}, new AbortController());
    assert.match(result.reason, /changed since verification/);
    assert.ok(fs.existsSync(target));
  } finally { await app.stop(); }
});

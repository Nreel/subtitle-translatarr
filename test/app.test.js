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
const {
  makeVideoFixtures,
  makeMultiSubtitleVideoFixture,
  writeSidecar,
  SRT_EN,
  ASS_EN,
} = require('./helpers/fixtures');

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

test('automatic translation falls back to the next source language when the selected track has no readable lines', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-track-fallback-');
  const signsOnlyAss = `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: ED Lyrics,Arial,18,&Hffffff,&H000000,&H000000,&H000000,0,0,0,0,100,100,0,0,1,1.5,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:03.25,ED Lyrics,,0,0,0,,Song lyric only
`;
  const { video } = await makeMultiSubtitleVideoFixture(dir, [
    { format: 'ass', content: signsOnlyAss, language: 'eng', title: 'Track 1' },
    { format: 'ass', content: ASS_EN, language: 'jpn', title: 'Track 2' },
  ], tools);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: { targetLang: 'RU', sourceLanguages: ['EN', 'JA'], preferDialogue: true },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const finished = await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.type === 'translate' && job.state === 'done'),
      { timeoutMs: 20_000 },
    );
    assert.equal(finished, true, `queue did not finish: ${JSON.stringify(app.overview().activeJobs)} / ${JSON.stringify(app.overview().history)}`);
    const job = app.state.history.find((entry) => entry.type === 'translate' && entry.state === 'done');
    assert.match(job.trackId, /::s1$/, 'fallback selected the JA dialogue track instead of the EN signs track');
    assert.equal(fs.existsSync(path.join(dir, 'multi-video.ru.ass')), true);
    assert.match(fs.readFileSync(path.join(dir, 'multi-video.ru.ass'), 'utf8'), /ru: Hello/);
    assert.equal(app.state.history.some((entry) => entry.type === 'translate' && entry.state === 'failed'), false);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('LLM source-language confirmation runs once per translation job and feeds the translation prompt', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-llm-lang-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    chatDelayMs: 100,
    detectedLanguage: { language: 'German', language_name: 'German' },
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
        sourceLangLlmPrompt: 'CUSTOM {{tag}} | {{languages}}',
      },
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 1
        && app.titleView(titleId).files[0].scanned
        && Boolean(app.titleView(titleId).files[0].selectedTrackId),
      { timeoutMs: 15_000 },
    ), true);
    const file = app.titleView(titleId).files[0];
    const queued = app.queueTranslation(titleId, file.id, file.selectedTrackId);
    assert.equal(await app.waitFor(
      () => {
        const active = app.state.queue.find((job) => job.id === queued.jobId && job.state === 'running');
        return Boolean(active && active.progress?.phase === 'language'
          && /Confirming source language/i.test(active.progress?.message || ''));
      },
      { timeoutMs: 5000 },
    ), true, 'queue progress reports language confirmation while it runs');
    const activeView = app.overview().activeJobs.find((job) => job.id === queued.jobId);
    assert.ok(activeView, 'active job remains visible in the overview');
    assert.equal(activeView.progress.phase, 'language');
    assert.match(activeView.progress.message, /Confirming source language/);
    assert.equal(await app.waitFor(
      () => app.state.history.some((job) => job.id === queued.jobId && job.type === 'translate' && job.state === 'done'),
      { timeoutMs: 25_000 },
    ), true);

    const languageRequests = mock.requests.filter((request) => request.languageRequest);
    assert.equal(languageRequests.length, 1, 'one confirmation request per translation job');
    const languageRequest = languageRequests[0];
    assert.match(languageRequest.system, /^CUSTOM /);
    assert.ok(languageRequest.system.includes('EN=English'), 'supported languages placeholder is rendered');
    assert.ok(languageRequest.lines.length > 0 && languageRequest.lines.length <= 10);
    assert.ok(languageRequest.trackTag, 'track metadata tag is sent with the request');

    const translationRequests = mock.requests.filter((request) => !request.languageRequest && !request.contextRequest);
    assert.ok(translationRequests.length > 0);
    assert.ok(translationRequests.every((request) => /from German to Russian/.test(request.system)));
    assert.equal(mock.requests.some((request) => request.contextRequest), false, 'no context generation was queued');

    const overview = app.overview();
    const jobHistory = overview.history.find((job) => job.id === queued.jobId);
    const events = overview.events.filter((event) => event.jobId === queued.jobId);
    const startedEvent = events.find((event) => event.eventType === 'language-confirm-started');
    const doneEvent = events.find((event) => event.eventType === 'language-confirm-done');
    assert.ok(startedEvent, 'confirmation start is displayed in history');
    assert.equal(startedEvent.kind, 'queue');
    assert.equal(startedEvent.ok, true);
    assert.match(startedEvent.summary, /Confirming source language with LLM/);
    assert.ok(startedEvent.target && startedEvent.target.href, 'confirmation start links to the job target');
    assert.ok(doneEvent, 'confirmation success is displayed in history');
    assert.equal(doneEvent.ok, true);
    assert.match(doneEvent.summary, /Source language confirmed: German/);
    assert.ok(doneEvent.target && doneEvent.target.href, 'confirmation success links to the job target');
    assert.equal(events.some((event) => event.eventType === 'language-confirm-failed'), false);
    assert.ok(jobHistory && jobHistory.state === 'done');
    assert.ok(jobHistory.sourceLanguage, 'history records source language provenance');
    assert.equal(jobHistory.sourceLanguage.appDetected.code, 'EN');
    assert.equal(jobHistory.sourceLanguage.llmAttempted, true);
    assert.equal(jobHistory.sourceLanguage.llmDetected.code, 'DE');
    assert.equal(jobHistory.sourceLanguage.detected.code, 'DE');
    assert.equal(jobHistory.sourceLanguage.detected.by, 'llm');
    assert.equal(jobHistory.sourceLanguage.sent.code, 'DE');
    assert.equal(jobHistory.sourceLanguage.sent.by, 'llm');
    assert.match(jobHistory.sourceLanguage.trackLabel, /\bEN\b/);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('untagged subtitles queue via guessed language and use LLM confirmation before translation', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-untagged-guess-');
  const { video } = await makeMultiSubtitleVideoFixture(dir, [
    { format: 'srt', content: SRT_EN, language: 'und' },
  ], tools);
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    detectedLanguage: { language: 'English', language_name: 'English' },
  });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        sourceLangMode: 'guess',
        untaggedSubtitleMode: 'guess',
        sourceLangLlmConfirm: true,
      },
      library: { monitorMode: 'monitored' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    const payload = sonarrDownloadPayload({
      videoPath: video, seriesId: 21, tvdbId: 2121, title: 'Untagged Show',
    });
    payload.series.monitored = true;
    payload.episodes[0].monitored = true;
    await sendWebhook(app, 'sonarr', payload);

    const title = app.state.titles['sonarr:2121'];
    assert.ok(title);
    const file = Object.values(title.files)[0];
    assert.equal(file.scanned, true);
    const track = file.tracks[0];
    assert.equal(track.language, null, 'fixture embedded track has no language tag');
    assert.equal(track.guess?.code, 'EN', 'app language detection guesses the untagged track from text');
    assert.equal(file.selectedTrackId, track.id);
    assert.equal(file.selectionReason, null);
    assert.equal(app.state.queue.filter((job) => job.type === 'translate').length, 1);

    const finished = await waitForJob(app, (job) => job.type === 'translate' && job.state === 'done', 25_000);
    assert.ok(finished.trackId);
    const languageRequests = mock.requests.filter((request) => request.languageRequest);
    assert.equal(languageRequests.length, 1, 'LLM source-language confirmation runs for the untagged track');
    assert.equal(languageRequests[0].trackTag, null, 'confirmation is told the track has no metadata tag');
    const translationRequests = mock.requests.filter((request) => !request.languageRequest && !request.contextRequest);
    assert.ok(translationRequests.length > 0);
    assert.ok(translationRequests.every((request) => /from English to Russian/.test(request.system)),
      'confirmed language is used in translation prompts');
    assert.equal(fs.existsSync(path.join(dir, 'multi-video.ru.ass')), true);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('translation output updates current file state if sync replaces file object mid-job', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-file-replace-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false, chatDelayMs: 1000 });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
      },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 1
        && app.titleView(titleId).files[0].scanned
        && Boolean(app.titleView(titleId).files[0].selectedTrackId),
      { timeoutMs: 15_000 },
    ), true);
    const title = app.state.titles[titleId];
    const file = Object.values(title.files)[0];
    const queued = app.state.queue.find((job) => job.type === 'translate'
      && job.titleId === titleId && job.filePath === file.path);
    assert.ok(queued, 'translation job was queued');
    assert.equal(await app.waitFor(() => {
      const job = app.state.queue.find((entry) => entry.id === queued.id);
      return Boolean(job && job.state === 'running');
    }, { timeoutMs: 10_000 }), true, 'translation job started');

    // Simulate an Arr sync/webhook replacing the file object while translation runs.
    await app.library.upsertFileMetadata(title, {
      path: file.path,
      relativePath: file.relativePath,
      arrFileId: file.arrFileId,
      monitored: file.monitored ?? true,
      seasonNumber: file.seasonNumber,
      episodeNumber: file.episodeNumber,
      episodeTitle: file.episodeTitle,
    });
    const replaced = title.files[file.id];
    assert.notEqual(replaced, file, 'sync replaced the file object');
    assert.equal(replaced.hasTargetSub, false);

    const finished = await waitForJob(app, (job) => job.id === queued.id && job.state === 'done', 25_000);
    assert.ok(finished);
    const current = app.state.titles[titleId].files[file.id];
    assert.equal(current.hasTargetSub, true, 'current file object is marked target-present');
    assert.equal(current.selectionReason, 'target-subtitle-present');
    assert.ok(current.tracks.some((track) => track.source === 'sidecar' && track.language?.code === 'RU'),
      'reprobe attached the written RU sidecar to the current file object');
    assert.ok(current.lastScannedAt && current.lastScannedAt > queued.createdAt,
      'file scan timestamp reflects the post-translation reprobe');
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.ass')), true);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('untaggedSubtitleMode skip does not auto-queue untagged tracks and reports no source track', async () => {
  const dir = tempDir('translatarr-app-untagged-skip-');
  const app = makeApp(dir);
  const media = path.join(dir, 'e1.mkv');
  fs.writeFileSync(media, 'media');
  const mediaPath = media.replace(/\\/g, '/');
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
        sourceLangMode: 'guess',
        untaggedSubtitleMode: 'skip',
      },
      library: { monitorMode: 'monitored' },
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    const now = new Date().toISOString();
    const title = {
      id: 'sonarr:505',
      source: 'sonarr',
      kind: 'series',
      title: 'Untagged Show',
      monitored: true,
      path: dir.replace(/\\/g, '/'),
      contexts: {},
      updatedAt: now,
      files: {
        f1: {
          id: 'f1',
          path: mediaPath,
          relativePath: 'Season1/e1.mkv',
          seasonNumber: 1,
          episodeNumber: 1,
          exists: true,
          scanned: true,
          hasTargetSub: false,
          monitored: true,
          manualTrackId: null,
          selectedTrackId: null,
          selectedSource: null,
          selectionReason: null,
          tracks: [{
            id: 'und',
            translatable: true,
            language: null,
            languageTag: null,
            guess: { code: 'EN', name: 'English' },
            dialogue: true,
            source: 'embedded',
            format: 'ass',
            order: 0,
          }],
        },
      },
    };
    app.state.titles[title.id] = title;
    const contextJob = app.queue.enqueueContext({
      titleId: title.id,
      titleName: title.title,
      kind: 'series',
      seasonNumber: 1,
      seasonLabel: 'Season 1',
    });
    app.library.evaluateTitle(title, {
      kick: false,
      autoQueue: true,
      autoContextQueue: true,
    });
    const file = Object.values(title.files)[0];
    assert.equal(file.selectedTrackId, null);
    assert.equal(file.selectionReason, 'no-source-track');
    assert.equal(app.state.queue.some((job) => job.type === 'translate'), false);
    const skipped = app.state.history.find((entry) => entry.id === contextJob.job.id);
    assert.equal(skipped.state, 'skipped');
    assert.equal(skipped.reason, 'No source-language subtitle track available');

    await app.updateSettings({ languageProfile: { untaggedSubtitleMode: 'guess' } });
    app.library.evaluateTitle(title, {
      kick: false,
      autoQueue: true,
      autoContextQueue: true,
    });
    const selected = Object.values(title.files)[0];
    assert.equal(selected.selectedTrackId, 'und');
    assert.equal(selected.selectionReason, null);
    assert.equal(app.state.queue.filter((job) => job.type === 'translate').length, 1,
      'switching to guess queues the untagged track using the detected language');
  } finally {
    await app.stop();
  }
});

test('scans report files with no subtitle tracks and files outside the language profile', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-no-source-events-');
  const { video: bareVideo } = await makeMultiSubtitleVideoFixture(path.join(dir, 'bare'), [], tools);
  const { video: profileVideo } = await makeMultiSubtitleVideoFixture(
    path.join(dir, 'profile'),
    [{ format: 'srt', content: SRT_EN, language: 'eng' }],
    tools,
  );
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['FR'],
        preferDialogue: true,
        untaggedSubtitleMode: 'skip',
      },
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: bareVideo, seriesId: 2, tvdbId: 201, title: 'Bare Show', episodeFileId: 20,
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: profileVideo, seriesId: 3, tvdbId: 202, title: 'Profile Show', episodeFileId: 30,
    }));
    const events = app.overview().events;
    const noTracks = events.find((event) => event.eventType === 'no-subtitle-tracks');
    assert.ok(noTracks, JSON.stringify(events, null, 2));
    assert.equal(noTracks.kind, 'notification');
    assert.equal(noTracks.source, 'library');
    assert.equal(noTracks.ok, true);
    assert.equal(noTracks.variant, 'info');
    assert.match(noTracks.summary, /^No subtitle tracks found to translate from — Bare Show — S01E02 - Pilot$/);
    assert.equal(noTracks.target.href, `#/titles/${encodeURIComponent('sonarr:201')}`);

    const noMatch = events.find((event) => event.eventType === 'no-matching-source-track');
    assert.ok(noMatch, JSON.stringify(events, null, 2));
    assert.equal(noMatch.kind, 'notification');
    assert.equal(noMatch.source, 'library');
    assert.equal(noMatch.ok, true);
    assert.match(noMatch.summary, /^App detected 1 subtitle track but none match the current language profile — Profile Show — S01E02 - Pilot$/);
    assert.equal(noMatch.target.href, `#/titles/${encodeURIComponent('sonarr:202')}`);
  } finally {
    await app.stop();
  }
});

test('LLM source-language confirmation fallback is recorded as an error in history', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-llm-lang-fallback-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    detectedLanguage: { language: 'Klingon', language_name: 'Klingon' },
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
      },
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 1
        && app.titleView(titleId).files[0].scanned
        && Boolean(app.titleView(titleId).files[0].selectedTrackId),
      { timeoutMs: 15_000 },
    ), true);
    const file = app.titleView(titleId).files[0];
    const queued = app.queueTranslation(titleId, file.id, file.selectedTrackId);
    assert.equal(await app.waitFor(
      () => app.state.history.some((job) => job.id === queued.jobId && job.type === 'translate' && job.state === 'done'),
      { timeoutMs: 25_000 },
    ), true);

    const overview = app.overview();
    const job = overview.history.find((entry) => entry.id === queued.jobId);
    assert.ok(job.warnings.some((warning) => /Source language confirmation failed/.test(warning)),
      'fallback warning is recorded on the completed job');
    const events = overview.events.filter((event) => event.jobId === queued.jobId);
    assert.ok(events.some((event) => event.eventType === 'language-confirm-started' && event.ok === true));
    assert.equal(events.some((event) => event.eventType === 'language-confirm-done'), false);
    const failed = events.find((event) => event.eventType === 'language-confirm-failed');
    assert.ok(failed, 'fallback confirmation error is listed in history');
    assert.equal(failed.ok, false);
    assert.match(failed.error, /returned no supported language/);
    assert.match(failed.summary, /using app guess English/);
    assert.ok(failed.target && failed.target.href);
    const translationRequests = mock.requests.filter((request) => !request.languageRequest && !request.contextRequest);
    assert.ok(translationRequests.length > 0);
    assert.ok(translationRequests.every((request) => /from English to Russian/.test(request.system)),
      'translation falls back to the app language guess');
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('LLM source-language confirmation request errors are recorded in job and event history', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-llm-lang-error-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    script: [{ status: 400, body: { error: { message: 'bad language request' } } }],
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
      },
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 1
        && app.titleView(titleId).files[0].scanned
        && Boolean(app.titleView(titleId).files[0].selectedTrackId),
      { timeoutMs: 15_000 },
    ), true);
    const file = app.titleView(titleId).files[0];
    const queued = app.queueTranslation(titleId, file.id, file.selectedTrackId);
    assert.equal(await app.waitFor(
      () => app.state.history.some((job) => job.id === queued.jobId && job.type === 'translate' && job.state === 'failed'),
      { timeoutMs: 15_000 },
    ), true);

    const overview = app.overview();
    const job = overview.history.find((entry) => entry.id === queued.jobId);
    assert.match(job.error, /Source language confirmation failed/);
    assert.match(job.error, /bad language request/);
    const events = overview.events.filter((event) => event.jobId === queued.jobId);
    const failed = events.find((event) => event.eventType === 'language-confirm-failed');
    assert.ok(failed, 'failed confirmation request is listed in history');
    assert.equal(failed.ok, false);
    assert.match(failed.error, /bad language request/);
    assert.ok(failed.target && failed.target.href);
    assert.ok(events.some((event) => event.eventType === 'failed' && event.ok === false));
  } finally {
    await app.stop();
    await mock.close();
  }
});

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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
    const active = app.overview().activeJobs[0].progress.live.active;
    assert.deepEqual(active.lines.map((entry) => entry.source), [active.source]);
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
    assert.equal(firstJob.userQueued, true);
    assert.equal(secondJob.userQueued, true);
    app.reconcileAll();
    assert.equal(app.state.queue.length, 2, 'selected bulk jobs survive monitor reconciliation');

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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
        queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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

test('generated context drops noTranslate terms covered by characters or glossary before saving', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-context-conflicts-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    draft: {
      synopsis: 'Maomao watches the White Lady perform.',
      genre: 'mystery',
      tone: 'calm',
      setting: 'palace',
      characters: [{ source: 'Maomao', target: 'Маомао', gender: 'female', role: 'apothecary', relations: '', speech: '', notes: '' }],
      glossary: [{ source: 'White Lady', target: 'Белая Леди' }],
      noTranslate: ['Maomao', 'White Lady', 'API'],
    },
  });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    const { jobId } = app.queueContext(titleId);
    assert.equal(await app.waitFor(
      () => app.state.history.some((job) => job.id === jobId && job.state === 'done'),
      { timeoutMs: 15_000 },
    ), true);
    const profile = app.titleView(titleId).context.profile;
    assert.deepEqual(profile.noTranslate, ['API'], 'conflicting noTranslate entries are removed on save');
    assert.deepEqual(profile.characters.map((entry) => [entry.source, entry.target]), [['Maomao', 'Маомао']]);
    assert.deepEqual(profile.glossary.map((entry) => [entry.source, entry.target]), [['White Lady', 'Белая Леди']]);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('context can be edited manually and manual context jobs dedupe and replace edits', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-context-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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

test('translation omits stale season context for another target language', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-season-stale-context-');
  const { video } = await makeVideoFixtures(dir);
  const video2 = path.join(dir, 'video-s02e01.mkv');
  fs.copyFileSync(video, video2);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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

    app.saveContext(titleId, {
      synopsis: 'Season one synopsis',
      glossary: [{ source: 'club', target: 'клуб' }],
    }, 1);
    app.saveContext(titleId, {
      synopsis: 'Season two synopsis',
      glossary: [{ source: 'tower', target: 'башня' }],
    }, 2);
    app.state.titles[titleId].contexts['2'].profile.targetLang = 'EN';
    app.persistNow();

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
    const currentSystems = systems.filter((system) => system.includes('Season one synopsis'));
    assert.equal(currentSystems.length, 1, 'current-target season profile is sent');
    assert.ok(currentSystems[0].includes('клуб'));
    assert.equal(systems.some((system) => system.includes('Season two synopsis')), false,
      'stale synopsis is omitted');
    assert.equal(systems.some((system) => system.includes('башня')), false,
      'stale glossary is omitted');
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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

test('syncArr updates monitored flags and prunes queued auto work for unmonitored items', async () => {
  const dir = tempDir('translatarr-sync-monitored-');
  const app = makeApp(dir);
  const media = path.join(dir, 'e1.mkv');
  fs.writeFileSync(media, 'media');
  const mediaPath = media.replace(/\\/g, '/');
  let monitored = false;
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([{
        id: 6, title: 'Show', tvdbId: 101, path: dir, monitored,
      }]));
    } else if (url.pathname === '/api/v3/episodefile') {
      response.end(JSON.stringify([{
        id: 70, seasonNumber: 1, relativePath: path.basename(media), path: mediaPath, size: 5,
      }]));
    } else if (url.pathname === '/api/v3/episode') {
      response.end(JSON.stringify([{
        episodeFileId: 70, seasonNumber: 1, episodeNumber: 1, title: 'One',
      }]));
    } else {
      response.end(JSON.stringify([]));
    }
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    await app.updateSettings(baseSettings({
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
      arr: { sonarr: { url: arrUrl, apiKey: 'sonarr-key' } },
    }));
    const now = new Date().toISOString();
    app.state.titles['sonarr:101'] = {
      id: 'sonarr:101', source: 'sonarr', kind: 'series', title: 'Show', monitored: true,
      path: dir.replace(/\\/g, '/'), contexts: {}, updatedAt: now,
      files: {
        f1: {
          id: 'f1', path: mediaPath, exists: true, scanned: true, hasTargetSub: false,
          monitored: true, manualTrackId: null, selectedTrackId: 't1', selectedSource: 'auto',
          selectionReason: null,
          tracks: [{ id: 't1', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass' }],
        },
      },
    };
    const job = app.queue.enqueueTranslate({
      titleId: 'sonarr:101', titleName: 'Show', kind: 'series',
      filePath: mediaPath, trackId: 't1', trackLabel: 'EN',
    });
    assert.equal(job.created, true);

    const result = await app.syncArr({ sources: ['sonarr'] });
    assert.equal(result.ok, true);
    assert.equal(app.state.titles['sonarr:101'].monitored, false);
    const file = Object.values(app.state.titles['sonarr:101'].files)[0];
    assert.equal(file.monitored, false);
    const history = app.state.history.find((entry) => entry.id === job.job.id);
    assert.ok(history, 'queued auto job is pruned after sync marks the item unmonitored');
    assert.equal(history.state, 'skipped');
    assert.equal(history.reason, 'File is not monitored');
    assert.equal(app.state.queue.length, 0, 'sync does not auto queue');

    let monitorEvents = app.state.events.filter((event) => (
      event.kind === 'integration' && event.source === 'sonarr' && event.eventType === 'monitor-sync'
    ));
    assert.equal(monitorEvents.length, 1, 'one monitor-sync event for the changed sync');
    assert.equal(monitorEvents[0].summary, 'Sonarr monitor sync — 0 newly monitored, 1 unmonitored, queued 0 translation(s)');

    monitored = true;
    await app.syncArr({ sources: ['sonarr'] });
    assert.equal(app.state.titles['sonarr:101'].monitored, true);
    assert.equal(Object.values(app.state.titles['sonarr:101'].files)[0].monitored, true);
    assert.equal(app.state.queue.length, 1, 'newly monitored scanned files queue translations');
    assert.equal(app.state.queue[0].type, 'translate');
    assert.equal(app.state.queue[0].filePath, mediaPath);
    assert.equal(app.state.queue[0].manual, false);
    assert.equal(app.state.queue.some((job) => job.type === 'context'), false, 'autoContext false queues translations only');
    monitorEvents = app.state.events.filter((event) => (
      event.kind === 'integration' && event.source === 'sonarr' && event.eventType === 'monitor-sync'
    ));
    assert.equal(monitorEvents.length, 2);
    assert.equal(monitorEvents[0].summary, 'Sonarr monitor sync — 1 newly monitored, 0 unmonitored, queued 1 translation(s)');

    // Unchanged poll does not auto-queue duplicates or record another event.
    await app.syncArr({ sources: ['sonarr'] });
    assert.equal(app.state.queue.length, 1);
    monitorEvents = app.state.events.filter((event) => (
      event.kind === 'integration' && event.source === 'sonarr' && event.eventType === 'monitor-sync'
    ));
    assert.equal(monitorEvents.length, 2, 'unchanged poll records no monitor-sync event');
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await app.stop();
  }
});

test('syncArr queues translation and auto context for newly monitored scanned files', async () => {
  const dir = tempDir('translatarr-sync-monitored-queue-');
  const app = makeApp(dir);
  const media = path.join(dir, 'e1.mkv');
  fs.writeFileSync(media, 'media');
  const mediaPath = media.replace(/\\/g, '/');
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([{ id: 6, title: 'Show', tvdbId: 101, path: dir, monitored: true }]));
    } else if (url.pathname === '/api/v3/episodefile') {
      response.end(JSON.stringify([{
        id: 70, seasonNumber: 1, relativePath: path.basename(media), path: mediaPath, size: 5,
      }]));
    } else if (url.pathname === '/api/v3/episode') {
      response.end(JSON.stringify([{
        episodeFileId: 70, seasonNumber: 1, episodeNumber: 1, title: 'One', monitored: true,
      }]));
    } else {
      response.end(JSON.stringify([]));
    }
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
      arr: { checkIntervalSeconds: 0, sonarr: { url: arrUrl, apiKey: 'sonarr-key' } },
    }));
    const now = new Date().toISOString();
    app.state.titles['sonarr:101'] = {
      id: 'sonarr:101', source: 'sonarr', kind: 'series', title: 'Show', monitored: false,
      path: dir.replace(/\\/g, '/'), contexts: {}, updatedAt: now,
      files: {
        f1: {
          id: 'f1', path: mediaPath, exists: true, scanned: true, hasTargetSub: false, monitored: false,
          manualTrackId: null, selectedTrackId: 't1', selectedSource: 'auto', selectionReason: null,
          tracks: [{ id: 't1', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass' }],
        },
      },
    };

    const result = await app.syncArr({ sources: ['sonarr'] });
    assert.equal(result.ok, true);
    assert.equal(app.state.titles['sonarr:101'].monitored, true);
    const translateJobs = app.state.queue.filter((job) => job.type === 'translate');
    const contextJobs = app.state.queue.filter((job) => job.type === 'context');
    assert.equal(translateJobs.length, 1);
    assert.equal(translateJobs[0].filePath, mediaPath);
    assert.equal(translateJobs[0].manual, false);
    assert.equal(contextJobs.length, 1);
    assert.equal(contextJobs[0].seasonNumber, 1);
    assert.equal(contextJobs[0].manual, false);
    const monitorEvent = app.state.events.find((event) => (
      event.kind === 'integration' && event.source === 'sonarr' && event.eventType === 'monitor-sync'
    ));
    assert.ok(monitorEvent, 'monitor-sync integration event recorded');
    assert.equal(monitorEvent.summary, 'Sonarr monitor sync — 1 newly monitored, 0 unmonitored, queued 1 translation(s)');
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await app.stop();
  }
});

test('syncArr rescans a newly monitored title, uses untagged tracks, and skips files with target subtitles found on disk', async () => {
  const dir = tempDir('translatarr-sync-monitored-rescan-');
  const app = makeApp(dir);
  const media1 = path.join(dir, 'e1.mkv');
  const media2 = path.join(dir, 'e2.mkv');
  fs.writeFileSync(media1, 'media');
  fs.writeFileSync(media2, 'media');
  const mediaPath1 = media1.replace(/\\/g, '/');
  const mediaPath2 = media2.replace(/\\/g, '/');
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([{ id: 6, title: 'Show', tvdbId: 101, path: dir, monitored: true }]));
    } else if (url.pathname === '/api/v3/episodefile') {
      response.end(JSON.stringify([
        { id: 70, seasonNumber: 1, relativePath: path.basename(media1), path: mediaPath1, size: 5 },
        { id: 71, seasonNumber: 1, relativePath: path.basename(media2), path: mediaPath2, size: 5 },
      ]));
    } else if (url.pathname === '/api/v3/episode') {
      response.end(JSON.stringify([
        { episodeFileId: 70, seasonNumber: 1, episodeNumber: 1, title: 'One', monitored: true },
        { episodeFileId: 71, seasonNumber: 1, episodeNumber: 2, title: 'Two', monitored: true },
      ]));
    } else {
      response.end(JSON.stringify([]));
    }
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
      arr: { checkIntervalSeconds: 0, sonarr: { url: arrUrl, apiKey: 'sonarr-key' } },
    }));
    const now = new Date().toISOString();
    const oldTrack = { id: 'old', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass' };
    app.state.titles['sonarr:101'] = {
      id: 'sonarr:101', source: 'sonarr', kind: 'series', title: 'Show', monitored: false,
      path: dir.replace(/\\/g, '/'), contexts: {}, updatedAt: now,
      files: {
        f1: {
          id: 'f1', path: mediaPath1, arrFileId: 70, exists: true, scanned: true, hasTargetSub: false,
          monitored: false, manualTrackId: null, selectedTrackId: 'old', selectedSource: 'auto',
          selectionReason: null, tracks: [oldTrack],
        },
        f2: {
          id: 'f2', path: mediaPath2, arrFileId: 71, exists: true, scanned: true, hasTargetSub: false,
          monitored: false, manualTrackId: null, selectedTrackId: 'old', selectedSource: 'auto',
          selectionReason: null, tracks: [oldTrack],
        },
      },
    };
    const scanCalls = [];
    app.library.scanTitleFolder = async function stubRescan(title, options) {
      scanCalls.push(options);
      const files = Object.values(title.files);
      files[0].tracks = [{
        id: 'und', translatable: true, language: null, languageTag: null,
        dialogue: null, source: 'embedded', format: 'ass', order: 0,
      }];
      files[0].hasTargetSub = false;
      files[0].scanned = true;
      files[1].tracks = [{
        id: 'ru', translatable: true, language: { code: 'RU' },
        dialogue: true, source: 'sidecar', format: 'srt', order: 1,
      }];
      files[1].hasTargetSub = true;
      files[1].scanned = true;
      return files.length;
    };

    const result = await app.syncArr({ sources: ['sonarr'] });
    assert.equal(result.ok, true);
    assert.equal(scanCalls.length, 1, 'newly monitored title folder is rescanned once');
    assert.equal(scanCalls[0]?.inspectDialogue, false, 'monitor rescan uses the fast probe path');
    const translateJobs = app.state.queue.filter((job) => job.type === 'translate');
    assert.equal(translateJobs.length, 1, 'only the file without a target subtitle is queued');
    assert.equal(translateJobs[0].filePath, mediaPath1);
    assert.equal(translateJobs[0].trackId, 'und');
    const contextJobs = app.state.queue.filter((job) => job.type === 'context');
    assert.equal(contextJobs.length, 1);
    assert.equal(contextJobs[0].seasonNumber, 1);
    const monitorEvent = app.state.events.find((event) => (
      event.kind === 'integration' && event.source === 'sonarr' && event.eventType === 'monitor-sync'
    ));
    assert.equal(monitorEvent.summary, 'Sonarr monitor sync — 2 newly monitored, 0 unmonitored, queued 1 translation(s)');
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await app.stop();
  }
});

test('webhook monitoring toggle rescans disk, queues untagged tracks, and prunes on unmonitor', async () => {
  const dir = tempDir('translatarr-webhook-monitor-rescan-');
  const app = makeApp(dir);
  const media = path.join(dir, 'e1.mkv');
  fs.writeFileSync(media, 'media');
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    const scanCalls = [];
    app.library.scanTitleFolder = async function stubRescan(title, options) {
      scanCalls.push(options);
      const file = Object.values(title.files)[0];
      file.tracks = [{
        id: 'und', translatable: true, language: null, languageTag: null,
        dialogue: null, source: 'embedded', format: 'ass', order: 0,
      }];
      file.hasTargetSub = false;
      file.scanned = true;
      return 1;
    };
    const payload = sonarrDownloadPayload({
      videoPath: media,
      seriesId: 8,
      tvdbId: 808,
      title: 'GTO',
    });
    payload.series.monitored = false;
    payload.episodes[0].monitored = false;
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(app.state.queue.length, 0, 'unmonitored webhook queues nothing');
    assert.equal(scanCalls.length, 0, 'unmonitored title is not folder-scanned');

    payload.series.monitored = true;
    payload.episodes[0].monitored = true;
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(scanCalls.length, 1, 'becoming monitored rescans the title folder on disk');
    assert.equal(scanCalls[0]?.inspectDialogue, false);
    assert.equal(app.state.queue.filter((job) => job.type === 'translate').length, 1);
    assert.equal(app.state.queue.filter((job) => job.type === 'context').length, 1);

    payload.series.monitored = false;
    payload.episodes[0].monitored = false;
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(app.state.queue.length, 0, 'unmonitoring webhook prunes automatic translation and context jobs');
    const contextHistory = app.state.history.find((entry) => entry.type === 'context');
    assert.equal(contextHistory.state, 'skipped');
    assert.equal(contextHistory.reason, 'File is not monitored');
  } finally {
    await app.stop();
  }
});

test('unmonitoring while an automatic translation is queued or running cancels it and writes no subtitle', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-unmonitor-running-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    chatDelayMs: 500,
    models: [{ id: 'translate-gemma-4-sub-e4b', loaded: true, contextLength: 8192 }],
  });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Slow', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b' }],
    }));
    const payload = sonarrDownloadPayload({ videoPath: video, seriesId: 12, tvdbId: 1212, title: 'Monitor Show' });
    payload.series.monitored = true;
    payload.episodes[0].monitored = true;
    await sendWebhook(app, 'sonarr', payload);
    const running = await app.waitFor(() => {
      const job = app.state.queue.find((entry) => entry.type === 'translate');
      if (!job) return false;
      return job.state === 'running' && job.progress.phase === 'translating';
    }, { timeoutMs: 15_000 });
    assert.equal(running, true, 'automatic translation started');
    const job = app.state.queue.find((entry) => entry.type === 'translate');
    const file = Object.values(app.state.titles['sonarr:1212'].files)[0];

    payload.series.monitored = false;
    payload.episodes[0].monitored = false;
    await sendWebhook(app, 'sonarr', payload);
    const finished = await waitForJob(app, (entry) => entry.id === job.id, 15_000);
    assert.equal(finished.state, 'skipped', 'running automatic translation is cancelled by unmonitor');
    assert.equal(finished.reason, 'File is not monitored');
    assert.equal(app.state.queue.length, 0, 'queue is empty after unmonitor cancels running work');
    assert.equal(fs.existsSync(path.join(dir, `${path.parse(video).name}.ru.ass`)), false, 'no subtitle output is written');

    // Re-monitor and leave the backend unavailable so the job stays queued; unmonitor must remove it too.
    await app.updateSettings({
      backends: [{ name: 'Offline', baseUrl: await closedBackendUrl() }],
    });
    payload.series.monitored = true;
    payload.episodes[0].monitored = true;
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(await app.waitFor(() => app.state.queue.length === 1, { timeoutMs: 5000 }), true);
    const queuedId = app.state.queue[0].id;
    payload.series.monitored = false;
    payload.episodes[0].monitored = false;
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(app.state.queue.length, 0, 'queued automatic translation is removed by unmonitor');
    const queuedFinished = app.state.history.find((entry) => entry.id === queuedId);
    assert.equal(queuedFinished.state, 'skipped');
    assert.equal(queuedFinished.reason, 'File is not monitored');
    assert.equal(Object.values(app.state.titles['sonarr:1212'].files)[0].id, file.id);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('syncArr prunes automatic translation and context jobs when unmonitored while keeping manual and userQueued jobs', async () => {
  const dir = tempDir('translatarr-sync-monitored-prune-');
  const app = makeApp(dir);
  const media = path.join(dir, 'auto.mkv');
  fs.writeFileSync(media, 'media');
  const mediaPath = media.replace(/\\/g, '/');
  const manualPath = path.join(dir, 'manual.mkv').replace(/\\/g, '/');
  const bulkPath = path.join(dir, 'bulk.mkv').replace(/\\/g, '/');
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([{ id: 6, title: 'Show', tvdbId: 101, path: dir, monitored: false }]));
    } else if (url.pathname === '/api/v3/episodefile') {
      response.end(JSON.stringify([{
        id: 70, seasonNumber: 1, relativePath: path.basename(media), path: mediaPath, size: 5,
      }]));
    } else if (url.pathname === '/api/v3/episode') {
      response.end(JSON.stringify([{
        episodeFileId: 70, seasonNumber: 1, episodeNumber: 1, title: 'One', monitored: false,
      }]));
    } else {
      response.end(JSON.stringify([]));
    }
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
      arr: { checkIntervalSeconds: 0, sonarr: { url: arrUrl, apiKey: 'sonarr-key' } },
    }));
    const now = new Date().toISOString();
    const track = { id: 't1', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass' };
    const file = (id, filePath) => ({
      id, path: filePath, exists: true, scanned: true, hasTargetSub: false, monitored: true,
      manualTrackId: null, selectedTrackId: 't1', selectedSource: 'auto', selectionReason: null,
      tracks: [track],
    });
    app.state.titles['sonarr:101'] = {
      id: 'sonarr:101', source: 'sonarr', kind: 'series', title: 'Show', monitored: true,
      path: dir.replace(/\\/g, '/'), contexts: {}, updatedAt: now,
      files: {
        fAuto: file('fAuto', mediaPath),
        fManual: file('fManual', manualPath),
        fBulk: file('fBulk', bulkPath),
      },
    };
    const autoTranslate = app.queue.enqueueTranslate({
      titleId: 'sonarr:101', titleName: 'Show', kind: 'series',
      filePath: mediaPath, seasonNumber: 1, trackId: 't1', trackLabel: 'EN',
    }).job;
    const autoContext = app.queue.enqueueContext({
      titleId: 'sonarr:101', titleName: 'Show', kind: 'series', seasonNumber: 1,
    }).job;
    const manualContext = app.queue.enqueueContext({
      titleId: 'sonarr:101', titleName: 'Show', kind: 'series', seasonNumber: 2, manual: true,
    }).job;
    const manualJob = app.queue.enqueueTranslate({
      titleId: 'sonarr:101', titleName: 'Show', kind: 'series',
      filePath: manualPath, trackId: 't1', trackLabel: 'EN', manual: true,
    }).job;
    const bulkJob = app.queue.enqueueTranslate({
      titleId: 'sonarr:101', titleName: 'Show', kind: 'series',
      filePath: bulkPath, trackId: 't1', trackLabel: 'EN', userQueued: true,
    }).job;

    const result = await app.syncArr({ sources: ['sonarr'] });
    assert.equal(result.ok, true);
    assert.equal(app.state.titles['sonarr:101'].monitored, false);
    const activeIds = app.state.queue.map((job) => job.id);
    assert.equal(activeIds.includes(autoTranslate.id), false, 'automatic translation pruned');
    assert.equal(activeIds.includes(autoContext.id), false, 'automatic context pruned');
    assert.equal(activeIds.includes(manualJob.id), true, 'manual translation preserved');
    assert.equal(activeIds.includes(manualContext.id), true, 'manual context preserved');
    assert.equal(activeIds.includes(bulkJob.id), true, 'userQueued bulk translation preserved');
    const pruned = app.state.history.find((job) => job.id === autoTranslate.id);
    assert.equal(pruned.state, 'skipped');
    assert.equal(pruned.reason, 'File is not monitored');
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await app.stop();
  }
});

test('syncArr monitor mode none queues nothing even when an item becomes monitored', async () => {
  const dir = tempDir('translatarr-sync-monitor-none-');
  const app = makeApp(dir);
  const media = path.join(dir, 'e1.mkv');
  fs.writeFileSync(media, 'media');
  const mediaPath = media.replace(/\\/g, '/');
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([{ id: 6, title: 'Show', tvdbId: 101, path: dir, monitored: true }]));
    } else if (url.pathname === '/api/v3/episodefile') {
      response.end(JSON.stringify([{
        id: 70, seasonNumber: 1, relativePath: path.basename(media), path: mediaPath, size: 5,
      }]));
    } else if (url.pathname === '/api/v3/episode') {
      response.end(JSON.stringify([{
        episodeFileId: 70, seasonNumber: 1, episodeNumber: 1, title: 'One', monitored: true,
      }]));
    } else {
      response.end(JSON.stringify([]));
    }
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'none' },
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
      arr: { checkIntervalSeconds: 0, sonarr: { url: arrUrl, apiKey: 'sonarr-key' } },
    }));
    const now = new Date().toISOString();
    app.state.titles['sonarr:101'] = {
      id: 'sonarr:101', source: 'sonarr', kind: 'series', title: 'Show', monitored: false,
      path: dir.replace(/\\/g, '/'), contexts: {}, updatedAt: now,
      files: {
        f1: {
          id: 'f1', path: mediaPath, exists: true, scanned: true, hasTargetSub: false, monitored: false,
          manualTrackId: null, selectedTrackId: 't1', selectedSource: 'auto', selectionReason: null,
          tracks: [{ id: 't1', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass' }],
        },
      },
    };

    const result = await app.syncArr({ sources: ['sonarr'] });
    assert.equal(result.ok, true);
    assert.equal(app.state.titles['sonarr:101'].monitored, true);
    assert.equal(app.state.queue.length, 0, 'monitor mode none suppresses automatic queueing');
    const monitorEvent = app.state.events.find((event) => (
      event.kind === 'integration' && event.source === 'sonarr' && event.eventType === 'monitor-sync'
    ));
    assert.ok(monitorEvent);
    assert.match(monitorEvent.summary, /1 newly monitored/);
    assert.match(monitorEvent.summary, /queued 0 translation/);
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await app.stop();
  }
});

test('syncArr queues newly monitored unscanned files through the background fast scan', async () => {
  const dir = tempDir('translatarr-sync-unscanned-');
  const app = makeApp(dir);
  const media = path.join(dir, 'e1.mkv');
  fs.writeFileSync(media, 'media');
  const mediaPath = media.replace(/\\/g, '/');
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([{ id: 6, title: 'Show', tvdbId: 101, path: dir, monitored: true }]));
    } else if (url.pathname === '/api/v3/episodefile') {
      response.end(JSON.stringify([{
        id: 70, seasonNumber: 1, relativePath: path.basename(media), path: mediaPath, size: 5,
      }]));
    } else if (url.pathname === '/api/v3/episode') {
      response.end(JSON.stringify([{
        episodeFileId: 70, seasonNumber: 1, episodeNumber: 1, title: 'One', monitored: true,
      }]));
    } else {
      response.end(JSON.stringify([]));
    }
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
      arr: { checkIntervalSeconds: 0, sonarr: { url: arrUrl, apiKey: 'sonarr-key' } },
    }));
    app.library.scanFileFast = async (title, file) => {
      file.scanned = true;
      file.lastScannedAt = new Date().toISOString();
      file.hasTargetSub = false;
      file.tracks = [{ id: 't1', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass' }];
      return file;
    };

    const result = await app.syncArr({ sources: ['sonarr'] });
    assert.equal(result.ok, true);
    const file = Object.values(app.state.titles['sonarr:101'].files)[0];
    assert.equal(file.scanned, false, 'metadata import starts unscanned');
    assert.equal(await app.waitFor(
      () => app.state.queue.some((job) => job.type === 'translate') && file.scanned === true,
      { timeoutMs: 5000 },
    ), true, 'background scan then queues the newly monitored file');
    assert.equal(app.state.queue.filter((job) => job.type === 'translate').length, 1);
    assert.equal(app.state.queue.filter((job) => job.type === 'context').length, 1);
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await app.stop();
  }
});

test('syncArr monitor mode all queues an unmonitored file after its background scan', async () => {
  const dir = tempDir('translatarr-sync-monitor-all-');
  const app = makeApp(dir);
  const media = path.join(dir, 'e1.mkv');
  fs.writeFileSync(media, 'media');
  const mediaPath = media.replace(/\\/g, '/');
  const arrServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([{ id: 6, title: 'Show', tvdbId: 101, path: dir, monitored: false }]));
    } else if (url.pathname === '/api/v3/episodefile') {
      response.end(JSON.stringify([{
        id: 70, seasonNumber: 1, relativePath: path.basename(media), path: mediaPath, size: 5,
      }]));
    } else if (url.pathname === '/api/v3/episode') {
      response.end(JSON.stringify([{
        episodeFileId: 70, seasonNumber: 1, episodeNumber: 1, title: 'One', monitored: false,
      }]));
    } else {
      response.end(JSON.stringify([]));
    }
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'all' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
      arr: { checkIntervalSeconds: 0, sonarr: { url: arrUrl, apiKey: 'sonarr-key' } },
    }));
    app.library.scanFileFast = async (title, file) => {
      file.scanned = true;
      file.lastScannedAt = new Date().toISOString();
      file.hasTargetSub = false;
      file.tracks = [{ id: 't1', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass' }];
      return file;
    };

    const result = await app.syncArr({ sources: ['sonarr'] });
    assert.equal(result.ok, true);
    assert.equal(app.state.titles['sonarr:101'].monitored, false);
    assert.equal(await app.waitFor(
      () => app.state.queue.some((job) => job.type === 'translate'),
      { timeoutMs: 5000 },
    ), true, 'mode all ignores unmonitored flags for auto queueing');
    assert.equal(app.state.queue.filter((job) => job.type === 'translate').length, 1);
    assert.equal(app.state.queue.filter((job) => job.type === 'context').length, 0);
  } finally {
    await new Promise((resolve) => arrServer.close(resolve));
    await app.stop();
  }
});

test('runArrMonitorSync is single-flight and periodic scheduling follows Arr connections and interval', async () => {
  const dir = tempDir('translatarr-arr-monitor-timer-');
  let release = () => {};
  let gate = new Promise((resolve) => { release = resolve; });
  let seriesRequests = 0;
  const arrServer = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/api/v3/series') {
      seriesRequests += 1;
      await gate;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify([]));
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify([]));
  });
  await new Promise((resolve) => arrServer.listen(0, '127.0.0.1', resolve));
  const arrUrl = `http://127.0.0.1:${arrServer.address().port}`;
  const app = makeApp(dir);
  let stopped = false;
  try {
    assert.equal(app.arrMonitorSyncTimer, null, 'no timer without Arr connections');
    assert.equal(app.arrMonitorSyncNextAt, null);
    await app.updateSettings(baseSettings({
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
      arr: { checkIntervalSeconds: 60, sonarr: { url: arrUrl, apiKey: 'sonarr-key' } },
    }));
    assert.ok(app.arrMonitorSyncTimer, 'timer scheduled when Arr connection configured');
    assert.ok(app.arrMonitorSyncNextAt > Date.now() + 50_000, 'first periodic sync waits for the interval');

    const first = app.runArrMonitorSync();
    assert.equal(await app.waitFor(() => seriesRequests >= 1, { timeoutMs: 3000 }), true);
    const second = app.runArrMonitorSync();
    assert.equal(app.arrMonitorSyncRunning, true);
    assert.equal(seriesRequests, 1, 'second call joins the in-flight sync instead of overlapping');
    release();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    assert.equal(firstResult.ok, true);
    assert.equal(secondResult.ok, true);
    assert.equal(seriesRequests, 1, 'periodic sync is single-flight');
    assert.equal(app.arrMonitorSyncRunning, false);

    await app.updateSettings({ arr: { checkIntervalSeconds: 0 } });
    assert.equal(app.arrMonitorSyncTimer, null, '0 disables the periodic monitor sync');
    assert.equal(app.arrMonitorSyncNextAt, null);
    assert.equal(await app.runArrMonitorSync(), null);
    assert.equal(seriesRequests, 1, 'disabled interval skips runArrMonitorSync');

    await app.updateSettings({ arr: { checkIntervalSeconds: 60, sonarr: { url: '' } } });
    assert.equal(app.arrMonitorSyncTimer, null, 'no timer without a configured Sonarr/Radarr connection');
    assert.equal(app.arrMonitorSyncNextAt, null);
    assert.equal(await app.runArrMonitorSync(), null);
    assert.equal(seriesRequests, 1);

    await app.updateSettings({ arr: { sonarr: { url: arrUrl, apiKey: 'sonarr-key' } } });
    assert.ok(app.arrMonitorSyncTimer);
    await app.stop();
    stopped = true;
    assert.equal(app.arrMonitorSyncClosed, true);
    assert.equal(app.arrMonitorSyncTimer, null);
    assert.equal(app.arrMonitorSyncNextAt, null);
  } finally {
    release();
    await new Promise((resolve) => arrServer.close(resolve));
    if (!stopped) await app.stop();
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
    assert.equal(scan.force, false);
    assert.deepEqual(scan.titleScans, []);
    const scanEvents = app.overview().events.filter((event) => event.kind === 'scan' && event.source === 'library');
    assert.ok(scanEvents.some((event) => event.eventType === 'scan-started' && event.summary === 'File scan started — 3 file(s)'));
    assert.ok(scanEvents.some((event) => event.eventType === 'scan-cancelled' && event.ok === true && event.summary === 'File scan cancelled — 1/3 files'));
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
    assert.ok(app.overview().events.some((event) => (
      event.eventType === 'scan-completed' && event.summary === 'File scan completed — 2/2 files'
    )));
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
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
  app.settings.save({ queue: { autoContext: false } });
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


test('library monitor mode filters auto work, preserves manual jobs, and manual queueing ignores the mode', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-monitor-mode-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    const payload = sonarrDownloadPayload({ videoPath: video, seriesId: 1, tvdbId: 101 });
    payload.series.monitored = false;
    payload.episodes[0].monitored = false;
    await sendWebhook(app, 'sonarr', payload);
    const title = app.state.titles['sonarr:101'];
    assert.equal(title.monitored, false);
    const file = Object.values(title.files)[0];
    assert.equal(file.monitored, false);
    assert.equal(app.state.queue.length, 0, 'unmonitored files are not auto-queued in monitored mode');

    await app.updateSettings({ library: { monitorMode: 'all' } });
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(await app.waitFor(() => app.state.queue.length === 1, { timeoutMs: 5000 }), true, 'mode all ignores monitored flags');

    await app.updateSettings({ library: { monitorMode: 'monitored' } });
    assert.equal(app.state.queue.length, 0, 'mode change prunes the automatic job');
    const pruned = app.state.history.find((entry) => entry.state === 'skipped');
    assert.equal(pruned.reason, 'File is not monitored');

    const view = app.titleView('sonarr:101');
    const track = view.files[0].tracks.find((entry) => entry.translatable);
    app.queueTranslation('sonarr:101', view.files[0].id, track.id);
    assert.equal(app.state.queue.length, 1);
    assert.equal(app.state.queue[0].manual, true);

    await app.updateSettings({ library: { monitorMode: 'none' } });
    assert.equal(app.state.queue.length, 1, 'manual jobs stay when the file becomes ineligible');
    assert.equal(app.state.queue[0].manual, true);

    app.clearQueue();
    Object.values(app.state.titles['sonarr:101'].files)[0].manualTrackId = null;
    const manual = app.queueMissingTranslations();
    assert.equal(manual.unmonitored, 0);
    assert.equal(manual.queued, 1, 'manual queueMissingTranslations ignores monitor mode none');
    assert.equal(app.state.queue.length, 1);
    const bulkJob = app.state.queue[0];
    assert.equal(bulkJob.userQueued, true, 'manual bulk queue marks jobs userQueued');
    assert.equal(bulkJob.manual, false);

    await app.updateSettings({ library: { monitorMode: 'monitored' } });
    assert.equal(app.state.queue.some((entry) => entry.id === bulkJob.id), true, 'userQueued bulk job survives monitor reconciliation');
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(app.state.queue.some((entry) => entry.id === bulkJob.id), true, 'userQueued bulk job survives webhook evaluateTitle');
    app.reconcileAll();
    assert.equal(app.state.queue.some((entry) => entry.id === bulkJob.id), true, 'userQueued bulk job survives reconcileAll');

    app.clearQueue();
    const monitoredManual = app.queueMissingTranslations();
    assert.equal(monitoredManual.queued, 1, 'manual bulk queueing works for unmonitored files in monitored mode');
    const monitoredBulkJob = app.state.queue[0];
    assert.equal(monitoredBulkJob.userQueued, true);
    app.reconcileAll();
    assert.equal(
      app.state.queue.some((entry) => entry.id === monitoredBulkJob.id),
      true,
      'userQueued bulk job for an unmonitored file survives reconciliation in monitored mode',
    );
  } finally {
    await app.stop();
  }
});

test('automatic translation follows monitor mode while auto context stays an independent toggle', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-monitor-auto-context-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    const payload = sonarrDownloadPayload({ videoPath: video, seriesId: 1, tvdbId: 101 });
    payload.series.monitored = false;
    payload.episodes[0].monitored = false;

    await sendWebhook(app, 'sonarr', payload);
    assert.equal(app.state.queue.length, 0, 'unmonitored files skip automatic translation and context in monitored mode');

    await app.updateSettings({ library: { monitorMode: 'all' } });
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(await app.waitFor(
      () => app.state.queue.some((job) => job.type === 'translate')
        && app.state.queue.some((job) => job.type === 'context'),
      { timeoutMs: 10_000 },
    ), true, 'mode all ignores monitored flags for automatic translation and context');
    const autoTranslation = app.state.queue.find((job) => job.type === 'translate');
    assert.equal(autoTranslation.manual, false);
    assert.equal(autoTranslation.userQueued, false);

    await app.updateSettings({ library: { monitorMode: 'monitored' } });
    assert.equal(app.state.queue.length, 0, 'switching to monitored prunes automatic work for unmonitored files');

    app.queueContext('sonarr:101', 1);
    assert.equal(app.state.queue.filter((job) => job.type === 'context').length, 1);
    await app.updateSettings({ library: { monitorMode: 'none' } });
    assert.equal(
      app.state.queue.filter((job) => job.type === 'context').length,
      1,
      'manual context generation survives monitor pruning',
    );

    app.clearQueue();
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(
      app.state.queue.length,
      0,
      'monitor mode none suppresses automatic translation and context even with autoContext enabled',
    );

    await app.updateSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
    });
    payload.series.monitored = true;
    payload.episodes[0].monitored = true;
    await sendWebhook(app, 'sonarr', payload);
    assert.equal(await app.waitFor(
      () => app.state.queue.some((job) => job.type === 'translate'),
      { timeoutMs: 10_000 },
    ), true, 'automatic translation runs with autoContext disabled');
    assert.equal(
      app.state.queue.filter((job) => job.type === 'context').length,
      0,
      'autoContext false suppresses automatic context jobs',
    );
    app.queueContext('sonarr:101', 1);
    assert.equal(
      app.state.queue.filter((job) => job.type === 'context').length,
      1,
      'manual context generation still works with autoContext disabled',
    );
  } finally {
    await app.stop();
  }
});

test('webhook title upsert skips folder scan for unmonitored titles and scans once monitored', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-title-scan-monitor-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    const series = {
      id: 2,
      title: 'Unmonitored Show',
      path: dir,
      tvdbId: 202,
      monitored: false,
    };
    await sendWebhook(app, 'sonarr', { eventType: 'SeriesAdd', series });
    let title = app.state.titles['sonarr:202'];
    assert.equal(title.monitored, false);
    assert.equal(Object.keys(title.files).length, 0, 'unmonitored title folder is not scanned');

    await sendWebhook(app, 'sonarr', { eventType: 'SeriesAdd', series: { ...series, monitored: true } });
    title = app.state.titles['sonarr:202'];
    assert.equal(title.monitored, true);
    assert.equal(Object.keys(title.files).length, 1);
    assert.equal(Object.values(title.files)[0].path, video.replace(/\\/g, '/'));
  } finally {
    await app.stop();
  }
});

test('webhook Download and SeriesAdd upserts use the fast probe path (inspectDialogue: false)', async () => {
  const dir = tempDir('translatarr-webhook-fast-probe-');
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    const originalUpsert = app.library.upsertFileFromMeta;
    const upsertOptions = [];
    app.library.upsertFileFromMeta = async function wrappedUpsert(...args) {
      upsertOptions.push(args[2]);
      return originalUpsert.apply(this, args);
    };
    const originalScan = app.library.scanTitleFolder;
    const scanOptions = [];
    app.library.scanTitleFolder = async function wrappedScan(...args) {
      scanOptions.push(args[1]);
      return originalScan.apply(this, args);
    };
    try {
      const series = {
        id: 3,
        title: 'Fast Probe Show',
        path: dir,
        tvdbId: 303,
        monitored: true,
      };
      await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
        videoPath: path.join(dir, 'Fast.Probe.S01E02.mkv'),
        seriesId: 3,
        tvdbId: 303,
        title: 'Fast Probe Show',
      }));
      assert.ok(upsertOptions.length >= 1, 'Download webhook upserted a file');
      assert.ok(
        upsertOptions.every((options) => options?.inspectDialogue === false),
        'Download webhook file upsert uses inspectDialogue: false',
      );

      await sendWebhook(app, 'sonarr', { eventType: 'SeriesAdd', series });
      assert.equal(scanOptions.length, 1, 'SeriesAdd webhook scanned the title folder');
      assert.equal(scanOptions[0]?.inspectDialogue, false, 'SeriesAdd folder scan uses inspectDialogue: false');
    } finally {
      app.library.upsertFileFromMeta = originalUpsert;
      app.library.scanTitleFolder = originalScan;
    }
  } finally {
    await app.stop();
  }
});

test('webhook event timestamp reflects receipt time even when processing is delayed', async () => {
  const dir = tempDir('translatarr-webhook-receipt-time-');
  const app = makeApp(dir);
  const delayMs = 200;
  try {
    await app.updateSettings(baseSettings({
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    const originalUpsert = app.library.upsertFileFromMeta;
    let processingFinishedAt = 0;
    app.library.upsertFileFromMeta = async function delayedUpsert(...args) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      processingFinishedAt = Date.now();
      return originalUpsert.apply(this, args);
    };
    try {
      const acceptedBefore = Date.now();
      const token = app.settings.getWebhookToken('sonarr');
      const result = app.acceptWebhook('sonarr', token, sonarrDownloadPayload({
        videoPath: path.join(dir, 'Delayed.Import.S01E02.mkv'),
      }));
      assert.equal(result.ok, true);
      await app.flushEvents();
      const event = app.state.events.find((entry) => entry.kind === 'webhook' && entry.source === 'sonarr');
      assert.ok(event, 'webhook event recorded');
      const eventAt = Date.parse(event.at);
      assert.ok(Number.isFinite(eventAt), 'event has a valid timestamp');
      assert.ok(Math.abs(eventAt - acceptedBefore) <= 100, 'event timestamp matches webhook receipt, not delayed completion');
      assert.ok(processingFinishedAt - eventAt >= 120, 'processing completed well after the recorded receipt timestamp');
      assert.ok(processingFinishedAt - acceptedBefore >= 120, 'processing was actually delayed');
    } finally {
      app.library.upsertFileFromMeta = originalUpsert;
    }
  } finally {
    await app.stop();
  }
});

test('requeue clears active jobs and queues monitored missing files under the current language profile', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-requeue-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, seriesId: 1, tvdbId: 101 }));
    const monitoredTitle = app.state.titles['sonarr:101'];
    const file = Object.values(monitoredTitle.files)[0];
    const trackId = file.selectedTrackId;
    assert.ok(trackId);
    monitoredTitle.files.f_unscanned = {
      id: 'f_unscanned',
      path: path.join(dir, 'unscanned.mkv'),
      exists: true,
      scanned: false,
      tracks: [],
      monitored: null,
    };
    app.state.titles['sonarr:202'] = {
      id: 'sonarr:202',
      source: 'sonarr',
      kind: 'series',
      title: 'Unmonitored Show',
      monitored: false,
      path: dir,
      contexts: {},
      files: {
        f2: {
          id: 'f2',
          path: path.join(dir, 'never.mkv'),
          exists: true,
          scanned: true,
          hasTargetSub: false,
          monitored: false,
          tracks: [{ id: 't2', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass' }],
          manualTrackId: null,
          selectedTrackId: null,
          selectedSource: null,
          selectionReason: null,
        },
      },
      updatedAt: new Date().toISOString(),
    };

    await app.updateSettings({ library: { monitorMode: 'monitored' } });

    const oldJob = app.queue.enqueueTranslate({
      titleId: 'sonarr:101',
      titleName: monitoredTitle.title,
      kind: 'series',
      filePath: video,
      trackId,
      trackLabel: 'EN',
      manual: false,
    });
    assert.equal(oldJob.created, true);

    const result = app.requeueQueue();
    assert.equal(result.ok, true);
    assert.equal(result.cleared, 1);
    assert.equal(result.queued, 1);
    assert.equal(result.unmonitored, 1);
    assert.equal(result.unscanned, 1);
    assert.equal(result.files, 1);
    assert.equal(result.titles, 1);
    const oldHistory = app.state.history.find((entry) => entry.id === oldJob.job.id);
    assert.equal(oldHistory.state, 'skipped');
    assert.match(oldHistory.reason, /Requeued for the current library monitor mode and language profile/);
    const active = app.state.queue.filter((entry) => entry.type === 'translate');
    assert.equal(active.length, 1);
    assert.equal(active[0].filePath, video.replace(/\\/g, '/'));
    assert.equal(active[0].userQueued, true);
    assert.notEqual(active[0].id, oldJob.job.id);
    assert.equal(
      app.state.queue.filter((entry) => entry.type === 'context').length,
      0,
      'requeue respects autoContext false',
    );

    const cleared = app.clearQueue();
    assert.deepEqual(cleared, { ok: true, cleared: 1 });
    assert.equal(app.state.queue.length, 0);
    const cancelled = app.state.history.find((entry) => entry.id === active[0].id);
    assert.equal(cancelled.state, 'cancelled');
    assert.equal(cancelled.reason, 'Queue cleared by user');

    await app.updateSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 5 },
    });
    const withContext = app.requeueQueue();
    assert.equal(withContext.queued, 1);
    const contextJobs = app.state.queue.filter((entry) => entry.type === 'context');
    assert.equal(contextJobs.length, 1, 'requeue sweeps auto context when enabled');
    assert.equal(contextJobs[0].titleId, 'sonarr:101');
    assert.equal(contextJobs[0].seasonNumber, 1);
    assert.equal(contextJobs[0].manual, false);
  } finally {
    await app.stop();
  }
});

test('clearQueue cancels queued jobs and requests abort for running jobs', () => {
  const dir = tempDir('translatarr-clear-queue-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    const queued = app.queue.createJob({
      type: 'translate', titleId: 'sonarr:1', titleName: 'X', kind: 'series',
      filePath: '/media/a.mkv', trackId: 't1', trackLabel: 'EN',
    });
    app.state.queue.push(queued);
    const running = app.queue.createJob({
      type: 'translate', titleId: 'sonarr:1', titleName: 'X', kind: 'series',
      filePath: '/media/b.mkv', trackId: 't2', trackLabel: 'EN',
    });
    running.state = 'running';
    running.startedAt = new Date().toISOString();
    app.state.queue.push(running);
    let abortedId = null;
    app.queue.onRunningCancel = (job) => { abortedId = job.id; };

    const result = app.clearQueue();
    assert.deepEqual(result, { ok: true, cleared: 2 });
    assert.equal(app.state.queue.length, 1);
    assert.equal(app.state.queue[0].id, running.id);
    assert.equal(running.cancelRequested, true);
    assert.equal(running.cancelState, 'cancelled');
    assert.equal(running.cancelReason, 'Queue cleared by user');
    assert.equal(abortedId, running.id);
    assert.equal(queued.state, 'cancelled');
    assert.equal(queued.reason, 'Queue cleared by user');
    assert.ok(app.state.history.some((entry) => entry.id === queued.id && entry.state === 'cancelled'));
  } finally {
    app.stop();
  }
});

test('clearHistory clears completed job history and events while keeping active queue and titles', () => {
  const dir = tempDir('translatarr-clear-history-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    const active = app.queue.createJob({
      type: 'translate', titleId: 'sonarr:1', titleName: 'X', kind: 'series',
      filePath: '/media/a.mkv', trackId: 't1', trackLabel: 'EN',
    });
    app.state.queue.push(active);
    app.state.history.push(
      { id: 'tr_done', type: 'translate', state: 'done' },
      { id: 'tr_failed', type: 'translate', state: 'failed' },
      { id: 'tr_cancelled', type: 'translate', state: 'cancelled' },
      { id: 'ctx_skipped', type: 'context', state: 'skipped' },
    );
    app.state.events.push(
      { id: 'evt_webhook', kind: 'webhook', source: 'sonarr' },
      { id: 'evt_integration', kind: 'integration', source: 'radarr' },
      { id: 'evt_queue', kind: 'queue', source: 'queue' },
      { id: 'evt_scan', kind: 'scan', source: 'library' },
      { id: 'evt_notification', kind: 'notification', source: 'app' },
    );
    const now = new Date().toISOString();
    app.state.titles['sonarr:1'] = {
      id: 'sonarr:1', source: 'sonarr', kind: 'series', title: 'Show',
      contexts: { 1: { profile: { synopsis: 'Keep context' } } },
      files: {}, updatedAt: now,
    };

    const result = app.clearHistory();
    assert.deepEqual(result, { ok: true, removedJobs: 4, removedEvents: 5 });
    assert.deepEqual(app.state.history, []);
    assert.deepEqual(app.state.events, []);
    assert.equal(app.state.queue.length, 1, 'active queue is untouched');
    assert.equal(app.state.queue[0], active);
    assert.equal(app.state.titles['sonarr:1'].title, 'Show');
    assert.equal(app.state.titles['sonarr:1'].contexts[1].profile.synopsis, 'Keep context');

    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'state.json'), 'utf8'));
    assert.deepEqual(saved.history, []);
    assert.deepEqual(saved.events, []);
    assert.equal(saved.queue.length, 1);
    assert.equal(saved.titles['sonarr:1'].title, 'Show');

    assert.deepEqual(app.clearHistory(), { ok: true, removedJobs: 0, removedEvents: 0 });
    app.state.history = undefined;
    app.state.events = null;
    assert.deepEqual(app.clearHistory(), { ok: true, removedJobs: 0, removedEvents: 0 });
    assert.deepEqual(app.state.history, []);
    assert.deepEqual(app.state.events, []);
  } finally {
    app.stop();
  }
});

test('same-path media upgrade backs up stale target sidecar, notifies, prunes old job and requeues', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-upgrade-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video, seriesId: 1, tvdbId: 101, episodeFileId: 10 }));
    const videoPath = video.replace(/\\/g, '/');
    const title = app.state.titles['sonarr:101'];
    const file = Object.values(title.files)[0];
    assert.equal(file.mtimeMs != null, true);
    const track = file.tracks.find((entry) => entry.translatable);
    assert.ok(track);
    file.manualTrackId = track.id;
    writeSidecar(dir, 'video.ru.srt', SRT_EN);
    const oldJob = app.queue.enqueueTranslate({
      titleId: 'sonarr:101',
      titleName: title.title,
      kind: 'series',
      filePath: videoPath,
      trackId: track.id,
      trackLabel: 'EN',
      manual: false,
    });
    assert.equal(oldJob.created, true);

    await app.updateSettings({
      library: { monitorMode: 'monitored' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
    });
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(video, future, future);
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: video, seriesId: 1, tvdbId: 101, episodeFileId: 11,
    }));

    assert.equal(fs.existsSync(path.join(dir, 'video.ru.srt')), false);
    const backups = fs.readdirSync(dir).filter((name) => /^video\.ru\.srt\.stale-\d+(?:-\d+)?\.bak$/.test(name));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), SRT_EN, 'backup is non-destructive');

    const updatedTitle = app.state.titles['sonarr:101'];
    const updatedFile = Object.values(updatedTitle.files).find((entry) => entry.path === videoPath);
    assert.ok(updatedFile);
    assert.equal(updatedFile.manualTrackId, track.id, 'manual track selection is preserved');
    const oldHistory = app.state.history.find((entry) => entry.id === oldJob.job.id);
    assert.ok(oldHistory, 'old active job is moved to history');
    assert.match(oldHistory.reason, /Media file was updated/);
    const active = app.state.queue.filter((entry) => entry.type === 'translate' && entry.filePath === videoPath && !entry.cancelRequested);
    assert.equal(active.length, 1, 'replacement translation is queued for the new media');

    const events = app.overview().events;
    const notification = events.find((event) => event.kind === 'notification' && event.eventType === 'file-updated');
    assert.ok(notification);
    assert.equal(notification.source, 'library');
    assert.equal(notification.variant, 'info');
    assert.equal(notification.ok, true);
    assert.equal(notification.summary, 'Media file updated: video.mkv — previous target subtitle moved aside');
    assert.deepEqual(notification.target, { href: `#/titles/${encodeURIComponent('sonarr:101')}` });
  } finally {
    await app.stop();
  }
});

test('background scan records start/completed/cancelled events and exposes force and titleScans', async () => {
  const dir = tempDir('translatarr-scan-events-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    app.state.titles['sonarr:1'] = {
      id: 'sonarr:1', title: 'Scan Show', kind: 'series', source: 'sonarr', path: '/media',
      files: {
        f1: { id: 'f1', path: '/media/e1.mkv', exists: true, scanned: true, tracks: [] },
        f2: { id: 'f2', path: '/media/e2.mkv', exists: true, scanned: false, tracks: [] },
      },
      updatedAt: new Date().toISOString(),
    };
    app.library.scanFileFast = async (title, file) => {
      file.scanned = true;
      file.lastScannedAt = new Date().toISOString();
      return file;
    };

    const started = app.scanAllFiles();
    assert.equal(started.started, true);
    assert.equal(started.files, 1);
    assert.equal(await app.waitFor(
      () => app.overview().events.some((event) => event.eventType === 'scan-completed'),
      { timeoutMs: 3000 },
    ), true);
    let scanEvents = app.overview().events.filter((event) => event.kind === 'scan' && event.source === 'library');
    assert.ok(scanEvents.some((event) => event.eventType === 'scan-started' && event.summary === 'File scan started — 1 file(s)'));
    assert.ok(scanEvents.some((event) => event.eventType === 'scan-completed' && event.summary === 'File scan completed — 1/1 files'));
    assert.equal(app.overview().libraryScan.force, false);
    assert.deepEqual(app.overview().libraryScan.titleScans, []);

    const forced = app.scanAllFiles({ force: true });
    assert.equal(forced.started, true);
    assert.equal(forced.files, 2);
    assert.equal(forced.force, true);
    assert.equal(await app.waitFor(
      () => app.overview().events.some((event) => event.eventType === 'scan-completed' && event.summary === 'File scan completed — 2/2 files'),
      { timeoutMs: 3000 },
    ), true);
    scanEvents = app.overview().events.filter((event) => event.kind === 'scan' && event.source === 'library');
    assert.ok(scanEvents.some((event) => event.eventType === 'scan-started' && event.summary === 'File scan started — 2 file(s) (force rescan)'));
    assert.equal(app.overview().libraryScan.force, true);

    app.state.titles = {};
    const before = app.overview().events.length;
    assert.equal(await app.scanUnscannedFiles(), 0);
    assert.equal(app.overview().events.length, before, 'zero-task scan records no events');
  } finally {
    await app.stop();
  }
});

test('refreshTitle tracks active title scans and records start/completed/failed events', async () => {
  const dir = tempDir('translatarr-title-scan-events-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    app.state.titles['sonarr:500'] = {
      id: 'sonarr:500', title: 'Rescan Show', kind: 'series', source: 'sonarr',
      path: '/media/show', files: {}, contexts: {}, updatedAt: new Date().toISOString(),
    };
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    app.library.refreshTitle = async () => {
      await gate;
      return 2;
    };
    const pending = app.refreshTitle('sonarr:500');
    const scanning = app.overview().libraryScan.titleScans;
    assert.equal(scanning.length, 1);
    assert.equal(scanning[0].titleId, 'sonarr:500');
    assert.equal(scanning[0].titleName, 'Rescan Show');
    assert.ok(scanning[0].startedAt);
    const started = app.overview().events.find((event) => event.eventType === 'title-scan-started');
    assert.ok(started);
    assert.equal(started.kind, 'scan');
    assert.equal(started.source, 'library');
    assert.equal(started.summary, 'Rescanning title files: Rescan Show');
    assert.deepEqual(started.target, { href: '#/titles/sonarr%3A500' });
    release();
    assert.equal(await pending, 2);
    const completed = app.overview().events.find((event) => event.eventType === 'title-scan-completed');
    assert.ok(completed);
    assert.equal(completed.summary, 'Rescanned Rescan Show — 2 file(s)');
    assert.deepEqual(completed.target, { href: '#/titles/sonarr%3A500' });
    assert.deepEqual(app.overview().libraryScan.titleScans, []);

    app.library.refreshTitle = async () => { throw new Error('boom'); };
    await assert.rejects(() => app.refreshTitle('sonarr:500'), /boom/);
    const failed = app.overview().events.find((event) => event.eventType === 'title-scan-failed');
    assert.ok(failed);
    assert.equal(failed.ok, false);
    assert.equal(failed.error, 'boom');
    assert.match(failed.summary, /Rescan Show/);
    assert.deepEqual(app.overview().libraryScan.titleScans, []);

    const count = app.overview().events.length;
    await assert.rejects(() => app.refreshTitle('sonarr:404'), (error) => error.statusCode === 404);
    assert.equal(app.overview().events.length, count, 'unknown title records no scan event');
  } finally {
    await app.stop();
  }
});

test('updateSettings records language-profile-changed notification only for profile changes', async () => {
  const dir = tempDir('translatarr-profile-notify-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  try {
    await app.updateSettings(baseSettings({
      languageProfile: { targetLang: 'RU', sourceLanguages: ['EN'], preferDialogue: true },
    }));
    const count = () => app.overview().events.filter((event) => event.eventType === 'language-profile-changed').length;
    const initial = count();
    await app.updateSettings({ queue: { autoContext: false } });
    assert.equal(count(), initial, 'queue-only save does not notify');

    await app.updateSettings({ languageProfile: { sourceLanguages: ['EN', 'JA'] } });
    assert.equal(count(), initial + 1);
    const notification = app.overview().events.find((event) => event.eventType === 'language-profile-changed');
    assert.equal(notification.kind, 'notification');
    assert.equal(notification.source, 'app');
    assert.equal(notification.variant, 'info');
    assert.equal(notification.ok, true);
    assert.deepEqual(notification.target, { href: '#/queue' });
    assert.match(notification.summary, /Requeue items/);
    assert.match(notification.summary, /library monitor mode and language profile/);

    await app.updateSettings({ languageProfile: { targetLang: 'ru', sourceLanguages: ['en', 'ja'], preferDialogue: true } });
    assert.equal(count(), initial + 1, 'normalization-equivalent profile does not notify again');
  } finally {
    await app.stop();
  }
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 12 },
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
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 30 },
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

test('overview returns all retained Arr events in order with kind/source/eventType preserved', async () => {
  const dir = tempDir('translatarr-arr-events-');
  const app = new App({
    dataDir: path.join(dir, 'data'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' },
    tools: { ffmpeg: null, ffprobe: null, error: 'unused' },
    fetchImpl: localOnlyFetch,
    logger: silentLogger,
  });
  app.start();
  try {
    const templates = [
      { kind: 'webhook', source: 'sonarr', eventType: 'Download', summary: 'Sonarr Download' },
      { kind: 'webhook', source: 'radarr', eventType: 'Test', summary: 'Radarr Test' },
      { kind: 'integration', source: 'sonarr', eventType: 'monitor-sync', summary: 'Sonarr monitor sync' },
      { kind: 'integration', source: 'bazarr', eventType: 'scan-disk', summary: 'Bazarr scan-disk' },
      { kind: 'webhook', source: 'bazarr', eventType: 'SubtitleDownloaded', summary: 'Bazarr SubtitleDownloaded' },
      { kind: 'webhook', source: 'radarr', eventType: 'Grab', summary: 'Radarr Grab' },
    ];
    for (let i = 0; i < 60; i += 1) {
      const template = templates[i % templates.length];
      app.recordEvent({ ...template, summary: `${template.summary} #${i}`, ok: true });
    }

    const events = app.overview().events;
    assert.equal(events.length, 60, 'overview exposes more than the latest 50 retained events');
    assert.equal(events[0].summary, 'Radarr Grab #59', 'newest event is first');
    assert.equal(events[59].summary, 'Sonarr Download #0', 'oldest retained Arr event remains visible');
    assert.deepEqual(events.map((event) => event.summary), Array.from({ length: 60 }, (_, offset) => {
      const index = 59 - offset;
      const template = templates[index % templates.length];
      return `${template.summary} #${index}`;
    }));

    const bySummary = new Map(events.map((event) => [event.summary, event]));
    const monitorSync = bySummary.get('Sonarr monitor sync #2');
    assert.ok(monitorSync);
    assert.equal(monitorSync.kind, 'integration');
    assert.equal(monitorSync.source, 'sonarr');
    assert.equal(monitorSync.eventType, 'monitor-sync');
    assert.equal(monitorSync.ok, true);
    assert.equal(monitorSync.error, null);
    assert.equal(monitorSync.jobId, null);
    assert.equal(typeof monitorSync.id, 'string');
    assert.ok(Number.isFinite(Date.parse(monitorSync.at)));

    const download = bySummary.get('Sonarr Download #0');
    assert.equal(download.kind, 'webhook');
    assert.equal(download.source, 'sonarr');
    assert.equal(download.eventType, 'Download');

    const testEvent = bySummary.get('Radarr Test #1');
    assert.equal(testEvent.kind, 'webhook');
    assert.equal(testEvent.source, 'radarr');
    assert.equal(testEvent.eventType, 'Test');

    const scanDisk = bySummary.get('Bazarr scan-disk #3');
    assert.equal(scanDisk.kind, 'integration');
    assert.equal(scanDisk.source, 'bazarr');
    assert.equal(scanDisk.eventType, 'scan-disk');
  } finally {
    await app.stop();
  }
});

test('context draft content errors fail the job instead of marking the backend unavailable', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-context-content-error-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false, behavior: 'empty' });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 1
        && app.titleView(titleId).files.every((file) => file.scanned && file.selectedTrackId),
      { timeoutMs: 15_000 },
    ), true);

    const queued = app.queueContext(titleId);
    assert.equal(queued.queued, true);
    assert.equal(await app.waitFor(
      () => app.state.queue.length === 0
        && app.state.history.some((job) => job.id === queued.jobId && job.type === 'context' && job.state === 'failed'),
      { timeoutMs: 15_000 },
    ), true);

    const failed = app.state.history.find((job) => job.id === queued.jobId);
    assert.match(failed.error, /unusable context draft/);
    assert.match(failed.error, /finish_reason=stop/);
    assert.equal(app.state.queue.length, 0);
    assert.equal(app.worker.workerState.waitingForBackend, false);
    assert.equal(app.overview().worker.waitingForBackend, false);
    const backend = app.overview().backends.find((entry) => entry.name === 'Mock');
    assert.equal(backend.health.ok, true);
    assert.doesNotMatch(String(backend.health.error ?? ''), /unusable context draft/);
    assert.equal(app.overview().events.some((event) => event.kind === 'queue' && event.eventType === 'requeued'), false);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('forced re-translate (replaceTarget) backs up the existing target subtitle', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-app-replace-target-');
  const { video } = await makeVideoFixtures(dir);
  const oldContent = '1\n00:00:00,000 --> 00:00:01,000\nOld Russian subtitle\n';
  writeSidecar(dir, 'video.ru.srt', oldContent);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
      },
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      output: { format: 'srt' },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 1
        && app.titleView(titleId).files[0].scanned
        && app.titleView(titleId).files[0].hasTargetSub,
      { timeoutMs: 15_000 },
    ), true);

    const file = app.titleView(titleId).files[0];
    assert.ok(file.replacementTrackId, 'a replacement source track is suggested');
    const sourceTrack = file.tracks.find((track) => track.id === file.replacementTrackId);
    assert.ok(sourceTrack && sourceTrack.translatable, 'suggested replacement track is translatable');
    assert.notEqual(sourceTrack.languageCode, 'RU');
    const targetTrack = file.tracks.find((track) => track.languageCode === 'RU');
    assert.ok(targetTrack, 'target-language track is present');
    assert.notEqual(file.replacementTrackId, targetTrack.id);

    assert.throws(
      () => app.queueTranslation(titleId, file.id, sourceTrack.id),
      (error) => error.statusCode === 400 && /Target-language subtitle already exists/.test(error.message),
    );
    assert.equal(app.state.queue.length, 0);

    assert.throws(
      () => app.queueTranslation(titleId, file.id, targetTrack.id, { replaceTarget: true }),
      (error) => error.statusCode === 400 && /source-language track/.test(error.message),
    );
    assert.equal(app.state.queue.length, 0);

    const queued = app.queueTranslation(titleId, file.id, sourceTrack.id, { replaceTarget: true });
    const queuedJob = app.state.queue.find((job) => job.id === queued.jobId)
      ?? app.state.history.find((job) => job.id === queued.jobId);
    assert.ok(queuedJob);
    assert.equal(queuedJob.replaceTarget, true);
    assert.equal(queuedJob.manual, true);
    assert.equal(queuedJob.userQueued, true);
    assert.equal(queuedJob.trackId, sourceTrack.id);

    const finished = await waitForJob(
      app,
      (job) => job.id === queued.jobId && job.type === 'translate' && job.state === 'done',
    );
    assert.equal(finished.outputPath, path.join(dir, 'video.ru.srt').replace(/\\/g, '/'));
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.srt')), true);
    assert.equal(fs.existsSync(path.join(dir, 'video.ru.2.srt')), false, 'suffixed output was renamed to canonical path');
    const newContent = fs.readFileSync(path.join(dir, 'video.ru.srt'), 'utf8');
    assert.notEqual(newContent, oldContent);
    assert.match(newContent, /ru: /);

    const backupName = fs.readdirSync(dir)
      .find((name) => /^video\.ru\.srt\.replaced-\d+(?:-\d+)?\.bak$/.test(name));
    assert.ok(backupName, 'old target subtitle was moved aside as a backup');
    assert.equal(fs.readFileSync(path.join(dir, backupName), 'utf8'), oldContent);
    assert.ok(
      Array.isArray(finished.warnings)
        && finished.warnings.some((warning) => /Moved previous target subtitle video\.ru\.srt aside as/.test(warning)),
      'replacement warning is recorded on the job',
    );
    assert.ok(mock.requests.some((request) => !request.contextRequest && !request.languageRequest),
      'translation requests reached the backend');

    const view = app.titleView(titleId);
    assert.equal(view.files[0].hasTargetSub, true);
    assert.equal(view.files[0].replacementTrackId, sourceTrack.id);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('evaluateTitle preserves a queued replaceTarget translation when the target subtitle is present', async () => {
  const dir = tempDir('translatarr-replace-target-evaluate-');
  const offlineUrl = await closedBackendUrl();
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
      },
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      backends: [{ name: 'Offline', baseUrl: offlineUrl, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    const mediaPath = path.join(dir, 'video.mkv').replace(/\\/g, '/');
    const title = {
      id: 'sonarr:replace-eval',
      source: 'sonarr',
      kind: 'series',
      title: 'Replace Show',
      monitored: true,
      path: dir.replace(/\\/g, '/'),
      contexts: {},
      updatedAt: new Date().toISOString(),
      files: {
        f1: {
          id: 'f1',
          path: mediaPath,
          exists: true,
          scanned: true,
          hasTargetSub: true,
          monitored: true,
          manualTrackId: null,
          selectedTrackId: null,
          selectedSource: null,
          selectionReason: null,
          tracks: [
            { id: 't-en', translatable: true, language: { code: 'EN' }, source: 'embedded', format: 'ass', order: 0 },
            { id: 't-ru', translatable: true, language: { code: 'RU' }, source: 'embedded', format: 'ass', order: 1 },
          ],
        },
      },
    };
    app.state.titles[title.id] = title;
    const queued = app.queueTranslation(title.id, 'f1', 't-en', { replaceTarget: true });
    assert.ok(app.state.queue.some((job) => job.id === queued.jobId), 'replaceTarget job is queued');

    app.library.evaluateTitle(title, { kick: false });

    const preserved = app.state.queue.find((job) => job.id === queued.jobId);
    assert.ok(preserved, 'queued replaceTarget job survives evaluateTitle');
    assert.equal(preserved.replaceTarget, true);
    await app.updateSettings({ languageProfile: { targetLang: 'IT' } });
    assert.equal(app.queue.findActiveForFile(mediaPath), null, 'do not transfer replacement permission');
  } finally {
    await app.stop();
  }
});

test('replaceTarget with an embedded target track warns, keeps media unchanged, and writes a target sidecar', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-replace-embedded-target-');
  const { video } = await makeMultiSubtitleVideoFixture(dir, [
    { format: 'ass', content: ASS_EN, language: 'eng' },
    { format: 'srt', content: '1\n00:00:01,000 --> 00:00:03,000\nПривет, мир\n', language: 'rus' },
  ]);
  const beforeStat = fs.statSync(video);
  const beforeBytes = fs.readFileSync(video);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: {
        targetLang: 'RU',
        sourceLanguages: ['EN'],
        preferDialogue: true,
      },
      library: { monitorMode: 'none' },
      queue: { autoContext: false, concurrency: 1, backendCheckSeconds: 5 },
      output: { format: 'srt' },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const titleId = 'sonarr:101';
    assert.equal(await app.waitFor(
      () => app.titleView(titleId).files.length === 1
        && app.titleView(titleId).files[0].scanned
        && app.titleView(titleId).files[0].hasTargetSub,
      { timeoutMs: 15_000 },
    ), true);

    const file = app.titleView(titleId).files[0];
    const sourceTrack = file.tracks.find((track) => track.languageCode === 'EN' && track.translatable);
    assert.ok(sourceTrack, 'embedded EN source track is available');
    const targetTrack = file.tracks.find((track) => track.languageCode === 'RU' && track.source === 'embedded');
    assert.ok(targetTrack, 'embedded RU target track is present');
    assert.throws(
      () => app.queueTranslation(titleId, file.id, targetTrack.id, { replaceTarget: true }),
      (error) => error.statusCode === 400 && /source-language track/.test(error.message),
    );
    assert.equal(app.state.queue.length, 0);

    const queued = app.queueTranslation(titleId, file.id, sourceTrack.id, { replaceTarget: true });
    const finished = await waitForJob(
      app,
      (job) => job.id === queued.jobId && job.type === 'translate' && job.state === 'done',
    );

    const sidecar = path.join(dir, 'multi-video.ru.srt');
    assert.equal(fs.existsSync(sidecar), true, 'new target sidecar was written beside the video');
    assert.ok(
      Array.isArray(finished.warnings)
        && finished.warnings.some((warning) => /Embedded target-language subtitle track was left unchanged/.test(warning)),
      'embedded target warning is recorded on the job',
    );
    assert.ok(
      finished.warnings.some((warning) => /Moved previous target subtitle/.test(warning)) === false,
      'no sidecar backup is reported when the target track is embedded',
    );
    assert.deepEqual(fs.readFileSync(video), beforeBytes, 'original video bytes are unchanged');
    const afterStat = fs.statSync(video);
    assert.equal(afterStat.size, beforeStat.size);
    assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);

    const view = app.titleView(titleId);
    assert.equal(view.files[0].hasTargetSub, true);
    assert.ok(view.files[0].tracks.some((track) => track.source === 'sidecar' && track.languageCode === 'RU'),
      'new target sidecar is discovered next to the video');
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('dialogue counters update live without filling History or hiding audio and errors', async () => {
  const app = makeApp(tempDir('translatarr-counter-'));
  try {
    const job = { id: 'counter', type: 'translate' };
    app.worker.speakerProgress(job, 'speech-started', 'Checking transcript');
    app.worker.speakerProgress(job, 'progress', 'Loading speech model');
    assert.equal(app.queue.toView(job).progress.step, 'Speech recognition');
    app.worker.speakerProgress(job, 'audio-started', 'Checking audio');
    assert.equal(app.queue.toView(job).progress.step, 'Voice matching');
    app.worker.speakerProgress(job, 'started', 'Reading dialogue');
    assert.equal(app.queue.toView(job).progress.step, 'Speakers and listeners');
    for (const done of [24, 48]) {
      app.worker.speakerProgress(job, 'progress', 'Checking dialogue ' + done + ' / 48', 'local', null, done, 48);
      assert.equal(job.progress.done, done);
      assert.equal(job.progress.percent, done * 100 / 48);
    }
    assert.equal(app.state.events.some((e) => e.eventType === 'speakers-progress'), false);
    const legacy = { eventType: 'speakers-progress', summary: 'Checking dialogue 24 / 48', ok: true };
    app.state.events.unshift(legacy, { ...legacy, ok: false, error: 'timeout' },
      { ...legacy, summary: 'Grouping voices with pyannote' });
    const events = app.overview().events.filter((e) => e.eventType === 'speakers-progress');
    assert.deepEqual(events.map((e) => e.error || e.summary), ['timeout', 'Grouping voices with pyannote']);
  } finally {
    await app.stop();
  }
});

test('offline preparation and queued speaker mapping pass the saved cast to translation', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-speakers-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false, behavior: 'gender' });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: { targetLang: 'RU', sourceLanguages: ['EN'], identifySpeakers: true },
      library: { monitorMode: 'none' }, queue: { autoContext: false }, backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const id = 'sonarr:101';
    assert.ok(await app.waitFor(() => app.titleView(id).files[0]?.selectedTrackId, { timeoutMs: 15000 }));
    const file = app.titleView(id).files[0];
    app.saveContext(id, { characters: [
      { source: 'Aya', gender: 'female', relations: 'Sister of Ken' },
      { source: 'Ken', gender: 'male' },
    ] }, 1);
    const { jobId } = app.queueTranslation(id, file.id, file.selectedTrackId);
    assert.ok(await app.waitFor(() => app.state.queue.some((job) => job.preparedTrack && job.state === 'queued')));
    await app.updateSettings({ backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }] });
    assert.ok(await app.waitFor(() => app.state.history.some((job) => job.id === jobId && job.state === 'done'), { timeoutMs: 20000 }));
    const batch = mock.requests.map((request) => JSON.parse(request.lastUser)).find((body) => body.speakers);
    assert.equal(batch.lines[0].speaker, 'C1');
    assert.equal(batch.lines[0].to, 'C2');
    assert.equal(batch.speakers.C1.relations, 'Sister of Ken');
    assert.equal(batch.lines[0].speakerGender, 'female');
    assert.equal(batch.lines[0].listenerGender, 'male');
    for (const eventType of ['agreement-started', 'agreement-done']) {
      assert.ok(app.state.events.some((event) => event.jobId === jobId && event.eventType === eventType && event.ok));
    }
    const done = app.state.history.find((job) => job.id === jobId);
    assert.match(fs.readFileSync(done.outputPath, 'utf8'), /Я хочу побыть одна/);
    const milestones = app.state.events.filter((event) => event.jobId === jobId).map((event) => event.eventType);
    assert.ok(milestones.includes('speakers-started'));
    assert.ok(milestones.includes('speakers-done'));
    assert.ok(!milestones.includes('speakers-progress'));
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('overview preserves all active and translated rows of an eight-line batch', async () => {
  const app = makeApp(tempDir('translatarr-live-batch-'));
  try {
    const rows = Array.from({ length: 8 }, (_, i) => ({
      line: i + 1, source: 'Source ' + i + 'x'.repeat(410), target: 'Translation ' + i,
    }));
    const lines = rows.map(({ line, source }) => ({ line: line + 8, source, speaker: 'Jinshi', gender: 'Мужской' }));
    app.state.queue.push({
      id: 'live', type: 'translate', state: 'running', titleId: 'demo',
      progress: { live: { active: { from: 9, to: 16, count: 8, lines }, results: rows } },
    });
    const live = app.overview().activeJobs[0].progress.live;
    assert.deepEqual(live.active.lines, lines);
    assert.deepEqual(live.results, rows);
  } finally { await app.stop(); }
});

test('audio preparation retries offline, sends FLAC, maps voices and cleans up after translation', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-audio-');
  const { video } = await makeVideoFixtures(dir);
  const mock = await startMockOpenAICompatible({ catalogue: false, behavior: 'gender' });
  let app = makeApp(dir);
  let episodeLabel;
  let uploads = 0;
  let ready = false;
  let uploaded = '';
  const server = http.createServer(async (req, res) => {
    if (!ready) return res.writeHead(503).end();
    if (req.url === '/health') return res.end('ready');
    const body = [];
    for await (const chunk of req) body.push(chunk);
    uploaded = Buffer.concat(body).subarray(0, 4).toString();
    episodeLabel = req.headers['x-episode'];
    uploads++;
    res.end(JSON.stringify({ turns: [{ start: 1, end: 3, speaker: 'SPEAKER_02' }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await app.updateSettings(baseSettings({
      audio: { url: 'http://127.0.0.1:' + server.address().port, checkIntervalSeconds: 0 },
      languageProfile: { targetLang: 'RU', sourceLanguages: ['EN'], audioSpeakers: true, audioOffline: 'wait' },
      library: { monitorMode: 'none' }, queue: { autoContext: false, backendCheckSeconds: 5 }, backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const id = 'sonarr:101';
    assert.ok(await app.waitFor(() => app.titleView(id).files[0]?.selectedTrackId, { timeoutMs: 15000 }));
    const file = app.titleView(id).files[0];
    app.saveContext(id, { characters: [{ source: 'Aya', gender: 'female' }, { source: 'Ken' }] }, 1);
    const { jobId } = app.queueTranslation(id, file.id, file.selectedTrackId);
    const active = () => app.state.queue.find((job) => job.id === jobId);
    assert.ok(await app.waitFor(() => active()?.audioRetryAt && active()?.state === 'queued'));
    assert.equal(app.overview().activeJobs.find((job) => job.id === jobId).audioRetryAt, active().audioRetryAt);
    assert.ok(app.state.events.some((e) => e.jobId === jobId && e.eventType === 'speakers-audio-waiting' && !e.ok));
    ready = true;
    assert.ok(await app.waitFor(() => active()?.audioMap?.voices?.[0], { timeoutMs: 12000 }));
    assert.equal(uploaded, 'fLaC');
    assert.equal(episodeLabel, 'S01E02');
    await app.updateSettings({ backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }] });
    assert.ok(await app.waitFor(() => app.state.history.some((job) => job.id === jobId && job.state === 'done'), { timeoutMs: 20000 }));
    assert.equal(app.state.history.find((job) => job.id === jobId).audioMap, undefined);
    const batch = mock.requests.map((req) => JSON.parse(req.lastUser)).find((body) => body.speakers);
    assert.equal(batch.lines[0].voice, 'SPEAKER_02');
    const analysis = await app.inspectTrack(id, file.id, file.selectedTrackId, 'analysis');
    assert.equal(analysis.rows[0].voice, 'SPEAKER_02');
    const original = app.worker.speechModel;
    app.worker.speechModel = { model: 'whisper-tiny', revision: 'alternate' };
    assert.equal((await app.inspectTrack(id, file.id, file.selectedTrackId, 'analysis')).voices, analysis.voices);
    app.worker.speechModel = original;
    await app.stop();
    ready = false;
    app = makeApp(dir);
    const next = app.queueTranslation(id, file.id, file.selectedTrackId, { replaceTarget: true });
    assert.ok(await app.waitFor(() => app.state.history.some((j) => j.id === next.jobId && j.state === 'done'),
      { timeoutMs: 15000 }));
    assert.ok(app.state.events.some((e) => e.jobId === next.jobId && /Reusing saved audio/.test(e.summary)));
    assert.equal(uploads, 1);
    ready = true;
    const fresh = app.queueTranslation(id, file.id, file.selectedTrackId, { replaceTarget: true, refreshAudio: true });
    assert.throws(() => app.queueTranslation(id, file.id, file.selectedTrackId,
      { replaceTarget: true, refreshAudio: true }), /no active job/);
    assert.ok(await app.waitFor(() => app.state.history.some((j) => j.id === fresh.jobId && j.state === 'done'),
      { timeoutMs: 15000 }));
    assert.equal(uploads, 2);
    assert.equal((await app.clearAudioCache(id, file.id)).removed, 1);
  } finally {
    server.close();
    await app.stop();
    await mock.close();
  }
});

test('Japanese speech retries independently, preserves English ASS cues and can be switched off', { skip: integrationSkip }, async () => {
  // PCM avoids version-dependent AAC priming offsets in the muxed subtitle times.
  const dir = tempDir('translatarr-speech-');
  const { video } = await makeVideoFixtures(dir, tools, 'jpn', 'pcm_s16le');
  const { REVISION } = require('../src/core/transcription');
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  let voices = 0, checks = 0, uploads = 0, id, options;
  const server = http.createServer(async (req, res) => {
    const reply = data => res.end(JSON.stringify(data));
    if (req.url === '/health') return res.end('ready');
    if (req.url === '/v1/capabilities') {
      if (++checks === 1) return res.writeHead(503).end();
      return reply({ operations: ['transcribe'], speech: { language: 'ja', revision: REVISION } });
    }
    const body = [];
    for await (const chunk of req) body.push(chunk);
    if (req.url === '/diarize') {
      voices++;
      return reply({ turns: [{ start: 1, end: 3, speaker: 'SPEAKER_01' }] });
    }
    if (req.method === 'POST') {
      id = req.headers['x-task-id'];
      uploads++;
      options = JSON.parse(Buffer.concat(body).subarray(0, Number(req.headers['x-options-bytes'])));
      return reply({ id });
    }
    reply({ id, operation: 'transcribe', state: 'finished',
      segments: options.windows.map(([start, end]) => ({ start, end, text: 'ここで待って' })) });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    assert.equal(app.settings.getLanguageProfile().japaneseSpeech, false);
    assert.equal(app.settings.getLanguageProfile().preferMatchingAudio, false);
    await app.updateSettings(baseSettings({
      audio: { url: 'http://127.0.0.1:' + server.address().port, token: 'test-token', checkIntervalSeconds: 0 },
      languageProfile: { targetLang: 'RU', sourceLanguages: ['EN'], audioSpeakers: true,
        japaneseSpeech: true, audioOffline: 'wait' },
      library: { monitorMode: 'none' }, queue: { autoContext: false, backendCheckSeconds: 5 },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const title = 'sonarr:101';
    assert.ok(await app.waitFor(() => app.titleView(title).files[0]?.selectedTrackId, { timeoutMs: 15000 }));
    const file = app.titleView(title).files[0];
    const run = async replaceTarget => {
      const { jobId } = app.queueTranslation(title, file.id, file.selectedTrackId, { replaceTarget });
      const finished = () => app.state.history.find(j => j.id === jobId);
      assert.ok(await app.waitFor(finished, { timeoutMs: 16000 }), JSON.stringify(app.state.events.slice(-4)));
      assert.equal(finished().state, 'done', finished().error);
      return finished();
    };
    const job = await run(false);
    assert.ok(app.state.events.some(e => e.jobId === job.id && e.eventType === 'speakers-speech-waiting' && !e.ok));
    assert.equal(voices, 1);
    assert.equal(checks, 2);
    assert.deepEqual(options.windows, [[6000, 8000]]);
    const request = mock.requests.find(r => r.lastUser.includes('ここで待って'));
    assert.match(request.system, /primary source/);
    const lines = JSON.parse(request.lastUser).lines;
    assert.ok(lines.every(r => !r.japanese && !r.speechCue));
    const [cue] = JSON.parse(request.lastUser).cues;
    assert.equal(cue.japanese, 'ここで待って');
    assert.deepEqual(cue.lines, [cue.lines[0], cue.lines[0] + 1]);
    assert.equal(request.lastUser.split(cue.japanese).length, 2);
    const count = mock.requests.length;
    const analysis = await app.inspectTrack(title, file.id, file.selectedTrackId, 'analysis');
    assert.equal(analysis.transcripts, 1);
    const original = app.worker.speechModel;
    app.worker.speechModel = { model: 'whisper-tiny', revision: 'another' };
    assert.equal((await app.inspectTrack(title, file.id, file.selectedTrackId, 'analysis')).transcripts, 0);
    app.worker.speechModel = original;
    assert.equal(analysis.rows.find(row => row.start === 6000).transcript, cue.japanese);
    const preview = await app.inspectTrack(title, file.id, file.selectedTrackId, 'request');
    assert.equal(preview.request.messages.at(-1).content, request.lastUser);
    assert.equal(preview.request.messages[0].content, request.system);
    assert.doesNotMatch(JSON.stringify(preview), /test-token|Authorization/);
    assert.equal(mock.requests.length, count);
    assert.equal(app.state.queue.length, 0);
    assert.equal(uploads, 1);
    assert.equal(voices, 1);
    const ass = fs.readFileSync(job.outputPath, 'utf8');
    assert.match(ass, /0:00:06\.00,0:00:08\.00,Default,.*\\N/);
    assert.doesNotMatch(ass, /ここで待って/);
    await run(true);
    assert.equal(uploads, 1);
    await app.updateSettings({ languageProfile: { japaneseSpeech: false } });
    mock.requests.length = 0;
    await run(true);
    assert.ok(mock.requests.length);
    assert.ok(mock.requests.every(r => !r.lastUser.includes('ここで待って')));
    assert.equal(checks, 2);

    // A cached retranslation and a cold episode share the same passes.
    await app.updateSettings({ languageProfile: { japaneseSpeech: true } });
    const second = await makeVideoFixtures(path.join(dir, 'second'), tools, 'jpn', 'pcm_s16le');
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({
      videoPath: second.video, seriesId: 2, tvdbId: 102, episodeFileId: 11,
    }));
    const other = 'sonarr:102';
    assert.ok(await app.waitFor(() => app.titleView(other).files[0]?.selectedTrackId, { timeoutMs: 15000 }));
    const cold = app.titleView(other).files[0];
    const a = app.queueTranslation(title, file.id, file.selectedTrackId, { replaceTarget: true }).jobId;
    const b = app.queueTranslation(other, cold.id, cold.selectedTrackId).jobId;
    for (const id of [a, b]) {
      const result = await waitForJob(app, j => j.id === id);
      assert.equal(result.state, 'done', result.error);
    }
    assert.equal(voices, 2);
    assert.equal(uploads, 2);
    assert.equal(checks, 3);
    const passes = app.state.events.filter(e => [a, b].includes(e.jobId)
      && ['speakers-audio-started', 'speakers-speech-started'].includes(e.eventType));
    assert.deepEqual(passes.map(e => e.jobId).reverse(), [a, b, a, b]);
  } finally {
    await app.stop();
    server.close();
    await mock.close();
  }
});

test('temporary episode cast reaches translation without modifying the stored season', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-episode-cast-');
  const content = ASS_EN.replace('Default,,0,0,0,,', 'Default,Guest,0,0,0,,');
  const { video } = await makeMultiSubtitleVideoFixture(dir, [{ format: 'ass', language: 'eng', content }]);
  const mock = await startMockOpenAICompatible({ catalogue: false });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: { targetLang: 'FR', sourceLanguages: ['EN'], identifySpeakers: true },
      library: { monitorMode: 'none' }, queue: { autoContext: false }, backends: [],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    const id = 'sonarr:101';
    assert.ok(await app.waitFor(() => app.titleView(id).files[0]?.selectedTrackId, { timeoutMs: 15000 }));
    const file = app.titleView(id).files[0];
    app.saveContext(id, { characters: [{ source: 'Aya', relations: 'Saved' }] }, 1);
    const record = app.state.titles[id].contexts['1'];
    record.generatedAt = record.updatedAt;
    record.castIndex = [{ source: 'Visitor', aliases: ['Guest'], gender: 'female' }];
    const original = structuredClone(record);
    const { jobId } = app.queueTranslation(id, file.id, file.selectedTrackId);
    await app.updateSettings({ backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }] });
    assert.ok(await app.waitFor(() => app.state.history.some(j => j.id === jobId && j.state === 'done'), { timeoutMs: 20000 }));
    const batch = mock.requests.map(r => JSON.parse(r.lastUser)).find(body => body.speakers);
    assert.equal(batch.lines[0].speaker, 'C2');
    assert.equal(batch.speakers.C2.source, 'Visitor');
    assert.equal(batch.lines[0].speakerGender, 'female');
    assert.deepEqual(app.state.titles[id].contexts['1'], original);
    app.saveContext(id, { characters: [{ source: 'Aya', relations: 'Edited' }] }, 1);
    assert.deepEqual(app.state.titles[id].contexts['1'].castIndex, original.castIndex);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('same-path Arr replacement evicts voice, transcript and subtitle caches even with unchanged timestamps', { skip: integrationSkip }, async () => {
  const dir = tempDir('translatarr-replace-cache-');
  const { video } = await makeVideoFixtures(dir);
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({ library: { monitorMode: 'none' }, backends: [] }));
    const payload = sonarrDownloadPayload({ videoPath: video });
    await sendWebhook(app, 'sonarr', payload);
    const title = app.state.titles['sonarr:101'];
    const file = Object.values(title.files)[0];
    const track = file.tracks.find(t => t.translatable);
    const key = app.loader.cacheKey(track);
    const voice = await app.audioCache.key(file.path, 1, 'service');
    const speech = await app.audioCache.key(file.path, 1, 'service', 'speech');
    const prime = async () => {
      const { signal } = new AbortController();
      await app.audioCache.write(voice, [], signal);
      await app.audioCache.store(speech, [], signal, 'segments');
      app.loader.cache.set(key, {});
      app.previewCache.set(key + '|5', {});
    };
    const cleared = async () => {
      assert.equal(app.loader.cache.has(key), false);
      assert.equal(app.previewCache.has(key + '|5'), false);
      await assert.rejects(app.audioCache.read(voice), { code: 'ENOENT' });
      await assert.rejects(app.audioCache.read(speech, 'segments'), { code: 'ENOENT' });
    };
    await prime();
    await sendWebhook(app, 'sonarr', payload);
    assert.deepEqual(await app.audioCache.read(voice), []);
    await sendWebhook(app, 'sonarr', { ...sonarrDownloadPayload({ videoPath: video, episodeFileId: 11 }),
      deletedFiles: [{ path: video }] });
    assert.equal(title.files[file.id].arrFileId, 11);
    await cleared();
    await prime();
    await app.library.upsertFileMetadata(title, { path: video, arrFileId: '11' });
    assert.deepEqual(await app.audioCache.read(voice), [], 'an equivalent ID is not an upgrade');
    await app.library.upsertFileMetadata(title, { path: video, arrFileId: 12 });
    assert.equal(title.files[file.id].arrFileId, 12);
    await cleared();
  } finally {
    await app.stop();
  }
});

test('request inspection respects custom settings without sending, writing or exposing private parameters', async () => {
  const dir = tempDir('translatarr-request-');
  const app = makeApp(dir);
  try {
    const video = path.join(dir, 'test.mkv');
    const source = path.join(dir, 'test.en.srt');
    fs.writeFileSync(video, 'media');
    fs.writeFileSync(source, '1\n00:00:01,000 --> 00:00:02,000\nGood morning.\n');
    const track = { id: 's', source: 'sidecar', format: 'srt', translatable: true, videoPath: video,
      path: source, fileName: 'test.en.srt', language: { code: 'EN' } };
    const file = { id: 'f', path: video, exists: true, tracks: [track] };
    app.state.titles.example = { id: 'example', kind: 'movie', title: 'Example', files: { f: file }, contexts: {} };
    app.settings.save({ languageProfile: { targetLang: 'FR', sourceLanguages: ['EN'] },
      backends: [{ name: 'Disabled', enabled: false, baseUrl: 'http://localhost:1' },
        { name: 'Preview', enabled: true, baseUrl: 'http://localhost:2', model: 'model-a',
          systemPrompt: 'Custom {{source}} to {{target}}', temperature: 0.4, contextMode: 'none',
          apiKey: 'secret-token', extraJson: '{"custom":"private-value"}' }] });
    const before = fs.readdirSync(dir);
    const preview = await app.inspectTrack('example', 'f', 's', 'request');
    assert.equal(preview.backend, 'Preview');
    assert.equal(preview.request.temperature, 0.4);
    assert.match(preview.request.messages[0].content, /Custom English to French/);
    assert.match(preview.request.messages.at(-1).content, /Good morning/);
    assert.doesNotMatch(JSON.stringify(preview), /private-value|secret-token|localhost/);
    assert.deepEqual(fs.readdirSync(dir), before);
    assert.equal(app.state.queue.length, 0);
    assert.deepEqual((await app.inspectTrack('example', 'f', 's', 'analysis')).rows, []);
  } finally { await app.stop(); }
});

test('a different-format sidecar arriving during translation survives without a duplicate', { skip: integrationSkip }, async () => {
  const dir = tempDir('st-arrival-');
  const { video } = await makeVideoFixtures(dir);
  const target = path.join(dir, 'video.de.srt');
  const mock = await startMockOpenAICompatible({ catalogue: false, onChatRequest: () => fs.writeFileSync(target, SRT_EN) });
  const app = makeApp(dir);
  try {
    await app.updateSettings(baseSettings({
      languageProfile: { targetLang: 'DE', sourceLanguages: ['EN'] },
      queue: { autoContext: false },
      backends: [{ name: 'Mock', baseUrl: mock.url, model: 'translate-gemma-4-sub-e4b', enabled: true }],
    }));
    await sendWebhook(app, 'sonarr', sonarrDownloadPayload({ videoPath: video }));
    assert.ok(await app.waitFor(() => app.state.history.some(job => job.type === 'translate'), { timeoutMs: 15000 }));
    const finished = app.state.history.find(job => job.type === 'translate');
    assert.equal(finished.state, 'skipped', finished.error);
    assert.match(finished.reason, /changed during translation/);
    assert.equal(fs.readFileSync(target, 'utf8'), SRT_EN);
    assert.equal(fs.existsSync(path.join(dir, 'video.de.ass')), false);
    assert.equal(app.titleView('sonarr:101').files[0].hasTargetSub, true);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('Arr sync reconciles missed file deletion only with a complete inventory and absent media', async () => {
  const dir = tempDir('st-deleted-');
  const app = makeApp(dir);
  try {
    app.settings.save({ library: { monitorMode: 'none' }, arr: { radarr: { url: 'http://example.invalid', apiKey: 'test' } } });
    const title = app.library.upsertTitle({ sourceId: 'radarr:8', source: 'radarr', kind: 'movie', title: 'Movie', path: dir });
    const file = await app.library.upsertFileMetadata(title, { path: path.join(dir, 'missing.mkv'), arrFileId: 4 });
    const job = app.queue.enqueueTranslate({ titleId: title.id, filePath: file.path, trackId: 'source', manual: true }).job;
    const movie = { id: 8, title: 'Movie', path: dir };
    app.fetchImpl = async () => Response.json([movie]);
    const sync = () => app.syncArr({ sources: ['radarr'] });
    assert.ok((await sync()).ok);
    assert.ok(app.state.titles[title.id].files[file.id]);
    movie.hasFile = false;
    assert.ok((await sync()).ok);
    assert.equal(app.state.titles[title.id].files[file.id], undefined);
    assert.equal(app.queue.findActive(job.id), null);
  } finally { await app.stop(); }
});

test('a newer webhook takes priority over a stale empty Arr response', async () => {
  const app = makeApp(tempDir('st-snapshot-'));
  try {
    app.settings.save({ library: { monitorMode: 'none' }, arr: { sonarr: { url: 'http://example.invalid', apiKey: 'test' } } });
    app.fetchImpl = async () => {
      await sendWebhook(app, 'sonarr', { eventType: 'SeriesAdd', series: { id: 44, title: 'New arrival' } });
      return Response.json([]);
    };
    const result = await app.syncArr({ sources: ['sonarr'] });
    assert.match(result.sonarr.error, /changed during sync/);
    assert.ok(app.state.titles['sonarr:44']);
  } finally { await app.stop(); }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { SettingsStore } = require('../src/core/config');
const { verifyCredentials } = require('../src/core/auth');

function tmpStore(env = { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-config-'));
  const store = new SettingsStore({ path: path.join(dir, 'settings.json'), env });
  store.load();
  return { dir, store, path: path.join(dir, 'settings.json') };
}

test('first load seeds credentials, tokens and defaults', () => {
  const { store, path: settingsPath } = tmpStore();
  const data = store.getSettings();
  assert.equal(data.auth.username, 'admin');
  assert.equal(verifyCredentials(data.auth, 'admin', 'secret'), true);
  assert.equal(store.verifyLogin('admin', 'wrong'), false);
  for (const source of ['sonarr', 'radarr', 'bazarr']) {
    assert.ok(store.getWebhookToken(source).length >= 16);
  }
  const snapshot = store.snapshot();
  assert.equal(snapshot.output.format, 'ass');
  assert.equal(snapshot.languageProfile.preferDialogue, true);
  assert.equal(snapshot.languageProfile.trackPreference, 'standard');
  assert.equal(snapshot.languageProfile.sourceLangMode, 'tag');
  assert.equal(snapshot.languageProfile.untaggedSubtitleMode, 'guess');
  assert.equal(snapshot.languageProfile.sourceLangLlmConfirm, false);
  assert.equal(snapshot.languageProfile.sourceLangLlmPrompt, '');
  assert.equal(snapshot.languageProfile.verifyTargetSubtitles, false);
  assert.equal(snapshot.languageProfile.verifyTargetScope, 'monitored');
  assert.match(snapshot.promptDefaults.sourceLangLlmPrompt, /\{\{tag\}\}/);
  assert.match(snapshot.promptDefaults.sourceLangLlmPrompt, /\{\{languages\}\}/);
  assert.equal('autoTranslate' in snapshot.queue, false);
  assert.equal(snapshot.queue.autoContext, true);
  assert.equal(snapshot.queue.backendCheckSeconds, 60);
  assert.deepEqual(snapshot.library, { monitorMode: 'monitored' });
  assert.deepEqual(snapshot.statusBar.show, {
    jobs: true,
    scans: true,
    status: true,
    webhooks: true,
    integrations: true,
    queue: true,
    notifications: true,
  });
  assert.ok(snapshot.arr.webhooks.sonarr.startsWith('/hooks/sonarr/'));
  assert.ok(Array.isArray(snapshot.languages) && snapshot.languages.length > 10);
  assert.equal(snapshot.auth, undefined);
  assert.equal(snapshot.sessionSecret, undefined);
  assert.equal(fs.existsSync(settingsPath), true);
});

test('legacy queue.retrySeconds settings migrate to backendCheckSeconds on load', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-legacy-check-'));
  const settingsPath = path.join(dir, 'settings.json');
  fs.writeFileSync(settingsPath, JSON.stringify({ version: 2, queue: { retrySeconds: 30, autoTranslate: false } }), 'utf8');
  const store = new SettingsStore({ path: settingsPath, env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'secret' } });
  store.load();
  assert.equal(store.getQueueSettings().backendCheckSeconds, 30);
  assert.equal(store.getQueueSettings().retrySeconds, undefined);
  assert.equal('autoTranslate' in store.getQueueSettings(), false);
  assert.equal('autoTranslate' in JSON.parse(fs.readFileSync(settingsPath, 'utf8')).queue, false);
});

test('default credentials fall back to admin/admin when env is missing', () => {
  const { store } = tmpStore({});
  assert.equal(store.verifyLogin('admin', 'admin'), true);
});

test('reload keeps stored credentials even if env changes', () => {
  const { dir, store } = tmpStore();
  store.changeAccount({ currentPassword: 'secret', username: 'owner', password: 'newpass' });
  const reloaded = new SettingsStore({
    path: path.join(dir, 'settings.json'),
    env: { AUTH_USERNAME: 'admin', AUTH_PASSWORD: 'other' },
  });
  reloaded.load();
  assert.equal(reloaded.verifyLogin('owner', 'newpass'), true);
  assert.equal(reloaded.verifyLogin('admin', 'other'), false);
});

test('language profile normalizes target and source priority', () => {
  const { store } = tmpStore();
  store.save({
    languageProfile: {
      targetLang: 'ru',
      sourceLanguages: ['ja', 'JA', 'en-us', 'ru', 'de'],
      preferDialogue: false,
    },
  });
  const profile = store.getLanguageProfile();
  assert.equal(profile.targetLang, 'RU');
  assert.deepEqual(profile.sourceLanguages, ['JA', 'EN-US', 'DE']);
  assert.equal(profile.preferDialogue, false);
  assert.equal(profile.trackPreference, 'first', 'legacy preferDialogue=false maps to first-track preference');

  store.save({ languageProfile: { trackPreference: 'sdh', preferDialogue: true } });
  assert.equal(store.getLanguageProfile().trackPreference, 'sdh');
  assert.equal(store.getLanguageProfile().preferDialogue, true);
  assert.equal(store.getLanguageProfile().sourceLangMode, 'tag');
});

test('language profile sourceLangMode accepts guess and normalizes invalid values to tag', () => {
  const { store } = tmpStore();
  store.save({ languageProfile: { sourceLangMode: 'guess' } });
  assert.equal(store.getLanguageProfile().sourceLangMode, 'guess');
  assert.equal(store.snapshot().languageProfile.sourceLangMode, 'guess');

  store.save({ languageProfile: { sourceLangMode: 'bogus' } });
  assert.equal(store.getLanguageProfile().sourceLangMode, 'tag');

  store.save({ languageProfile: { sourceLangMode: 'tag' } });
  assert.equal(store.getLanguageProfile().sourceLangMode, 'tag');
});

test('language profile untaggedSubtitleMode accepts skip and normalizes invalid values to guess', () => {
  const { store } = tmpStore();
  store.save({ languageProfile: { untaggedSubtitleMode: 'skip' } });
  assert.equal(store.getLanguageProfile().untaggedSubtitleMode, 'skip');
  assert.equal(store.snapshot().languageProfile.untaggedSubtitleMode, 'skip');

  store.save({ languageProfile: { untaggedSubtitleMode: 'bogus' } });
  assert.equal(store.getLanguageProfile().untaggedSubtitleMode, 'guess');

  store.save({ languageProfile: { untaggedSubtitleMode: 'guess' } });
  assert.equal(store.getLanguageProfile().untaggedSubtitleMode, 'guess');
});

test('language profile LLM confirmation fields default off and round-trip prompt', () => {
  const { store } = tmpStore();
  store.save({
    languageProfile: {
      sourceLangMode: 'guess',
      sourceLangLlmConfirm: true,
      sourceLangLlmPrompt: '  Confirm {{tag}}\r\nusing {{languages}}  ',
    },
  });
  const profile = store.getLanguageProfile();
  assert.equal(profile.sourceLangMode, 'guess');
  assert.equal(profile.sourceLangLlmConfirm, true);
  assert.equal(profile.sourceLangLlmPrompt, 'Confirm {{tag}}\nusing {{languages}}');
  assert.equal(store.snapshot().languageProfile.sourceLangLlmPrompt, 'Confirm {{tag}}\nusing {{languages}}');

  store.save({ languageProfile: { sourceLangLlmConfirm: 'yes', sourceLangLlmPrompt: `\r\n${'x'.repeat(15000)}` } });
  const clamped = store.getLanguageProfile();
  assert.equal(clamped.sourceLangLlmConfirm, false);
  assert.equal(clamped.sourceLangLlmPrompt.length, 12000);
  assert.equal(clamped.sourceLangLlmPrompt.startsWith('xxx'), true);
  assert.equal(store.snapshot().promptDefaults.sourceLangLlmPrompt.includes('{{tag}}'), true);

  store.save({ languageProfile: { sourceLangLlmConfirm: false, sourceLangLlmPrompt: '' } });
  assert.equal(store.getLanguageProfile().sourceLangLlmConfirm, false);
  assert.equal(store.getLanguageProfile().sourceLangLlmPrompt, '');

  store.save({ languageProfile: { sourceLangMode: 'tag', sourceLangLlmConfirm: true } });
  assert.equal(store.getLanguageProfile().sourceLangMode, 'tag');
  assert.equal(store.getLanguageProfile().sourceLangLlmConfirm, false, 'LLM confirmation is locked off in tag mode');
  store.save({ languageProfile: { sourceLangMode: 'guess', sourceLangLlmConfirm: true } });
  assert.equal(store.getLanguageProfile().sourceLangMode, 'guess');
  assert.equal(store.getLanguageProfile().sourceLangLlmConfirm, true, 'guess mode unlocks LLM confirmation');
});

test('language profile target subtitle verification defaults off and round-trips', () => {
  const { store } = tmpStore();
  assert.equal(store.getLanguageProfile().verifyTargetSubtitles, false);
  store.save({ languageProfile: { verifyTargetSubtitles: true } });
  assert.equal(store.getLanguageProfile().verifyTargetSubtitles, true);
  assert.equal(store.snapshot().languageProfile.verifyTargetSubtitles, true);
  store.save({ languageProfile: { verifyTargetSubtitles: 'yes' } });
  assert.equal(store.getLanguageProfile().verifyTargetSubtitles, false);
  assert.equal(store.getLanguageProfile().verifyTargetScope, 'monitored');

  store.save({ languageProfile: { verifyTargetScope: 'all' } });
  assert.equal(store.getLanguageProfile().verifyTargetScope, 'all');
  assert.equal(store.snapshot().languageProfile.verifyTargetScope, 'all');
  store.save({ languageProfile: { verifyTargetScope: 'garbage' } });
  assert.equal(store.getLanguageProfile().verifyTargetScope, 'monitored');
});

test('backends preserve stored apiKey when omitted and clear when explicit', () => {
  const { store } = tmpStore();
  store.save({
    backends: [{
      id: 'b1',
      name: 'Desktop GPU',
      baseUrl: 'http://192.168.1.20:1234',
      apiKey: 'secret-key',
      model: 'qwen',
      systemPrompt: 'Custom {{source}} -> {{target}}\n{{context}}',
      enabled: true,
    }],
  });
  let snapshot = store.snapshot();
  assert.equal(snapshot.backends[0].baseUrl, 'http://192.168.1.20:1234/v1');
  assert.equal(snapshot.backends[0].hasApiKey, true);
  assert.equal('apiKey' in snapshot.backends[0], false);
  assert.equal(snapshot.backends[0].systemPrompt, 'Custom {{source}} -> {{target}}\n{{context}}');
  assert.match(snapshot.promptDefaults.systemPrompt, /\{\{source\}\}/);
  assert.match(snapshot.promptDefaults.systemPrompt, /\{\{context\}\}/);

  // Editing without apiKey keeps the stored one.
  store.save({
    backends: [{
      id: 'b1',
      name: 'Desktop GPU',
      baseUrl: 'http://192.168.1.20:1234',
      model: 'qwen2',
    }],
  });
  assert.equal(store.getBackends()[0].apiKey, 'secret-key');
  assert.equal(store.getBackends()[0].model, 'qwen2');

  // Explicit empty key clears it.
  store.save({
    backends: [{
      id: 'b1',
      name: 'Desktop GPU',
      baseUrl: 'http://192.168.1.20:1234',
      apiKey: '',
    }],
  });
  assert.equal(store.getBackends()[0].apiKey, '');
  snapshot = store.snapshot();
  assert.equal(snapshot.backends[0].hasApiKey, false);
});

test('context prompt defaults and per-backend contextSystemPrompt round-trip', () => {
  const { store } = tmpStore();
  let snapshot = store.snapshot();
  assert.match(snapshot.promptDefaults.contextSystemPrompt, /\{\{source\}\}/);
  assert.match(snapshot.promptDefaults.contextSystemPrompt, /\{\{target\}\}/);
  assert.match(snapshot.promptDefaults.contextSystemPrompt, /\{\{metadata\}\}/);
  assert.equal(snapshot.promptDefaults.systemPrompt !== snapshot.promptDefaults.contextSystemPrompt, true);

  store.save({
    backends: [{
      id: 'b1',
      name: 'Desktop GPU',
      baseUrl: 'http://192.168.1.20:1234',
      contextSystemPrompt: '  Custom {{source}} -> {{target}}\r\n{{metadata}}  ',
    }],
  });
  snapshot = store.snapshot();
  assert.equal(snapshot.backends[0].contextSystemPrompt, 'Custom {{source}} -> {{target}}\n{{metadata}}');

  // Saving the snapshot back preserves the custom prompt, and an empty value resets it.
  store.save({ backends: snapshot.backends });
  assert.equal(store.snapshot().backends[0].contextSystemPrompt, 'Custom {{source}} -> {{target}}\n{{metadata}}');
  store.save({
    backends: [{
      id: 'b1',
      name: 'Desktop GPU',
      baseUrl: 'http://192.168.1.20:1234',
      contextSystemPrompt: '',
    }],
  });
  assert.equal(store.snapshot().backends[0].contextSystemPrompt, '');
  assert.equal(store.snapshot().promptDefaults.contextSystemPrompt !== '', true);
});

test('queue, output and context settings clamp and sanitize', () => {
  const { store } = tmpStore();
  store.save({
    output: { format: 'vtt' },
    queue: { concurrency: 99, backendCheckSeconds: 1, autoContext: false },
    context: { temperature: 5, reasoning: 'low' },
  });
  assert.equal(store.getOutputSettings().format, 'ass');
  assert.equal(store.getQueueSettings().concurrency, 1);
  assert.equal(store.getQueueSettings().backendCheckSeconds, 5);
  assert.equal(store.getQueueSettings().retrySeconds, undefined);
  store.save({ queue: { backendCheckSeconds: 'invalid' } });
  assert.equal(store.getQueueSettings().backendCheckSeconds, 60);
  assert.equal(store.getQueueSettings().autoContext, false);
  assert.equal(store.getContextSettings().temperature, 1);
  assert.equal(new SettingsStore({ path: path.join(require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(), 'st-cfg-')), 'settings.json'), env: {} }).load().context.temperature, 0.2);
  assert.equal(store.getContextSettings().reasoning, 'low');
  assert.equal(store.getContextSettings().extraJson, '');
  assert.equal(store.getContextSettings().seed, null);

  store.save({
    context: {
      presencePenalty: 0.5, frequencyPenalty: -0.25, seed: 12.6,
      extraJson: '  {"min_p":0.05}  ',
    },
  });
  const broad = store.getContextSettings();
  assert.equal(broad.presencePenalty, 0.5);
  assert.equal(broad.frequencyPenalty, -0.25);
  assert.equal(broad.seed, 13);
  assert.equal(broad.extraJson, '{"min_p":0.05}');
  assert.equal(Array.isArray(store.snapshot().modelPresets), true);
  assert.equal(store.snapshot().modelPresets[0].id, 'gemma4');
});

test('metadata providers and credentials merge', () => {
  const { store } = tmpStore();
  store.save({
    metadata: {
      providers: ['tmdb', 'unknown', 'anilist', 'tmdb'],
      credentials: { tmdb: { apiKey: 'key-1' } },
    },
  });
  assert.deepEqual(store.getMetadataProviders(), ['tmdb', 'anilist']);
  assert.deepEqual(store.getMetadataCredentials('tmdb'), { apiKey: 'key-1' });
  const snapshot = store.snapshot();
  const tmdb = snapshot.metadata.availableProviders.find((provider) => provider.id === 'tmdb');
  assert.equal(tmdb.configured, true);
  assert.equal('credentials' in snapshot.metadata, false);

  // Updating one field keeps the others; empty clears.
  store.save({ metadata: { credentials: { tmdb: { apiKey: '' } } } });
  assert.deepEqual(store.getMetadataCredentials('tmdb'), {});
});

test('path mappings normalize and persist', () => {
  const { dir, store } = tmpStore();
  store.save({
    arr: {
      pathMappings: [
        { from: '/tv/', to: '/media/tv/' },
        { from: '', to: '/x' },
      ],
    },
  });
  assert.deepEqual(store.getPathMappings(), [{ from: '/tv', to: '/media/tv' }]);
  const reloaded = new SettingsStore({ path: path.join(dir, 'settings.json'), env: {} });
  reloaded.load();
  assert.deepEqual(reloaded.getPathMappings(), [{ from: '/tv', to: '/media/tv' }]);
});

test('changeAccount verifies current password and requires a change', () => {
  const { store } = tmpStore();
  assert.throws(
    () => store.changeAccount({ currentPassword: 'wrong', password: 'newpass' }),
    (error) => error.statusCode === 401,
  );
  assert.throws(
    () => store.changeAccount({ currentPassword: 'secret' }),
    (error) => error.statusCode === 400,
  );
  const result = store.changeAccount({ currentPassword: 'secret', username: 'owner' });
  assert.equal(result.username, 'owner');
  assert.equal(store.verifyLogin('owner', 'secret'), true);
  store.changeAccount({ currentPassword: 'secret', password: 'next-secret' });
  assert.equal(store.verifyLogin('owner', 'next-secret'), true);
  assert.equal(store.verifyLogin('owner', 'secret'), false);
});

test('webhook token regeneration replaces only the chosen source', () => {
  const { store } = tmpStore();
  const before = store.getWebhookToken('sonarr');
  const radarr = store.getWebhookToken('radarr');
  store.regenerateWebhookToken('sonarr');
  assert.notEqual(store.getWebhookToken('sonarr'), before);
  assert.equal(store.getWebhookToken('radarr'), radarr);
});

test('arr API connections preserve stored keys and are redacted in snapshots', () => {
  const { store } = tmpStore();
  store.save({
    arr: {
      sonarr: { url: '192.168.1.212:8989', apiKey: 'sonarr-key' },
      radarr: { url: 'http://192.168.1.212:7878/', apiKey: 'radarr-key' },
    },
  });
  let snapshot = store.snapshot();
  assert.equal(snapshot.arr.sonarr.url, 'http://192.168.1.212:8989');
  assert.equal(snapshot.arr.sonarr.hasApiKey, true);
  assert.equal('apiKey' in snapshot.arr.sonarr, false);
  assert.equal(JSON.stringify(snapshot).includes('sonarr-key'), false);
  assert.equal(store.getArrConnection('sonarr').apiKey, 'sonarr-key');

  store.save({ arr: { sonarr: { url: 'http://192.168.1.212:9000' } } });
  assert.equal(store.getArrConnection('sonarr').url, 'http://192.168.1.212:9000');
  assert.equal(store.getArrConnection('sonarr').apiKey, 'sonarr-key');
  assert.equal(store.getArrConnection('radarr').apiKey, 'radarr-key');

  assert.throws(
    () => store.save({ arr: { radarr: { url: 'ftp://bad' } } }),
    (error) => error.statusCode === 400,
  );
});

test('library monitor mode defaults, validates, clones and persists', () => {
  const { store, dir } = tmpStore();
  const initial = store.getLibrarySettings();
  assert.deepEqual(initial, { monitorMode: 'monitored' });
  initial.monitorMode = 'all';
  assert.equal(store.getLibrarySettings().monitorMode, 'monitored', 'getter returns a clone');

  store.save({ library: { monitorMode: 'all' } });
  assert.equal(store.snapshot().library.monitorMode, 'all');
  store.save({ library: { monitorMode: 'none' } });
  assert.equal(store.snapshot().library.monitorMode, 'none');
  store.save({ library: { monitorMode: 'bogus' } });
  assert.equal(store.snapshot().library.monitorMode, 'monitored');
  store.save({ library: { monitorMode: 'none' } });
  store.save({ library: {} });
  assert.equal(store.getLibrarySettings().monitorMode, 'none', 'omitted field preserves current mode');

  const reloaded = new SettingsStore({ path: path.join(dir, 'settings.json'), env: {} });
  reloaded.load();
  assert.deepEqual(reloaded.getLibrarySettings(), { monitorMode: 'none' });
});

test('preview line setting defaults, normalizes and persists', () => {
  const { store, dir } = tmpStore();
  assert.equal(store.snapshot().preview.lines, 100);
  store.save({ preview: { lines: 0 } });
  assert.equal(store.getPreviewSettings().lines, 0);
  store.save({ preview: { lines: 12.6 } });
  assert.equal(store.getPreviewSettings().lines, 13);
  store.save({ preview: { lines: -5 } });
  assert.equal(store.getPreviewSettings().lines, 0);
  store.save({ preview: { lines: 'not-a-number' } });
  assert.equal(store.getPreviewSettings().lines, 100);
  store.save({ preview: { lines: 999999 } });
  assert.equal(store.getPreviewSettings().lines, 100000);
  store.save({ preview: { lines: 25 } });
  const reloaded = new SettingsStore({ path: path.join(dir, 'settings.json'), env: {} });
  reloaded.load();
  assert.equal(reloaded.getPreviewSettings().lines, 25);
});

test('status bar notification duration defaults, normalizes and persists', () => {
  const { store, dir } = tmpStore();
  assert.equal(store.snapshot().statusBar.notificationSeconds, 10);
  store.save({ statusBar: { notificationSeconds: 0 } });
  assert.equal(store.getStatusBarSettings().notificationSeconds, 1);
  store.save({ statusBar: { notificationSeconds: 2.6 } });
  assert.equal(store.getStatusBarSettings().notificationSeconds, 3);
  store.save({ statusBar: { notificationSeconds: 9999 } });
  assert.equal(store.getStatusBarSettings().notificationSeconds, 300);
  store.save({ statusBar: { notificationSeconds: 'bad' } });
  assert.equal(store.getStatusBarSettings().notificationSeconds, 10);
  store.save({ statusBar: { notificationSeconds: 25 } });
  const reloaded = new SettingsStore({ path: path.join(dir, 'settings.json'), env: {} });
  reloaded.load();
  assert.equal(reloaded.getStatusBarSettings().notificationSeconds, 25);
});

test('status bar category visibility defaults on, merges partial updates and persists', () => {
  const { store, dir, path: settingsPath } = tmpStore();
  const allTrue = {
    jobs: true,
    scans: true,
    status: true,
    webhooks: true,
    integrations: true,
    queue: true,
    notifications: true,
  };
  assert.deepEqual(store.getStatusBarSettings().show, allTrue);

  store.save({ statusBar: { show: { webhooks: false, scans: false } } });
  assert.deepEqual(store.getStatusBarSettings().show, { ...allTrue, webhooks: false, scans: false });

  // Partial update merges over the current show object.
  store.save({ statusBar: { show: { jobs: false } } });
  assert.deepEqual(store.getStatusBarSettings().show, {
    ...allTrue, webhooks: false, scans: false, jobs: false,
  });

  // Invalid values fall back to visible; omitted keys stay true.
  store.save({ statusBar: { show: { status: 'no', queue: 0, notifications: null } } });
  assert.equal(store.getStatusBarSettings().show.status, true);
  assert.equal(store.getStatusBarSettings().show.queue, true);
  assert.equal(store.getStatusBarSettings().show.notifications, true);
  assert.equal(store.getStatusBarSettings().show.webhooks, false, 'unmentioned keys are preserved');

  store.save({ statusBar: { notificationSeconds: 30, show: { integrations: false } } });
  assert.equal(store.getStatusBarSettings().notificationSeconds, 30);
  assert.equal(store.getStatusBarSettings().show.integrations, false);

  const reloaded = new SettingsStore({ path: settingsPath, env: {} });
  reloaded.load();
  assert.equal(reloaded.getStatusBarSettings().show.integrations, false);
  assert.equal(reloaded.getStatusBarSettings().show.jobs, false);

  // Old settings files without a show object load with every category visible.
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-statusbar-legacy-'));
  const legacyPath = path.join(legacyDir, 'settings.json');
  fs.writeFileSync(legacyPath, JSON.stringify({ version: 2, statusBar: { notificationSeconds: 15 } }), 'utf8');
  const legacy = new SettingsStore({ path: legacyPath, env: {} });
  legacy.load();
  assert.equal(legacy.getStatusBarSettings().notificationSeconds, 15);
  assert.deepEqual(legacy.getStatusBarSettings().show, allTrue);
});

test('status bar show values that are non-objects reset to all visible', () => {
  const { store } = tmpStore();
  store.save({ statusBar: { show: { jobs: false } } });
  store.save({ statusBar: { show: 'invalid' } });
  assert.equal(store.getStatusBarSettings().show.jobs, true);
});

test('Bazarr API connection is stored separately from the Bazarr webhook token', () => {
  const { store } = tmpStore();
  const tokenBefore = store.getWebhookToken('bazarr');
  store.save({ arr: { bazarr: { url: '192.168.1.212:6767', apiKey: 'bz-api-secret' } } });
  let snap = store.snapshot();
  assert.equal(snap.arr.bazarr.url, 'http://192.168.1.212:6767');
  assert.equal(snap.arr.bazarr.hasApiKey, true);
  assert.equal(JSON.stringify(snap).includes('bz-api-secret'), false);
  assert.equal(store.getArrConnection('bazarr').apiKey, 'bz-api-secret');
  assert.equal(store.getWebhookToken('bazarr'), tokenBefore);
  assert.notEqual(store.getWebhookToken('bazarr'), 'bz-api-secret');

  store.save({ arr: { bazarr: { url: 'http://192.168.1.212:6767/' } } });
  assert.equal(store.getArrConnection('bazarr').apiKey, 'bz-api-secret', 'omitted key preserves saved key');
  store.save({ arr: { bazarr: { apiKey: '' } } });
  assert.equal(store.getArrConnection('bazarr').apiKey, '', 'explicit empty key clears');
});

test('availability check intervals use separate defaults, clamp safely and allow disabling', () => {
  const { store, path: settingsPath } = tmpStore();
  let snapshot = store.snapshot();
  assert.equal(snapshot.metadata.checkIntervalSeconds, 300);
  assert.equal(snapshot.arr.checkIntervalSeconds, 120);
  store.save({ arr: { checkIntervalSeconds: 'invalid' } });
  assert.equal(store.getArrCheckIntervalSeconds(), 120);
  store.save({ arr: { checkIntervalSeconds: 300 }, queue: { backendCheckSeconds: 300 } });
  const saved = new SettingsStore({ path: settingsPath });
  saved.load();
  assert.equal(saved.getArrCheckIntervalSeconds(), 300);
  assert.equal(saved.getQueueSettings().backendCheckSeconds, 300);

  store.save({ metadata: { checkIntervalSeconds: 5 } });
  assert.equal(store.snapshot().metadata.checkIntervalSeconds, 60);
  assert.equal(store.getMetadataCheckIntervalSeconds(), 60);

  store.save({ metadata: { checkIntervalSeconds: 0 } });
  assert.equal(store.snapshot().metadata.checkIntervalSeconds, 0);

  store.save({ metadata: { checkIntervalSeconds: 999999 } });
  assert.equal(store.snapshot().metadata.checkIntervalSeconds, 86400);

  store.save({ arr: { checkIntervalSeconds: 10 } });
  assert.equal(store.snapshot().arr.checkIntervalSeconds, 60);
  assert.equal(store.getArrCheckIntervalSeconds(), 60);

  store.save({ arr: { checkIntervalSeconds: 0 } });
  assert.equal(store.snapshot().arr.checkIntervalSeconds, 0);

  store.save({ metadata: { checkIntervalSeconds: 'not-a-number' } });
  assert.equal(store.snapshot().metadata.checkIntervalSeconds, 300);

  // Metadata patch without an interval keeps the persisted interval.
  store.save({ metadata: { checkIntervalSeconds: 120 } });
  store.save({ metadata: { providers: ['tmdb'], credentials: { tmdb: { apiKey: 'k' } } } });
  assert.equal(store.snapshot().metadata.checkIntervalSeconds, 120);

  store.save({ arr: { pathMappings: [{ from: '/a', to: '/b' }] } });
  assert.equal(store.snapshot().arr.checkIntervalSeconds, 0);

  const reloaded = new SettingsStore({ path: settingsPath, env: {} });
  reloaded.load();
  assert.equal(reloaded.snapshot().metadata.checkIntervalSeconds, 120);
  assert.equal(reloaded.snapshot().arr.checkIntervalSeconds, 0);
});

test('speaker mapping is opt-in and requires a boolean', () => {
  const { normalizeLanguageProfile } = require('../src/core/config');
  assert.equal(normalizeLanguageProfile({}).identifySpeakers, false);
  assert.equal(normalizeLanguageProfile({ identifySpeakers: 'false' }).identifySpeakers, false);
  assert.equal(normalizeLanguageProfile({ identifySpeakers: true }).identifySpeakers, true);
});

test('audio connection redacts secrets and scopes credentials to the saved service', () => {
  const env = { AUDIO_ANALYSIS_URL: 'http://pc:5761/', AUDIO_ANALYSIS_TOKEN: 'env-secret' };
  const { store, path } = tmpStore(env);
  assert.equal(store.snapshot().audio.url, 'http://pc:5761');
  assert.equal(store.snapshot().audio.hasToken, true);
  assert.equal(store.snapshot().audio.checkIntervalSeconds, 300);
  store.save({ audio: { url: 'http://pc:5761', checkIntervalSeconds: 3 } });
  assert.equal(store.getAudioConnection().token, 'env-secret');
  assert.equal(store.getAudioConnection().checkIntervalSeconds, 60);
  assert.equal(fs.readFileSync(path, 'utf8').includes('env-secret'), false);
  assert.throws(() => store.save({ audio: { url: 'http://user:pass@pc/' } }), /address/);
  assert.throws(() => store.save({ audio: { url: 'file:///tmp' } }), /address/);
  store.save({ audio: { url: 'http://other:5761' } });
  assert.equal(store.getAudioConnection().token, '');
  store.save({ audio: { token: 'private-secret' } });
  const next = new SettingsStore({ path, env });
  next.load();
  assert.equal(next.getAudioConnection().token, 'private-secret');
  assert.equal(JSON.stringify(next.snapshot()).includes('private-secret'), false);
  next.save({ audio: { useEnvironment: true, checkIntervalSeconds: 0 } });
  assert.equal(next.getAudioConnection().token, 'env-secret');
  assert.equal(next.getAudioConnection().checkIntervalSeconds, 0);
});

test('both Chinese scripts and a generic fallback survive saving and reloading in order', () => {
  const { store, path: file } = tmpStore();
  store.save({ languageProfile: { targetLang: 'DE', sourceLanguages: ['zh-hant', 'ZH-HANS', 'zh-hant', 'ZH'], trackPreference: 'first' } });
  store.save({ languageProfile: { trackPreference: 'sdh' } });
  const restored = new SettingsStore({ path: file, env: {} });
  restored.load();
  assert.deepEqual(restored.getLanguageProfile().sourceLanguages, ['ZH-HANT', 'ZH-HANS', 'ZH']);
  assert.equal(restored.getLanguageProfile().trackPreference, 'sdh');
});

test('new Gemma 4 connections seed translation only and respect saved or custom sampling', () => {
  const { store } = tmpStore();
  const base = { model: 'gemma-4-26b-a4b', baseUrl: 'http://localhost:8780/v1', apiKey: 'test' };
  store.save({ backends: [
    { ...base, id: 'new', temperature: null, topK: null, topP: null, contextSettings: { temperature: 0.3 } },
    { ...base, id: 'custom', temperature: 0, reasoning: 'low', maxLines: 4 },
    { ...base, id: 'extra', extraJson: '{"top_k":30}' },
    { ...base, id: 'other', model: 'gemma-40b' },
  ] });
  const [fresh, custom, extra, other] = store.snapshot().backends;
  assert.deepEqual([fresh.temperature, fresh.topP, fresh.topK, fresh.reasoning, fresh.maxLines, fresh.contextMode],
    [1, 0.95, 64, 'off', 8, 'system']);
  assert.equal(fresh.contextSettings.temperature, 0.3);
  assert.deepEqual([custom.temperature, custom.topK, custom.reasoning, custom.maxLines], [0, null, 'low', 4]);
  for (const b of [extra, other]) assert.equal(b.temperature, null);
  store.save({ backends: [{ ...fresh, temperature: null, topP: null, topK: null }] });
  store.load();
  const [reset] = store.getSettings().backends;
  assert.deepEqual([reset.temperature, reset.topP, reset.topK, reset.apiKey], [null, null, null, 'test']);
});

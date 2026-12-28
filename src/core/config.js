'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { normalizeOpenAIBaseUrl } = require('./openai');
const { normalizeBackends, publicBackends } = require('./backends');
const { normalizeMappings } = require('./arr');
const { normalizeIntervalSeconds } = require('./availability');
const { normalizeArrUrl } = require('./arr-sync');
const {
  normalizeSourceLanguages,
  normalizeTrackPreference,
  normalizeSourceLangMode,
} = require('./language-profile');
const {
  normalizeReasoning,
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_CONTEXT_SYSTEM_PROMPT,
  DEFAULT_SOURCE_LANG_PROMPT,
} = require('./openai-compatible');
const { LM_TARGETS } = require('./lang');
const { listProviders } = require('./metadata');
const { publicModelPresets, samplingPresetForModel } = require('./model-presets');
const {
  createCredentials,
  verifyCredentials,
  normalizeUsername,
  generateSecret,
} = require('./auth');

const DEFAULTS = {
  version: 2,
  audio: { url: null, token: null, checkIntervalSeconds: 300 },
  languageProfile: {
    targetLang: null,
    sourceLanguages: [],
    preferDialogue: true,
    trackPreference: 'standard',
    sourceLangMode: 'tag',
    untaggedSubtitleMode: 'guess',
    sourceLangLlmConfirm: false,
    sourceLangLlmPrompt: '',
    identifySpeakers: false,
    audioSpeakers: false,
    japaneseSpeech: false, // Keep the saved setting key for existing installations.
    preferMatchingAudio: false,
    audioMismatch: 'analyze',
    audioOffline: 'text',
    verifyTargetSubtitles: false,
    verifyTargetScope: 'monitored',
  },
  output: { format: 'ass' },
  preview: { lines: 100 },
  statusBar: {
    notificationSeconds: 10,
    show: {
      jobs: true,
      scans: true,
      status: true,
      webhooks: true,
      integrations: true,
      queue: true,
      notifications: true,
    },
  },
  library: { monitorMode: 'monitored' },
  queue: { autoContext: true, concurrency: 1, backendCheckSeconds: 60 },
  context: {
    temperature: 0.2,
    topP: null,
    topK: null,
    presencePenalty: null,
    frequencyPenalty: null,
    seed: null,
    extraJson: '',
    reasoning: 'off',
  },
  backends: [],
  metadata: { providers: ['anilist'], credentials: {}, checkIntervalSeconds: 300 },
  arr: {
    checkIntervalSeconds: 120,
    pathMappings: [],
    tokens: { sonarr: null, radarr: null, bazarr: null },
    sonarr: { url: null, apiKey: '' },
    radarr: { url: null, apiKey: '' },
    bazarr: { url: null, apiKey: '' },
  },
  auth: null,
  sessionSecret: null,
  ffmpegPath: null,
};

const FORMATS = ['ass', 'srt'];
const WEBHOOK_SOURCES = ['sonarr', 'radarr', 'bazarr'];
const LIBRARY_MONITOR_MODES = ['monitored', 'all', 'none'];
const STATUS_BAR_SHOW_KEYS = [
  'jobs', 'scans', 'status', 'webhooks', 'integrations', 'queue', 'notifications',
];
const CONTEXT_SETTING_KEYS = [
  'temperature', 'topP', 'topK', 'presencePenalty', 'frequencyPenalty', 'seed', 'extraJson', 'reasoning',
];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneJson(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function nullableNumber(value, min, max, integer = false) {
  if (value === null || value === undefined || typeof value !== 'number' || !Number.isFinite(value)) return null;
  const clamped = Math.max(min, Math.min(max, value));
  return integer ? Math.round(clamped) : clamped;
}

function knownProviderIds() {
  return new Set(listProviders().map((provider) => provider.id));
}

function normalizeMetadataProviders(value) {
  const known = knownProviderIds();
  const out = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item !== 'string') continue;
      const id = item.trim();
      if (!id || !known.has(id) || out.includes(id)) continue;
      out.push(id);
    }
  }
  return out.length > 0 ? out : ['anilist'];
}

function normalizeCredentialMap(value) {
  const out = {};
  if (!isPlainObject(value)) return out;
  for (const [providerId, fields] of Object.entries(value)) {
    if (!knownProviderIds().has(providerId) || !isPlainObject(fields)) continue;
    const clean = {};
    for (const [key, raw] of Object.entries(fields)) {
      if (typeof key !== 'string' || typeof raw !== 'string') continue;
      const trimmed = raw.trim().slice(0, 4000);
      if (trimmed) clean[key] = trimmed;
    }
    if (Object.keys(clean).length > 0) out[providerId] = clean;
  }
  return out;
}

function normalizeLanguageCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return code || null;
}

function normalizeLanguageProfile(value) {
  const source = isPlainObject(value) ? value : {};
  const targetLang = normalizeLanguageCode(source.targetLang);
  const sources = normalizeSourceLanguages(source.sourceLanguages)
    .filter((code) => code !== targetLang);
  const preferDialogue = source.preferDialogue !== false;
  const trackPreference = preferDialogue
    ? normalizeTrackPreference(source.trackPreference, true)
    : 'first';
  const sourceLangLlmPrompt = typeof source.sourceLangLlmPrompt === 'string'
    ? source.sourceLangLlmPrompt.replace(/\r\n?/g, '\n').trim().slice(0, 12000)
    : '';
  const sourceLangMode = normalizeSourceLangMode(source.sourceLangMode);
  const untaggedSubtitleMode = source.untaggedSubtitleMode === 'skip' ? 'skip' : 'guess';
  return {
    targetLang,
    sourceLanguages: sources,
    preferDialogue: trackPreference !== 'first',
    trackPreference,
    sourceLangMode,
    untaggedSubtitleMode,
    sourceLangLlmConfirm: sourceLangMode === 'guess' && source.sourceLangLlmConfirm === true,
    sourceLangLlmPrompt,
    identifySpeakers: source.identifySpeakers === true,
    audioSpeakers: source.audioSpeakers === true,
    japaneseSpeech: source.japaneseSpeech === true,
    preferMatchingAudio: source.preferMatchingAudio === true,
    audioMismatch: ['text', 'skip'].includes(source.audioMismatch) ? source.audioMismatch : 'analyze',
    audioOffline: source.audioOffline === 'wait' ? 'wait' : 'text',
    verifyTargetSubtitles: source.verifyTargetSubtitles === true,
    verifyTargetScope: source.verifyTargetScope === 'all' ? 'all' : 'monitored',
  };
}

function normalizeContextSettings(value) {
  const source = isPlainObject(value) ? value : {};
  const temperature = nullableNumber(source.temperature, 0, 1);
  return {
    // Context drafting benefits from a low default temperature: high model
    // defaults make verbose models ramble past the output budget.
    temperature: temperature === null ? 0.2 : temperature,
    topP: nullableNumber(source.topP, 0, 1),
    topK: nullableNumber(source.topK, 0, 1000, true),
    presencePenalty: nullableNumber(source.presencePenalty, -2, 2),
    frequencyPenalty: nullableNumber(source.frequencyPenalty, -2, 2),
    seed: nullableNumber(source.seed, 0, 2147483647, true),
    extraJson: typeof source.extraJson === 'string' ? source.extraJson.trim().slice(0, 4000) : '',
    reasoning: normalizeReasoning(source.reasoning),
  };
}

function normalizeArrConnection(value, existing = null) {
  const source = isPlainObject(value) ? value : {};
  const hasApiKey = Object.prototype.hasOwnProperty.call(source, 'apiKey');
  let apiKey = '';
  if (hasApiKey) apiKey = typeof source.apiKey === 'string' ? source.apiKey.trim().slice(0, 4000) : '';
  else if (existing && typeof existing.apiKey === 'string') apiKey = existing.apiKey;
  const rawUrl = source.url !== undefined ? source.url : existing?.url ?? null;
  const url = rawUrl == null || rawUrl === '' ? null : normalizeArrUrl(rawUrl);
  if (rawUrl != null && rawUrl !== '' && !url) {
    throw Object.assign(new Error('invalid arr connection URL'), { statusCode: 400 });
  }
  return { url, apiKey };
}

function normalizeQueueSettings(value) {
  const source = isPlainObject(value) ? value : {};
  const rawCheck = source.backendCheckSeconds !== undefined
    ? source.backendCheckSeconds
    : source.retrySeconds;
  return {
    autoContext: source.autoContext !== false,
    // LLM requests are always serialized: one queue job and one model request
    // at a time. Older settings asking for more are clamped to 1.
    concurrency: 1,
    backendCheckSeconds: Number.isFinite(rawCheck)
      ? Math.max(5, Math.min(300, Math.round(rawCheck)))
      : DEFAULTS.queue.backendCheckSeconds,
  };
}

const PREVIEW_LINES_DEFAULT = 100;
const PREVIEW_LINES_MAX = 100_000;
const STATUS_NOTICE_SECONDS_DEFAULT = 10;
const STATUS_NOTICE_SECONDS_MIN = 1;
const STATUS_NOTICE_SECONDS_MAX = 300;

function normalizeLibrarySettings(value) {
  const source = isPlainObject(value) ? value : {};
  const mode = typeof source.monitorMode === 'string' ? source.monitorMode : '';
  return {
    monitorMode: LIBRARY_MONITOR_MODES.includes(mode) ? mode : 'monitored',
  };
}

function normalizeStatusBarShow(value) {
  const source = isPlainObject(value) ? value : {};
  const show = {};
  for (const key of STATUS_BAR_SHOW_KEYS) {
    show[key] = source[key] !== false;
  }
  return show;
}

function normalizeStatusBarSettings(value) {
  const source = isPlainObject(value) ? value : {};
  const raw = source.notificationSeconds;
  let notificationSeconds = STATUS_NOTICE_SECONDS_DEFAULT;
  if (raw !== null && raw !== undefined && raw !== '' && typeof raw !== 'boolean') {
    const seconds = Number(raw);
    if (Number.isFinite(seconds)) {
      notificationSeconds = Math.max(
        STATUS_NOTICE_SECONDS_MIN,
        Math.min(STATUS_NOTICE_SECONDS_MAX, Math.round(seconds)),
      );
    }
  }
  return {
    notificationSeconds,
    show: normalizeStatusBarShow(source.show),
  };
}

function normalizePreviewSettings(value) {
  const source = isPlainObject(value) ? value : {};
  const raw = source.lines;
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
    return { lines: PREVIEW_LINES_DEFAULT };
  }
  const lines = Number(raw);
  if (!Number.isFinite(lines)) return { lines: PREVIEW_LINES_DEFAULT };
  // 0 means all lines; large positive values are bounded only to keep a
  // typo from asking for an absurd allocation.
  return { lines: Math.max(0, Math.min(PREVIEW_LINES_MAX, Math.round(lines))) };
}

function safeArrConnection(value) {
  try {
    return normalizeArrConnection(value);
  } catch {
    return { url: null, apiKey: '' };
  }
}

function audioOrigin(value, strict = false) {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) return url.origin;
  } catch { /* invalid origin */ }
  if (strict) throw Object.assign(new Error('Use an HTTP or HTTPS service address without a path or login.'), { statusCode: 400 });
  return '';
}

class SettingsStore {
  /**
   * @param {{ path: string, env?: Record<string,string|undefined> }} options
   */
  constructor({ path: settingsPath, env = process.env }) {
    this.path = settingsPath;
    this.env = env;
    this.data = cloneJson(DEFAULTS);
    this.corruptError = null;
    this.loaded = false;
  }

  load() {
    let raw = null;
    let missing = false;
    try {
      raw = JSON.parse(fs.readFileSync(this.path, 'utf8'));
    } catch (error) {
      missing = error.code === 'ENOENT';
      if (!missing) this.corruptError = `settings file could not be read: ${error.message}`;
    }
    if (isPlainObject(raw)) {
      this.data = { ...cloneJson(DEFAULTS), ...raw };
    } else {
      if (raw !== null && !isPlainObject(raw)) this.corruptError = 'settings file does not contain a JSON object';
      this.data = cloneJson(DEFAULTS);
    }

    this.data.version = 2;
    const audio = this.data.audio;
    this.data.audio = {
      url: audio?.url == null ? null : audioOrigin(audio.url),
      token: typeof audio?.token === 'string' ? audio.token : null,
      checkIntervalSeconds: normalizeIntervalSeconds(audio?.checkIntervalSeconds),
    };
    this.data.languageProfile = normalizeLanguageProfile(this.data.languageProfile);
    this.data.output = {
      format: FORMATS.includes(this.data.output?.format) ? this.data.output.format : 'ass',
    };
    this.data.preview = normalizePreviewSettings(this.data.preview);
    this.data.statusBar = normalizeStatusBarSettings(this.data.statusBar);
    this.data.library = normalizeLibrarySettings(this.data.library);
    this.data.queue = normalizeQueueSettings(this.data.queue);
    this.data.context = normalizeContextSettings(this.data.context);
    this.data.backends = normalizeBackends(this.data.backends);
    this.data.metadata = {
      providers: normalizeMetadataProviders(this.data.metadata?.providers),
      credentials: normalizeCredentialMap(this.data.metadata?.credentials),
      checkIntervalSeconds: normalizeIntervalSeconds(this.data.metadata?.checkIntervalSeconds),
    };
    const arr = isPlainObject(this.data.arr) ? this.data.arr : {};
    const tokens = isPlainObject(arr.tokens) ? arr.tokens : {};
    this.data.arr = {
      checkIntervalSeconds: normalizeIntervalSeconds(arr.checkIntervalSeconds, DEFAULTS.arr.checkIntervalSeconds),
      pathMappings: normalizeMappings(arr.pathMappings),
      tokens: {
        sonarr: typeof tokens.sonarr === 'string' && tokens.sonarr.length >= 8 ? tokens.sonarr : null,
        radarr: typeof tokens.radarr === 'string' && tokens.radarr.length >= 8 ? tokens.radarr : null,
        bazarr: typeof tokens.bazarr === 'string' && tokens.bazarr.length >= 8 ? tokens.bazarr : null,
      },
      sonarr: safeArrConnection(arr.sonarr),
      radarr: safeArrConnection(arr.radarr),
      bazarr: safeArrConnection(arr.bazarr),
    };
    this.data.auth = this.normalizeAuth(this.data.auth);
    this.data.sessionSecret = typeof this.data.sessionSecret === 'string' && this.data.sessionSecret.length >= 16
      ? this.data.sessionSecret
      : null;
    this.data.ffmpegPath = typeof this.data.ffmpegPath === 'string' && this.data.ffmpegPath.trim()
      ? this.data.ffmpegPath.trim()
      : null;

    let dirty = false;
    if (!this.data.auth) {
      this.data.auth = createCredentials(
        normalizeUsername(this.env.AUTH_USERNAME) || 'admin',
        typeof this.env.AUTH_PASSWORD === 'string' && this.env.AUTH_PASSWORD.length > 0
          ? this.env.AUTH_PASSWORD
          : 'admin',
      );
      dirty = true;
    }
    if (!this.data.sessionSecret) {
      this.data.sessionSecret = generateSecret(32);
      dirty = true;
    }
    for (const source of WEBHOOK_SOURCES) {
      if (!this.data.arr.tokens[source]) {
        this.data.arr.tokens[source] = crypto.randomBytes(24).toString('hex');
        dirty = true;
      }
    }
    if (dirty || !missing) this.write();
    this.loaded = true;
    return this.snapshot();
  }

  normalizeAuth(value) {
    if (!isPlainObject(value)) return null;
    const username = normalizeUsername(value.username);
    if (!username) return null;
    if (typeof value.salt !== 'string' || !value.salt) return null;
    if (typeof value.hash !== 'string' || value.hash.length < 32) return null;
    return {
      username,
      salt: value.salt,
      hash: value.hash,
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
    };
  }

  /** Internal settings (includes secrets; never send directly to the browser). */
  getSettings() {
    return this.data;
  }

  audioSettingsPatch(patch) {
    const saved = this.data.audio;
    const next = { ...saved };
    if (patch.checkIntervalSeconds !== undefined) next.checkIntervalSeconds = normalizeIntervalSeconds(patch.checkIntervalSeconds);
    if (patch.useEnvironment === true) return { ...next, url: null, token: null };
    const current = this.getAudioConnection();
    if (patch.url !== undefined) {
      const url = audioOrigin(String(patch.url ?? '').trim(), true);
      if (url !== current.url) {
        next.url = url;
        next.token = '';
      }
    }
    if (typeof patch.token === 'string') {
      const token = patch.token.trim();
      if (token.length > 4000 || /[^!-~]/.test(token)) {
        throw Object.assign(new Error('Enter a valid audio service token.'), { statusCode: 400 });
      }
      next.token = token;
      next.url = next.url ?? current.url;
    }
    return next;
  }

  getAudioConnection(audio = this.data.audio) {
    const fromEnvironment = audio.url === null;
    const url = fromEnvironment ? audioOrigin(this.env.AUDIO_ANALYSIS_URL) : audio.url;
    const token = fromEnvironment ? this.env.AUDIO_ANALYSIS_TOKEN : audio.token;
    return { url, token: url ? String(token || '').trim() : '', fromEnvironment,
      checkIntervalSeconds: audio.checkIntervalSeconds };
  }

  publicAudioSettings() {
    const { token, ...audio } = this.getAudioConnection();
    return { ...audio, hasToken: Boolean(token), environmentUrl: audioOrigin(this.env.AUDIO_ANALYSIS_URL) };
  }

  getLanguageProfile() {
    return { ...this.data.languageProfile, sourceLanguages: [...this.data.languageProfile.sourceLanguages],
      ...(this.env.AUDIO_SPEECH_MODEL ? { speechModel: this.env.AUDIO_SPEECH_MODEL } : {}) };
  }

  getOutputSettings() {
    return { ...this.data.output };
  }

  getPreviewSettings() {
    return { ...this.data.preview };
  }

  getStatusBarSettings() {
    return {
      ...this.data.statusBar,
      show: { ...this.data.statusBar.show },
    };
  }

  getLibrarySettings() {
    return { ...this.data.library };
  }

  getQueueSettings() {
    return { ...this.data.queue };
  }

  getContextSettings() {
    return { ...this.data.context };
  }

  getBackends() {
    return this.data.backends;
  }

  getBackend(id) {
    return this.data.backends.find((backend) => backend.id === id) ?? null;
  }

  getMetadataProviders() {
    return [...this.data.metadata.providers];
  }

  getMetadataCheckIntervalSeconds() {
    return normalizeIntervalSeconds(this.data.metadata.checkIntervalSeconds);
  }

  getMetadataCredentials(providerId) {
    const fields = this.data.metadata.credentials?.[providerId];
    return isPlainObject(fields) ? { ...fields } : {};
  }

  getArrCheckIntervalSeconds() {
    return normalizeIntervalSeconds(this.data.arr.checkIntervalSeconds, DEFAULTS.arr.checkIntervalSeconds);
  }

  getPathMappings() {
    return this.data.arr.pathMappings;
  }

  /** Internal Sonarr/Radarr API connection ({url, apiKey}). */
  getArrConnection(source) {
    if (!['sonarr', 'radarr', 'bazarr'].includes(source)) return { url: null, apiKey: '' };
    const connection = this.data.arr?.[source];
    return {
      url: connection?.url ?? null,
      apiKey: connection?.apiKey ?? '',
    };
  }

  getWebhookToken(source) {
    return this.data.arr.tokens[source] ?? null;
  }

  getSessionSecret() {
    return this.data.sessionSecret;
  }

  getAuth() {
    return this.data.auth;
  }

  verifyLogin(username, password) {
    if (!this.data.auth) return false;
    return verifyCredentials(this.data.auth, username, password);
  }

  /** Change credentials after verifying the current password. */
  changeAccount({ currentPassword, username, password }) {
    if (!this.data.auth) throw Object.assign(new Error('Account is not initialized'), { statusCode: 400 });
    if (!this.verifyLogin(this.data.auth.username, currentPassword)) {
      throw Object.assign(new Error('Current password is incorrect'), { statusCode: 401 });
    }
    const nextUsername = username == null || username === ''
      ? this.data.auth.username
      : normalizeUsername(username);
    if (!nextUsername) throw Object.assign(new Error('Username cannot be empty'), { statusCode: 400 });
    const nextPassword = typeof password === 'string' && password.length > 0
      ? password
      : null;
    if (password != null && password !== '' && nextPassword == null) {
      throw Object.assign(new Error('Password cannot be empty'), { statusCode: 400 });
    }
    if (nextUsername === this.data.auth.username && nextPassword == null) {
      throw Object.assign(new Error('Nothing to change'), { statusCode: 400 });
    }
    // Reuse the existing hash only when both username and password stay the same;
    // we cannot recover the old password, so a username-only change keeps credentials.
    if (nextPassword == null) {
      this.data.auth = { ...this.data.auth, username: nextUsername, updatedAt: new Date().toISOString() };
    } else {
      this.data.auth = createCredentials(nextUsername, nextPassword);
    }
    this.write();
    return { username: this.data.auth.username };
  }

  /** Public settings snapshot for the authenticated UI. */
  snapshot() {
    const providers = listProviders().map((provider) => ({
      id: provider.id,
      name: provider.name,
      description: provider.description,
      specialties: Array.isArray(provider.specialties) ? provider.specialties : [],
      requiresCredentials: Boolean(provider.requiresCredentials),
      credentialFields: Array.isArray(provider.credentialFields) ? provider.credentialFields : [],
      configured: Boolean(
        this.data.metadata.credentials?.[provider.id]
        && Object.keys(this.data.metadata.credentials[provider.id]).length > 0,
      ),
    }));
    const webhooks = {};
    for (const source of WEBHOOK_SOURCES) {
      webhooks[source] = `/hooks/${source}/${this.data.arr.tokens[source]}`;
    }
    return {
      languageProfile: this.getLanguageProfile(),
      audio: this.publicAudioSettings(),
      output: this.getOutputSettings(),
      preview: this.getPreviewSettings(),
      statusBar: this.getStatusBarSettings(),
      library: this.getLibrarySettings(),
      queue: this.getQueueSettings(),
      context: this.getContextSettings(),
      modelPresets: publicModelPresets(),
      promptDefaults: {
        systemPrompt: DEFAULT_SYSTEM_PROMPT,
        contextSystemPrompt: DEFAULT_CONTEXT_SYSTEM_PROMPT,
        sourceLangLlmPrompt: DEFAULT_SOURCE_LANG_PROMPT,
      },
      backends: publicBackends(this.data.backends),
      metadata: {
        providers: [...this.data.metadata.providers],
        availableProviders: providers,
        checkIntervalSeconds: this.getMetadataCheckIntervalSeconds(),
      },
      arr: {
        checkIntervalSeconds: this.getArrCheckIntervalSeconds(),
        pathMappings: this.data.arr.pathMappings.map((mapping) => ({ ...mapping })),
        webhooks,
        sonarr: {
          url: this.data.arr.sonarr?.url ?? null,
          hasApiKey: Boolean(this.data.arr.sonarr?.apiKey),
        },
        radarr: {
          url: this.data.arr.radarr?.url ?? null,
          hasApiKey: Boolean(this.data.arr.radarr?.apiKey),
        },
        bazarr: {
          url: this.data.arr.bazarr?.url ?? null,
          hasApiKey: Boolean(this.data.arr.bazarr?.apiKey),
        },
      },
      languages: LM_TARGETS.map((entry) => ({ ...entry })),
    };
  }

  /**
   * Merge a settings patch from the UI and persist. Returns the new snapshot.
   * Backend apiKeys are preserved when an entry omits the apiKey property.
   */
  save(patch = {}) {
    if (!isPlainObject(patch)) return this.snapshot();
    const next = { ...this.data };

    if (isPlainObject(patch.audio)) next.audio = this.audioSettingsPatch(patch.audio);
    if (isPlainObject(patch.languageProfile)) {
      next.languageProfile = normalizeLanguageProfile({
        ...this.data.languageProfile,
        ...patch.languageProfile,
        // A partial update may switch away from the legacy "first" flag.
        ...(patch.languageProfile.trackPreference !== undefined && patch.languageProfile.preferDialogue === undefined
          ? { preferDialogue: patch.languageProfile.trackPreference !== 'first' } : {}),
      });
    }
    if (isPlainObject(patch.output)) {
      const format = patch.output.format;
      next.output = { format: FORMATS.includes(format) ? format : (patch.output.format === undefined ? this.data.output.format : 'ass') };
    }
    if (isPlainObject(patch.preview)) {
      next.preview = normalizePreviewSettings({ ...this.data.preview, ...patch.preview });
    }
    if (isPlainObject(patch.statusBar)) {
      const statusBarPatch = { ...patch.statusBar };
      if (isPlainObject(patch.statusBar.show)) {
        statusBarPatch.show = {
          ...(isPlainObject(this.data.statusBar?.show) ? this.data.statusBar.show : {}),
          ...patch.statusBar.show,
        };
      }
      next.statusBar = normalizeStatusBarSettings({ ...this.data.statusBar, ...statusBarPatch });
    }
    if (isPlainObject(patch.library)) {
      next.library = normalizeLibrarySettings({ ...this.data.library, ...patch.library });
    }
    if (isPlainObject(patch.queue)) {
      next.queue = normalizeQueueSettings({ ...this.data.queue, ...patch.queue });
    }
    if (isPlainObject(patch.context)) {
      next.context = normalizeContextSettings({ ...this.data.context, ...patch.context });
    }
    if (Array.isArray(patch.backends)) {
      const saved = new Set(this.data.backends.map(b => b.id));
      next.backends = normalizeBackends(patch.backends, { existing: this.data.backends });
      // Seed new connections only. Reloads and later resets must respect blank fields.
      for (const backend of next.backends) {
        if (saved.has(backend.id) || backend.extraJson ||
            [backend.temperature, backend.topP, backend.topK, backend.seed,
              backend.presencePenalty, backend.frequencyPenalty].some(value => value != null)) continue;
        const preset = samplingPresetForModel(backend.model);
        if (preset) {
          backend.temperature = preset.temperature;
          backend.topP = preset.topP;
          backend.topK = preset.topK;
        }
      }
    }
    if (isPlainObject(patch.metadata)) {
      const providers = patch.metadata.providers !== undefined
        ? normalizeMetadataProviders(patch.metadata.providers)
        : this.data.metadata.providers;
      const credentials = cloneJson(this.data.metadata.credentials) || {};
      const checkIntervalSeconds = patch.metadata.checkIntervalSeconds !== undefined
        ? normalizeIntervalSeconds(patch.metadata.checkIntervalSeconds)
        : this.data.metadata.checkIntervalSeconds;
      if (isPlainObject(patch.metadata.credentials)) {
        for (const [providerId, fields] of Object.entries(patch.metadata.credentials)) {
          if (!knownProviderIds().has(providerId) || !isPlainObject(fields)) continue;
          const current = isPlainObject(credentials[providerId]) ? { ...credentials[providerId] } : {};
          for (const [key, raw] of Object.entries(fields)) {
            if (typeof key !== 'string' || typeof raw !== 'string') continue;
            const trimmed = raw.trim().slice(0, 4000);
            if (trimmed) current[key] = trimmed;
            else delete current[key];
          }
          if (Object.keys(current).length > 0) credentials[providerId] = current;
          else delete credentials[providerId];
        }
      }
      next.metadata = {
        providers,
        credentials: normalizeCredentialMap(credentials),
        checkIntervalSeconds,
      };
    }
    if (isPlainObject(patch.arr)) {
      const arr = { ...this.data.arr };
      if (patch.arr.checkIntervalSeconds !== undefined) {
        arr.checkIntervalSeconds = normalizeIntervalSeconds(patch.arr.checkIntervalSeconds, DEFAULTS.arr.checkIntervalSeconds);
      }
      if (patch.arr.pathMappings !== undefined) {
        arr.pathMappings = normalizeMappings(patch.arr.pathMappings);
      }
      for (const source of ['sonarr', 'radarr', 'bazarr']) {
        if (patch.arr[source] === undefined) continue;
        if (!isPlainObject(patch.arr[source])) {
          throw Object.assign(new Error(`invalid ${source} connection`), { statusCode: 400 });
        }
        arr[source] = normalizeArrConnection(patch.arr[source], this.data.arr[source]);
      }
      next.arr = arr;
    }

    this.data = next;
    this.write();
    return this.snapshot();
  }

  regenerateWebhookToken(source) {
    if (!WEBHOOK_SOURCES.includes(source)) {
      throw Object.assign(new Error('unknown webhook source'), { statusCode: 400 });
    }
    this.data.arr.tokens[source] = crypto.randomBytes(24).toString('hex');
    this.write();
    return this.snapshot();
  }

  write() {
    const dir = path.dirname(this.path);
    fs.mkdirSync(dir, { recursive: true });
    const temp = path.join(
      dir,
      `.subtitle-translator-settings-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`,
    );
    try {
      fs.writeFileSync(temp, JSON.stringify(this.data, null, 2), 'utf8');
      try {
        fs.chmodSync(temp, 0o600);
      } catch {
        // chmod is best-effort on platforms without POSIX permissions
      }
      fs.renameSync(temp, this.path);
    } catch (error) {
      try {
        fs.rmSync(temp, { force: true });
      } catch {
        // ignore cleanup errors
      }
      throw error;
    }
  }
}

module.exports = {
  SettingsStore,
  DEFAULTS,
  normalizeLanguageProfile,
  normalizeContextSettings,
  normalizeQueueSettings,
  normalizePreviewSettings,
  normalizeStatusBarSettings,
  normalizeLibrarySettings,
  normalizeMetadataProviders,
  normalizeCredentialMap,
  normalizeOpenAIBaseUrl,
  CONTEXT_SETTING_KEYS,
};

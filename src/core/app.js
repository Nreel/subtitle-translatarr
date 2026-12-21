'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { SettingsStore, normalizeLanguageProfile } = require('./config');
const { StateStore } = require('./state');
const { Queue } = require('./queue');
const { BackendPool, probeBackend, normalizeBackend } = require('./backends');
const { resolveTools } = require('./ffmpeg');
const { TrackLoader } = require('./tracks');
const { Library } = require('./library');
const { fetchArrLibrary, testArrConnection } = require('./arr-sync');
const { testBazarrConnection, requestBazarrScan } = require('./bazarr');
const { probeMetadataProvider, getProvider } = require('./metadata');
const { probeAudio } = require('./audio-speakers');
const { inspectTrack } = require('./inspection');
const { AudioCache } = require('./audio-cache');
const { AvailabilityMonitor } = require('./availability');
const { cleanupMediaTempFiles, cleanupDataTempFiles, cleanupCacheTempFiles } = require('./temp');

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
const { Worker } = require('./worker');
const { WebhookService, summarizeWebhook } = require('./webhooks');
const {
  buildToolsView,
  buildHealth,
  buildSettingsView,
  buildOverview,
  buildHistory,
  buildTitleView,
} = require('./views');
const {
  httpError,
  compactMetadataForPrompt,
  trackLabel,
  errorText,
  isCancelledError,
} = require('./util');

/**
 * Application composition root. Owns settings/state stores and wires the
 * library (titles/files/selection), webhook service, queue, backend pool and
 * worker together. HTTP concerns live in src/server.
 */
class App {
  constructor({
    dataDir,
    env = process.env,
    tools = null,
    fetchImpl = globalThis.fetch,
    probe = null,
    logger = console,
  }) {
    this.dataDir = dataDir;
    this.logger = logger || { info() {}, warn() {}, error() {} };
    this.fetchImpl = fetchImpl;
    fs.mkdirSync(dataDir, { recursive: true });

    this.settings = new SettingsStore({
      path: path.join(dataDir, 'settings.json'),
      env,
    });
    this.settings.load();

    this.stateStore = new StateStore({ path: path.join(dataDir, 'state.json') });
    this.state = this.stateStore.load();

    this.tools = tools ?? resolveTools({ ffmpegPath: this.settings.getSettings().ffmpegPath });
    this.loader = new TrackLoader({
      tools: this.tools,
      cacheDir: path.join(this.dataDir, 'cache'),
    });

    const poolOptions = {
      getBackends: () => this.settings.getBackends(),
      getContextSettings: () => this.settings.getContextSettings(),
      fetchImpl: this.fetchImpl,
    };
    if (typeof probe === 'function') poolOptions.probe = probe;
    this.pool = new BackendPool(poolOptions);

    this.saveTimer = null;
    this.persistDeferDepth = 0;
    this.persistDeferredDirty = false;
    this.backendHealthTimer = null;
    this.backendHealthNextAt = null;
    this.backendHealthRunning = false;
    this.backendHealthClosed = false;
    this.arrMonitorSyncTimer = null;
    this.arrMonitorSyncNextAt = null;
    this.arrMonitorSyncRunning = false;
    this.arrMonitorSyncClosed = false;
    this.arrMonitorSyncPromise = null;
    this.arrMonitorSyncToken = null;
    this.arrSyncInFlight = null;
    this.scanRunning = false;
    this.scanPending = false;
    this.scanClosed = false;
    this.scanController = null;
    this.scanProgress = {
      running: false,
      cancelling: false,
      cancelled: false,
      done: 0,
      total: 0,
    };
    this.scanForce = false;
    this.scanPendingForce = false;
    this.previewCache = new Map();
    this.previewChain = Promise.resolve();
    this.pendingBazarr = new Set();
    this.bazarrScans = new Map();
    this.titleScans = new Map();
    this.queue = new Queue({
      state: this.state,
      nextId: (prefix) => this.stateStore.nextId(prefix),
      save: () => this.persistNow(),
      saveSoon: () => this.persistSoon(),
      recordEvent: (event) => this.recordEvent(event),
    });

    const kick = () => {
      if (this.worker) this.worker.kick();
    };
    this.library = new Library({
      settings: this.settings,
      state: this.state,
      queue: this.queue,
      tools: this.tools,
      logger: this.logger,
      persistNow: () => this.persistNow(),
      kick,
      recordEvent: (event) => this.recordEvent(event),
      cacheDir: this.loader.cacheDir,
      invalidateMedia: async file => {
        const prefixes = (file.tracks || []).map(track => track.id + '|');
        for (const cache of [this.loader.cache, this.previewCache]) {
          for (const key of cache.keys()) {
            if (prefixes.some(prefix => key.startsWith(prefix))) cache.delete(key);
          }
        }
        await this.audioCache.clear(file.path).catch(error => this.logger.warn?.('Could not clear old audio analysis', error));
      },
    });
    this.queue.onRunningCancel = (job) => this.worker?.abortJob(job.id);

    this.audioCache = new AudioCache(path.join(dataDir, 'cache', 'voices'), env.AUDIO_ANALYSIS_REVISION);
    this.worker = new Worker({
      audioCache: this.audioCache,
      speechModel: { model: env.AUDIO_SPEECH_MODEL || undefined, revision: env.AUDIO_SPEECH_REVISION || undefined },
      settings: this.settings,
      state: this.state,
      queue: this.queue,
      pool: this.pool,
      loader: this.loader,
      tools: this.tools,
      logger: this.logger,
      persistNow: () => this.persistNow(),
      fetchImpl: this.fetchImpl,
      library: this.library,
      notifyBazarr: (title) => this.queueBazarrScan(title),
    });

    this.webhooks = new WebhookService({
      settings: this.settings,
      state: this.state,
      queue: this.queue,
      library: this.library,
      kick,
      persistNow: () => this.persistNow(),
      recordEvent: (event) => this.recordEvent(event),
      logger: this.logger,
    });

    this.audioMonitor = this.createAudioMonitor();
    this.metadataMonitor = new AvailabilityMonitor({
      name: 'metadata',
      getTargets: () => this.settings.getMetadataProviders(),
      getIntervalSeconds: () => this.settings.getMetadataCheckIntervalSeconds(),
      probeTarget: (providerId, { override }) => this.probeMetadataProviderHealth(providerId, override),
      logger: this.logger,
    });
    this.arrMonitor = new AvailabilityMonitor({
      name: 'arr',
      getTargets: () => ['sonarr', 'radarr', 'bazarr'].filter((source) => {
        const connection = this.settings.getArrConnection(source);
        return Boolean(connection.url || connection.apiKey);
      }),
      getIntervalSeconds: () => this.settings.getArrCheckIntervalSeconds(),
      probeTarget: (source, { override }) => this.probeArrConnectionHealth(source, override),
      logger: this.logger,
    });
  }

  createAudioMonitor() {
    return new AvailabilityMonitor({
      name: 'audio',
      getTargets: () => this.settings.getAudioConnection().url ? ['saved'] : [],
      getIntervalSeconds: () => this.settings.getAudioConnection().checkIntervalSeconds,
      probeTarget: (_, { override }) => probeAudio(override || this.settings.getAudioConnection(), this.fetchImpl),
      logger: this.logger,
    });
  }

  async testAudioConnection(patch = {}) {
    const saved = this.settings.getAudioConnection();
    const draft = this.settings.getAudioConnection(this.settings.audioSettingsPatch(patch));
    const same = draft.url === saved.url && draft.token === saved.token;
    return this.audioMonitor.test(same ? 'saved' : 'draft', draft);
  }

  startAudioMonitor() {
    this.audioMonitor.start();
    if (this.audioMonitor.intervalMs()) void this.audioMonitor.runCycle();
  }

  metadataCredentialsFor(providerId, override) {
    const stored = this.settings.getMetadataCredentials(providerId);
    const provider = getProvider(providerId);
    const out = { ...stored };
    if (override && typeof override === 'object' && !Array.isArray(override) && provider) {
      for (const field of provider.credentialFields || []) {
        const raw = override[field.key];
        if (typeof raw !== 'string') continue;
        const trimmed = raw.trim().slice(0, 4000);
        if (trimmed) out[field.key] = trimmed;
      }
    }
    return out;
  }

  async probeMetadataProviderHealth(providerId, override = null) {
    return probeMetadataProvider({
      providerId,
      credentials: this.metadataCredentialsFor(providerId, override),
      fetchImpl: this.fetchImpl,
      timeoutMs: 8000,
    });
  }

  async probeArrConnectionHealth(source, override = null) {
    const saved = this.settings.getArrConnection(source);
    const ov = override && typeof override === 'object' && !Array.isArray(override) ? override : {};
    const connection = {
      url: typeof ov.url === 'string' && ov.url.trim() ? ov.url.trim() : saved.url,
      apiKey: typeof ov.apiKey === 'string' && ov.apiKey.trim() ? ov.apiKey.trim() : saved.apiKey,
    };
    if (source === 'sonarr' || source === 'radarr') {
      return testArrConnection(source, connection, { fetchImpl: this.fetchImpl, timeoutMs: 8000 });
    }
    if (source === 'bazarr') {
      const startedAt = Date.now();
      const checkedAt = new Date().toISOString();
      if (!connection.url) {
        return { ok: false, error: 'Bazarr URL is not configured', latencyMs: 0, checkedAt, detail: null };
      }
      if (!connection.apiKey) {
        return { ok: false, error: 'Bazarr API key is not configured', latencyMs: 0, checkedAt, detail: null };
      }
      const result = await testBazarrConnection(connection, { fetchImpl: this.fetchImpl, timeoutMs: 8000 });
      const total = Number.isFinite(result?.total) ? result.total : null;
      return {
        ok: Boolean(result?.ok),
        error: result?.ok ? null : (result?.error || 'Bazarr API unavailable'),
        latencyMs: Math.max(0, Date.now() - startedAt),
        checkedAt,
        detail: result?.ok ? { total } : null,
        total,
      };
    }
    throw httpError(400, 'Invalid arr source');
  }

  enabledBackends() {
    const list = this.settings.getBackends();
    return Array.isArray(list) ? list.filter((backend) => backend && backend.enabled !== false) : [];
  }

  clearBackendHealthTimer() {
    if (this.backendHealthTimer) {
      clearTimeout(this.backendHealthTimer);
      this.backendHealthTimer = null;
    }
    this.backendHealthNextAt = null;
  }

  backendHealthStatus() {
    return {
      intervalSeconds: this.settings.getQueueSettings().backendCheckSeconds,
      running: this.backendHealthRunning,
      nextCheckAt: this.backendHealthNextAt
        ? new Date(this.backendHealthNextAt).toISOString()
        : null,
    };
  }

  restartBackendHealthMonitor(initial = false) {
    this.clearBackendHealthTimer();
    this.scheduleBackendHealthCheck(initial);
  }

  scheduleBackendHealthCheck(initial = false) {
    this.clearBackendHealthTimer();
    if (this.backendHealthClosed) return;
    if (this.enabledBackends().length === 0) return;
    const intervalMs = Math.max(5, Math.min(300, this.settings.getQueueSettings().backendCheckSeconds)) * 1000;
    const delay = initial ? Math.min(intervalMs, 1500) : intervalMs;
    this.backendHealthNextAt = Date.now() + delay;
    this.backendHealthTimer = setTimeout(() => {
      this.backendHealthTimer = null;
      this.backendHealthNextAt = null;
      this.runBackendHealthCheck()
        .catch((error) => this.logger.warn?.(`backend health check failed: ${errorText(error)}`))
        .finally(() => { this.scheduleBackendHealthCheck(false); });
    }, delay);
    if (typeof this.backendHealthTimer.unref === 'function') this.backendHealthTimer.unref();
  }

  async runBackendHealthCheck() {
    if (this.backendHealthClosed || this.backendHealthRunning) return [];
    if (this.enabledBackends().length === 0) return [];
    if (this.worker.runningJobs.size > 0 || this.worker.workerState.waitingForBackend) return [];
    this.backendHealthRunning = true;
    try {
      return await this.pool.refreshHealth();
    } catch (error) {
      this.logger.warn?.(`backend health probe failed: ${errorText(error)}`);
      return [];
    } finally {
      this.backendHealthRunning = false;
    }
  }

  arrSyncConfigured() {
    return ['sonarr', 'radarr'].some((source) => {
      const connection = this.settings.getArrConnection(source);
      return Boolean(connection.url && connection.apiKey);
    });
  }

  clearArrMonitorSyncTimer() {
    if (this.arrMonitorSyncTimer) {
      clearTimeout(this.arrMonitorSyncTimer);
      this.arrMonitorSyncTimer = null;
    }
    this.arrMonitorSyncNextAt = null;
  }

  restartArrMonitorSync(initial = false) {
    this.clearArrMonitorSyncTimer();
    this.scheduleArrMonitorSync(initial);
  }

  scheduleArrMonitorSync(initial = false) {
    this.clearArrMonitorSyncTimer();
    if (this.arrMonitorSyncClosed) return;
    const intervalSeconds = this.settings.getArrCheckIntervalSeconds();
    if (intervalSeconds <= 0) return;
    if (!this.arrSyncConfigured()) return;
    const delay = intervalSeconds * 1000;
    this.arrMonitorSyncNextAt = Date.now() + delay;
    this.arrMonitorSyncTimer = setTimeout(() => {
      this.arrMonitorSyncTimer = null;
      this.arrMonitorSyncNextAt = null;
      this.runArrMonitorSync()
        .catch((error) => this.logger.warn?.(`arr monitor sync failed: ${errorText(error)}`))
        .finally(() => { this.scheduleArrMonitorSync(false); });
    }, delay);
    if (typeof this.arrMonitorSyncTimer.unref === 'function') this.arrMonitorSyncTimer.unref();
  }

  async runArrMonitorSync() {
    if (this.arrMonitorSyncClosed) return null;
    if (this.arrMonitorSyncRunning) return this.arrMonitorSyncPromise ?? null;
    if (this.settings.getArrCheckIntervalSeconds() <= 0) return null;
    if (!this.arrSyncConfigured()) return null;
    this.arrMonitorSyncRunning = true;
    const token = {};
    this.arrMonitorSyncToken = token;
    const run = (async () => {
      try {
        return await this.syncArr({ silent: true });
      } finally {
        this.arrMonitorSyncRunning = false;
        if (this.arrMonitorSyncToken === token) {
          this.arrMonitorSyncToken = null;
          this.arrMonitorSyncPromise = null;
        }
      }
    })();
    if (this.arrMonitorSyncToken === token) this.arrMonitorSyncPromise = run;
    return run;
  }

  async testMetadataProvider(providerId, credentialsOverride = null) {
    const provider = getProvider(providerId);
    if (!provider) throw httpError(404, 'Unknown metadata provider');
    return this.metadataMonitor.test(provider.id, credentialsOverride);
  }

  async testArrConnection(source, override = null) {
    if (!['sonarr', 'radarr', 'bazarr'].includes(source)) throw httpError(400, 'Invalid arr source');
    return this.arrMonitor.test(source, override);
  }

  // ---------------------------------------------------------------------------
  // Persistence and lifecycle
  // ---------------------------------------------------------------------------

  /** Collapse many state changes (bulk verification scheduling, sync, scans) into one atomic write. */
  beginDeferredPersist() {
    this.persistDeferDepth += 1;
  }

  endDeferredPersist() {
    this.persistDeferDepth = Math.max(0, this.persistDeferDepth - 1);
    if (this.persistDeferDepth === 0 && this.persistDeferredDirty) {
      this.persistDeferredDirty = false;
      this.persistNow();
    }
  }

  persistNow() {
    if (this.persistDeferDepth > 0) {
      this.persistDeferredDirty = true;
      return;
    }
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      this.stateStore.save();
    } catch (error) {
      this.logger.error?.(`state save failed: ${error.message}`);
    }
  }

  persistSoon() {
    if (this.persistDeferDepth > 0) {
      this.persistDeferredDirty = true;
      return;
    }
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        this.stateStore.save();
      } catch (error) {
        this.logger.error?.(`state save failed: ${error.message}`);
      }
    }, 700);
    if (typeof this.saveTimer.unref === 'function') this.saveTimer.unref();
  }

  start() {
    this.worker.closed = false;
    this.scanClosed = false;
    this.backendHealthClosed = false;
    this.arrMonitorSyncClosed = false;
    this.startAudioMonitor();
    this.metadataMonitor.start();
    this.arrMonitor.start();
    this.restartArrMonitorSync();
    this.restartBackendHealthMonitor(true);
    this.cleanupStaleTempFiles();
    const queueSettings = this.settings.getQueueSettings();
    this.beginDeferredPersist();
    try {
      for (const title of Object.values(this.state.titles)) {
        this.library.evaluateTitle(title, {
          kick: false,
          autoContextQueue: queueSettings.autoContext,
        });
      }
    } finally {
      this.endDeferredPersist();
    }
    this.persistNow();
    this.worker.kick();
    if (this.arrSyncConfigured()) {
      this.syncArr({ silent: true }).catch((error) => {
        this.logger.warn?.(`startup title sync failed: ${error.message}`);
      });
    } else {
      this.scheduleFileScan();
    }
  }

  scheduleFileScan(force = false) {
    if (this.scanClosed) return;
    if (this.scanRunning) {
      this.scanPending = true;
      this.scanPendingForce = this.scanPendingForce || Boolean(force);
      return;
    }
    this.scanRunning = true;
    const scanForce = Boolean(force);
    const controller = new AbortController();
    this.scanController = controller;
    setImmediate(() => {
      this.scanUnscannedFiles({ force: scanForce, signal: controller.signal })
        .catch((error) => {
          if (!isCancelledError(error, controller.signal)) {
            this.logger.warn?.(`file scan failed: ${errorText(error)}`);
          }
        })
        .finally(() => {
          this.scanRunning = false;
          if (this.scanController === controller) this.scanController = null;
          if (this.scanPending && !this.scanClosed) {
            this.scanPending = false;
            const nextForce = this.scanPendingForce;
            this.scanPendingForce = false;
            this.scheduleFileScan(nextForce);
          }
        });
    });
  }

  /** Stop the background file scan. Unfinished files stay unscanned and retryable. */
  cancelScan() {
    if (!this.scanRunning || !this.scanController) {
      return {
        ok: true,
        started: false,
        running: false,
        cancelling: false,
        done: this.scanProgress.done ?? 0,
        total: this.scanProgress.total ?? 0,
      };
    }
    // A queued scan request must not restart immediately after the user cancels.
    this.scanPending = false;
    this.scanPendingForce = false;
    const controller = this.scanController;
    const wasAborted = controller.signal.aborted;
    if (!wasAborted) controller.abort();
    this.scanProgress = {
      ...this.scanProgress,
      running: true,
      cancelling: true,
      done: this.scanProgress.done ?? 0,
      total: this.scanProgress.total ?? 0,
    };
    return {
      ok: true,
      started: !wasAborted,
      running: true,
      cancelling: true,
      done: this.scanProgress.done,
      total: this.scanProgress.total,
    };
  }

  /** Start a background fast scan of all unscanned (or all, when forced) files. */
  scanAllFiles({ force = false } = {}) {
    let total = 0;
    let unscanned = 0;
    for (const title of Object.values(this.state.titles)) {
      for (const file of Object.values(title.files || {})) {
        if (!file || !file.exists) continue;
        total += 1;
        if (file.scanned === false) unscanned += 1;
      }
    }
    const targets = force ? total : unscanned;
    if (targets === 0) {
      return { ok: true, started: false, force: Boolean(force), files: 0, total, unscanned };
    }
    this.scheduleFileScan(Boolean(force));
    return { ok: true, started: true, force: Boolean(force), files: targets, total, unscanned };
  }

  /** Fast-probe metadata-imported files so every title lists subtitle tracks. */
  async scanUnscannedFiles(options = {}) {
    this.beginDeferredPersist();
    try {
      return await this.scanUnscannedFilesInner(options);
    } finally {
      this.endDeferredPersist();
    }
  }

  async scanUnscannedFilesInner({ concurrency = 1, force = false, signal = null } = {}) {
    const tasks = [];
    for (const title of Object.values(this.state.titles)) {
      for (const file of Object.values(title.files || {})) {
        if (!file || !file.exists) continue;
        if (!force && file.scanned !== false) continue;
        tasks.push({ titleId: title.id, fileId: file.id });
      }
    }
    if (tasks.length === 0) {
      this.scanProgress = {
        running: false,
        cancelling: false,
        cancelled: false,
        done: 0,
        total: 0,
        force,
      };
      return 0;
    }
    try {
      this.recordEvent({
        kind: 'scan',
        source: 'library',
        eventType: 'scan-started',
        summary: `File scan started — ${tasks.length} file(s)${force ? ' (force rescan)' : ''}`,
        ok: true,
      });
    } catch {
      // Event history is diagnostic; never block a scan.
    }
    let cursor = 0;
    let processed = 0;
    const setProgress = (extra = {}) => {
      this.scanProgress = {
        ...this.scanProgress,
        running: true,
        done: processed,
        total: tasks.length,
        force,
        ...extra,
      };
    };
    setProgress({ cancelling: Boolean(signal?.aborted), cancelled: false });
    const worker = async () => {
      for (;;) {
        if (signal?.aborted) return;
        if (this.scanClosed || this.worker.closed) return;
        const index = cursor;
        cursor += 1;
        if (index >= tasks.length) return;
        const { titleId, fileId } = tasks[index];
        // Re-resolve from current state: a concurrent title sync may have
        // replaced title/file objects while scanning.
        const title = this.state.titles[titleId];
        const file = title?.files?.[fileId];
        if (!title || !file || !file.exists) {
          processed += 1;
          setProgress();
          if (processed % 10 === 0) this.persistSoon();
          continue;
        }
        if (!force && file.scanned !== false) {
          processed += 1;
          setProgress();
          if (processed % 10 === 0) this.persistSoon();
          continue;
        }
        try {
          await this.library.scanFileFast(title, file, { force, signal });
          const latestTitle = this.state.titles[titleId];
          const latestFile = latestTitle?.files?.[fileId];
          if (latestTitle && latestFile && !signal?.aborted) {
            this.library.evaluateTitle(latestTitle, {
              kick: false,
              autoQueue: true,
              autoQueuePaths: new Set([latestFile.path]),
              autoContextQueue: true,
              reportSourceIssues: true,
              reportSourceIssuePaths: new Set([latestFile.path]),
            });
          }
          // A completed file is durable even if cancellation arrived in the
          // same tick; count it so progress matches stored state exactly.
          processed += 1;
          setProgress();
        } catch (error) {
          if (signal?.aborted || isCancelledError(error, signal)) return;
          // Unexpected non-cancel failure outside scanFileFast's own handling.
          // Mark it done-with-error so a later scan does not loop on it forever.
          const liveTitle = this.state.titles[titleId];
          const liveFile = liveTitle?.files?.[fileId];
          if (liveFile) {
            liveFile.scanned = true;
            liveFile.error = errorText(error);
            liveFile.updatedAt = new Date().toISOString();
            processed += 1;
            setProgress();
          } else {
            return;
          }
        }
        if (processed % 10 === 0) this.persistSoon();
        if (signal?.aborted) return;
      }
    };
    const count = Math.max(1, Math.min(concurrency, tasks.length));
    let wasCancelled = false;
    try {
      await Promise.all(Array.from({ length: count }, () => worker()));
    } finally {
      wasCancelled = Boolean(signal?.aborted) && processed < tasks.length;
      this.scanProgress = {
        running: false,
        cancelling: false,
        cancelled: wasCancelled,
        done: processed,
        total: tasks.length,
        force,
      };
    }
    try {
      this.recordEvent({
        kind: 'scan',
        source: 'library',
        eventType: wasCancelled ? 'scan-cancelled' : 'scan-completed',
        summary: `${wasCancelled ? 'File scan cancelled' : 'File scan completed'} — ${processed}/${tasks.length} files`,
        ok: true,
      });
    } catch {
      // Event history is diagnostic; never block a scan.
    }
    this.persistNow();
    this.worker.kick();
    return processed;
  }

  /**
   * Tell Bazarr to scan the series/movie disk immediately after we write a
   * translated subtitle, so Bazarr indexes it without waiting for its own
   * scheduled disk scan. Best-effort and never fails a translation job.
   */
  queueBazarrScan(title) {
    const connection = this.settings.getArrConnection('bazarr');
    if (!connection.url || !connection.apiKey) {
      return Promise.resolve({ ok: false, skipped: true, reason: 'Bazarr API connection is not configured' });
    }
    const label = title?.title || title?.id || 'title';
    const recordScan = (event) => {
      try {
        this.recordEvent({
          kind: 'integration',
          source: 'bazarr',
          eventType: 'scan-disk',
          summary: event.summary,
          ok: event.ok !== false,
          error: event.error ?? null,
        });
      } catch {
        // Event history is diagnostic; never fail a scan or translation over it.
      }
    };
    const skip = (reason) => {
      this.logger.warn?.(`Bazarr scan-disk skipped for ${label}: ${reason}`);
      recordScan({ summary: `Bazarr scan-disk skipped for ${label} — ${reason}`, ok: false, error: reason });
      return Promise.resolve({ ok: false, skipped: true, reason });
    };
    if (!title || (title.source !== 'sonarr' && title.source !== 'radarr')) {
      return skip('title source is not Sonarr or Radarr');
    }
    const arrId = Number(title.arrId);
    if (!Number.isInteger(arrId) || arrId <= 0) {
      return skip('title has no numeric Sonarr/Radarr id');
    }
    const key = `${title.source}:${arrId}`;
    const existing = this.bazarrScans.get(key);
    if (existing) {
      // Coalesce bursts (e.g. several episodes finishing together) into one
      // follow-up scan after the current one completes instead of hammering
      // Bazarr with concurrent synchronous disk scans.
      existing.pending = true;
      return existing.promise;
    }
    const entry = { pending: false, promise: null };
    const execute = async () => {
      let lastResult = { ok: false, skipped: true, reason: 'not run' };
      do {
        entry.pending = false;
        try {
          lastResult = await requestBazarrScan(title, connection, {
            fetchImpl: this.fetchImpl,
            // Bazarr's scan-disk endpoint is synchronous and re-probes every
            // episode of the series, so large libraries on slow disks can take
            // several minutes. This is fire-and-forget, so allow it time to
            // finish without blocking the translation queue.
            timeoutMs: 600_000,
          });
          if (lastResult.ok) {
            this.logger.info?.(`Bazarr scan-disk requested for ${label}`);
            recordScan({ summary: `Bazarr scan-disk requested for ${label}`, ok: true });
          } else {
            const reason = lastResult.reason || 'scan-disk request skipped';
            const verb = lastResult.skipped ? 'skipped' : 'failed';
            this.logger.warn?.(`Bazarr scan-disk ${verb} for ${label}: ${reason}`);
            recordScan({
              summary: `Bazarr scan-disk ${verb} for ${label} — ${reason}`,
              ok: false,
              error: reason,
            });
          }
        } catch (error) {
          const message = errorText(error);
          this.logger.warn?.(`Bazarr scan-disk failed for ${label}: ${message}`);
          recordScan({ summary: `Bazarr scan-disk failed for ${label} — ${message}`, ok: false, error: message });
          lastResult = { ok: false, error: message };
        }
      } while (entry.pending);
      return lastResult;
    };
    entry.promise = execute().finally(() => {
      if (this.bazarrScans.get(key) === entry) this.bazarrScans.delete(key);
    });
    this.bazarrScans.set(key, entry);
    this.pendingBazarr.add(entry.promise);
    entry.promise.finally(() => this.pendingBazarr.delete(entry.promise));
    return entry.promise;
  }

  async testBazarr() {
    const connection = this.settings.getArrConnection('bazarr');
    if (!connection.url) return { ok: false, total: null, error: 'Bazarr URL is not configured' };
    if (!connection.apiKey) return { ok: false, total: null, error: 'Bazarr API key is not configured' };
    return testBazarrConnection(connection, { fetchImpl: this.fetchImpl, timeoutMs: 8000 });
  }

  async clearAudioCache(titleId, fileId) {
    const title = this.state.titles[titleId];
    if (!title) throw httpError(404, 'Title not found');
    const file = Object.values(title.files || {}).find((entry) => entry.id === fileId);
    if (!file) throw httpError(404, 'File not found');
    if (this.queue.findActiveForFile(file.path)) throw httpError(409, 'Wait for the queued translation to finish first.');
    return { removed: await this.audioCache.clear(file.path) };
  }

  inspectTrack(titleId, fileId, trackId, mode) {
    const run = this.previewChain.then(() => inspectTrack(this, titleId, fileId, trackId, mode));
    this.previewChain = run.catch(() => {});
    return run;
  }

  async previewTrack(titleId, fileId, trackId) {
    const title = this.state.titles[titleId];
    if (!title) throw httpError(404, 'Title not found');
    const file = title.files?.[fileId] ?? Object.values(title.files || {}).find((entry) => entry.id === fileId);
    if (!file) throw httpError(404, 'File not found');
    const track = (file.tracks || []).find((entry) => entry.id === trackId);
    if (!track) throw httpError(404, 'Track not found');
    if (!track.translatable) throw httpError(400, track.reason || 'Track cannot be previewed');
    const previewLines = this.settings.getPreviewSettings().lines;
    const cacheKey = `${this.loader.cacheKey(track)}|${previewLines}`;
    const cached = this.previewCache.get(cacheKey);
    if (cached) return cached;
    // Serialize embedded preview extractions so clicking several tracks does
    // not hammer the media disk with concurrent ffmpeg reads.
    const run = this.previewChain.then(async () => {
      const again = this.previewCache.get(cacheKey);
      if (again) return again;
      const preview = await this.loader.previewTrack(track, { previewLines });
      this.previewCache.set(cacheKey, preview);
      if (this.previewCache.size > 100) {
        const first = this.previewCache.keys().next().value;
        this.previewCache.delete(first);
      }
      return preview;
    });
    this.previewChain = run.catch(() => {});
    return run;
  }

  /**
   * Pull title metadata from configured Sonarr/Radarr APIs. Existing titles
   * keep their files/context; new titles are added to the library list.
   * Calls are serialized so periodic monitor syncing never overlaps a manual
   * Pull or startup sync.
   */
  async syncArr(options = {}) {
    if (this.arrSyncInFlight) return this.arrSyncInFlight;
    const run = this.performSyncArr(options);
    this.arrSyncInFlight = run;
    try {
      return await run;
    } finally {
      if (this.arrSyncInFlight === run) this.arrSyncInFlight = null;
    }
  }

  async performSyncArr(options = {}) {
    this.beginDeferredPersist();
    try {
      return await this.performSyncArrInner(options);
    } finally {
      this.endDeferredPersist();
    }
  }

  async performSyncArrInner({ sources = null, silent = false } = {}) {
    const requested = Array.isArray(sources) && sources.length > 0
      ? sources.filter((source) => source === 'sonarr' || source === 'radarr')
      : ['sonarr', 'radarr'];
    const summary = {
      ok: true,
      sonarr: { configured: false, count: 0, files: 0, error: null, warnings: [] },
      radarr: { configured: false, count: 0, files: 0, error: null, warnings: [] },
      added: 0,
      updated: 0,
      removed: 0,
      total: 0,
    };
    let configuredCount = 0;
    const monitorMode = this.library.monitorMode();
    let anyQueued = false;
    for (const source of requested) {
      const connection = this.settings.getArrConnection(source);
      const entry = summary[source];
      entry.configured = Boolean(connection.url && connection.apiKey);
      if (!entry.configured) {
        entry.error = connection.url ? 'API key not configured' : 'URL not configured';
        continue;
      }
      configuredCount += 1;
      let sourceChanged = false;
      let sourceNewlyMonitored = 0;
      let sourceUnmonitored = 0;
      let sourceQueuedTranslations = 0;
      try {
        // An API snapshot started before a webhook cannot safely undo it.
        const version = this.webhooks.libraryVersion[source];
        await this.webhooks.flushEvents();
        const mappings = JSON.stringify(this.settings.getPathMappings());
        const library = await fetchArrLibrary({
          source,
          url: connection.url,
          apiKey: connection.apiKey,
          fetchImpl: this.fetchImpl,
        });
        const checkSnapshot = () => {
          const current = this.settings.getArrConnection(source);
          if (current.url !== connection.url || current.apiKey !== connection.apiKey) {
            throw new Error('Connection changed during sync. Retry with current settings.');
          }
          if (version !== this.webhooks.libraryVersion[source] || mappings !== JSON.stringify(this.settings.getPathMappings())) {
            throw new Error('Library changed during sync. Retry to refresh the remaining entries.');
          }
        };
        checkSnapshot();
        const titles = Array.isArray(library.titles) ? library.titles : [];
        entry.warnings = Array.isArray(library.warnings) ? library.warnings.slice(0, 20) : [];
        for (const title of titles) {
          checkSnapshot();
          const existed = Boolean(this.state.titles[title.sourceId]);
          const oldTitle = existed ? this.state.titles[title.sourceId] : null;
          const oldFilesByPath = new Map();
          const oldEligibleByPath = new Map();
          const oldCombinedByPath = new Map();
          if (oldTitle) {
            for (const oldFile of Object.values(oldTitle.files || {})) {
              if (!oldFile || !oldFile.path) continue;
              oldFilesByPath.set(oldFile.path, oldFile);
              oldEligibleByPath.set(oldFile.path, this.library.isFileMonitored(oldTitle, oldFile));
              oldCombinedByPath.set(
                oldFile.path,
                oldTitle.monitored !== false && oldFile.monitored !== false,
              );
            }
          }
          const wasTitleEligible = oldTitle ? this.library.isTitleMonitored(oldTitle) : false;
          const saved = this.library.upsertTitle(title);
          if (!saved) continue;
          if (existed) summary.updated += 1;
          else summary.added += 1;
          const files = Array.isArray(title.files) ? title.files : [];
          for (const fileMeta of files) {
            if (await this.library.upsertFileMetadata(saved, fileMeta)) entry.files += 1;
            checkSnapshot();
          }
          // Recover missed delete/rename webhooks only for known Arr files
          // absent from both a complete inventory and the local directory.
          if (oldTitle && !library.warnings.length && title.fileInventoryComplete) {
            const reported = new Set(files.map(meta => meta.path));
            for (const old of oldFilesByPath.values()) {
              if (old.arrFileId == null || reported.has(old.arrPath || old.path) || saved.files[old.id] !== old) continue;
              try { fs.statSync(old.path); continue; } catch (error) {
                if (error.code !== 'ENOENT' || !fs.existsSync(path.dirname(old.path))) continue;
              }
              delete saved.files[old.id];
              this.queue.removeForFile(old.path, { reason: 'Media file removed during sync' });
              await this.library.invalidateMedia(old);
              checkSnapshot();
              sourceChanged = true;
            }
          }
          const titleEligible = this.library.isTitleMonitored(saved);
          const becameMonitored = Boolean(oldTitle) && titleEligible && !wasTitleEligible;
          if (becameMonitored && saved.path) {
            // A title that just became eligible may have been imported while
            // unmonitored or have sidecars/tracks that changed since its last
            // scan. Refresh the folder from disk so target subtitles present
            // on disk are detected before queueing translations.
            await this.library.scanTitleFolder(saved, { inspectDialogue: false });
          }
          if (!oldTitle || oldTitle.monitored !== saved.monitored) sourceChanged = true;
          const savedFiles = Object.values(saved.files || {});
          let fileTransitions = 0;
          const newlyEligibleFiles = [];
          for (const file of savedFiles) {
            if (!file || !file.path) continue;
            const oldFile = oldFilesByPath.get(file.path) || null;
            const oldEligible = oldFile ? oldEligibleByPath.get(file.path) === true : false;
            const newEligible = this.library.isFileMonitored(saved, file);
            const replaced = oldFile?.arrFileId != null && file.arrFileId != null && String(oldFile.arrFileId) !== String(file.arrFileId);
            if (newEligible && (!oldEligible || replaced)) newlyEligibleFiles.push(file);
            const oldCombined = oldFile ? oldCombinedByPath.get(file.path) === true : false;
            const newCombined = saved.monitored !== false && file.monitored !== false;
            if (!oldFile) {
              sourceChanged = true;
              fileTransitions += 1;
              if (newCombined) sourceNewlyMonitored += 1;
              else sourceUnmonitored += 1;
            } else {
              if (oldFile.monitored !== file.monitored) sourceChanged = true;
              if (oldCombined !== newCombined) {
                sourceChanged = true;
                fileTransitions += 1;
                if (newCombined) sourceNewlyMonitored += 1;
                else sourceUnmonitored += 1;
              }
            }
          }
          if (oldTitle && oldTitle.monitored !== saved.monitored && fileTransitions === 0) {
            if (saved.monitored !== false) sourceNewlyMonitored += 1;
            else sourceUnmonitored += 1;
          }
          if (!oldTitle && savedFiles.length === 0) {
            if (saved.monitored !== false) sourceNewlyMonitored += 1;
            else sourceUnmonitored += 1;
          }
          // Always evaluate so newly-unmonitored automatic work is pruned
          // (manual/userQueued jobs stay protected).
          this.library.evaluateTitle(saved, { kick: false, reportSourceIssues: becameMonitored });
          const scannedNewlyEligible = newlyEligibleFiles
            .filter((file) => file.exists && file.scanned !== false)
            .map((file) => file.path);
          if (monitorMode !== 'none' && scannedNewlyEligible.length > 0) {
            const beforeIds = new Set(this.state.queue.map((job) => job.id));
            this.library.evaluateTitle(saved, {
              kick: false,
              autoQueue: true,
              autoQueuePaths: new Set(scannedNewlyEligible),
              autoContextQueue: true,
              reportSourceIssues: true,
              reportSourceIssuePaths: new Set(scannedNewlyEligible),
            });
            const newJobs = this.state.queue.filter((job) => !beforeIds.has(job.id));
            if (newJobs.length > 0) {
              anyQueued = true;
              sourceQueuedTranslations += newJobs.filter((job) => job.type === 'translate').length;
            }
          }
        }
        // A successful full sync is authoritative for that source: titles
        // deleted in Sonarr/Radarr disappear here and their queued work is pruned.
        checkSnapshot();
        const syncedIds = new Set(titles.map((title) => title.sourceId));
        let removedForSource = 0;
        for (const [titleId, title] of Object.entries(this.state.titles)) {
          if (!title || title.source !== source || syncedIds.has(titleId)) continue;
          this.queue.removeForTitle(titleId, {
            reason: `Title removed from ${source} during sync`,
          });
          delete this.state.titles[titleId];
          summary.removed += 1;
          removedForSource += 1;
        }
        if (removedForSource > 0) {
          sourceChanged = true;
          sourceUnmonitored += removedForSource;
        }
        entry.count = titles.length;
        if (sourceChanged) {
          const label = source === 'sonarr' ? 'Sonarr' : 'Radarr';
          try {
            this.recordEvent({
              kind: 'integration',
              source,
              eventType: 'monitor-sync',
              summary: `${label} monitor sync — ${sourceNewlyMonitored} newly monitored, ${sourceUnmonitored} unmonitored, queued ${sourceQueuedTranslations} translation(s)`,
              ok: true,
            });
          } catch {
            // Event history is diagnostic; never fail a sync over it.
          }
        }
      } catch (error) {
        entry.error = error.message;
        summary.ok = false;
      }
    }
    summary.total = Object.keys(this.state.titles).length;
    if (configuredCount === 0) {
      if (silent) return summary;
      throw httpError(400, 'Configure Sonarr/Radarr API connections in Settings → Connections first');
    }
    this.persistNow();
    if (anyQueued) this.worker.kick();
    this.scheduleFileScan();
    return summary;
  }

  /** Remove temp files left beside media/data files or in the extraction cache by a killed process. */
  cleanupStaleTempFiles() {
    const dirs = new Set();
    for (const title of Object.values(this.state.titles || {})) {
      for (const file of Object.values(title?.files || {})) {
        if (file?.path) dirs.add(path.dirname(file.path));
      }
    }
    for (const dir of dirs) cleanupMediaTempFiles(dir);
    cleanupDataTempFiles(this.dataDir);
    cleanupCacheTempFiles(this.loader?.cacheDir);
  }

  async stop() {
    this.audioMonitor.stop();
    this.metadataMonitor.stop();
    this.arrMonitor.stop();
    this.arrMonitorSyncClosed = true;
    this.clearArrMonitorSyncTimer();
    this.backendHealthClosed = true;
    this.clearBackendHealthTimer();
    this.scanClosed = true;
    this.scanPending = false;
    this.scanPendingForce = false;
    if (this.scanController && !this.scanController.signal.aborted) {
      this.scanController.abort();
    }
    this.worker.stopAll();
    // Give already-accepted webhook events a short chance to finish and persist
    // before the process exits; never hang shutdown indefinitely on media I/O.
    let flushTimer = null;
    try {
      await Promise.race([
        this.webhooks.flushEvents(),
        new Promise((resolve) => {
          flushTimer = setTimeout(resolve, 2000);
          if (typeof flushTimer.unref === 'function') flushTimer.unref();
        }),
      ]);
    } catch {
      // webhook chain errors are already logged/recorded
    } finally {
      clearTimeout(flushTimer);
    }
    this.persistNow();
  }

  async flushEvents() {
    await this.webhooks.flushEvents();
  }

  async waitFor(predicate, { timeoutMs = 10_000, intervalMs = 25 } = {}) {
    const started = Date.now();
    for (;;) {
      if (await predicate()) return true;
      if (Date.now() - started > timeoutMs) return false;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  // ---------------------------------------------------------------------------
  // Views
  // ---------------------------------------------------------------------------

  toolsView() {
    return buildToolsView(this.tools);
  }

  health() {
    return buildHealth(this.tools);
  }

  settingsView() {
    const view = buildSettingsView(this.settings, this.tools);
    view.audio.health = this.audioMonitor.stateFor('saved');
    if (view && view.metadata) view.metadata.health = this.metadataMonitor.view();
    if (view && view.arr) view.arr.health = this.arrMonitor.view();
    return view;
  }

  searchHistory(params) {
    return buildHistory(this, params);
  }

  overview() {
    const view = buildOverview({
      state: this.state,
      settings: this.settings,
      queue: this.queue,
      pool: this.pool,
      tools: this.tools,
      worker: this.worker,
      libraryScan: {
        ...this.scanProgress,
        force: Boolean(this.scanProgress.force),
        titleScans: [...this.titleScans.values()].map((entry) => ({
          titleId: entry.titleId,
          titleName: entry.titleName,
          startedAt: entry.startedAt,
        })),
      },
    });
    if (view) {
      view.audioHealth = this.audioMonitor.stateFor('saved');
      const audio = this.settings.getAudioConnection();
      view.audioHealthCheck = {
        configured: Boolean(audio.url),
        automatic: Boolean(audio.url && audio.checkIntervalSeconds),
        checking: this.audioMonitor.inFlight.has('saved'),
      };
      view.metadataHealth = this.metadataMonitor.view();
      view.arrHealth = this.arrMonitor.view();
      view.backendHealthCheck = this.backendHealthStatus();
    }
    return view;
  }

  titleView(id) {
    return buildTitleView({
      state: this.state,
      settings: this.settings,
      queue: this.queue,
      titleId: id,
    });
  }

  recordEvent(event) {
    const source = event.source ?? 'unknown';
    const kind = event.kind || (['sonarr', 'radarr', 'bazarr'].includes(source) ? 'webhook' : 'queue');
    const at = typeof event.at === 'string' && event.at.trim() && !Number.isNaN(Date.parse(event.at))
      ? event.at
      : new Date().toISOString();
    const entry = {
      id: this.stateStore.nextId('evt'),
      at,
      kind,
      source,
      eventType: event.eventType ?? null,
      summary: event.summary ?? '',
      ok: event.ok !== false,
      error: event.error ?? null,
      jobId: event.jobId ?? null,
    };
    if (typeof event.variant === 'string' && event.variant) entry.variant = event.variant;
    if (isPlainObject(event.target)) entry.target = { ...event.target };
    this.state.events.unshift(entry);
    if (this.state.events.length > 100) this.state.events.length = 100;
    this.persistNow();
    return entry;
  }

  // ---------------------------------------------------------------------------
  // Webhooks
  // ---------------------------------------------------------------------------

  acceptWebhook(source, token, payload, query = {}) {
    return this.webhooks.acceptWebhook(source, token, payload, query);
  }

  // ---------------------------------------------------------------------------
  // Settings / account
  // ---------------------------------------------------------------------------

  changeAccount(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw httpError(400, 'invalid account request');
    }
    return this.settings.changeAccount({
      currentPassword: typeof payload.currentPassword === 'string' ? payload.currentPassword : '',
      username: payload.username,
      password: payload.password,
    });
  }

  async testBackend(draft) {
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
      throw httpError(400, 'invalid backend');
    }
    const existing = typeof draft.id === 'string' ? this.settings.getBackend(draft.id) : null;
    const normalized = normalizeBackend(draft, 0, { existing: existing ?? undefined });
    if (!normalized.baseUrl) {
      return { ok: false, model: null, models: [], error: 'Invalid base URL', latencyMs: 0 };
    }
    const result = await probeBackend(normalized, {
      fetchImpl: this.fetchImpl,
      timeoutMs: 8000,
    });
    return {
      ok: Boolean(result.ok),
      model: result.model ?? null,
      models: Array.isArray(result.models)
        ? result.models.map((model) => ({
            id: model.id,
            loaded: Boolean(model.loaded),
            contextLength: model.contextLength ?? null,
          }))
        : [],
      error: result.error ?? null,
      latencyMs: result.latencyMs ?? 0,
    };
  }

  async updateSettings(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw httpError(400, 'invalid settings patch');
    }
    const before = this.settings.getSettings();
    const beforeAudio = JSON.stringify(before.audio);
    const beforeMeta = {
      providers: JSON.stringify(before.metadata?.providers ?? []),
      credentials: JSON.stringify(before.metadata?.credentials ?? {}),
      interval: before.metadata?.checkIntervalSeconds,
    };
    const beforeArr = {};
    for (const source of ['sonarr', 'radarr', 'bazarr']) {
      beforeArr[source] = JSON.stringify(this.settings.getArrConnection(source));
    }
    const beforeTargetLang = before.languageProfile?.targetLang ?? null;
    const beforeProfile = JSON.stringify(normalizeLanguageProfile(before.languageProfile));
    const beforeAutoContext = before.queue?.autoContext !== false;
    this.settings.save(patch);
    const after = this.settings.getSettings();
    if (beforeAudio !== JSON.stringify(after.audio)) {
      this.audioMonitor.stop();
      this.audioMonitor = this.createAudioMonitor();
      this.startAudioMonitor();
      for (const job of this.state.queue) delete job.audioRetryAt;
    }
    const afterTargetLang = after.languageProfile?.targetLang ?? null;
    const afterProfile = JSON.stringify(normalizeLanguageProfile(after.languageProfile));
    const profileChanged = beforeProfile !== afterProfile;
    if (profileChanged) {
      for (const job of this.state.queue) delete job.audioRetryAt;
    }
    const afterAutoContext = after.queue?.autoContext !== false;
    const targetLangChanged = beforeTargetLang !== afterTargetLang;
    if (targetLangChanged) {
      // Permission to replace a sidecar applies only to the original language.
      this.queue.removeMatching(job => !job.cancelRequested &&
        (job.replaceTarget || job.replaceMismatch || job.state === 'running'),
      { reason: 'Target language changed. Queue again for the new language.' });
    }
    const autoContextEnabled = !beforeAutoContext && afterAutoContext;
    const autoContextQueue = afterAutoContext && (targetLangChanged || autoContextEnabled);
    const metaChanged = beforeMeta.providers !== JSON.stringify(after.metadata?.providers ?? [])
      || beforeMeta.credentials !== JSON.stringify(after.metadata?.credentials ?? {});
    const metaIntervalChanged = beforeMeta.interval !== after.metadata?.checkIntervalSeconds;
    if (metaChanged) {
      for (const target of ['anilist', 'jikan', 'tmdb', 'tvmaze', 'omdb']) {
        this.metadataMonitor.clearTarget(target);
      }
    }
    let arrChanged = false;
    for (const source of ['sonarr', 'radarr', 'bazarr']) {
      if (beforeArr[source] !== JSON.stringify(this.settings.getArrConnection(source))) {
        this.arrMonitor.clearTarget(source);
        arrChanged = true;
      }
    }
    if (isPlainObject(patch.metadata)) {
      if (metaChanged || metaIntervalChanged) this.metadataMonitor.refreshSchedule();
    }
    if (isPlainObject(patch.arr)) {
      if (arrChanged || patch.arr.checkIntervalSeconds !== undefined) this.arrMonitor.refreshSchedule();
    }
    if (arrChanged || (isPlainObject(patch.arr) && patch.arr.checkIntervalSeconds !== undefined)) {
      this.restartArrMonitorSync();
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'backends')
      || Object.prototype.hasOwnProperty.call(patch, 'context')) {
      this.pool.invalidate();
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'backends')
      || (isPlainObject(patch.queue) && patch.queue.backendCheckSeconds !== undefined)) {
      this.restartBackendHealthMonitor(Object.prototype.hasOwnProperty.call(patch, 'backends'));
    }
    this.beginDeferredPersist();
    try {
      this.reconcileAll({ autoContextQueue });
      if (profileChanged) {
        this.recordEvent({
          kind: 'notification',
          source: 'app',
          eventType: 'language-profile-changed',
          summary: 'Language profile changed — use "Requeue items" on the Queue page to requeue work for the current library monitor mode and language profile.',
          ok: true,
          variant: 'info',
          target: { href: '#/queue' },
        });
      }
    } finally {
      this.endDeferredPersist();
    }
    this.worker.kick();
    return this.settingsView();
  }

  reconcileAll({ autoContextQueue = false } = {}) {
    for (const title of Object.values(this.state.titles)) {
      this.library.evaluateTitle(title, { kick: false, autoContextQueue });
    }
    this.persistNow();
  }

  // ---------------------------------------------------------------------------
  // Library / queue actions
  // ---------------------------------------------------------------------------

  async refreshTitle(id) {
    const title = this.state.titles[id];
    if (!title) throw httpError(404, 'Title not found');
    const titleId = title.id;
    const titleName = title.title || titleId;
    const target = { href: `#/titles/${encodeURIComponent(titleId)}` };
    this.titleScans.set(titleId, {
      titleId,
      titleName,
      startedAt: new Date().toISOString(),
    });
    try {
      try {
        this.recordEvent({
          kind: 'scan',
          source: 'library',
          eventType: 'title-scan-started',
          summary: `Rescanning title files: ${titleName}`,
          ok: true,
          target,
        });
      } catch {
        // Event history is diagnostic; never block a title rescan.
      }
      const files = await this.library.refreshTitle(id);
      const count = Number.isFinite(files) ? files : 0;
      try {
        this.recordEvent({
          kind: 'scan',
          source: 'library',
          eventType: 'title-scan-completed',
          summary: `Rescanned ${titleName} — ${count} file(s)`,
          ok: true,
          target,
        });
      } catch {
        // Event history is diagnostic; never fail a completed rescan over it.
      }
      return files;
    } catch (error) {
      try {
        const message = errorText(error);
        this.recordEvent({
          kind: 'scan',
          source: 'library',
          eventType: 'title-scan-failed',
          summary: `Title rescan failed: ${titleName} — ${message}`,
          ok: false,
          error: message,
          target,
        });
      } catch {
        // Event history is diagnostic; rethrow the original rescan error.
      }
      throw error;
    } finally {
      this.titleScans.delete(titleId);
      this.persistNow();
    }
  }

  queueTranslation(titleId, fileId, trackId, options = {}) {
    return this.library.queueTranslation(titleId, fileId, trackId, options);
  }

  queueContext(titleId, seasonNumber) {
    return this.library.queueContext(titleId, seasonNumber);
  }

  queueMissingTranslations(options = {}) {
    const titleId = options && typeof options.titleId === 'string' && options.titleId.trim()
      ? options.titleId.trim()
      : null;
    const monitoredOnly = Boolean(options && options.monitoredOnly === true);
    this.beginDeferredPersist();
    try {
      return this.library.queueMissingTranslations({ titleId, monitoredOnly });
    } finally {
      this.endDeferredPersist();
    }
  }

  queueSelectedTranslations(titleId, files) {
    this.beginDeferredPersist();
    try {
      return this.library.queueSelectedTranslations(titleId, files);
    } finally {
      this.endDeferredPersist();
    }
  }

  queueMismatchedTranslations(options = {}) {
    const titleId = options && typeof options.titleId === 'string' && options.titleId.trim()
      ? options.titleId.trim()
      : null;
    const fileId = options && typeof options.fileId === 'string' && options.fileId.trim()
      ? options.fileId.trim()
      : null;
    const monitoredOnly = Boolean(options && options.monitoredOnly === true);
    this.beginDeferredPersist();
    try {
      return this.library.queueMismatchedTranslations({ titleId, fileId, monitoredOnly });
    } finally {
      this.endDeferredPersist();
    }
  }

  saveContext(titleId, profile, seasonNumber) {
    this.library.saveContext(titleId, profile, seasonNumber);
    return this.titleView(titleId);
  }

  cancelJob(jobId) {
    const job = this.queue.cancel(jobId);
    if (!job) throw httpError(404, 'Job not found');
    this.persistNow();
    return { ok: true };
  }

  clearQueue() {
    const cleared = this.queue.clearAll({
      reason: 'Queue cleared by user',
      state: 'cancelled',
    });
    this.persistNow();
    return { ok: true, cleared };
  }

  clearHistory() {
    const history = Array.isArray(this.state.history) ? this.state.history : [];
    const events = Array.isArray(this.state.events) ? this.state.events : [];
    const removedJobs = history.length;
    const removedEvents = events.length;
    this.state.history = [];
    this.state.events = [];
    this.persistNow();
    return { ok: true, removedJobs, removedEvents };
  }

  requeueQueue() {
    const cleared = this.queue.clearAll({
      reason: 'Requeued for the current library monitor mode and language profile',
      state: 'skipped',
    });
    const summary = this.library.queueMissingTranslations({ monitoredOnly: true });
    for (const title of Object.values(this.state.titles)) {
      this.library.evaluateTitle(title, { kick: false, autoContextQueue: true });
    }
    this.persistNow();
    this.worker.kick();
    return { ok: true, cleared, ...summary };
  }
}

module.exports = {
  App,
  compactMetadataForPrompt,
  summarizeWebhook,
  trackLabel,
};

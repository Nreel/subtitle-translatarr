'use strict';

const fs = require('node:fs');
const path = require('node:path');

const LIVE_RESULTS_MAX = 4;
const LIVE_TEXT_MAX = 400;

function liveText(value) {
  const text = String(value ?? '').trim();
  return text.length > LIVE_TEXT_MAX ? `${text.slice(0, LIVE_TEXT_MAX - 1)}…` : text;
}

function liveCurrent(job) {
  const live = job && job.progress && job.progress.live;
  return live && typeof live === 'object' && !Array.isArray(live) ? live : {};
}

const {
  normalizeContextProfile,
  isContextEmpty,
  formatLLMContext,
  normalizeSeasonNumber,
  seasonKeyFor,
  seasonLabelFor,
  parseSeasonEpisode,
} = require('./context');
const { selectSourceTrack, hasTargetSubtitle } = require('./tracks');
const { runTranslation } = require('./pipeline');
const { toSourceCode, languageName, filenameCode } = require('./lang');
const { searchAllMetadata, fetchMetadata, mergeMetadata } = require('./metadata');
const {
  compactMetadataForPrompt,
  isBackendUnavailableError,
  errorText,
  normalizePath,
} = require('./util');

/**
 * Queue worker: resolves the first healthy backend from the priority list,
 * runs context-generation and translation jobs, reports per-item progress, and
 * keeps jobs queued when every backend is offline.
 */
class Worker {
  constructor({
    settings,
    state,
    queue,
    pool,
    loader,
    tools,
    logger = console,
    persistNow = () => {},
    fetchImpl = globalThis.fetch,
    library = null,
    notifyBazarr = () => {},
  }) {
    this.settings = settings;
    this.state = state;
    this.queue = queue;
    this.pool = pool;
    this.loader = loader;
    this.tools = tools;
    this.logger = logger;
    this.persistNow = persistNow;
    this.fetchImpl = fetchImpl;
    this.library = library;
    this.notifyBazarr = notifyBazarr;

    this.runningJobs = new Map();
    this.workerState = {
      waitingForBackend: false,
      lastError: null,
      currentJobId: null,
    };
    this.kickScheduled = false;
    this.pumping = false;
    this.retryTimer = null;
    this.retryAt = null;
    this.closed = false;
  }

  setLibrary(library) {
    this.library = library;
  }

  stopAll() {
    this.closed = true;
    this.clearRetry();
    for (const { controller } of this.runningJobs.values()) {
      try {
        controller.abort();
      } catch {
        // already aborted
      }
    }
  }

  kick() {
    if (this.closed || this.kickScheduled) return;
    this.kickScheduled = true;
    setImmediate(() => {
      this.kickScheduled = false;
      this.pump();
    });
  }

  scheduleRetry() {
    if (this.retryTimer || this.closed) return;
    const checkSeconds = this.settings.getQueueSettings().backendCheckSeconds;
    this.retryAt = Date.now() + checkSeconds * 1000;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.retryAt = null;
      if (this.closed) return;
      this.pool.invalidate();
      this.kick();
    }, checkSeconds * 1000);
    if (typeof this.retryTimer.unref === 'function') this.retryTimer.unref();
  }

  clearRetry() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.retryAt = null;
  }

  abortJob(jobId) {
    const running = this.runningJobs.get(jobId);
    if (!running) return;
    try {
      running.controller.abort();
    } catch {
      // ignore
    }
  }

  async pump() {
    if (this.closed || this.pumping) return;
    this.pumping = true;
    try {
      // LLM backends are serialized: one job and one request at a time.
      const limit = 1;
      while (!this.closed && this.runningJobs.size < limit) {
        const job = this.queue.pickNext({
          isTitleBlocked: (titleId) => this.queue.hasActiveContext(titleId),
        });
        if (!job) break;

        let resolved;
        try {
          resolved = await this.pool.resolve({ forContext: job.type === 'context' });
        } catch (error) {
          resolved = { ok: false, errors: [{ backendId: null, name: 'Backend', error: errorText(error) }] };
        }
        if (this.closed) break;
        if (!resolved || !resolved.ok) {
          const errors = Array.isArray(resolved?.errors) ? resolved.errors : [];
          const enabled = this.settings.getBackends().filter((backend) => backend.enabled !== false);
          const checkSeconds = this.settings.getQueueSettings().backendCheckSeconds;
          let message;
          if (enabled.length === 0) {
            message = 'No translation backend configured';
          } else if (errors.length > 0) {
            message = `No translation backend available (${errors.map((entry) => `${entry.name}: ${entry.error}`).join('; ')})`;
          } else {
            message = 'Waiting for translation backend health checks';
          }
          message = `${message} — checking again every ${checkSeconds}s`;
          this.workerState.waitingForBackend = true;
          this.workerState.lastError = message;
          this.queue.markAllWaiting(message);
          this.persistNow();
          this.scheduleRetry();
          break;
        }

        const backend = resolved.backend;
        const backendName = backend.name || backend.id;
        this.queue.start(job, { backendName });
        this.workerState.waitingForBackend = false;
        this.workerState.currentJobId = job.id;
        this.clearRetry();
        const controller = new AbortController();
        this.runningJobs.set(job.id, { job, controller, resolved });
        this.persistNow();
        this.processJob(job, resolved, controller)
          .catch((error) => {
            this.logger.error?.(`job ${job.id} crashed: ${errorText(error)}`);
          })
          .finally(() => {
            this.runningJobs.delete(job.id);
            if (this.workerState.currentJobId === job.id) {
              this.workerState.currentJobId = [...this.runningJobs.keys()][0] ?? null;
            }
            this.kick();
          });
      }

      if (this.runningJobs.size === 0) {
        const hasQueued = this.queue.jobs().some((job) => job.state === 'queued' && !job.cancelRequested);
        if (!hasQueued) {
          this.workerState.waitingForBackend = false;
          this.workerState.currentJobId = null;
          this.clearRetry();
        }
      }
    } finally {
      this.pumping = false;
    }
  }

  settleCancelled(job) {
    const state = job.cancelState === 'skipped' ? 'skipped' : 'cancelled';
    const reason = job.cancelReason
      || (state === 'cancelled' ? 'Cancelled by user' : 'Skipped');
    this.queue.finish(job.id, {
      state,
      reason,
      progress: { phase: state, percent: null, message: reason },
    });
  }

  async processJob(job, resolved, controller) {
    const backend = resolved.backend;
    try {
      let outcome;
      if (job.type === 'context') {
        outcome = await this.runContextJob(job, resolved, controller);
      } else {
        outcome = await this.runTranslateJob(job, resolved, controller);
      }
      // A graceful shutdown/deploy interruption must leave the job as running
      // so StateStore.load puts it back into the queue on the next start.
      if (this.closed) return;
      if (controller.signal.aborted || job.cancelRequested) {
        this.settleCancelled(job);
        return;
      }
      if (outcome && outcome.skip) {
        const reason = outcome.reason || 'Skipped';
        this.queue.finish(job.id, {
          state: 'skipped',
          reason,
          progress: { phase: 'skipped', percent: null, message: reason },
        });
        return;
      }
      this.pool.markSuccess(backend.id);
      this.queue.finish(job.id, {
        state: 'done',
        outputPath: outcome?.outputPath ?? null,
        progress: {
          phase: 'done',
          percent: 100,
          message: job.type === 'context' ? 'Context generated' : 'Translation complete',
        },
      });
      this.workerState.lastError = null;
    } catch (error) {
      if (this.closed) return;
      if (controller.signal.aborted || job.cancelRequested || error?.cancelled) {
        this.settleCancelled(job);
        return;
      }
      if (error?.retryableBackend || isBackendUnavailableError(error)) {
        const message = errorText(error);
        this.pool.markFailure(backend.id, error);
        this.queue.requeue(job, {
          message: `Backend ${backend.name || backend.id} unavailable: ${message}`,
          backendName: backend.name || backend.id,
        });
        this.workerState.lastError = `${backend.name || backend.id}: ${message}`;
        this.workerState.waitingForBackend = true;
        this.persistNow();
        this.kick();
        return;
      }
      const message = errorText(error);
      this.queue.finish(job.id, {
        state: 'failed',
        error: message,
        progress: { phase: 'failed', percent: null, message },
      });
      this.workerState.lastError = message;
    }
  }

  cancellationError() {
    const error = new Error('cancelled');
    error.cancelled = true;
    return error;
  }

  /** Fire-and-forget Bazarr scan notification; failures never fail the job. */
  triggerBazarrScan(title) {
    if (typeof this.notifyBazarr !== 'function') return;
    try {
      const result = this.notifyBazarr(title);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (error) {
      this.logger.warn?.(`Bazarr scan notification failed: ${errorText(error)}`);
    }
  }

  async runContextJob(job, resolved, controller) {
    const title = this.state.titles[job.titleId];
    if (!title) return { skip: true, reason: 'Title no longer exists' };
    const profile = this.settings.getLanguageProfile();
    const targetLang = profile.targetLang;
    if (!targetLang) throw new Error('No target language configured');
    const { signal } = controller;
    const backend = resolved.backend;
    const client = resolved.client;
    const seasonNumber = title.kind === 'movie' ? null : normalizeSeasonNumber(job.seasonNumber);
    const seasonLabel = title.kind === 'movie'
      ? seasonLabelFor(null, title.kind)
      : (job.seasonLabel || seasonLabelFor(seasonNumber, title.kind));

    this.queue.setProgress(job, {
      phase: 'preparing',
      percent: 5,
      message: `Collecting subtitle samples (${seasonLabel})`,
    });

    const sourceTracks = this.library.sampleTracksForSeason(title, profile, seasonNumber);
    let lines = [];
    if (sourceTracks.length > 0) {
      try {
        lines = await this.loader.sampleLines(sourceTracks, { signal });
      } catch (error) {
        if (signal.aborted) throw this.cancellationError();
        lines = [];
      }
    }
    if (signal.aborted) throw this.cancellationError();

    // Metadata is best-effort; context still generates from subtitles alone.
    let metadata = null;
    let metadataSummary = null;
    this.queue.setProgress(job, {
      phase: 'metadata',
      percent: 15,
      message: 'Fetching title metadata',
    });
    const providerIds = this.settings.getMetadataProviders();
    if (providerIds.length > 0 && title.title) {
      try {
        const credentialsByProvider = {};
        for (const providerId of providerIds) {
          credentialsByProvider[providerId] = this.settings.getMetadataCredentials(providerId);
        }
        const kind = title.kind === 'movie' ? 'movie' : 'series';
        const outcome = await searchAllMetadata({
          providerIds,
          query: title.title,
          year: Number.isFinite(title.year) ? title.year : null,
          kind,
          credentialsByProvider,
          fetchImpl: typeof this.fetchImpl === 'function' ? this.fetchImpl : undefined,
          signal,
        });
        const results = Array.isArray(outcome?.results) ? outcome.results : [];
        if (results.length > 0) {
          const best = results.find((result) => (
            Number.isFinite(title.year) && Number.isFinite(result.year)
            && Math.abs(result.year - title.year) <= 1
          )) ?? results[0];
          const fetched = await fetchMetadata({
            providerId: best.providerId,
            id: best.id,
            kind,
            season: kind === 'series' ? seasonNumber : null,
            episode: null,
            credentials: credentialsByProvider[best.providerId] || {},
            fetchImpl: typeof this.fetchImpl === 'function' ? this.fetchImpl : undefined,
            signal,
          });
          metadata = mergeMetadata([fetched]);
          metadataSummary = {
            providerId: metadata.providerId ?? 'combined',
            providerName: metadata.providerName ?? 'combined',
            title: metadata.title ?? title.title,
            year: metadata.year ?? null,
            kind: metadata.kind ?? title.kind,
            seasonNumber,
            seasonLabel,
            url: metadata.url ?? null,
            sources: Array.isArray(metadata.sources) ? metadata.sources.slice(0, 5) : [],
            characters: Array.isArray(metadata.characters) ? metadata.characters.length : 0,
          };
        }
      } catch (error) {
        if (signal.aborted || errorText(error) === 'cancelled') throw this.cancellationError();
        metadata = null;
        metadataSummary = null;
      }
    }

    if (signal.aborted) throw this.cancellationError();

    const sourceCode = sourceTracks.map((track) => track.language?.code).find(Boolean);
    const sourceLang = sourceCode ? toSourceCode(sourceCode) : null;
    this.queue.setProgress(job, {
      phase: 'model',
      percent: 35,
      message: `Generating ${seasonLabel} context with ${backend.name || backend.id}`,
      backendName: backend.name || backend.id,
    });

    let errorBox = null;
    const originalGenerate = client.generateContext.bind(client);
    client.generateContext = async (options) => {
      try {
        return await originalGenerate(options);
      } catch (error) {
        errorBox = error;
        throw error;
      }
    };

    const promptMetadata = compactMetadataForPrompt({
      ...(metadata && typeof metadata === 'object' ? metadata : {}),
      title: metadata?.title || title.title || '',
      originalTitle: metadata?.originalTitle || title.originalTitle || '',
      year: metadata?.year ?? title.year ?? null,
      kind: metadata?.kind || title.kind || '',
      seasonNumber: title.kind === 'movie' ? null : seasonNumber,
      seasonLabel: title.kind === 'movie' ? null : seasonLabel,
    });

    let draft;
    try {
      draft = await client.generateContext({
        texts: lines,
        targetLang,
        targetName: languageName(targetLang) || targetLang,
        sourceLang,
        sourceName: sourceLang ? languageName(sourceLang) : null,
        metadata: promptMetadata,
        signal,
      });
    } catch (error) {
      if (errorBox && isBackendUnavailableError(errorBox)) {
        const wrapped = new Error(errorText(error));
        wrapped.retryableBackend = true;
        wrapped.cause = error;
        throw wrapped;
      }
      throw error;
    }

    if (signal.aborted) throw this.cancellationError();
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
      throw new Error('The model did not return a usable context draft');
    }

    const now = new Date().toISOString();
    const normalized = normalizeContextProfile({ ...draft, targetLang, updatedAt: now });
    if (isContextEmpty(normalized)) throw new Error('The model returned an empty context draft');
    if (!title.contexts || typeof title.contexts !== 'object' || Array.isArray(title.contexts)) {
      title.contexts = {};
    }
    title.contexts[seasonKeyFor(seasonNumber)] = {
      profile: normalized,
      updatedAt: now,
      generatedAt: now,
      metadata: metadataSummary,
    };
    title.updatedAt = now;
    this.persistNow();
    this.queue.setProgress(job, {
      phase: 'done',
      percent: 100,
      message: `${seasonLabel} context generated`,
    });
    return { outputPath: null };
  }

  async runTranslateJob(job, resolved, controller) {
    const title = this.state.titles[job.titleId];
    if (!title) return { skip: true, reason: 'Title no longer exists' };
    const file = Object.values(title.files || {}).find((entry) => entry.path === job.filePath);
    if (!file) return { skip: true, reason: 'File is no longer part of the library' };
    const profile = this.settings.getLanguageProfile();
    const targetLang = profile.targetLang;
    if (!targetLang) throw new Error('No target language configured');

    if (!file.exists) {
      await this.library.reprobeFile(file);
      if (!file.exists) return { skip: true, reason: 'Media file is missing on disk' };
    }
    if (hasTargetSubtitle(file.tracks, targetLang) || this.library.hasTargetSidecarOnDisk(file.path, targetLang)) {
      await this.library.reprobeFile(file);
      file.hasTargetSub = true;
      file.selectedTrackId = null;
      file.selectedSource = null;
      file.selectionReason = 'target-subtitle-present';
      this.persistNow();
      return { skip: true, reason: 'Target-language subtitle is already present' };
    }

    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    let track = job.trackId ? tracks.find((entry) => entry.id === job.trackId && entry.translatable) : null;
    if (!track && !job.manual) {
      const choice = selectSourceTrack(tracks, profile);
      if (choice.action === 'translate') track = choice.track;
    }
    if (!track) return { skip: true, reason: 'Source subtitle track is no longer available' };

    const outputSettings = this.settings.getOutputSettings();
    const format = ['ass', 'srt'].includes(outputSettings.format) ? outputSettings.format : 'ass';
    const expectedOutputPath = normalizePath(path.join(
      path.dirname(file.path),
      `${path.basename(file.path, path.extname(file.path))}.${filenameCode(targetLang)}.${format}`,
    ));
    const seasonNumber = this.library?.seasonNumberForFile
      ? this.library.seasonNumberForFile(title, file)
      : (title.kind === 'movie'
        ? null
        : (normalizeSeasonNumber(file.seasonNumber)
          ?? parseSeasonEpisode(file.relativePath, file.path).seasonNumber));
    const resolvedSeasonLabel = seasonLabelFor(seasonNumber, title.kind);
    if (job.seasonNumber !== seasonNumber || job.seasonLabel !== resolvedSeasonLabel) {
      job.seasonNumber = seasonNumber;
      job.seasonLabel = resolvedSeasonLabel;
      this.queue.save();
    }
    const contextRecord = this.library?.contextForSeason
      ? this.library.contextForSeason(title, seasonNumber)
      : (title.contexts?.[seasonKeyFor(seasonNumber)] ?? null);
    const contextProfile = normalizeContextProfile(contextRecord?.profile ?? null);
    const backend = resolved.backend;
    const client = resolved.client;
    const { signal } = controller;

    client.sequential = true;
    const llmContext = formatLLMContext(contextProfile);
    const historyLines = Number.isFinite(client.historyLines) ? client.historyLines : 12;
    const historyEstimate = client.contextMode === 'window' && historyLines > 0
      ? Array.from({ length: historyLines }, () => ({ source: 'x'.repeat(320), target: 'x'.repeat(320) }))
      : [];
    let batchBytes = null;
    let batchLines = null;
    if (typeof client.batchLimits === 'function') {
      const limits = client.batchLimits({ context: llmContext, history: historyEstimate });
      batchBytes = limits.bytes;
      batchLines = limits.lines;
    }

    const backendName = backend.name || backend.id || 'OpenAI-compatible';
    const sourceCode = track.language?.code ? toSourceCode(track.language.code) : null;

    let translateError = null;
    const originalTranslate = client.translate.bind(client);
    client.translate = async (options) => {
      try {
        return await originalTranslate(options);
      } catch (error) {
        translateError = error;
        throw error;
      }
    };

    const emit = (event) => {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'line:start') {
        const live = liveCurrent(job);
        const results = Array.isArray(live.results) ? live.results : [];
        const from = Number.isFinite(event.from) ? event.from : null;
        const to = Number.isFinite(event.to) ? event.to : from;
        this.queue.setProgress(job, {
          live: {
            active: {
              from,
              to,
              total: Number.isFinite(event.totalLines) ? event.totalLines : null,
              count: Number.isFinite(event.count) ? event.count : null,
              source: liveText(event.source ?? ''),
            },
            results,
          },
        });
      } else if (event.type === 'lines:done') {
        const live = liveCurrent(job);
        const results = Array.isArray(live.results) ? live.results.slice() : [];
        const incoming = Array.isArray(event.results) ? event.results : [];
        for (const item of incoming) {
          if (!item || typeof item !== 'object') continue;
          results.push({
            line: Number.isFinite(item.line) ? item.line : null,
            source: liveText(item.source ?? ''),
            target: liveText(item.target ?? ''),
          });
        }
        this.queue.setProgress(job, {
          live: { active: null, results: results.slice(-LIVE_RESULTS_MAX) },
        });
      } else if (event.type === 'translate' && Number.isFinite(event.done) && Number.isFinite(event.total)) {
        const percent = event.total > 0
          ? Math.min(99, Math.max(0, Math.floor((event.done / event.total) * 100)))
          : null;
        this.queue.setProgress(job, {
          phase: 'translating',
          percent,
          done: event.done,
          total: event.total,
          message: `Translating ${event.done}/${event.total} characters`,
          backendName,
        });
      } else if (event.type === 'state') {
        const stateText = String(event.state ?? 'Working');
        this.queue.setProgress(job, {
          phase: /translating/i.test(stateText) ? 'translating' : 'working',
          message: stateText,
          backendName,
        });
      }
    };

    this.queue.setProgress(job, {
      phase: 'translating',
      percent: 0,
      message: 'Preparing subtitle translation',
      backendName,
    });

    let result;
    try {
      result = await runTranslation({
        jobs: [{ track, sourceLang: sourceCode }],
        targetLang,
        contextProfile,
        fileContextProfiles: null,
        outputMode: 'sidecar',
        outputFolder: null,
        format,
        scan: this.loader,
        client,
        tools: this.tools,
        concurrency: 1,
        batchBytes,
        batchLines,
        historyLines,
        engineLabel: backendName,
        signal,
        emit,
      });
    } catch (error) {
      if (translateError && isBackendUnavailableError(translateError)) {
        const wrapped = new Error(errorText(error));
        wrapped.retryableBackend = true;
        wrapped.cause = error;
        throw wrapped;
      }
      throw error;
    }

    if (signal.aborted || result?.cancelled) throw this.cancellationError();

    if (Array.isArray(result?.results) && result.results.length > 0) {
      const outputPath = result.results[0].target;
      // If a target-language sidecar appeared while we were translating, the
      // pipeline picked a suffixed name; drop our duplicate and treat as done.
      if (normalizePath(outputPath) !== expectedOutputPath) {
        try {
          fs.rmSync(outputPath, { force: true });
        } catch {
          // best-effort cleanup
        }
        await this.library.reprobeFile(file);
        file.hasTargetSub = hasTargetSubtitle(file.tracks, targetLang)
          || this.library.hasTargetSidecarOnDisk(file.path, targetLang);
        file.selectedTrackId = null;
        file.selectedSource = null;
        file.selectionReason = 'target-subtitle-present';
        this.persistNow();
        return { skip: true, reason: 'Target-language subtitle is already present' };
      }
      await this.library.reprobeFile(file);
      file.hasTargetSub = true;
      file.selectedTrackId = null;
      file.selectedSource = null;
      file.selectionReason = 'target-subtitle-present';
      title.updatedAt = new Date().toISOString();
      if (Array.isArray(result.warnings) && result.warnings.length > 0) {
        this.logger.warn?.(
          `translation warnings for ${job.episodeLabel || path.basename(file.path)}: `
          + result.warnings.map((warning) => warning.message).join('; '),
        );
      }
      this.persistNow();
      this.queue.setProgress(job, {
        phase: 'done',
        percent: 100,
        message: 'Translation complete',
      });
      this.triggerBazarrScan(title);
      return { outputPath };
    }

    const errorMessage = result?.errors?.[0]?.message
      || translateError?.message
      || 'Translation produced no output';
    const error = new Error(errorMessage);
    if (translateError && isBackendUnavailableError(translateError)) {
      error.retryableBackend = true;
      error.cause = translateError;
    } else if (isBackendUnavailableError(new Error(errorMessage))) {
      error.retryableBackend = true;
    }
    throw error;
  }
}

module.exports = { Worker };

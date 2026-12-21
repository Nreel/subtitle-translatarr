'use strict';

const fs = require('node:fs');
const path = require('node:path');

function liveCurrent(job) {
  const live = job && job.progress && job.progress.live;
  return live && typeof live === 'object' && !Array.isArray(live) ? live : {};
}

/** Verify a written/recovered sidecar is readable, non-empty and contains cues. */
function validateSubtitleOutput(filePath) {
  if (!filePath) return { ok: false, reason: 'missing file path' };
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return { ok: false, reason: 'not a file' };
    if (stat.size === 0) return { ok: false, reason: 'empty file' };
    const ext = path.extname(filePath).slice(1).toLowerCase();
    const format = ext === 'ass' || ext === 'ssa' ? 'ass' : ext === 'vtt' ? 'vtt' : ext === 'srt' ? 'srt' : null;
    if (!format) return { ok: false, reason: 'unsupported subtitle format' };
    const text = fs.readFileSync(filePath, 'utf8');
    if (!text.trim()) return { ok: false, reason: 'empty file' };
    const parsed = subtitle.parse(text, format);
    if (!parsed || !Array.isArray(parsed.events) || parsed.events.length === 0) {
      return { ok: false, reason: 'no subtitle cues' };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: errorText(error) };
  }
}

function quarantineSuspiciousFile(filePath, logger) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  let destination = null;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = path.join(dir, `${base}.suspect-${Date.now()}-${attempt}.bak`);
    if (!fs.existsSync(candidate)) {
      destination = candidate;
      break;
    }
  }
  if (!destination) return { ok: false, error: 'no available quarantine filename' };
  try {
    fs.renameSync(filePath, destination);
    logger?.warn?.(`Quarantined suspicious subtitle ${base} as ${path.basename(destination)}`);
    return { ok: true, destination };
  } catch (error) {
    const message = errorText(error);
    logger?.warn?.(`Could not quarantine suspicious subtitle ${base}: ${message}`);
    return { ok: false, error: message };
  }
}

const {
  normalizeContextProfile,
  contextMatchesTargetLang,
  stripConflictingNoTranslate,
  isContextEmpty,
  normalizeSeasonNumber,
  seasonKeyFor,
  seasonLabelFor,
  parseSeasonEpisode,
} = require('./context');
const { selectSourceTrack, hasTargetSubtitle, trackLanguageCode, speechStream, voiceStream } = require('./tracks');
const { languageProfileKey } = require('./language-profile');
const { translationLimits } = require('./inspection');
const { runTranslation } = require('./pipeline');
const subtitle = require('./subtitle');
const { speakerKey, mapSpeakers, voiceMatches, speakerHints } = require('./speakers');
const { providerCast, episodeCast } = require('./episode-cast');
const { transcribe, speechPlan, vocabularyFor } = require('./transcription');
const { randomUUID, createHash } = require('node:crypto');
const { releaseGroup } = require('./audio-service');

const serviceKey = url => createHash('sha256').update(url || '').digest('hex');
const { analyzeAudio } = require('./audio-speakers');
const { cleanupMediaTempFiles } = require('./temp');
const { toSourceCode, languageName, filenameCode, detectLanguage, resolveSourceLanguage } = require('./lang');
const {
  VERIFICATION_DETECTOR_VERSION,
  normalizeDetectedLanguage,
  detectSubtitleLanguage,
  sampleLanguageText,
  evaluateLanguageMatch,
  combineVerificationStatuses,
  verificationSummary,
} = require('./language-check');
const { searchAllMetadata, fetchMetadata, mergeMetadata, contextSources } = require('./metadata');
const {
  compactMetadataForPrompt,
  isBackendUnavailableError,
  errorText,
  normalizePath,
  trackLabel,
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
    audioCache = null,
    speechModel = {},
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
    this.audioCache = audioCache;
    this.speechModel = speechModel;
    this.speech = new WeakMap();
    this.audioGroup = new Set();
    this.notifyBazarr = notifyBazarr;

    this.runningJobs = new Map();
    this.workerState = {
      waitingForBackend: false,
      lastError: null,
      currentJobId: null,
      recovery: null,
    };
    this.recoveryTimer = null;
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
    if (this.recoveryTimer) {
      clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
    }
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

  setRecoveryState(entry, { clearAfterMs = 0 } = {}) {
    if (this.recoveryTimer) {
      clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
    }
    if (!entry) {
      this.workerState.recovery = null;
      return;
    }
    this.workerState.recovery = {
      jobId: entry.jobId ?? null,
      stage: entry.stage || 'checking',
      jobType: entry.jobType || 'translate',
      titleName: entry.titleName || '',
      episodeLabel: entry.episodeLabel || null,
      message: entry.message || null,
      since: entry.since || new Date().toISOString(),
    };
    if (clearAfterMs > 0) {
      this.recoveryTimer = setTimeout(() => {
        this.recoveryTimer = null;
        this.workerState.recovery = null;
      }, clearAfterMs);
      if (typeof this.recoveryTimer.unref === 'function') this.recoveryTimer.unref();
    }
  }

  clearRecoveryState(jobId = null) {
    if (jobId && this.workerState.recovery?.jobId !== jobId) return;
    this.setRecoveryState(null);
  }

  markRecoveryRecovered(job, message) {
    this.setRecoveryState({
      jobId: job.id,
      stage: 'recovered',
      jobType: job.type,
      titleName: job.titleName,
      episodeLabel: job.episodeLabel || null,
      message,
    }, { clearAfterMs: 12_000 });
  }

  syncRecoveryState() {
    const recovery = this.workerState.recovery;
    if (!recovery || recovery.stage === 'recovered' || !recovery.jobId) return;
    if (this.queue.findActive(recovery.jobId)) return;
    const history = this.state.history.find((job) => job.id === recovery.jobId);
    if (history && history.state === 'done') {
      this.markRecoveryRecovered(history, 'App restarted — interrupted job finished after recheck');
    } else {
      this.clearRecoveryState(recovery.jobId);
    }
  }

  // Membership lasts through translation, not just through the audio passes.
  // Keep job references private to this worker. Restart rebuilds from the
  // durable queue and each stage independently checks its disk cache.
  pickStage(profile, isWaiting) {
    const audio = profile.audioSpeakers || profile.japaneseSpeech;
    const eligible = item => item.type === 'translate' && item.state === 'queued'
      && !item.cancelRequested && item.filePath && !isWaiting(item);
    const queued = this.state.queue;
    const next = waiting => this.queue.pickNext({
      isWaiting: waiting,
      isTitleBlocked: titleId => this.queue.hasActiveContext(titleId),
    });
    if (!audio) this.audioGroup.clear();
    if (audio) {
      const hadGroup = this.audioGroup.size > 0;
      for (const item of this.audioGroup) {
        if (!eligible(item) || item.audioRetryAt || !queued.includes(item)) this.audioGroup.delete(item);
      }
      if (!this.audioGroup.size) {
        // Even when every member failed or was removed, don't let a stream
        // of new audio requests keep older context/verification jobs waiting.
        if (hadGroup) {
          const first = next(isWaiting);
          if (first && first.type !== 'translate') return { job: first };
        }
        for (const item of queued) {
          if (!eligible(item)) continue;
          delete item.audioRetryAt;
          this.audioGroup.add(item);
          if (this.audioGroup.size === 4) break;
        }
      }
    }
    const candidates = audio ? [...this.audioGroup] : queued;
    const labels = candidates.find(item => eligible(item) && item.trackId && (audio || !item.recovery)
      && (profile.audioSpeakers || profile.identifySpeakers || item.identifySpeakers)
      && (item.preparedTrack !== item.trackId || (profile.audioSpeakers && item.audioMap?.trackId !== item.trackId)));
    if (labels) return { job: labels, prepare: true };
    if (profile.japaneseSpeech) {
      const speech = candidates.find(item => item.trackId && this.speech.get(item)?.trackId !== item.trackId);
      if (speech) return { job: speech, prepare: true, speech: true };
    }
    return { job: next(item => isWaiting(item) || (audio && !this.audioGroup.has(item))) };
  }

  groupFor(job, url) {
    if (!this.audioGroup.has(job)) return null;
    if (!this.speechGroup) {
      const id = randomUUID();
      this.speechGroup = { id, members: new Set(this.audioGroup), url, owner: job, register: () => {
        if (this.state.audioReservation?.id === id) return;
        this.state.audioReservation = { id, service: serviceKey(url), jobId: job.id };
        this.persistNow();
      } };
    }
    return this.speechGroup.members.has(job) ? this.speechGroup : null;
  }

  // A crash can leave a warm group even if every episode is now cached.
  recoverAudioReservation() {
    const saved = this.state.audioReservation;
    if (!saved || this.speechGroup) return;
    const { url, token } = this.settings.getAudioConnection();
    const owner = { id: saved.jobId };
    if (!url || !token || serviceKey(url) !== saved.service || !/^[a-f0-9-]{36}$/.test(saved.id)) {
      this.queue.emitQueueEvent(owner, 'speakers-restore-unconfirmed', {
        summary: 'Check GPU recovery on the previous audio service after restart',
        ok: false, error: 'The audio connection changed.',
      });
      delete this.state.audioReservation;
      this.persistNow();
      return;
    }
    this.speechGroup = { owner, url, members: new Set(),
      release: () => releaseGroup(saved.id, { Authorization: 'Bearer ' + token }, url) };
  }

  async pump() {
    if (this.closed || this.pumping) return;
    this.pumping = true;
    try {
      // LLM backends are serialized: one job and one request at a time.
      const limit = 1;
      while (!this.closed && this.runningJobs.size < limit) {
        // Local preparation may run while a context job waits for the PC.
        const profile = this.settings.getLanguageProfile();
        const isWaiting = (item) => (profile.audioSpeakers || profile.japaneseSpeech) && profile.audioOffline === 'wait'
          && item.audioRetryAt > Date.now();
        this.recoverAudioReservation();
        const { job, prepare, speech } = this.pickStage(profile, isWaiting);
        if (this.speechGroup && (!prepare || this.speechGroup.failed || !this.speechGroup.members.has(job)
            || this.settings.getAudioConnection().url !== this.speechGroup.url)) {
          const group = this.speechGroup;
          // A lost response must not pin the entire queue to a retired service.
          // Allow for both the polling lease (90s) and idle expiry (60s).
          const changed = this.settings.getAudioConnection().url !== group.url;
          if (group.failed && (changed || (!group.pending && Date.now() >= group.deadline))) {
            this.queue.emitQueueEvent(group.owner, 'speakers-restore-unconfirmed', {
              summary: 'Resuming the queue without confirmation from the previous audio service',
              ok: false, error: 'Check GPU memory and PolyStrata recovery on the previous audio service.',
            });
          } else if (group.release) {
            group.deadline ??= Date.now() + 150000;
            try {
              await group.release();
              this.queue.emitQueueEvent(group.owner, 'speakers-restored', {
                summary: 'Audio released. Translation can continue.', ok: true,
              });
            } catch (error) {
              group.pending = Boolean(error.pending);
              if (group.pending) group.deadline = Date.now() + 150000;
              if (!group.failed) this.queue.emitQueueEvent(group.owner, 'speakers-restore-waiting', {
                summary: 'Waiting for the audio service to release GPU memory', ok: false,
                error: 'Unable to confirm audio release. Check Inference Server and PolyStrata.',
              });
              group.failed = true;
              if (changed || Date.now() >= group.deadline) continue;
              this.scheduleRetry();
              return;
            }
          }
          this.speechGroup = null;
          if (this.state.audioReservation) {
            delete this.state.audioReservation;
            this.persistNow();
          }
          continue;
        }
        if (!job) {
          if (this.state.queue.some(isWaiting)) this.scheduleRetry();
          break;
        }

        const hadRecovery = Boolean(job.recovery);
        if (hadRecovery) {
          this.setRecoveryState({
            jobId: job.id,
            stage: 'checking',
            jobType: job.type,
            titleName: job.titleName,
            episodeLabel: job.episodeLabel || null,
            message: 'App restarted — rechecking the last completed step',
          });
        }
        let recovered = false;
        try {
          recovered = await this.recoverInterruptedJob(job);
        } catch (error) {
          const message = errorText(error);
          this.logger.warn?.(`job ${job.id} recovery check failed: ${message}`);
          this.queue.emitQueueEvent(job, 'warning', {
            summary: `Recovery check failed for ${this.queue.jobDescription(job)} — redoing job: ${message}`,
            ok: false,
            error: message,
          });
        }
        if (this.closed) break;
        if (recovered) continue;
        if (hadRecovery) {
          // Recheck interrupted output once, before the first preparation pass.
          if (prepare) delete job.recovery;
          this.setRecoveryState({
            jobId: job.id,
            stage: 'redoing',
            jobType: job.type,
            titleName: job.titleName,
            episodeLabel: job.episodeLabel || null,
            message: 'App restarted — last step incomplete or suspicious; redoing the job',
          });
        }

        const profileForJob = this.settings.getLanguageProfile();
        const verifyNeedsBackend = !prepare && (job.type !== 'verify' || profileForJob.sourceLangLlmConfirm === true);
        let resolved;
        if (verifyNeedsBackend) {
          try {
            resolved = await this.pool.resolve({ forContext: job.type === 'context' });
          } catch (error) {
            resolved = { ok: false, errors: [{ backendId: null, name: 'Backend', error: errorText(error) }] };
          }
        } else {
          resolved = { ok: true, prepare: Boolean(prepare), speech, backend: { id: null, name: 'App detection' }, client: null };
        }
        if (this.closed) break;
        if (job.state !== 'queued' || job.cancelRequested || !this.state.queue.includes(job)) continue;
        if (verifyNeedsBackend && (!resolved || !resolved.ok)) {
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

        const backend = resolved.backend || {};
        const backendName = backend.name || backend.id || null;
        this.queue.start(job, {
          backendName: verifyNeedsBackend ? backendName : null,
          message: job.type === 'verify' ? 'Checking target subtitle language' : 'Starting…',
        });
        this.workerState.waitingForBackend = false;
        this.workerState.currentJobId = job.id;
        this.clearRetry();
        const controller = new AbortController();
        this.runningJobs.set(job.id, { job, controller, resolved });
        this.persistNow();
        this.processJob(job, resolved, controller)
          .catch((error) => {
            const message = errorText(error);
            this.logger.error?.(`job ${job.id} crashed: ${message}`);
            try {
              if (this.queue.findActive(job.id)) {
                this.queue.finish(job.id, {
                  state: 'failed',
                  error: message,
                  progress: { phase: 'failed', percent: null, message },
                });
                return;
              }
            } catch {
              // Fall through to recording the crash event below.
            }
            this.queue.emitQueueEvent(job, 'failed', {
              summary: `Job crashed — ${this.queue.jobDescription(job)} — ${message}`,
              ok: false,
              error: message,
            });
          })
          .finally(() => {
            this.runningJobs.delete(job.id);
            if (job.state !== 'queued') this.speech.delete(job);
            if (this.workerState.currentJobId === job.id) {
              this.workerState.currentJobId = [...this.runningJobs.keys()][0] ?? null;
            }
            if (this.workerState.recovery?.jobId === job.id) {
              if (job.state === 'done') {
                this.markRecoveryRecovered(job, 'App restarted — interrupted job finished after recheck');
              } else if (job.state !== 'queued') {
                this.clearRecoveryState(job.id);
              }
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
    if (job.type === 'translate' && job.filePath) {
      cleanupMediaTempFiles(path.dirname(job.filePath));
    }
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
      if (resolved.speech) {
        outcome = await this.prepareSpeech(job, controller.signal);
      } else if (resolved.prepare) {
        outcome = await this.prepareSpeakers(job, controller.signal);
      } else if (job.type === 'context') {
        outcome = await this.runContextJob(job, resolved, controller);
      } else if (job.type === 'verify') {
        outcome = await this.runVerifyJob(job, resolved, controller);
      } else {
        outcome = await this.runTranslateJob(job, resolved, controller);
      }
      // A graceful shutdown/deploy interruption must leave the job as running
      // so StateStore.load puts it back into the queue on the next start.
      if (this.closed) return;
      // If the last step (output file or context write) already completed
      // before a cancel/abort raced in, finish the job instead of cancelling it
      // with untracked output on disk.
      if (outcome && (outcome.outputPath || outcome.committed)) {
        if (backend?.id) this.pool.markSuccess(backend.id);
        this.queue.finish(job.id, {
          state: 'done',
          outputPath: outcome.outputPath ?? null,
          warnings: Array.isArray(outcome.warnings) ? outcome.warnings : null,
          progress: {
            phase: 'done',
            percent: 100,
            message: outcome.recovered
              ? (job.type === 'context' ? 'Context recovered after restart' : 'Translation recovered after restart')
              : (job.type === 'context' ? 'Context generated' : 'Translation complete'),
          },
        });
        this.workerState.lastError = null;
        return;
      }
      if (controller.signal.aborted || job.cancelRequested) {
        this.settleCancelled(job);
        return;
      }
      if (outcome?.nextStep) {
        this.queue.requeue(job, { message: outcome.nextStep, nextStage: true });
        return;
      }
      if (job.type === 'verify' && outcome && outcome.verification) {
        this.queue.finish(job.id, {
          state: 'done',
          verification: outcome.verification,
          progress: {
            phase: 'done',
            percent: 100,
            message: `Target language check: ${outcome.verification.status}`,
          },
        });
        this.workerState.lastError = null;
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
      if (backend?.id) this.pool.markSuccess(backend.id);
      this.queue.finish(job.id, {
        state: 'done',
        outputPath: outcome?.outputPath ?? null,
        warnings: Array.isArray(outcome?.warnings) ? outcome.warnings : null,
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
        if (backend?.id) this.pool.markFailure(backend.id, error);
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

  markFileTargetPresent(file, title) {
    file.hasTargetSub = true;
    file.selectedTrackId = null;
    file.selectedSource = null;
    file.selectionReason = 'target-subtitle-present';
    if (title) title.updatedAt = new Date().toISOString();
  }

  /**
   * Re-check disk state after an interruption or before translating: clean
   * temp leftovers, reprobe if the media changed, validate target sidecars
   * (quarantining suspicious/corrupt ones so work is redone), and report
   * whether a completed target subtitle already exists.
   */
  async recheckFileOutput({ file, targetLang, job = null }) {
    cleanupMediaTempFiles(path.dirname(file.path));
    let stat = null;
    try {
      stat = fs.statSync(file.path);
    } catch {
      stat = null;
    }
    const changed = Boolean(stat) && (
      file.mtimeMs == null || file.size == null
      || Math.abs(Number(stat.mtimeMs) - Number(file.mtimeMs)) > 0.5
      || Number(stat.size) !== Number(file.size)
    );
    if (changed || !stat || file.tracks?.some(track => track.source === 'sidecar' && !fs.existsSync(track.path))) {
      await this.library.reprobeFile(file);
    }

    const sidecars = typeof this.library.findTargetSidecarsOnDisk === 'function'
      ? (this.library.findTargetSidecarsOnDisk(file.path, targetLang) || [])
      : (this.library.hasTargetSidecarOnDisk?.(file.path, targetLang) ? [null] : []);
    let validSidecar = null;
    let quarantined = false;
    for (const sidecarPath of sidecars) {
      if (!sidecarPath) {
        validSidecar = '';
        continue;
      }
      const check = validateSubtitleOutput(sidecarPath);
      if (check.ok) {
        if (!validSidecar) validSidecar = sidecarPath;
      } else {
        const base = path.basename(sidecarPath);
        const quarantine = quarantineSuspiciousFile(sidecarPath, this.logger);
        if (quarantine.ok) {
          quarantined = true;
          this.queue.emitQueueEvent(job, 'warning', {
            summary: `Quarantined suspicious subtitle ${base} as ${path.basename(quarantine.destination)} — it will be re-translated`,
          });
        } else {
          this.queue.emitQueueEvent(job, 'warning', {
            summary: `Could not quarantine suspicious subtitle ${base} — ${quarantine.error}`,
            ok: false,
            error: quarantine.error,
          });
        }
      }
    }
    if (quarantined) await this.library.reprobeFile(file);
    if (validSidecar !== null) {
      await this.library.reprobeFile(file);
      return { present: true, outputPath: validSidecar || file.path, source: 'sidecar' };
    }
    const languageProfile = this.settings.getLanguageProfile();
    if (hasTargetSubtitle(file.tracks, targetLang, {
      sourceLangMode: languageProfile.sourceLangMode,
      untaggedSubtitleMode: languageProfile.untaggedSubtitleMode,
    })) {
      return { present: true, outputPath: file.path, source: 'embedded' };
    }
    return { present: false, outputPath: null, source: null };
  }

  recoverContextOutput(job) {
    if (!job || !job.recovery) return false;
    const title = this.state.titles[job.titleId];
    if (!title) return false;
    const targetLang = this.settings.getLanguageProfile().targetLang;
    if (!targetLang) return false;
    const seasonNumber = title.kind === 'movie' ? null : normalizeSeasonNumber(job.seasonNumber);
    const record = title.contexts?.[seasonKeyFor(seasonNumber)];
    if (!record || typeof record !== 'object' || !record.profile) return false;
    const normalized = normalizeContextProfile(record.profile);
    if (isContextEmpty(normalized)) return false;
    if (normalized.targetLang
      && String(normalized.targetLang).toUpperCase() !== String(targetLang).toUpperCase()) {
      return false;
    }
    const generatedMs = Date.parse(record.generatedAt || record.updatedAt || '');
    const startedMs = Date.parse(job.recovery.startedAt || '');
    if (Number.isFinite(generatedMs) && Number.isFinite(startedMs) && generatedMs + 1000 < startedMs) {
      return false;
    }
    return true;
  }

  /** Before needing a backend, finish jobs whose last step already committed. */
  async recoverInterruptedJob(job) {
    if (!job || !job.recovery) return false;
    if (job.type === 'context') {
      if (!this.recoverContextOutput(job)) return false;
      this.persistNow();
      this.markRecoveryRecovered(job, 'App restarted — context was already committed');
      this.queue.finish(job.id, {
        state: 'done',
        progress: { phase: 'done', percent: 100, message: 'Recovered context after restart' },
      });
      return true;
    }
    if (job.type !== 'translate') return false;

    const title = this.state.titles[job.titleId];
    if (!title) {
      this.clearRecoveryState(job.id);
      this.queue.finish(job.id, {
        state: 'skipped',
        reason: 'Title no longer exists',
        progress: { phase: 'skipped', percent: null, message: 'Title no longer exists' },
      });
      return true;
    }
    const file = Object.values(title.files || {}).find((entry) => entry.path === job.filePath);
    if (!file) {
      this.clearRecoveryState(job.id);
      this.queue.finish(job.id, {
        state: 'skipped',
        reason: 'File is no longer part of the library',
        progress: { phase: 'skipped', percent: null, message: 'File is no longer part of the library' },
      });
      return true;
    }
    const targetLang = this.settings.getLanguageProfile().targetLang;
    if (!targetLang) return false;
    if (!file.exists) {
      await this.library.reprobeFile(file);
      if (!file.exists) {
        this.clearRecoveryState(job.id);
        this.queue.finish(job.id, {
          state: 'skipped',
          reason: 'Media file is missing on disk',
          progress: { phase: 'skipped', percent: null, message: 'Media file is missing on disk' },
        });
        return true;
      }
    }
    if (job.replaceTarget || job.replaceMismatch) return false;
    const found = await this.recheckFileOutput({ file, targetLang, job });
    if (!found.present) {
      this.persistNow();
      return false;
    }
    this.markFileTargetPresent(file, title);
    if (typeof this.library?.scheduleTargetVerification === 'function') {
      this.library.scheduleTargetVerification(title, file);
    }
    this.persistNow();
    this.triggerBazarrScan(title);
    this.markRecoveryRecovered(job, `App restarted — ${found.source === 'sidecar' ? 'sidecar' : 'embedded subtitle'} was already complete`);
    this.queue.finish(job.id, {
      state: 'done',
      outputPath: found.outputPath,
      progress: { phase: 'done', percent: 100, message: 'Recovered completed output after restart' },
    });
    return true;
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

    if (job.recovery && this.recoverContextOutput(job)) {
      return { outputPath: null, committed: true, recovered: true };
    }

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
          const details = [];
          for (const item of contextSources(results, title)) {
            try {
              details.push(await fetchMetadata({
                providerId: item.providerId, id: item.id, kind,
                season: kind === 'series' ? seasonNumber : null, episode: null,
                credentials: credentialsByProvider[item.providerId] || {},
                fetchImpl: typeof this.fetchImpl === 'function' ? this.fetchImpl : undefined, signal,
              }));
            } catch (error) {
              if (signal.aborted || errorText(error) === 'cancelled') throw this.cancellationError();
              // A secondary provider can still supply useful details.
            }
          }
          metadata = mergeMetadata(details);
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

    const tagSourceCode = sourceTracks.map((track) => track.language?.code).find(Boolean);
    const guessed = lines.length ? detectLanguage(lines) : null;
    const sourceCode = resolveSourceLanguage(profile.sourceLangMode, tagSourceCode, guessed);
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
    const normalized = stripConflictingNoTranslate({ ...draft, targetLang, updatedAt: now });
    // Only reconcile auto-generated profiles, using unambiguous metadata matches.
    for (const person of normalized.characters) {
      const source = person.source.toLowerCase();
      const matches = (metadata?.characters ?? []).filter((entry) =>
        [entry.name, entry.nativeName, ...(entry.aliases ?? [])].some((name) => name?.toLowerCase() === source));
      if (matches.length !== 1 || !matches[0].gender) continue;
      const gender = matches[0].gender.trim();
      const russian = { male: 'Мужской', female: 'Женский' };
      person.gender = (languageProfileKey(targetLang) === languageProfileKey('RU')
        && Object.hasOwn(russian, gender.toLowerCase()) ? russian[gender.toLowerCase()] : gender).slice(0, 60);
    }
    if (isContextEmpty(normalized)) throw new Error('The model returned an empty context draft');
    if (!title.contexts || typeof title.contexts !== 'object' || Array.isArray(title.contexts)) {
      title.contexts = {};
    }
    title.contexts[seasonKeyFor(seasonNumber)] = {
      profile: normalized,
      updatedAt: now,
      generatedAt: now,
      metadata: metadataSummary,
      castIndex: providerCast(metadata?.characters),
    };
    title.updatedAt = now;
    this.persistNow();
    this.queue.setProgress(job, {
      phase: 'done',
      percent: 100,
      message: `${seasonLabel} context generated`,
    });
    return { outputPath: null, committed: true };
  }

  /**
   * Move sidecar tracks that verification found in another language aside
   * (`.mismatch-*.bak`) before a replacement translation is committed, so the
   * old file is preserved but no longer competes with the new target subtitle.
   */
  quarantineMismatchedTargetSidecars(file, keepPath = null) {
    const verification = file?.targetVerification;
    if (!verification || !Array.isArray(verification.tracks)) return [];
    const mismatchedIds = new Set(
      verification.tracks
        .filter((entry) => entry && entry.status === 'mismatch' && entry.trackId)
        .map((entry) => entry.trackId),
    );
    if (mismatchedIds.size === 0) return [];
    const moved = [];
    const keep = keepPath ? normalizePath(keepPath) : null;
    for (const track of Array.isArray(file.tracks) ? file.tracks : []) {
      if (!track || !mismatchedIds.has(track.id)) continue;
      if (track.source !== 'sidecar' || !track.path) continue;
      if (keep && normalizePath(track.path) === keep) continue;
      if (!fs.existsSync(track.path)) continue;
      const base = path.basename(track.path);
      let destination = null;
      const stamp = Date.now();
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const suffix = attempt === 0 ? '' : `-${attempt}`;
        const candidate = `${track.path}.mismatch-${stamp}${suffix}.bak`;
        if (!fs.existsSync(candidate)) {
          destination = candidate;
          break;
        }
      }
      if (!destination) continue;
      try {
        fs.renameSync(track.path, destination);
        moved.push(`Moved mismatched target subtitle ${base} aside as ${path.basename(destination)}`);
      } catch (error) {
        this.logger?.warn?.(`Could not move mismatched subtitle ${base}: ${errorText(error)}`);
      }
    }
    return moved;
  }

  /**
   * Move existing target-language sidecars aside before a forced replacement
   * translation is committed, so nothing is overwritten or deleted. The newly
   * written output sidecar is kept in place.
   */
  backupReplacedTargetSidecars(file, targetLang, keepPath = null) {
    const profile = this.settings.getLanguageProfile();
    const targetKey = languageProfileKey(String(targetLang ?? '').trim());
    const sidecars = typeof this.library?.findTargetSidecarsOnDisk === 'function'
      ? (this.library.findTargetSidecarsOnDisk(file.path, targetLang) || [])
      : [];
    const paths = [];
    const seen = new Set();
    const addPath = (candidate) => {
      if (!candidate) return;
      const normalized = normalizePath(candidate);
      if (seen.has(normalized)) return;
      seen.add(normalized);
      paths.push(candidate);
    };
    for (const sidecarPath of sidecars) addPath(sidecarPath);
    for (const track of Array.isArray(file?.tracks) ? file.tracks : []) {
      if (!track || track.source !== 'sidecar' || !track.path) continue;
      const code = trackLanguageCode(track, profile.sourceLangMode, {
        untaggedSubtitleMode: profile.untaggedSubtitleMode,
      });
      if (!code || !targetKey || languageProfileKey(code) !== targetKey) continue;
      addPath(track.path);
    }
    const keep = keepPath ? normalizePath(keepPath) : null;
    const stamp = Date.now();
    const warnings = [];
    for (const sidecarPath of paths) {
      if (keep && normalizePath(sidecarPath) === keep) continue;
      if (!fs.existsSync(sidecarPath)) continue;
      const base = path.basename(sidecarPath);
      let destination = null;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const suffix = attempt === 0 ? '' : `-${attempt + 1}`;
        const candidate = `${sidecarPath}.replaced-${stamp}${suffix}.bak`;
        if (!fs.existsSync(candidate)) {
          destination = candidate;
          break;
        }
      }
      if (!destination) {
        warnings.push(`Could not move previous target subtitle ${base}: no available backup filename`);
        continue;
      }
      try {
        fs.renameSync(sidecarPath, destination);
        warnings.push(`Moved previous target subtitle ${base} aside as ${path.basename(destination)}`);
      } catch (error) {
        warnings.push(`Could not move previous target subtitle ${base}: ${errorText(error)}`);
      }
    }
    return warnings;
  }

  async runVerifyJob(job, resolved, controller) {
    const title = this.state.titles[job.titleId];
    if (!title) return { skip: true, reason: 'Title no longer exists' };
    let file = Object.values(title.files || {}).find((entry) => entry.path === job.filePath);
    if (!file) return { skip: true, reason: 'File is no longer part of the library' };
    const profile = this.settings.getLanguageProfile();
    const targetLang = profile.targetLang;
    if (!targetLang) return { skip: true, reason: 'No target language configured' };
    if (!profile.verifyTargetSubtitles) return { skip: true, reason: 'Target subtitle verification is disabled' };
    if (!file.exists || file.scanned === false) {
      return { skip: true, reason: 'Target subtitle is not available for verification' };
    }
    if (typeof this.library?.isFileEligibleForVerification === 'function'
      && !this.library.isFileEligibleForVerification(title, file, profile)) {
      return { skip: true, reason: 'File is outside the target verification scope' };
    }
    if (!this.library || typeof this.library.targetTracksForFile !== 'function') {
      return { skip: true, reason: 'Target verification unavailable' };
    }
    const targetTracks = this.library.targetTracksForFile(file, profile);
    if (targetTracks.length === 0) {
      return { skip: true, reason: 'No target-language subtitle track to verify' };
    }
    const { signal } = controller;
    const useLlm = profile.sourceLangLlmConfirm === true;
    const client = resolved?.client ?? null;
    const backendName = resolved?.backend?.name || resolved?.backend?.id || 'LLM';
    const expectedCode = toSourceCode(targetLang);
    const expected = { code: expectedCode, name: languageName(expectedCode) };
    const signature = typeof this.library.targetVerificationSignature === 'function'
      ? this.library.targetVerificationSignature(file, profile)
      : '';
    const trackResults = [];
    let tokensUsed = 0;

    for (let index = 0; index < targetTracks.length; index += 1) {
      if (signal.aborted) throw this.cancellationError();
      const track = targetTracks[index];
      const label = trackLabel(track);
      this.queue.setProgress(job, {
        phase: 'verifying',
        percent: Math.floor((index / targetTracks.length) * 100),
        done: index,
        total: targetTracks.length,
        message: `${useLlm ? `Checking target language with ${backendName}` : 'Checking target language'} (${index + 1}/${targetTracks.length}) — ${label}`,
        backendName: useLlm ? backendName : null,
      });

      let preview = null;
      let trackError = null;
      try {
        preview = await this.loader.previewTrack(track, {
          previewLines: 200,
          timeoutMs: 15_000,
          maxChars: 200_000,
          signal,
        });
      } catch (error) {
        if (signal.aborted || isCancelledError(error, signal)) throw this.cancellationError();
        trackError = errorText(error);
      }
      if (signal.aborted) throw this.cancellationError();

      const lines = Array.isArray(preview?.preview) ? preview.preview : [];
      let appDetected = null;
      let llmAttempted = false;
      let llmDetected = null;
      let llmError = null;
      if (!trackError && lines.length === 0) trackError = 'no readable subtitle lines';

      if (!trackError) {
        appDetected = detectSubtitleLanguage(lines.slice(0, 150))
          || normalizeDetectedLanguage(preview?.guess);
        if (useLlm) {
          const sample = sampleLanguageText(lines);
          if (client && typeof client.detectLanguage === 'function' && sample.length > 0) {
            llmAttempted = true;
            const tag = track.language?.tag ?? track.languageTag ?? null;
            try {
              const detected = await client.detectLanguage({
                texts: sample,
                tag,
                tagLabel: tag,
                prompt: profile.sourceLangLlmPrompt || '',
                signal,
              });
              if (signal.aborted) throw this.cancellationError();
              if (detected && (detected.code || detected.lmCode || detected.language)) {
                llmDetected = normalizeDetectedLanguage({
                  code: detected.code || detected.lmCode || detected.language,
                  name: detected.name || detected.language_name,
                });
              }
              if (Number.isFinite(detected?.tokens)) tokensUsed += detected.tokens;
            } catch (error) {
              if (signal.aborted || isCancelledError(error, signal)) throw this.cancellationError();
              const message = error?.message || String(error);
              const wrapped = new Error(`Target language verification failed: ${message}`);
              wrapped.cause = error;
              if (error?.retryable === true
                || error?.retryableBackend === true
                || isBackendUnavailableError(error)) {
                wrapped.retryableBackend = true;
              }
              throw wrapped;
            }
          } else {
            llmError = 'LLM detection unavailable; used app detection';
          }
        }
      }

      const match = trackError
        ? { status: 'unknown', detected: null, detectedBy: null, disagreement: false, llmFailed: false }
        : evaluateLanguageMatch({
          expectedLang: targetLang,
          appDetected,
          llmAttempted,
          llmDetected,
        });
      trackResults.push({
        trackId: track.id,
        trackLabel: label,
        source: track.source,
        fileName: track.fileName ?? null,
        statedLanguage: track.language?.code || track.languageTag || null,
        expected: { ...expected },
        appDetected: appDetected ? { ...appDetected } : null,
        llmAttempted,
        llmDetected: llmDetected ? { ...llmDetected } : null,
        llmFailed: Boolean(match.llmFailed || (useLlm && !llmAttempted && llmError)),
        llmError: llmError || null,
        detected: match.detected ? { ...match.detected } : null,
        detectedBy: match.detectedBy,
        disagreement: Boolean(match.disagreement),
        status: trackError ? 'unknown' : match.status,
        error: trackError || null,
      });
    }

    if (signal.aborted) throw this.cancellationError();
    const status = combineVerificationStatuses(trackResults.map((entry) => entry.status));

    // Re-resolve the current title/file after media reads and LLM waits so a
    // concurrent Arr sync or rescan cannot leave verification on an orphan.
    const currentTitle = this.state.titles[job.titleId] || title;
    const currentFile = Object.values(currentTitle.files || {}).find((entry) => entry.path === job.filePath);
    if (!currentFile) return { skip: true, reason: 'File is no longer part of the library' };
    const currentProfile = this.settings.getLanguageProfile();
    if (!currentProfile.verifyTargetSubtitles) {
      return { skip: true, reason: 'Target subtitle verification is disabled' };
    }
    if (typeof this.library.isFileEligibleForVerification === 'function'
      && !this.library.isFileEligibleForVerification(currentTitle, currentFile, currentProfile)) {
      return { skip: true, reason: 'File is outside the target verification scope' };
    }
    const currentSignature = typeof this.library.targetVerificationSignature === 'function'
      ? this.library.targetVerificationSignature(currentFile, currentProfile)
      : signature;
    if (currentSignature !== signature) {
      // Scheduling a duplicate here would find this still-running job.
      if (!job.verificationRetried) {
        job.verificationRetried = true;
        return { nextStep: 'Target subtitle changed. Checking the updated track' };
      }
      return { skip: true, reason: 'Target subtitle changed again during language verification' };
    }

    const checkedAt = new Date().toISOString();
    const verification = {
      signature,
      detectorVersion: VERIFICATION_DETECTOR_VERSION,
      targetLang: expectedCode,
      targetName: expected.name,
      mode: useLlm ? 'llm' : 'app',
      status,
      checkedAt,
      summary: null,
      tracks: trackResults,
      tokensUsed,
    };
    verification.summary = verificationSummary(status, targetLang, trackResults);
    currentFile.targetVerification = verification;
    currentTitle.updatedAt = checkedAt;
    this.persistNow();
    this.queue.setProgress(job, {
      phase: 'done',
      percent: 100,
      done: trackResults.length,
      total: trackResults.length,
      message: verification.summary,
      backendName: useLlm ? backendName : null,
    });
    return { verification };
  }

  speakerProgress(job, stage, message, backendName = null, error = null, done = 0, total = null) {
    this.queue.setProgress(job, {
      phase: 'speakers', message, backendName, done, total,
      step: stage === 'progress' ? job.progress?.step
        : stage.startsWith('speech-') ? 'Speech recognition'
        : stage.startsWith('audio-') ? 'Voice matching'
        : ['preparing', 'prepared'].includes(stage) ? 'Subtitle labels' : 'Speakers and listeners',
      percent: total ? Math.round(done * 100 / total) : null,
    });
    // Batch counters belong to the live job. Keep audio milestones and errors in History.
    if (stage === 'progress' && !error && !/^(Reusing|Using .*only)/.test(message)) return;
    this.queue.emitQueueEvent(job, 'speakers-' + stage, {
      summary: message + ' — ' + this.queue.jobDescription(job), ok: !error, error,
    });
  }

  async prepareSpeech(job, signal) {
    delete job.audioRetryAt;
    const title = this.state.titles[job.titleId];
    const file = Object.values(title?.files ?? {}).find(entry => entry.path === job.filePath);
    if (!file) return { skip: true, reason: 'File is no longer part of the library' };
    const profile = this.settings.getLanguageProfile();
    const connection = this.settings.getAudioConnection();
    const report = (stage, message, error = null, percent = null) =>
      this.speakerProgress(job, stage, message, this.speechModel?.model || 'Qwen3-ASR-1.7B', error, percent ?? 0, percent == null ? null : 100);
    const finish = (data = {}) => {
      this.speech.set(job, { trackId: job.trackId, ...data });
      return { nextStep: 'Waiting for translation' };
    };
    let canRetry = false;
    report('speech-started', job.refreshAudio ? 'Preparing a new transcript' : 'Checking speech and saved transcript');
    try {
      if (!file.tracks?.some(track => track.audioStreams)) await this.library.reprobeFile(file);
      if (profile.preferMatchingAudio && !job.manual && !job.replaceMismatch && file.tracks?.length) {
        const choice = selectSourceTrack(file.tracks, profile, { ignoreTargetSubtitle: true });
        if (choice.track && choice.track.id !== job.trackId) {
          job.trackId = file.selectedTrackId = choice.track.id;
          job.trackLabel = trackLabel(choice.track);
          delete job.speakerMap;
          delete job.audioMap;
        }
      }
      const track = file.tracks?.find(entry => entry.id === job.trackId);
      const stream = speechStream(track, profile);
      if (!stream) {
        report('speech-skipped', 'No supported audio track for speech recognition. Using subtitles');
        return finish();
      }
      const { subtitle: source } = await this.loader.loadTrack(track, { signal });
      const { windows, indices } = speechPlan(source.events);
      if (!windows.length) {
        report('speech-skipped', 'No clear dialogue windows. Using subtitles');
        return finish();
      }
      const season = this.library.seasonNumberForFile(title, file);
      const language = languageProfileKey(stream.code).toLowerCase();
      const vocabulary = language === 'ja' ? vocabularyFor(this.library.contextForSeason(title, season)?.profile, this.speechModel.model) : [];
      canRetry = true;
      const mediaKey = await this.audioCache.key(file.path, stream.index, connection.url);
      let lastStage;
      const rows = await transcribe({ video: file.path, index: stream.index, tools: this.tools,
        ...connection, ...this.speechModel, language, windows, vocabulary, cache: this.audioCache, refresh: job.refreshAudio, signal, episode: file,
        group: this.groupFor(job, connection.url),
        progress: (message, percent) => {
          if (percent == null && lastStage === message) return;
          lastStage = message;
          report('progress', message, null, percent);
        } });
      const byEvent = {};
      rows.forEach(({ text }, i) => {
        if (text.trim()) byEvent[indices[i]] = text.trim();
      });
      report('speech-done', language.toUpperCase() + ' speech available for ' + Object.keys(byEvent).length +
        ' of ' + source.events.length + ' subtitle cues');
      return finish({ key: speakerKey(track.id, subtitle.toUnits(source), [], source.events),
        byEvent, language, mediaKey, index: stream.index });
    } catch (error) {
      if (signal.aborted) throw error;
      const wait = canRetry && !error.permanent && profile.audioOffline === 'wait';
      const message = wait ? 'Waiting to retry speech recognition' : 'Speech recognition unavailable. Using subtitles';
      report(wait ? 'speech-waiting' : 'speech-fallback', message, errorText(error));
      if (!wait) return finish();
      job.audioRetryAt = Date.now() + this.settings.getQueueSettings().backendCheckSeconds * 1000;
      return { nextStep: message };
    }
  }

  async prepareSpeakers(job, signal) {
    const title = this.state.titles[job.titleId];
    const file = Object.values(title?.files ?? {}).find((entry) => entry.path === job.filePath);
    const profile = this.settings.getLanguageProfile();
    delete job.audioRetryAt;
    if (profile.audioSpeakers && file && !file.tracks?.some((entry) => entry.audioStreams)) {
      await this.library.reprobeFile(file);
      if (!job.manual && !job.replaceMismatch && file.tracks.length) {
        const choice = selectSourceTrack(file.tracks, profile, { ignoreTargetSubtitle: true });
        if (!choice.track) return { skip: true, reason: 'No matching source subtitle' };
        job.trackId = file.selectedTrackId = choice.track.id;
        job.trackLabel = trackLabel(choice.track);
      }
    }
    const track = file?.tracks?.find((entry) => entry.id === job.trackId);
    delete job.speakerMap;
    delete job.audioMap;
    this.speakerProgress(job, 'preparing', 'Reading subtitle speaker labels');
    try {
      if (!track) throw new Error('Source track unavailable');
      const loaded = await this.loader.loadTrack(track, { signal });
      const units = subtitle.toUnits(loaded.subtitle);
      const labels = units.filter((unit) => unit.speaker).length;
      this.speakerProgress(job, 'prepared', 'Found speaker labels on ' + labels + ' of ' + units.length + ' lines');
    } catch (error) {
      if (signal.aborted) throw error;
      this.speakerProgress(job, 'fallback', 'Will retry subtitle extraction before translation', null, errorText(error));
    }
    if (profile.audioSpeakers && track) {
      const result = await this.prepareAudio(job, track, profile, signal, file);
      if (result) return result;
    }
    if (profile.audioSpeakers) job.audioMap ??= { trackId: job.trackId };
    job.preparedTrack = job.trackId;
    return { nextStep: 'Waiting for context and speaker identification' };
  }

  async prepareAudio(job, track, profile, signal, file) {
    const { match, stream } = voiceStream(track, profile);
    if (!match && !job.manual && profile.audioMismatch === 'skip') {
      return { skip: true, reason: 'No audio matches the source subtitle language' };
    }
    if (!stream) {
      this.speakerProgress(job, 'audio-skipped', 'No matching audio available. Using subtitle text');
      return;
    }
    const language = stream.code || 'untagged';
    const progress = (message, percent) => this.speakerProgress(job, 'progress', message, 'pyannote', null, percent ?? 0, percent == null ? null : 100);
    this.speakerProgress(job, 'audio-started', (job.refreshAudio ? 'Preparing fresh analysis for ' : 'Checking saved analysis for ') + language + ' audio' +
      (match === stream ? '' : ' without a subtitle language match'), 'pyannote');
    try {
      const { subtitle: source } = await this.loader.loadTrack(track, { signal });
      const connection = this.settings.getAudioConnection();
      const mediaKey = await this.audioCache?.key(file.path, stream.index, connection.url).catch(() => null);
      const voices = await analyzeAudio({ track, stream, file, tools: this.tools, events: source.events,
        signal, progress, group: this.audioGroup?.has(job) ? this.groupFor(job, connection.url) : null,
        cache: this.audioCache, refresh: job.refreshAudio, ...connection });
      const count = Object.keys(voices).length;
      job.audioMap = { trackId: track.id, voices, mediaKey, index: stream.index,
        key: speakerKey(track.id, subtitle.toUnits(source), [], source.events) };
      this.speakerProgress(job, 'audio-done', 'Matched voices to ' + count + ' of ' + source.events.length + ' cues', 'pyannote');
    } catch (error) {
      if (signal.aborted) throw error;
      const wait = profile.audioOffline === 'wait' && error.audioOffline;
      const message = wait ? 'Waiting for audio service' : 'Audio analysis unavailable. Using subtitle text';
      this.speakerProgress(job, wait ? 'audio-waiting' : 'audio-fallback', message, 'pyannote', errorText(error));
      if (wait) {
        job.audioRetryAt = Date.now() + this.settings.getQueueSettings().backendCheckSeconds * 1000;
        return { nextStep: message };
      }
    }
  }

  async runTranslateJob(job, resolved, controller) {
    const title = this.state.titles[job.titleId];
    if (!title) return { skip: true, reason: 'Title no longer exists' };
    let file = Object.values(title.files || {}).find((entry) => entry.path === job.filePath);
    if (!file) return { skip: true, reason: 'File is no longer part of the library' };
    const profile = this.settings.getLanguageProfile();
    const targetLang = profile.targetLang;
    if (!targetLang) throw new Error('No target language configured');

    if (!file.exists) {
      await this.library.reprobeFile(file);
      if (!file.exists) return { skip: true, reason: 'Media file is missing on disk' };
    }
    if (job.replaceMismatch) {
      const verification = file.targetVerification;
      if (verification?.signature && verification.signature !== this.library.targetVerificationSignature(file, profile)) {
        delete file.targetVerification;
        this.library.scheduleTargetVerification(title, file, { kick: true });
        return { skip: true, reason: 'Target subtitle changed since verification. Check its language again.' };
      }
      if (!verification || verification.status !== 'mismatch'
        || languageProfileKey(verification.targetLang) !== languageProfileKey(targetLang)) {
        return { skip: true, reason: 'Target subtitle language mismatch is no longer reported' };
      }
    } else {
      const preflight = await this.recheckFileOutput({ file, targetLang, job });
      if (!file.exists) return { skip: true, reason: 'Media file is missing on disk' };
      if (preflight.present && !job.replaceTarget) {
        this.markFileTargetPresent(file, title);
        if (typeof this.library?.scheduleTargetVerification === 'function') {
          this.library.scheduleTargetVerification(title, file);
        }
        this.persistNow();
        if (job.recovery) {
          this.triggerBazarrScan(title);
          return { outputPath: preflight.outputPath, recovered: true };
        }
        return { skip: true, reason: 'Target-language subtitle is already present' };
      }
    }

    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    let track = job.trackId ? tracks.find((entry) => entry.id === job.trackId && entry.translatable) : null;
    if (!track && !job.manual && !job.replaceMismatch && !job.replaceTarget) {
      const choice = selectSourceTrack(tracks, profile, {
        ignoreTargetSubtitle: job.replaceMismatch === true || job.replaceTarget === true,
      });
      if (choice.action === 'translate') track = choice.track;
    }
    if (!track) return { skip: true, reason: 'Source subtitle track is no longer available' };
    if (job.replaceTarget && hasTargetSubtitle([track], targetLang, profile)) {
      return { skip: true, reason: 'Selected source now matches the target language' };
    }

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
    const storedContextProfile = normalizeContextProfile(contextRecord?.profile ?? null);
    const contextProfile = contextMatchesTargetLang(storedContextProfile, targetLang)
      ? storedContextProfile
      : normalizeContextProfile(null);
    const backend = resolved.backend;
    const client = resolved.client;
    const { signal } = controller;

    client.sequential = true;
    const { batchBytes, batchLines, historyLines } = translationLimits(client, contextProfile);

    const backendName = backend.name || backend.id || 'OpenAI-compatible';

    if (!profile.audioSpeakers && job.audioMap) {
      delete job.audioMap;
      delete job.speakerMap;
    }
    const identifySpeakers = profile.audioSpeakers || profile.identifySpeakers || job.identifySpeakers;
    if (profile.audioSpeakers && job.audioMap?.trackId !== track.id) {
      job.trackId = track.id;
      return this.prepareSpeakers(job, signal);
    }
    const speech = profile.japaneseSpeech ? this.speech.get(job) : null;
    // Same path and track ID can now point to different cue timings or
    // to a different audio stream after a settings change.
    if (job.audioMap?.key || speech?.key) {
      const { subtitle: source } = await this.loader.loadTrack(track, { signal });
      const key = speakerKey(track.id, subtitle.toUnits(source), [], source.events);
      const staleVoice = job.audioMap?.key && (job.audioMap.key !== key
        || job.audioMap.index !== voiceStream(track, profile).stream?.index);
      const staleSpeech = speech?.key && (speech.key !== key
        || speech.index !== speechStream(track, profile)?.index);
      if (staleVoice || staleSpeech) {
        if (staleVoice) {
          delete job.audioMap;
          delete job.speakerMap;
        }
        if (staleSpeech) this.speech.delete(job);
        return { nextStep: 'Subtitle timing or audio selection changed. Checking analysis' };
      }
    }
    for (const evidence of [job.audioMap, speech]) {
      if (!evidence?.mediaKey || evidence.mediaKey === await this.audioCache.key(
        file.path, evidence.index, this.settings.getAudioConnection().url)) continue;
      this.speech.delete(job);
      delete job.audioMap;
      delete job.speakerMap;
      return { nextStep: 'Audio changed. Checking the new source' };
    }
    if (profile.japaneseSpeech && speech?.trackId !== track.id) {
      job.trackId = track.id;
      return this.prepareSpeech(job, signal);
    }
    let mappingCast;
    if (identifySpeakers && client.contextMode !== 'none' &&
        (!contextRecord || contextMatchesTargetLang(storedContextProfile, targetLang))) {
      const loaded = await this.loader.loadTrack(track, { signal });
      const units = subtitle.toUnits(loaded.subtitle);
      const others = Object.values(title.contexts || {})
        .filter(other => other !== contextRecord && contextMatchesTargetLang(other?.profile, targetLang))
        .map(other => normalizeContextProfile(other.profile));
      const characters = episodeCast(units, contextProfile, contextRecord, others);
      mappingCast = characters;
      const key = speakerKey(track.id, units, characters, loaded.subtitle.events);
      const voices = profile.audioSpeakers && job.audioMap?.key === speakerKey(track.id, units, [], loaded.subtitle.events)
        ? job.audioMap.voices : {};
      const focusListeners = Boolean(contextProfile.addressRules?.length);
      if (characters.length && units.length && (job.speakerMap?.key !== key || job.speakerMap.focusListeners !== focusListeners)) {
        this.speakerProgress(job, 'started', 'Identifying speakers and listeners', backendName);
        try {
          const gaps = [];
          let retrying = false;
          const rows = await mapSpeakers({
            client, units, characters, signal, voices,
            events: loaded.subtitle.events,
            focusListeners,
            onRetry: () => {
              if (!retrying) this.speakerProgress(job, 'retry', 'Retrying incomplete speaker checks in smaller batches', backendName);
              retrying = true;
            },
            onGap: (first, last) => gaps.push(first + '–' + last),
            progress: (done, total, matches = 0) => this.speakerProgress(job, 'progress',
              'Checked ' + done + ' / ' + total + ' lines · ' + matches + ' with character matches', backendName, null, done, total),
          });
          if (signal.aborted) throw this.cancellationError();
          job.speakerMap = { key, rows, focusListeners };
          if (gaps.length) this.speakerProgress(job, 'fallback', 'Kept successful speaker checks and used available labels for the rest',
            backendName, 'Incomplete speaker checks on lines ' + gaps.slice(0, 12).join(', ') + (gaps.length > 12 ? '…' : ''));
          this.speakerProgress(job, 'done', 'Matched ' + Object.values(rows).filter((r) => r.speaker || r.to).length + ' lines to characters', backendName);
        } catch (error) {
          if (signal.aborted) throw error;
          const retry = error.retryableBackend || isBackendUnavailableError(error);
          this.speakerProgress(job, retry ? 'failed' : 'fallback',
            retry ? 'Speaker identification interrupted' : 'Using available speaker labels', backendName, errorText(error));
          if (retry) throw error;
          const provisional = new Set(characters.flatMap((p, i) => p.provisional ? ['C' + (i + 1)] : []));
          const rows = voiceMatches(units, speakerHints(units, characters).hints, voices, {}, provisional);
          job.speakerMap = { key, focusListeners, rows };
        }
        return { nextStep: 'Speaker check complete. Ready to translate' };
      }
    }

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

    let languageFallbackWarning = null;
    const formatLanguageResult = (event) => {
      const name = String(event?.name || event?.code || 'unknown');
      const code = event?.code && event?.name && String(event.code) !== String(event.name)
        ? ` (${event.code})`
        : '';
      return `${name}${code}`;
    };
    const emit = (event) => {
      if (!event || typeof event !== 'object') return;
      if (event.type?.startsWith('agreement:') || event.type?.startsWith('address:')) {
        this.queue.setProgress(job, {
          phase: event.type.split(':')[0], message: event.message, backendName,
        });
        this.queue.emitQueueEvent(job, event.type.replace(':', '-'), {
          summary: event.message + ' — ' + this.queue.jobDescription(job),
          ok: !event.error, error: event.error,
        });
      } else if (event.type === 'language:start') {
        const tag = event.tag ? String(event.tag) : null;
        const tagNote = tag ? ` (track tag: ${tag})` : '';
        this.queue.setProgress(job, {
          phase: 'language',
          percent: 0,
          done: null,
          total: null,
          message: `Confirming source language with ${backendName}${tagNote}`,
          backendName,
        });
        this.queue.emitQueueEvent(job, 'language-confirm-started', {
          summary: `Confirming source language with LLM${tagNote} — ${this.queue.jobDescription(job)}`,
        });
      } else if (event.type === 'language:done') {
        const label = formatLanguageResult(event);
        const tagNote = event.tag ? ` (track tag: ${event.tag})` : '';
        this.queue.setProgress(job, {
          phase: 'language',
          message: `Source language confirmed: ${label}${tagNote}`,
          backendName,
        });
        this.queue.emitQueueEvent(job, 'language-confirm-done', {
          summary: `Source language confirmed: ${label}${tagNote} — ${this.queue.jobDescription(job)}`,
        });
      } else if (event.type === 'language:fallback') {
        const guess = formatLanguageResult(event);
        const tagNote = event.tag ? ` (track tag: ${event.tag})` : '';
        const error = `LLM language confirmation returned no supported language; using app guess ${guess}`;
        languageFallbackWarning = `Source language confirmation failed${tagNote} — ${error}`;
        this.queue.setProgress(job, {
          phase: 'language',
          message: `Source language confirmation failed — using app guess ${guess}`,
          backendName,
        });
        this.queue.emitQueueEvent(job, 'language-confirm-failed', {
          summary: `Source language confirmation failed${tagNote} — ${error} — ${this.queue.jobDescription(job)}`,
          ok: false,
          error,
        });
      } else if (event.type === 'language:error') {
        const tagNote = event.tag ? ` (track tag: ${event.tag})` : '';
        const message = String(event.message || 'unknown error');
        this.queue.setProgress(job, {
          phase: 'language',
          message: `Source language confirmation failed: ${message}`,
          backendName,
        });
        this.queue.emitQueueEvent(job, 'language-confirm-failed', {
          summary: `Source language confirmation failed${tagNote}: ${message} — ${this.queue.jobDescription(job)}`,
          ok: false,
          error: message,
        });
      } else if (event.type === 'line:start') {
        const live = liveCurrent(job);
        const results = Array.isArray(live.results) ? live.results : [];
        const from = Number.isFinite(event.from) ? event.from : null;
        const to = Number.isFinite(event.to) ? event.to : from;
        this.queue.setProgress(job, {
          phase: 'translating', backendName,
          message: 'Working on lines ' + from + (to > from ? '–' + to : '') + ' of ' + event.totalLines,
          live: {
            active: {
              from,
              to,
              total: Number.isFinite(event.totalLines) ? event.totalLines : null,
              count: Number.isFinite(event.count) ? event.count : null,
              source: event.source ?? '',
              stage: event.stage ?? 'translate',
              lines: event.lines ?? [],
            },
            results,
          },
        });
      } else if (event.type === 'lines:done') {
        this.queue.setProgress(job, {
          live: { active: null, results: event.results ?? [] },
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
          ...(stateText.startsWith('writing') ? { percent: null, done: null, total: null } : {}),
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

    let result = null;
    const attemptedTrackIds = new Set();
    let attemptTrack = track;
    for (;;) {
      attemptedTrackIds.add(attemptTrack.id);
      const sourceOverride = job.sourceLangOverride && attemptTrack.id === job.trackId
        ? toSourceCode(job.sourceLangOverride)
        : null;
      const sourceCode = sourceOverride
        || (attemptTrack.language?.code ? toSourceCode(attemptTrack.language.code) : null);
      const translationTrack = sourceOverride
        ? {
          ...attemptTrack,
          language: {
            ...(attemptTrack.language || {}),
            code: sourceOverride,
            name: languageName(sourceOverride),
          },
        }
        : attemptTrack;
      // Arr and subtitle providers can replace files without a webhook.
      // Compare again synchronously just before writing or moving any sidecar.
      const inputIdentity = () => [
        this.loader.cacheKey({ videoPath: file.path }),
        this.loader.cacheKey(attemptTrack),
      ].join('|');
      const targetIdentity = () => JSON.stringify(this.library.findTargetSidecarsOnDisk(file.path, targetLang)
        .sort().map(name => this.loader.cacheKey({ id: name, source: 'sidecar', path: name })));
      const inputBefore = inputIdentity();
      const targetsBefore = targetIdentity();
      let changed = false;
      translateError = null;
      try {
        result = await runTranslation({
          beforeWrite: () => {
            if (inputBefore !== inputIdentity() || targetsBefore !== targetIdentity()) {
              changed = true;
              throw new Error('Media or subtitles changed during translation');
            }
          },
          jobs: [{ track: translationTrack, sourceLang: sourceCode }],
          speakerMap: mappingCast && job.speakerMap ? { ...job.speakerMap, characters: mappingCast } : null,
          speech,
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
          sourceLangMode: profile.sourceLangMode || 'tag',
          sourceLangLlmConfirm: profile.sourceLangLlmConfirm === true,
          sourceLangLlmPrompt: profile.sourceLangLlmPrompt || '',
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

      if (changed) {
        const current = this.state.titles[job.titleId];
        const updated = Object.values(current?.files || {}).find(entry => entry.path === job.filePath);
        if (updated) {
          await this.library.reprobeFile(updated);
          delete updated.targetVerification;
          updated.hasTargetSub = hasTargetSubtitle(updated.tracks, targetLang, profile);
          if (updated.hasTargetSub) this.markFileTargetPresent(updated, current);
        }
        this.persistNow();
        return { skip: true, reason: 'Media or subtitles changed during translation. Check the new tracks before retrying.' };
      }
      const attemptItems = Array.isArray(result?.results) ? result.results : [];
      if (attemptItems.length > 0 || signal.aborted || result?.cancelled) break;

      const failure = result?.errors?.[0]?.message || translateError?.message || '';
      if (job.manual || !/track has no readable subtitle lines/i.test(failure)) break;

      const remaining = tracks.filter((entry) => !attemptedTrackIds.has(entry.id));
      const choice = selectSourceTrack(remaining, profile, {
        ignoreTargetSubtitle: job.replaceMismatch === true || job.replaceTarget === true,
      });
      if (choice.action !== 'translate' || !choice.track) break;
      attemptTrack = choice.track;
      track = attemptTrack;
      job.trackId = track.id;
      job.trackLabel = trackLabel(track);
      job.sourceLangOverride = null;
      this.queue.save();
    }

    const resultItems = Array.isArray(result?.results) ? result.results : [];
    if (resultItems.length > 0) {
      job.sourceLanguage = resultItems[0].sourceLanguage || job.sourceLanguage || null;
      // An Arr sync or webhook may have replaced the title/file objects while
      // the job was running; commit the output to the current state objects so
      // tracks, target detection, and timestamps are not lost on an orphan.
      const currentTitle = this.state.titles[job.titleId] || title;
      const currentFile = Object.values(currentTitle.files || {}).find((entry) => entry.path === job.filePath);
      if (currentFile) file = currentFile;
      this.queue.setProgress(job, { phase: 'working', percent: null, done: null, total: null,
        message: job.replaceTarget ? 'Checking subtitles and backing up the previous file' : 'Checking subtitle output',
        backendName });
      let outputPath = resultItems[0].target;
      const normalizedOutput = normalizePath(outputPath);
      // Never mark a job done on a suspicious output file: a truncated/empty
      // sidecar is removed so the next attempt can redo cleanly.
      if (normalizedOutput === expectedOutputPath || job.replaceMismatch || job.replaceTarget) {
        const validation = validateSubtitleOutput(outputPath);
        if (!validation.ok) {
          try {
            fs.rmSync(outputPath, { force: true });
          } catch {
            // best-effort cleanup
          }
          if (signal.aborted || result?.cancelled) throw this.cancellationError();
          throw new Error(`Written subtitle failed verification (${validation.reason})`);
        }
      }
      // If a target-language sidecar appeared while we were translating, the
      // pipeline picked a suffixed name; drop our duplicate and treat as done.
      // A mismatch repair intentionally writes a unique sidecar while the
      // mismatched file still exists, so it is exempt until quarantine below.
      if (!job.replaceMismatch && !job.replaceTarget && normalizedOutput !== expectedOutputPath) {
        try {
          fs.rmSync(outputPath, { force: true });
        } catch {
          // best-effort cleanup
        }
        await this.library.reprobeFile(file);
        this.markFileTargetPresent(file, currentTitle);
        if (typeof this.library?.scheduleTargetVerification === 'function') {
          this.library.scheduleTargetVerification(currentTitle, file);
        }
        this.persistNow();
        return { skip: true, reason: 'Target-language subtitle is already present' };
      }
      const repairWarnings = job.replaceMismatch
        ? this.quarantineMismatchedTargetSidecars(file, outputPath)
        : [];
      const replacementWarnings = job.replaceTarget
        ? this.backupReplacedTargetSidecars(file, targetLang, outputPath)
        : [];
      if (job.replaceTarget) {
        const targetKey = languageProfileKey(String(targetLang ?? '').trim());
        const hasEmbeddedTarget = (Array.isArray(file.tracks) ? file.tracks : []).some((entry) => {
          if (!entry || entry.source !== 'embedded') return false;
          const code = trackLanguageCode(entry, profile.sourceLangMode, {
            untaggedSubtitleMode: profile.untaggedSubtitleMode,
          });
          return Boolean(code) && Boolean(targetKey) && languageProfileKey(code) === targetKey;
        });
        if (hasEmbeddedTarget) {
          replacementWarnings.push('Embedded target-language subtitle track was left unchanged; the new translation was written as a sidecar.');
        }
        if (normalizePath(outputPath) !== expectedOutputPath && !fs.existsSync(expectedOutputPath)) {
          try {
            fs.renameSync(outputPath, expectedOutputPath);
            outputPath = expectedOutputPath;
          } catch (error) {
            replacementWarnings.push(
              `Could not rename ${path.basename(outputPath)} to ${path.basename(expectedOutputPath)}: ${errorText(error)}`,
            );
          }
        }
        delete file.targetVerification;
      }
      if (job.replaceMismatch) delete file.targetVerification;
      await this.library.reprobeFile(file);
      this.markFileTargetPresent(file, currentTitle);
      if (typeof this.library?.scheduleTargetVerification === 'function') {
        this.library.scheduleTargetVerification(currentTitle, file);
      }
      const warningMessages = Array.isArray(result.warnings)
        ? [...new Set(result.warnings.map((warning) => String(warning?.message ?? warning ?? '').trim()).filter(Boolean))]
        : [];
      for (const warning of [...repairWarnings, ...replacementWarnings]) {
        if (!warningMessages.includes(warning)) warningMessages.push(warning);
      }
      if (languageFallbackWarning) {
        warningMessages.unshift(languageFallbackWarning);
      }
      if (warningMessages.length > 0) {
        this.logger.warn?.(
          `translation warnings for ${job.episodeLabel || path.basename(file.path)}: `
          + warningMessages.join('; '),
        );
      }
      this.persistNow();
      this.queue.setProgress(job, {
        phase: 'done',
        percent: 100,
        message: 'Translation complete',
      });
      this.triggerBazarrScan(currentTitle);
      // If cancellation raced in after the atomic rename, the last step is
      // actually complete: finish the job rather than reporting cancelled with
      // an untracked output file.
      return {
        outputPath,
        completedAfterCancel: Boolean(signal.aborted || result?.cancelled),
        warnings: warningMessages,
      };
    }

    if (signal.aborted || result?.cancelled) throw this.cancellationError();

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

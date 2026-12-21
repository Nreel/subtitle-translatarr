'use strict';

const { httpError } = require('./util');
const { MAX_HISTORY, clearJobEvidence } = require('./state');
const { normalizeSeasonNumber, seasonKeyFor, seasonLabelFor } = require('./context');

/**
 * Durable work queue for context-generation and translation jobs.
 *
 * The queue holds active jobs in `state.queue` and finished/skipped/cancelled
 * jobs in `state.history`. It is purely data + state transitions; workers and
 * the app layer own abort controllers and backend selection.
 */
class Queue {
  constructor({ state, nextId, save = () => {}, saveSoon = null, now = () => Date.now(), recordEvent = () => {} }) {
    this.state = state;
    this.nextId = nextId;
    this.save = save;
    this.saveSoon = saveSoon ?? save;
    this.now = now;
    this.recordEvent = recordEvent;
    /** Hook set by the app: called with a running job that should be aborted. */
    this.onRunningCancel = () => {};
  }

  iso() {
    return new Date(this.now()).toISOString();
  }

  jobDescription(job) {
    const type = job?.type === 'context'
      ? 'context'
      : (job?.type === 'verify' ? 'verification' : 'translation');
    const title = job?.titleName || job?.titleId || 'Unknown title';
    const episode = job?.episodeLabel
      ? ` — ${job.episodeLabel}`
      : (job?.type === 'context' && job?.seasonLabel ? ` — ${job.seasonLabel}` : '');
    return `${type} — ${title}${episode}`;
  }

  emitQueueEvent(job, eventType, { summary = null, ok = true, error = null } = {}) {
    try {
      const text = String(summary || `${eventType} ${this.jobDescription(job)}`).slice(0, 500);
      this.recordEvent({
        kind: 'queue',
        source: 'queue',
        eventType,
        summary: text,
        ok,
        error: error || null,
        jobId: job?.id ?? null,
      });
    } catch {
      // Event history is diagnostic only; never block queue transitions.
    }
  }

  defaultProgress(message = 'Queued') {
    return {
      phase: 'queued',
      percent: null,
      done: null,
      total: null,
      message,
      backendName: null,
      updatedAt: this.iso(),
    };
  }

  jobs() {
    return this.state.queue;
  }

  createJob(fields) {
    const at = this.iso();
    const job = {
      id: this.nextId(
        fields.type === 'context' ? 'ctx' : (fields.type === 'verify' ? 'vf' : 'tr'),
      ),
      type: fields.type,
      titleId: fields.titleId,
      titleName: fields.titleName ?? '',
      kind: fields.kind ?? 'series',
      filePath: fields.filePath ?? null,
      episodeLabel: fields.episodeLabel ?? null,
      seasonNumber: normalizeSeasonNumber(fields.seasonNumber),
      seasonLabel: fields.seasonLabel
        ?? seasonLabelFor(normalizeSeasonNumber(fields.seasonNumber), fields.kind ?? 'series'),
      trackId: fields.trackId ?? null,
      trackLabel: fields.trackLabel ?? null,
      sourceLangOverride: fields.sourceLangOverride ?? null,
      replaceMismatch: Boolean(fields.replaceMismatch),
      replaceTarget: Boolean(fields.replaceTarget),
      manual: Boolean(fields.manual),
      userQueued: Boolean(fields.userQueued),
      state: 'queued',
      progress: this.defaultProgress(fields.message ?? 'Queued'),
      error: null,
      reason: null,
      outputPath: null,
      cancelRequested: false,
      cancelState: null,
      cancelReason: null,
      createdAt: at,
      startedAt: null,
      finishedAt: null,
    };
    return job;
  }

  findActive(id) {
    return this.state.queue.find((job) => job.id === id) ?? null;
  }

  findActiveForFile(filePath) {
    const matches = this.state.queue.filter(
      (job) => job.type === 'translate' && job.filePath === filePath,
    );
    if (matches.length === 0) return null;
    return matches.find((job) => !job.cancelRequested) ?? matches[0];
  }

  findActiveVerifyForFile(filePath) {
    const matches = this.state.queue.filter(
      (job) => job.type === 'verify' && job.filePath === filePath,
    );
    if (matches.length === 0) return null;
    return matches.find((job) => !job.cancelRequested) ?? matches[0];
  }

  findActiveJobForFile(filePath) {
    return this.findActiveForFile(filePath) ?? this.findActiveVerifyForFile(filePath);
  }

  findActiveContexts(titleId) {
    return this.state.queue.filter(
      (job) => job.type === 'context' && job.titleId === titleId && !job.cancelRequested,
    );
  }

  /**
   * Active context job for a title. When `seasonNumber` is supplied, only a job
   * for that season matches (undefined matches any season).
   */
  findActiveContext(titleId, seasonNumber) {
    const jobs = this.findActiveContexts(titleId);
    if (seasonNumber === undefined) return jobs[0] ?? null;
    const key = seasonKeyFor(seasonNumber);
    return jobs.find((job) => seasonKeyFor(job.seasonNumber) === key) ?? null;
  }

  hasActiveContext(titleId, seasonNumber) {
    return Boolean(this.findActiveContext(titleId, seasonNumber));
  }

  enqueueTranslate({
    titleId,
    titleName,
    kind,
    filePath,
    episodeLabel = null,
    seasonNumber = null,
    trackId,
    trackLabel = null,
    sourceLangOverride = null,
    replaceMismatch = false,
    replaceTarget = false,
    manual = false,
    userQueued = false,
  }) {
    const normalizedSeason = normalizeSeasonNumber(seasonNumber);
    const resolvedSeasonLabel = seasonLabelFor(normalizedSeason, kind);
    const existing = this.findActiveForFile(filePath);
    if (existing && !existing.cancelRequested &&
        ((replaceTarget && existing.replaceMismatch) || (replaceMismatch && existing.replaceTarget))) {
      // Mixing these operations could back up unrelated, valid subtitles.
      throw httpError(409, 'Finish or cancel the active subtitle replacement first.');
    }
    if (existing) {
      const markExisting = () => {
        let changed = false;
        if (manual && !existing.manual) {
          existing.manual = true;
          changed = true;
        }
        if (userQueued && !existing.userQueued) {
          existing.userQueued = true;
          changed = true;
        }
        if (replaceMismatch && !existing.replaceMismatch) {
          existing.replaceMismatch = true;
          changed = true;
        }
        if (replaceTarget && !existing.replaceTarget) {
          existing.replaceTarget = true;
          changed = true;
        }
        if (sourceLangOverride && !existing.sourceLangOverride) {
          existing.sourceLangOverride = sourceLangOverride;
          changed = true;
        }
        if (changed) this.save();
      };
      if (existing.state === 'running' && !existing.cancelRequested) {
        if (existing.trackId === trackId) {
          markExisting();
          return { job: existing, created: false };
        }
        if (!manual && existing.manual) {
          markExisting();
          return { job: existing, created: false };
        }
        // A new track selection supersedes the running job: request its abort
        // and queue the replacement so the worker picks it up afterwards.
        existing.cancelRequested = true;
        existing.cancelState = 'skipped';
        existing.cancelReason = 'Replaced by a new track selection';
        existing.progress = {
          ...existing.progress,
          phase: 'cancelling',
          message: 'Replaced by a new track selection',
          updatedAt: this.iso(),
        };
        this.save();
        this.emitQueueEvent(existing, 'cancelling', {
          summary: `Stopping running ${this.jobDescription(existing)} — replaced by a new track selection`,
        });
        this.onRunningCancel(existing);
      } else if (!existing.cancelRequested) {
        if (existing.trackId === trackId) {
          markExisting();
          return { job: existing, created: false };
        }
        if (!manual && existing.manual) {
          markExisting();
          return { job: existing, created: false };
        }
        existing.trackId = trackId;
        delete existing.audioRetryAt;
        existing.trackLabel = trackLabel;
        existing.sourceLangOverride = sourceLangOverride;
        existing.replaceMismatch = Boolean(existing.replaceMismatch || replaceMismatch);
        existing.replaceTarget = Boolean(existing.replaceTarget || replaceTarget);
        existing.manual = Boolean(existing.manual || manual);
        existing.userQueued = Boolean(existing.userQueued || userQueued);
        existing.episodeLabel = episodeLabel ?? existing.episodeLabel;
        existing.seasonNumber = normalizedSeason;
        existing.seasonLabel = resolvedSeasonLabel;
        existing.progress = this.defaultProgress('Queued');
        this.save();
        this.emitQueueEvent(existing, 'updated', {
          summary: `Updated queued ${this.jobDescription(existing)}${trackLabel ? ` — ${trackLabel}` : ''}`,
        });
        return { job: existing, created: false, updated: true };
      }
    }
    const job = this.createJob({
      type: 'translate',
      titleId,
      titleName,
      kind,
      filePath,
      episodeLabel,
      seasonNumber: normalizedSeason,
      seasonLabel: resolvedSeasonLabel,
      trackId,
      trackLabel,
      sourceLangOverride,
      replaceMismatch,
      replaceTarget,
      manual,
      userQueued: Boolean(userQueued || existing?.userQueued),
    });
    this.state.queue.push(job);
    this.save();
    this.emitQueueEvent(job, 'queued', { summary: `Queued ${this.jobDescription(job)}` });
    return { job, created: true };
  }

  enqueueVerify({
    titleId,
    titleName,
    kind,
    filePath,
    episodeLabel = null,
    seasonNumber = null,
    trackLabel = null,
    persist = true,
    notify = true,
    skipExistingCheck = false,
  }) {
    if (!skipExistingCheck) {
      const existing = this.findActiveVerifyForFile(filePath);
      if (existing) return { job: existing, created: false };
    }
    const normalizedSeason = normalizeSeasonNumber(seasonNumber);
    const job = this.createJob({
      type: 'verify',
      titleId,
      titleName,
      kind,
      filePath,
      episodeLabel,
      seasonNumber: normalizedSeason,
      seasonLabel: seasonLabelFor(normalizedSeason, kind),
      trackLabel,
      message: 'Queued for target subtitle language verification',
    });
    this.state.queue.push(job);
    if (persist) this.save();
    if (notify) this.emitQueueEvent(job, 'queued', { summary: `Queued ${this.jobDescription(job)}` });
    return { job, created: true };
  }

  enqueueContext({ titleId, titleName, kind, manual = false, seasonNumber = null }) {
    const season = normalizeSeasonNumber(seasonNumber);
    const existing = this.findActiveContext(titleId, season);
    if (existing) return { job: existing, created: false };
    const job = this.createJob({
      type: 'context',
      titleId,
      titleName,
      kind,
      seasonNumber: season,
      seasonLabel: seasonLabelFor(season, kind),
      manual: Boolean(manual),
      message: 'Queued for context generation',
    });
    this.state.queue.push(job);
    this.save();
    this.emitQueueEvent(job, 'queued', { summary: `Queued ${this.jobDescription(job)}` });
    return { job, created: true };
  }

  /** Next queued job whose title is not waiting on a pending context job. */
  pickNext({ isTitleBlocked = () => false, isWaiting = () => false } = {}) {
    const runningFiles = new Set(
      this.state.queue
        .filter((job) => job.state === 'running' && job.type === 'translate')
        .map((job) => job.filePath),
    );
    for (const job of this.state.queue) {
      if (job.state !== 'queued' || job.cancelRequested) continue;
      if (job.type === 'translate') {
        if (!job.filePath) continue;
        if (runningFiles.has(job.filePath) || isWaiting(job)) continue;
        if (isTitleBlocked(job.titleId)) continue;
      }
      return job;
    }
    return null;
  }

  start(job, { backendName = null, message = 'Starting…' } = {}) {
    job.state = 'running';
    job.startedAt = this.iso();
    job.cancelRequested = false;
    job.error = null;
    job.progress = {
      phase: 'starting',
      percent: 0,
      done: null,
      total: null,
      message,
      backendName,
      updatedAt: this.iso(),
    };
    this.save();
    this.emitQueueEvent(job, 'started', {
      summary: `Started ${this.jobDescription(job)}${backendName ? ` on ${backendName}` : ''}`,
    });
    return job;
  }

  setWaiting(job, message, backendName = null) {
    if (job.state !== 'queued') return;
    job.progress = {
      ...job.progress,
      phase: 'waiting',
      percent: null,
      done: null,
      total: null,
      message,
      backendName,
      updatedAt: this.iso(),
    };
    this.saveSoon();
  }

  markAllWaiting(message) {
    let changed = false;
    for (const job of this.state.queue) {
      if (job.state !== 'queued' || job.cancelRequested) continue;
      if (job.audioRetryAt > Date.now()) continue;
      if (job.progress?.phase === 'waiting' && job.progress?.message === message) continue;
      job.progress = {
        ...(job.progress ?? this.defaultProgress()),
        phase: 'waiting',
        percent: null,
        done: null,
        total: null,
        message,
        updatedAt: this.iso(),
      };
      changed = true;
    }
    if (changed) this.saveSoon();
  }

  setProgress(job, patch) {
    job.progress = {
      ...(job.progress ?? this.defaultProgress()),
      ...patch,
      updatedAt: this.iso(),
    };
    this.saveSoon();
  }

  requeue(job, { message = 'Waiting for a translation backend', backendName = null, nextStage = false } = {}) {
    if (job.state !== 'running') return job;
    // A slow failed group can outlast the retry interval. Give other
    // episodes their turn before retrying the same unavailable input.
    if (job.audioRetryAt) {
      const index = this.state.queue.indexOf(job);
      if (index >= 0) this.state.queue.push(...this.state.queue.splice(index, 1));
    }
    job.state = 'queued';
    job.startedAt = null;
    job.cancelRequested = false;
    job.cancelState = null;
    job.cancelReason = null;
    job.progress = {
      phase: 'waiting',
      percent: null,
      done: null,
      total: null,
      message,
      backendName,
      updatedAt: this.iso(),
    };
    this.save();
    this.emitQueueEvent(job, nextStage ? 'stage-ready' : 'requeued', {
      summary: `Requeued ${this.jobDescription(job)} — ${message}`,
    });
    return job;
  }

  cancel(id) {
    const job = this.findActive(id);
    if (!job) return null;
    if (job.state === 'running') {
      if (!job.cancelRequested) {
        job.cancelRequested = true;
        job.cancelState = 'cancelled';
        job.cancelReason = 'Cancelled by user';
        job.progress = {
          ...job.progress,
          phase: 'cancelling',
          message: 'Cancelling…',
          updatedAt: this.iso(),
        };
        this.save();
        this.emitQueueEvent(job, 'cancelling', {
          summary: `Cancelling running ${this.jobDescription(job)} — cancelled by user`,
        });
        this.onRunningCancel(job);
      }
      return job;
    }
    const index = this.state.queue.indexOf(job);
    if (index >= 0) this.state.queue.splice(index, 1);
    job.state = 'cancelled';
    job.reason = 'Cancelled by user';
    job.cancelRequested = false;
    job.finishedAt = this.iso();
    job.progress = {
      ...job.progress,
      phase: 'cancelled',
      message: 'Cancelled by user',
      updatedAt: this.iso(),
    };
    this.pushHistory(job);
    this.save();
    this.emitQueueEvent(job, 'cancelled', {
      summary: `Cancelled queued ${this.jobDescription(job)} — cancelled by user`,
    });
    return job;
  }

  removeMatching(predicate, {
    reason = 'Removed',
    state = 'skipped',
    persist = true,
    notify = true,
  } = {}) {
    let changed = 0;
    const pendingEvents = [];
    for (const job of [...this.state.queue]) {
      if (!predicate(job)) continue;
      if (job.state === 'running') {
        if (job.cancelRequested) continue;
        job.cancelRequested = true;
        job.cancelState = state;
        job.cancelReason = reason;
        job.progress = {
          ...job.progress,
          phase: 'cancelling',
          message: `Stopping: ${reason}`,
          updatedAt: this.iso(),
        };
        changed += 1;
        pendingEvents.push({
          job,
          eventType: 'cancelling',
          summary: `Stopping running ${this.jobDescription(job)} — ${reason}`,
        });
        this.onRunningCancel(job);
        continue;
      }
      const index = this.state.queue.indexOf(job);
      if (index < 0) continue;
      this.state.queue.splice(index, 1);
      job.state = state;
      job.reason = reason;
      job.cancelRequested = false;
      job.finishedAt = this.iso();
      job.progress = {
        ...(job.progress ?? this.defaultProgress()),
        phase: state,
        message: reason,
        updatedAt: this.iso(),
      };
      this.pushHistory(job);
      pendingEvents.push({
        job,
        eventType: state,
        summary: `${state === 'cancelled' ? 'Cancelled' : 'Skipped'} queued ${this.jobDescription(job)} — ${reason}`,
      });
      changed += 1;
    }
    if (changed > 0 && persist) this.save();
    if (notify) {
      for (const entry of pendingEvents) {
        this.emitQueueEvent(entry.job, entry.eventType, { summary: entry.summary });
      }
    }
    return changed;
  }

  removeForFile(filePath, {
    reason = 'File is no longer available',
    keepManual = false,
    includeVerify = true,
    persist = true,
    notify = true,
  } = {}) {
    return this.removeMatching(
      (job) => (job.type === 'translate' || (includeVerify && job.type === 'verify'))
        && job.filePath === filePath
        && !job.cancelRequested
        && !(keepManual && job.type === 'translate' && (job.manual || job.userQueued)),
      { reason, persist, notify },
    );
  }

  removeVerifyForFile(filePath, {
    reason = 'Target subtitle verification is no longer needed',
    persist = true,
    notify = true,
  } = {}) {
    return this.removeMatching(
      (job) => job.type === 'verify'
        && job.filePath === filePath
        && !job.cancelRequested,
      { reason, persist, notify },
    );
  }

  clearAll({ reason = 'Queue cleared by user', state = 'cancelled' } = {}) {
    return this.removeMatching(() => true, { reason, state });
  }

  removeForTitle(titleId, { reason = 'Title was removed', includeContext = true } = {}) {
    return this.removeMatching(
      (job) => job.titleId === titleId
        && (includeContext || job.type !== 'context')
        && !job.cancelRequested,
      { reason },
    );
  }

  removeContextForTitle(titleId, { reason = 'Context was edited manually', seasonNumber } = {}) {
    const seasonKey = seasonNumber === undefined ? null : seasonKeyFor(seasonNumber);
    return this.removeMatching(
      (job) => job.type === 'context'
        && job.titleId === titleId
        && !job.cancelRequested
        && (seasonKey === null || seasonKeyFor(job.seasonNumber) === seasonKey),
      { reason },
    );
  }

  finish(id, {
    state,
    error = null,
    reason = null,
    outputPath = null,
    progress = null,
    warnings = null,
    verification = null,
  } = {}) {
    const index = this.state.queue.findIndex((job) => job.id === id);
    if (index < 0) return null;
    const job = this.state.queue[index];
    this.state.queue.splice(index, 1);
    job.state = state;
    job.error = error;
    job.reason = reason;
    if (warnings !== null) {
      const list = (Array.isArray(warnings) ? warnings : [warnings])
        .map((warning) => String(warning ?? '').trim())
        .filter(Boolean)
        .slice(0, 20);
      if (list.length > 0) job.warnings = list;
      else delete job.warnings;
    }
    if (outputPath !== null && outputPath !== undefined) job.outputPath = outputPath;
    if (verification !== null && verification !== undefined) job.verification = verification;
    if (progress) job.progress = { ...job.progress, ...progress };
    job.progress = {
      ...(job.progress ?? this.defaultProgress()),
      live: null,
      updatedAt: this.iso(),
    };
    job.cancelRequested = false;
    delete job.recovery;
    job.finishedAt = this.iso();
    this.pushHistory(job);
    this.save();
    const verb = { done: 'Completed', failed: 'Failed', cancelled: 'Cancelled', skipped: 'Skipped' }[state] || state;
    const detail = state === 'failed' ? error : (reason || '');
    const warningList = Array.isArray(job.warnings) ? job.warnings : [];
    const warningDetail = warningList.length > 0
      ? ` — ${warningList.length} warning${warningList.length === 1 ? '' : 's'}: `
        + warningList.slice(0, 3).join('; ')
        + (warningList.length > 3 ? ` (+${warningList.length - 3} more)` : '')
      : '';
    let eventType = state;
    let eventSummary = `${verb} ${this.jobDescription(job)}${detail ? ` — ${detail}` : ''}${warningDetail}`;
    let eventOk = state !== 'failed';
    let eventError = state === 'failed' ? error : null;
    if (job.type === 'verify' && job.verification && state === 'done') {
      const status = job.verification.status || 'unknown';
      eventType = `verify-${status}`;
      eventOk = status === 'verified';
      eventSummary = `${job.verification.summary || `Target subtitle language ${status}`} — ${this.jobDescription(job)}`;
      eventError = eventOk ? null : (job.verification.summary || null);
    }
    this.emitQueueEvent(job, eventType, {
      summary: eventSummary,
      ok: eventOk,
      error: eventError,
    });
    return job;
  }

  pushHistory(job) {
    clearJobEvidence(job);
    this.state.history.unshift(job);
    if (this.state.history.length > MAX_HISTORY) {
      this.state.history.length = MAX_HISTORY;
    }
  }

  activeCountForTitle(titleId) {
    return this.state.queue.filter((job) => job.titleId === titleId && !job.cancelRequested).length;
  }

  runningCountForTitle(titleId) {
    return this.state.queue.filter(
      (job) => job.titleId === titleId && job.state === 'running' && !job.cancelRequested,
    ).length;
  }

  toView(job) {
    const progress = job.progress && typeof job.progress === 'object' ? job.progress : this.defaultProgress();
    const rawLive = progress.live && typeof progress.live === 'object' && !Array.isArray(progress.live)
      ? progress.live
      : null;
    const active = rawLive && rawLive.active && typeof rawLive.active === 'object' ? rawLive.active : null;
    const results = rawLive && Array.isArray(rawLive.results) ? rawLive.results : [];
    const live = rawLive ? {
      active: active ? {
        from: Number.isFinite(active.from) ? active.from : null,
        to: Number.isFinite(active.to) ? active.to : null,
        total: Number.isFinite(active.total) ? active.total : null,
        count: Number.isFinite(active.count) ? active.count : null,
        source: typeof active.source === 'string' ? active.source : '',
        stage: active.stage || 'translate',
        lines: Array.isArray(active.lines) ? active.lines.map(({ line, source, speaker, gender, listener, japanese, transcript, speechLanguage }) =>
          ({ line, source, speaker, gender, ...(listener ? { listener } : {}), ...(typeof transcript === 'string' ? { transcript, speechLanguage } : {}),
            ...(typeof japanese === 'string' ? { japanese } : {}) })) : [],
      } : null,
      results: results.map((entry) => ({
        line: Number.isFinite(entry?.line) ? entry.line : null,
        source: typeof entry?.source === 'string' ? entry.source : '',
        ...(typeof entry?.transcript === 'string' ? { transcript: entry.transcript, speechLanguage: entry.speechLanguage } : {}),
        ...(typeof entry?.japanese === 'string' ? { japanese: entry.japanese } : {}),
        target: typeof entry?.target === 'string' ? entry.target : '',
      })),
    } : null;
    return {
      id: job.id,
      ...(job.state === 'queued' && job.audioRetryAt ? { audioRetryAt: job.audioRetryAt } : {}),
      type: job.type,
      state: job.state,
      titleId: job.titleId,
      titleName: job.titleName ?? '',
      kind: job.kind ?? 'series',
      episodeLabel: job.episodeLabel ?? null,
      seasonNumber: normalizeSeasonNumber(job.seasonNumber),
      seasonLabel: job.seasonLabel ?? null,
      filePath: job.filePath ?? null,
      trackLabel: job.trackLabel ?? null,
      replaceMismatch: Boolean(job.replaceMismatch),
      replaceTarget: Boolean(job.replaceTarget),
      manual: Boolean(job.manual),
      userQueued: Boolean(job.userQueued),
      progress: {
        phase: progress.phase ?? 'queued',
        ...(progress.phase === 'speakers' && progress.step ? { step: progress.step } : {}),
        percent: typeof progress.percent === 'number' ? progress.percent : null,
        done: typeof progress.done === 'number' ? progress.done : null,
        total: typeof progress.total === 'number' ? progress.total : null,
        message: progress.message ?? '',
        backendName: progress.backendName ?? null,
        updatedAt: progress.updatedAt ?? null,
        live,
      },
      error: job.error ?? null,
      reason: job.reason ?? null,
      warnings: Array.isArray(job.warnings) ? job.warnings.slice(0, 20) : [],
      sourceLanguage: job.sourceLanguage ?? null,
      verification: job.verification ?? null,
      createdAt: job.createdAt ?? null,
      startedAt: job.startedAt ?? null,
      finishedAt: job.finishedAt ?? null,
      outputPath: job.outputPath ?? null,
    };
  }

  activeViews() {
    return this.state.queue.map((job) => this.toView(job));
  }

  historyViews(limit = 50) {
    return this.state.history.slice(0, limit).map((job) => this.toView(job));
  }
}

module.exports = { Queue };

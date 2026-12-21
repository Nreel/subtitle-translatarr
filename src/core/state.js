'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  normalizeSeasonNumber,
  seasonKeyFor,
  seasonLabelFor,
  parseSeasonEpisode,
} = require('./context');

const MAX_HISTORY = 200;

function clearJobEvidence(job) {
  delete job.audioRetryAt;
  delete job.audioMap;
  delete job.speakerMap;
  delete job.preparedTrack;
  if (isPlainObject(job.progress)) job.progress.live = null;
}
const MAX_EVENTS = 100;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function emptyState() {
  return {
    version: 1,
    seq: 1,
    titles: {},
    queue: [],
    history: [],
    events: [],
  };
}

/**
 * Durable state file (titles, queue, history, recent webhook events). Writes are
 * atomic (temp file + rename). Running jobs interrupted by a restart are put
 * back into the queue with a fresh "queued" state.
 */
class StateStore {
  constructor({ path: statePath }) {
    this.path = statePath;
    this.state = emptyState();
    this.corruptError = null;
  }

  load() {
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(this.path, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') this.corruptError = `state file could not be read: ${error.message}`;
    }
    if (!isPlainObject(raw)) {
      this.state = emptyState();
      return this.state;
    }
    const state = {
      ...emptyState(),
      ...raw,
      titles: isPlainObject(raw.titles) ? raw.titles : {},
      queue: Array.isArray(raw.queue) ? raw.queue : [],
      history: Array.isArray(raw.history) ? raw.history : [],
      events: Array.isArray(raw.events) ? raw.events : [],
      seq: Number.isFinite(raw.seq) ? Math.max(1, Math.round(raw.seq)) : 1,
    };

    for (const title of Object.values(state.titles)) {
      if (!isPlainObject(title)) continue;
      if (!isPlainObject(title.files)) title.files = {};
      if (!isPlainObject(title.contexts)) title.contexts = {};
      // Older imported series files may lack seasonNumber despite a
      // recognizable relativePath/path (Season 2/..., S02E01, 2x03). Infer it
      // before migrating legacy context or keying future context jobs.
      if (title.kind !== 'movie') {
        for (const file of Object.values(title.files)) {
          if (!isPlainObject(file)) continue;
          if (normalizeSeasonNumber(file.seasonNumber) !== null) continue;
          const parsed = parseSeasonEpisode(file.relativePath, file.path);
          if (parsed.seasonNumber !== null) {
            file.seasonNumber = parsed.seasonNumber;
            if ((file.episodeNumber === null || file.episodeNumber === undefined)
              && parsed.episodeNumber !== null) {
              file.episodeNumber = parsed.episodeNumber;
            }
          }
        }
      }
      // Legacy single per-title context becomes per-season. A single-season series
      // gets the old profile on its season; multi-season titles keep a copy on every
      // known season so existing translations keep their context and seasons can
      // diverge from here.
      if (isPlainObject(title.context) && isPlainObject(title.context.profile)) {
        const keys = new Set();
        for (const file of Object.values(title.files)) {
          if (isPlainObject(file)) keys.add(seasonKeyFor(file.seasonNumber));
        }
        if (keys.size === 0) keys.add('default');
        for (const key of keys) {
          if (!title.contexts[key]) title.contexts[key] = JSON.parse(JSON.stringify(title.context));
        }
      }
      delete title.context;
      for (const [key, record] of Object.entries(title.contexts)) {
        if (!isPlainObject(record)) {
          delete title.contexts[key];
          continue;
        }
        if (!isPlainObject(record.profile)) delete title.contexts[key];
      }
      for (const file of Object.values(title.files)) {
        if (!isPlainObject(file)) continue;
        const hasProbeData = Boolean(file.lastScannedAt)
          || (Array.isArray(file.tracks) && file.tracks.length > 0);
        // Files probed before the `scanned` flag existed (or mis-migrated as
        // unscanned during a sync) are recognized by their probe data.
        if (file.scanned === undefined) file.scanned = hasProbeData;
        else if (file.scanned === false && hasProbeData) file.scanned = true;
      }
    }

    const settledCancellations = [];
    const nowIso = new Date().toISOString();
    for (const job of [...state.queue, ...state.history]) {
      if (!isPlainObject(job) || job.type !== 'context') continue;
      if (job.seasonNumber !== undefined) continue;
      const title = state.titles[job.titleId];
      const seasons = title
        ? [...new Set(Object.values(title.files || {})
          .filter((file) => isPlainObject(file) && file.seasonNumber !== null && file.seasonNumber !== undefined)
          .map((file) => normalizeSeasonNumber(file.seasonNumber))
          .filter((value) => value !== null))].sort((a, b) => a - b)
        : [];
      job.seasonNumber = seasons.length > 0 ? seasons[0] : null;
      job.seasonLabel = seasonLabelFor(job.seasonNumber, title?.kind ?? job.kind);
    }

    for (const job of state.queue) {
      if (!isPlainObject(job)) continue;
      if ((job.state === 'running' || job.state === 'queued') && job.cancelRequested) {
        // The user cancelled this active job before shutdown, but the worker
        // never got to push it into history. Settle it now instead of
        // requeuing or leaving a permanently skipped active row.
        const cancelledState = job.cancelState === 'skipped' ? 'skipped' : 'cancelled';
        const reason = job.cancelReason
          || (cancelledState === 'cancelled' ? 'Cancelled by user' : 'Skipped');
        job.state = cancelledState;
        job.reason = reason;
        job.cancelRequested = false;
        job.finishedAt = job.finishedAt || nowIso;
        job.progress = {
          ...(isPlainObject(job.progress) ? job.progress : {}),
          phase: cancelledState,
          percent: null,
          message: reason,
          updatedAt: nowIso,
        };
        settledCancellations.push(job);
        continue;
      }
      if (job.state === 'running') {
        job.recovery = {
          interruptedAt: nowIso,
          startedAt: typeof job.startedAt === 'string' ? job.startedAt : null,
          phase: isPlainObject(job.progress) && typeof job.progress.phase === 'string' ? job.progress.phase : null,
          message: isPlainObject(job.progress) && typeof job.progress.message === 'string' ? job.progress.message : null,
        };
        job.state = 'queued';
        job.startedAt = null;
        job.cancelRequested = false;
        job.progress = {
          ...(isPlainObject(job.progress) ? job.progress : {}),
          phase: 'queued',
          message: 'Queued after server restart',
          percent: null,
          done: null,
          total: null,
          backendName: null,
          updatedAt: nowIso,
        };
      }
    }
    if (settledCancellations.length > 0) {
      const settledSet = new Set(settledCancellations);
      state.queue = state.queue.filter((job) => !settledSet.has(job));
      state.history = [...settledCancellations.reverse(), ...state.history];
    }

    state.queue = state.queue.filter((job) => isPlainObject(job) && typeof job.id === 'string' && typeof job.type === 'string');
    state.history = state.history.filter((job) => isPlainObject(job) && typeof job.id === 'string').slice(0, MAX_HISTORY);
    state.history.forEach(clearJobEvidence);
    state.events = state.events.filter((event) => isPlainObject(event)).slice(0, MAX_EVENTS);
    this.state = state;
    return this.state;
  }

  nextId(prefix = 'job') {
    const seq = this.state.seq;
    this.state.seq = seq + 1;
    return `${prefix}_${seq}_${crypto.randomBytes(3).toString('hex')}`;
  }

  save() {
    const dir = path.dirname(this.path);
    fs.mkdirSync(dir, { recursive: true });
    const temp = path.join(
      dir,
      `.subtitle-translator-state-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`,
    );
    try {
      fs.writeFileSync(temp, JSON.stringify(this.state, null, 2), 'utf8');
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

module.exports = { clearJobEvidence, StateStore, emptyState, MAX_HISTORY, MAX_EVENTS };

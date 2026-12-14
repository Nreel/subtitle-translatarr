'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_HISTORY = 200;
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
      if (title.context === undefined) title.context = null;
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

module.exports = { StateStore, emptyState, MAX_HISTORY, MAX_EVENTS };

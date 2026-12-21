'use strict';

const crypto = require('node:crypto');

const { normalizeWebhook, mapArrPath } = require('./arr');
const { httpError, normalizePath, errorText, baseName } = require('./util');

function summarizeWebhook(normalized) {
  if (normalized.test) return 'Test webhook received';
  if (normalized.ignored) return normalized.reason || 'Ignored';
  const actions = Array.isArray(normalized.actions) ? normalized.actions : [];
  const titleAction = actions.find((action) => action.type === 'title-upsert' || action.type === 'title-delete');
  const titleName = titleAction?.title?.title || titleAction?.sourceId || '';
  const files = actions
    .filter((action) => action.type === 'file-upsert' || action.type === 'file-rename')
    .map((action) => baseName(action.file?.path || ''))
    .filter(Boolean);
  const rescans = actions
    .filter((action) => action.type === 'rescan-path')
    .map((action) => baseName(action.path || ''))
    .filter(Boolean);
  const parts = [normalized.eventType || 'Event'];
  if (titleName) parts.push(titleName);
  if (files.length > 0) parts.push(files.join(', '));
  if (rescans.length > 0) parts.push(rescans.join(', '));
  return parts.join(' — ').slice(0, 300);
}

function snapshotQueue(queue) {
  const jobs = typeof queue?.jobs === 'function' ? queue.jobs() : [];
  const map = new Map();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!job || !job.id) continue;
    map.set(job.id, {
      type: job.type,
      state: job.state,
      trackId: job.trackId ?? null,
      cancelRequested: Boolean(job.cancelRequested),
    });
  }
  return map;
}

function summarizeWebhookOutcomes(actions, beforeJobs, queue) {
  const parts = [];
  const add = (text) => {
    if (text && !parts.includes(text)) parts.push(text);
  };
  const actionLabels = {
    'title-upsert': 'title synced',
    'title-delete': 'title removed',
    'file-upsert': 'file synced',
    'file-delete': 'file removed',
    'file-rename': 'file renamed',
    'rescan-path': 'path rescanned',
  };
  for (const action of Array.isArray(actions) ? actions : []) {
    if (action && actionLabels[action.type]) add(actionLabels[action.type]);
  }
  const afterJobs = snapshotQueue(queue);
  let queuedTranslation = 0;
  let queuedContext = 0;
  let updated = 0;
  let stopped = 0;
  let removed = 0;
  for (const [id, after] of afterJobs.entries()) {
    const before = beforeJobs.get(id);
    if (!before) {
      if (after.type === 'context') queuedContext += 1;
      else queuedTranslation += 1;
      continue;
    }
    if (before.trackId !== after.trackId) updated += 1;
    if (!before.cancelRequested && after.cancelRequested) stopped += 1;
  }
  for (const id of beforeJobs.keys()) {
    if (!afterJobs.has(id)) removed += 1;
  }
  if (queuedTranslation > 0) add(`queued ${queuedTranslation} translation${queuedTranslation === 1 ? '' : 's'}`);
  if (queuedContext > 0) add(`queued ${queuedContext} context job${queuedContext === 1 ? '' : 's'}`);
  if (updated > 0) add(`updated ${updated} queued job${updated === 1 ? '' : 's'}`);
  if (stopped > 0) add(`stopped ${stopped} running job${stopped === 1 ? '' : 's'}`);
  if (removed > 0) add(`removed ${removed} queued job${removed === 1 ? '' : 's'}`);
  return parts;
}

/**
 * Validates and applies Sonarr/Radarr/Bazarr webhook payloads. Events are
 * processed sequentially in arrival order; HTTP requests return before the
 * filesystem probing work completes.
 */
class WebhookService {
  constructor({ settings, state, queue, library, kick = () => {}, persistNow = () => {}, recordEvent = () => {}, logger = console }) {
    this.settings = settings;
    this.state = state;
    this.queue = queue;
    this.library = library;
    this.kick = kick;
    this.persistNow = persistNow;
    this.recordEvent = recordEvent;
    this.logger = logger;
    this.eventChain = Promise.resolve();
    this.libraryVersion = { sonarr: 0, radarr: 0 };
  }

  async flushEvents() {
    await this.eventChain;
  }

  verifyToken(source, token, payload) {
    const expected = this.settings.getWebhookToken(source);
    if (!expected) return false;
    let provided = typeof token === 'string' ? token : '';
    if (!provided && source === 'bazarr' && payload && typeof payload === 'object' && typeof payload.token === 'string') {
      provided = payload.token;
    }
    if (!provided) return false;
    const left = Buffer.from(provided);
    const right = Buffer.from(expected);
    return left.length === right.length && crypto.timingSafeEqual(left, right);
  }

  acceptWebhook(source, token, payload, query = {}) {
    if (!['sonarr', 'radarr', 'bazarr'].includes(source)) {
      throw httpError(404, 'unknown webhook source');
    }
    if (!this.verifyToken(source, token, payload)) {
      throw httpError(401, 'invalid webhook token');
    }
    let normalized;
    try {
      normalized = normalizeWebhook(source, payload, { query });
    } catch (error) {
      throw httpError(400, errorText(error));
    }
    if (normalized.actions.length && Object.hasOwn(this.libraryVersion, source)) {
      this.libraryVersion[source] += 1;
    }
    const receivedAt = new Date().toISOString();
    this.eventChain = this.eventChain
      .then(() => this.processWebhook(normalized, { receivedAt }))
      .catch((error) => {
        this.logger.error?.(`webhook processing failed: ${errorText(error)}`);
      });
    return { ok: true, accepted: true, eventType: normalized.eventType };
  }

  async processWebhook(normalized, { receivedAt } = {}) {
    const summary = summarizeWebhook(normalized);
    const { source, eventType } = normalized;
    const atField = receivedAt ? { at: receivedAt } : {};
    try {
      if (normalized.test) {
        this.recordEvent({ kind: 'webhook', source, eventType, summary: 'Test webhook received', ok: true, ...atField });
        return;
      }
      if (normalized.ignored) {
        this.recordEvent({ kind: 'webhook', source, eventType, summary: normalized.reason || 'Ignored', ok: true, ...atField });
        return;
      }
      const warnings = [];
      const beforeJobs = snapshotQueue(this.queue);
      // A Download can list the old file by path alone in deletedFiles.
      // Never delete the replacement just registered at that same path.
      const imported = new Set();
      const mapped = value => normalizePath(mapArrPath(value, this.settings.getPathMappings()));
      for (const action of normalized.actions) {
        if (action.type === 'file-upsert' && action.file.path) imported.add(mapped(action.file.path));
        if (action.type === 'file-delete' && action.path && imported.has(mapped(action.path))) continue;
        await this.applyAction(action, warnings);
      }
      this.persistNow();
      const outcomes = summarizeWebhookOutcomes(normalized.actions, beforeJobs, this.queue);
      const withOutcomes = outcomes.length > 0 ? `${summary} · ${outcomes.join(', ')}` : summary;
      const finalSummary = (warnings.length > 0 ? `${withOutcomes} (${warnings.join('; ')})` : withOutcomes).slice(0, 500);
      this.recordEvent({
        kind: 'webhook',
        source,
        eventType,
        summary: finalSummary,
        ok: true,
        ...atField,
      });
    } catch (error) {
      this.recordEvent({ kind: 'webhook', source, eventType, summary, ok: false, error: errorText(error), ...atField });
    }
  }

  ensureTitle(action) {
    let title = this.state.titles[action.sourceId];
    if (title) return title;
    title = this.library.upsertTitle({
      sourceId: action.sourceId,
      source: action.source,
      kind: action.source === 'sonarr' ? 'series' : 'movie',
      title: action.sourceId,
      path: null,
    });
    return title;
  }

  async applyAction(action, warnings = []) {
    if (!action || typeof action !== 'object') return;
    switch (action.type) {
      case 'title-upsert': {
        const previous = this.state.titles[action.title.sourceId] ?? null;
        const wasEligible = previous ? this.library.isTitleMonitored(previous) : false;
        const title = this.library.upsertTitle(action.title);
        if (!title) return;
        const eligible = this.library.isTitleMonitored(title);
        const becameMonitored = Boolean(previous) && eligible && !wasEligible;
        const scanned = Boolean((action.scanFolder || becameMonitored) && eligible);
        if (scanned) {
          await this.library.scanTitleFolder(title, { inspectDialogue: false });
        }
        this.library.evaluateTitle(title, {
          kick: false,
          autoQueue: scanned,
          autoContextQueue: scanned,
          reportSourceIssues: scanned,
        });
        this.persistNow();
        this.kick();
        return;
      }
      case 'title-delete': {
        this.queue.removeForTitle(action.sourceId, {
          reason: `Title removed from ${action.source || 'library'}`,
        });
        if (this.state.titles[action.sourceId]) {
          delete this.state.titles[action.sourceId];
        }
        this.persistNow();
        return;
      }
      case 'file-upsert': {
        const title = this.ensureTitle(action);
        await this.library.upsertFileFromMeta(title, action.file, { inspectDialogue: false });
        const mappedPath = normalizePath(mapArrPath(action.file.path, this.settings.getPathMappings()));
        this.library.evaluateTitle(title, {
          kick: false,
          autoQueue: true,
          autoQueuePaths: mappedPath ? new Set([mappedPath]) : null,
          reportSourceIssues: true,
          reportSourceIssuePaths: mappedPath ? new Set([mappedPath]) : null,
        });
        this.persistNow();
        this.kick();
        return;
      }
      case 'file-delete': {
        const title = this.state.titles[action.sourceId];
        if (!title) return;
        const mappings = this.settings.getPathMappings();
        const mappedPath = action.path ? normalizePath(mapArrPath(action.path, mappings)) : '';
        let match = null;
        for (const file of Object.values(title.files || {})) {
          if (action.arrFileId != null && file.arrFileId != null && String(file.arrFileId) === String(action.arrFileId)) {
            match = file;
            break;
          }
          if ((action.arrFileId == null || file.arrFileId == null) && mappedPath && file.path === mappedPath) {
            match = file;
            break;
          }
          if (action.arrFileId == null && !match && action.relativePath
            && file.relativePath === normalizePath(action.relativePath)) {
            match = file;
          }
        }
        if (match) {
          delete title.files[match.id];
          this.queue.removeForFile(match.path, { reason: 'Media file was removed from the library' });
          await this.library.invalidateMedia(match);
        } else if (mappedPath && !Object.values(title.files || {}).some((file) => file.path === mappedPath)) {
          this.queue.removeForFile(mappedPath, { reason: 'Media file was removed from the library' });
        }
        this.library.evaluateTitle(title, { kick: false });
        this.persistNow();
        return;
      }
      case 'file-rename': {
        const title = this.ensureTitle(action);
        const mappings = this.settings.getPathMappings();
        const previousPath = action.previousPath
          ? normalizePath(mapArrPath(action.previousPath, mappings))
          : '';
        const oldFile = Object.values(title.files || {}).find((file) => (
          (previousPath && file.path === previousPath)
          || (action.previousRelativePath && file.relativePath === normalizePath(action.previousRelativePath))
        ));
        // A delayed rename must not remove a newer import at the old path.
        if (oldFile?.arrFileId != null && action.file.arrFileId != null
            && String(oldFile.arrFileId) !== String(action.file.arrFileId)) return;
        if (oldFile) {
          delete title.files[oldFile.id];
          this.queue.removeForFile(oldFile.path, { reason: 'Media file was renamed' });
          await this.library.invalidateMedia(oldFile);
        }
        if (previousPath && !oldFile) {
          this.queue.removeForFile(previousPath, { reason: 'Media file was renamed' });
        }
        const meta = { ...action.file };
        if (oldFile) {
          if (meta.seasonNumber == null) meta.seasonNumber = oldFile.seasonNumber ?? null;
          if (meta.episodeNumber == null) meta.episodeNumber = oldFile.episodeNumber ?? null;
          if (meta.episodeTitle == null) meta.episodeTitle = oldFile.episodeTitle ?? null;
          if (meta.arrFileId == null) meta.arrFileId = oldFile.arrFileId ?? null;
        }
        await this.library.upsertFileFromMeta(title, meta, { inspectDialogue: false });
        const newPath = normalizePath(mapArrPath(meta.path, mappings));
        this.library.evaluateTitle(title, {
          kick: false,
          autoQueue: true,
          autoQueuePaths: newPath ? new Set([newPath]) : null,
          reportSourceIssues: true,
          reportSourceIssuePaths: newPath ? new Set([newPath]) : null,
        });
        this.persistNow();
        this.kick();
        return;
      }
      case 'rescan-path': {
        await this.library.rescanMappedPath(action.path, { warnings });
        this.persistNow();
        this.kick();
        return;
      }
      default: {
        const message = `unknown webhook action: ${action.type}`;
        this.logger.warn?.(message);
        warnings.push(message);
      }
    }
  }
}

module.exports = { WebhookService, summarizeWebhook };

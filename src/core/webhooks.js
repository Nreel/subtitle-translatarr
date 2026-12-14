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
    this.eventChain = this.eventChain
      .then(() => this.processWebhook(normalized))
      .catch((error) => {
        this.logger.error?.(`webhook processing failed: ${errorText(error)}`);
      });
    return { ok: true, accepted: true, eventType: normalized.eventType };
  }

  async processWebhook(normalized) {
    const summary = summarizeWebhook(normalized);
    const { source, eventType } = normalized;
    try {
      if (normalized.test) {
        this.recordEvent({ source, eventType, summary: 'Test webhook received', ok: true });
        return;
      }
      if (normalized.ignored) {
        this.recordEvent({ source, eventType, summary: normalized.reason || 'Ignored', ok: true });
        return;
      }
      const warnings = [];
      for (const action of normalized.actions) {
        await this.applyAction(action, warnings);
      }
      this.persistNow();
      this.recordEvent({
        source,
        eventType,
        summary: warnings.length > 0 ? `${summary} (${warnings.join('; ')})` : summary,
        ok: true,
      });
    } catch (error) {
      this.recordEvent({ source, eventType, summary, ok: false, error: errorText(error) });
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
        const title = this.library.upsertTitle(action.title);
        if (!title) return;
        if (action.scanFolder) await this.library.scanTitleFolder(title);
        this.library.evaluateTitle(title, { kick: false, autoQueue: Boolean(action.scanFolder) });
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
        await this.library.upsertFileFromMeta(title, action.file);
        const mappedPath = normalizePath(mapArrPath(action.file.path, this.settings.getPathMappings()));
        this.library.evaluateTitle(title, {
          kick: false,
          autoQueue: true,
          autoQueuePaths: mappedPath ? new Set([mappedPath]) : null,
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
          if (action.arrFileId != null && file.arrFileId === action.arrFileId) {
            match = file;
            break;
          }
          if (action.arrFileId == null && mappedPath && file.path === mappedPath) {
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
        if (oldFile) {
          delete title.files[oldFile.id];
          this.queue.removeForFile(oldFile.path, { reason: 'Media file was renamed' });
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
        await this.library.upsertFileFromMeta(title, meta);
        const newPath = normalizePath(mapArrPath(meta.path, mappings));
        this.library.evaluateTitle(title, {
          kick: false,
          autoQueue: true,
          autoQueuePaths: newPath ? new Set([newPath]) : null,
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
      default:
        this.logger.warn?.(`unknown webhook action: ${action.type}`);
    }
  }
}

module.exports = { WebhookService, summarizeWebhook };

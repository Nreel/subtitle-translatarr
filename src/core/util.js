'use strict';

const crypto = require('node:crypto');
const path = require('node:path');

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizePath(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  return value.replace(/\\/g, '/');
}

function fileIdFor(filePath) {
  return `f_${crypto.createHash('sha256').update(filePath).digest('hex').slice(0, 16)}`;
}

function errorText(error) {
  return error && typeof error.message === 'string' ? error.message : String(error);
}

function createCancelledError() {
  const error = new Error('cancelled');
  error.cancelled = true;
  return error;
}

/** True when an operation stopped because its AbortSignal fired (or a callee reported it). */
function isCancelledError(error, signal = null) {
  if (signal?.aborted) return true;
  if (!error || typeof error !== 'object') return false;
  if (error.cancelled === true) return true;
  return error.name === 'AbortError' || error.code === 'ABORT_ERR' || error.message === 'cancelled';
}

function trackLabel(track) {
  if (!track) return null;
  const guessCode = track.guess?.code || track.guess?.lmCode || null;
  const lang = track.language?.code || track.languageTag || guessCode || 'und';
  const guessed = !track.language?.code && guessCode ? ` (guessed)` : '';
  const source = track.source === 'sidecar'
    ? (track.fileName || 'sidecar')
    : `embedded #${track.ordinal ?? 0}${track.title ? ` (${track.title})` : ''}`;
  const format = track.format ? ` .${track.format}` : '';
  return `${lang}${guessed} — ${source}${format}`;
}

/** True when an error means the backend itself could not be reached / answered. */
function isBackendUnavailableError(error) {
  if (!error) return false;
  if (error.retryableBackend === true) return true;
  if (error.name === 'OpenAICompatibleError') return error.retryable === true;
  const message = String(error.message ?? '');
  return /Cannot reach|request timed out|fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|socket hang up|network/i.test(message);
}

/** Keep the context-generation prompt bounded. */
function compactMetadataForPrompt(metadata) {
  if (!isPlainObject(metadata)) return null;
  const strings = (value, limit) => (Array.isArray(value) ? value : [])
    .filter((entry) => typeof entry === 'string' && entry.trim())
    .slice(0, limit);
  const characters = (Array.isArray(metadata.characters) ? metadata.characters : [])
    .filter((entry) => isPlainObject(entry))
    .slice(0, 12)
    .map((entry) => ({
      name: typeof entry.name === 'string' ? entry.name : '',
      nativeName: typeof entry.nativeName === 'string' ? entry.nativeName : '',
      role: typeof entry.role === 'string' ? entry.role : '',
      gender: typeof entry.gender === 'string' ? entry.gender : '',
      age: typeof entry.age === 'string' ? entry.age : '',
      aliases: strings(entry.aliases, 6),
      description: typeof entry.description === 'string' ? entry.description.slice(0, 350) : '',
    }));
  const sources = (Array.isArray(metadata.sources) ? metadata.sources : [])
    .filter((entry) => isPlainObject(entry))
    .map((entry) => ({
      providerName: entry.providerName ?? entry.providerId ?? '',
      title: entry.title ?? '',
      url: entry.url ?? '',
    }));
  return {
    providerName: typeof metadata.providerName === 'string' ? metadata.providerName : '',
    title: typeof metadata.title === 'string' ? metadata.title : '',
    originalTitle: typeof metadata.originalTitle === 'string' ? metadata.originalTitle : '',
    altTitles: strings(metadata.altTitles, 8),
    year: metadata.year ?? null,
    kind: metadata.kind ?? '',
    seasonNumber: Number.isFinite(metadata.seasonNumber)
      ? Math.trunc(metadata.seasonNumber)
      : (isPlainObject(metadata.episode) && Number.isFinite(metadata.episode.season)
        ? Math.trunc(metadata.episode.season)
        : null),
    seasonLabel: typeof metadata.seasonLabel === 'string' ? metadata.seasonLabel : '',
    overview: typeof metadata.overview === 'string' ? metadata.overview.slice(0, 1600) : '',
    genres: strings(metadata.genres, 12),
    tags: strings(metadata.tags, 16),
    creators: strings(metadata.creators, 8),
    sources,
    episode: isPlainObject(metadata.episode) ? metadata.episode : null,
    characters,
  };
}

/** Short display label for a file path. */
function baseName(filePath) {
  return path.posix.basename(normalizePath(filePath));
}

module.exports = {
  isPlainObject,
  httpError,
  normalizePath,
  fileIdFor,
  errorText,
  createCancelledError,
  isCancelledError,
  trackLabel,
  isBackendUnavailableError,
  compactMetadataForPrompt,
  baseName,
};

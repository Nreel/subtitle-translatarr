'use strict';

const { parseSeasonEpisode } = require('./context');

const ARR_SOURCES = new Set(['sonarr', 'radarr', 'bazarr']);

const IGNORED_EVENTS = new Set([
  'Grab',
  'Health',
  'HealthRestored',
  'ApplicationUpdate',
  'ManualInteractionRequired',
]);

const BAZARR_PATH_FIELDS = [
  'path',
  'filePath',
  'file_path',
  'moviePath',
  'movie_path',
  'episodePath',
  'episode_path',
  'seriesPath',
  'series_path',
];

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function monitoredFlag(value) {
  return typeof value?.monitored === 'boolean' ? value.monitored : null;
}

function cleanMapping(value) {
  if (typeof value !== 'string') return '';
  let s = value.trim().replace(/\\/g, '/');
  if (!s) return '';
  while (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
  return s;
}

/**
 * Normalize path mappings to `{ from, to }` with forward slashes and no
 * trailing slash (root '/' is preserved).
 */
function normalizeMappings(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (!isPlainObject(item)) continue;
    const from = cleanMapping(item.from);
    const to = cleanMapping(item.to);
    if (!from || !to) continue;
    out.push({ from, to });
  }
  return out;
}

/**
 * Translate an ARR host path into the container path using the longest matching
 * `from` prefix on a path boundary. Unmatched and empty mappings still return a
 * forward-slash normalized path so container paths stay POSIX.
 */
function mapArrPath(filePath, mappings) {
  if (typeof filePath !== 'string' || filePath === '') return '';
  const normalized = filePath.replace(/\\/g, '/');
  const list = normalizeMappings(mappings);
  let best = null;
  for (const mapping of list) {
    const { from } = mapping;
    if (from === '/') {
      if (!best || best.from.length < 1) best = mapping;
      continue;
    }
    if (normalized === from || normalized.startsWith(`${from}/`)) {
      if (!best || mapping.from.length > best.from.length) best = mapping;
    }
  }
  if (!best) return normalized;

  const to = best.to;
  let rest;
  if (best.from === '/') {
    rest = normalized === '/' ? '' : normalized;
  } else {
    rest = normalized.slice(best.from.length);
  }
  if (to === '/' || to === '') return rest || '/';
  if (!rest) return to;
  return rest.startsWith('/') ? `${to}${rest}` : `${to}/${rest}`;
}

function joinArrPath(folder, relative) {
  const f = typeof folder === 'string' ? folder.trim() : '';
  const r = typeof relative === 'string' ? relative.trim() : '';
  if (!f && !r) return null;
  if (!f) return r.replace(/\\/g, '/');
  if (!r) return f;
  const left = f.replace(/\\/g, '/').replace(/\/+$/, '');
  const right = r.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!left) return `/${right}`;
  return `${left}/${right}`;
}

function filePathFor(fileObj, folder) {
  if (!isPlainObject(fileObj)) {
    return { arrFileId: null, path: null, relativePath: null };
  }
  const relativePath = typeof fileObj.relativePath === 'string' && fileObj.relativePath
    ? fileObj.relativePath
    : null;
  const direct = typeof fileObj.path === 'string' && fileObj.path ? fileObj.path : null;
  const path = direct || joinArrPath(folder, relativePath) || null;
  return {
    arrFileId: fileObj.id ?? null,
    path,
    relativePath,
  };
}

function resolveEpisode(episodes, relativePath, path) {
  if (!Array.isArray(episodes) || episodes.length === 0) return null;
  if (episodes.length === 1) {
    return isPlainObject(episodes[0]) ? episodes[0] : null;
  }
  const parsed = parseSeasonEpisode(relativePath, path);
  if (parsed.seasonNumber === null) return null;
  const found = episodes.find(
    (ep) => isPlainObject(ep)
      && Number(ep.seasonNumber) === parsed.seasonNumber
      && (parsed.episodeNumber === null || Number(ep.episodeNumber) === parsed.episodeNumber),
  );
  return found || null;
}

function buildFile(fileObj, { folder, episodes = null, title = null }) {
  if (!isPlainObject(fileObj)) return null;
  const base = filePathFor(fileObj, folder);
  const linked = (episodes || []).filter(ep => base.arrFileId != null && ep?.episodeFileId != null
    && String(ep.episodeFileId) === String(base.arrFileId));
  const episode = resolveEpisode(linked.length ? linked : episodes, base.relativePath, base.path) || linked[0];
  const flags = linked.map(monitoredFlag).filter(flag => flag !== null);
  const episodeMonitored = flags.length ? flags.includes(true) : monitoredFlag(episode);
  const titleMonitored = monitoredFlag(title);
  return {
    arrFileId: base.arrFileId,
    path: base.path,
    relativePath: base.relativePath,
    seasonNumber: episode?.seasonNumber ?? null,
    episodeNumber: episode?.episodeNumber ?? null,
    episodeTitle: episode?.title ?? null,
    monitored: episodeMonitored !== null ? episodeMonitored : titleMonitored,
    quality: fileObj.quality ?? null,
    size: fileObj.size ?? null,
    sceneName: fileObj.sceneName ?? null,
  };
}

function arrSourceId(source, kind, item) {
  if (!isPlainObject(item)) return null;
  const primary = kind === 'series' ? item.tvdbId : item.tmdbId;
  const hasPrimary = Boolean(primary) && primary !== '0';
  const id = hasPrimary ? primary : item.id;
  if (id === undefined || id === null || id === '') return null;
  return `${source}:${id}`;
}

function buildTitle(source, kind, item) {
  if (!isPlainObject(item)) return null;
  const sourceId = arrSourceId(source, kind, item);
  if (!sourceId) return null;
  const folderPath = kind === 'movie'
    ? (item.folderPath ?? item.path ?? null)
    : (item.path ?? null);
  return {
    sourceId,
    source,
    arrId: item.id ?? null,
    kind,
    title: item.title ?? null,
    year: item.year ?? null,
    tvdbId: item.tvdbId ?? null,
    tmdbId: item.tmdbId ?? null,
    imdbId: item.imdbId ?? null,
    path: folderPath,
    overview: item.overview ?? null,
    genres: Array.isArray(item.genres) ? item.genres : [],
    images: Array.isArray(item.images) ? item.images : [],
    originalLanguage: item.originalLanguage ?? null,
    monitored: monitoredFlag(item),
  };
}

function titleUpsertAction(title, scanFolder) {
  return { type: 'title-upsert', title, scanFolder };
}

function fileUpsertAction(source, sourceId, file) {
  return { type: 'file-upsert', sourceId, source, file };
}

function fileDeleteAction(source, sourceId, fileObj, folder) {
  const info = filePathFor(fileObj, folder);
  return {
    type: 'file-delete',
    sourceId,
    source,
    arrFileId: info.arrFileId,
    path: info.path,
    relativePath: info.relativePath,
  };
}

function fileRenameAction(source, sourceId, entry, { folder, episodes, title = null }) {
  const file = buildFile(entry, { folder, episodes, title });
  if (!file) return null;
  const previousDirect = typeof entry.previousPath === 'string' && entry.previousPath
    ? entry.previousPath
    : null;
  const previousPath = previousDirect || joinArrPath(folder, entry.previousRelativePath) || null;
  return { type: 'file-rename', sourceId, source, file, previousPath };
}

function ignoredResult(source, eventType, reason) {
  return {
    source,
    eventType,
    actions: [],
    ignored: true,
    test: false,
    reason,
  };
}

function eventTypeOf(payload) {
  return typeof payload.eventType === 'string' ? payload.eventType : null;
}

function normalizeSonarr(payload) {
  const eventType = eventTypeOf(payload);
  if (eventType === 'Test') {
    return { source: 'sonarr', eventType, actions: [], ignored: false, test: true };
  }
  if (!eventType) return ignoredResult('sonarr', null, 'unknown event type');
  if (IGNORED_EVENTS.has(eventType)) {
    return ignoredResult('sonarr', eventType, 'event not relevant');
  }

  const series = isPlainObject(payload.series) ? payload.series : null;
  const sourceId = arrSourceId('sonarr', 'series', series);
  const folder = series?.path ?? null;
  const episodes = Array.isArray(payload.episodes) ? payload.episodes : null;
  const actions = [];

  switch (eventType) {
    case 'SeriesAdd': {
      const title = buildTitle('sonarr', 'series', series);
      if (title) actions.push(titleUpsertAction(title, true));
      return { source: 'sonarr', eventType, actions, ignored: false, test: false };
    }
    case 'SeriesDelete': {
      if (sourceId) {
        actions.push({
          type: 'title-delete',
          sourceId,
          source: 'sonarr',
          arrId: series?.id ?? null,
        });
      }
      return { source: 'sonarr', eventType, actions, ignored: false, test: false };
    }
    case 'Download': {
      const title = buildTitle('sonarr', 'series', series);
      if (title) actions.push(titleUpsertAction(title, false));
      let files = [];
      if (Array.isArray(payload.episodeFiles) && payload.episodeFiles.length > 0) {
        files = payload.episodeFiles;
      } else if (isPlainObject(payload.episodeFile)) {
        files = [payload.episodeFile];
      }
      for (const entry of files) {
        const file = buildFile(entry, { folder, episodes, title: series });
        if (file) actions.push(fileUpsertAction('sonarr', sourceId, file));
      }
      if (Array.isArray(payload.deletedFiles)) {
        for (const entry of payload.deletedFiles) {
          if (!isPlainObject(entry)) continue;
          actions.push(fileDeleteAction('sonarr', sourceId, entry, folder));
        }
      }
      return { source: 'sonarr', eventType, actions, ignored: false, test: false };
    }
    case 'Rename': {
      const title = buildTitle('sonarr', 'series', series);
      if (title) actions.push(titleUpsertAction(title, false));
      const renamed = Array.isArray(payload.renamedEpisodeFiles) ? payload.renamedEpisodeFiles : [];
      for (const entry of renamed) {
        if (!isPlainObject(entry)) continue;
        const action = fileRenameAction('sonarr', sourceId, entry, { folder, episodes, title: series });
        if (action) actions.push(action);
      }
      return { source: 'sonarr', eventType, actions, ignored: false, test: false };
    }
    case 'EpisodeFileDelete': {
      const entries = isPlainObject(payload.episodeFile) ? [payload.episodeFile]
        : (Array.isArray(payload.episodeFiles) ? payload.episodeFiles : []);
      for (const entry of entries) {
        if (isPlainObject(entry)) actions.push(fileDeleteAction('sonarr', sourceId, entry, folder));
      }
      return { source: 'sonarr', eventType, actions, ignored: false, test: false };
    }
    default:
      return ignoredResult('sonarr', eventType, `unknown event type: ${eventType}`);
  }
}

function normalizeRadarr(payload) {
  const eventType = eventTypeOf(payload);
  if (eventType === 'Test') {
    return { source: 'radarr', eventType, actions: [], ignored: false, test: true };
  }
  if (!eventType) return ignoredResult('radarr', null, 'unknown event type');
  if (IGNORED_EVENTS.has(eventType)) {
    return ignoredResult('radarr', eventType, 'event not relevant');
  }

  const movie = isPlainObject(payload.movie) ? payload.movie : null;
  const sourceId = arrSourceId('radarr', 'movie', movie);
  const folder = movie?.folderPath ?? movie?.path ?? null;
  const actions = [];

  switch (eventType) {
    case 'MovieAdded': {
      const title = buildTitle('radarr', 'movie', movie);
      if (title) actions.push(titleUpsertAction(title, true));
      return { source: 'radarr', eventType, actions, ignored: false, test: false };
    }
    case 'MovieDelete': {
      if (sourceId) {
        actions.push({
          type: 'title-delete',
          sourceId,
          source: 'radarr',
          arrId: movie?.id ?? null,
        });
      }
      return { source: 'radarr', eventType, actions, ignored: false, test: false };
    }
    case 'Download': {
      const title = buildTitle('radarr', 'movie', movie);
      if (title) actions.push(titleUpsertAction(title, false));
      if (isPlainObject(payload.movieFile)) {
        const file = buildFile(payload.movieFile, { folder, title: movie });
        if (file) actions.push(fileUpsertAction('radarr', sourceId, file));
      }
      if (Array.isArray(payload.deletedFiles)) {
        for (const entry of payload.deletedFiles) {
          if (!isPlainObject(entry)) continue;
          actions.push(fileDeleteAction('radarr', sourceId, entry, folder));
        }
      }
      return { source: 'radarr', eventType, actions, ignored: false, test: false };
    }
    case 'Rename': {
      const title = buildTitle('radarr', 'movie', movie);
      if (title) actions.push(titleUpsertAction(title, false));
      const renamed = Array.isArray(payload.renamedMovieFiles) ? payload.renamedMovieFiles : [];
      for (const entry of renamed) {
        if (!isPlainObject(entry)) continue;
        const action = fileRenameAction('radarr', sourceId, entry, { folder, episodes: null, title: movie });
        if (action) actions.push(action);
      }
      return { source: 'radarr', eventType, actions, ignored: false, test: false };
    }
    case 'MovieFileDelete': {
      if (isPlainObject(payload.movieFile)) {
        actions.push(fileDeleteAction('radarr', sourceId, payload.movieFile, folder));
      }
      return { source: 'radarr', eventType, actions, ignored: false, test: false };
    }
    default:
      return ignoredResult('radarr', eventType, `unknown event type: ${eventType}`);
  }
}

function firstNonEmptyString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function normalizeBazarr(payload, query) {
  const eventType = firstNonEmptyString(payload.eventType, payload.event_type) || 'SubtitleDownloaded';
  const language = firstNonEmptyString(query.language, payload.language, payload.subtitleLanguage);
  const merged = { ...payload, ...query };
  const candidates = [];

  for (const field of BAZARR_PATH_FIELDS) {
    if (typeof merged[field] === 'string') candidates.push(merged[field]);
  }
  for (const key of ['movie', 'series', 'episode']) {
    const nested = payload[key];
    if (isPlainObject(nested) && typeof nested.path === 'string') candidates.push(nested.path);
  }

  const paths = [];
  const seen = new Set();
  for (const value of candidates) {
    const path = value.trim();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    paths.push(path);
  }

  if (paths.length === 0) {
    return {
      source: 'bazarr',
      eventType,
      actions: [],
      ignored: true,
      test: false,
      reason: 'no media path in payload',
    };
  }

  // Bazarr Apprise payloads include both episodePath (the actual video file)
  // and seriesPath (its parent folder). Rescanning the whole series folder for
  // every downloaded episode is slow; when concrete media/subtitle file paths
  // are present, drop bare directory hints.
  const mediaPath = /\.(?:mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mpg|mpeg|ogv|flv|wmv|3gp|srt|ass|ssa|vtt)$/i;
  const filePaths = paths.filter((path) => mediaPath.test(path));
  const selectedPaths = filePaths.length > 0 ? filePaths : paths;

  const actions = selectedPaths.map((path) => ({ type: 'rescan-path', path, language }));
  return {
    source: 'bazarr',
    eventType,
    actions,
    ignored: false,
    test: false,
  };
}

/**
 * Normalize a Sonarr, Radarr or Bazarr webhook payload into a list of durable
 * queue actions. Pure: no I/O and no mutation of the input payload.
 */
function normalizeWebhook(source, payload, { query = {} } = {}) {
  if (!ARR_SOURCES.has(source)) {
    throw new Error(`unknown ARR source: ${source}`);
  }
  if (!isPlainObject(payload)) {
    throw new Error('webhook payload must be an object');
  }
  if (source === 'bazarr') {
    return normalizeBazarr(payload, isPlainObject(query) ? query : {});
  }
  return source === 'sonarr' ? normalizeSonarr(payload) : normalizeRadarr(payload);
}

module.exports = {
  normalizeMappings,
  mapArrPath,
  normalizeWebhook,
};

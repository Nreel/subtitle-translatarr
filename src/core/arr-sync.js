'use strict';

/**
 * Pull title metadata (series/movies) from Sonarr/Radarr v3 APIs so the
 * library list reflects the whole arr stack, not only titles seen in webhooks.
 * File discovery/translation remains driven by webhooks and per-title rescans.
 */

function normalizeArrUrl(value) {
  if (value === null || value === undefined) return null;
  let text = String(value).trim();
  if (!text) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^https?:\/\//i.test(text)) return null;
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    url.hash = '';
    url.search = '';
    const pathname = url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.host}${pathname}`;
  } catch {
    return null;
  }
}

function sourceId(source, entity) {
  if (!entity || typeof entity !== 'object') return null;
  if (source === 'sonarr') {
    if (entity.tvdbId && entity.tvdbId !== '0') return `sonarr:${entity.tvdbId}`;
    return entity.id != null ? `sonarr:${entity.id}` : null;
  }
  if (entity.tmdbId && entity.tmdbId !== '0') return `radarr:${entity.tmdbId}`;
  return entity.id != null ? `radarr:${entity.id}` : null;
}

function monitoredFlag(value) {
  return typeof value?.monitored === 'boolean' ? value.monitored : null;
}

function normalizeImages(images) {
  if (!Array.isArray(images)) return [];
  return images
    .filter((image) => image && typeof image === 'object')
    .map((image) => ({
      coverType: typeof image.coverType === 'string' ? image.coverType : '',
      url: typeof image.remoteUrl === 'string'
        ? image.remoteUrl
        : (typeof image.url === 'string' ? image.url : ''),
    }))
    .filter((image) => image.url);
}

function mapSonarrSeries(series) {
  if (!series || typeof series !== 'object') return null;
  const id = sourceId('sonarr', series);
  if (!id) return null;
  return {
    sourceId: id,
    source: 'sonarr',
    arrId: Number.isFinite(series.id) ? series.id : null,
    kind: 'series',
    title: typeof series.title === 'string' ? series.title.trim() : '',
    year: Number.isFinite(series.year) ? series.year : null,
    tvdbId: series.tvdbId ?? null,
    tmdbId: series.tmdbId ?? null,
    imdbId: typeof series.imdbId === 'string' && series.imdbId.trim() ? series.imdbId.trim() : null,
    path: typeof series.path === 'string' ? series.path : null,
    overview: typeof series.overview === 'string' ? series.overview : null,
    genres: Array.isArray(series.genres) ? series.genres.filter((genre) => typeof genre === 'string') : [],
    images: normalizeImages(series.images),
    originalLanguage: series.originalLanguage?.name ?? series.originalLanguage ?? null,
    monitored: monitoredFlag(series),
  };
}

function mapRadarrMovie(movie) {
  if (!movie || typeof movie !== 'object') return null;
  const id = sourceId('radarr', movie);
  if (!id) return null;
  return {
    sourceId: id,
    source: 'radarr',
    arrId: Number.isFinite(movie.id) ? movie.id : null,
    kind: 'movie',
    title: typeof movie.title === 'string' ? movie.title.trim() : '',
    year: Number.isFinite(movie.year) ? movie.year : null,
    tvdbId: null,
    tmdbId: movie.tmdbId ?? null,
    imdbId: typeof movie.imdbId === 'string' && movie.imdbId.trim() ? movie.imdbId.trim() : null,
    path: typeof movie.folderPath === 'string'
      ? movie.folderPath
      : (typeof movie.path === 'string' ? movie.path : null),
    overview: typeof movie.overview === 'string' ? movie.overview : null,
    genres: Array.isArray(movie.genres) ? movie.genres.filter((genre) => typeof genre === 'string') : [],
    images: normalizeImages(movie.images),
    originalLanguage: movie.originalLanguage?.name ?? movie.originalLanguage ?? null,
    monitored: monitoredFlag(movie),
  };
}

async function fetchJson(url, apiKey, { fetchImpl = globalThis.fetch, timeoutMs = 15_000, signal } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch is not available');
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason ?? 'cancelled');
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason ?? 'cancelled');
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error('request timed out')), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      let detail = text.slice(0, 200).trim();
      try {
        const parsed = JSON.parse(text);
        detail = parsed?.message || parsed?.error || detail;
      } catch {
        // keep raw text snippet
      }
      throw new Error(`returned ${response.status}${detail ? `: ${detail}` : ''}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('returned invalid JSON');
    }
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(signal?.aborted ? 'cancelled' : 'request timed out');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

async function runScoped(source, url, apiKey, fetchImpl, timeoutMs, signal, pathname) {
  const normalizedUrl = normalizeArrUrl(url);
  if (!normalizedUrl) throw new Error(`${source === 'sonarr' ? 'Sonarr' : 'Radarr'} URL is not configured`);
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new Error(`${source === 'sonarr' ? 'Sonarr' : 'Radarr'} API key is not configured`);
  }
  return fetchJson(`${normalizedUrl}${pathname}`, apiKey.trim(), { fetchImpl, timeoutMs, signal });
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const run = async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  };
  const count = Math.max(1, Math.min(limit, items.length || 1));
  await Promise.all(Array.from({ length: count }, () => run()));
  return results;
}

function joinRemotePath(folder, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath.trim()) return null;
  if (typeof folder !== 'string' || !folder.trim()) return relativePath;
  return `${folder.replace(/[\\/]+$/, '')}/${relativePath.replace(/^[\\/]+/, '')}`;
}

function episodeInfoMap(episodes) {
  const byFile = new Map();
  if (!Array.isArray(episodes)) return byFile;
  for (const episode of episodes) {
    if (!episode || typeof episode !== 'object') continue;
    const fileId = episode.episodeFileId;
    if (fileId == null || fileId === 0) continue;
    const key = String(fileId);
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key).push(episode);
  }
  return byFile;
}

function pickEpisode(episodes) {
  if (!Array.isArray(episodes) || episodes.length === 0) return null;
  return episodes.slice().sort((a, b) => (
    (Number(a.seasonNumber) || 0) - (Number(b.seasonNumber) || 0)
    || (Number(a.episodeNumber) || 0) - (Number(b.episodeNumber) || 0)
  ))[0];
}

function mapSonarrFiles(series, episodeFiles, episodes) {
  if (!Array.isArray(episodeFiles)) return [];
  const byFile = episodeInfoMap(episodes);
  const files = [];
  for (const entry of episodeFiles) {
    if (!entry || typeof entry !== 'object') continue;
    const relativePath = typeof entry.relativePath === 'string' ? entry.relativePath : null;
    const filePath = typeof entry.path === 'string' && entry.path
      ? entry.path
      : joinRemotePath(series?.path, relativePath);
    if (!filePath) continue;
    const linked = byFile.get(String(entry.id)) || [];
    const episode = pickEpisode(linked);
    const flags = linked.map(monitoredFlag).filter(flag => flag !== null);
    const episodeMonitored = flags.length ? flags.includes(true) : null;
    const seriesMonitored = monitoredFlag(series);
    files.push({
      arrFileId: entry.id ?? null,
      path: filePath,
      relativePath,
      seasonNumber: entry.seasonNumber ?? episode?.seasonNumber ?? null,
      episodeNumber: episode?.episodeNumber ?? null,
      episodeTitle: episode?.title ?? null,
      monitored: episodes === null ? null : (episodeMonitored ?? seriesMonitored),
      size: Number.isFinite(entry.size) ? entry.size : null,
    });
  }
  return files;
}

function mapRadarrFiles(movie) {
  const file = movie && typeof movie === 'object' ? movie.movieFile : null;
  if (!file || typeof file !== 'object') return [];
  const relativePath = typeof file.relativePath === 'string' ? file.relativePath : null;
  const filePath = typeof file.path === 'string' && file.path
    ? file.path
    : joinRemotePath(movie.folderPath || movie.path, relativePath);
  if (!filePath) return [];
  return [{
    arrFileId: file.id ?? null,
    path: filePath,
    relativePath,
    seasonNumber: null,
    episodeNumber: null,
    episodeTitle: null,
    monitored: monitoredFlag(movie),
    size: Number.isFinite(file.size) ? file.size : null,
  }];
}


/**
 * Lightweight availability/credential probe for a Sonarr/Radarr connection.
 * Uses /api/v3/system/status (small response, no library scan).
 */
async function testArrConnection(
  source,
  connection = {},
  { fetchImpl = globalThis.fetch, timeoutMs = 8000, signal } = {},
) {
  if (source !== 'sonarr' && source !== 'radarr') throw new Error(`unknown arr source: ${source}`);
  const label = source === 'sonarr' ? 'Sonarr' : 'Radarr';
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();
  const base = (fields) => ({
    ok: false,
    error: null,
    latencyMs: Math.max(0, Date.now() - startedAt),
    checkedAt,
    detail: null,
    ...fields,
  });
  const url = normalizeArrUrl(connection?.url);
  const apiKey = typeof connection?.apiKey === 'string' ? connection.apiKey.trim() : '';
  if (!url) return base({ error: `${label} URL is not configured` });
  if (!apiKey) return base({ error: `${label} API key is not configured` });
  try {
    const data = await fetchJson(`${url}/api/v3/system/status`, apiKey, { fetchImpl, timeoutMs, signal });
    return base({
      ok: true,
      detail: {
        appName: typeof data?.appName === 'string' && data.appName ? data.appName : label,
        version: typeof data?.version === 'string' && data.version ? data.version : null,
      },
    });
  } catch (error) {
    return base({ error: `${label} API ${error?.message || String(error)}` });
  }
}

async function fetchRawList(source, { url, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 15_000, signal } = {}) {
  const endpoint = source === 'sonarr' ? '/api/v3/series' : '/api/v3/movie';
  const label = source === 'sonarr' ? 'Sonarr' : 'Radarr';
  let data;
  try {
    data = await runScoped(source, url, apiKey, fetchImpl, timeoutMs, signal, endpoint);
  } catch (error) {
    throw new Error(`${label} API ${error.message}`);
  }
  if (!Array.isArray(data)) throw new Error(`${label} API returned an unexpected response`);
  return data;
}

async function fetchArrTitles({
  source,
  url,
  apiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15_000,
  signal,
} = {}) {
  if (source !== 'sonarr' && source !== 'radarr') throw new Error(`unknown arr source: ${source}`);
  const data = await fetchRawList(source, { url, apiKey, fetchImpl, timeoutMs, signal });
  const mapper = source === 'sonarr' ? mapSonarrSeries : mapRadarrMovie;
  const titles = [];
  const seen = new Set();
  for (const entry of data) {
    const title = mapper(entry);
    if (!title || !title.title || seen.has(title.sourceId)) continue;
    seen.add(title.sourceId);
    titles.push(title);
  }
  return titles;
}

/**
 * Fetch titles and their file lists (metadata only, no probing). Sonarr
 * episode files and episode titles come from per-series API calls; Radarr
 * movie files are embedded in the movie resources.
 */
async function fetchArrLibrary({
  source,
  url,
  apiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15_000,
  signal,
  fileConcurrency = 6,
} = {}) {
  if (source !== 'sonarr' && source !== 'radarr') throw new Error(`unknown arr source: ${source}`);
  const data = await fetchRawList(source, { url, apiKey, fetchImpl, timeoutMs, signal });
  // The caller treats this list as authoritative for title deletion.
  const mapTitle = source === 'sonarr' ? mapSonarrSeries : mapRadarrMovie;
  if (data.some(row => !mapTitle(row)?.title)) {
    throw new Error('Incomplete title list. Refusing to remove library entries.');
  }
  const warnings = [];
  if (source === 'radarr') {
    const titles = [];
    const seen = new Set();
    for (const movie of data) {
      const title = mapRadarrMovie(movie);
      if (!title || !title.title || seen.has(title.sourceId)) continue;
      seen.add(title.sourceId);
      title.files = mapRadarrFiles(movie);
      title.fileInventoryComplete = title.files.length > 0 || movie.hasFile === false;
      titles.push(title);
    }
    return { titles, warnings };
  }

  const entries = data.filter((series) => series && typeof series === 'object');
  const mapped = await mapLimit(entries, Math.max(1, Math.min(12, fileConcurrency)), async (series) => {
    const seriesId = series.id;
    let episodeFiles = [];
    let episodes = [];
    if (seriesId != null) {
      try {
        const value = await runScoped(
          source, url, apiKey, fetchImpl, timeoutMs, signal,
          `/api/v3/episodefile?seriesId=${encodeURIComponent(seriesId)}`,
        );
        if (!Array.isArray(value)) throw new Error('invalid episode file list');
        episodeFiles = value;
      } catch (error) {
        warnings.push(`Sonarr series ${series.title || seriesId}: episode files unavailable (${error.message})`);
      }
      try {
        const value = await runScoped(
          source, url, apiKey, fetchImpl, timeoutMs, signal,
          `/api/v3/episode?seriesId=${encodeURIComponent(seriesId)}`,
        );
        if (!Array.isArray(value)) throw new Error('invalid episode list');
        episodes = value;
      } catch (error) {
        // Preserve saved per-episode monitor flags during partial outages.
        episodes = null;
        warnings.push(`Sonarr series ${series.title || seriesId}: episodes unavailable (${error.message})`);
      }
    }
    const title = mapSonarrSeries(series);
    if (title) {
      title.files = mapSonarrFiles(series, episodeFiles, episodes);
      title.fileInventoryComplete = seriesId != null && title.files.length === episodeFiles.length;
    }
    return title;
  });

  const titles = [];
  const seen = new Set();
  for (const title of mapped) {
    if (!title || !title.title || seen.has(title.sourceId)) continue;
    seen.add(title.sourceId);
    titles.push(title);
  }
  return { titles, warnings };
}

module.exports = {
  normalizeArrUrl,
  mapSonarrSeries,
  mapRadarrMovie,
  mapSonarrFiles,
  mapRadarrFiles,
  fetchArrTitles,
  fetchArrLibrary,
  testArrConnection,
};

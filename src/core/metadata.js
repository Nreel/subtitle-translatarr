'use strict';

/**
 * Title metadata sources for generating translation context.
 *
 * Each provider is a small adapter around a public metadata API. The module
 * exposes a common search/fetch contract so the renderer and main process do
 * not need provider-specific knowledge, and keeps all network calls injectable
 * (`fetchImpl`) for deterministic tests.
 */

const ANILIST_URL = 'https://graphql.anilist.co';
const JIKAN_BASE = 'https://api.jikan.moe/v4';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const TVMAZE_BASE = 'https://api.tvmaze.com';
const OMDB_BASE = 'https://www.omdbapi.com/';

const KIND_VALUES = ['auto', 'series', 'movie', 'anime'];
const RESULT_KINDS = ['anime', 'movie', 'series', 'manga'];

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
};

function asString(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function cleanText(value) {
  return asString(value).replace(/\s+/g, ' ').trim();
}

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, code) => {
    if (code[0] === '#') {
      const hex = code[1] === 'x' || code[1] === 'X';
      const parsed = parseInt(hex ? code.slice(2) : code.slice(1), hex ? 16 : 10);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 0x10ffff) {
        try {
          return String.fromCodePoint(parsed);
        } catch {
          return match;
        }
      }
      return match;
    }
    const key = code.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : match;
  });
}

function stripHtml(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  text = text
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:b|i|em|strong|span|a|small|sup|sub|u|s|mark)(?:\s[^>]*)?\/?>/gi, '')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  text = decodeEntities(text);
  return text
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}

function uniqueStrings(values) {
  const seen = new Set();
  const out = [];
  for (const value of values ?? []) {
    const text = cleanText(value);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

const MAX_CHARACTERS_PER_SOURCE = 20;
const MAX_CHARACTER_DESCRIPTION_LENGTH = 1200;
const MAX_CHARACTER_ALIASES = 12;
const MAX_MERGED_CHARACTERS = 24;
const MAX_MERGED_OVERVIEW = 4000;
const MAX_MERGED_GENRES = 20;
const MAX_MERGED_TAGS = 40;
const MAX_MERGED_CREATORS = 16;

function sanitizeCharacterDescription(value) {
  if (value === null || value === undefined) return '';
  let text = stripHtml(value);
  text = text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > MAX_CHARACTER_DESCRIPTION_LENGTH) {
    text = text.slice(0, MAX_CHARACTER_DESCRIPTION_LENGTH).trim();
  }
  return text;
}

function parseYearValue(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }
  const match = String(value).match(/(?:18|19|20)\d{2}/);
  return match ? Number(match[0]) : null;
}

function parseNullableInt(value, label, { nonNegative = false } = {}) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || !Number.isInteger(number)) {
    throw new Error(`${label} must be an integer.`);
  }
  if (nonNegative && number < 0) {
    throw new Error(`${label} must be a non-negative integer.`);
  }
  return number;
}

function normalizeKind(kind) {
  if (kind === null || kind === undefined || kind === '') return 'auto';
  const value = String(kind).trim().toLowerCase();
  if (!KIND_VALUES.includes(value)) {
    throw new Error(`Invalid metadata kind: ${kind}`);
  }
  return value;
}

function normalizeResultKind(value, fallback = 'movie') {
  const raw = asString(value).toLowerCase();
  if (RESULT_KINDS.includes(raw)) return raw;
  if (raw === 'tv' || raw === 'show' || raw === 'television') return 'series';
  if (raw === 'film') return 'movie';
  return fallback;
}

function normalizeMediaKind(value, fallback = 'movie') {
  return normalizeResultKind(value, normalizeResultKind(fallback, 'movie'));
}

// ---------------------------------------------------------------------------
// Release name parsing
// ---------------------------------------------------------------------------

const MEDIA_EXTENSIONS = new Set([
  'mkv', 'mp4', 'm4v', 'avi', 'mov', 'wmv', 'webm', 'mpeg', 'mpg', 'flv', 'ts', 'm2ts', 'ogm', '3gp',
  'ass', 'ssa', 'srt', 'vtt', 'sub', 'idx', 'sup', 'nfo', 'txt',
]);

const RELEASE_TOKENS = new Set([
  '480p', '540p', '576p', '720p', '1080p', '1080i', '1440p', '2160p', '4k', '8k', 'uhd',
  'bluray', 'blu-ray', 'bdrip', 'brrip', 'bdremux', 'bdmux', 'remux',
  'web', 'web-dl', 'webdl', 'webrip', 'web-rip', 'hdtv', 'hdtvrip', 'pdtv', 'dvdrip', 'dvdscr', 'dvd',
  'hdr', 'hdr10', 'hdr10+', 'dv', 'dovi', 'sdr', 'imax',
  'x264', 'x265', 'h264', 'h265', 'hevc', 'avc', 'av1', 'xvid', 'divx', '10bit', '8bit', 'hi10p',
  'aac', 'aac2', 'ac3', 'eac3', 'dd', 'dd+', 'ddp', 'dts', 'dts-hd', 'dtshd', 'truehd', 'atmos', 'opus',
  'flac', 'mp3', 'pcm', '2ch', '6ch',
  'multi', 'multisub', 'multi-audio', 'dual', 'dual-audio', 'dub', 'sub', 'subbed', 'dubbed', 'hardsub', 'softsub',
  'proper', 'repack', 'rerip', 'internal', 'limited', 'extended', 'unrated', 'uncut',
  'remastered', 'directors', 'directorscut', 'dc', 'readnfo',
]);

const RELEASE_TOKEN_RE = /^(?:480p|540p|576p|720p|1080p|1080i|1440p|2160p|4k|8k|bluray|blu-ray|bdrip|brrip|web-?dl|webrip|hdtvrip?|dvdrip|remux|hdr10\+?|hdr|dovi|dv|imax|x264|x265|h264|h265|hevc|av1|xvid|divx|10bit|8bit|hi10p|aac|ac3|eac3|ddp\d*|dd\d*|dts(?:-hd)?|truehd|atmos|opus|flac|mp3|pcm|proper|repack|extended|unrated|uncut)(?:-|$)/i;

function isReleaseToken(rawToken) {
  const lower = String(rawToken)
    .toLowerCase()
    .replace(/^[^a-z0-9+]+/, '')
    .replace(/[^a-z0-9+]+$/, '');
  if (!lower) return false;
  if (RELEASE_TOKENS.has(lower)) return true;
  return RELEASE_TOKEN_RE.test(lower);
}

function stripExtension(name) {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return name;
  const ext = name.slice(dot + 1);
  if (/^[A-Za-z]{2,5}$/.test(ext) || MEDIA_EXTENSIONS.has(ext.toLowerCase())) {
    return name.slice(0, dot);
  }
  return name;
}

/**
 * Extract a likely title, year, season and episode from a media filename.
 * Strips path, extension, bracket groups, release/quality tokens and common
 * `SxxExx` / `NxNN` / year markers.
 */
function parseReleaseName(fileName) {
  let raw = asString(fileName);
  raw = raw.split(/[\\/]/).pop() || '';
  raw = stripExtension(raw);

  const withoutBrackets = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\(([^)]*)\)/g, (match, inner) => {
      const years = String(inner).match(/(?:18|19|20)\d{2}/g);
      return years ? ` ${years.join(' ')} ` : ' ';
    });

  const cleaned = withoutBrackets
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const result = { title: '', year: null, season: null, episode: null };
  if (!cleaned) return result;

  let season = null;
  let episode = null;
  let markerIndex = null;

  let match = /\bS(\d{1,2})\s*E(\d{1,4})\b/i.exec(cleaned);
  if (!match) match = /\bSeason\s+(\d{1,2})\s+Episode\s+(\d{1,4})\b/i.exec(cleaned);
  if (match) {
    season = Number(match[1]);
    episode = Number(match[2]);
    markerIndex = match.index;
  } else {
    match = /\b(\d{1,2})x(\d{2,4})\b/i.exec(cleaned);
    if (match) {
      season = Number(match[1]);
      episode = Number(match[2]);
      markerIndex = match.index;
    } else {
      match = /\bS(\d{1,2})\b/i.exec(cleaned);
      if (match) {
        season = Number(match[1]);
        markerIndex = match.index;
      }
    }
  }

  const tokens = [];
  const tokenRegex = /\S+/g;
  let tokenMatch;
  while ((tokenMatch = tokenRegex.exec(cleaned)) !== null) {
    tokens.push({ text: tokenMatch[0], index: tokenMatch.index });
  }

  let cutoff = tokens.length;
  if (markerIndex !== null) {
    const idx = tokens.findIndex((token) => token.index >= markerIndex);
    if (idx !== -1) cutoff = idx;
  }

  for (let i = 0; i < cutoff; i += 1) {
    if (isReleaseToken(tokens[i].text)) {
      cutoff = i;
      break;
    }
  }

  const yearAt = (token) => {
    const bare = token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    return /^(?:18|19|20)\d{2}$/.test(bare) ? Number(bare) : null;
  };

  let year = null;
  let yearIndex = -1;
  for (let i = 0; i < cutoff; i += 1) {
    const value = yearAt(tokens[i].text);
    if (value !== null) {
      year = value;
      yearIndex = i;
    }
  }
  if (yearIndex !== -1) {
    cutoff = yearIndex;
  } else {
    for (let i = cutoff; i < tokens.length; i += 1) {
      if (isReleaseToken(tokens[i].text)) continue;
      const value = yearAt(tokens[i].text);
      if (value !== null) {
        year = value;
        break;
      }
    }
  }

  const titleTokens = tokens
    .slice(0, cutoff)
    .map((token) => token.text.replace(/^[-–—:;,\s]+|[-–—:;,\s]+$/g, ''))
    .filter(Boolean);

  const title = titleTokens
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/[-–—:;,]+$/, '')
    .trim();

  return { title, year, season, episode };
}

// ---------------------------------------------------------------------------
// Provider descriptors
// ---------------------------------------------------------------------------

const PROVIDER_CONFIGS = [
  {
    descriptor: {
      id: 'anilist',
      name: 'AniList',
      description: 'Anime and manga database with synopsis, genres, tags and characters. No API key needed; best for anime.',
      specialties: ['anime'],
      requiresCredentials: false,
      credentialFields: [],
    },
    search: anilistSearch,
    fetch: anilistFetch,
    probe: anilistProbe,
  },
  {
    descriptor: {
      id: 'jikan',
      name: 'Jikan (MyAnimeList)',
      description: 'Anime and manga synopsis, genres, themes and characters. No API key needed, but rate-limited.',
      specialties: ['anime'],
      requiresCredentials: false,
      credentialFields: [],
    },
    search: jikanSearch,
    fetch: jikanFetch,
    probe: jikanProbe,
  },
  {
    descriptor: {
      id: 'tmdb',
      name: 'TMDB',
      description: 'Movies and TV overview, genres, keywords, cast and episode details. Best all-round source for live-action films and shows.',
      specialties: ['movies', 'series'],
      requiresCredentials: true,
      credentialFields: [
        {
          key: 'apiKey',
          label: 'TMDB API key',
          type: 'password',
          required: true,
          placeholder: 'v3 API key or v4 read access token',
        },
      ],
    },
    search: tmdbSearch,
    fetch: tmdbFetch,
    probe: tmdbProbe,
  },
  {
    descriptor: {
      id: 'tvmaze',
      name: 'TVmaze',
      description: 'TV series and episode guide with summaries, genres and cast. No API key needed; best for live-action TV.',
      specialties: ['series'],
      requiresCredentials: false,
      credentialFields: [],
    },
    search: tvmazeSearch,
    fetch: tvmazeFetch,
    probe: tvmazeProbe,
  },
  {
    descriptor: {
      id: 'omdb',
      name: 'OMDb (IMDb)',
      description: 'Movies and series plot, genre, director and writers from IMDb data.',
      specialties: ['movies', 'series'],
      requiresCredentials: true,
      credentialFields: [
        {
          key: 'apiKey',
          label: 'OMDb API key',
          type: 'password',
          required: true,
          placeholder: 'API key from omdbapi.com',
        },
      ],
    },
    search: omdbSearch,
    fetch: omdbFetch,
    probe: omdbProbe,
  },
];

const PROVIDER_MAP = new Map(PROVIDER_CONFIGS.map((config) => [config.descriptor.id, config]));

function cloneDescriptor(descriptor) {
  return {
    id: descriptor.id,
    name: descriptor.name,
    description: descriptor.description,
    specialties: [...descriptor.specialties],
    requiresCredentials: descriptor.requiresCredentials,
    credentialFields: descriptor.credentialFields.map((field) => ({ ...field })),
  };
}

function listProviders() {
  return PROVIDER_CONFIGS.map((config) => cloneDescriptor(config.descriptor));
}

function getProvider(id) {
  const config = PROVIDER_MAP.get(String(id ?? ''));
  return config ? cloneDescriptor(config.descriptor) : null;
}

function validateCredentials(config, credentials) {
  const values = credentials && typeof credentials === 'object' && !Array.isArray(credentials) ? credentials : {};
  for (const field of config.descriptor.credentialFields) {
    if (!field.required) continue;
    if (!asString(values[field.key])) {
      throw new Error(`${config.descriptor.name} requires an API key. Add it in the metadata source fields.`);
    }
  }
}

function resolveProviderConfig(providerId) {
  const id = asString(providerId);
  const config = PROVIDER_MAP.get(id);
  if (!config) throw new Error(`Unknown metadata provider: ${providerId}`);
  return config;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function buildUrl(base, params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${base}?${query}` : base;
}

async function readResponseBody(response) {
  if (response && typeof response.text === 'function') {
    const raw = await response.text();
    if (!raw || !raw.trim()) return { body: null, raw: '', invalid: false };
    try {
      return { body: JSON.parse(raw), raw, invalid: false };
    } catch {
      return { body: null, raw, invalid: true };
    }
  }
  if (response && typeof response.json === 'function') {
    try {
      return { body: await response.json(), raw: '', invalid: false };
    } catch {
      return { body: null, raw: '', invalid: true };
    }
  }
  return { body: null, raw: '', invalid: false };
}

function extractErrorMessage(body, raw) {
  if (body && typeof body === 'object') {
    const candidates = [
      body.error && typeof body.error === 'object' ? body.error.message : null,
      Array.isArray(body.errors) && body.errors[0] ? body.errors[0].message : null,
      typeof body.error === 'string' ? body.error : null,
      body.status_message,
      body.message,
      body.Error,
      body.detail,
    ];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    }
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  return '';
}

function isAbortError(error, signal) {
  return Boolean(signal && signal.aborted)
    || error?.name === 'AbortError'
    || error?.code === 'ABORT_ERR';
}

async function requestJson(providerName, fetchImpl, url, { method = 'GET', headers, body, signal } = {}) {
  let response;
  try {
    response = await fetchImpl(url, { method, headers, body, signal });
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    throw new Error(`${providerName} request failed: ${error?.message || String(error)}`);
  }

  const { body: payload, raw, invalid } = await readResponseBody(response);
  const status = Number(response?.status) || 0;
  const ok = response?.ok === undefined ? !(status >= 400) : Boolean(response.ok);

  if (!ok) {
    const detail = extractErrorMessage(payload, raw);
    const error = new Error(
      `${providerName} request failed (HTTP ${status || 'error'})${detail ? `: ${detail}` : ''}`,
    );
    error.status = status;
    error.provider = providerName;
    throw error;
  }

  if (invalid) {
    throw new Error(`${providerName} returned an invalid JSON response`);
  }
  return payload;
}

function resolveFetchImpl(fetchImpl) {
  const impl = fetchImpl ?? globalThis.fetch;
  if (typeof impl !== 'function') {
    throw new Error('No fetch implementation is available.');
  }
  return impl;
}

function graphQlError(providerName, body) {
  if (body && Array.isArray(body.errors) && body.errors.length) {
    const first = body.errors[0];
    const message = typeof first?.message === 'string' && first.message.trim()
      ? first.message.trim()
      : `${providerName} GraphQL request failed`;
    return new Error(`${providerName}: ${message}`);
  }
  return null;
}

// ---------------------------------------------------------------------------
// AniList
// ---------------------------------------------------------------------------

const ANILIST_SEARCH_QUERY = `query ($search: String, $seasonYear: Int) {
  Page(page: 1, perPage: 16) {
    media(search: $search, type: ANIME, seasonYear: $seasonYear, sort: SEARCH_MATCH) {
      id
      title { romaji english native }
      synonyms
      seasonYear
      startDate { year }
      format
      type
      description(asHtml: false)
    }
  }
}`;

const ANILIST_DETAIL_QUERY = `query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    title { romaji english native }
    synonyms
    seasonYear
    startDate { year }
    format
    type
    description(asHtml: false)
    genres
    tags { name rank isMediaSpoiler }
    studios(isMain: true) { nodes { name } }
    characters(page: 1, perPage: 20, sort: ROLE) {
      edges {
        role
        node {
          name { full native alternative }
          description(asHtml: false)
          gender
          age
          dateOfBirth { year month day }
        }
      }
    }
    siteUrl
  }
}`;

async function anilistRequest(query, variables, { fetchImpl, signal }) {
  const body = await requestJson('AniList', fetchImpl, ANILIST_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, variables }),
    signal,
  });
  const error = graphQlError('AniList', body);
  if (error) throw error;
  return body;
}

function anilistPrimaryTitle(title) {
  return cleanText(title?.english) || cleanText(title?.romaji) || cleanText(title?.native) || '';
}

function anilistAltTitles(title, synonyms, primary, original) {
  const excluded = new Set([primary.toLowerCase(), original.toLowerCase()].filter(Boolean));
  return uniqueStrings([
    title?.native,
    title?.romaji,
    title?.english,
    ...(Array.isArray(synonyms) ? synonyms : []),
  ]).filter((name) => !excluded.has(name.toLowerCase()));
}

async function anilistSearch({ query, year, kind, fetchImpl, signal }) {
  const variables = { search: query };
  if (year !== null) variables.seasonYear = year;
  const body = await anilistRequest(ANILIST_SEARCH_QUERY, variables, { fetchImpl, signal });
  const media = Array.isArray(body?.data?.Page?.media) ? body.data.Page.media : [];
  return media.map((item) => {
    const title = anilistPrimaryTitle(item?.title);
    const originalTitle = cleanText(item?.title?.native) || cleanText(item?.title?.romaji) || title;
    const isManga = String(item?.type || '').toUpperCase() === 'MANGA'
      || ['MANGA', 'NOVEL', 'ONE_SHOT'].includes(String(item?.format || '').toUpperCase());
    return {
      id: item?.id !== undefined && item?.id !== null ? String(item.id) : '',
      title,
      originalTitle,
      year: Number.isInteger(item?.seasonYear) ? item.seasonYear : parseYearValue(item?.startDate?.year),
      kind: isManga ? 'manga' : 'anime',
      overview: stripHtml(item?.description),
    };
  });
}

async function anilistFetch({ id, kind, season, episode, fetchImpl, signal }) {
  const trimmed = asString(id);
  if (!/^\d+$/.test(trimmed)) throw new Error(`Invalid AniList id: ${id}`);
  const numericId = Number(trimmed);
  const body = await anilistRequest(ANILIST_DETAIL_QUERY, { id: numericId }, { fetchImpl, signal });
  const item = body?.data?.Media;
  if (!item) throw new Error(`AniList title ${id} was not found.`);

  const title = anilistPrimaryTitle(item.title);
  const originalTitle = cleanText(item.title?.native) || cleanText(item.title?.romaji) || title;
  const format = String(item.format || '').toUpperCase();
  const isManga = String(item.type || '').toUpperCase() === 'MANGA'
    || ['MANGA', 'NOVEL', 'ONE_SHOT'].includes(format);

  const characters = Array.isArray(item.characters?.edges)
    ? item.characters.edges
      .map((edge) => {
        const node = edge?.node;
        const fullName = cleanText(node?.name?.full);
        const nativeName = cleanText(node?.name?.native);
        const alternatives = Array.isArray(node?.name?.alternative) ? node.name.alternative : [];
        const name = fullName || nativeName || cleanText(alternatives[0]);
        if (!name) return null;
        const excluded = new Set([fullName, nativeName, name].map((value) => value.toLowerCase()).filter(Boolean));
        const aliases = uniqueStrings(alternatives)
          .filter((alias) => !excluded.has(alias.toLowerCase()))
          .slice(0, MAX_CHARACTER_ALIASES);
        return normalizeCharacter({
          name,
          nativeName,
          role: edge?.role,
          description: node?.description,
          gender: node?.gender,
          age: node?.age,
          aliases,
        });
      })
      .filter(Boolean)
      .slice(0, MAX_CHARACTERS_PER_SOURCE)
    : [];

  const studios = Array.isArray(item.studios?.nodes)
    ? item.studios.nodes.map((studio) => studio?.name)
    : [];

  const episodeInfo = season !== null || episode !== null
    ? { season: season ?? 1, episode: episode ?? null, title: '', overview: '' }
    : null;

  return {
    id: String(item.id ?? trimmed),
    title,
    originalTitle,
    altTitles: anilistAltTitles(item.title, item.synonyms, title, originalTitle),
    year: Number.isInteger(item.seasonYear) ? item.seasonYear : parseYearValue(item.startDate?.year),
    kind: isManga ? 'manga' : 'anime',
    overview: stripHtml(item.description),
    genres: uniqueStrings(Array.isArray(item.genres) ? item.genres : []),
    tags: uniqueStrings(Array.isArray(item.tags) ? item.tags.map((tag) => tag?.name) : []),
    characters,
    creators: uniqueStrings(studios),
    episode: episodeInfo,
    url: cleanText(item.siteUrl) || `https://anilist.co/${isManga ? 'manga' : 'anime'}/${trimmed}`,
  };
}

// ---------------------------------------------------------------------------
// Jikan (MyAnimeList)
// ---------------------------------------------------------------------------

async function jikanSearch({ query, year, kind, fetchImpl, signal }) {
  const params = { q: query, limit: 10 };
  if (kind === 'movie') params.type = 'movie';
  else if (kind === 'series') params.type = 'tv';
  if (year !== null) {
    params.start_date = `${year}-01-01`;
    params.end_date = `${year}-12-31`;
  }
  const url = buildUrl(`${JIKAN_BASE}/anime`, params);
  const body = await requestJson('Jikan', fetchImpl, url, { headers: { Accept: 'application/json' }, signal });
  const list = Array.isArray(body?.data) ? body.data : [];
  return list.map((item) => {
    const title = cleanText(item?.title_english) || cleanText(item?.title) || cleanText(item?.title_japanese);
    const originalTitle = cleanText(item?.title_japanese) || cleanText(item?.title) || title;
    return {
      id: item?.mal_id !== undefined && item?.mal_id !== null ? String(item.mal_id) : '',
      title,
      originalTitle,
      year: parseYearValue(item?.year ?? item?.aired?.prop?.from?.year),
      kind: 'anime',
      overview: stripHtml(item?.synopsis),
    };
  });
}

async function jikanFetch({ id, season, episode, fetchImpl, signal }) {
  const encoded = encodeURIComponent(asString(id) || String(id));
  const url = `${JIKAN_BASE}/anime/${encoded}`;
  const body = await requestJson('Jikan', fetchImpl, url, { headers: { Accept: 'application/json' }, signal });
  const data = body?.data;
  if (!data) throw new Error(`Jikan title ${id} was not found.`);

  const title = cleanText(data.title_english) || cleanText(data.title) || cleanText(data.title_japanese);
  const originalTitle = cleanText(data.title_japanese) || cleanText(data.title) || title;
  const knownTitles = uniqueStrings([
    data.title,
    data.title_english,
    data.title_japanese,
    ...(Array.isArray(data.title_synonyms) ? data.title_synonyms : []),
    ...(Array.isArray(data.titles) ? data.titles.map((entry) => entry?.title) : []),
  ]);
  const altTitles = knownTitles.filter((name) => {
    const lower = name.toLowerCase();
    return lower !== title.toLowerCase() && lower !== originalTitle.toLowerCase();
  });

  let characters = [];
  try {
    const charactersUrl = `${JIKAN_BASE}/anime/${encoded}/characters`;
    const charactersBody = await requestJson('Jikan', fetchImpl, charactersUrl, {
      headers: { Accept: 'application/json' },
      signal,
    });
    const list = Array.isArray(charactersBody?.data) ? charactersBody.data : [];
    characters = list
      .map((entry) => ({
        name: cleanText(entry?.character?.name),
        role: cleanText(entry?.role),
        description: '',
      }))
      .filter((character) => character.name);
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
  }

  let episodeInfo = null;
  if (season !== null || episode !== null) {
    let episodeTitle = '';
    let episodeNumber = episode ?? null;
    if (episode !== null) {
      try {
        const episodeUrl = `${JIKAN_BASE}/anime/${encoded}/episodes/${encodeURIComponent(String(episode))}`;
        const episodeBody = await requestJson('Jikan', fetchImpl, episodeUrl, {
          headers: { Accept: 'application/json' },
          signal,
        });
        const ep = episodeBody?.data;
        if (ep) {
          episodeTitle = cleanText(ep.title) || cleanText(ep.title_japanese) || cleanText(ep.title_romaji);
          const parsedNumber = Number(ep.mal_id);
          if (Number.isInteger(parsedNumber) && parsedNumber >= 0) episodeNumber = parsedNumber;
        }
      } catch (error) {
        if (isAbortError(error, signal)) throw error;
      }
    }
    episodeInfo = {
      season: season ?? 1,
      episode: episodeNumber,
      title: episodeTitle,
      overview: '',
    };
  }

  const studios = Array.isArray(data.studios) ? data.studios.map((studio) => studio?.name) : [];
  const producers = Array.isArray(data.producers) ? data.producers.map((producer) => producer?.name) : [];
  const themes = Array.isArray(data.themes) ? data.themes.map((theme) => theme?.name) : [];
  const demographics = Array.isArray(data.demographics) ? data.demographics.map((entry) => entry?.name) : [];
  const extraTags = Array.isArray(data.tags)
    ? data.tags.map((tag) => (typeof tag === 'string' ? tag : tag?.name))
    : [];

  return {
    id: String(data.mal_id ?? id),
    title,
    originalTitle,
    altTitles,
    year: parseYearValue(data.year ?? data.aired?.prop?.from?.year),
    kind: 'anime',
    overview: stripHtml(data.synopsis),
    genres: uniqueStrings(Array.isArray(data.genres) ? data.genres.map((genre) => genre?.name) : []),
    tags: uniqueStrings([...themes, ...demographics, ...extraTags]),
    characters,
    creators: uniqueStrings(studios.length ? studios : producers),
    episode: episodeInfo,
    url: cleanText(data.url) || `https://myanimelist.net/anime/${encoded}`,
  };
}

// ---------------------------------------------------------------------------
// TMDB
// ---------------------------------------------------------------------------

function tmdbIsJwt(apiKey) {
  return apiKey.startsWith('eyJ') && apiKey.split('.').length === 3;
}

async function tmdbGet(path, params, { apiKey, fetchImpl, signal }) {
  const jwt = tmdbIsJwt(apiKey);
  const query = jwt ? { ...params } : { ...params, api_key: apiKey };
  const url = buildUrl(`${TMDB_BASE}${path}`, query);
  const headers = { Accept: 'application/json' };
  if (jwt) headers.Authorization = `Bearer ${apiKey}`;
  return requestJson('TMDB', fetchImpl, url, { headers, signal });
}

function tmdbSearchUrlResults(kind, params) {
  const path = kind === 'movie' ? '/search/movie' : '/search/tv';
  return { path, params };
}

function mapTmdbSearchItem(item, kind) {
  if (kind === 'movie') {
    return {
      id: item?.id !== undefined && item?.id !== null ? String(item.id) : '',
      title: cleanText(item?.title),
      originalTitle: cleanText(item?.original_title) || cleanText(item?.title),
      year: parseYearValue(item?.release_date),
      kind: 'movie',
      overview: stripHtml(item?.overview),
    };
  }
  return {
    id: item?.id !== undefined && item?.id !== null ? String(item.id) : '',
    title: cleanText(item?.name),
    originalTitle: cleanText(item?.original_name) || cleanText(item?.name),
    year: parseYearValue(item?.first_air_date),
    kind: 'series',
    overview: stripHtml(item?.overview),
  };
}

async function tmdbSearch({ query, year, kind, credentials, fetchImpl, signal }) {
  const apiKey = asString(credentials?.apiKey);
  const requests = [];
  if (kind === 'movie') {
    requests.push(['movie', { query, year: year ?? undefined }]);
  } else if (kind === 'series') {
    requests.push(['tv', { query, first_air_date_year: year ?? undefined }]);
  } else {
    requests.push(['tv', { query, first_air_date_year: year ?? undefined }]);
    requests.push(['movie', { query, year: year ?? undefined }]);
  }

  const responses = await Promise.all(requests.map(async ([mode, params]) => {
    const { path } = tmdbSearchUrlResults(mode, params);
    const body = await tmdbGet(path, params, { apiKey, fetchImpl, signal });
    return { mode, body };
  }));

  const results = [];
  for (const { mode, body } of responses) {
    const list = Array.isArray(body?.results) ? body.results : [];
    for (const item of list) {
      results.push(mapTmdbSearchItem(item, mode));
    }
  }
  return results;
}

function tmdbKeywordNames(keywords) {
  if (Array.isArray(keywords)) {
    return keywords.map((keyword) => (typeof keyword === 'string' ? keyword : keyword?.name));
  }
  if (Array.isArray(keywords?.keywords)) return keywords.keywords.map((keyword) => keyword?.name);
  if (Array.isArray(keywords?.results)) return keywords.results.map((keyword) => keyword?.name);
  return [];
}

function tmdbCharactersFromCredits(credits) {
  const cast = Array.isArray(credits?.cast) ? credits.cast : [];
  return cast
    .map((member) => ({
      name: cleanText(member?.character),
      role: '',
      description: '',
    }))
    .filter((character) => character.name)
    .slice(0, 12);
}

function tmdbCreatorsFromCredits(credits, data, kind) {
  if (kind === 'movie') {
    const crew = Array.isArray(credits?.crew) ? credits.crew : [];
    const jobs = new Set(['Director', 'Writer', 'Screenplay', 'Screen Story', 'Story']);
    return uniqueStrings(crew.filter((member) => jobs.has(member?.job)).map((member) => member?.name));
  }
  const createdBy = Array.isArray(data?.created_by) ? data.created_by.map((person) => person?.name) : [];
  if (createdBy.length) return uniqueStrings(createdBy);
  const crew = Array.isArray(credits?.crew) ? credits.crew : [];
  const jobs = new Set(['Creator', 'Executive Producer', 'Director', 'Writer']);
  return uniqueStrings(crew.filter((member) => jobs.has(member?.job)).map((member) => member?.name));
}

async function tmdbFetchDetail({ id, mode, kind, season, episode, apiKey, fetchImpl, signal }) {
  const encoded = encodeURIComponent(asString(id) || String(id));
  const path = mode === 'movie' ? `/movie/${encoded}` : `/tv/${encoded}`;
  const data = await tmdbGet(path, { append_to_response: 'credits,keywords' }, { apiKey, fetchImpl, signal });
  if (!data || data.id === undefined || data.id === null) {
    throw new Error(`TMDB title ${id} was not found.`);
  }

  const isMovie = mode === 'movie';
  const title = isMovie ? cleanText(data.title) : cleanText(data.name);
  const originalTitle = isMovie
    ? cleanText(data.original_title) || title
    : cleanText(data.original_name) || title;
  const year = parseYearValue(isMovie ? data.release_date : data.first_air_date);
  const credits = data.credits || {};
  const characters = tmdbCharactersFromCredits(credits);

  let episodeInfo = null;
  if (!isMovie && (season !== null || episode !== null)) {
    let matched = null;
    let seasonData = null;
    if (season !== null) {
      try {
        const seasonPath = `/tv/${encoded}/season/${encodeURIComponent(String(season))}`;
        seasonData = await tmdbGet(seasonPath, {}, { apiKey, fetchImpl, signal });
        if (Array.isArray(seasonData?.episodes) && episode !== null) {
          matched = seasonData.episodes.find((entry) => Number(entry?.episode_number) === episode) || null;
        }
      } catch (error) {
        if (isAbortError(error, signal)) throw error;
      }
    }
    // The existing season response may already include guest credits.
    // Use character names only. Actor names and genders describe the performer.
    const episodes = episode === null ? seasonData?.episodes : [matched];
    const guests = new Map();
    const known = new Set(characters.map(person => person.name.toLowerCase()));
    for (const entry of Array.isArray(episodes) ? episodes : []) {
      const names = new Set();
      for (const guest of Array.isArray(entry?.guest_stars) ? entry.guest_stars : []) {
        const name = cleanText(guest?.character);
        const key = name.toLowerCase();
        if (!key || known.has(key) || names.has(key)) continue;
        names.add(key);
        if (!guests.has(key)) guests.set(key, { name, count: 0 });
        guests.get(key).count++;
      }
    }
    for (const { name } of [...guests.values()].sort((a, b) => b.count - a.count)) {
      if (characters.length >= MAX_CHARACTERS_PER_SOURCE) break;
      characters.push({ name, role: '', description: '' });
    }
    const seasonNumberFromApi = Number(seasonData?.season_number);
    episodeInfo = {
      season: season ?? (Number.isFinite(seasonNumberFromApi) ? seasonNumberFromApi : 1),
      episode: episode ?? matched?.episode_number ?? null,
      title: cleanText(matched?.name) || cleanText(seasonData?.name),
      overview: stripHtml(matched?.overview) || stripHtml(seasonData?.overview),
    };
  }

  const altTitles = uniqueStrings([
    originalTitle,
    ...(Array.isArray(data.alternative_titles?.titles)
      ? data.alternative_titles.titles.map((entry) => entry?.title)
      : []),
    ...(Array.isArray(data.alternative_titles?.results)
      ? data.alternative_titles.results.map((entry) => entry?.title)
      : []),
  ]).filter((name) => name.toLowerCase() !== title.toLowerCase());

  return {
    id: String(data.id),
    title,
    originalTitle,
    altTitles,
    year,
    kind: isMovie ? 'movie' : 'series',
    overview: stripHtml(data.overview),
    genres: uniqueStrings(Array.isArray(data.genres) ? data.genres.map((genre) => genre?.name) : []),
    tags: uniqueStrings(tmdbKeywordNames(data.keywords)),
    characters,
    creators: tmdbCreatorsFromCredits(credits, data, isMovie ? 'movie' : 'series'),
    episode: episodeInfo,
    url: cleanText(data.homepage) || `https://www.themoviedb.org/${isMovie ? 'movie' : 'tv'}/${encoded}`,
  };
}

async function tmdbFetch({ id, kind, season, episode, credentials, fetchImpl, signal }) {
  const apiKey = asString(credentials?.apiKey);
  if (kind === 'movie') {
    return tmdbFetchDetail({ id, mode: 'movie', kind, season, episode, apiKey, fetchImpl, signal });
  }
  if (kind === 'series' || kind === 'anime') {
    return tmdbFetchDetail({ id, mode: 'tv', kind, season, episode, apiKey, fetchImpl, signal });
  }
  try {
    return await tmdbFetchDetail({ id, mode: 'movie', kind, season, episode, apiKey, fetchImpl, signal });
  } catch (error) {
    if (error?.status === 404 && !isAbortError(error, signal)) {
      return tmdbFetchDetail({ id, mode: 'tv', kind, season, episode, apiKey, fetchImpl, signal });
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// TVmaze
// ---------------------------------------------------------------------------

async function tvmazeSearch({ query, fetchImpl, signal }) {
  const url = buildUrl(`${TVMAZE_BASE}/search/shows`, { q: query });
  const body = await requestJson('TVmaze', fetchImpl, url, { headers: { Accept: 'application/json' }, signal });
  const list = Array.isArray(body) ? body : Array.isArray(body?.results) ? body.results : [];
  return list.map((entry) => {
    const show = entry?.show ?? entry;
    return {
      id: show?.id !== undefined && show?.id !== null ? String(show.id) : '',
      title: cleanText(show?.name),
      originalTitle: cleanText(show?.name),
      year: parseYearValue(show?.premiered),
      kind: 'series',
      overview: stripHtml(show?.summary),
    };
  });
}

async function tvmazeFetch({ id, season, episode, fetchImpl, signal }) {
  const encoded = encodeURIComponent(asString(id) || String(id));
  const url = buildUrl(`${TVMAZE_BASE}/shows/${encoded}`, { embed: 'cast' });
  const show = await requestJson('TVmaze', fetchImpl, url, { headers: { Accept: 'application/json' }, signal });
  if (!show || show.id === undefined || show.id === null) {
    throw new Error(`TVmaze title ${id} was not found.`);
  }

  const cast = Array.isArray(show._embedded?.cast) ? show._embedded.cast : [];
  const characters = cast
    .map((member) => ({
      name: cleanText(member?.character?.name),
      role: '',
      description: '',
    }))
    .filter((character) => character.name)
    .slice(0, 12);

  let episodeInfo = null;
  if (season !== null || episode !== null) {
    let episodeTitle = '';
    let episodeOverview = '';
    let episodeNumber = episode ?? null;
    if (season !== null && episode !== null) {
      try {
        const episodeUrl = buildUrl(`${TVMAZE_BASE}/shows/${encoded}/episodebynumber`, {
          season,
          number: episode,
        });
        const ep = await requestJson('TVmaze', fetchImpl, episodeUrl, {
          headers: { Accept: 'application/json' },
          signal,
        });
        if (ep) {
          episodeTitle = cleanText(ep.name);
          episodeOverview = stripHtml(ep.summary);
          const parsedEpisode = Number(ep.number);
          if (Number.isInteger(parsedEpisode) && parsedEpisode >= 0) episodeNumber = parsedEpisode;
        }
      } catch (error) {
        if (isAbortError(error, signal)) throw error;
      }
    }
    episodeInfo = {
      season: season ?? 1,
      episode: episodeNumber,
      title: episodeTitle,
      overview: episodeOverview,
    };
  }

  return {
    id: String(show.id),
    title: cleanText(show.name),
    originalTitle: cleanText(show.name),
    altTitles: [],
    year: parseYearValue(show.premiered),
    kind: 'series',
    overview: stripHtml(show.summary),
    genres: uniqueStrings(Array.isArray(show.genres) ? show.genres : []),
    tags: uniqueStrings(Array.isArray(show.tags) ? show.tags.map((tag) => (typeof tag === 'string' ? tag : tag?.name)) : []),
    characters,
    creators: [],
    episode: episodeInfo,
    url: cleanText(show.url) || `https://www.tvmaze.com/shows/${encoded}`,
  };
}

// ---------------------------------------------------------------------------
// OMDb
// ---------------------------------------------------------------------------

function splitCommaList(value) {
  const text = asString(value);
  if (!text || /^n\/a$/i.test(text)) return [];
  return text.split(',').map((entry) => entry.trim()).filter(Boolean);
}

function omdbKindFromType(type, fallback) {
  const normalized = asString(type).toLowerCase();
  if (normalized === 'series') return 'series';
  if (normalized === 'movie') return 'movie';
  if (normalized === 'episode') return 'series';
  if (fallback === 'series' || fallback === 'movie' || fallback === 'anime') {
    return fallback === 'series' ? 'series' : 'movie';
  }
  return 'movie';
}

function omdbApiErrorIsMissing(errorMessage) {
  return /not found/i.test(errorMessage) || /incorrect imdb id/i.test(errorMessage);
}

function omdbApiErrorIsAuth(errorMessage) {
  return /invalid api key|api key|unauthorized/i.test(errorMessage);
}

async function omdbSearch({ query, year, kind, credentials, fetchImpl, signal }) {
  const apiKey = asString(credentials?.apiKey);
  const params = { apikey: apiKey, s: query };
  if (kind === 'movie') params.type = 'movie';
  else if (kind === 'series') params.type = 'series';
  if (year !== null) params.y = String(year);
  const url = buildUrl(OMDB_BASE, params);
  const body = await requestJson('OMDb', fetchImpl, url, { headers: { Accept: 'application/json' }, signal });
  if (!body) return [];
  if (body.Response === 'False' || body.Response === false) {
    const message = asString(body.Error) || 'Unknown error';
    if (omdbApiErrorIsMissing(message)) return [];
    if (omdbApiErrorIsAuth(message)) throw new Error(`OMDb rejected the API key: ${message}`);
    throw new Error(`OMDb search failed: ${message}`);
  }
  const list = Array.isArray(body.Search) ? body.Search : [];
  return list.map((item) => ({
    id: cleanText(item?.imdbID),
    title: cleanText(item?.Title),
    originalTitle: cleanText(item?.Title),
    year: parseYearValue(item?.Year),
    kind: omdbKindFromType(item?.Type, kind),
    overview: '',
  }));
}

async function omdbFetch({ id, kind, season, episode, credentials, fetchImpl, signal }) {
  const apiKey = asString(credentials?.apiKey);
  const imdbId = asString(id);
  const url = buildUrl(OMDB_BASE, { apikey: apiKey, i: imdbId, plot: 'full' });
  const body = await requestJson('OMDb', fetchImpl, url, { headers: { Accept: 'application/json' }, signal });
  if (!body) throw new Error(`OMDb title ${id} was not found.`);
  if (body.Response === 'False' || body.Response === false) {
    const message = asString(body.Error) || 'Unknown error';
    if (omdbApiErrorIsMissing(message)) throw new Error(`OMDb title ${id} was not found: ${message}`);
    if (omdbApiErrorIsAuth(message)) throw new Error(`OMDb rejected the API key: ${message}`);
    throw new Error(`OMDb request failed: ${message}`);
  }

  const title = cleanText(body.Title);
  const plot = asString(body.Plot);
  const overview = !plot || /^n\/a$/i.test(plot) ? '' : stripHtml(plot);
  const genres = uniqueStrings(splitCommaList(body.Genre));
  const directors = splitCommaList(body.Director);
  const writers = splitCommaList(body.Writer);
  const creators = uniqueStrings([...directors, ...writers]);

  let episodeInfo = null;
  if (season !== null || episode !== null) {
    let episodeTitle = '';
    let episodeOverview = '';
    let episodeSeason = season ?? 1;
    let episodeNumber = episode ?? null;
    if (season !== null && episode !== null) {
      try {
        const episodeUrl = buildUrl(OMDB_BASE, {
          apikey: apiKey,
          i: imdbId,
          Season: season,
          Episode: episode,
          plot: 'full',
        });
        const ep = await requestJson('OMDb', fetchImpl, episodeUrl, {
          headers: { Accept: 'application/json' },
          signal,
        });
        if (ep && !(ep.Response === 'False' || ep.Response === false)) {
          episodeTitle = cleanText(ep.Title);
          const epPlot = asString(ep.Plot);
          episodeOverview = !epPlot || /^n\/a$/i.test(epPlot) ? '' : stripHtml(epPlot);
          const parsedSeason = parseNullableInt(ep.Season, 'season', { nonNegative: true });
          const parsedEpisode = parseNullableInt(ep.Episode, 'episode', { nonNegative: true });
          if (parsedSeason !== null) episodeSeason = parsedSeason;
          if (parsedEpisode !== null) episodeNumber = parsedEpisode;
        }
      } catch (error) {
        if (isAbortError(error, signal)) throw error;
      }
    }
    episodeInfo = {
      season: episodeSeason,
      episode: episodeNumber,
      title: episodeTitle,
      overview: episodeOverview,
    };
  }

  return {
    id: cleanText(body.imdbID) || imdbId,
    title,
    originalTitle: title,
    altTitles: [],
    year: parseYearValue(body.Year),
    kind: omdbKindFromType(body.Type, kind),
    overview,
    genres,
    tags: [],
    characters: [],
    creators,
    episode: episodeInfo,
    url: `https://www.imdb.com/title/${encodeURIComponent(cleanText(body.imdbID) || imdbId)}/`,
  };
}

// ---------------------------------------------------------------------------
// Provider health probes (lightweight, low-frequency)
// ---------------------------------------------------------------------------

async function anilistProbe({ fetchImpl, signal }) {
  const body = await anilistRequest('query { Media(id: 1, type: ANIME) { id } }', {}, { fetchImpl, signal });
  if (!body?.data?.Media || body.data.Media.id === undefined || body.data.Media.id === null) {
    throw new Error('AniList returned no probe data.');
  }
}

async function jikanProbe({ fetchImpl, signal }) {
  const body = await requestJson('Jikan', fetchImpl, `${JIKAN_BASE}/anime/1`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!body?.data) throw new Error('Jikan returned no probe data.');
}

async function tmdbProbe({ credentials, fetchImpl, signal }) {
  const apiKey = asString(credentials?.apiKey);
  const body = await tmdbGet('/configuration', {}, { apiKey, fetchImpl, signal });
  if (!body || typeof body !== 'object') throw new Error('TMDB returned no configuration data.');
}

async function tvmazeProbe({ fetchImpl, signal }) {
  const show = await requestJson('TVmaze', fetchImpl, `${TVMAZE_BASE}/shows/1`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!show || show.id === undefined || show.id === null) {
    throw new Error('TVmaze returned no probe data.');
  }
}

async function omdbProbe({ credentials, fetchImpl, signal }) {
  const apiKey = asString(credentials?.apiKey);
  const url = buildUrl(OMDB_BASE, { apikey: apiKey, i: 'tt0111161' });
  const body = await requestJson('OMDb', fetchImpl, url, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!body) throw new Error('OMDb returned no probe data.');
  if (body.Response === 'False' || body.Response === false) {
    const message = asString(body.Error) || 'Unknown error';
    if (omdbApiErrorIsAuth(message)) throw new Error(`OMDb rejected the API key: ${message}`);
    throw new Error(`OMDb probe failed: ${message}`);
  }
}

/**
 * Lightweight availability/credential probe for one metadata provider.
 * Returns a result object (does not throw for unavailable providers or missing
 * credentials); unknown provider IDs still throw. Uses a bounded timeout.
 */
async function probeMetadataProvider({
  providerId,
  credentials = {},
  fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = 8000,
} = {}) {
  const config = resolveProviderConfig(providerId);
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();
  const result = (fields) => ({
    ok: false,
    providerId: config.descriptor.id,
    name: config.descriptor.name,
    latencyMs: Date.now() - startedAt,
    checkedAt,
    error: null,
    ...fields,
  });

  try {
    validateCredentials(config, credentials);
  } catch (error) {
    return result({ error: error?.message || String(error) });
  }

  let impl;
  try {
    impl = resolveFetchImpl(fetchImpl);
  } catch (error) {
    return result({ error: error?.message || String(error) });
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason ?? 'cancelled');
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason ?? 'cancelled');
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  try {
    await config.probe({
      credentials: credentials && typeof credentials === 'object' ? credentials : {},
      fetchImpl: impl,
      signal: controller.signal,
    });
    return result({ ok: true });
  } catch (error) {
    const timedOut = controller.signal.aborted && !signal?.aborted;
    const message = signal?.aborted
      ? 'cancelled'
      : timedOut
        ? `request timed out after ${timeoutMs}ms`
        : (error?.message || String(error));
    return result({ error: message });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function normalizeSearchResult(item, providerId) {
  if (!item || typeof item !== 'object') return null;
  const id = asString(item.id);
  if (!id) return null;
  const title = cleanText(item.title) || cleanText(item.originalTitle) || 'Untitled';
  const originalTitle = cleanText(item.originalTitle) || title;
  const fallbackKind = providerId === 'tvmaze' ? 'series' : 'movie';
  return {
    id,
    title,
    originalTitle,
    year: typeof item.year === 'number' && Number.isFinite(item.year)
      ? Math.trunc(item.year)
      : parseYearValue(item.year),
    kind: normalizeResultKind(item.kind, fallbackKind),
    overview: cleanText(item.overview),
  };
}

function normalizeEpisode(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    season: parseNullableInt(raw.season, 'season', { nonNegative: true }),
    episode: parseNullableInt(raw.episode, 'episode', { nonNegative: true }),
    title: cleanText(raw.title),
    overview: cleanText(raw.overview),
  };
}

function normalizeCharacter(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = cleanText(raw.name);
  if (!name) return null;
  const nativeName = cleanText(raw.nativeName);
  const excluded = new Set([name.toLowerCase(), nativeName.toLowerCase()].filter(Boolean));
  const aliases = uniqueStrings(Array.isArray(raw.aliases) ? raw.aliases : [])
    .filter((alias) => !excluded.has(alias.toLowerCase()))
    .slice(0, MAX_CHARACTER_ALIASES);
  return {
    name,
    nativeName,
    role: cleanText(raw.role),
    description: sanitizeCharacterDescription(raw.description),
    gender: cleanText(raw.gender),
    age: cleanText(raw.age),
    aliases,
  };
}

async function searchMetadata({
  providerId,
  query,
  year = null,
  kind = 'auto',
  credentials = {},
  fetchImpl = globalThis.fetch,
  signal,
} = {}) {
  const config = resolveProviderConfig(providerId);
  const searchQuery = asString(query);
  if (!searchQuery) throw new Error('Search query is required.');
  const normalizedKind = normalizeKind(kind);
  const normalizedYear = parseNullableInt(year, 'year', { nonNegative: false });
  validateCredentials(config, credentials);
  const impl = resolveFetchImpl(fetchImpl);

  const rawResults = await config.search({
    query: searchQuery,
    year: normalizedYear,
    kind: normalizedKind,
    credentials: credentials && typeof credentials === 'object' ? credentials : {},
    fetchImpl: impl,
    signal,
  });
  const results = (Array.isArray(rawResults) ? rawResults : [])
    .map((item) => normalizeSearchResult(item, config.descriptor.id))
    .filter(Boolean);
  return { providerId: config.descriptor.id, results };
}

async function fetchMetadata({
  providerId,
  id,
  kind = 'auto',
  season = null,
  episode = null,
  credentials = {},
  fetchImpl = globalThis.fetch,
  signal,
} = {}) {
  const config = resolveProviderConfig(providerId);
  const mediaId = asString(id);
  if (!mediaId) throw new Error('Metadata id is required.');
  const normalizedKind = normalizeKind(kind);
  const normalizedSeason = parseNullableInt(season, 'season', { nonNegative: true });
  const normalizedEpisode = parseNullableInt(episode, 'episode', { nonNegative: true });
  validateCredentials(config, credentials);
  const impl = resolveFetchImpl(fetchImpl);

  const raw = await config.fetch({
    id: mediaId,
    kind: normalizedKind,
    season: normalizedSeason,
    episode: normalizedEpisode,
    credentials: credentials && typeof credentials === 'object' ? credentials : {},
    fetchImpl: impl,
    signal,
  });
  if (!raw || typeof raw !== 'object') {
    throw new Error(`${config.descriptor.name} returned no metadata for title ${id}.`);
  }

  const title = cleanText(raw.title) || 'Untitled';
  const originalTitle = cleanText(raw.originalTitle) || title;
  const fallbackKind = normalizedKind === 'auto'
    ? (config.descriptor.specialties.includes('series') && !config.descriptor.specialties.includes('movies') ? 'series' : 'movie')
    : normalizedKind;
  const resolvedKind = normalizeMediaKind(raw.kind, fallbackKind);

  const altTitles = uniqueStrings([
    ...(Array.isArray(raw.altTitles) ? raw.altTitles : []),
  ]).filter((name) => {
    const lower = name.toLowerCase();
    return lower !== title.toLowerCase() && lower !== originalTitle.toLowerCase();
  });

  const characters = (Array.isArray(raw.characters) ? raw.characters : [])
    .map(normalizeCharacter)
    .filter(Boolean)
    .slice(0, MAX_CHARACTERS_PER_SOURCE);

  return {
    providerId: config.descriptor.id,
    providerName: config.descriptor.name,
    id: asString(raw.id) || mediaId,
    title,
    originalTitle,
    altTitles,
    year: typeof raw.year === 'number' && Number.isFinite(raw.year)
      ? Math.trunc(raw.year)
      : parseYearValue(raw.year),
    kind: resolvedKind,
    overview: cleanText(raw.overview),
    genres: uniqueStrings(Array.isArray(raw.genres) ? raw.genres : []),
    tags: uniqueStrings(Array.isArray(raw.tags) ? raw.tags : []),
    characters,
    creators: uniqueStrings(Array.isArray(raw.creators) ? raw.creators : []),
    episode: normalizeEpisode(raw.episode),
    url: cleanText(raw.url),
  };
}

async function searchAllMetadata({
  providerIds,
  query,
  year = null,
  kind = 'auto',
  credentialsByProvider = {},
  fetchImpl = globalThis.fetch,
  signal,
} = {}) {
  if (signal?.aborted) throw new Error('cancelled');
  const ids = Array.isArray(providerIds) ? providerIds : [];
  const configs = [];
  for (const rawId of ids) {
    const id = asString(rawId);
    if (!id) continue;
    const config = PROVIDER_MAP.get(id);
    if (!config) continue;
    configs.push(config);
  }
  const credentialsMap = credentialsByProvider
    && typeof credentialsByProvider === 'object'
    && !Array.isArray(credentialsByProvider)
    ? credentialsByProvider
    : {};

  const settled = await Promise.allSettled(configs.map(async (config) => {
    const providerId = config.descriptor.id;
    const rawCredentials = credentialsMap[providerId];
    const credentials = rawCredentials && typeof rawCredentials === 'object' && !Array.isArray(rawCredentials)
      ? rawCredentials
      : {};
    const outcome = await searchMetadata({
      providerId,
      query,
      year,
      kind,
      credentials,
      fetchImpl,
      signal,
    });
    return Array.isArray(outcome?.results) ? outcome.results : [];
  }));

  if (signal?.aborted) throw new Error('cancelled');

  const results = [];
  const errors = [];
  for (let index = 0; index < configs.length; index += 1) {
    const config = configs[index];
    const settledResult = settled[index];
    if (settledResult.status === 'fulfilled') {
      for (const item of settledResult.value) {
        results.push({
          ...item,
          providerId: config.descriptor.id,
          providerName: config.descriptor.name,
        });
      }
    } else {
      const reason = settledResult.reason;
      if (isAbortError(reason, signal)) throw new Error('cancelled');
      errors.push({
        providerId: config.descriptor.id,
        providerName: config.descriptor.name,
        error: reason?.message || String(reason),
      });
    }
  }
  return { results, errors };
}

function characterRoleImportance(role) {
  const value = cleanText(role).toLowerCase();
  if (!value) return 2;
  if (/\b(?:main|primary|protagonist)\b/.test(value)) return 0;
  if (/\b(?:supporting|secondary|recurring|recurrent)\b/.test(value)) return 1;
  return 2;
}

function characterIdentityKeys(character) {
  const keys = new Set();
  for (const value of [character.name, character.nativeName, ...(character.aliases ?? [])]) {
    const key = cleanText(value).toLowerCase();
    if (key) keys.add(key);
  }
  return keys;
}

function keysOverlap(left, right) {
  for (const key of left) {
    if (right.has(key)) return true;
  }
  return false;
}

function mergeCharacterLists(characters) {
  const merged = [];
  for (const raw of characters) {
    const incoming = normalizeCharacter(raw);
    if (!incoming) continue;
    const incomingKeys = characterIdentityKeys(incoming);
    // A shared surname or nickname alone does not identify a character.
    const primary = characterIdentityKeys({ ...incoming, aliases: [] });
    const exact = merged.find((entry) => keysOverlap(entry.primary, primary));
    const candidates = merged.filter((entry) => {
      if (entry.gender && incoming.gender && entry.gender.toLowerCase() !== incoming.gender.toLowerCase()) return false;
      if (entry.nativeName && incoming.nativeName && entry.nativeName !== incoming.nativeName) return false;
      return [...incomingKeys].some((key) => /\s/u.test(key) && entry.keys.has(key)
        && (primary.has(key) || entry.primary.has(key)));
    });
    const existing = exact ?? (candidates.length === 1 ? candidates[0] : null);
    if (!existing) {
      merged.push({ ...incoming, primary, keys: incomingKeys });
      continue;
    }
    if (!existing.nativeName && incoming.nativeName) existing.nativeName = incoming.nativeName;
    if (incoming.description.length > existing.description.length) {
      existing.description = incoming.description;
    }
    if (!existing.gender && incoming.gender) existing.gender = incoming.gender;
    if (!existing.age && incoming.age) existing.age = incoming.age;
    if (incoming.role
      && (!existing.role || characterRoleImportance(incoming.role) < characterRoleImportance(existing.role))) {
      existing.role = incoming.role;
    }
    const excluded = new Set(
      [existing.name, existing.nativeName].map((value) => value.toLowerCase()).filter(Boolean),
    );
    existing.aliases = uniqueStrings([...existing.aliases, ...incoming.aliases, incoming.name])
      .filter((alias) => !excluded.has(alias.toLowerCase()))
      .slice(0, MAX_CHARACTER_ALIASES);
    for (const key of incomingKeys) existing.keys.add(key);
    for (const key of primary) existing.primary.add(key);
    for (const key of characterIdentityKeys(existing)) existing.keys.add(key);
  }
  return merged
    .map(({ keys, primary, ...character }) => character)
    .sort((left, right) => characterRoleImportance(left.role) - characterRoleImportance(right.role))
    .slice(0, MAX_MERGED_CHARACTERS);
}

function mergeEpisodeInfo(episodes) {
  const normalized = [];
  for (const raw of episodes) {
    if (!raw || typeof raw !== 'object') continue;
    const episode = normalizeEpisode(raw);
    if (episode) normalized.push(episode);
  }
  if (!normalized.length) return null;
  const merged = { season: null, episode: null, title: '', overview: '' };
  for (const episode of normalized) {
    if (merged.season === null && episode.season !== null) merged.season = episode.season;
    if (merged.episode === null && episode.episode !== null) merged.episode = episode.episode;
    if (!merged.title && episode.title) merged.title = episode.title;
    if (!merged.overview && episode.overview) merged.overview = episode.overview;
  }
  return merged;
}

function contextSources(results, title) {
  const name = (value) => String(value ?? '').trim().toLowerCase();
  const exact = (item) => [item.title, item.originalTitle].some((value) => name(value) === name(title.title));
  const near = (item) => Number.isFinite(title.year) && Number.isFinite(item.year)
    && Math.abs(item.year - title.year) <= 1;
  const best = results.find((item) => exact(item) && near(item) && item.year === title.year)
    ?? results.find((item) => exact(item) && (near(item) || !Number.isFinite(title.year)))
    ?? results.find(near) ?? results[0];
  if (!best) return [];
  const sources = [best];
  if (!exact(best) || !Number.isFinite(best.year)) return sources;
  for (const item of results) {
    if (item.year !== best.year || !exact(item)) continue;
    if (sources.some((entry) => entry.providerId === item.providerId)) continue;
    if (title.kind === 'movie' && item.providerId === 'tvmaze') continue;
    sources.push(item);
    if (sources.length >= 3) break;
  }
  return sources;
}

function mergeMetadata(list) {
  const items = (Array.isArray(list) ? list : [])
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length > 0);
  if (!items.length) throw new Error('No metadata to merge');

  const sources = items.map((item) => ({
    providerId: cleanText(item.providerId),
    providerName: cleanText(item.providerName),
    id: cleanText(item.id),
    title: cleanText(item.title),
    url: cleanText(item.url),
  }));

  const providerNames = uniqueStrings(items.map((item) => item.providerName || item.providerId));
  const providerName = providerNames.join(' + ') || 'Combined';

  const firstNonEmpty = (key) => {
    for (const item of items) {
      const value = cleanText(item[key]);
      if (value) return value;
    }
    return '';
  };

  const title = firstNonEmpty('title') || firstNonEmpty('originalTitle') || 'Untitled';
  const originalTitle = firstNonEmpty('originalTitle') || title;
  const excludedTitles = new Set([title.toLowerCase(), originalTitle.toLowerCase()]);
  const altTitles = uniqueStrings(
    items.flatMap((item) => (Array.isArray(item.altTitles) ? item.altTitles : [])),
  ).filter((name) => !excludedTitles.has(name.toLowerCase()));

  let year = null;
  for (const item of items) {
    if (item.year === null || item.year === undefined || item.year === '') continue;
    const parsed = typeof item.year === 'number' && Number.isFinite(item.year)
      ? Math.trunc(item.year)
      : parseYearValue(item.year);
    if (parsed !== null) {
      year = parsed;
      break;
    }
  }

  let kind = '';
  for (const item of items) {
    const value = cleanText(item.kind);
    if (value) {
      kind = normalizeMediaKind(value, 'movie');
      break;
    }
  }
  if (!kind) kind = 'movie';

  const overview = uniqueStrings(items.map((item) => item.overview))
    .join('\n\n')
    .slice(0, MAX_MERGED_OVERVIEW)
    .trim();
  const genres = uniqueStrings(
    items.flatMap((item) => (Array.isArray(item.genres) ? item.genres : [])),
  ).slice(0, MAX_MERGED_GENRES);
  const tags = uniqueStrings(
    items.flatMap((item) => (Array.isArray(item.tags) ? item.tags : [])),
  ).slice(0, MAX_MERGED_TAGS);
  const characters = mergeCharacterLists(
    items.flatMap((item) => (Array.isArray(item.characters) ? item.characters : [])),
  );
  const creators = uniqueStrings(
    items.flatMap((item) => (Array.isArray(item.creators) ? item.creators : [])),
  ).slice(0, MAX_MERGED_CREATORS);
  const episode = mergeEpisodeInfo(items.map((item) => item.episode));

  let url = '';
  for (const item of items) {
    const value = cleanText(item.url);
    if (value) {
      url = value;
      break;
    }
  }

  return {
    providerId: 'combined',
    providerName,
    id: 'combined',
    sources,
    title,
    originalTitle,
    altTitles,
    year,
    kind,
    overview,
    genres,
    tags,
    characters,
    creators,
    episode,
    url,
  };
}

module.exports = {
  listProviders,
  getProvider,
  parseReleaseName,
  searchMetadata,
  searchAllMetadata,
  fetchMetadata,
  mergeMetadata,
  contextSources,
  probeMetadataProvider,
};

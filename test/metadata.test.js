'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  listProviders,
  getProvider,
  parseReleaseName,
  searchMetadata,
  searchAllMetadata,
  fetchMetadata,
  mergeMetadata,
  contextSources,
  probeMetadataProvider,
} = require('../src/core/metadata');

function jsonResponse(data, { status = 200, ok } = {}) {
  const body = data === undefined ? '' : JSON.stringify(data);
  return {
    ok: ok ?? (status >= 200 && status < 300),
    status,
    async text() {
      return body;
    },
  };
}

function jsonOnlyResponse(data, { status = 200, ok } = {}) {
  return {
    ok: ok ?? (status >= 200 && status < 300),
    status,
    async json() {
      return data;
    },
  };
}

function scriptedFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const rawUrl = String(url);
    const call = {
      url: rawUrl,
      parsedUrl: new URL(rawUrl),
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body,
      signal: options.signal,
    };
    calls.push(call);
    return handler(call, calls.length);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

function fetchError(message) {
  const error = new Error(message);
  return error;
}

// ---------------------------------------------------------------------------
// Provider descriptors
// ---------------------------------------------------------------------------

test('listProviders exposes the five metadata sources with public descriptors', () => {
  const providers = listProviders();
  assert.deepEqual(providers.map((provider) => provider.id), ['anilist', 'jikan', 'tmdb', 'tvmaze', 'omdb']);
  for (const provider of providers) {
    assert.deepEqual(
      Object.keys(provider).sort(),
      ['credentialFields', 'description', 'id', 'name', 'requiresCredentials', 'specialties'].sort(),
    );
    assert.equal(typeof provider.name, 'string');
    assert.ok(provider.name.length > 0);
    assert.equal(typeof provider.description, 'string');
    assert.ok(provider.description.length > 20);
    assert.ok(Array.isArray(provider.specialties));
    assert.ok(Array.isArray(provider.credentialFields));
    assert.equal(typeof provider.requiresCredentials, 'boolean');
  }

  const anilist = providers[0];
  assert.equal(anilist.name, 'AniList');
  assert.deepEqual(anilist.specialties, ['anime']);
  assert.equal(anilist.requiresCredentials, false);
  assert.deepEqual(anilist.credentialFields, []);
  assert.match(anilist.description, /anime/i);

  const jikan = providers[1];
  assert.equal(jikan.name, 'Jikan (MyAnimeList)');
  assert.deepEqual(jikan.specialties, ['anime']);
  assert.equal(jikan.requiresCredentials, false);
  assert.deepEqual(jikan.credentialFields, []);
  assert.match(jikan.description, /rate-limited/i);

  const tmdb = providers[2];
  assert.equal(tmdb.name, 'TMDB');
  assert.deepEqual(tmdb.specialties, ['movies', 'series']);
  assert.equal(tmdb.requiresCredentials, true);
  assert.deepEqual(tmdb.credentialFields, [{
    key: 'apiKey',
    label: 'TMDB API key',
    type: 'password',
    required: true,
    placeholder: 'v3 API key or v4 read access token',
  }]);

  const tvmaze = providers[3];
  assert.equal(tvmaze.name, 'TVmaze');
  assert.deepEqual(tvmaze.specialties, ['series']);
  assert.equal(tvmaze.requiresCredentials, false);
  assert.deepEqual(tvmaze.credentialFields, []);

  const omdb = providers[4];
  assert.equal(omdb.name, 'OMDb (IMDb)');
  assert.deepEqual(omdb.specialties, ['movies', 'series']);
  assert.equal(omdb.requiresCredentials, true);
  assert.deepEqual(omdb.credentialFields, [{
    key: 'apiKey',
    label: 'OMDb API key',
    type: 'password',
    required: true,
    placeholder: 'API key from omdbapi.com',
  }]);
});

test('getProvider returns isolated descriptors and null for unknown ids', () => {
  const provider = getProvider('anilist');
  assert.equal(provider.id, 'anilist');
  provider.specialties.push('mutated');
  provider.credentialFields.push({ key: 'x' });
  assert.deepEqual(getProvider('anilist').specialties, ['anime']);
  assert.deepEqual(getProvider('anilist').credentialFields, []);

  const listed = listProviders();
  listed[2].credentialFields[0].label = 'changed';
  assert.equal(getProvider('tmdb').credentialFields[0].label, 'TMDB API key');

  assert.equal(getProvider('does-not-exist'), null);
  assert.equal(getProvider(null), null);
  assert.equal(getProvider(undefined), null);
});

// ---------------------------------------------------------------------------
// parseReleaseName
// ---------------------------------------------------------------------------

test('parseReleaseName parses the contract example and common filename patterns', () => {
  assert.deepEqual(
    parseReleaseName('Re.ZERO.Starting.Life.in.Another.World.S03E01.1080p.BluRay.Opus.2.0.x265-Headpatter.mkv'),
    { title: 'Re ZERO Starting Life in Another World', year: null, season: 3, episode: 1 },
  );

  assert.deepEqual(
    parseReleaseName('Show.2x03.720p.WEB-DL.x264-GRP.mkv'),
    { title: 'Show', year: null, season: 2, episode: 3 },
  );

  assert.deepEqual(
    parseReleaseName('The.Movie.2021.1080p.BluRay.x264-GROUP.mkv'),
    { title: 'The Movie', year: 2021, season: null, episode: null },
  );

  assert.deepEqual(
    parseReleaseName('[SubsPlease] Anime Title - S01E01 [720p].mkv'),
    { title: 'Anime Title', year: null, season: 1, episode: 1 },
  );

  assert.deepEqual(
    parseReleaseName('Some.Movie.(2020).mkv'),
    { title: 'Some Movie', year: 2020, season: null, episode: null },
  );

  assert.deepEqual(
    parseReleaseName('Blade.Runner.2049.2017.1080p.mkv'),
    { title: 'Blade Runner 2049', year: 2017, season: null, episode: null },
  );

  assert.deepEqual(
    parseReleaseName('folder/My_Show_US_S02E10_1080p.mkv'),
    { title: 'My Show US', year: null, season: 2, episode: 10 },
  );

  assert.deepEqual(
    parseReleaseName('C:\\video\\Series.Name.S01E02.720p.mkv'),
    { title: 'Series Name', year: null, season: 1, episode: 2 },
  );

  assert.deepEqual(parseReleaseName(''), { title: '', year: null, season: null, episode: null });
  assert.deepEqual(parseReleaseName(null), { title: '', year: null, season: null, episode: null });
});

// ---------------------------------------------------------------------------
// Validation / errors
// ---------------------------------------------------------------------------

test('searchMetadata validates provider, query, kind, year and credentials', async () => {
  const fetchImpl = scriptedFetch(() => {
    throw new Error('fetch should not be called');
  });

  await assert.rejects(
    searchMetadata({ providerId: 'unknown', query: 'x', fetchImpl }),
    /Unknown metadata provider/,
  );
  await assert.rejects(
    searchMetadata({ providerId: 'anilist', query: '   ', fetchImpl }),
    /Search query is required/,
  );
  await assert.rejects(
    searchMetadata({ providerId: 'anilist', query: 'x', kind: 'bogus', fetchImpl }),
    /Invalid metadata kind/,
  );
  await assert.rejects(
    searchMetadata({ providerId: 'anilist', query: 'x', year: 'not-a-year', fetchImpl }),
    /year must be an integer/,
  );
  await assert.rejects(
    searchMetadata({ providerId: 'tmdb', query: 'Dune', fetchImpl }),
    { message: 'TMDB requires an API key. Add it in the metadata source fields.' },
  );
  await assert.rejects(
    searchMetadata({ providerId: 'omdb', query: 'Dune', credentials: { apiKey: '  ' }, fetchImpl }),
    { message: 'OMDb (IMDb) requires an API key. Add it in the metadata source fields.' },
  );
  assert.equal(fetchImpl.calls.length, 0);
});

test('fetchMetadata validates provider, id, kind, season/episode and credentials', async () => {
  const fetchImpl = scriptedFetch(() => {
    throw new Error('fetch should not be called');
  });

  await assert.rejects(
    fetchMetadata({ providerId: 'unknown', id: '1', fetchImpl }),
    /Unknown metadata provider/,
  );
  await assert.rejects(
    fetchMetadata({ providerId: 'anilist', id: '', fetchImpl }),
    /Metadata id is required/,
  );
  await assert.rejects(
    fetchMetadata({ providerId: 'anilist', id: '1', kind: 'bogus', fetchImpl }),
    /Invalid metadata kind/,
  );
  await assert.rejects(
    fetchMetadata({ providerId: 'anilist', id: '1', season: -1, fetchImpl }),
    /season must be a non-negative integer/,
  );
  await assert.rejects(
    fetchMetadata({ providerId: 'tmdb', id: '1', credentials: {}, fetchImpl }),
    { message: 'TMDB requires an API key. Add it in the metadata source fields.' },
  );
  assert.equal(fetchImpl.calls.length, 0);
});

// ---------------------------------------------------------------------------
// AniList
// ---------------------------------------------------------------------------

test('searchMetadata queries AniList GraphQL and normalizes results', async () => {
  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.url, 'https://graphql.anilist.co');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers['Content-Type'], 'application/json');
    const payload = JSON.parse(call.body);
    assert.match(payload.query, /Page\(/);
    assert.deepEqual(payload.variables, { search: 'One Piece', seasonYear: 1999 });
    return jsonResponse({
      data: {
        Page: {
          media: [{
            id: 21,
            title: { romaji: 'ONE PIECE', english: 'One Piece', native: 'ワンピース' },
            seasonYear: 1999,
            startDate: { year: 1999 },
            format: 'TV',
            type: 'ANIME',
            description: '<p>A &quot;pirate&quot; adventure &amp; more</p>',
          }],
        },
      },
    });
  });

  const result = await searchMetadata({
    providerId: 'anilist',
    query: '  One Piece ',
    year: 1999,
    fetchImpl,
  });

  assert.equal(result.providerId, 'anilist');
  assert.deepEqual(result.results, [{
    id: '21',
    title: 'One Piece',
    originalTitle: 'ワンピース',
    year: 1999,
    kind: 'anime',
    overview: 'A "pirate" adventure & more',
  }]);
  assert.equal(fetchImpl.calls.length, 1);
});

test('AniList search can fall back to romaji/native titles and omits year when absent', async () => {
  const fetchImpl = scriptedFetch((call) => {
    const payload = JSON.parse(call.body);
    assert.deepEqual(payload.variables, { search: 'Mushishi' });
    return jsonResponse({
      data: {
        Page: {
          media: [{
            id: 324,
            title: { romaji: 'Mushishi', english: null, native: '蟲師' },
            seasonYear: null,
            startDate: { year: null },
            format: 'TV',
            type: 'ANIME',
            description: null,
          }],
        },
      },
    });
  });

  const result = await searchMetadata({ providerId: 'anilist', query: 'Mushishi', fetchImpl });
  assert.equal(result.results[0].title, 'Mushishi');
  assert.equal(result.results[0].originalTitle, '蟲師');
  assert.equal(result.results[0].year, null);
  assert.equal(result.results[0].overview, '');
});

test('AniList GraphQL errors reject with a readable message', async () => {
  const fetchImpl = scriptedFetch(() => jsonResponse({ errors: [{ message: 'Too many requests' }] }));
  await assert.rejects(
    searchMetadata({ providerId: 'anilist', query: 'x', fetchImpl }),
    /AniList: Too many requests/,
  );
});

test('fetchMetadata retrieves AniList details including characters and tags', async () => {
  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.url, 'https://graphql.anilist.co');
    assert.equal(call.method, 'POST');
    const payload = JSON.parse(call.body);
    assert.match(payload.query, /Media\(/);
    assert.deepEqual(payload.variables, { id: 21 });
    return jsonResponse({
      data: {
        Media: {
          id: 21,
          title: { romaji: 'ONE PIECE', english: 'One Piece', native: 'ワンピース' },
          synonyms: ['OP'],
          seasonYear: 1999,
          startDate: { year: 1999 },
          format: 'TV',
          type: 'ANIME',
          description: '<p>Gold Roger <i>had it all</i>.</p>',
          genres: ['Action', 'Adventure'],
          tags: [{ name: 'Pirates' }, { name: 'Pirates' }, { name: 'Comedy' }],
          studios: { nodes: [{ name: 'Toei Animation' }, { name: 'Toei Animation' }] },
          characters: {
            edges: [{
              role: 'MAIN',
              node: {
                name: { full: 'Monkey D. Luffy', native: 'モンキー・D・ルフィ' },
                description: '<p>Future Pirate King</p>',
              },
            }],
          },
          siteUrl: 'https://anilist.co/anime/21',
        },
      },
    });
  });

  const result = await fetchMetadata({ providerId: 'anilist', id: 21, fetchImpl });

  assert.deepEqual(Object.keys(result).sort(), [
    'altTitles', 'characters', 'creators', 'episode', 'genres', 'id', 'kind', 'originalTitle',
    'overview', 'providerId', 'providerName', 'tags', 'title', 'url', 'year',
  ].sort());
  assert.equal(result.providerId, 'anilist');
  assert.equal(result.providerName, 'AniList');
  assert.equal(result.id, '21');
  assert.equal(result.title, 'One Piece');
  assert.equal(result.originalTitle, 'ワンピース');
  assert.deepEqual(result.altTitles, ['OP']);
  assert.equal(result.year, 1999);
  assert.equal(result.kind, 'anime');
  assert.equal(result.overview, 'Gold Roger had it all.');
  assert.deepEqual(result.genres, ['Action', 'Adventure']);
  assert.deepEqual(result.tags, ['Pirates', 'Comedy']);
  assert.deepEqual(result.characters, [{
    name: 'Monkey D. Luffy',
    nativeName: 'モンキー・D・ルフィ',
    role: 'MAIN',
    description: 'Future Pirate King',
    gender: '',
    age: '',
    aliases: [],
  }]);
  assert.deepEqual(result.creators, ['Toei Animation']);
  assert.equal(result.episode, null);
  assert.equal(result.url, 'https://anilist.co/anime/21');
});

test('fetchMetadata returns basic episode info for AniList and errors on missing/invalid titles', async () => {
  const fetchImpl = scriptedFetch(() => jsonResponse({
    data: {
      Media: {
        id: 1,
        title: { romaji: 'Cowboy Bebop', english: 'Cowboy Bebop', native: 'カウボーイビバップ' },
        seasonYear: 1998,
        format: 'TV',
        type: 'ANIME',
        description: '',
        genres: [],
        tags: [],
        studios: { nodes: [] },
        characters: { edges: [] },
        siteUrl: '',
      },
    },
  }));

  const result = await fetchMetadata({
    providerId: 'anilist',
    id: '1',
    season: 1,
    episode: 5,
    fetchImpl,
  });
  assert.deepEqual(result.episode, { season: 1, episode: 5, title: '', overview: '' });
  assert.equal(result.url, 'https://anilist.co/anime/1');

  await assert.rejects(
    fetchMetadata({ providerId: 'anilist', id: 'not-numeric', fetchImpl }),
    /Invalid AniList id/,
  );

  const missingFetch = scriptedFetch(() => jsonResponse({ data: { Media: null } }));
  await assert.rejects(
    fetchMetadata({ providerId: 'anilist', id: '999', fetchImpl: missingFetch }),
    /AniList title 999 was not found/,
  );
});

test('AniList fetch maps character gender, age, aliases, native name and clean descriptions', async () => {
  const longDescription = 'x'.repeat(1500);
  const fetchImpl = scriptedFetch((call) => {
    const payload = JSON.parse(call.body);
    assert.match(payload.query, /perPage: 20/);
    assert.match(payload.query, /name \{ full native alternative \}/);
    assert.match(payload.query, /description\(asHtml: false\)/);
    assert.match(payload.query, /gender/);
    assert.match(payload.query, /age/);
    assert.match(payload.query, /dateOfBirth \{ year month day \}/);
    return jsonResponse({
      data: {
        Media: {
          id: 31240,
          title: { romaji: 'Re:Zero kara Hajimeru Isekai Seikatsu', english: 'Re:ZERO', native: 'Re:ゼロ' },
          seasonYear: 2016,
          format: 'TV',
          type: 'ANIME',
          genres: [],
          tags: [],
          studios: { nodes: [] },
          characters: {
            edges: [
              {
                role: 'MAIN',
                node: {
                  name: {
                    full: 'Natsuki Subaru',
                    native: 'ナツキ・スバル',
                    alternative: ['Subaru Natsuki', 'Natsuki Subaru', 'Subaru', ''],
                  },
                  description: '<p><b>Protagonist</b> [Wikipedia](https://example.com) **bold** __under__</p>',
                  gender: 'Male',
                  age: '17',
                  dateOfBirth: { year: 1995, month: 8, day: 1 },
                },
              },
              {
                role: 'SUPPORTING',
                node: {
                  name: { full: 'Emilia', native: 'エミリア', alternative: [] },
                  description: longDescription,
                  gender: 'Female',
                  age: null,
                  dateOfBirth: { year: null, month: null, day: null },
                },
              },
              {
                role: 'BACKGROUND',
                node: {
                  name: { full: '', native: '', alternative: [] },
                  description: 'No name character should be skipped',
                },
              },
            ],
          },
          siteUrl: 'https://anilist.co/anime/31240',
        },
      },
    });
  });

  const result = await fetchMetadata({ providerId: 'anilist', id: '31240', fetchImpl });
  assert.deepEqual(result.characters[0], {
    name: 'Natsuki Subaru',
    nativeName: 'ナツキ・スバル',
    role: 'MAIN',
    description: 'Protagonist Wikipedia bold under',
    gender: 'Male',
    age: '17',
    aliases: ['Subaru Natsuki', 'Subaru'],
  });
  assert.equal(result.characters.length, 2);
  assert.equal(result.characters[1].name, 'Emilia');
  assert.equal(result.characters[1].description.length, 1200);
  assert.equal(result.characters[1].gender, 'Female');
  assert.equal(result.characters[1].age, '');
  assert.deepEqual(result.characters[1].aliases, []);
});

test('fetchMetadata caps characters per source and handles markdown-only descriptions', async () => {
  const edges = Array.from({ length: 25 }, (_, index) => ({
    role: index === 0 ? 'MAIN' : 'SUPPORTING',
    node: {
      name: { full: `Character ${index + 1}`, native: '', alternative: [] },
      description: index === 0 ? '[Source](https://example.com/a) and __text__' : '',
      gender: index === 0 ? 'Female' : null,
      age: null,
    },
  }));
  const fetchImpl = scriptedFetch(() => jsonResponse({
    data: {
      Media: {
        id: 9,
        title: { romaji: 'Show', english: 'Show', native: 'ショー' },
        seasonYear: 2020,
        format: 'TV',
        type: 'ANIME',
        genres: [],
        tags: [],
        studios: { nodes: [] },
        characters: { edges },
      },
    },
  }));

  const result = await fetchMetadata({ providerId: 'anilist', id: '9', fetchImpl });
  assert.equal(result.characters.length, 20);
  assert.equal(result.characters[0].description, 'Source and text');
  assert.equal(result.characters[0].gender, 'Female');
});

// ---------------------------------------------------------------------------
// Jikan
// ---------------------------------------------------------------------------

test('searchMetadata queries Jikan with year and type filters', async () => {
  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.origin + call.parsedUrl.pathname, 'https://api.jikan.moe/v4/anime');
    assert.equal(call.parsedUrl.searchParams.get('q'), 'Frieren');
    assert.equal(call.parsedUrl.searchParams.get('limit'), '10');
    assert.equal(call.parsedUrl.searchParams.get('type'), 'movie');
    assert.equal(call.parsedUrl.searchParams.get('start_date'), '2023-01-01');
    assert.equal(call.parsedUrl.searchParams.get('end_date'), '2023-12-31');
    return jsonResponse({
      data: [{
        mal_id: 154587,
        title: 'Sousou no Frieren',
        title_english: "Frieren: Beyond Journey's End",
        title_japanese: '葬送のフリーレン',
        year: 2023,
        type: 'TV',
        synopsis: '<i>After</i> the quest&hellip;',
      }],
    });
  });

  const result = await searchMetadata({
    providerId: 'jikan',
    query: 'Frieren',
    year: 2023,
    kind: 'movie',
    fetchImpl,
  });

  assert.equal(result.providerId, 'jikan');
  assert.deepEqual(result.results, [{
    id: '154587',
    title: "Frieren: Beyond Journey's End",
    originalTitle: '葬送のフリーレン',
    year: 2023,
    kind: 'anime',
    overview: 'After the quest…',
  }]);
});

test('Jikan HTTP errors surface status and API message', async () => {
  const fetchImpl = scriptedFetch(() => jsonResponse(
    { status: 429, type: 'RateLimitException', message: 'You are rate limited' },
    { status: 429 },
  ));
  await assert.rejects(
    searchMetadata({ providerId: 'jikan', query: 'Frieren', fetchImpl }),
    (error) => /Jikan request failed \(HTTP 429\)/.test(error.message)
      && /You are rate limited/.test(error.message),
  );
});

test('fetchMetadata retrieves Jikan details, characters and optional episode', async () => {
  const fetchImpl = scriptedFetch((call) => {
    if (call.parsedUrl.pathname === '/v4/anime/154587') {
      return jsonResponse({
        data: {
          mal_id: 154587,
          title: 'Sousou no Frieren',
          title_english: "Frieren: Beyond Journey's End",
          title_japanese: '葬送のフリーレン',
          title_synonyms: ['Frieren'],
          year: 2023,
          type: 'TV',
          synopsis: '<p>A mage <b>after</b> the adventure.</p>',
          genres: [{ name: 'Adventure' }, { name: 'Drama' }],
          themes: [{ name: 'Fantasy' }],
          demographics: [{ name: 'Shounen' }],
          studios: [{ name: 'Madhouse' }],
          producers: [{ name: 'Aniplex' }],
          url: 'https://myanimelist.net/anime/154587',
        },
      });
    }
    if (call.parsedUrl.pathname === '/v4/anime/154587/characters') {
      return jsonResponse({
        data: [{
          character: { name: 'Frieren' },
          role: 'Main',
        }],
      });
    }
    if (call.parsedUrl.pathname === '/v4/anime/154587/episodes/3') {
      return jsonResponse({ data: { title: 'Episode Three', mal_id: 3 } });
    }
    throw new Error(`unexpected URL ${call.url}`);
  });

  const result = await fetchMetadata({
    providerId: 'jikan',
    id: '154587',
    season: 1,
    episode: 3,
    fetchImpl,
  });

  assert.equal(result.providerId, 'jikan');
  assert.equal(result.providerName, 'Jikan (MyAnimeList)');
  assert.equal(result.id, '154587');
  assert.equal(result.title, "Frieren: Beyond Journey's End");
  assert.equal(result.originalTitle, '葬送のフリーレン');
  assert.deepEqual(result.altTitles, ['Sousou no Frieren', 'Frieren']);
  assert.equal(result.year, 2023);
  assert.equal(result.kind, 'anime');
  assert.equal(result.overview, 'A mage after the adventure.');
  assert.deepEqual(result.genres, ['Adventure', 'Drama']);
  assert.deepEqual(result.tags, ['Fantasy', 'Shounen']);
  assert.deepEqual(result.characters, [{
    name: 'Frieren',
    nativeName: '',
    role: 'Main',
    description: '',
    gender: '',
    age: '',
    aliases: [],
  }]);
  assert.deepEqual(result.creators, ['Madhouse']);
  assert.deepEqual(result.episode, {
    season: 1,
    episode: 3,
    title: 'Episode Three',
    overview: '',
  });
  assert.equal(result.url, 'https://myanimelist.net/anime/154587');
  assert.equal(fetchImpl.calls.length, 3);
});

test('Jikan optional character/episode lookups tolerate failure but not cancellation', async () => {
  const fetchImpl = scriptedFetch((call) => {
    if (call.parsedUrl.pathname === '/v4/anime/1') {
      return jsonResponse({
        data: {
          mal_id: 1,
          title: 'Cowboy Bebop',
          synopsis: null,
          genres: [],
          studios: [],
        },
      });
    }
    return jsonResponse({ message: 'not found' }, { status: 404 });
  });

  const result = await fetchMetadata({ providerId: 'jikan', id: '1', episode: 2, fetchImpl });
  assert.equal(result.title, 'Cowboy Bebop');
  assert.deepEqual(result.characters, []);
  assert.deepEqual(result.episode, { season: 1, episode: 2, title: '', overview: '' });

  const controller = new AbortController();
  const abortingFetch = scriptedFetch((call) => {
    if (call.parsedUrl.pathname === '/v4/anime/1') {
      return jsonResponse({ data: { mal_id: 1, title: 'Cowboy Bebop' } });
    }
    controller.abort();
    const error = new Error('aborted');
    error.name = 'AbortError';
    throw error;
  });
  await assert.rejects(
    fetchMetadata({ providerId: 'jikan', id: '1', fetchImpl: abortingFetch, signal: controller.signal }),
    (error) => error.name === 'AbortError',
  );
});

test('Jikan missing title rejects readably', async () => {
  const fetchImpl = scriptedFetch(() => jsonResponse({ status: 404, message: 'Not Found' }, { status: 404 }));
  await assert.rejects(
    fetchMetadata({ providerId: 'jikan', id: '999', fetchImpl }),
    /Jikan request failed \(HTTP 404\)/,
  );
  const emptyFetch = scriptedFetch(() => jsonResponse({ data: null }));
  await assert.rejects(
    fetchMetadata({ providerId: 'jikan', id: '999', fetchImpl: emptyFetch }),
    /Jikan title 999 was not found/,
  );
});

// ---------------------------------------------------------------------------
// TMDB
// ---------------------------------------------------------------------------

test('TMDB search requires an API key', async () => {
  const fetchImpl = scriptedFetch(() => {
    throw new Error('fetch should not be called');
  });
  await assert.rejects(
    searchMetadata({ providerId: 'tmdb', query: 'Dune', credentials: {}, fetchImpl }),
    { message: 'TMDB requires an API key. Add it in the metadata source fields.' },
  );
  assert.equal(fetchImpl.calls.length, 0);
});

test('TMDB auto search queries both TV and movies with a v3 key and year filters', async () => {
  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.searchParams.get('api_key'), 'v3-key');
    assert.equal(call.parsedUrl.searchParams.get('query'), 'Dune');
    if (call.parsedUrl.pathname === '/3/search/tv') {
      assert.equal(call.parsedUrl.searchParams.get('first_air_date_year'), '2020');
      return jsonResponse({
        results: [{
          id: 90210,
          name: 'Dune: Prophecy',
          original_name: 'Dune: Prophecy',
          first_air_date: '2020-11-10',
          overview: '<p>TV &amp; stuff</p>',
        }],
      });
    }
    if (call.parsedUrl.pathname === '/3/search/movie') {
      assert.equal(call.parsedUrl.searchParams.get('year'), '2020');
      return jsonResponse({
        results: [{
          id: 438631,
          title: 'Dune',
          original_title: 'Dune',
          release_date: '2020-12-01',
          overview: '<b>Movie</b> plot',
        }],
      });
    }
    throw new Error(`unexpected URL ${call.url}`);
  });

  const result = await searchMetadata({
    providerId: 'tmdb',
    query: 'Dune',
    year: 2020,
    credentials: { apiKey: 'v3-key' },
    fetchImpl,
  });

  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(result.providerId, 'tmdb');
  assert.deepEqual(result.results, [
    {
      id: '90210',
      title: 'Dune: Prophecy',
      originalTitle: 'Dune: Prophecy',
      year: 2020,
      kind: 'series',
      overview: 'TV & stuff',
    },
    {
      id: '438631',
      title: 'Dune',
      originalTitle: 'Dune',
      year: 2020,
      kind: 'movie',
      overview: 'Movie plot',
    },
  ]);
});

test('TMDB kind-specific search queries one endpoint and JWT keys use Bearer auth', async () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.payload.signature';
  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.pathname, '/3/search/tv');
    assert.equal(call.parsedUrl.searchParams.get('query'), 'Severance');
    assert.equal(call.parsedUrl.searchParams.has('api_key'), false);
    assert.equal(call.headers.Authorization, `Bearer ${jwt}`);
    return jsonResponse({
      results: [{
        id: 95396,
        name: 'Severance',
        original_name: 'Severance',
        first_air_date: '2022-02-18',
        overview: 'Work-life balance.',
      }],
    });
  });

  const result = await searchMetadata({
    providerId: 'tmdb',
    query: 'Severance',
    kind: 'series',
    credentials: { apiKey: jwt },
    fetchImpl,
  });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(result.results[0].title, 'Severance');
  assert.equal(result.results[0].kind, 'series');

  const movieFetch = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.pathname, '/3/search/movie');
    return jsonResponse({ results: [] });
  });
  const movieResult = await searchMetadata({
    providerId: 'tmdb',
    query: 'Arrival',
    kind: 'movie',
    credentials: { apiKey: 'v3-key' },
    fetchImpl: movieFetch,
  });
  assert.equal(movieFetch.calls.length, 1);
  assert.deepEqual(movieResult.results, []);
});

test('TMDB HTTP errors include provider, status and status_message', async () => {
  const fetchImpl = scriptedFetch(() => jsonResponse(
    { status_code: 7, status_message: 'Invalid API key' },
    { status: 401 },
  ));
  await assert.rejects(
    searchMetadata({
      providerId: 'tmdb',
      query: 'Dune',
      credentials: { apiKey: 'bad' },
      fetchImpl,
    }),
    (error) => /TMDB request failed \(HTTP 401\)/.test(error.message)
      && /Invalid API key/.test(error.message),
  );
});

test('fetchMetadata retrieves TMDB series details with season/episode info', async () => {
  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.searchParams.get('api_key'), 'tmdb-key');
    if (call.parsedUrl.pathname === '/3/tv/1399') {
      assert.equal(call.parsedUrl.searchParams.get('append_to_response'), 'credits,keywords');
      return jsonResponse({
        id: 1399,
        name: 'Game of Thrones',
        original_name: 'Game of Thrones',
        first_air_date: '2011-04-17',
        overview: '<p>Seven <b>noble</b> families.</p>',
        homepage: '',
        genres: [{ name: 'Drama' }, { name: 'Fantasy' }],
        keywords: { results: [{ name: 'throne' }, { name: 'winter' }] },
        created_by: [{ name: 'David Benioff' }, { name: 'D. B. Weiss' }],
        credits: {
          cast: [
            { name: 'Emilia Clarke', character: 'Daenerys Targaryen' },
            { name: 'Kit Harington', character: 'Jon Snow' },
          ],
          crew: [],
        },
      });
    }
    if (call.parsedUrl.pathname === '/3/tv/1399/season/1') {
      return jsonResponse({
        episodes: [{
          episode_number: 1,
          season_number: 1,
          name: 'Winter Is Coming',
          overview: '<p>Ned &amp; family meet the king.</p>',
          guest_stars: [
            { character: 'Jon Snow' },
            { character: 'Visitor', name: 'Actor', gender: 2 },
          ],
        }],
      });
    }
    throw new Error(`unexpected URL ${call.url}`);
  });

  const result = await fetchMetadata({
    providerId: 'tmdb',
    id: '1399',
    kind: 'series',
    season: 1,
    episode: 1,
    credentials: { apiKey: 'tmdb-key' },
    fetchImpl,
  });

  assert.equal(result.providerId, 'tmdb');
  assert.equal(result.providerName, 'TMDB');
  assert.equal(result.id, '1399');
  assert.equal(result.title, 'Game of Thrones');
  assert.equal(result.originalTitle, 'Game of Thrones');
  assert.equal(result.year, 2011);
  assert.equal(result.kind, 'series');
  assert.equal(result.overview, 'Seven noble families.');
  assert.deepEqual(result.genres, ['Drama', 'Fantasy']);
  assert.deepEqual(result.tags, ['throne', 'winter']);
  assert.deepEqual(result.characters, [
    {
      name: 'Daenerys Targaryen',
      nativeName: '',
      role: '',
      description: '',
      gender: '',
      age: '',
      aliases: [],
    },
    {
      name: 'Jon Snow',
      nativeName: '',
      role: '',
      description: '',
      gender: '',
      age: '',
      aliases: [],
    },
    { name: 'Visitor', nativeName: '', role: '', description: '', gender: '', age: '', aliases: [] },
  ]);
  assert.deepEqual(result.creators, ['David Benioff', 'D. B. Weiss']);
  assert.deepEqual(result.episode, {
    season: 1,
    episode: 1,
    title: 'Winter Is Coming',
    overview: 'Ned & family meet the king.',
  });
  assert.equal(result.url, 'https://www.themoviedb.org/tv/1399');
  assert.equal(fetchImpl.calls.length, 2);
});

test('fetchMetadata retrieves TMDB movie details and tolerates missing season lookup', async () => {
  const movieFetch = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.pathname, '/3/movie/603');
    assert.equal(call.parsedUrl.searchParams.get('api_key'), 'key');
    return jsonResponse({
      id: 603,
      title: 'The Matrix',
      original_title: 'The Matrix',
      release_date: '1999-03-30',
      overview: 'A hacker learns the truth.',
      genres: [{ name: 'Action' }, { name: 'Science Fiction' }],
      keywords: { keywords: [{ name: 'artificial reality' }] },
      credits: {
        cast: [{ name: 'Keanu Reeves', character: 'Neo' }],
        crew: [
          { name: 'Lana Wachowski', job: 'Director' },
          { name: 'Lilly Wachowski', job: 'Director' },
          { name: 'Lana Wachowski', job: 'Writer' },
        ],
      },
    });
  });

  const movie = await fetchMetadata({
    providerId: 'tmdb',
    id: '603',
    kind: 'movie',
    credentials: { apiKey: 'key' },
    fetchImpl: movieFetch,
  });
  assert.equal(movie.kind, 'movie');
  assert.equal(movie.year, 1999);
  assert.equal(movie.episode, null);
  assert.deepEqual(movie.tags, ['artificial reality']);
  assert.deepEqual(movie.creators, ['Lana Wachowski', 'Lilly Wachowski']);
  assert.equal(movie.url, 'https://www.themoviedb.org/movie/603');

  const seriesFetch = scriptedFetch((call) => {
    if (call.parsedUrl.pathname === '/3/tv/10') {
      return jsonResponse({
        id: 10,
        name: 'Show',
        original_name: 'Show',
        first_air_date: '2020-01-01',
        overview: '',
        genres: [],
        keywords: { results: [] },
        created_by: [],
        credits: { cast: [], crew: [] },
      });
    }
    if (call.parsedUrl.pathname === '/3/tv/10/season/2') {
      return jsonResponse({ message: 'Season not found' }, { status: 404 });
    }
    throw new Error(`unexpected URL ${call.url}`);
  });

  const series = await fetchMetadata({
    providerId: 'tmdb',
    id: '10',
    kind: 'series',
    season: 2,
    episode: 4,
    credentials: { apiKey: 'key' },
    fetchImpl: seriesFetch,
  });
  assert.deepEqual(series.episode, { season: 2, episode: 4, title: '', overview: '' });
});

test('TMDB auto fetch falls back from movie to TV on 404', async () => {
  const fetchImpl = scriptedFetch((call) => {
    if (call.parsedUrl.pathname === '/3/movie/555') {
      return jsonResponse({ status_message: 'Not found' }, { status: 404 });
    }
    if (call.parsedUrl.pathname === '/3/tv/555') {
      return jsonResponse({
        id: 555,
        name: 'TV Show',
        original_name: 'TV Show',
        first_air_date: '2022-05-01',
        overview: 'A show.',
        genres: [{ name: 'Drama' }],
        keywords: { results: [] },
        created_by: [{ name: 'Creator' }],
        credits: { cast: [], crew: [] },
      });
    }
    throw new Error(`unexpected URL ${call.url}`);
  });

  const result = await fetchMetadata({
    providerId: 'tmdb',
    id: '555',
    kind: 'auto',
    credentials: { apiKey: 'key' },
    fetchImpl,
  });
  assert.equal(result.kind, 'series');
  assert.equal(result.title, 'TV Show');
  assert.equal(fetchImpl.calls.length, 2);
});

test('TMDB explicit kind fetch does not silently fall back and surfaces 404', async () => {
  const fetchImpl = scriptedFetch(() => jsonResponse({ status_message: 'Not found' }, { status: 404 }));
  await assert.rejects(
    fetchMetadata({
      providerId: 'tmdb',
      id: '42',
      kind: 'series',
      credentials: { apiKey: 'key' },
      fetchImpl,
    }),
    /TMDB request failed \(HTTP 404\)/,
  );
  assert.equal(fetchImpl.calls.length, 1);
});

// ---------------------------------------------------------------------------
// TVmaze
// ---------------------------------------------------------------------------

test('searchMetadata queries TVmaze and maps show summaries', async () => {
  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.origin + call.parsedUrl.pathname, 'https://api.tvmaze.com/search/shows');
    assert.equal(call.parsedUrl.searchParams.get('q'), 'Game of Thrones');
    return jsonResponse([
      {
        score: 0.9,
        show: {
          id: 82,
          name: 'Game of Thrones',
          premiered: '2011-04-17',
          summary: '<p>Seven <b>kingdoms</b> fight.</p>',
        },
      },
    ]);
  });

  const result = await searchMetadata({ providerId: 'tvmaze', query: 'Game of Thrones', fetchImpl });
  assert.equal(result.providerId, 'tvmaze');
  assert.deepEqual(result.results, [{
    id: '82',
    title: 'Game of Thrones',
    originalTitle: 'Game of Thrones',
    year: 2011,
    kind: 'series',
    overview: 'Seven kingdoms fight.',
  }]);
});

test('TVmaze search supports json-only fetch responses and missing fields', async () => {
  const fetchImpl = scriptedFetch(() => jsonOnlyResponse([
    { show: { id: 1, name: 'Minimal Show' } },
  ]));
  const result = await searchMetadata({ providerId: 'tvmaze', query: 'Minimal', fetchImpl });
  assert.deepEqual(result.results[0], {
    id: '1',
    title: 'Minimal Show',
    originalTitle: 'Minimal Show',
    year: null,
    kind: 'series',
    overview: '',
  });
});

test('fetchMetadata retrieves TVmaze show details, cast and episode', async () => {
  const fetchImpl = scriptedFetch((call) => {
    if (call.parsedUrl.pathname === '/shows/82') {
      assert.equal(call.parsedUrl.searchParams.get('embed'), 'cast');
      return jsonResponse({
        id: 82,
        name: 'Game of Thrones',
        premiered: '2011-04-17',
        summary: '<p>Noble <i>families</i> scheme.</p>',
        genres: ['Drama', 'Adventure', 'Drama'],
        url: 'https://www.tvmaze.com/shows/82/game-of-thrones',
        _embedded: {
          cast: [
            { person: { name: 'Emilia Clarke' }, character: { name: 'Daenerys Targaryen' } },
            { person: { name: 'Kit Harington' }, character: { name: 'Jon Snow' } },
          ],
        },
      });
    }
    if (call.parsedUrl.pathname === '/shows/82/episodebynumber') {
      assert.equal(call.parsedUrl.searchParams.get('season'), '1');
      assert.equal(call.parsedUrl.searchParams.get('number'), '1');
      return jsonResponse({
        name: 'Winter Is Coming',
        summary: '<p>Series premiere.</p>',
        season: 1,
        number: 1,
      });
    }
    throw new Error(`unexpected URL ${call.url}`);
  });

  const result = await fetchMetadata({
    providerId: 'tvmaze',
    id: '82',
    season: 1,
    episode: 1,
    fetchImpl,
  });

  assert.equal(result.providerId, 'tvmaze');
  assert.equal(result.providerName, 'TVmaze');
  assert.equal(result.title, 'Game of Thrones');
  assert.equal(result.year, 2011);
  assert.equal(result.kind, 'series');
  assert.equal(result.overview, 'Noble families scheme.');
  assert.deepEqual(result.genres, ['Drama', 'Adventure']);
  assert.deepEqual(result.characters, [
    {
      name: 'Daenerys Targaryen',
      nativeName: '',
      role: '',
      description: '',
      gender: '',
      age: '',
      aliases: [],
    },
    {
      name: 'Jon Snow',
      nativeName: '',
      role: '',
      description: '',
      gender: '',
      age: '',
      aliases: [],
    },
  ]);
  assert.equal(result.episode.title, 'Winter Is Coming');
  assert.equal(result.episode.overview, 'Series premiere.');
  assert.equal(result.episode.season, 1);
  assert.equal(result.episode.episode, 1);
  assert.equal(result.url, 'https://www.tvmaze.com/shows/82/game-of-thrones');
});

test('TVmaze tolerates a failed episode lookup and reports HTTP errors', async () => {
  const fetchImpl = scriptedFetch((call) => {
    if (call.parsedUrl.pathname === '/shows/1') {
      return jsonResponse({ id: 1, name: 'Show', genres: [], _embedded: { cast: [] } });
    }
    return jsonResponse({ message: 'Not found' }, { status: 404 });
  });

  const result = await fetchMetadata({ providerId: 'tvmaze', id: '1', season: 2, episode: 3, fetchImpl });
  assert.deepEqual(result.episode, { season: 2, episode: 3, title: '', overview: '' });
  assert.equal(result.url, 'https://www.tvmaze.com/shows/1');

  const errorFetch = scriptedFetch(() => jsonResponse({ message: 'Not found' }, { status: 404 }));
  await assert.rejects(
    fetchMetadata({ providerId: 'tvmaze', id: '404', fetchImpl: errorFetch }),
    /TVmaze request failed \(HTTP 404\)/,
  );
});

// ---------------------------------------------------------------------------
// OMDb
// ---------------------------------------------------------------------------

test('OMDb search requires an API key and sends type/year filters', async () => {
  const missingFetch = scriptedFetch(() => {
    throw new Error('fetch should not be called');
  });
  await assert.rejects(
    searchMetadata({ providerId: 'omdb', query: 'Inception', fetchImpl: missingFetch }),
    { message: 'OMDb (IMDb) requires an API key. Add it in the metadata source fields.' },
  );
  assert.equal(missingFetch.calls.length, 0);

  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.origin + call.parsedUrl.pathname, 'https://www.omdbapi.com/');
    assert.equal(call.parsedUrl.searchParams.get('apikey'), 'omdb-key');
    assert.equal(call.parsedUrl.searchParams.get('s'), 'Inception');
    assert.equal(call.parsedUrl.searchParams.get('type'), 'movie');
    assert.equal(call.parsedUrl.searchParams.get('y'), '2010');
    return jsonResponse({
      Response: 'True',
      Search: [
        { Title: 'Inception', Year: '2010', imdbID: 'tt1375666', Type: 'movie' },
        { Title: 'Series X', Year: '2010–2012', imdbID: 'tt2', Type: 'series' },
      ],
    });
  });

  const result = await searchMetadata({
    providerId: 'omdb',
    query: 'Inception',
    kind: 'movie',
    year: 2010,
    credentials: { apiKey: 'omdb-key' },
    fetchImpl,
  });

  assert.equal(result.providerId, 'omdb');
  assert.deepEqual(result.results, [
    {
      id: 'tt1375666',
      title: 'Inception',
      originalTitle: 'Inception',
      year: 2010,
      kind: 'movie',
      overview: '',
    },
    {
      id: 'tt2',
      title: 'Series X',
      originalTitle: 'Series X',
      year: 2010,
      kind: 'series',
      overview: '',
    },
  ]);
});

test('OMDb search handles not-found, auto kind, rejected keys and HTTP errors', async () => {
  const notFoundFetch = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.searchParams.has('type'), false);
    return jsonResponse({ Response: 'False', Error: 'Movie not found!' });
  });
  const empty = await searchMetadata({
    providerId: 'omdb',
    query: 'Nope',
    credentials: { apiKey: 'key' },
    fetchImpl: notFoundFetch,
  });
  assert.deepEqual(empty.results, []);

  const keyFetch = scriptedFetch(() => jsonResponse({ Response: 'False', Error: 'Invalid API key!' }));
  await assert.rejects(
    searchMetadata({ providerId: 'omdb', query: 'X', credentials: { apiKey: 'bad' }, fetchImpl: keyFetch }),
    /OMDb rejected the API key: Invalid API key!/,
  );

  const tooManyFetch = scriptedFetch(() => jsonResponse({ Response: 'False', Error: 'Too many results.' }));
  await assert.rejects(
    searchMetadata({ providerId: 'omdb', query: 'X', credentials: { apiKey: 'key' }, fetchImpl: tooManyFetch }),
    /OMDb search failed: Too many results\./,
  );

  const httpFetch = scriptedFetch(() => jsonResponse({ Error: 'Server error' }, { status: 500 }));
  await assert.rejects(
    searchMetadata({ providerId: 'omdb', query: 'X', credentials: { apiKey: 'key' }, fetchImpl: httpFetch }),
    /OMDb request failed \(HTTP 500\)/,
  );
});

test('fetchMetadata retrieves OMDb movie details', async () => {
  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.searchParams.get('apikey'), 'omdb-key');
    assert.equal(call.parsedUrl.searchParams.get('i'), 'tt0133093');
    assert.equal(call.parsedUrl.searchParams.get('plot'), 'full');
    return jsonResponse({
      Response: 'True',
      Title: 'The Matrix',
      Year: '1999',
      Type: 'movie',
      Plot: '<p>A hacker <b>learns</b> the truth.</p>',
      Genre: 'Action, Sci-Fi, Action',
      Director: 'Lana Wachowski, Lilly Wachowski',
      Writer: 'Lilly Wachowski, Lana Wachowski, Yuri',
      Actors: 'Keanu Reeves, Laurence Fishburne',
      imdbID: 'tt0133093',
    });
  });

  const result = await fetchMetadata({
    providerId: 'omdb',
    id: 'tt0133093',
    credentials: { apiKey: 'omdb-key' },
    fetchImpl,
  });

  assert.equal(result.providerId, 'omdb');
  assert.equal(result.providerName, 'OMDb (IMDb)');
  assert.equal(result.id, 'tt0133093');
  assert.equal(result.title, 'The Matrix');
  assert.equal(result.originalTitle, 'The Matrix');
  assert.deepEqual(result.altTitles, []);
  assert.equal(result.year, 1999);
  assert.equal(result.kind, 'movie');
  assert.equal(result.overview, 'A hacker learns the truth.');
  assert.deepEqual(result.genres, ['Action', 'Sci-Fi']);
  assert.deepEqual(result.tags, []);
  assert.deepEqual(result.characters, []);
  assert.deepEqual(result.creators, ['Lana Wachowski', 'Lilly Wachowski', 'Yuri']);
  assert.equal(result.episode, null);
  assert.equal(result.url, 'https://www.imdb.com/title/tt0133093/');
});

test('fetchMetadata retrieves OMDb series episode details', async () => {
  const fetchImpl = scriptedFetch((call) => {
    assert.equal(call.parsedUrl.searchParams.get('i'), 'tt0944947');
    if (call.parsedUrl.searchParams.has('Season')) {
      assert.equal(call.parsedUrl.searchParams.get('Season'), '1');
      assert.equal(call.parsedUrl.searchParams.get('Episode'), '1');
      return jsonResponse({
        Response: 'True',
        Title: 'Winter Is Coming',
        Plot: '<p>Ned Stark <i>joins</i> the king.</p>',
        Season: '1',
        Episode: '1',
      });
    }
    return jsonResponse({
      Response: 'True',
      Title: 'Game of Thrones',
      Year: '2011–2019',
      Type: 'series',
      Plot: 'N/A',
      Genre: 'Drama, Fantasy',
      Director: 'N/A',
      Writer: 'David Benioff, D. B. Weiss',
      Actors: 'Emilia Clarke',
      imdbID: 'tt0944947',
    });
  });

  const result = await fetchMetadata({
    providerId: 'omdb',
    id: 'tt0944947',
    kind: 'series',
    season: 1,
    episode: 1,
    credentials: { apiKey: 'key' },
    fetchImpl,
  });

  assert.equal(result.kind, 'series');
  assert.equal(result.year, 2011);
  assert.equal(result.overview, '');
  assert.deepEqual(result.genres, ['Drama', 'Fantasy']);
  assert.deepEqual(result.creators, ['David Benioff', 'D. B. Weiss']);
  assert.deepEqual(result.episode, {
    season: 1,
    episode: 1,
    title: 'Winter Is Coming',
    overview: 'Ned Stark joins the king.',
  });
  assert.equal(fetchImpl.calls.length, 2);
});

test('OMDb fetch surfaces not-found and rejected key errors', async () => {
  const notFoundFetch = scriptedFetch(() => jsonResponse({ Response: 'False', Error: 'Movie not found!' }));
  await assert.rejects(
    fetchMetadata({ providerId: 'omdb', id: 'tt0', credentials: { apiKey: 'key' }, fetchImpl: notFoundFetch }),
    /OMDb title tt0 was not found/,
  );

  const keyFetch = scriptedFetch(() => jsonResponse({ Response: 'False', Error: 'Invalid API key!' }));
  await assert.rejects(
    fetchMetadata({ providerId: 'omdb', id: 'tt0', credentials: { apiKey: 'bad' }, fetchImpl: keyFetch }),
    /OMDb rejected the API key: Invalid API key!/,
  );
});

// ---------------------------------------------------------------------------
// Transport robustness
// ---------------------------------------------------------------------------

test('network failures wrap provider names while abort errors propagate', async () => {
  const networkFetch = scriptedFetch(() => {
    throw fetchError('offline');
  });
  await assert.rejects(
    searchMetadata({ providerId: 'tvmaze', query: 'Show', fetchImpl: networkFetch }),
    /TVmaze request failed: offline/,
  );

  const controller = new AbortController();
  controller.abort();
  const abortFetch = scriptedFetch((call) => {
    assert.equal(call.signal, controller.signal);
    const error = new Error('cancelled');
    error.name = 'AbortError';
    throw error;
  });
  await assert.rejects(
    searchMetadata({
      providerId: 'tvmaze',
      query: 'Show',
      fetchImpl: abortFetch,
      signal: controller.signal,
    }),
    (error) => error.name === 'AbortError',
  );
});

test('invalid JSON responses reject readably', async () => {
  const fetchImpl = scriptedFetch(() => ({
    ok: true,
    status: 200,
    async text() {
      return '<html>not json</html>';
    },
  }));
  await assert.rejects(
    searchMetadata({ providerId: 'tvmaze', query: 'Show', fetchImpl }),
    /TVmaze returned an invalid JSON response/,
  );
});

// ---------------------------------------------------------------------------
// Multi-source search
// ---------------------------------------------------------------------------

test('searchAllMetadata queries known providers in order, routes credentials and captures partial failures', async () => {
  const fetchImpl = scriptedFetch((call) => {
    if (call.parsedUrl.origin === 'https://graphql.anilist.co') {
      const payload = JSON.parse(call.body);
      assert.deepEqual(payload.variables, { search: 'Re:Zero', seasonYear: 2016 });
      return jsonResponse({
        data: {
          Page: {
            media: [{
              id: 31240,
              title: { romaji: 'Re:Zero', english: 'Re:ZERO', native: 'Re:ゼロ' },
              seasonYear: 2016,
              startDate: { year: 2016 },
              format: 'TV',
              type: 'ANIME',
              description: '<p>AniList overview</p>',
            }],
          },
        },
      });
    }
    if (call.parsedUrl.origin === 'https://api.themoviedb.org') {
      assert.equal(call.parsedUrl.pathname, '/3/search/tv');
      assert.equal(call.parsedUrl.searchParams.get('api_key'), 'tmdb-key');
      return jsonResponse({ status_message: 'Invalid API key' }, { status: 401 });
    }
    if (call.parsedUrl.origin === 'https://api.tvmaze.com') {
      assert.equal(call.parsedUrl.pathname, '/search/shows');
      return jsonResponse([{
        show: {
          id: 82,
          name: 'Re:ZERO',
          premiered: '2016-04-04',
          summary: '<p>TVmaze overview</p>',
        },
      }]);
    }
    throw new Error(`unexpected URL ${call.url}`);
  });

  const summary = await searchAllMetadata({
    providerIds: ['anilist', 'unknown', '  ', 'tmdb', 'tvmaze'],
    query: 'Re:Zero',
    year: 2016,
    kind: 'series',
    credentialsByProvider: { tmdb: { apiKey: 'tmdb-key' } },
    fetchImpl,
  });

  assert.equal(fetchImpl.calls.length, 3);
  assert.deepEqual(summary.results, [
    {
      id: '31240',
      title: 'Re:ZERO',
      originalTitle: 'Re:ゼロ',
      year: 2016,
      kind: 'anime',
      overview: 'AniList overview',
      providerId: 'anilist',
      providerName: 'AniList',
    },
    {
      id: '82',
      title: 'Re:ZERO',
      originalTitle: 'Re:ZERO',
      year: 2016,
      kind: 'series',
      overview: 'TVmaze overview',
      providerId: 'tvmaze',
      providerName: 'TVmaze',
    },
  ]);
  assert.equal(summary.errors.length, 1);
  assert.equal(summary.errors[0].providerId, 'tmdb');
  assert.equal(summary.errors[0].providerName, 'TMDB');
  assert.equal(typeof summary.errors[0].error, 'string');
  assert.match(summary.errors[0].error, /TMDB request failed \(HTTP 401\): Invalid API key/);
});

test('searchAllMetadata skips unknown providers and cancels when aborted', async () => {
  const untouched = scriptedFetch(() => {
    throw new Error('fetch should not be called');
  });
  const empty = await searchAllMetadata({
    providerIds: ['unknown', '', null],
    query: 'Show',
    fetchImpl: untouched,
  });
  assert.deepEqual(empty, { results: [], errors: [] });
  assert.equal(untouched.calls.length, 0);

  const controller = new AbortController();
  const abortFetch = scriptedFetch((call) => {
    assert.equal(call.signal, controller.signal);
    controller.abort();
    const error = new Error('aborted');
    error.name = 'AbortError';
    throw error;
  });
  await assert.rejects(
    searchAllMetadata({
      providerIds: ['anilist', 'tvmaze'],
      query: 'Re:Zero',
      fetchImpl: abortFetch,
      signal: controller.signal,
    }),
    (error) => error.message === 'cancelled',
  );

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    searchAllMetadata({
      providerIds: ['tvmaze'],
      query: 'Re:Zero',
      fetchImpl: untouched,
      signal: preAborted.signal,
    }),
    (error) => error.message === 'cancelled',
  );
  assert.equal(untouched.calls.length, 0);
});

// ---------------------------------------------------------------------------
// mergeMetadata
// ---------------------------------------------------------------------------

test('mergeMetadata combines sources, characters, aliases, roles, genres, overviews and episodes', () => {
  const anilist = {
    providerId: 'anilist',
    providerName: 'AniList',
    id: '31240',
    title: 'Re:ZERO',
    originalTitle: 'Re:ゼロ',
    altTitles: ['ReZero', 'Re:0'],
    year: null,
    kind: 'anime',
    overview: 'AniList overview',
    genres: ['Action', 'Fantasy'],
    tags: ['Isekai', 'Time Loop'],
    characters: [
      {
        name: 'Emilia',
        nativeName: 'エミリア',
        role: 'SUPPORTING',
        description: 'Silver-haired half-elf',
        gender: 'Female',
        age: '18',
        aliases: ['Emilia-tan'],
      },
      {
        name: 'Natsuki Subaru',
        nativeName: 'ナツキ・スバル',
        role: 'SUPPORTING',
        description: 'Short',
        gender: '',
        age: '',
        aliases: ['Subaru Natsuki', 'Subaru'],
      },
      {
        name: 'Puck',
        nativeName: 'パック',
        role: 'SUPPORTING',
        description: '',
        gender: '',
        age: '',
        aliases: ['Great Spirit Puck'],
      },
      {
        name: 'Beatrice',
        nativeName: 'ベアトリス',
        role: 'MAIN',
        description: '',
        gender: 'Female',
        age: '',
        aliases: [],
      },
    ],
    creators: ['White Fox'],
    episode: { season: 1, episode: null, title: '', overview: '' },
    url: '',
  };
  const tmdb = {
    providerId: 'tmdb',
    providerName: 'TMDB',
    id: '65942',
    title: 'Re:ZERO -Starting Life in Another World-',
    originalTitle: 'Re:ZERO',
    altTitles: ['ReZero', 'Re:ZERO'],
    year: 2016,
    kind: 'series',
    overview: 'TMDB overview',
    genres: ['Fantasy', 'Drama'],
    tags: ['Isekai', 'Another World'],
    characters: [
      {
        name: 'Subaru Natsuki',
        nativeName: '',
        role: 'MAIN',
        description: 'A much longer description of Subaru Natsuki.',
        gender: 'Male',
        age: '17',
        aliases: ['Barusu'],
      },
      {
        name: 'Great Spirit Puck',
        nativeName: '',
        role: 'MAIN',
        description: 'A spirit',
        gender: 'Male',
        age: '',
        aliases: [],
      },
      {
        name: 'Random',
        nativeName: '',
        role: '',
        description: '',
        gender: '',
        age: '',
        aliases: [],
      },
    ],
    creators: ['White Fox', 'Tappei Nagatsuki'],
    episode: { season: null, episode: 2, title: 'Episode 2', overview: 'Episode two plot' },
    url: 'https://www.themoviedb.org/tv/65942',
  };

  const merged = mergeMetadata([anilist, tmdb]);
  assert.equal(merged.providerId, 'combined');
  assert.equal(merged.id, 'combined');
  assert.equal(merged.providerName, 'AniList + TMDB');
  assert.deepEqual(merged.sources, [
    { providerId: 'anilist', providerName: 'AniList', id: '31240', title: 'Re:ZERO', url: '' },
    {
      providerId: 'tmdb',
      providerName: 'TMDB',
      id: '65942',
      title: 'Re:ZERO -Starting Life in Another World-',
      url: 'https://www.themoviedb.org/tv/65942',
    },
  ]);
  assert.equal(merged.title, 'Re:ZERO');
  assert.equal(merged.originalTitle, 'Re:ゼロ');
  assert.deepEqual(merged.altTitles, ['ReZero', 'Re:0']);
  assert.equal(merged.year, 2016);
  assert.equal(merged.kind, 'anime');
  assert.equal(merged.overview, 'AniList overview\n\nTMDB overview');
  assert.deepEqual(merged.genres, ['Action', 'Fantasy', 'Drama']);
  assert.deepEqual(merged.tags, ['Isekai', 'Time Loop', 'Another World']);
  assert.deepEqual(merged.creators, ['White Fox', 'Tappei Nagatsuki']);
  assert.deepEqual(merged.episode, {
    season: 1,
    episode: 2,
    title: 'Episode 2',
    overview: 'Episode two plot',
  });
  assert.equal(merged.url, 'https://www.themoviedb.org/tv/65942');
  assert.deepEqual(merged.characters.map((character) => character.name), [
    'Natsuki Subaru',
    'Puck',
    'Beatrice',
    'Emilia',
    'Random',
  ]);

  const subaru = merged.characters[0];
  assert.deepEqual(subaru, {
    name: 'Natsuki Subaru',
    nativeName: 'ナツキ・スバル',
    role: 'MAIN',
    description: 'A much longer description of Subaru Natsuki.',
    gender: 'Male',
    age: '17',
    aliases: ['Subaru Natsuki', 'Subaru', 'Barusu'],
  });
  const puck = merged.characters[1];
  assert.equal(puck.role, 'MAIN');
  assert.equal(puck.description, 'A spirit');
  assert.equal(puck.gender, 'Male');
  assert.deepEqual(puck.aliases, ['Great Spirit Puck']);
  assert.equal(merged.characters[2].name, 'Beatrice');
  assert.equal(merged.characters[3].name, 'Emilia');
  assert.equal(merged.characters[3].role, 'SUPPORTING');
  assert.deepEqual(merged.characters[4], {
    name: 'Random',
    nativeName: '',
    role: '',
    description: '',
    gender: '',
    age: '',
    aliases: [],
  });
});

test('mergeMetadata caps merged collections, descriptions, aliases and characters', () => {
  const aliases = Array.from({ length: 15 }, (_, index) => `Alias ${index + 1}`);
  const merged = mergeMetadata([
    {
      providerId: 'anilist',
      providerName: 'AniList',
      id: '1',
      title: 'Title',
      kind: 'anime',
      overview: 'A'.repeat(2500),
      genres: Array.from({ length: 25 }, (_, index) => `Genre ${index + 1}`),
      tags: Array.from({ length: 50 }, (_, index) => `Tag ${index + 1}`),
      characters: Array.from({ length: 30 }, (_, index) => ({
        name: `Unique ${index + 1}`,
        role: 'SUPPORTING',
        description: '',
        gender: '',
        age: '',
        aliases: [],
      })),
      creators: Array.from({ length: 20 }, (_, index) => `Creator ${index + 1}`),
      episode: null,
      url: '',
    },
    {
      providerId: 'tmdb',
      providerName: 'TMDB',
      id: '2',
      title: 'Title',
      kind: 'series',
      overview: 'B'.repeat(2500),
      genres: [],
      tags: [],
      characters: [
        {
          name: 'Hero',
          nativeName: '',
          role: 'MAIN',
          description: 'x'.repeat(1500),
          gender: 'Male',
          age: '20',
          aliases,
        },
        {
          name: 'Alias 1',
          nativeName: '',
          role: 'SUPPORTING',
          description: 'short',
          gender: 'Female',
          age: '',
          aliases: ['Other'],
        },
      ],
      creators: [],
      episode: null,
      url: '',
    },
  ]);

  assert.equal(merged.overview.length, 4000);
  assert.equal(merged.genres.length, 20);
  assert.equal(merged.tags.length, 40);
  assert.equal(merged.creators.length, 16);
  assert.equal(merged.characters.length, 24);
  const hero = merged.characters[0];
  assert.equal(hero.name, 'Hero');
  assert.equal(hero.role, 'MAIN');
  assert.equal(hero.gender, 'Male');
  assert.equal(hero.age, '20');
  assert.equal(hero.description.length, 1200);
  assert.deepEqual(hero.aliases, aliases.slice(0, 12));
  assert.equal(merged.characters.filter((character) => character.name === 'Alias 1').length, 0);
});

test('mergeMetadata rejects empty input', () => {
  assert.throws(() => mergeMetadata([]), /No metadata to merge/);
  assert.throws(() => mergeMetadata(null), /No metadata to merge/);
  assert.throws(() => mergeMetadata([null, {}]), /No metadata to merge/);
});


// ---------------------------------------------------------------------------
// Availability probes
// ---------------------------------------------------------------------------

test('probeMetadataProvider performs lightweight checks for all five providers', async () => {
  const fetchImpl = scriptedFetch((call) => {
    const host = call.parsedUrl.hostname;
    if (host === 'graphql.anilist.co') return jsonResponse({ data: { Media: { id: 1 } } });
    if (host === 'api.jikan.moe') return jsonResponse({ data: { mal_id: 1 } });
    if (host === 'api.themoviedb.org') return jsonResponse({ images: { base_url: 'https://image.tmdb.org/t/p/' } });
    if (host === 'api.tvmaze.com') return jsonResponse({ id: 1, name: 'Under the Dome' });
    if (host === 'www.omdbapi.com') return jsonResponse({ Response: 'True', Title: 'The Shawshank Redemption' });
    throw new Error(`unexpected host ${host}`);
  });

  const anilist = await probeMetadataProvider({ providerId: 'anilist', fetchImpl });
  const jikan = await probeMetadataProvider({ providerId: 'jikan', fetchImpl });
  const tmdb = await probeMetadataProvider({ providerId: 'tmdb', credentials: { apiKey: 'tmdb-probe-key' }, fetchImpl });
  const tvmaze = await probeMetadataProvider({ providerId: 'tvmaze', fetchImpl });
  const omdb = await probeMetadataProvider({ providerId: 'omdb', credentials: { apiKey: 'omdb-probe-key' }, fetchImpl });

  for (const result of [anilist, jikan, tmdb, tvmaze, omdb]) {
    assert.equal(result.ok, true, `${result.providerId} probe ok`);
    assert.equal(result.error, null);
    assert.ok(Number.isFinite(result.latencyMs) && result.latencyMs >= 0);
    assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
  }
  assert.equal(fetchImpl.calls.length, 5);

  const [anilistCall, jikanCall, tmdbCall, tvmazeCall, omdbCall] = fetchImpl.calls;
  assert.equal(anilistCall.method, 'POST');
  assert.equal(anilistCall.parsedUrl.hostname, 'graphql.anilist.co');
  assert.match(String(anilistCall.body), /Media\(id: 1/);
  assert.equal(jikanCall.parsedUrl.pathname, '/v4/anime/1');
  assert.equal(tvmazeCall.parsedUrl.pathname, '/shows/1');
  assert.equal(tmdbCall.parsedUrl.pathname, '/3/configuration');
  assert.equal(tmdbCall.parsedUrl.searchParams.get('api_key'), 'tmdb-probe-key');
  assert.equal(omdbCall.parsedUrl.searchParams.get('apikey'), 'omdb-probe-key');
  assert.equal(omdbCall.parsedUrl.searchParams.get('i'), 'tt0111161');
});

test('probeMetadataProvider reports missing credentials, provider errors and invalid ids without throwing', async () => {
  const fetchImpl = scriptedFetch(() => jsonResponse({}));
  const tmdb = await probeMetadataProvider({ providerId: 'tmdb', credentials: {}, fetchImpl });
  assert.equal(tmdb.ok, false);
  assert.match(tmdb.error, /requires an API key/);
  const omdb = await probeMetadataProvider({ providerId: 'omdb', credentials: {}, fetchImpl });
  assert.equal(omdb.ok, false);
  assert.match(omdb.error, /requires an API key/);
  assert.equal(fetchImpl.calls.length, 0, 'missing credentials do not hit the network');

  const failingFetch = scriptedFetch(() => jsonResponse({ message: 'overloaded' }, { status: 503 }));
  const failed = await probeMetadataProvider({ providerId: 'jikan', fetchImpl: failingFetch });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /HTTP 503/);

  const omdbBadKeyFetch = scriptedFetch(() => jsonResponse({ Response: 'False', Error: 'Invalid API key!' }));
  const badKey = await probeMetadataProvider({
    providerId: 'omdb', credentials: { apiKey: 'wrong' }, fetchImpl: omdbBadKeyFetch,
  });
  assert.equal(badKey.ok, false);
  assert.match(badKey.error, /rejected the API key/);

  await assert.rejects(
    () => probeMetadataProvider({ providerId: 'nope', fetchImpl }),
    /Unknown metadata provider/,
  );
});

test('shared aliases cannot merge siblings or mix their profiles', () => {
  const { characters } = mergeMetadata([{ characters: [
    { name: 'Aya Mori', gender: 'Female', aliases: ['Mori', 'The Twins'] },
    { name: 'Ken Mori', gender: 'Male', aliases: ['Mori', 'The Twins'], description: 'Her older brother.' },
  ] }]);
  assert.equal(characters.length, 2);
  assert.equal(characters[0].description, '');
  assert.equal(characters[1].gender, 'Male');
});

test('context enrichment chooses exact matches and rejects spin-offs, remakes and duplicates', () => {
  const title = { title: 'The Apothecary Diaries', year: 2023, kind: 'series' };
  const first = { ...title, providerId: 'anilist' };
  const second = { ...title, providerId: 'tvmaze' };
  assert.deepEqual(contextSources([
    { ...first, title: 'Spin-off' }, first, { ...second, year: 2022 }, second,
    { ...second, id: 'duplicate' }, { ...second, providerId: 'jikan', year: 2025 },
  ], title), [first, second]);
});

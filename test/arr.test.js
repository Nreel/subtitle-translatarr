'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeMappings, mapArrPath, normalizeWebhook } = require('../src/core/arr');

const sonarrSeries = {
  id: 3,
  title: 'Dark',
  titleSlug: 'dark',
  path: '/tv/Dark',
  tvdbId: 70523,
  tvMazeId: 100,
  tmdbId: 456,
  imdbId: 'tt5753856',
  year: 2017,
  genres: ['Drama', 'Mystery'],
  images: [{ coverType: 'poster', url: 'https://example.test/poster.jpg' }],
  tags: [1],
  originalLanguage: { id: 1, name: 'German' },
};

const sonarrEpisodes = [
  { id: 101, seasonNumber: 1, episodeNumber: 1, title: 'Secrets', overview: 'One', airDate: '2017-12-01' },
  { id: 102, seasonNumber: 1, episodeNumber: 2, title: 'Lies', overview: 'Two', airDate: '2017-12-01' },
];

const sonarrFile = {
  id: 55,
  relativePath: 'Season 1/Dark.S01E01.mkv',
  path: '/tv/Dark/Season 1/Dark.S01E01.mkv',
  quality: { quality: { id: 1, name: 'HDTV-720p' }, revision: { version: 1 } },
  releaseGroup: 'GRP',
  sceneName: 'Dark.S01E01.mkv',
  size: 123456,
  dateAdded: '2026-01-01T00:00:00Z',
  languages: [{ id: 1, name: 'English' }],
};

const radarrMovie = {
  id: 7,
  title: 'Inception',
  year: 2010,
  filePath: '/movies/Inception/Inception.mkv',
  folderPath: '/movies/Inception',
  tmdbId: 27205,
  imdbId: 'tt1375666',
  overview: 'Dreams within dreams.',
  genres: ['Sci-Fi'],
  images: [{ coverType: 'poster', url: 'https://example.test/inception.jpg' }],
  tags: [2],
  originalLanguage: { id: 1, name: 'English' },
};

const radarrFile = {
  id: 77,
  relativePath: 'Inception.mkv',
  path: '/movies/Inception/Inception.mkv',
  quality: { quality: { id: 7, name: 'Bluray-1080p' } },
  releaseGroup: 'GRP',
  sceneName: 'Inception.2010.1080p.mkv',
  size: 987654,
  languages: [],
};

test('normalizeMappings cleans entries and keeps roots', () => {
  assert.deepEqual(normalizeMappings(null), []);
  assert.deepEqual(normalizeMappings('nope'), []);
  assert.deepEqual(
    normalizeMappings([
      { from: '  /tv/  ', to: '/media/tv///' },
      { from: 'D:\\Downloads', to: '/' },
      { from: '/', to: '/' },
      { from: '', to: '/x' },
      { from: '/x', to: '   ' },
      null,
      { from: 42, to: '/y' },
    ]),
    [
      { from: '/tv', to: '/media/tv' },
      { from: 'D:/Downloads', to: '/' },
      { from: '/', to: '/' },
    ],
  );
});

test('mapArrPath applies longest boundary prefix and normalizes slashes', () => {
  const mappings = [
    { from: '/tv', to: '/media/tv' },
    { from: '/tv/Dark', to: '/media/dark' },
    { from: 'D:\\Downloads', to: '/downloads' },
  ];

  assert.equal(mapArrPath('/tv/Dark/Season 1/ep.mkv', mappings), '/media/dark/Season 1/ep.mkv');
  assert.equal(mapArrPath('/tv/Other/ep.mkv', mappings), '/media/tv/Other/ep.mkv');
  assert.equal(mapArrPath('/tv', mappings), '/media/tv');
  assert.equal(mapArrPath('/tv2/Other/ep.mkv', mappings), '/tv2/Other/ep.mkv');
  assert.equal(mapArrPath('D:\\Downloads\\file.mkv', mappings), '/downloads/file.mkv');
  assert.equal(mapArrPath('C:\\Other\\file.mkv', mappings), 'C:/Other/file.mkv');
  assert.equal(mapArrPath('C:\\Other\\file.mkv', []), 'C:/Other/file.mkv');
  assert.equal(mapArrPath('', mappings), '');
  assert.equal(mapArrPath(null, mappings), '');
  assert.equal(mapArrPath('/tv/file.mkv', [{ from: '/', to: '/srv' }]), '/srv/tv/file.mkv');
  assert.equal(mapArrPath('/tv/file.mkv', [{ from: '/tv', to: '/' }]), '/file.mkv');
  assert.equal(mapArrPath('/tv/file.mkv', [{ from: '/tv/', to: '/media/tv/' }]), '/media/tv/file.mkv');
});

test('normalizeWebhook validates source and payload', () => {
  assert.throws(() => normalizeWebhook('plex', {}), /unknown ARR source/);
  assert.throws(() => normalizeWebhook('sonarr', null), /payload must be an object/);
  assert.throws(() => normalizeWebhook('radarr', []), /payload must be an object/);
  assert.throws(() => normalizeWebhook('bazarr', 'text'), /payload must be an object/);
});

test('Sonarr Test event', () => {
  assert.deepEqual(normalizeWebhook('sonarr', { eventType: 'Test' }), {
    source: 'sonarr',
    eventType: 'Test',
    actions: [],
    ignored: false,
    test: true,
  });
});

test('Sonarr SeriesAdd emits title-upsert with scanFolder', () => {
  const result = normalizeWebhook('sonarr', { eventType: 'SeriesAdd', series: sonarrSeries });
  assert.equal(result.ignored, false);
  assert.equal(result.test, false);
  assert.deepEqual(result.actions, [{
    type: 'title-upsert',
    scanFolder: true,
    title: {
      sourceId: 'sonarr:70523',
      source: 'sonarr',
      arrId: 3,
      kind: 'series',
      title: 'Dark',
      year: 2017,
      tvdbId: 70523,
      tmdbId: 456,
      imdbId: 'tt5753856',
      path: '/tv/Dark',
      overview: null,
      genres: ['Drama', 'Mystery'],
      images: [{ coverType: 'poster', url: 'https://example.test/poster.jpg' }],
      originalLanguage: { id: 1, name: 'German' },
      monitored: null,
    },
  }]);
});

test('Sonarr SeriesAdd falls back to arrId and skips without any id', () => {
  const fallback = normalizeWebhook('sonarr', {
    eventType: 'SeriesAdd',
    series: { id: 9, title: 'NoTvdb', genres: null, images: undefined },
  });
  assert.equal(fallback.actions.length, 1);
  assert.equal(fallback.actions[0].title.sourceId, 'sonarr:9');
  assert.equal(fallback.actions[0].title.tvdbId, null);
  assert.deepEqual(fallback.actions[0].title.genres, []);
  assert.deepEqual(fallback.actions[0].title.images, []);

  const noId = normalizeWebhook('sonarr', {
    eventType: 'SeriesAdd',
    series: { title: 'Orphan' },
  });
  assert.deepEqual(noId.actions, []);
});

test('Sonarr SeriesDelete emits title-delete', () => {
  const result = normalizeWebhook('sonarr', {
    eventType: 'SeriesDelete',
    series: sonarrSeries,
    deletedFiles: true,
  });
  assert.deepEqual(result.actions, [{
    type: 'title-delete',
    sourceId: 'sonarr:70523',
    source: 'sonarr',
    arrId: 3,
  }]);
  assert.equal(result.ignored, false);
  assert.equal(result.test, false);
});

test('Sonarr Download handles single episodeFile and rename-style fields', () => {
  const payload = {
    eventType: 'Download',
    series: sonarrSeries,
    episodes: sonarrEpisodes,
    episodeFile: {
      ...sonarrFile,
      relativePath: 'Season 1/Dark.S01E02.mkv',
      path: '/tv/Dark/Season 1/Dark.S01E02.mkv',
    },
    isUpgrade: false,
  };
  const result = normalizeWebhook('sonarr', payload);
  assert.equal(result.actions.length, 2);
  assert.equal(result.actions[0].type, 'title-upsert');
  assert.equal(result.actions[0].scanFolder, false);
  assert.deepEqual(result.actions[1], {
    type: 'file-upsert',
    sourceId: 'sonarr:70523',
    source: 'sonarr',
    file: {
      arrFileId: 55,
      path: '/tv/Dark/Season 1/Dark.S01E02.mkv',
      relativePath: 'Season 1/Dark.S01E02.mkv',
      seasonNumber: 1,
      episodeNumber: 2,
      episodeTitle: 'Lies',
      monitored: null,
      quality: sonarrFile.quality,
      size: 123456,
      sceneName: 'Dark.S01E01.mkv',
    },
  });
});

test('Sonarr multi-episode filename resolves season/episode with NxNN naming', () => {
  const payload = {
    eventType: 'Download',
    series: sonarrSeries,
    episodes: [
      { id: 201, seasonNumber: 2, episodeNumber: 3, title: 'Three', overview: '', airDate: '2018-01-01' },
      { id: 202, seasonNumber: 2, episodeNumber: 4, title: 'Four', overview: '', airDate: '2018-01-01' },
    ],
    episodeFile: {
      ...sonarrFile,
      relativePath: 'Season 2/Dark - 2x03.mkv',
      path: '/tv/Dark/Season 2/Dark - 2x03.mkv',
    },
    isUpgrade: false,
  };
  const result = normalizeWebhook('sonarr', payload);
  assert.equal(result.actions[1].type, 'file-upsert');
  assert.equal(result.actions[1].file.seasonNumber, 2);
  assert.equal(result.actions[1].file.episodeNumber, 3);
  assert.equal(result.actions[1].file.episodeTitle, 'Three');
});

test('Sonarr Download supports ImportComplete episodeFiles array and upgrade deletedFiles', () => {
  const payload = {
    eventType: 'Download',
    series: sonarrSeries,
    episodes: sonarrEpisodes,
    episodeFiles: [
      {
        ...sonarrFile,
        relativePath: 'Season 1/Dark.S01E01.mkv',
        path: '/tv/Dark/Season 1/Dark.S01E01.mkv',
      },
      {
        ...sonarrFile,
        id: 56,
        relativePath: 'Season 1/Dark.S01E02.mkv',
        path: '/tv/Dark/Season 1/Dark.S01E02.mkv',
        sceneName: 'Dark.S01E02.mkv',
      },
    ],
    deletedFiles: [{
      id: 54,
      relativePath: 'Season 1/Dark.S01E01.old.mkv',
      path: '/tv/Dark/Season 1/Dark.S01E01.old.mkv',
      quality: { quality: { id: 2, name: 'SDTV' } },
    }],
    isUpgrade: true,
  };
  const result = normalizeWebhook('sonarr', payload);
  assert.deepEqual(result.actions.map((a) => a.type), [
    'title-upsert',
    'file-upsert',
    'file-upsert',
    'file-delete',
  ]);
  assert.equal(result.actions[1].file.episodeNumber, 1);
  assert.equal(result.actions[1].file.episodeTitle, 'Secrets');
  assert.equal(result.actions[2].file.arrFileId, 56);
  assert.equal(result.actions[2].file.episodeNumber, 2);
  assert.deepEqual(result.actions[3], {
    type: 'file-delete',
    sourceId: 'sonarr:70523',
    source: 'sonarr',
    arrFileId: 54,
    path: '/tv/Dark/Season 1/Dark.S01E01.old.mkv',
    relativePath: 'Season 1/Dark.S01E01.old.mkv',
  });
});

test('Sonarr Download falls back to folder + relativePath and single episode', () => {
  const payload = {
    eventType: 'Download',
    series: sonarrSeries,
    episodes: [sonarrEpisodes[0]],
    episodeFile: {
      id: 58,
      relativePath: 'Season 1/Dark.S01E01.mkv',
      size: 10,
    },
  };
  const result = normalizeWebhook('sonarr', payload);
  assert.equal(result.actions[1].file.path, '/tv/Dark/Season 1/Dark.S01E01.mkv');
  assert.equal(result.actions[1].file.seasonNumber, 1);
  assert.equal(result.actions[1].file.episodeNumber, 1);
  assert.equal(result.actions[1].file.episodeTitle, 'Secrets');
  assert.equal(result.actions[1].file.quality, null);
  assert.equal(result.actions[1].file.sceneName, null);
});

test('Sonarr Download without series does not throw', () => {
  const result = normalizeWebhook('sonarr', {
    eventType: 'Download',
    episodes: sonarrEpisodes,
    episodeFile: { ...sonarrFile, path: '/tv/Unknown/ep.mkv' },
  });
  assert.equal(result.actions.length, 1);
  assert.equal(result.actions[0].type, 'file-upsert');
  assert.equal(result.actions[0].sourceId, null);
});

test('Sonarr Rename emits title-upsert and file-rename', () => {
  const renamed = {
    ...sonarrFile,
    path: '/tv/Dark/Season 1/Dark.S01E01 - Secrets.mkv',
    relativePath: 'Season 1/Dark.S01E01 - Secrets.mkv',
    previousPath: '/tv/Dark/Season 1/Dark.S01E01.mkv',
    previousRelativePath: 'Season 1/Dark.S01E01.mkv',
  };
  const result = normalizeWebhook('sonarr', {
    eventType: 'Rename',
    series: sonarrSeries,
    episodes: sonarrEpisodes,
    renamedEpisodeFiles: [renamed],
  });
  assert.equal(result.actions.length, 2);
  assert.equal(result.actions[0].type, 'title-upsert');
  assert.equal(result.actions[0].scanFolder, false);
  assert.deepEqual(result.actions[1], {
    type: 'file-rename',
    sourceId: 'sonarr:70523',
    source: 'sonarr',
    file: {
      arrFileId: 55,
      path: '/tv/Dark/Season 1/Dark.S01E01 - Secrets.mkv',
      relativePath: 'Season 1/Dark.S01E01 - Secrets.mkv',
      seasonNumber: 1,
      episodeNumber: 1,
      episodeTitle: 'Secrets',
      monitored: null,
      quality: sonarrFile.quality,
      size: 123456,
      sceneName: 'Dark.S01E01.mkv',
    },
    previousPath: '/tv/Dark/Season 1/Dark.S01E01.mkv',
  });
});

test('Sonarr Rename falls back to folder + previousRelativePath', () => {
  const result = normalizeWebhook('sonarr', {
    eventType: 'Rename',
    series: sonarrSeries,
    episodes: [sonarrEpisodes[0]],
    renamedEpisodeFiles: [{
      ...sonarrFile,
      previousPath: '',
      previousRelativePath: 'Season 1/Previous.mkv',
    }],
  });
  assert.equal(result.actions[1].previousPath, '/tv/Dark/Season 1/Previous.mkv');
});

test('Sonarr EpisodeFileDelete emits only file-delete', () => {
  const result = normalizeWebhook('sonarr', {
    eventType: 'EpisodeFileDelete',
    series: sonarrSeries,
    episodes: [sonarrEpisodes[0]],
    episodeFile: sonarrFile,
  });
  assert.deepEqual(result.actions, [{
    type: 'file-delete',
    sourceId: 'sonarr:70523',
    source: 'sonarr',
    arrFileId: 55,
    path: '/tv/Dark/Season 1/Dark.S01E01.mkv',
    relativePath: 'Season 1/Dark.S01E01.mkv',
  }]);
  assert.equal(result.ignored, false);
});

test('Sonarr ignored and unknown events', () => {
  for (const eventType of [
    'Grab',
    'Health',
    'HealthRestored',
    'ApplicationUpdate',
    'ManualInteractionRequired',
  ]) {
    const result = normalizeWebhook('sonarr', { eventType, series: sonarrSeries });
    assert.equal(result.ignored, true);
    assert.equal(result.test, false);
    assert.deepEqual(result.actions, []);
    assert.equal(result.reason, 'event not relevant');
  }

  const unknown = normalizeWebhook('sonarr', { eventType: 'FreshEvent' });
  assert.equal(unknown.ignored, true);
  assert.deepEqual(unknown.actions, []);
  assert.match(unknown.reason, /unknown event type/);
});

test('Radarr Test and MovieAdded events', () => {
  assert.deepEqual(normalizeWebhook('radarr', { eventType: 'Test' }), {
    source: 'radarr',
    eventType: 'Test',
    actions: [],
    ignored: false,
    test: true,
  });

  const added = normalizeWebhook('radarr', { eventType: 'MovieAdded', movie: radarrMovie });
  assert.equal(added.actions.length, 1);
  assert.equal(added.actions[0].type, 'title-upsert');
  assert.equal(added.actions[0].scanFolder, true);
  assert.deepEqual(added.actions[0].title, {
    sourceId: 'radarr:27205',
    source: 'radarr',
    arrId: 7,
    kind: 'movie',
    title: 'Inception',
    year: 2010,
    tvdbId: null,
    tmdbId: 27205,
    imdbId: 'tt1375666',
    path: '/movies/Inception',
    overview: 'Dreams within dreams.',
    genres: ['Sci-Fi'],
    images: [{ coverType: 'poster', url: 'https://example.test/inception.jpg' }],
    originalLanguage: { id: 1, name: 'English' },
    monitored: null,
  });
});

test('Radarr MovieDelete and MovieFileDelete', () => {
  const deleted = normalizeWebhook('radarr', {
    eventType: 'MovieDelete',
    movie: radarrMovie,
    deletedFiles: true,
  });
  assert.deepEqual(deleted.actions, [{
    type: 'title-delete',
    sourceId: 'radarr:27205',
    source: 'radarr',
    arrId: 7,
  }]);

  const fileDeleted = normalizeWebhook('radarr', {
    eventType: 'MovieFileDelete',
    movie: radarrMovie,
    movieFile: radarrFile,
  });
  assert.deepEqual(fileDeleted.actions, [{
    type: 'file-delete',
    sourceId: 'radarr:27205',
    source: 'radarr',
    arrFileId: 77,
    path: '/movies/Inception/Inception.mkv',
    relativePath: 'Inception.mkv',
  }]);
});

test('Radarr Download with upgrade deletedFiles', () => {
  const result = normalizeWebhook('radarr', {
    eventType: 'Download',
    movie: radarrMovie,
    movieFile: radarrFile,
    deletedFiles: [{
      id: 76,
      relativePath: 'Inception.old.mkv',
      path: '/movies/Inception/Inception.old.mkv',
    }],
    isUpgrade: true,
  });
  assert.deepEqual(result.actions.map((a) => a.type), [
    'title-upsert',
    'file-upsert',
    'file-delete',
  ]);
  assert.equal(result.actions[0].scanFolder, false);
  assert.deepEqual(result.actions[1], {
    type: 'file-upsert',
    sourceId: 'radarr:27205',
    source: 'radarr',
    file: {
      arrFileId: 77,
      path: '/movies/Inception/Inception.mkv',
      relativePath: 'Inception.mkv',
      seasonNumber: null,
      episodeNumber: null,
      episodeTitle: null,
      monitored: null,
      quality: radarrFile.quality,
      size: 987654,
      sceneName: 'Inception.2010.1080p.mkv',
    },
  });
  assert.deepEqual(result.actions[2], {
    type: 'file-delete',
    sourceId: 'radarr:27205',
    source: 'radarr',
    arrFileId: 76,
    path: '/movies/Inception/Inception.old.mkv',
    relativePath: 'Inception.old.mkv',
  });
});

test('Radarr Rename and fallback previousPath', () => {
  const result = normalizeWebhook('radarr', {
    eventType: 'Rename',
    movie: radarrMovie,
    renamedMovieFiles: [{
      ...radarrFile,
      path: '/movies/Inception/Inception (2010).mkv',
      relativePath: 'Inception (2010).mkv',
      previousPath: '',
      previousRelativePath: 'Inception.mkv',
      quality: null,
      size: 1,
      sceneName: null,
    }],
  });
  assert.equal(result.actions.length, 2);
  assert.equal(result.actions[0].type, 'title-upsert');
  assert.equal(result.actions[0].scanFolder, false);
  assert.equal(result.actions[1].type, 'file-rename');
  assert.equal(result.actions[1].previousPath, '/movies/Inception/Inception.mkv');
  assert.equal(result.actions[1].file.path, '/movies/Inception/Inception (2010).mkv');
  assert.equal(result.actions[1].file.seasonNumber, null);
});

test('Radarr fallback sourceId and ignored events', () => {
  const fallback = normalizeWebhook('radarr', {
    eventType: 'MovieAdded',
    movie: { id: 12, title: 'NoTmdb', folderPath: '/movies/NoTmdb' },
  });
  assert.equal(fallback.actions[0].title.sourceId, 'radarr:12');

  for (const eventType of [
    'Grab',
    'Health',
    'HealthRestored',
    'ApplicationUpdate',
    'ManualInteractionRequired',
  ]) {
    const result = normalizeWebhook('radarr', { eventType, movie: radarrMovie });
    assert.equal(result.ignored, true);
    assert.equal(result.test, false);
    assert.deepEqual(result.actions, []);
    assert.equal(result.reason, 'event not relevant');
  }

  const unknown = normalizeWebhook('radarr', { eventType: 'SomethingElse' });
  assert.equal(unknown.ignored, true);
  assert.match(unknown.reason, /unknown event type/);
});

test('Bazarr collects body, query, and nested paths and ignores token', () => {
  const result = normalizeWebhook(
    'bazarr',
    {
      event_type: 'SubtitleDownloaded',
      path: '/media/tv/Show/Show.S01E01.mkv',
      subtitleLanguage: 'pt-BR',
      movie: { path: '/media/movies/Film/Film.mkv' },
    },
    {
      query: {
        episodePath: '/media/tv/Show/Show.S01E02.mkv',
        token: '/etc/secret-token',
        language: 'en',
      },
    },
  );
  assert.equal(result.source, 'bazarr');
  assert.equal(result.eventType, 'SubtitleDownloaded');
  assert.equal(result.ignored, false);
  assert.equal(result.test, false);
  assert.deepEqual(result.actions, [
    { type: 'rescan-path', path: '/media/tv/Show/Show.S01E01.mkv', language: 'en' },
    { type: 'rescan-path', path: '/media/tv/Show/Show.S01E02.mkv', language: 'en' },
    { type: 'rescan-path', path: '/media/movies/Film/Film.mkv', language: 'en' },
  ]);
  assert.ok(!result.actions.some((a) => a.path.includes('secret-token')));
});

test('Bazarr ignores parent series folder when a concrete episode file is supplied', () => {
  const result = normalizeWebhook(
    'bazarr',
    {
      eventType: 'SubtitleDownloaded',
      episodePath: '/media/tv/Show/Season 1/Show.S01E01.mkv',
      seriesPath: '/media/tv/Show',
      moviePath: '',
    },
    { query: {} },
  );
  assert.equal(result.ignored, false);
  assert.deepEqual(result.actions, [
    { type: 'rescan-path', path: '/media/tv/Show/Season 1/Show.S01E01.mkv', language: null },
  ]);
  const dirOnly = normalizeWebhook('bazarr', { seriesPath: '/media/tv/Show' });
  assert.deepEqual(dirOnly.actions, [{ type: 'rescan-path', path: '/media/tv/Show', language: null }]);
});

test('Bazarr supports snake_case fields, eventType, language priority, dedup', () => {
  const result = normalizeWebhook(
    'bazarr',
    {
      eventType: 'CustomEvent',
      file_path: '/media/a.mkv',
      movie_path: '/media/b.mkv',
      language: '',
      subtitleLanguage: 'es',
      series: { path: '/media/c.mkv' },
    },
    {
      query: {
        path: '/media/a.mkv',
        series_path: '/media/b.mkv',
        language: 'fr',
      },
    },
  );
  assert.equal(result.eventType, 'CustomEvent');
  assert.deepEqual(result.actions, [
    { type: 'rescan-path', path: '/media/a.mkv', language: 'fr' },
    { type: 'rescan-path', path: '/media/b.mkv', language: 'fr' },
    { type: 'rescan-path', path: '/media/c.mkv', language: 'fr' },
  ]);

  const fallbackLang = normalizeWebhook(
    'bazarr',
    { path: '/media/x.mkv', language: 'de' },
    { query: { language: '' } },
  );
  assert.equal(fallbackLang.eventType, 'SubtitleDownloaded');
  assert.equal(fallbackLang.actions[0].language, 'de');

  const noLang = normalizeWebhook('bazarr', { path: '/media/y.mkv' });
  assert.equal(noLang.actions[0].language, null);
});

test('Sonarr webhook maps monitored flags with episode overriding series', () => {
  const basePayload = {
    eventType: 'Download',
    series: { ...sonarrSeries, monitored: false },
    episodeFile: { ...sonarrFile, path: '/tv/Dark/Season 1/Dark.S01E01.mkv', relativePath: 'Season 1/Dark.S01E01.mkv' },
  };

  const seriesFallback = normalizeWebhook('sonarr', {
    ...basePayload,
    episodes: [{ ...sonarrEpisodes[0] }],
  });
  assert.equal(seriesFallback.actions[0].title.monitored, false);
  assert.equal(seriesFallback.actions[1].file.monitored, false);

  const episodeOverride = normalizeWebhook('sonarr', {
    ...basePayload,
    episodes: [{ ...sonarrEpisodes[0], monitored: true }],
  });
  assert.equal(episodeOverride.actions[1].file.monitored, true);

  const episodeUnmonitored = normalizeWebhook('sonarr', {
    ...basePayload,
    series: { ...sonarrSeries, monitored: true },
    episodes: [{ ...sonarrEpisodes[0], monitored: false }],
  });
  assert.equal(episodeUnmonitored.actions[1].file.monitored, false);

  const episodeUnknown = normalizeWebhook('sonarr', {
    ...basePayload,
    episodes: [{ ...sonarrEpisodes[0] }],
  });
  assert.equal(episodeUnknown.actions[1].file.monitored, false, 'missing episode flag falls back to series flag');

  const unknown = normalizeWebhook('sonarr', {
    eventType: 'Download',
    series: { ...sonarrSeries, monitored: 'yes' },
    episodes: [{ ...sonarrEpisodes[0], monitored: 'no' }],
    episodeFile: { ...sonarrFile, path: '/tv/Dark/Season 1/Dark.S01E01.mkv', relativePath: 'Season 1/Dark.S01E01.mkv' },
  });
  assert.equal(unknown.actions[0].title.monitored, null);
  assert.equal(unknown.actions[1].file.monitored, null, 'non-boolean flags normalize to null');
});

test('Radarr webhook maps movie monitored flag to title and file', () => {
  const unmonitored = normalizeWebhook('radarr', {
    eventType: 'Download',
    movie: { ...radarrMovie, monitored: false },
    movieFile: { ...radarrFile },
  });
  assert.equal(unmonitored.actions[0].title.monitored, false);
  assert.equal(unmonitored.actions[1].file.monitored, false);

  const monitored = normalizeWebhook('radarr', {
    eventType: 'Rename',
    movie: { ...radarrMovie, monitored: true },
    renamedMovieFiles: [{ ...radarrFile, previousPath: '/movies/Inception/old.mkv' }],
  });
  assert.equal(monitored.actions[0].title.monitored, true);
  assert.equal(monitored.actions[1].file.monitored, true);

  const unknown = normalizeWebhook('radarr', {
    eventType: 'MovieAdded',
    movie: { ...radarrMovie },
  });
  assert.equal(unknown.actions[0].title.monitored, null);
});

test('Bazarr without media path is ignored', () => {
  const result = normalizeWebhook(
    'bazarr',
    { token: 'abc', path: '', language: 'en' },
    { query: { token: '/should/not/be/path', filePath: '   ' } },
  );
  assert.equal(result.source, 'bazarr');
  assert.equal(result.eventType, 'SubtitleDownloaded');
  assert.equal(result.ignored, true);
  assert.equal(result.test, false);
  assert.deepEqual(result.actions, []);
  assert.equal(result.reason, 'no media path in payload');

  const unknownFields = normalizeWebhook('bazarr', { foo: 'bar', nested: { path: '/not/read' } });
  assert.equal(unknownFields.ignored, true);
  assert.equal(unknownFields.reason, 'no media path in payload');
});

test('Sonarr identifies shared episodes by file ID and handles missing external IDs like sync', () => {
  const result = normalizeWebhook('sonarr', {
    eventType: 'Download', series: { ...sonarrSeries, tvdbId: 0 },
    episodeFile: { id: 9, path: '/tv/Dark/S01E01.mkv' },
    episodes: [
      { episodeFileId: 9, seasonNumber: 1, episodeNumber: 1, monitored: false },
      { episodeFileId: 9, seasonNumber: 1, episodeNumber: 2, monitored: true },
    ],
  });
  assert.equal(result.actions[1].sourceId, 'sonarr:3');
  assert.equal(result.actions[1].file.monitored, true);
});

test('a Sonarr delete with several files processes every valid entry', () => {
  const { actions } = normalizeWebhook('sonarr', { eventType: 'EpisodeFileDelete', series: sonarrSeries,
    episodeFiles: [{ id: 11 }, null, { id: 12 }] });
  assert.deepEqual(actions.map(action => action.arrFileId), [11, 12]);
});

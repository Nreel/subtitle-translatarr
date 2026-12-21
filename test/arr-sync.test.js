'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  normalizeArrUrl,
  mapSonarrSeries,
  mapRadarrMovie,
  mapSonarrFiles,
  mapRadarrFiles,
  fetchArrTitles,
  fetchArrLibrary,
  testArrConnection,
} = require('../src/core/arr-sync');

async function startMockArr({ series = [], movies = [], status = 200, requireKey = 'test-key' } = {}) {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    requests.push({ path: url.pathname, key: request.headers['x-api-key'] });
    if (request.headers['x-api-key'] !== requireKey) {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message: 'Unauthorized' }));
      return;
    }
    if (status !== 200) {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message: 'boom' }));
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') response.end(JSON.stringify(series));
    else if (url.pathname === '/api/v3/movie') response.end(JSON.stringify(movies));
    else response.end(JSON.stringify({ message: 'not found' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('normalizeArrUrl accepts host:port, http and strips trailing slashes', () => {
  assert.equal(normalizeArrUrl('192.168.1.212:8989/'), 'http://192.168.1.212:8989');
  assert.equal(normalizeArrUrl('http://192.168.1.212:7878///'), 'http://192.168.1.212:7878');
  assert.equal(normalizeArrUrl('https://arr.example/base/'), 'https://arr.example/base');
  assert.equal(normalizeArrUrl(''), null);
  assert.equal(normalizeArrUrl(null), null);
  assert.equal(normalizeArrUrl('ftp://host'), null);
});

test('maps Sonarr series and Radarr movies to title metadata', () => {
  const series = mapSonarrSeries({
    id: 6,
    title: 'Re: ZERO, Starting Life in Another World',
    year: 2016,
    tvdbId: 305089,
    tmdbId: 83097,
    imdbId: 'tt5607616',
    path: '/media/Re.Zero',
    overview: 'Another world.',
    genres: ['Anime', 'Drama'],
    images: [{ coverType: 'poster', url: '/MediaCover/6/poster.jpg', remoteUrl: 'https://art.example/poster.jpg' }],
    originalLanguage: { name: 'Japanese' },
  });
  assert.equal(series.sourceId, 'sonarr:305089');
  assert.equal(series.kind, 'series');
  assert.equal(series.path, '/media/Re.Zero');
  assert.deepEqual(series.images, [{ coverType: 'poster', url: 'https://art.example/poster.jpg' }]);

  const movie = mapRadarrMovie({
    id: 3,
    title: 'Demon Slayer: Infinity Castle',
    year: 2025,
    tmdbId: 1234,
    imdbId: 'tt1',
    folderPath: '/movies/Demon Slayer',
    overview: 'Castle.',
    genres: ['Animation'],
    images: [{ coverType: 'poster', remoteUrl: 'https://img.example/m.jpg' }],
  });
  assert.equal(movie.sourceId, 'radarr:1234');
  assert.equal(movie.kind, 'movie');
  assert.equal(movie.path, '/movies/Demon Slayer');
  assert.deepEqual(movie.images, [{ coverType: 'poster', url: 'https://img.example/m.jpg' }]);

  assert.equal(mapSonarrSeries({ title: 'No id' }), null);
  assert.equal(mapRadarrMovie({ title: 'No id' }), null);
});

test('fetchArrTitles calls the right v3 endpoint with the API key', async () => {
  const mock = await startMockArr({
    series: [{
      id: 6,
      title: 'Re: ZERO',
      year: 2016,
      tvdbId: 305089,
      path: '/media/Re.Zero',
    }],
    movies: [{
      id: 3,
      title: 'Movie',
      year: 2025,
      tmdbId: 42,
      folderPath: '/movies/Movie',
    }],
  });
  try {
    const series = await fetchArrTitles({ source: 'sonarr', url: mock.url, apiKey: 'test-key' });
    assert.equal(series.length, 1);
    assert.equal(series[0].sourceId, 'sonarr:305089');
    const movies = await fetchArrTitles({ source: 'radarr', url: mock.url, apiKey: 'test-key' });
    assert.equal(movies.length, 1);
    assert.equal(movies[0].sourceId, 'radarr:42');
    assert.deepEqual(mock.requests.map((request) => request.path), ['/api/v3/series', '/api/v3/movie']);
    assert.ok(mock.requests.every((request) => request.key === 'test-key'));

    await assert.rejects(
      fetchArrTitles({ source: 'sonarr', url: mock.url, apiKey: 'wrong' }),
      (error) => /Sonarr API returned 401/.test(error.message),
    );
    await assert.rejects(
      fetchArrTitles({ source: 'sonarr', url: '', apiKey: 'test-key' }),
      (error) => /URL is not configured/.test(error.message),
    );
    await assert.rejects(
      fetchArrTitles({ source: 'radarr', url: mock.url, apiKey: '' }),
      (error) => /API key is not configured/.test(error.message),
    );
  } finally {
    await mock.close();
  }
});

test('fetchArrLibrary pulls Sonarr episode files and Radarr movie files as metadata', async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    requests.push(`${url.pathname}${url.search}`);
    response.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.pathname === '/api/v3/series') {
      response.end(JSON.stringify([{ id: 8, title: 'Erased', year: 2016, tvdbId: 222, path: '/media/Erased' }]));
    } else if (url.pathname === '/api/v3/episodefile') {
      response.end(JSON.stringify([{
        id: 101, seasonNumber: 1, relativePath: 'Season1/Erased - 01.mkv',
        path: '/media/Erased/Season1/Erased - 01.mkv', size: 100,
      }]));
    } else if (url.pathname === '/api/v3/episode') {
      response.end(JSON.stringify([{
        episodeFileId: 101, seasonNumber: 1, episodeNumber: 1, title: 'The Town Where Only I Am Missing',
      }]));
    } else if (url.pathname === '/api/v3/movie') {
      response.end(JSON.stringify([{
        id: 3, title: 'Movie', year: 2025, tmdbId: 42, folderPath: '/movies/Movie',
        movieFile: { id: 501, relativePath: 'Movie.mkv', path: '/movies/Movie/Movie.mkv', size: 200 },
      }]));
    } else {
      response.end(JSON.stringify({}));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const sonarr = await fetchArrLibrary({ source: 'sonarr', url, apiKey: 'k' });
    assert.equal(sonarr.titles.length, 1);
    assert.deepEqual(sonarr.titles[0].files, [{
      arrFileId: 101,
      path: '/media/Erased/Season1/Erased - 01.mkv',
      relativePath: 'Season1/Erased - 01.mkv',
      seasonNumber: 1,
      episodeNumber: 1,
      episodeTitle: 'The Town Where Only I Am Missing',
      monitored: null,
      size: 100,
    }]);
    assert.ok(requests.includes('/api/v3/episodefile?seriesId=8'));
    assert.ok(requests.includes('/api/v3/episode?seriesId=8'));

    const radarr = await fetchArrLibrary({ source: 'radarr', url, apiKey: 'k' });
    assert.equal(radarr.titles.length, 1);
    assert.deepEqual(radarr.titles[0].files, [{
      arrFileId: 501,
      path: '/movies/Movie/Movie.mkv',
      relativePath: 'Movie.mkv',
      seasonNumber: null,
      episodeNumber: null,
      episodeTitle: null,
      monitored: null,
      size: 200,
    }]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test('maps monitored flags from Sonarr episodes/series and Radarr movies', () => {
  const series = mapSonarrSeries({ id: 1, title: 'Show', tvdbId: 10, monitored: false });
  assert.equal(series.monitored, false);
  const unknownSeries = mapSonarrSeries({ id: 2, title: 'Unknown', tvdbId: 11 });
  assert.equal(unknownSeries.monitored, null);

  const movie = mapRadarrMovie({ id: 3, title: 'Movie', tmdbId: 30, monitored: true });
  assert.equal(movie.monitored, true);
  assert.equal(mapRadarrMovie({ id: 4, title: 'Unknown', tmdbId: 31 }).monitored, null);

  const seriesMeta = { path: '/media/Show', monitored: false };
  const files = mapSonarrFiles(seriesMeta, [
    { id: 100, relativePath: 'Season 1/e1.mkv', seasonNumber: 1, size: 1 },
    { id: 101, relativePath: 'Season 1/e2.mkv', seasonNumber: 1, size: 2 },
  ], [
    { episodeFileId: 100, seasonNumber: 1, episodeNumber: 1, title: 'One', monitored: true },
    { episodeFileId: 101, seasonNumber: 1, episodeNumber: 2, title: 'Two' },
  ]);
  assert.equal(files[0].monitored, true, 'episode monitored overrides series');
  assert.equal(files[1].monitored, false, 'missing episode flag falls back to series');

  const unknownFiles = mapSonarrFiles({ path: '/media/Show' }, [
    { id: 102, relativePath: 'Season 1/e3.mkv', seasonNumber: 1, size: 3 },
  ], []);
  assert.equal(unknownFiles[0].monitored, null);

  const radarrFiles = mapRadarrFiles({
    folderPath: '/movies/Movie',
    monitored: false,
    movieFile: { id: 500, relativePath: 'Movie.mkv', size: 9 },
  });
  assert.equal(radarrFiles[0].monitored, false);
  assert.equal(mapRadarrFiles({
    folderPath: '/movies/Unknown',
    movieFile: { id: 501, relativePath: 'Unknown.mkv', size: 9 },
  })[0].monitored, null);
});

test('testArrConnection probes system status and reports auth and config errors', async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push({ method: request.method, path: request.url, key: request.headers['x-api-key'] });
    if (request.headers['x-api-key'] !== 'probe-key') {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message: 'Unauthorized' }));
      return;
    }
    if (request.url === '/api/v3/system/status') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ appName: 'Sonarr', version: '4.0.0' }));
      return;
    }
    response.writeHead(404, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ message: 'not found' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const ok = await testArrConnection('sonarr', { url: `${url}/`, apiKey: 'probe-key' });
    assert.equal(ok.ok, true);
    assert.equal(ok.error, null);
    assert.deepEqual(ok.detail, { appName: 'Sonarr', version: '4.0.0' });
    assert.ok(Number.isFinite(ok.latencyMs));
    assert.equal(requests[0].method, 'GET');
    assert.equal(requests[0].path, '/api/v3/system/status');
    assert.equal(requests[0].key, 'probe-key');

    const badKey = await testArrConnection('radarr', { url, apiKey: 'wrong' });
    assert.equal(badKey.ok, false);
    assert.match(badKey.error, /Radarr API returned 401: Unauthorized/);

    const missingUrl = await testArrConnection('sonarr', { url: '', apiKey: 'probe-key' });
    assert.equal(missingUrl.ok, false);
    assert.match(missingUrl.error, /Sonarr URL is not configured/);

    const missingKey = await testArrConnection('radarr', { url, apiKey: '' });
    assert.equal(missingKey.ok, false);
    assert.match(missingKey.error, /Radarr API key is not configured/);

    await assert.rejects(() => testArrConnection('bazarr', { url, apiKey: 'x' }), /unknown arr source/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('partial Sonarr failures preserve episode monitoring and shared files respect every episode', async () => {
  const files = [{ id: 14, path: '/media/show.mkv' }];
  const series = { id: 1, title: 'Show', monitored: true };
  const shared = mapSonarrFiles(series, files, [
    { episodeFileId: 14, episodeNumber: 1, monitored: false },
    { episodeFileId: 14, episodeNumber: 2, monitored: true },
  ]);
  assert.equal(shared[0].monitored, true);
  const result = await fetchArrLibrary({ source: 'sonarr', url: 'http://example.invalid', apiKey: 'test',
    fetchImpl: async url => Response.json(url.includes('/series') ? [series] : url.includes('/episodefile') ? files : {}) });
  assert.equal(result.warnings.length, 1);
  assert.equal(result.titles[0].files[0].monitored, null);
});

test('reject incomplete title lists before authoritative pruning', async () => {
  for (const source of ['sonarr', 'radarr']) {
    await assert.rejects(fetchArrLibrary({ source, url: 'http://example.invalid', apiKey: 'test',
      fetchImpl: async () => Response.json([{ id: 1, title: 'OK' }, {}]) }), /Incomplete title list/);
  }
});

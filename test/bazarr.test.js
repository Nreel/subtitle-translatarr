'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { testBazarrConnection, requestBazarrScan, bazarrFetch } = require('../src/core/bazarr');

async function startMockBazarr(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    const entry = { method: req.method, url: req.url, headers: req.headers, body };
    requests.push(entry);
    if (handler) {
      const handled = await handler(entry, res);
      if (handled) return;
    }
    if (req.method === 'GET' && req.url.startsWith('/api/series')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [], total: 4 }));
      return;
    }
    if (req.method === 'PATCH' && (req.url.startsWith('/api/series') || req.url.startsWith('/api/movies'))) {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'not found' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    requests,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('Bazarr API helpers authenticate with X-API-KEY and call scan-disk for series and movies', async () => {
  const mock = await startMockBazarr((entry, res) => {
    if (entry.headers['x-api-key'] !== 'bz-secret') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Not authenticated' }));
      return true;
    }
    return false;
  });
  const connection = { url: mock.url, apiKey: 'bz-secret' };
  try {
    const testResult = await testBazarrConnection(connection);
    assert.deepEqual(testResult, { ok: true, total: 4, error: null });
    assert.equal(mock.requests[0].method, 'GET');
    assert.equal(mock.requests[0].url, '/api/series?start=0&length=1');
    assert.equal(mock.requests[0].headers['x-api-key'], 'bz-secret');

    const series = await requestBazarrScan(
      { source: 'sonarr', arrId: 12, title: 'Show' },
      connection,
    );
    assert.equal(series.ok, true);
    const movie = await requestBazarrScan(
      { source: 'radarr', arrId: 34, title: 'Movie' },
      connection,
    );
    assert.equal(movie.ok, true);
    assert.equal(mock.requests[1].method, 'PATCH');
    assert.equal(mock.requests[1].url, '/api/series?seriesid=12&action=scan-disk');
    assert.equal(mock.requests[2].method, 'PATCH');
    assert.equal(mock.requests[2].url, '/api/movies?radarrid=34&action=scan-disk');

    const wrongKey = await testBazarrConnection({ url: mock.url, apiKey: 'wrong' });
    assert.equal(wrongKey.ok, false);
    assert.match(wrongKey.error, /401/);
    await assert.rejects(
      () => requestBazarrScan({ source: 'sonarr', arrId: 12 }, { url: mock.url, apiKey: 'wrong' }),
      /Bazarr API returned 401/,
    );

    const skipped = await requestBazarrScan({ source: 'sonarr', arrId: null }, connection);
    assert.equal(skipped.ok, false);
    assert.equal(skipped.skipped, true);
    const unconfigured = await requestBazarrScan({ source: 'sonarr', arrId: 12 }, { url: null, apiKey: '' });
    assert.equal(unconfigured.skipped, true);
    await assert.rejects(
      () => bazarrFetch({ url: mock.url, apiKey: '' }, '/api/series'),
      /Bazarr API key is not configured/,
    );
    await assert.rejects(
      () => bazarrFetch({ url: null, apiKey: 'x' }, '/api/series'),
      /Bazarr URL is not configured/,
    );
  } finally {
    await mock.close();
  }
});

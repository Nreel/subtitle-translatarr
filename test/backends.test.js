'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  normalizeBackend,
  normalizeBackends,
  publicBackend,
  publicBackends,
  buildClient,
  probeBackend,
  BackendPool,
} = require('../src/core/backends');
const { OpenAIClient } = require('../src/core/openai');

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

function createMockServer({ models = ['model-a'] } = {}) {
  let status = 200;
  let currentModels = models;
  let requests = 0;
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      requests += 1;
      if (status !== 200) {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'mock failure' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        object: 'list',
        data: currentModels.map((id) => ({ id })),
      }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
  });
  return {
    server,
    setStatus: (value) => { status = value; },
    setModels: (value) => { currentModels = value; },
    get requests() { return requests; },
  };
}

test('normalizeBackend fills defaults for null/undefined', () => {
  const expected = {
    id: 'backend-1',
    name: 'Backend 1',
    baseUrl: null,
    apiKey: '',
    model: null,
    enabled: true,
    contextMode: 'system',
    historyLines: 12,
    temperature: null,
    topP: null,
    topK: null,
    presencePenalty: null,
    frequencyPenalty: null,
    seed: null,
    extraJson: '',
    systemPrompt: '',
    contextSystemPrompt: '',
    reasoning: 'off',
    contextTokens: null,
    maxLines: 12,
    contextSettings: null,
  };
  assert.deepEqual(normalizeBackend(null), expected);
  assert.deepEqual(normalizeBackend(undefined, 2), { ...expected, id: 'backend-3', name: 'Backend 3' });
});

test('normalizeBackend trims, clamps and ignores unknown keys', () => {
  const backend = normalizeBackend({
    id: '  main  ',
    name: '  My Backend  ',
    baseUrl: 'example.com/',
    apiKey: '  secret  ',
    model: '  gpt-x  ',
    enabled: false,
    contextMode: 'window',
    historyLines: 999,
    temperature: 5,
    topP: -1,
    topK: 5000,
    presencePenalty: -9,
    frequencyPenalty: 9,
    seed: 999999999999,
    extraJson: `  ${'x'.repeat(5000)}  `,
    systemPrompt: '  Translate {{source}} -> {{target}}\r\n{{context}}  ',
    contextSystemPrompt: '  Draft {{source}} -> {{target}}\r\n{{metadata}}  ',
    reasoning: 'low',
    contextTokens: 10,
    maxLines: 0,
    unexpected: 'ignored',
  });
  assert.equal(backend.id, 'main');
  assert.equal(backend.name, 'My Backend');
  assert.equal(backend.baseUrl, 'https://example.com/v1');
  assert.equal(backend.apiKey, 'secret');
  assert.equal(backend.model, 'gpt-x');
  assert.equal(backend.enabled, false);
  assert.equal(backend.contextMode, 'window');
  assert.equal(backend.historyLines, 60);
  assert.equal(backend.temperature, 1);
  assert.equal(backend.topP, 0);
  assert.equal(backend.topK, 1000);
  assert.equal(backend.presencePenalty, -2);
  assert.equal(backend.frequencyPenalty, 2);
  assert.equal(backend.seed, 2147483647);
  assert.equal(backend.extraJson.length, 4000);
  assert.equal(backend.systemPrompt, 'Translate {{source}} -> {{target}}\n{{context}}');
  assert.equal(backend.contextSystemPrompt, 'Draft {{source}} -> {{target}}\n{{metadata}}');
  assert.equal(backend.reasoning, 'low');
  assert.equal(backend.contextTokens, 1024);
  assert.equal(backend.maxLines, 1);
  assert.equal(backend.contextSettings, null);
  assert.equal('unexpected' in backend, false);

  const low = normalizeBackend({
    contextMode: 'bogus',
    historyLines: 1,
    temperature: -3,
    topP: 4,
    topK: -5,
    presencePenalty: -99,
    frequencyPenalty: -99,
    seed: -5,
    extraJson: 123,
    reasoning: 'invalid',
    contextTokens: 9_999_999,
    maxLines: 500,
    enabled: 'yes',
  }, 4);
  assert.equal(low.id, 'backend-5');
  assert.equal(low.name, 'Backend 5');
  assert.equal(low.contextMode, 'system');
  assert.equal(low.historyLines, 2);
  assert.equal(low.temperature, 0);
  assert.equal(low.topP, 1);
  assert.equal(low.topK, 0);
  assert.equal(low.presencePenalty, -2);
  assert.equal(low.frequencyPenalty, -2);
  assert.equal(low.seed, 0);
  assert.equal(low.extraJson, '');
  assert.equal(low.reasoning, 'off');
  assert.equal(low.contextTokens, 1_000_000);
  assert.equal(low.maxLines, 50);
  assert.equal(low.enabled, true);
  assert.equal(normalizeBackend({ baseUrl: 'ftp://bad.example' }).baseUrl, null);
  assert.equal(normalizeBackend({ baseUrl: 'http://localhost:1234' }).baseUrl, 'http://localhost:1234/v1');
});

test('per-backend context settings normalize, persist, and override context clients', () => {
  const backend = normalizeBackend({
    id: 'b',
    baseUrl: 'http://gpu.test',
    model: 'gemma-4-26b',
    temperature: 0.7,
    contextSettings: {
      temperature: 1,
      topP: 0.95,
      topK: 64,
      presencePenalty: 0.2,
      frequencyPenalty: -0.1,
      seed: 42,
      extraJson: '{"min_p":0.05}',
      reasoning: 'low',
    },
  });
  assert.deepEqual(backend.contextSettings, {
    temperature: 1,
    topP: 0.95,
    topK: 64,
    presencePenalty: 0.2,
    frequencyPenalty: -0.1,
    seed: 42,
    extraJson: '{"min_p":0.05}',
    reasoning: 'low',
  });
  const client = buildClient(backend, { forContext: true, contextSettings: backend.contextSettings });
  assert.equal(client.temperature, 1);
  assert.equal(client.topP, 0.95);
  assert.equal(client.topK, 64);
  assert.equal(client.presencePenalty, 0.2);
  assert.equal(client.frequencyPenalty, -0.1);
  assert.equal(client.seed, 42);
  assert.deepEqual(client.extraParams, { min_p: 0.05 });
  assert.equal(client.reasoning, 'low');

  // Absent contextSettings preserves the stored value; explicit null clears it.
  const preserved = normalizeBackend({ id: 'b', baseUrl: 'http://gpu.test' }, 0, { existing: backend });
  assert.deepEqual(preserved.contextSettings, backend.contextSettings);
  assert.equal(normalizeBackend({ id: 'b', contextSettings: null }, 0, { existing: backend }).contextSettings, null);

  // Out-of-range values clamp like the translation fields.
  const clamped = normalizeBackend({
    contextSettings: {
      temperature: 5, topP: -1, topK: 5000, presencePenalty: -9,
      frequencyPenalty: 9, seed: 999999999999, extraJson: `  ${'x'.repeat(5000)}  `, reasoning: 'bogus',
    },
  });
  assert.equal(clamped.contextSettings.temperature, 1);
  assert.equal(clamped.contextSettings.topP, 0);
  assert.equal(clamped.contextSettings.topK, 1000);
  assert.equal(clamped.contextSettings.presencePenalty, -2);
  assert.equal(clamped.contextSettings.frequencyPenalty, 2);
  assert.equal(clamped.contextSettings.seed, 2147483647);
  assert.equal(clamped.contextSettings.extraJson.length, 4000);
  assert.equal(clamped.contextSettings.reasoning, 'off');
});

test('BackendPool prefers a backend contextSettings over global context defaults', async () => {
  const backends = normalizeBackends([{
    id: 'a',
    baseUrl: 'http://a.test',
    model: 'ma',
    temperature: 0.7,
    contextSettings: { temperature: 0.2, topP: 0.9, topK: 32, reasoning: 'low' },
  }]);
  const harness = makePoolHarness(backends, {
    contextSettings: { temperature: 0.5, topP: 0.4 },
    probe: async () => ({ ok: true, model: 'ma', models: [{ id: 'ma' }] }),
  });
  const result = await harness.pool.resolve({ forContext: true });
  assert.equal(result.ok, true);
  assert.equal(result.client.temperature, 0.2);
  assert.equal(result.client.topP, 0.9);
  assert.equal(result.client.topK, 32);
  assert.equal(result.client.reasoning, 'low');
});

test('normalizeBackend preserves existing apiKey only when absent, explicit clear wins', () => {
  const existing = { apiKey: 'stored-key' };
  assert.equal(normalizeBackend({ id: 'x', baseUrl: 'http://a.test' }, 0, { existing }).apiKey, 'stored-key');
  assert.equal(normalizeBackend({ id: 'x', apiKey: '' }, 0, { existing }).apiKey, '');
  assert.equal(normalizeBackend({ id: 'x', apiKey: null }, 0, { existing }).apiKey, '');
  assert.equal(normalizeBackend({ id: 'x', apiKey: '  new  ' }, 0, { existing }).apiKey, 'new');
  assert.equal(normalizeBackend({ id: 'x' }).apiKey, '');
  assert.equal('existing' in normalizeBackend({ id: 'x' }, 0, { existing }), false);
});

test('normalizeBackends handles non-arrays, dedupes ids and reuses existing keys', () => {
  assert.deepEqual(normalizeBackends(null), []);
  assert.deepEqual(normalizeBackends({}), []);

  const existing = [{ id: 'one', apiKey: 'keep-me' }];
  const result = normalizeBackends([
    { id: 'one', baseUrl: 'http://one.test' },
    { id: 'dup' },
    { id: ' dup ' },
    { id: 'dup' },
    null,
  ], { existing });
  assert.deepEqual(result.map((item) => item.id), ['one', 'dup', 'dup-2', 'dup-3', 'backend-5']);
  assert.equal(result[0].apiKey, 'keep-me');
});

test('backend prompt templates cap length at 12000 characters', () => {
  const backend = normalizeBackend({
    systemPrompt: `\r\n${'x'.repeat(15000)}`,
    contextSystemPrompt: `\r\n${'y'.repeat(15000)}`,
  });
  assert.equal(backend.systemPrompt.length, 12000);
  assert.equal(backend.contextSystemPrompt.length, 12000);
  assert.equal(backend.contextSystemPrompt.startsWith('yyy'), true);
});

test('publicBackend hides apiKey and exposes hasApiKey', () => {
  const backend = normalizeBackend({
    id: 'b',
    name: 'B',
    apiKey: 'secret',
    baseUrl: 'http://b.test',
    contextSystemPrompt: 'Custom {{target}}',
  });
  const pub = publicBackend(backend);
  assert.equal('apiKey' in pub, false);
  assert.equal(pub.hasApiKey, true);
  assert.equal(pub.id, 'b');
  assert.equal(pub.name, 'B');
  assert.equal(pub.baseUrl, 'http://b.test/v1');
  assert.equal(pub.contextSystemPrompt, 'Custom {{target}}');
  assert.equal(publicBackend(normalizeBackend({ id: 'empty' })).hasApiKey, false);
  assert.deepEqual(publicBackends([backend]).map((item) => item.id), ['b']);
  assert.deepEqual(publicBackends(null), []);
});

test('buildClient uses translation settings or context overrides', () => {
  const backend = normalizeBackend({
    id: 'b',
    name: 'Primary',
    baseUrl: 'mock.test',
    apiKey: 'key',
    model: 'backend-model',
    contextMode: 'window',
    historyLines: 20,
    temperature: 0.4,
    topP: 0.8,
    topK: 40,
    presencePenalty: 0.5,
    frequencyPenalty: 0.25,
    seed: 42,
    extraJson: '{"top_logprobs":2}',
    systemPrompt: 'Custom {{target}} prompt\n{{context}}',
    contextSystemPrompt: 'Custom {{source}} -> {{target}} context\n{{metadata}}',
    reasoning: 'low',
    contextTokens: 8192,
    maxLines: 9,
  });

  const client = buildClient(backend);
  assert.ok(client instanceof OpenAIClient);
  assert.equal(client.baseUrl, 'https://mock.test/v1');
  assert.equal(client.apiKey, 'key');
  assert.equal(client.model, 'backend-model');
  assert.equal(client.label, 'Primary');
  assert.equal(client.contextMode, 'window');
  assert.equal(client.historyLines, 20);
  assert.equal(client.temperature, 0.4);
  assert.equal(client.topP, 0.8);
  assert.equal(client.topK, 40);
  assert.equal(client.presencePenalty, 0.5);
  assert.equal(client.frequencyPenalty, 0.25);
  assert.equal(client.seed, 42);
  assert.deepEqual(client.extraParams, { top_logprobs: 2 });
  assert.equal(client.systemPrompt, 'Custom {{target}} prompt\n{{context}}');
  assert.equal(client.contextSystemPrompt, 'Custom {{source}} -> {{target}} context\n{{metadata}}');
  assert.equal(client.reasoning, 'low');
  assert.equal(client.contextLength, 8192);
  assert.equal(client.maxLines, 9);
  assert.equal(client.sequential, true);
  assert.equal(client.timeout, 300_000);

  const contextClient = buildClient(backend, {
    forContext: true,
    contextSettings: { temperature: 0.1, topP: 0.5, topK: 20, seed: 7 },
    model: 'override-model',
    timeout: 1234,
  });
  assert.equal(contextClient.model, 'override-model');
  assert.equal(contextClient.contextSystemPrompt, 'Custom {{source}} -> {{target}} context\n{{metadata}}');
  assert.equal(contextClient.temperature, 0.1);
  assert.equal(contextClient.topP, 0.5);
  assert.equal(contextClient.topK, 20);
  assert.equal(contextClient.presencePenalty, null);
  assert.equal(contextClient.frequencyPenalty, null);
  assert.equal(contextClient.seed, 7);
  assert.equal(contextClient.extraJsonError, null);
  assert.deepEqual(contextClient.extraParams, {});
  assert.equal(contextClient.reasoning, 'off');
  assert.equal(contextClient.timeout, 1234);

  const fallbackClient = buildClient(backend, {
    forContext: true,
    contextSettings: {},
    timeout: Number.NaN,
  });
  assert.equal(fallbackClient.model, 'backend-model');
  assert.equal(fallbackClient.temperature, null);
  assert.equal(fallbackClient.topP, null);
  assert.equal(fallbackClient.topK, null);
  assert.equal(fallbackClient.presencePenalty, null);
  assert.equal(fallbackClient.frequencyPenalty, null);
  assert.equal(fallbackClient.seed, null);
  assert.deepEqual(fallbackClient.extraParams, {});
  assert.equal(fallbackClient.reasoning, 'off');
  assert.equal(fallbackClient.timeout, 300_000);

  let fetchCalls = 0;
  const fetchImpl = () => { fetchCalls += 1; };
  const withFetch = buildClient(backend, { fetchImpl });
  assert.equal(withFetch.fetch, fetchImpl);
  assert.equal(fetchCalls, 0);
});

test('probeBackend uses a live OpenAI-compatible server', async () => {
  const mock = createMockServer({ models: ['model-a', 'model-b'] });
  const base = await listen(mock.server);
  try {
    const backend = normalizeBackend({ id: 'live', name: 'Live', baseUrl: base });
    const ok = await probeBackend(backend, { timeoutMs: 2000 });
    assert.equal(ok.ok, true);
    assert.equal(ok.backendId, 'live');
    assert.equal(ok.name, 'Live');
    assert.equal(ok.baseUrl, `${base}/v1`);
    assert.equal(ok.model, 'model-a');
    assert.deepEqual(ok.models.map((entry) => entry.id), ['model-a', 'model-b']);
    assert.equal(ok.error, null);
    assert.equal(ok.unreachable, false);
    assert.ok(ok.latencyMs >= 0);

    const configured = await probeBackend(normalizeBackend({
      id: 'configured',
      baseUrl: base,
      model: 'not-listed',
    }), { timeoutMs: 2000 });
    assert.equal(configured.ok, true);
    assert.equal(configured.model, 'not-listed');

    mock.setModels([]);
    const empty = await probeBackend(normalizeBackend({ id: 'empty', baseUrl: base }), { timeoutMs: 2000 });
    assert.equal(empty.ok, false);
    assert.equal(empty.error, 'No chat model available on backend');
    assert.equal(empty.unreachable, false);
    assert.deepEqual(empty.models, []);

    mock.setModels(['model-a']);
    mock.setStatus(500);
    const failing = await probeBackend(normalizeBackend({ id: 'failing', baseUrl: base }), { timeoutMs: 2000 });
    assert.equal(failing.ok, false);
    assert.equal(failing.unreachable, true);
    assert.match(failing.error, /500/);
    assert.deepEqual(failing.models, []);

    mock.setStatus(404);
    const notFound = await probeBackend(normalizeBackend({ id: 'nf', baseUrl: base }), { timeoutMs: 2000 });
    assert.equal(notFound.ok, false);
    assert.equal(notFound.unreachable, false);
    assert.match(notFound.error, /404/);
  } finally {
    await close(mock.server);
  }
});

test('probeBackend reports cancelled on aborted signals and supports clientFactory', async () => {
  const backend = normalizeBackend({ id: 'b', baseUrl: 'http://example.test', model: 'm' });
  const controller = new AbortController();
  controller.abort();
  const cancelled = await probeBackend(backend, { signal: controller.signal });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.error, 'cancelled');
  assert.equal(cancelled.model, null);
  assert.deepEqual(cancelled.models, []);

  let received = null;
  const injected = await probeBackend(backend, {
    signal: new AbortController().signal,
    clientFactory: (passed) => {
      received = passed;
      return {
        async listModels() {
          return { baseUrl: passed.baseUrl, models: [{ id: 'fake-model', loaded: false, embedding: false }] };
        },
      };
    },
  });
  assert.equal(received, backend);
  assert.equal(injected.ok, true);
  assert.equal(injected.model, 'm');
  assert.deepEqual(injected.models, [{ id: 'fake-model', loaded: false, embedding: false }]);
});

function makePoolHarness(initialBackends, options = {}) {
  let backends = initialBackends;
  let clock = options.now ?? 1_000_000;
  const calls = [];
  let currentProbe = options.probe;
  if (!currentProbe) {
    currentProbe = async (backend) => {
      calls.push(backend.id);
      if (backend.id === 'a') return { ok: false, error: 'a down', unreachable: true, models: [] };
      return { ok: true, model: backend.model || 'picked-model', models: [{ id: 'picked-model' }] };
    };
  }
  const pool = new BackendPool({
    getBackends: () => backends,
    getContextSettings: options.getContextSettings || (() => options.contextSettings || {}),
    fetchImpl: options.fetchImpl,
    probeTimeoutMs: options.probeTimeoutMs,
    healthTtlMs: options.healthTtlMs ?? 10_000,
    cooldownMs: options.cooldownMs ?? 15_000,
    now: () => clock,
    probe: (backend, probeOptions) => {
      if (options.probe) return options.probe(backend, probeOptions);
      return currentProbe(backend, probeOptions);
    },
  });
  return {
    pool,
    calls,
    setBackends: (value) => { backends = value; },
    advance: (ms) => { clock += ms; },
    get clock() { return clock; },
    setProbe: (fn) => { currentProbe = fn; },
  };
}

test('BackendPool.resolve follows priority order and falls through failures', async () => {
  const backends = normalizeBackends([
    { id: 'a', name: 'A', baseUrl: 'http://a.test', model: 'ma' },
    { id: 'b', name: 'B', baseUrl: 'http://b.test', model: 'mb' },
  ]);
  const harness = makePoolHarness(backends);
  const result = await harness.pool.resolve();
  assert.equal(result.ok, true);
  assert.equal(result.backend.id, 'b');
  assert.equal(result.model, 'mb');
  assert.deepEqual(result.models, [{ id: 'picked-model' }]);
  assert.equal(result.fromCache, false);
  assert.ok(result.client instanceof OpenAIClient);
  assert.equal(result.client.model, 'mb');
  assert.equal(result.client.baseUrl, 'http://b.test/v1');
  assert.deepEqual(harness.calls, ['a', 'b']);

  const description = harness.pool.describe();
  assert.equal(description[0].health.ok, false);
  assert.equal(description[0].health.error, 'a down');
  assert.equal(description[0].health.checkedAt, new Date(harness.clock).toISOString());
  assert.equal(description[1].health.ok, true);
  assert.equal(description[1].health.error, null);
});

test('BackendPool.resolve returns errors when all backends fail or are disabled', async () => {
  const backends = normalizeBackends([
    { id: 'a', name: 'A', baseUrl: 'http://a.test' },
    { id: 'b', name: 'B', baseUrl: 'http://b.test', enabled: false },
    { id: 'c', name: 'C', baseUrl: 'http://c.test' },
  ]);
  const harness = makePoolHarness(backends, {
    probe: async (backend) => {
      harness.calls.push(backend.id);
      return { ok: false, error: `${backend.id} failed`, unreachable: true, models: [] };
    },
  });
  const result = await harness.pool.resolve();
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, [
    { backendId: 'a', name: 'A', error: 'a failed' },
    { backendId: 'c', name: 'C', error: 'c failed' },
  ]);
  assert.deepEqual(harness.calls, ['a', 'c']);
});

test('BackendPool caches healthy results within TTL and re-probes after TTL', async () => {
  const backends = normalizeBackends([{ id: 'a', name: 'A', baseUrl: 'http://a.test', model: 'ma' }]);
  const harness = makePoolHarness(backends, {
    probe: async (backend) => {
      harness.calls.push(backend.id);
      return { ok: true, model: 'ma', models: [{ id: 'ma' }] };
    },
  });

  const first = await harness.pool.resolve();
  assert.equal(first.fromCache, false);
  const second = await harness.pool.resolve();
  assert.equal(second.fromCache, true);
  assert.equal(second.backend.id, 'a');
  assert.equal(second.model, 'ma');
  assert.deepEqual(second.models, [{ id: 'ma' }]);
  assert.equal(second.client.model, 'ma');
  assert.deepEqual(harness.calls, ['a']);

  harness.advance(10_000);
  const third = await harness.pool.resolve();
  assert.equal(third.fromCache, false);
  assert.deepEqual(harness.calls, ['a', 'a']);
});

test('BackendPool re-probes when backend config fingerprint changes', async () => {
  let backends = normalizeBackends([{ id: 'a', name: 'A', baseUrl: 'http://a.test', model: 'ma' }]);
  const calls = [];
  const pool = new BackendPool({
    getBackends: () => backends,
    now: () => 5000,
    probe: async (backend) => {
      calls.push(`${backend.id}:${backend.model}`);
      return { ok: true, model: backend.model, models: [{ id: backend.model }] };
    },
  });
  const first = await pool.resolve();
  assert.equal(first.fromCache, false);
  assert.equal((await pool.resolve()).fromCache, true);
  assert.deepEqual(calls, ['a:ma']);

  backends = normalizeBackends([{ id: 'a', name: 'A', baseUrl: 'http://a.test', model: 'mb' }]);
  const changed = await pool.resolve();
  assert.equal(changed.fromCache, false);
  assert.equal(changed.model, 'mb');
  assert.equal(changed.client.model, 'mb');
  assert.deepEqual(calls, ['a:ma', 'a:mb']);

  backends = normalizeBackends([{
    id: 'a', name: 'A', baseUrl: 'http://a.test', model: 'mb', contextSystemPrompt: 'Custom {{source}}',
  }]);
  const promptChanged = await pool.resolve();
  assert.equal(promptChanged.fromCache, false);
  assert.equal(promptChanged.client.contextSystemPrompt, 'Custom {{source}}');
  assert.deepEqual(calls, ['a:ma', 'a:mb', 'a:mb']);

  // A disabled backend is skipped even if previously healthy.
  backends = normalizeBackends([{ id: 'a', name: 'A', baseUrl: 'http://a.test', model: 'mb', enabled: false }]);
  const disabled = await pool.resolve();
  assert.equal(disabled.ok, false);
  assert.deepEqual(disabled.errors, []);
});

test('BackendPool cooldown skips a backend unless forced, and expired cooldown retries', async () => {
  const backends = normalizeBackends([
    { id: 'a', name: 'A', baseUrl: 'http://a.test', model: 'ma' },
    { id: 'b', name: 'B', baseUrl: 'http://b.test', model: 'mb' },
  ]);
  const harness = makePoolHarness(backends, {
    probe: async (backend) => {
      harness.calls.push(backend.id);
      return { ok: true, model: backend.model, models: [] };
    },
  });

  harness.pool.markFailure('a', new Error('runtime boom'));
  const skipped = await harness.pool.resolve();
  assert.equal(skipped.ok, true);
  assert.equal(skipped.backend.id, 'b');
  assert.deepEqual(harness.calls, ['b']);

  const forced = await harness.pool.resolve({ force: true });
  assert.equal(forced.ok, true);
  assert.equal(forced.backend.id, 'a');
  assert.deepEqual(harness.calls, ['b', 'a']);

  harness.pool.markFailure('a', new Error('runtime boom'));
  const forcedAgain = await harness.pool.resolve({ force: true });
  assert.equal(forcedAgain.backend.id, 'a');
  assert.deepEqual(harness.calls, ['b', 'a', 'a']);
  assert.equal(harness.pool.describe()[0].health.cooldownUntil, null);

  harness.pool.markFailure('a', new Error('runtime boom'));
  harness.advance(15_000);
  const afterCooldown = await harness.pool.resolve();
  assert.equal(afterCooldown.backend.id, 'a');
  assert.deepEqual(harness.calls, ['b', 'a', 'a', 'a']);
});

test('BackendPool markFailure, markSuccess, invalidate and describe', async () => {
  const backends = normalizeBackends([
    { id: 'a', name: 'A', baseUrl: 'http://a.test', model: 'ma' },
    { id: 'b', name: 'B', baseUrl: 'http://b.test', model: null },
  ]);
  const harness = makePoolHarness(backends, {
    probe: async (backend) => {
      harness.calls.push(backend.id);
      return { ok: true, model: backend.model || 'picked-b', models: [{ id: 'picked-b' }] };
    },
    cooldownMs: 3000,
  });

  let described = harness.pool.describe();
  assert.deepEqual(described[0], {
    id: 'a',
    name: 'A',
    enabled: true,
    baseUrl: 'http://a.test/v1',
    model: 'ma',
    health: { ok: null, error: null, checkedAt: null, cooldownUntil: null, lastUsedAt: null },
  });

  await harness.pool.resolve();
  described = harness.pool.describe();
  assert.equal(described[0].health.ok, true);
  assert.equal(described[0].health.checkedAt, new Date(harness.clock).toISOString());
  assert.equal(described[1].model, null);
  assert.equal(described[1].health.ok, null);

  harness.pool.markFailure('a', new Error('lost connection'));
  described = harness.pool.describe();
  assert.equal(described[0].health.ok, false);
  assert.equal(described[0].health.error, 'lost connection');
  assert.equal(described[0].health.checkedAt, null);
  assert.equal(described[0].health.cooldownUntil, new Date(harness.clock + 3000).toISOString());
  assert.equal(described[0].health.lastUsedAt, null);

  harness.pool.markSuccess('a');
  described = harness.pool.describe();
  assert.equal(described[0].health.ok, true);
  assert.equal(described[0].health.error, null);
  assert.equal(described[0].health.cooldownUntil, null);
  assert.equal(described[0].health.lastUsedAt, new Date(harness.clock).toISOString());

  // Mark success on a healthy cache and verify invalidate forces a re-probe while keeping lastUsedAt.
  harness.pool.invalidate();
  described = harness.pool.describe();
  assert.equal(described[0].health.ok, null);
  assert.equal(described[0].health.checkedAt, null);
  assert.equal(described[0].health.cooldownUntil, null);
  assert.equal(described[0].health.lastUsedAt, new Date(harness.clock).toISOString());

  harness.calls.length = 0;
  const reResolved = await harness.pool.resolve();
  assert.equal(reResolved.ok, true);
  assert.equal(reResolved.fromCache, false);
  assert.deepEqual(harness.calls, ['a']);
});

test('BackendPool.test probes via the configured fetcher without mutating state', async () => {
  const mock = createMockServer({ models: ['from-http'] });
  const base = await listen(mock.server);
  try {
    const backends = normalizeBackends([{ id: 'a', name: 'A', baseUrl: base }]);
    const pool = new BackendPool({
      getBackends: () => backends,
      probeTimeoutMs: 2000,
      now: () => 1000,
    });
    const result = await pool.test(backends[0]);
    assert.equal(result.ok, true);
    assert.equal(result.model, 'from-http');
    assert.deepEqual(result.models.map((entry) => entry.id), ['from-http']);
    assert.equal(mock.requests, 1);
    const described = pool.describe();
    assert.deepEqual(described[0].health, {
      ok: null,
      error: null,
      checkedAt: null,
      cooldownUntil: null,
      lastUsedAt: null,
    });
    assert.equal(described[0].model, null);
  } finally {
    await close(mock.server);
  }
});

test('BackendPool passes context settings to the client only for context requests', async () => {
  const backends = normalizeBackends([{
    id: 'a',
    name: 'A',
    baseUrl: 'http://a.test',
    model: 'ma',
    temperature: 0.6,
    topP: 0.7,
    extraJson: '{"stop":["x"]}',
  }]);
  const harness = makePoolHarness(backends, {
    probe: async (backend) => {
      harness.calls.push(backend.id);
      return { ok: true, model: backend.model, models: [] };
    },
    contextSettings: { temperature: 0.2, topP: 0.3, topK: 15, presencePenalty: 0.5, frequencyPenalty: -0.5, seed: 9, extraJson: '{"a":1}', reasoning: 'high' },
  });

  const translation = await harness.pool.resolve();
  assert.equal(translation.client.temperature, 0.6);
  assert.equal(translation.client.topP, 0.7);
  assert.equal(translation.client.topK, null);
  assert.deepEqual(translation.client.extraParams, { stop: ['x'] });
  assert.equal(translation.client.reasoning, 'off');

  const context = await harness.pool.resolve({ forContext: true });
  assert.equal(context.fromCache, true);
  assert.equal(context.client.temperature, 0.2);
  assert.equal(context.client.topP, 0.3);
  assert.equal(context.client.topK, 15);
  assert.equal(context.client.presencePenalty, 0.5);
  assert.equal(context.client.frequencyPenalty, -0.5);
  assert.equal(context.client.seed, 9);
  assert.deepEqual(context.client.extraParams, { a: 1 });
  assert.equal(context.client.reasoning, 'off');
  assert.deepEqual(harness.calls, ['a']);
});

test('BackendPool returns cancelled when the signal aborts during resolve', async () => {
  const backends = normalizeBackends([
    { id: 'a', name: 'A', baseUrl: 'http://a.test' },
    { id: 'b', name: 'B', baseUrl: 'http://b.test' },
  ]);
  const controller = new AbortController();
  const harness = makePoolHarness(backends, {
    probe: async (backend, { signal }) => {
      harness.calls.push(backend.id);
      controller.abort();
      assert.equal(signal, controller.signal);
      return { ok: false, error: 'cancelled', unreachable: true, models: [] };
    },
  });
  const result = await harness.pool.resolve({ signal: controller.signal });
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.deepEqual(result.errors, [{ backendId: 'a', name: 'A', error: 'cancelled' }]);
  assert.deepEqual(harness.calls, ['a']);
});


test('BackendPool.refreshHealth probes enabled backends sequentially and updates cached health', async () => {
  const backends = normalizeBackends([
    { id: 'a', name: 'A', baseUrl: 'http://a.test/v1', model: 'ma' },
    { id: 'b', name: 'B', baseUrl: 'http://b.test/v1', model: 'mb' },
    { id: 'c', name: 'C', baseUrl: 'http://c.test/v1', model: 'mc', enabled: false },
  ]);
  let clock = 10_000;
  let failA = true;
  const calls = [];
  const pool = new BackendPool({
    getBackends: () => backends,
    now: () => clock,
    probe: async (backend) => {
      calls.push(backend.id);
      if (backend.id === 'a' && failA) {
        return { ok: false, error: 'down', unreachable: true, models: [], model: null, latencyMs: 7 };
      }
      return { ok: true, model: `m-${backend.id}`, models: [{ id: `m-${backend.id}` }], latencyMs: 5 };
    },
  });
  pool.markFailure('a', new Error('old error'));
  const cooldownBefore = pool.describe()[0].health.cooldownUntil;
  assert.ok(cooldownBefore);

  const first = await pool.refreshHealth({ gapMs: 0 });
  assert.deepEqual(calls, ['a', 'b'], 'disabled backends are skipped and probes are sequential');
  assert.deepEqual(first.map((entry) => [entry.backendId, entry.ok]), [['a', false], ['b', true]]);
  let described = pool.describe();
  assert.equal(described[0].health.ok, false);
  assert.equal(described[0].health.error, 'down');
  assert.equal(described[0].health.cooldownUntil, cooldownBefore, 'failed health check preserves runtime cooldown');
  assert.equal(described[1].health.ok, true);
  assert.equal(described[1].model, 'm-b');
  assert.equal(described[1].health.checkedAt, new Date(clock).toISOString());

  clock += 20_000;
  failA = false;
  await pool.refreshHealth({ gapMs: 0 });
  described = pool.describe();
  assert.equal(described[0].health.ok, true);
  assert.equal(described[0].health.error, null);
  assert.equal(described[0].health.cooldownUntil, null, 'successful health check clears runtime cooldown');
  assert.equal(described[0].model, 'm-a');
  assert.equal(described[0].health.checkedAt, new Date(clock).toISOString());
});

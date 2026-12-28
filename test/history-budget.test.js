'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { recentHistory, install } = require('../bench/history-budget');
const { run } = require('../bench/thinking-audio');
const { buildClient } = require('../src/core/backends');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

const config = { model: 'test', maxLines: 8, contextTokens: 4096, historyLines: 12, contextMode: 'window' };
const sample = {
  texts: ['Why did you', 'say that?'], sourceName: 'English', targetName: 'French',
  context: 'Station concourse', dialogue: 'A question about a previous conversation',
  history: Array.from({ length: 12 }, (_, i) => ({
    source: String(i) + 'a'.repeat(310), target: String(i) + 'b'.repeat(310),
  })),
};

test('request planner counts prior dialogue only when present, including actual speech and names', () => {
  const client = buildClient(config);
  const cold = recentHistory(client, { ...sample, history: [] });
  const warm = recentHistory(client, sample);
  assert.equal(cold.keep, 0);
  assert.equal(warm.available, 12);
  assert.ok(warm.keep > 0 && warm.keep < warm.available);
  assert.ok(warm.scene && warm.room >= warm.reserve);
  assert.equal(warm.reserve, 2048);
  const hints = [{ japanese: '会話'.repeat(100), speaker: 'C1' }, {}];
  const withSpeech = recentHistory(client, { ...sample, history: [], hints, cast: { C1: { source: 'Nora' } } });
  assert.ok(withSpeech.room < cold.room);
  assert.equal(recentHistory(client, { ...sample, texts: ['Really?'] }).keep, 0);
  assert.equal(recentHistory(buildClient({ ...config, contextTokens: 32768 }), sample).keep, 12);
});

test('low thinking protects answer space and an overlong request still goes to the normal client', async () => {
  const client = buildClient({ ...config, reasoning: 'low' });
  const seen = [], log = [];
  client.translate = async data => { seen.push(data); return { texts: data.texts }; };
  const limits = { batchLines: 1, batchBytes: 320, historyLines: 12 };
  const planned = install(client, limits, log, {});
  assert.equal(limits.batchLines, 1);
  assert.ok(planned.batchLines > 1 && planned.batchLines <= config.maxLines);
  await client.translate({ ...sample, dialogue: '' });
  assert.equal(log[0].reserve, 2048);
  assert.ok(log[0].keep > 0 && log[0].keep < 12);
  assert.deepEqual(seen[0].history, sample.history.slice(-log[0].keep));
  await client.translate({ ...sample, context: 'x'.repeat(15000) });
  assert.equal(log[1].keep, 0);
  assert.ok(log[1].room < 0);
  assert.deepEqual(seen[1].history, []);
  assert.deepEqual(seen[1].texts, sample.texts);
  assert.equal(sample.history.length, 12);
  assert.throws(() => install(buildClient({ ...config, contextMode: 'system' }), limits, log, {}), /Conversation/);
});

test('adaptive benchmark keeps two-line speech, recent history and the original reset boundary', async t => {
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const backend = { ...config, baseUrl: mock.url, maxLines: 4 };
  const events = [0, 1, 2, 3, 10].map((s, i) => ({
    start: s * 1e6, end: (s + 1) * 1e6, lines: ['We need', 'ticket ' + i + '.'],
  }));
  const b = { subtitle: { format: 'srt', events }, targetLang: 'RU',
    profile: { synopsis: 'They are buying tickets.' },
    transcript: { language: 'en', byEvent: Object.fromEntries(events.map((e, i) => [i, e.lines.join(' ')])) } };
  const stats = [];
  const r = await run(b, { kind: 'audio', reasoning: 'off', adaptive: true }, backend, m => stats.push(m));
  assert.equal(r.cues, 5);
  assert.deepEqual(r.requests.map(x => x.size), [4, 4, 2]);
  assert.deepEqual(r.requests.map(x => x.history), [0, 4, 0]);
  assert.deepEqual(stats.map(x => x.speech), [2, 2, 1]);
  assert.deepEqual(r.planning.map(x => x.keep), [0, 4, 0]);
  assert.equal(r.output.length, 10);
});

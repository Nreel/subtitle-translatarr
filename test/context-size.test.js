'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { tail, plan, historyTrial } = require('../bench/context-size');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

const sample = { format: 'srt', events: [
  ['It was', 'too late.'], ['She left.'], ['When?'], ['At', 'six.'],
].map((lines, i) => ({ lines, start: i * 1e6, end: (i + 1) * 1e6 })) };
const output = ['A', 'B', 'C', 'D', 'E', 'F'];

test('budget comparison exposes the history reserve while respecting the same line cap', () => {
  const rows = plan({ maxLines: 8 }, { synopsis: 'A short exchange.' }, [4096, 32768, 131072], [2, 12, 60]);
  assert.ok(rows[0].limits[0].batchLines > rows[0].limits[2].batchLines);
  assert.deepEqual(rows[1].limits, rows[2].limits);
  assert.deepEqual(rows[2].limits.map(x => x.batchLines), [8, 8, 8]);
});

test('the fixed history comparison starts at a complete cue and never sees target translations for the test batch', () => {
  const set = tail(sample, output, 5);
  assert.deepEqual(set.cueIds, [1, 2, 3, 3]);
  assert.deepEqual(set.texts, ['She left.', 'When?', 'At', 'six.']);
  assert.deepEqual(set.history.map(row => row.target), ['A', 'B']);
  assert.throws(() => tail(sample, ['a']), /Invalid/);
  assert.throws(() => tail(sample, output, 1), /Invalid/);
});

test('client history trials vary only the requested suffix of the available dialogue', async t => {
  const sent = [];
  const mock = await startMockOpenAICompatible({ onChatRequest({ raw }) {
    sent.push(JSON.parse(JSON.parse(raw).messages.at(-1).content));
  } });
  t.after(() => mock.close());
  const backend = { model: 'test', baseUrl: mock.url, contextTokens: 32768 };
  const set = tail(sample, output, 2);
  for (const n of [2, 4]) {
    const r = await historyTrial(backend, set, 'RU', n);
    assert.equal(r.calls[0].history, n);
    assert.equal(r.texts.length, 2);
  }
  assert.deepEqual(sent[0].lines, sent[1].lines);
  assert.deepEqual(sent[0].history, sent[1].history.slice(-2));
  await assert.rejects(historyTrial(backend, set, 'FR', 5), /Not enough/);
});

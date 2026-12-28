'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readingTargets, compare } = require('../bench/reading-budget');
const { measure } = require('../bench/continuity');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

const subtitle = { format: 'srt', events: [
  { lines: ['I want', 'to help.'], start: 0, end: 1520000 },
  { lines: ['Wait!'], start: 2000000, end: 3000000 },
  { lines: ['Stop!'], start: 4000000, end: 5000000 },
  { lines: ['Please!'], start: 5000000, end: 6000000 },
] };

test('reading targets share one budget per complete cue and reindex after splitting', () => {
  const events = [...subtitle.events, { ...subtitle.events[1], style: 'Signs' }];
  const hints = [0, 0, 1, 4].map(studyCue => ({ studyCue }));
  assert.deepEqual(readingTargets(events, hints), [
    { lines: [1, 2], characters: 30 }, { lines: [3], characters: 20 },
  ]);
  assert.deepEqual(readingTargets(events, hints.slice(1)), [{ lines: [2], characters: 20 }]);
  assert.deepEqual(readingTargets(events, hints.slice(2)), [{ lines: [1], characters: 20 }]);
});

test('only the soft study sends budgets and no study metadata enters history', async t => {
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const backend = { baseUrl: mock.url, model: 'test', maxLines: 3, historyLines: 12, contextTokens: 32768 };
  const runs = [];
  for (const reading of [null, 'soft', 'concise']) {
    const start = mock.requests.length;
    runs.push(await measure({ subtitle, targetLang: 'FR', reading }, 'reset', backend));
    const requests = mock.requests.slice(start);
    assert.equal(requests.length, 2);
    assert.ok(requests[1].history.length > 0);
    for (const request of requests) {
      const user = JSON.parse(request.lastUser);
      assert.equal('readingTargets' in user, reading === 'soft');
      assert.equal(request.system.includes('Exceed it'), reading === 'soft');
      assert.equal(request.system.includes('Use concise, natural spoken subtitles.'), !!reading);
      assert.doesNotMatch(request.lastUser, /studyCue/);
    }
  }
  const { stats } = compare(subtitle, ...runs);
  assert.equal(stats.soft.fast, stats.base.fast);
  assert.equal(stats.soft.introduced, 0);
  runs[2].batches[0].size++;
  assert.throws(() => compare(subtitle, ...runs), /Unmatched/);
});

test('a gain and regression do not disappear into an unchanged fast count', () => {
  const input = { events: subtitle.events.slice(1, 3) };
  const run = { output: ['a'.repeat(21), 'b'], batches: [], requests: [] };
  const { stats } = compare(input, run, { ...run, output: ['a', 'b'.repeat(25)] }, run);
  assert.equal(stats.soft.fast, 1);
  assert.equal(stats.soft.excess, 5);
  assert.equal(stats.soft.recovered, 1);
  assert.equal(stats.soft.introduced, 1);
});

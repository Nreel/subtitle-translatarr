'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { measure, compare } = require('../bench/continuity');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');
const { insertExamples } = require('../bench/translation-examples');

test('address and gender contrasts leave the source and unrelated examples unchanged', () => {
  const request = [{ role: 'user', content: 'test' }];
  for (const lang of ['RU', 'FR']) {
    const base = insertExamples(request, lang);
    for (const options of lang === 'RU' ? [{ formal: true }, { feminine: true }] : [{ formal: true }]) {
      const pair = insertExamples(request, lang, options);
      assert.deepEqual(pair[0], base[0]);
      const a = JSON.parse(base[1].content), b = JSON.parse(pair[1].content);
      assert.deepEqual(Object.keys(a).filter(k => a[k] !== b[k]), options.formal ? ['1', '4', '5'] : ['1', '2']);
    }
  }
  assert.throws(() => insertExamples(request, 'FR', { feminine: true }), /Russian/);
});

const input = { format: 'srt', text: [1, 2, 3, 4, 10, 16, 17].map((s, i) => {
  const time = n => '00:00:' + String(n).padStart(2, '0') + ',000';
  return [i + 1, time(s) + ' --> ' + time(s + 1), 'Part ' + (i + 1)].join('\n');
}).join('\n\n') };

test('whole-track comparison separates history from scene boundaries and checks saved timing', async t => {
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const backend = { baseUrl: mock.url, model: 'test', maxLines: 2, contextTokens: 32768 };
  const runs = [];
  for (const mode of ['system', 'continuous', 'reset', 'split']) {
    runs.push(await measure(input, mode, backend));
  }
  const summary = compare(input, runs);
  assert.equal(summary.cues, 7);
  // The final packed request has only one line and omits history.
  assert.deepEqual(summary.metrics.map(r => r.withHistory), [0, 2, 1, 0]);
  assert.deepEqual(summary.metrics.map(r => r.extraCalls), [0, 0, 0, 0]);
  assert.deepEqual(summary.singletons, [5]);
  assert.deepEqual(summary.selected, [3, 7]);
  assert.deepEqual(summary.review.find(row => row.first === 5).translations.reset,
    ['ru: Part 4', 'ru: Part 5', 'ru: Part 6']);
  assert.throws(() => compare(input, runs.slice(1)), /all four/);
  runs[1].batches[0].size++;
  assert.throws(() => compare(input, runs), /boundaries/);
});

test('extra calls include failed attempts and smaller batches without losing output', async t => {
  const mock = await startMockOpenAICompatible({ behavior: 'drops' });
  t.after(() => mock.close());
  const observed = [];
  const result = await measure({ ...input, observeReply(data, content) {
    observed.push({ size: data.lines.length, content });
  } }, 'system', { baseUrl: mock.url, model: 'test', maxLines: 8,
    contextTokens: 32768 });
  assert.equal(result.batches.length, 1);
  assert.equal(result.output.length, 7);
  assert.equal(result.requests.length, mock.requests.length);
  assert.ok(result.requests.length > result.batches.length);
  assert.deepEqual(observed.map(r => r.size), result.requests.map(r => r.size));
  assert.ok(observed.every(r => typeof r.content === 'string'));
});

test('example exchanges preserve the real translation request, history and batch boundaries', async t => {
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const backend = { baseUrl: mock.url, model: 'test', maxLines: 2, contextTokens: 32768 };
  for (const targetLang of ['RU', 'FR']) {
    const start = mock.requests.length;
    const baseline = await measure({ ...input, targetLang }, 'reset', backend);
    const plain = mock.requests.slice(start);
    const demo = await measure({ ...input, targetLang, examples: true }, 'reset', backend);
    assert.deepEqual(demo.output, baseline.output);
    assert.deepEqual(demo.batches, baseline.batches);
    for (const [i, { messages }] of mock.requests.slice(start + plain.length).entries()) {
      assert.deepEqual([...messages.slice(0, -3), messages.at(-1)], plain[i].messages);
      assert.deepEqual(messages.slice(-3).map(m => m.role), ['user', 'assistant', 'user']);
      const { history, lines } = JSON.parse(messages.at(-3).content);
      const answers = JSON.parse(messages.at(-2).content);
      assert.deepEqual(history, []);
      assert.deepEqual(Object.keys(answers), lines.map(l => String(l.n)));
      assert.equal(/[а-я]/iu.test(answers[1]), targetLang === 'RU');
    }
  }
  assert.throws(() => insertExamples([], 'DE'), /language/);
  assert.throws(() => insertExamples([], 'FR'), /request/);
});

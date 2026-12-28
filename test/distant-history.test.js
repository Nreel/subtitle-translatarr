'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sample, singleChange } = require('../bench/distant-history');
const { buildClient } = require('../src/core/backends');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

test('individual changes leave unrelated cues and speaker agreement intact', () => {
  const baseline = sample(0, 'selected');
  for (const [factor, changed] of Object.entries({ speaker: [0, 1], listener: [1], name: [2], relative: [3] })) {
    const variant = singleChange(factor);
    assert.deepEqual(variant.texts, baseline.texts);
    assert.deepEqual(variant.history.flatMap(({ source, target }, i) => {
      assert.equal(source, baseline.history[i].source);
      return target === baseline.history[i].target ? [] : [i];
    }), changed);
    assert.equal(variant.history[1].target.includes('отправила'), factor !== 'speaker');
    assert.equal(variant.history[1].target.includes('вам'), factor !== 'listener');
  }
  assert.throws(() => singleChange('unknown'));
});

test('paired histories change only four translations and keep the group switch', () => {
  for (const [mode, size] of Object.entries({ recent: 4, eight: 12, distant: 36, selected: 12, clipped: 36 })) {
    const a = sample(0, mode);
    const b = sample(1, mode);
    assert.equal(a.history.length, size);
    assert.deepEqual(a.texts, b.texts);
    assert.match(a.texts.at(-1), /^Everyone/);
    assert.deepEqual(a.history.map(h => h.source), b.history.map(h => h.source));
    assert.equal(a.history.filter((h, i) => h.target !== b.history[i].target).length, 4);
    assert.deepEqual(a.history.slice(4), b.history.slice(4));
  }
  assert.throws(() => sample(2, 'recent'));
  assert.throws(() => sample(1, 'unknown'));
});

test('the actual client clips both versions identically and selected restores the early exchange', async t => {
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const seen = [];
  for (const [v, mode] of [[0, 'clipped'], [1, 'clipped'], [1, 'selected'], [1, 'distant']]) {
    const { historyLines, ...request } = sample(v, mode);
    const client = buildClient({ model: 'test', baseUrl: mock.url, contextMode: 'window',
      contextTokens: 8192, historyLines, maxLines: 8 });
    const chat = client.chat.bind(client);
    client.chat = (messages, opts) => {
      seen.push(JSON.parse(messages.at(-1).content));
      return chat(messages, opts);
    };
    await client.translate(request);
  }
  assert.deepEqual(seen.map(x => x.history.length), [12, 12, 12, 36]);
  assert.deepEqual(seen[0], seen[1]);
  const full = seen[3].history;
  assert.deepEqual(seen[0].history, full.slice(-12));
  assert.deepEqual(seen[2].history, [...full.slice(0, 4), ...full.slice(-8)]);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controls, demonstrate, factControls, withoutRepeats, repeatControls, checkPair } = require('../bench/history-address');

test('fact review exposes only the source and translation and separates invalid replies', async () => {
  const pair = { source: 'Hello.', target: 'Bonjour.', label: 'KEEP' };
  for (const content of [' KEEP ', 'CONFLICT', 'maybe']) {
    const result = await checkPair({ async chat(messages, options) {
      assert.deepEqual(JSON.parse(messages.at(-1).content), { source: pair.source, target: pair.target });
      assert.equal(options.temperature, 0);
      return { content };
    } }, pair);
    assert.equal(result, content === 'maybe' ? null : content.trim());
  }
});

test('history contrasts preserve sources while varying target register and factual accuracy', () => {
  for (const lang of ['RU', 'FR']) {
    const list = controls(lang);
    assert.equal(list.length, 12);
    for (let i = 0; i < 4; i++) {
      assert.deepEqual(list[i].texts, list[i + 6].texts);
      assert.notDeepEqual(list[i].history, list[i + 6].history);
    }
    const wrong = factControls(lang, true);
    for (const [i, sample] of factControls(lang, false).entries()) {
      assert.deepEqual(sample.texts, wrong[i].texts);
      assert.equal(sample.history[0].source, wrong[i].history[0].source);
      assert.notEqual(sample.history[0].target, wrong[i].history[0].target);
    }
    assert.equal(wrong.filter(b => !withoutRepeats(b).history.length).length, 5);
    assert.equal(repeatControls(lang).length, 8);
  }
});

test('exact filtering keeps other context and does not mutate the original history', () => {
  const row = repeatControls('FR')[0];
  const previous = { source: 'Another line.', target: 'Autre chose.' };
  row.history.unshift(previous);
  assert.deepEqual(withoutRepeats(row), { history: [previous], texts: row.texts });
  assert.equal(row.history.length, 2);
});

test('neutral examples leave history and current question untouched', () => {
  const messages = [{ role: 'system', content: 'Translate' }, { role: 'user', content: 'original' }];
  for (const lang of ['RU', 'FR']) {
    assert.equal(demonstrate(messages, lang, 'plain'), messages);
    const result = demonstrate(messages, lang, 'neutral');
    assert.deepEqual([result[0], result.at(-1)], messages);
    assert.equal(JSON.parse(result[1].content).lines.length, 6);
    assert.doesNotMatch(result[2].content, /\b(tu|vous)\b|ты |вы /iu);
    assert.notDeepEqual(demonstrate(messages, lang, 'formal'), demonstrate(messages, lang, 'informal'));
  }
  assert.throws(() => demonstrate(messages, 'DE', 'neutral'), /Unsupported/);
});

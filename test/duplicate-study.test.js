'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controls, flagged, judge, decision, holdout } = require('../bench/duplicate-study');

test('duplicate pairs change only the current source and the expected outcome', () => {
  for (const lang of ['RU', 'FR']) {
    const first = controls(lang), second = holdout(lang);
    assert.equal(first.length, 32);
    assert.equal(second.length, 24);
    assert.ok(!second.some(row => first.some(x => x.previous === row.previous)));
    for (const rows of [first, second]) {
      for (let i = 0; i < rows.length; i += 2) {
        const a = rows[i], b = rows[i + 1];
        assert.equal(a.previous, b.previous);
        assert.equal(a.target, b.target);
        assert.notEqual(a.source, b.source);
        assert.deepEqual([a.expected, b.expected], ['KEEP', 'RETRY']);
        assert.equal(flagged(a), flagged(b));
      }
    }
  }
  assert.throws(() => controls('DE'));
  assert.equal(flagged(controls('RU')[0]), true);
  assert.equal(flagged(controls('RU')[4]), false);
});

test('judge never sends labels and the English comparison withholds the draft', async () => {
  const row = controls('FR')[0];
  for (const bilingual of [true, false]) {
    for (const content of ['KEEP', ' RETRY ', 'uncertain']) {
      const result = await judge({ async chat(messages, options) {
        assert.equal(options.temperature, 0);
        const { previous, source, target } = row;
        assert.deepEqual(JSON.parse(messages.at(-1).content), bilingual ? { previous, source, target } : { previous, source });
        return { content };
      } }, row, bilingual);
      assert.equal(result, content === 'uncertain' ? null : content.trim());
    }
  }
});

test('a question mismatch or inconclusive comparison preserves the retry', () => {
  const row = controls('RU')[0];
  assert.equal(decision(row, 'KEEP', 'KEEP'), 'KEEP');
  for (const verdict of [null, 'RETRY']) {
    assert.equal(decision(row, 'KEEP', verdict), 'RETRY');
    assert.equal(decision(row, verdict, 'KEEP'), 'RETRY');
  }
  assert.equal(decision({ ...row, source: 'What?' }, 'KEEP', 'KEEP'), 'RETRY');
  assert.equal(decision({ ...row, previous: 'Who?' }, 'KEEP', 'KEEP'), 'RETRY');
});

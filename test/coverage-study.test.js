'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { samples, compare, fidelity } = require('../bench/coverage-study');

test('paired controls change only the target draft and label in each language', () => {
  assert.throws(() => samples('DE'));
  for (const lang of ['RU', 'FR']) {
    const rows = samples(lang);
    assert.equal(rows.length, 24);
    for (let i = 0; i < rows.length; i += 2) {
      const { draft, expected, ...base } = rows[i];
      const { draft: other, expected: label, ...contrast } = rows[i + 1];
      assert.deepEqual(base, contrast);
      assert.notEqual(draft, other);
      assert.deepEqual([expected, label], ['OK', 'BAD']);
      assert.equal(/[а-я]/iu.test(draft), lang === 'RU');
    }
  }
});

test('review arms hide labels, surrounding drafts and example answers from the final question', async () => {
  const row = { ...samples('FR')[0], previousDraft: 'sentinel' };
  const calls = [];
  const client = { async chat(messages, options) {
    calls.push(messages);
    assert.equal(options.temperature, 0);
    assert.ok(!JSON.stringify(messages).includes('sentinel'));
    return { content: ['OK', 'BAD', ' OK ', 'unknown'][calls.length - 1] };
  } };
  assert.deepEqual(await compare(client, row, 'FR'), { alone: 'OK', context: 'BAD', examples: 'OK' });
  assert.equal(await fidelity(client, row), null);
  const { source, draft, before, after } = row;
  assert.deepEqual(JSON.parse(calls[0].at(-1).content), { source, draft });
  for (const messages of calls.slice(1)) {
    assert.deepEqual(JSON.parse(messages.at(-1).content), { before, source, draft, after });
  }
  assert.deepEqual(calls.map(ms => ms.filter(m => m.role === 'assistant').length), [0, 0, 4, 0]);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseIds, replace, study, coverage } = require('../bench/span-recovery');
const batch = { targetLang: 'FR', rows: ['One', 'Two', 'Three', 'Four'].map((source, i) => ({
  source, id: 20 + i, draft: ['Un', 'Deux', 'Trois', 'Quatre'][i],
})) };
const drafts = batch.rows.map(r => r.draft);
const fresh = drafts.map(s => s + '!');

test('localization rejects unknown or duplicate IDs and malformed output', () => {
  for (const s of ['[20,24]', '[20,20]', '["21"]', '[null]', '{}', '20', 'oops']) {
    assert.equal(parseIds(s, batch.rows), null);
  }
  assert.deepEqual(parseIds('[]', batch.rows), []);
  assert.deepEqual(parseIds('```json\n[21,20]\n```', batch.rows), [21, 20]);
});

test('replacement leaves neighbors intact and rejects incomplete repairs atomically', () => {
  assert.deepEqual(replace(batch, [21], fresh), ['Un', 'Deux!', 'Trois', 'Quatre']);
  for (const bad of [null, fresh.slice(1), ['A', '', 'C', 'D'], ['A', 'B\nC', 'D', 'E']]) {
    assert.deepEqual(replace(batch, [20, 21], bad), drafts);
  }
});

test('both policies use one source-only translation and the same localization decision', async () => {
  let calls = 0;
  const replies = ['[21]', 'invalid', '[]'];
  const result = await study({
    async translate(request) {
      calls++;
      assert.deepEqual(request.texts, batch.rows.map(r => r.source));
      assert.deepEqual(request.history, []);
      return { texts: fresh };
    },
    async chat(messages) {
      assert.deepEqual(Object.keys(JSON.parse(messages[1].content)), ['targetLang', 'rows']);
      return { content: replies.shift() };
    },
  }, batch, ['swap', 'duplicate', 'original']);
  assert.equal(calls, 1);
  const [swap, duplicate, original] = result.trials;
  assert.deepEqual(swap.broken, [21, 22]);
  assert.deepEqual(swap.selective, ['Un', 'Deux!', 'Deux', 'Quatre']);
  assert.deepEqual(swap.whole, fresh);
  assert.deepEqual(duplicate.whole, ['Un', 'Deux', 'Deux', 'Quatre']);
  assert.deepEqual(duplicate.selective, duplicate.whole);
  assert.deepEqual(original.whole, drafts);
  assert.deepEqual(original.selective, drafts);
});

test('isolated coverage withholds neighbors and handles inconclusive answers', async () => {
  for (const content of ['OK', 'BAD', 'probably OK']) {
    const result = await coverage({ async chat(messages) {
      assert.deepEqual(JSON.parse(messages[1].content), { source: 'One', draft: 'Un' });
      return { content };
    } }, batch.rows[0]);
    assert.equal(result, content === 'probably OK' ? null : content);
  }
});

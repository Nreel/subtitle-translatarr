'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMatches, align, classify, combine } = require('../bench/blind-alignment');
const { trials } = require('../bench/fluent-omissions');

test('combined reviews separate foreign meaning, partial own meaning and uncertainty', () => {
  assert.deepEqual(combine(rows, [92], [[3], [-2], null], ['OK', 'OK', 'BAD']),
    { majority: [92], foreignOrConfirmed: [91], uncertain: [93] });
  assert.deepEqual(combine(rows, [93], [[2], [1], [3]], ['OK', 'OK', 'BAD']),
    { majority: [93], foreignOrConfirmed: [93], uncertain: [] });
  assert.throws(() => combine(rows, [], [], []), /coverage/);
});

test('fluent omission trials change only one target at a time', () => {
  for (const lang of ['RU', 'FR']) {
    let original;
    for (const { omit, batch } of trials(lang)) {
      if (omit < 0) original = batch.rows;
      else {
        assert.deepEqual(batch.rows.map(r => r.source), original.map(r => r.source));
        assert.deepEqual(batch.rows.filter((r, i) => r.draft !== original[i].draft).map(r => r.id), [omit]);
      }
    }
  }
});

const rows = [
  { id: 91, source: 'Again?', draft: 'Encore ?' },
  { id: 92, source: 'Again?', draft: 'Encore ?' },
  { id: 93, source: 'Not today.', draft: 'Pas aujourd’hui.' },
];

test('signed matches exclude zero, duplicate positions and malformed evidence', () => {
  assert.deepEqual(parseMatches('[-1, 2]', 2), [-1, 2]);
  assert.deepEqual(parseMatches('[]', 2), []);
  for (const s of ['[0]', '[-3]', '[1,-1]', '[1,1]', '[1.5]', '["1"]', '{}', '1', 'no']) {
    assert.equal(parseMatches(s, 2), null);
  }
});

test('alignment distinguishes fragments, foreign content, identical sources and uncertainty', () => {
  assert.deepEqual(classify(rows, [[2], [1], [3]]), { flags: [], uncertain: [] });
  assert.deepEqual(classify(rows, [[-1], [2, 3], null]), { flags: [91, 92], uncertain: [93] });
  assert.deepEqual(classify(rows, [[3], [], [-3]]), { flags: [91, 92, 93], uncertain: [] });
  assert.throws(() => classify(rows, [[1]]), /Missing/);
});

test('mapping hides assigned positions and reuses only identical source windows and drafts', async () => {
  const requests = [], cache = new Map();
  const client = { async chat(messages, options) {
    const payload = JSON.parse(messages.at(-1).content);
    requests.push(payload);
    assert.deepEqual(Object.keys(payload), ['cues', 'draft']);
    assert.equal(options.temperature, 0);
    return { content: payload.draft === rows[0].draft ? '[1]' : '[3]' };
  } };
  const result = await align(client, { rows }, cache);
  assert.deepEqual(result.flags, []);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].cues, rows.map(({ source }, i) => ({ n: i + 1, text: source })));
  const moved = rows.map((r, i) => ({ ...r, draft: rows[2 - i].draft }));
  assert.deepEqual((await align(client, { rows: moved }, cache)).flags, [91, 93]);
  assert.equal(requests.length, 2);
  await align(client, { rows: rows.slice(0, 2) }, cache);
  assert.equal(requests.length, 3);
});

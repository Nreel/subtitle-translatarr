'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { windows, moveBoundary, check, restore, sameWords, redistribute } = require('../bench/cue-placement');

const rows = [['Wait.', 'Attends.'], ['I left my keys here.', 'Je suis sûr de les avoir laissées ici.'], ['Where?', 'Où ?']];
const original = rows.map(r => r[1]);
const mock = content => ({ async chat() { return { content }; } });

test('controlled early and late shifts keep source order and word stream', () => {
  const before = structuredClone(rows);
  const pairs = windows([...rows, ...rows]);
  assert.deepEqual(pairs.map(w => w.i), [0, 3]);
  assert.equal(pairs[0].changed[0][1], 'Attends. Je suis sûr de');
  assert.equal(pairs[1].changed[2][1], 'les avoir laissées ici. Où ?');
  for (const pair of pairs) {
    assert.ok(sameWords(pair.changed, original));
    assert.deepEqual(pair.changed.map(r => r[0]), rows.map(r => r[0]));
  }
  assert.deepEqual(rows, before);
  assert.throws(() => moveBoundary([rows[0], rows[2], rows[1]], true), /six/);
});

test('review separates negative answers from invalid replies', async () => {
  assert.equal(await check(mock('[false]'), rows), false);
  assert.equal(await check(mock('[true]'), rows, 0), true);
  for (const text of ['true', '["false"]', '[true,false]', 'invalid']) {
    assert.equal(await check(mock(text), rows), null);
  }
});

test('redistribution hides original boundaries and only accepts the same words in order', async () => {
  const client = { async chat(messages) {
    assert.deepEqual(JSON.parse(messages.at(-1).content), { sources: rows.map(r => r[0]), text: original.join(' ') });
    return { content: '```json\n' + JSON.stringify(original) + '\n```' };
  } };
  assert.deepEqual(await redistribute(client, moveBoundary(rows, false)), original);
  for (const a of [original.slice(1), [...original].reverse(), [...original, ''], [' ', ...original.slice(1)], ['Attends!', ...original.slice(1)]]) {
    assert.equal(await redistribute(mock(JSON.stringify(a)), rows), null);
  }
  assert.equal(await restore(mock('["a","b",""]'), rows, 'FR'), null);
  assert.deepEqual(await restore(mock('["a","b","c"]'), rows, 'FR'), ['a', 'b', 'c']);
});

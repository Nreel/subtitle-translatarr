'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controls, variants, review, verifyChanges } = require('../bench/meaning-location');

function model(...answers) {
  const calls = [];
  return { calls, async chat(messages) {
    calls.push(JSON.parse(messages.at(-1).content));
    assert.ok(answers.length);
    return { content: JSON.stringify(answers.shift()) };
  } };
}

const rows = controls('FR').at(-1).rows;
const target = rows.map(r => r[1]);

test('paired variants differ only in the neighboring translation', () => {
  for (const early of [true, false]) {
    const { missing, moved } = variants(rows, 1, early);
    assert.deepEqual(moved[1], missing[1]);
    assert.notDeepEqual(moved[early ? 0 : 2], missing[early ? 0 : 2]);
    assert.deepEqual(moved[early ? 2 : 0], missing[early ? 2 : 0]);
    assert.equal(moved.map(r => r[1]).join(' '), target.join(' '));
  }
  assert.throws(() => variants(rows, 0, true));
  assert.throws(() => variants(rows, 99, false));
  assert.throws(() => controls('ES'));
});

test('location review keeps classification independent of the answer label', async () => {
  const client = model(['intact', 'moved', 'intact'], ['no'], ['yes'], target);
  const result = await review(client, variants(rows, 1, true).moved);
  assert.equal(result.direct, null);
  assert.equal(result.separate, 'moved');
  assert.deepEqual(result.split, target);
  assert.equal(client.calls[0].focus, 2);
  assert.equal(client.calls[2].translation, target.join(' '));
  assert.equal((await review(model(['missing'], ['no'], ['no']), rows)).separate, 'missing');
});

test('check every changed timestamp and refuse rewritten words or ambiguous replies', async () => {
  const moved = variants(rows, 1, false).moved;
  const client = model(['yes'], ['yes']);
  assert.equal(await verifyChanges(client, moved, target), true);
  assert.deepEqual(client.calls.map(c => c.source), rows.slice(1).map(r => r[0]));
  for (const answer of [['no'], ['yes', 'no'], []]) {
    assert.equal(await verifyChanges(model(['yes'], answer), moved, target), false);
  }
  assert.equal(await verifyChanges(model(), rows, target), false);
  assert.equal(await verifyChanges(model(), moved, null), false);
  assert.equal(await verifyChanges(model(), moved, ['wrong', ...target.slice(1)]), false);
});

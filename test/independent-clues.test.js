'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { infer, decide, consensus, fresh } = require('../bench/independent-clues');

test('independent inference gets only the following lines', async () => {
  const next = fresh.map(row => row[2]);
  const facts = await infer({ chat: async messages => {
    const data = JSON.parse(messages.at(-1).content);
    assert.deepEqual(data, next.map((line, i) => ({ id: i + 1, next: line })));
    return { content: JSON.stringify(Object.fromEntries(data.map(r => [r.id, 'UNKNOWN']))) };
  } }, next);
  assert.deepEqual(facts, next.map(() => 'UNKNOWN'));
});

test('source preference requires agreement under reversal and known evidence', async () => {
  const alts = Array(4).fill(['first', 'second']);
  const facts = ['one', 'two', 'three', 'UNKNOWN'];
  async function vote(reverse, replies) {
    return decide({ chat: async messages => {
      const data = JSON.parse(messages.at(-1).content);
      assert.deepEqual(data[0], { id: 1, fact: 'one', A: reverse ? 'second' : 'first', B: reverse ? 'first' : 'second' });
      return { content: JSON.stringify(Object.fromEntries(replies.map((r, i) => [i + 1, r]))) };
    } }, alts, facts, reverse);
  }
  const a = await vote(false, ['A', 'B', 'A', 'B']);
  const b = await vote(true, ['B', 'A', 'A', 'A']);
  assert.deepEqual(consensus(a, b), ['subtitle', 'speech', 'unknown', 'unknown']);
  await assert.rejects(vote(true, ['B']), /Invalid clue/);
  await assert.rejects(vote(true, ['B', 'C', 'U', 'A']), /Invalid verdict/);
  assert.throws(() => consensus(a, []), /Misaligned/);
});

test('selection changes only the disputed speech hint, preserving the evidence', () => {
  const { passage } = require('../bench/independent-clues');
  const votes = fresh.map(() => 'unknown');
  votes[6] = 'speech';
  const before = passage(1, 'RU');
  const after = passage(1, 'RU', votes);
  assert.deepEqual(before.subtitle, after.subtitle);
  assert.deepEqual(Object.keys(after.transcript.byEvent), ['1', '3', '4', '5', '7']);
  assert.equal(after.transcript.byEvent[4], fresh[6][1]);
  assert.equal(after.transcript.byEvent[5], fresh[6][2]);
  assert.throws(() => passage(1, 'RU', []), /Invalid group/);
});

test('resolved controls substitute only selected English claims in a fresh copy', () => {
  const { passage, resolved } = require('../bench/independent-clues');
  const votes = fresh.map(() => 'unknown');
  votes[1] = 'speech';
  votes[3] = 'subtitle';
  const copy = resolved(0, 'FR', votes);
  assert.equal(copy.transcript, undefined);
  const original = passage(0, 'FR').subtitle;
  assert.equal(original.events[2].lines[0], fresh[1][0]);
  original.events[2].lines = [fresh[1][1]];
  assert.deepEqual(copy.subtitle, original);
  assert.throws(() => resolved(0, 'FR', ['broken']), /Invalid votes/);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { plan, evaluate, direct } = require('../bench/dialogue-facts');
const { generate } = require('../bench/factual-review');

test('question writer optionally sees adjacent English lines only', async () => {
  const neighbors = { before: 'Earlier.', after: 'Later.' };
  const source = 'I left.';
  const question = 'Did the speaker leave?';
  const client = { async chat(messages) {
    assert.deepEqual(JSON.parse(messages[1].content), { source, neighbors });
    return { content: question };
  } };
  assert.equal(await generate(client, source, neighbors), question);
});

test('independent dialogue checks keep missing questions in the totals and separate competing drafts', () => {
  const cases = Array.from({ length: 8 }, (_, i) => ({
    source: 'source ' + i, lang: i < 4 ? 'FR' : 'RU', question: i === 1 ? null : 'question ' + i,
    intact: 'good ' + i, changed: 'bad ' + i,
  }));
  const trial = plan(cases);
  assert.equal(trial.batches.length, 5);
  for (const group of trial.batches) {
    assert.equal(new Set(group.map(g => g.question)).size, group.length);
    assert.ok(group.every(g => g.question));
  }
  const answers = trial.batches.map(group => group.map(r => r.line.startsWith('bad') ? 'NO' : 'YES'));
  const result = evaluate(trial, answers);
  assert.equal(result.length, 16);
  for (const row of result) assert.equal(row.result, row.index === 1 ? 'abstain' : row.changed ? 'flag' : 'agree');
  assert.throws(() => evaluate(trial, answers.slice(1)), /Missing group/);
  assert.throws(() => evaluate(trial, [[], ...answers.slice(1)]), /Missing answer/);
  assert.throws(() => plan([cases[0], cases[0]]), /Duplicate/);
  assert.throws(() => plan([{ ...cases[0], changed: cases[0].intact }]), /Incomplete/);
  const empty = plan([{ ...cases[0], question: null }]);
  assert.ok(evaluate(empty, empty.batches.map(() => [])).every(r => r.result === 'abstain'));
});

test('direct dialogue review hides the expected outcome and rejects ambiguous replies', async () => {
  const input = { source: 'Hello', lang: 'FR', draft: 'Bonjour' };
  for (const [content, label] of [['KEEP', 'agree'], ['CHANGE', 'flag'], ['CHANGE?', 'abstain'], ['UNKNOWN', 'abstain']]) {
    const client = { async chat(messages) {
      assert.deepEqual(JSON.parse(messages[1].content), input);
      return { content };
    } };
    assert.equal(await direct(client, { ...input, changed: true }), label);
  }
});

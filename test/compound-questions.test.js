'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controls, compare, fresh, restore, decision } = require('../bench/compound-questions');

function mock(...replies) {
  const inputs = [];
  return { inputs, async chat(messages, options) {
    assert.equal(options.temperature, 0);
    inputs.push(JSON.parse(messages.at(-1).content));
    return { content: replies.shift() };
  } };
}

test('the two languages share English controls with distinct intact and damaged drafts', () => {
  const a = controls('RU'), b = controls('FR');
  assert.deepEqual(a.map(r => r.source), b.map(r => r.source));
  for (const set of [a, b]) {
    assert.equal(set.filter(r => r.kind === 'indirect').length, 4);
    assert.equal(set.filter(r => r.kind === 'compound').length, 8);
    for (const r of set) assert.notEqual(r.full, r.short);
  }
  assert.throws(() => controls('EN'), /Unsupported/);
});

test('independent, paired and fresh prompts see only their assigned evidence', async () => {
  const c = mock('["reason"]', '[]', '["missing"]', '["Pourquoi ?"]');
  const source = 'Why go? Why return?', draft = 'Pourquoi partir ?';
  const result = await compare(c, source, draft, 'reason');
  assert.deepEqual(result, { target: 'reason', alert: false, edit: draft, verdict: 'missing' });
  assert.equal(await fresh(c, source, 'FR'), 'Pourquoi ?');
  assert.deepEqual(c.inputs, [{ question: draft }, { source, draft, category: 'reason' },
    { source, draft }, { source }]);
});

test('missing category skips the old edit without suppressing paired review', async () => {
  const c = mock('["quantity"]', '["missing"]', '["Цена?"]');
  const check = await compare(c, 'How many? How much?', 'Сколько?', null);
  assert.deepEqual(check, { target: 'quantity', alert: false, edit: null, verdict: 'missing' });
  const edit = await restore(c, 'How many? How much?', 'Сколько?');
  assert.deepEqual(decision(check, edit), { flagged: true, replacement: 'Цена?' });
  assert.deepEqual(c.inputs[2], c.inputs[1]);
});

test('invalid answers, abstentions and changes on unflagged drafts stay distinct', async () => {
  const c = mock('["other"]', '[]', '["maybe"]', '[]', '["x","y"]', 'invalid', '[]');
  const result = await compare(c, 'Why?', 'Oui ?', 'reason');
  assert.equal(result.verdict, null);
  assert.equal(decision(result, null).flagged, true);
  assert.equal(await restore(c, 'Why?', 'Oui ?'), 'Oui ?');
  for (let i = 0; i < 2; i++) assert.equal(await restore(c, 'Why?', 'Oui ?'), null);
  assert.equal(await fresh(c, 'Why?', 'FR'), null);
  assert.equal(decision({ verdict: 'complete', alert: false }, 'new').replacement, null);
});

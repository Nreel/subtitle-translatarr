'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fragments, trial } = require('../bench/join-review');

test('join only adjacent continuations and keep original unit positions', () => {
  const cue = (start, speaker, ...lines) => ({ start, end: start + 1e6, speaker, lines });
  const groups = fragments({ events: [
    cue(0, '', 'I wish', 'you knew.'),
    cue(1e6, '', 'no label'),
    cue(2e6, '', 'no label'),
    cue(3e6, 'A', 'We saw'),
    cue(4e6, 'A', 'the train'),
    cue(5e6, 'B', 'leave'),
    cue(9e6, 'B', 'later'),
    cue(9e6, 'B', 'overlapping'),
  ] });
  assert.deepEqual(groups.map(g => [g.id, g.startCue, g.endCue, g.parts.join(' ')]),
    [[0, 0, 0, 'I wish you knew.'], [4, 3, 4, 'We saw the train']]);
});

test('review rates the unedited draft and rejects missing parts, changed IDs and invalid scores', async () => {
  const groups = [{ id: 3, parts: ['A long', 'walk.'] }];
  const drafts = [{ id: 3, draft: 'Долгая прогулка.' }];
  let reply = drafts;
  const inputs = [];
  const client = { async chat(messages) {
    inputs.push(JSON.parse(messages[1].content));
    return { content: JSON.stringify(reply) };
  } };
  assert.deepEqual((await trial(client, groups)).rows, drafts);
  assert.deepEqual(inputs[0], [{ id: 3, text: 'A long walk.' }]);
  const row = { id: 3, score: 5, issue: '', lines: ['Долгая', 'прогулка.'] };
  reply = [row];
  assert.deepEqual((await trial(client, groups, drafts)).rows, reply);
  assert.deepEqual(inputs[1], [{ ...groups[0], ...drafts[0] }]);
  for (const change of [{ id: 1 }, { score: 0 }, { lines: ['a'] }, { lines: ['a', ' '] }]) {
    reply = [{ ...row, ...change }];
    assert.ok((await trial(client, groups, drafts)).invalid);
  }
});

test('word boundaries cannot silently drop words or create empty parts', async () => {
  const { partition, assess } = require('../bench/join-review');
  assert.deepEqual(partition('one two three four', [1, 3], 3), ['one', 'two three', 'four']);
  for (const cuts of [[], [1], [2, 2], [2, 1], [0, 2], [1, 4], [1, 2.5]]) {
    assert.equal(partition('one two three four', cuts, 3), null);
  }
  const groups = [{ id: 2, parts: ['a', 'b'] }];
  const drafts = [{ id: 2, draft: 'one two' }];
  const client = { chat: async () => ({ content: '[{"id":2,"score":5,"cuts":[]}]' }) };
  assert.equal((await assess(client, groups, drafts)).rows[0].lines, null);
});

test('controlled comparisons rotate every term and reverse each calibration pair', async () => {
  const { persistence, calibration } = require('../bench/review-controls');
  const client = {
    async translate({ texts }) { return { texts }; },
    async chat() { return { content: 'invalid' }; },
  };
  const terms = await persistence(client);
  assert.equal(terms.length, 40);
  for (const group of Object.values(Object.groupBy(terms, r => r.term))) {
    assert.deepEqual(group.map(r => r.arm).sort(), ['00', '01', '10', '11', '20']);
  }
  const runs = await calibration(client);
  assert.equal(runs.length, 6);
  for (const pair of Object.values(Object.groupBy(runs.flatMap(r => r.drafts), d => d.id))) {
    assert.equal(pair.length, 2);
    assert.notEqual(pair[0].draft, pair[1].draft);
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { denseDialogue, readingTargets } = require('../bench/reading-budget');
const { prepare, tally } = require('../bench/quality-review');
const { cases, study, score } = require('../bench/possessives');

const dense = { start: 0, end: 2e6, lines: ['They moved the supplies across the river.'] };

test('selective targets exclude short, slow, styled, labeled and multi-speaker cues', () => {
  assert.ok(denseDialogue(dense));
  const events = [dense, { ...dense, end: 4e6 }, { ...dense, style: 'Signs' },
    { ...dense, rawText: '{\\i1}text' }, { ...dense, lines: ['Run!'] },
    { ...dense, lines: ['Guard: ' + dense.lines[0]] },
    { ...dense, lines: ['- Where did all the supplies go?', '- Across the river.'] }];
  assert.deepEqual(readingTargets(events, events.map((_, studyCue) => ({ studyCue })), true),
    [{ lines: [1], characters: 40 }]);
});

test('masked review separates neighbors and maps shuffled answers back to each prompt', () => {
  const subtitle = { events: [dense, { ...dense, lines: ['Why?'] }] };
  const run = word => ({ batches: [{ first: 1, size: 2 }], output: [word, word] });
  const { sheet, key } = prepare(subtitle, { a: run('A'), b: run('B') });
  assert.equal(sheet.length, 2);
  assert.ok(!('order' in sheet[0]));
  const scores = Object.fromEntries(sheet.map(row => [row.id, row.answers.map(s => s === 'A' ? 2 : 0)]));
  assert.deepEqual(tally(key, scores).a, { dense: [0, 0, 1], neighbor: [0, 0, 1] });
  assert.throws(() => tally(key, {}), /rating/);
});

test('ownership controls cover every frame and owner in both layouts', async () => {
  assert.equal(score('Её брат', 'Her'), 'match');
  assert.equal(score('Его брат', 'Her'), 'wrong');
  assert.equal(score('Его и её', 'Her'), 'review');
  const client = { translate: async ({ texts }) => {
    assert.equal(texts.length, 8);
    return { texts };
  } };
  for (const split of [true, false]) {
    const rows = await study(client, split);
    for (const guided of [true, false]) {
      const set = rows.filter(r => r.guided === guided);
      assert.deepEqual(set.map(r => r.target).sort(), cases().map(r => r.source).sort());
    }
  }
});

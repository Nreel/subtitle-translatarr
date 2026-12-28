'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { batches, damage, parseEdits, recover, regenerate, repetitionControls, signals, inspect } = require('../bench/batch-recovery');

const original = { targetLang: 'RU', rows: ['One', 'Two', 'Three', 'Four'].map((source, i) => ({
  id: i + 5, source, draft: ['Раз', 'Два', 'Три', 'Четыре'][i],
})) };

test('assemble only complete cues, retaining the original timed positions', () => {
  const subtitle = { events: [{ lines: ['First', 'sentence.'] }, { lines: ['Second'] }] };
  const run = { output: ['A', 'B', 'C'], batches: [{ first: 1, size: 1 }, { first: 2, size: 2 }] };
  assert.deepEqual(batches(subtitle, run), []);
  run.batches = [{ first: 1, size: 3 }];
  assert.deepEqual(batches(subtitle, run)[0].rows[0], { id: 0, source: 'First sentence.', draft: 'A B' });
});

test('planted shifts keep counts and leave original data intact', () => {
  const snapshot = structuredClone(original);
  for (const [kind, flag] of [['swap', undefined], ['spill', 'overlap'], ['shift', 'duplicate'], ['duplicate', 'duplicate']]) {
    const changed = damage(original, kind);
    assert.equal(changed.rows.length, original.rows.length);
    assert.notDeepEqual(changed, original);
    assert.equal(signals(changed)[0], flag);
  }
  assert.deepEqual(original, snapshot);
  for (const lang of ['RU', 'FR']) for (const sample of repetitionControls(lang)) assert.deepEqual(signals(sample), []);
  assert.deepEqual(signals({ rows: [{ source: 'Test', draft: 'extra "4":"text"' }] }), ['embedded key']);
});

test('sparse edit validation fails closed on malformed, repeated and unrecognized IDs', () => {
  const { rows } = original;
  assert.deepEqual(parseEdits('[{"id":7,"text":"Three"}]', rows), ['Раз', 'Два', 'Three', 'Четыре']);
  for (const s of ['bad', '{}', '[{"id":7,"text":""}]', '[{"id":7,"text":"x"},{"id":7,"text":"y"}]',
    '[{"id":2,"text":"unseen"}]', '[{"id":7,"text":"a\\nb"}]']) assert.equal(parseEdits(s, rows), null);
});

test('partial damage moves or omits the second half without changing other cues', () => {
  const input = structuredClone(original);
  input.rows[1].draft = 'one two three four five';
  const moved = damage(input, 'move');
  assert.equal(moved.rows[1].draft, 'one two three');
  assert.equal(moved.rows[2].draft, 'four five Три');
  assert.equal(damage(input, 'omit').rows[2].draft, 'Три');
  assert.equal(input.rows[1].draft, 'one two three four five');
});

test('source-only regeneration excludes broken drafts, and inspection rejects free-form replies', async () => {
  const client = {
    translate: async r => {
      assert.deepEqual(r.texts, original.rows.map(row => row.source));
      assert.deepEqual(r.history, []);
      return { texts: ['1','2','3','4'] };
    },
    chat: async () => ({ content: '[]' }),
  };
  assert.deepEqual(await regenerate(client, damage(original, 'shift')), ['1','2','3','4']);
  assert.deepEqual(await recover(client, original), original.rows.map(row => row.draft));
  assert.equal(await inspect(client, original), null);
  assert.equal(await inspect({ chat: async () => ({ content: 'SHIFT' }) }, original), 'SHIFT');
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { starts, inspect, overlap, impact } = require('../bench/placement-audit');

test('audit covers the final boundary of both odd and even tracks', () => {
  assert.deepEqual(starts(3), []);
  assert.deepEqual(starts(4), [0]);
  assert.deepEqual(starts(7), [0, 2, 3]);
  assert.deepEqual(starts(8), [0, 2, 4]);
  for (const size of [299, 449]) {
    const windows = starts(size);
    for (let i = 0; i < size - 1; i++) {
      assert.ok(windows.some(j => j <= i && i + 1 < j + 4));
    }
  }
});

test('audit distinguishes unchanged, invalid, rejected and accepted proposals', async () => {
  const rows = ['zero', 'one', 'two and', 'three', 'four'].map(s => [s, s]);
  const call = async (...answers) => inspect({
    async chat() {
      assert.ok(answers.length);
      return { content: JSON.stringify(answers.shift()) };
    },
  }, rows, 1);
  const split = ['one', 'two', 'and three', 'four'];
  assert.deepEqual(await call(['wrong']), { start: 1, status: 'invalid', raw: '["wrong"]' });
  assert.equal((await call(rows.slice(1).map(r => r[1]))).status, 'same');
  assert.equal((await call(split, ['yes'], ['no'])).status, 'rejected');
  assert.deepEqual(await call(split, ['yes'], ['yes']), {
    start: 1, status: 'accepted', changed: [2, 3], split,
  });
  await assert.rejects(inspect({}, rows, 2), /four cues/);
});

test('compare only windows containing all affected cues and distinguish abstention', () => {
  const edit = { start: 2, changed: [2, 3], split: ['A', 'B', 'C', 'D'] };
  const records = [edit, { start: 0, split: ['X', 'Y', 'A', 'B'] },
    { start: 1, status: 'same' }, { start: 3, status: 'same' }];
  assert.deepEqual(overlap(records, edit), { agree: 1, differ: 1, invalid: 0 });
  records[2].status = 'invalid';
  assert.deepEqual(overlap(records, edit), { agree: 1, differ: 0, invalid: 1 });
});

test('impact compares fixed durations and avoids inventing a break in one word', () => {
  const events = [{ start: 0, end: 2e6, speaker: 'A' }, { start: 2e6, end: 2e6 }];
  const drafts = [{ lines: ['One', 'two'] }, { lines: ['three', 'four'] }];
  const [a, b] = impact(events, drafts, { start: 0, changed: [0, 1], split: ['One two three', 'four'] }, 'FR');
  assert.deepEqual(a.before, { cps: 3.5, longest: 3 });
  assert.equal(a.after.cps, 6.5);
  assert.equal(a.speaker, 'A');
  assert.equal(b.before.cps, null);
  assert.equal(b.after, null);
  assert.deepEqual(drafts[0].lines, ['One', 'two']);
});

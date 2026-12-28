'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sample, screen, shorten, verify } = require('../bench/shortening');
const { controls } = require('../bench/shortening-controls');

test('only fast, unstyled, single-speaker cues qualify and wrapping preserves words', () => {
  const ordinary = { start: 0, end: 1e6, lines: ['We have', 'to go.'] };
  const events = [ordinary, { ...ordinary, style: 'Signs' }, { ...ordinary, rawText: '{\\i1}text' },
    { ...ordinary, speakers: ['A', 'B'] }, { ...ordinary, end: 4e6 }];
  const output = events.flatMap(() => ['Nous devons partir', 'tout de suite.']);
  const rows = sample({ events }, { cues: 5, output, targetLang: 'FR' });
  assert.deepEqual(rows.map(r => r.selected), [true, false, false, false, false]);
  assert.equal(rows[0].budget, 20);
  assert.equal(rows[0].local.join(' '), rows[0].draft);
  assert.throws(() => sample({ events }, { cues: 5, output: [] }), /differ/);
});

test('vetoes malformed edits, lost details and questions even if short', async () => {
  const row = { targetLang: 'FR', draft: 'Tu ne vois pas Hugo à 6 h ?', source: "You don't see Hugo at 6?", budget: 25, lines: ['draft'] };
  for (const [text, reason] of [
    ['KEEP', 'unchanged'], ['Pas Hugo\nà 6 h ?', 'format'], ['Pas Hugo à 7 h ?', 'digits'],
    ['Tu vois Hugo à 6 h ?', 'negation'], ['Tu vois pas à 6 h ?', 'capitalized term'],
    ['Pas Hugo à 6 h.', 'question'], ['Pas Hugo à 6 h ?', 'candidate'],
  ]) assert.equal(screen(row, text), reason);
  assert.equal(await verify(null, row, 'KEEP'), false);
  const client = { chat: async () => ({ content: 'YES, probably' }) };
  assert.equal(await verify(client, row, 'Pas Hugo à 6 h ?'), false);
});

test('paired instructions share the same source, draft, context and time budget', async () => {
  const payloads = [];
  const client = { chat: async messages => { payloads.push(messages); return { content: 'KEEP' }; } };
  const row = { targetLang: 'RU', source: 'Go now.', draft: 'Иди сейчас.', budget: 8, before: 'Hi.' };
  for (const cautious of [false, true]) assert.equal(await shorten(client, row, cautious), 'KEEP');
  assert.deepEqual(payloads[0][1], payloads[1][1]);
  assert.match(payloads[0][0].content, /8 characters/);
  assert.match(payloads[1][0].content, /KEEP/);
});

test('both languages test good and corrupted controls before model verification', async () => {
  const rows = await controls({ chat: async () => ({ content: 'YES' }) });
  assert.equal(rows.length, 32);
  assert.equal(rows.filter(r => r.correct && r.accepted).length, 16);
  assert.ok(rows.some(r => !r.correct && !r.accepted));
  assert.ok(rows.some(r => !r.correct && r.accepted));
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { eligible, wrap, joinClient, alignDialogue, checkRows, reviewOne, risks } = require('../bench/cue-study');
const { measure } = require('../bench/continuity');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

test('cue selection avoids speaker changes, signs and complete sentences', () => {
  const cue = { lines: ['It was', 'a mistake.'] };
  assert.ok(eligible(cue));
  assert.ok(!eligible({ ...cue, speakers: ['A', 'B'] }));
  assert.ok(!eligible({ ...cue, style: 'Signs' }));
  for (const lines of [['Hello.', 'again'], ['- First', '- second'], ['One'], ['A', 'b', 'c']]) {
    assert.ok(!eligible({ lines }));
  }
});

test('local break keeps the words and avoids leaving a short preposition at the end', () => {
  const text = 'Мы приехали в этот город.';
  assert.deepEqual(wrap(text), ['Мы приехали', 'в этот город.']);
  assert.equal(wrap('Одно'), null);
  const long = 'длинное '.repeat(14).trim();
  assert.equal(wrap(long).join(' '), long);
});

test('scene context mirrors joined pairs and keeps neighboring cues and speakers', () => {
  const rows = [{ speaker: 'A', lines: ['We saw', 'a bird.'] }, { lines: ['We saw', 'a dog.'] }];
  const input = 'Scene ' + JSON.stringify(rows);
  const result = alignDialogue(input, [rows[0].lines]);
  assert.equal(result, 'Scene ' + JSON.stringify([{ speaker: 'A', lines: ['We saw a bird.'] }, rows[1]]));
  assert.equal(alignDialogue('', []), '');
});

test('joined client skips unequal hints and separate events', async () => {
  const texts = ['We saw', 'a bird', 'on', 'the roof.'];
  const client = { translate: async r => ({ texts: r.texts }) };
  const joined = [];
  joinClient(client, { events: [{ lines: texts.slice(0, 2) }, { lines: ['on'] }, { lines: ['the roof.'] }] }, joined);
  const r = await client.translate({ texts, cueIds: [0, 0, 1, 2], hints: [{ speaker: 1 }, { speaker: 2 }] });
  assert.deepEqual(r.texts, texts);
  assert.deepEqual(joined, []);
});

test('pipeline restores two lines before SRT export and keeps the next cue intact', async t => {
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const text = '1\n00:00:01,000 --> 00:00:02,000\nWe saw\na bird.\n\n2\n00:00:03,000 --> 00:00:04,000\nReally?';
  const r = await measure({ text, format: 'srt', join: true, countHint: true }, 'system',
    { baseUrl: mock.url, model: 'test', maxLines: 8, contextTokens: 32768 });
  assert.equal(r.cues, 2);
  assert.deepEqual(r.joined, [0]);
  assert.equal(r.requests[0].size, 2);
  assert.equal(r.output.slice(0, 2).join(' '), 'ru: We saw a bird.');
  assert.equal(r.output[2], 'ru: Really?');
});

test('review flags risky cues and rejects malformed decisions', async () => {
  const row = { id: 4, source: 'She never called.', draft: 'Она звонила.' };
  assert.ok(risks(row.source, row.draft).includes('negative'));
  assert.deepEqual(risks('He left.', 'Он ушёл.'), []);
  assert.ok(risks('Room 18', 'Номер 19').includes('numbers'));
  const mock = content => ({ chat: async () => ({ content }) });
  assert.equal(await checkRows(mock('[{"id":3,"keep":true}]'), [row], 'glossary'), null);
  assert.equal(await checkRows(mock('[{"id":4,"keep":"yes"}]'), [row], 'glossary'), null);
  assert.equal(await checkRows(mock('broken'), [row], 'review'), null);
  assert.equal(await reviewOne(mock('KEEP'), row), row.draft);
  assert.equal(await reviewOne(mock('Она\nзвонила.'), row), null);
});

test('Conversation audit compares the same cues in French with and without history', async t => {
  const { audit } = require('../bench/conversation-study');
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const subtitle = { format: 'srt', events: Array.from({ length: 4 }, (_, i) => ({
    start: i * 1e6, end: (i + 1) * 1e6, lines: ['We saw', 'a bird ' + i + '.'],
  })) };
  const backend = { baseUrl: mock.url, model: 'test', maxLines: 4, contextTokens: 32768, historyLines: 12 };
  const runs = [];
  for (const [mode, join] of [['reset', false], ['reset', 'aligned'], ['split', 'aligned']]) {
    runs.push(await measure({ subtitle, targetLang: 'FR', join }, mode, backend));
  }
  const r = audit(subtitle, ...runs);
  assert.equal(r.count, 4);
  assert.equal(r.stats.joined.history, 1);
  assert.equal(r.stats.split.history, 0);
  assert.equal(r.stats.local.unexpectedLines, 0);
  runs[2].targetLang = 'RU';
  assert.throws(() => audit(subtitle, ...runs));
});

test('French wrapping avoids stranded punctuation and skips styled ASS text', () => {
  assert.deepEqual(wrap('Pourquoi ? Maintenant', 'FR'), ['Pourquoi ?', 'Maintenant']);
  assert.equal(eligible({ lines: ['Please', 'come back'], rawText: 'Please\\N{\\i1}come back' }), false);
});

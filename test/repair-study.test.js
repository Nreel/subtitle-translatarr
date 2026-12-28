'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controls, retry, ownerConflict, confirmedEdit } = require('../bench/repair-study');

test('ownership holdout keeps reordered Russian objects intact even when flagged', async () => {
  const { holdout } = require('../bench/owner-holdout');
  const rows = await holdout({ translate: async () => ({ texts: ['Его куртка мокрая.'] }) });
  assert.equal(rows.filter(r => r.good !== r.draft && r.flagged).length, 12);
  assert.equal(rows.filter(r => r.good === r.draft && r.flagged).length, 4);
  assert.equal(rows.filter(r => r.good === r.draft && r.edit).length, 0);
  assert.equal(rows.filter(r => r.edit === r.good).length, 1);
});

test('only aligned, explicit owner conflicts are candidates', () => {
  assert.equal(controls.filter(r => ownerConflict(r.source, r.good)).length, 0);
  assert.deepEqual(controls.filter(r => ownerConflict(r.source, r.bad)).map(r => r.id), [0, 1, 2, 3]);
  for (const [source, draft] of [
    ['I saw her.', 'Я видел её.'], ['Her desk is empty.', 'Стол пуст.'],
    ['His hands hurt.', 'У него болят руки.'], ['She took her coat.', 'Она взяла своё пальто.'],
  ]) assert.equal(ownerConflict(source, draft), false);
});

test('independent confirmation preserves all other wording and declines multiple referents', () => {
  const row = { source: 'His aunt is in town.', draft: 'Её тётя в городе.' };
  assert.equal(confirmedEdit(row, 'Его тетя в городе.'), 'Его тётя в городе.');
  for (const text of [null, row.draft, 'Его тётя уехала.', 'Его тётя в городе!']) {
    assert.equal(confirmedEdit(row, text), null);
  }
  assert.equal(confirmedEdit({ source: 'Her son called him.', draft: 'Его позвал её сын.' },
    'Её позвал её сын.'), null);
  assert.equal(confirmedEdit({ source: 'His coat is here.', draft: 'Её пальто.' },
    'Его пальто. Оно здесь.'), null);
});

test('isolated retries omit context, contextual translations omit the draft, review supports KEEP', async () => {
  const row = { before: 'A', source: 'B', draft: 'Текст.', after: 'C' };
  const client = {
    async translate(r) {
      assert.deepEqual(r.texts, ['B']);
      assert.deepEqual(r.history, []);
      return { texts: ['Ответ.'] };
    },
    async chat(messages) {
      const input = JSON.parse(messages[1].content);
      assert.equal(input.before, 'A');
      assert.equal(input.after, 'C');
      return { content: input.draft ? 'KEEP' : 'Ответ.' };
    },
  };
  assert.equal(await retry(client, row, 'isolated'), 'Ответ.');
  assert.equal(await retry(client, row, 'context'), 'Ответ.');
  assert.equal(await retry(client, row, 'review'), row.draft);
  assert.equal(await retry({ chat: async () => ({ content: 'Две\nстроки' }) }, row, 'pronoun'), null);
});

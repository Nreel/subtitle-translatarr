'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mapSpeakers, speakerHints, speakerKey } = require('../src/core/speakers');

test('mapping rejects contradictions, unknown IDs, duplicates and missing evidence', async () => {
  const characters = [{ source: 'Aya' }, { source: 'Ken' }];
  const units = Array.from({ length: 6 }, (_, i) => ({ eventIndex: i, text: 'Hello', speaker: i ? '' : 'Aya' }));
  const client = { identifySpeakers: async () => [
    { n: 1, speaker: 'C2', to: 'C1', evidence: [1] },
    { n: 2, speaker: 'C9', evidence: [2] },
    { n: 3, speaker: 'C1', evidence: [3] },
    { n: 3, speaker: 'C2', evidence: [3] },
    { n: 4, speaker: 'C1', evidence: [99] },
    { n: 5, speaker: 'C2', to: 'C1', evidence: [5] },
    { n: 6, speaker: 'C2' },
  ] };
  const rows = await mapSpeakers({ client, units, characters, signal: new AbortController().signal, progress() {} });
  assert.deepEqual(speakerHints(units, characters, rows).hints,
    [{ speaker: 'C1' }, {}, {}, {}, { speaker: 'C2', to: 'C1' }, {}]);
  assert.notEqual(speakerKey('track', units, characters), speakerKey('track', units, characters.reverse()));
});

test('status bar hides repeated progress but preserves milestones and all errors', async () => {
  const code = require('node:fs').readFileSync(require.resolve('../src/web/js/notifications.js'), 'utf8');
  const { showQueueNotice } = await import('data:text/javascript,' + encodeURIComponent(code));
  for (const eventType of ['speakers-progress', 'stage-ready', 'started', 'queued', 'verify-verified']) {
    assert.equal(showQueueNotice({ eventType, ok: true }), false);
    assert.equal(showQueueNotice({ eventType, ok: false }), true);
  }
  for (const eventType of ['speakers-started', 'speakers-done', 'done', 'requeued', 'failed']) {
    assert.equal(showQueueNotice({ eventType, ok: true }), true);
  }
});

test('inline gender comes from the speaker and listener separately', () => {
  const { hints } = speakerHints([{ speaker: 'Jinshi' }], [
    { source: 'Jinshi', gender: 'Мужской' }, { source: 'Maomao', gender: 'Женский' },
  ], { 0: { speaker: 'C2', to: 'C2' } });
  assert.deepEqual(hints[0], { speaker: 'C1', speakerName: 'Jinshi', speakerGender: 'Мужской', to: 'C2', listenerGender: 'Женский' });
});

test('Russian gender checks distinguish self-reference, quotations, counts and other people', () => {
  const { agreementIssue } = require('../src/core/russian-agreement');
  assert.equal(agreementIssue('Я хочу побыть одна...', 'Мужской').expected, 'Я хочу побыть один...');
  assert.equal(agreementIssue('Хочу остаться один.', 'female').expected, 'Хочу остаться одна.');
  assert.equal(agreementIssue('Я не был готов.', 'Женский').expected, 'Я не была готова.');
  assert.equal(agreementIssue('Я тоже волновалась.', 'male').expected, 'Я тоже волновался.');
  assert.equal(agreementIssue('Я хочу побыть одна...', 'unknown'), null);
  for (const text of ['Я хочу побыть один...', 'Она была одна.', 'Я думаю, она одна.', 'Ты была одна?',
    '«Я хочу побыть одна...»', 'Я хочу побыть однажды там.', 'Я знаю, что она хотела побыть одна.']) {
    assert.equal(agreementIssue(text, 'male'), null);
  }
  assert.equal(agreementIssue('Я один раз видела её.', 'female'), null);
});

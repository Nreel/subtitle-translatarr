'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { suspect, candidates, paraphrases, ordinarySpeech, retry } = require('../bench/wrong-language');
const { controls, holdout } = require('../bench/language-controls');

const sample = {
  source: ['Did they ever find the keys?', 'Where?'],
  draft: ['Have they found the keys yet?', 'Où ?'], lang: 'FR',
};

test('intent review withholds categories, rejects uncertainty and skips non-candidates', async () => {
  for (const content of ['TRANSLATE', 'KEEP', 'YES', 'TRANSLATE now', '']) {
    const client = { async chat(messages) {
      const input = JSON.parse(messages[1].content);
      assert.equal(input.markedLine, 1);
      assert.equal(input.kind, undefined);
      assert.deepEqual(input.source, sample.source);
      return { content };
    } };
    assert.equal(await ordinarySpeech(client, { ...sample, kind: 'error' }, 0), content === 'TRANSLATE');
  }
  assert.equal(await ordinarySpeech({}, sample, 1), false);
});

test('only a complete English line is marked, with explicit protected terms taking priority', () => {
  assert.deepEqual(paraphrases(sample), [0]);
  assert.deepEqual(paraphrases({ ...sample, keep: ['the keys'] }), []);
  assert.deepEqual(paraphrases({ ...sample, before: ['Here is the title.'] }), []);
  assert.deepEqual(paraphrases({ ...sample, draft: ['Have they found the keys yet?', 'Où ?', 'Extra'] }), []);
  assert.deepEqual(paraphrases({ ...sample, draft: ['They found the keys...', 'Où ?'] }), []);
  assert.deepEqual(paraphrases({ ...sample, draft: ['They found\nthe keys.', 'Où ?'] }), []);
  assert.deepEqual(paraphrases({ ...sample, draft: ['Have they found the keys yet? Oui.', 'Où ?'] }), []);
  assert.deepEqual(paraphrases({ source: ['He said', 'that they had left.'],
    draft: ['Il a dit', 'that they were gone.'], lang: 'FR' }), []);
  assert.equal(suspect('Is this the train?', 'Is it the train?', 'DE'), false);
  assert.equal(suspect('Is this the train?', '« Is it the train? »', 'FR'), false);
});

test('report both missed English and intentional speech that reaches the reviewer', () => {
  for (const lang of ['RU', 'FR']) {
    const set = controls(lang);
    const flagged = (rows, rule) => rows.filter(item => rule(item).length).length;
    assert.equal(flagged(set.filter(item => item.kind === 'error'), candidates), 11);
    assert.equal(flagged(set.filter(item => item.kind !== 'error'), candidates), 5);
    assert.equal(flagged(set.filter(item => item.kind !== 'error'), paraphrases), 0);
    assert.equal(flagged(holdout(lang).filter(item => item.kind === 'error'), paraphrases), 6);
    assert.equal(flagged(holdout(lang).filter(item => item.kind === 'protected'), paraphrases), 1);
  }
});

test('repair preserves the other line and refuses ambiguous replies and lost digits', async () => {
  const response = content => ({ async chat() { return { content }; } });
  const line = 'Ont-ils retrouvé les clés ?';
  assert.deepEqual(await retry(response(line), sample, 0), [line, 'Où ?']);
  assert.equal(sample.draft[0], 'Have they found the keys yet?');
  assert.equal(await retry({}, sample, 1), null);
  for (const content of ['KEEP', 'KEEP.', '', 'Où ?', sample.source[0], sample.draft[0],
    'Are they still looking for them?', line + '\nWhy?', '{"line":"Oui"}']) {
    assert.equal(await retry(response(content), sample, 0), null);
  }
  assert.equal(await retry(response(line), { ...sample, lang: 'RU' }, 0), null);
  assert.equal(await retry(response(line), { ...sample, source: ['Did they find the 2 keys?', 'Where?'] }, 0), null);
});

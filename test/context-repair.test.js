'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { context, compare, agree, parseFragment, consensus } = require('../bench/context-repair');
const { trials } = require('../bench/fragment-controls');
const { referents } = require('../bench/referent-controls');

test('only a standalone fenced or plain single-string array is usable', () => {
  const block = '```json\n["était vide."]\n```';
  assert.equal(parseFragment(block), 'était vide.');
  assert.equal(parseFragment(block.replace('json', '').replaceAll('\n', '\r\n')), 'était vide.');
  for (const malformed of [block + ' explanation', 'answer ' + block, block + block,
    block.replace('json', 'javascript'), block.replace('["était vide."]', '["a","b"]')]) {
    assert.equal(parseFragment(malformed), null);
  }
});

test('consensus retains the draft unless both proposals are valid and identical', () => {
  assert.equal(consensus('old', 'A', 'A'), 'A');
  for (const [a, b] of [[null, null], [null, 'B'], ['A', null], ['A', 'B'], ['A', 'a']]) {
    assert.equal(consensus('old', a, b), 'old');
  }
});

test('pronoun protection changes instructions only', async () => {
  const calls = [];
  const client = { async chat(messages) {
    calls.push(messages);
    return { content: '["unchanged"]' };
  } };
  const rows = referents('FR')[1];
  await agree(client, rows, 1);
  await agree(client, rows, 1, true);
  assert.equal(calls[1].length, calls[0].length + 1);
  assert.deepEqual(calls[0].at(-1), calls[1].at(-1));
  assert.equal(referents('RU').length, 8);
  assert.throws(() => referents('EN'));
});

test('neighbor selection hides references, unrelated rows and current cue', () => {
  const rows = ['one', 'two', 'three', 'four'].map(source =>
    ({ source, draft: 'draft ' + source, reference: 'hidden', targetLang: 'FR' }));
  assert.deepEqual(context(rows, 1, 'english'), { before: { source: 'one' }, after: { source: 'three' } });
  assert.deepEqual(context(rows, 2, 'bilingual'), {
    before: { source: 'two', draft: 'draft two' }, after: { source: 'four', draft: 'draft four' },
  });
  assert.equal(context(rows, 0, 'english').before, undefined);
  assert.equal(context(rows, 3, 'english').after, undefined);
  assert.equal(context(rows, 1, 'alone'), undefined);
  assert.throws(() => context(rows, -1, 'english'));
  assert.throws(() => context(rows, 1, 'all'));
});

test('comparison freezes drafts, reuses existing baselines and isolates invalid answers', async () => {
  const { rows, index } = trials('RU')[1];
  const original = structuredClone(rows);
  const calls = [];
  const out = await compare({ async chat(messages) {
    calls.push(JSON.parse(messages.at(-1).content));
    return { content: calls.length === 1 ? 'bad' : '["новый"]' };
  } }, rows, index, 'prior');
  assert.deepEqual(out, { alone: 'prior', english: null, bilingual: 'новый' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].before.draft, undefined);
  assert.equal(calls[1].before.draft, rows[0].draft);
  assert.equal(calls[1].draft, rows[1].draft);
  assert.deepEqual(rows, original);
});

test('agreement cases hold the current text and both English sources fixed across opposite anchors', () => {
  for (const lang of ['FR', 'RU']) {
    const cases = [...trials(lang), ...trials(lang, true)];
    assert.equal(cases.length, 32);
    assert.equal(new Set(cases.map(c => c.rows[0].source)).size, 8);
    for (let i = 0; i < cases.length; i += 4) {
      for (const j of [0, 1]) {
        const a = cases[i + j], b = cases[i + 3 - j];
        assert.deepEqual(a.rows[1], b.rows[1]);
        assert.equal(a.rows[0].source, b.rows[0].source);
        assert.notEqual(a.rows[0].draft, b.rows[0].draft);
        assert.notEqual(a.intact, b.intact);
        assert.notEqual(a.expected, b.expected);
      }
    }
  }
});

test('agreement prompt keeps the anchor read-only and rejects ambiguous output', async () => {
  const { rows, expected } = trials('FR')[1];
  const snapshot = structuredClone(rows);
  for (const content of ['[]', 'invalid', '["a","b"]', JSON.stringify(['a\nb']), JSON.stringify([expected])]) {
    const result = await agree({ async chat(messages) {
      const payload = JSON.parse(messages.at(-1).content);
      assert.deepEqual(payload.before, { source: rows[0].source, draft: rows[0].draft });
      assert.equal(payload.draft, rows[1].draft);
      assert.ok(!Object.hasOwn(payload, 'expected'));
      return { content };
    } }, rows, 1);
    assert.equal(result, content === JSON.stringify([expected]) ? expected : null);
  }
  assert.deepEqual(rows, snapshot);
  await assert.rejects(agree({}, rows, 0), /preceding/);
});

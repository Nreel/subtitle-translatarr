'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { alternatives, review, cases, protectedCases, passage, consensus, secondUse, withoutDrafts } =
  require('../bench/glossary-choices');

test('source history omits prior drafts without modifying inputs or current lines', () => {
  const lines = [{ n: 1, text: 'Remember?' }];
  const history = [{ source: 'That bat.', translation: 'Cette batte.', speaker: 1 }];
  const messages = [{ role: 'system', content: 'Use already-translated context to match.' },
    { role: 'user', content: JSON.stringify({ history, lines }) }];
  const changed = withoutDrafts(messages);
  assert.match(changed[0].content, /previous source dialogue/);
  assert.deepEqual(JSON.parse(changed[1].content), { lines, history: [{ source: 'That bat.', speaker: 1 }] });
  assert.deepEqual(JSON.parse(messages[1].content), { history, lines });
  assert.throws(() => withoutDrafts(changed), /paired history/);
});

test('only generated alternatives with evidence reach review', async () => {
  const item = cases('FR')[0];
  for (const control of [...protectedCases().slice(0, 7), { ...item, examples: [] },
    { ...item, generated: undefined }]) {
    assert.equal((await review({}, control)).action, 'skip');
  }
  for (const target of ['foo/Foo', 'a/b', 'left/right/other', 'only']) {
    assert.equal(alternatives({ ...item.entry, target }, true), null);
  }
  assert.deepEqual(alternatives(cases('RU')[3].entry, true), ['бита', 'летучая мышь']);
});

test('review swaps options, keeps the answer key private and requires exact agreement', async () => {
  const item = cases('FR')[1];
  const requests = [];
  const client = { async chat(messages) {
    requests.push(JSON.parse(messages[1].content));
    return { content: requests.length === 1 ? 'B' : 'A' };
  } };
  const result = await review(client, item);
  assert.equal(result.entry.target, 'rive');
  assert.equal(item.entry.target, 'banque/rive');
  assert.deepEqual(requests, [['banque', 'rive'], ['rive', 'banque']].map(([A, B]) => ({
    language: 'French', source: 'bank', examples: item.examples, A, B,
  })));
  for (const reply of ['A', 'B', 'BOTH', 'UNKNOWN', 'B because', '']) {
    const r = await review({ chat: async () => ({ content: reply }) }, item);
    assert.deepEqual(r, { action: 'abstain', entry: item.entry });
  }
});

test('two uses must agree on an offered translation of the same term', () => {
  const { entry } = cases('FR')[0];
  const choice = (target, source = entry.source) => ({ action: 'choose', entry: { source, target } });
  const a = choice('rive');
  assert.deepEqual(consensus(entry, [a, a], 2), a);
  for (const pair of [[a], [a, choice('banque')], [a, choice('rive', 'seal')],
    [a, { ...a, action: 'abstain' }], [choice('other'), choice('other')]]) {
    assert.equal(consensus(entry, pair, 2).action, 'abstain');
  }
  assert.equal(consensus(entry, [a], 1).action, 'abstain');
  assert.equal(consensus({ ...entry, preserve: true }, [a, a], 2).action, 'abstain');
});

test('same two sets of six mentions across modes, with no clue in the later line', () => {
  for (const lang of ['FR', 'RU']) {
    const controls = cases(lang);
    assert.equal(controls.filter(c => !c.expected).length, 6);
    assert.deepEqual(secondUse(lang).map(c => c.expected), controls.filter(c => c.expected).map(c => c.expected));
    for (const v of [0, 1]) {
      const items = controls.filter((_, i) => i % 3 === v);
      const decisions = new Map(items.map(({ entry, expected }, i) => [entry.source,
        i ? { action: 'abstain', entry } : { action: 'choose', entry: { ...entry, target: expected } }]));
      const a = passage(lang, v, 'original');
      const b = passage(lang, v, 'omit');
      const c = passage(lang, v, 'review', decisions);
      assert.deepEqual(a.subtitle, b.subtitle);
      assert.deepEqual(a.subtitle, c.subtitle);
      assert.deepEqual([a, b, c].map(x => x.profile.glossary.length), [6, 0, 1]);
      assert.deepEqual(a.subtitle.events.slice(6).map(e => e.lines[0]),
        items.map(x => 'I remember the ' + x.entry.source + '.'));
      assert.throws(() => passage(lang, v, 'review', new Map()), /Missing review/);
    }
  }
});

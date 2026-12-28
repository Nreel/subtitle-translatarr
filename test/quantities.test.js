'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sample, items, controls, review, explain, render } = require('../bench/quantities');

test('fresh translation sees no previous draft and rejects combined alternatives', async () => {
  const row = controls('RU')[1];
  const client = content => ({ async chat(messages) {
    assert.deepEqual(JSON.parse(messages[1].content), {
      lang: 'RU', source: row.source, neighbors: [], suggestedInterpretation: 'Three wins.',
    });
    return { content };
  } });
  for (const s of ['A -> B', 'A → B', 'A\nB', row.source, '']) {
    assert.equal(await render(client(s), row, 'Three wins.'), null);
  }
  const line = controls('RU')[0].draft;
  assert.equal(await render(client(line), row, 'Three wins.'), line);
});

test('source explanation is independent of drafts, languages and labels', async () => {
  const item = { ...controls('FR')[0], neighbors: ['Ready?'] };
  const client = content => ({ async chat(messages) {
    assert.deepEqual(JSON.parse(messages[1].content), { source: item.source, neighbors: item.neighbors });
    return { content };
  } });
  for (const s of ['', 'UNKNOWN', 'one\ntwo', 'x'.repeat(361)]) assert.equal(await explain(client(s), item), null);
  const note = await explain(client('First to three wins.'), item);
  assert.equal(note, 'First to three wins.');
  await review({ async chat(messages) {
    const data = JSON.parse(messages[1].content);
    assert.equal(data.suggestedInterpretation, note);
    assert.equal(data.incorrect, undefined);
    return { content: 'KEEP' };
  } }, item, note);
});

test('quantity samples keep the same source across languages without the answer key', () => {
  for (const lang of ['FR', 'RU']) {
    const events = [0, 1].flatMap(batch => sample(lang, batch).subtitle.events);
    assert.deepEqual(events.map(e => e.lines), items.map(([text]) => [text]));
    assert.equal(events.length, 16);
    const rows = controls(lang);
    assert.equal(rows.length, 16);
    for (let i = 0; i < rows.length; i += 2) {
      assert.equal(rows[i].source, rows[i + 1].source);
      assert.notEqual(rows[i].draft, rows[i + 1].draft);
      assert.notEqual(rows[i].incorrect, rows[i + 1].incorrect);
    }
  }
  assert.throws(() => sample('FR', 2), /Unknown/);
  assert.throws(() => controls('XX'), /Unknown/);
});

test('quantity review never reveals labels or modifies a draft on an uncertain response', async () => {
  const item = controls('RU')[1];
  const { source, draft, lang } = item;
  for (const content of ['UNKNOWN', 'Yes', 'FIX ', 'FIX ' + draft, 'FIX ' + source, 'FIX word\ncomment']) {
    const client = { async chat(messages) {
      assert.deepEqual(JSON.parse(messages[1].content), { source, draft, lang, neighbors: [] });
      return { content };
    } };
    assert.deepEqual(await review(client, item), { action: 'abstain', text: draft });
  }
  assert.deepEqual(await review({ chat: async () => ({ content: 'KEEP' }) }, item),
    { action: 'keep', text: draft });
  const text = controls('RU')[0].draft;
  assert.deepEqual(await review({ chat: async () => ({ content: 'FIX ' + text }) }, item),
    { action: 'propose', text });
  assert.equal(item.draft, draft);
});

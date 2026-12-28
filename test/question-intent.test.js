'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controls, instruct, windows, classify, repair } = require('../bench/question-intent');

test('intent instruction changes only the system message and preserves prompt inputs', () => {
  const messages = [{ role: 'system', content: 'Translate.' }, { role: 'user', content: 'Where?' }];
  const updated = instruct(messages);
  assert.match(updated[0].content, /^Translate\. .*duration.*last numbered/);
  assert.equal(messages[0].content, 'Translate.');
  assert.deepEqual(updated[1], messages[1]);
});

test('question sampling requires both neighbors and skips overlapping triples', () => {
  const events = ['?', 'First?', '?', '?', 'Second\nquestion?!', '.', '.', 'Last?']
    .map(text => ({ lines: text.split('\n') }));
  assert.deepEqual(windows(events), [0, 3]);
  assert.deepEqual(windows(events, 1), [0]);
  assert.deepEqual(windows(events.slice(-2)), []);
});

test('each original question control includes a multiline prompt and a separate ending', () => {
  assert.equal(controls.length, 8);
  for (const lines of controls) {
    assert.equal(lines.length, 4);
    assert.match(lines[1], /\n.*\?$/);
    assert.match(lines[2], /\?$/);
    assert.match(lines[3], /\.$/);
  }
});

test('independent classification hides English and rejects ambiguous or unknown labels', async () => {
  const calls = [];
  const replies = ['["other"]', '```json\n["changed"]\n```', '["other","reason"]', '["same"]', 'bad'];
  const client = { async chat(messages) {
    calls.push(JSON.parse(messages.at(-1).content));
    return { content: replies.shift() };
  } };
  assert.equal(await classify(client, 'Tu attends ?'), 'other');
  assert.deepEqual(calls[0], { question: 'Tu attends ?' });
  assert.equal(await classify(client, 'Tu attends ?', 'How long?'), 'changed');
  assert.equal(calls[1].source, 'How long?');
  for (let i = 0; i < 3; i++) assert.equal(await classify(client, 'Tu attends ?'), null);
});

test('selective repair distinguishes abstention, revision and invalid proposals', async () => {
  const replies = ['[]', '["Pourquoi partir ?"]', '[""]', '["x","y"]', 'bad'];
  const c = { async chat() { return { content: replies.shift() }; } };
  const run = () => repair(c, 'Why leave?', 'Partir ?', 'reason');
  assert.equal(await run(), 'Partir ?');
  assert.equal(await run(), 'Pourquoi partir ?');
  for (let i = 0; i < 3; i++) assert.equal(await run(), null);
  await assert.rejects(repair(c, 'Why?', 'Pourquoi ?', 'unknown'), /category/);
});

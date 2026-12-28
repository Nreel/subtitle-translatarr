'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { select, illustrate, sample, contrasts } = require('../bench/relevant-examples');
const { run } = require('../bench/thinking-audio');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

test('matched and unrelated demonstrations differ in the relationship being taught', () => {
  for (const lang of ['FR', 'RU']) {
    const lines = sample(lang).subtitle.events.flatMap(e => e.lines);
    assert.deepEqual(lines, contrasts.map(([text]) => text));
    const a = select(lines, lang, 'matched');
    const b = select(lines, lang, 'unrelated');
    assert.deepEqual(a.map(r => r.score), [4, 4]);
    assert.deepEqual(b.map(r => r.score), [0, 0]);
    assert.equal(new Set([...a, ...b].map(r => r.id)).size, 4);
    assert.deepEqual(select(lines, lang, 'none'), []);
    assert.ok(a.every((r, i) => Math.abs(b[i].size - r.size) <= 10));
    assert.ok(a.every(r => !lines.includes(r.source)));
  }
});

test('no examples without a match and only one pair for a single matching category', () => {
  const messages = [{ role: 'system', content: 'Translate' }, { role: 'user', content: 'Message' }];
  assert.equal(illustrate(messages, ['Good day.'], 'RU', 'matched'), messages);
  assert.equal(illustrate(messages, ['Good day.'], 'RU', 'unrelated'), messages);
  assert.throws(() => select([], 'RU', 'bad'), /Unknown/);
  for (const mode of ['matched', 'unrelated']) {
    assert.equal(select(['She saw him.'], 'FR', mode).length, 1);
  }
  const changed = illustrate(messages, ['She saw him.'], 'RU', 'matched');
  assert.equal(changed[1], messages[1]);
  assert.match(changed[0].content, /зонт/);
  assert.equal(messages[0].content, 'Translate');
});

test('example trial leaves profile, audio, thinking effort and input lines matched', async t => {
  const bodies = [];
  const mock = await startMockOpenAICompatible({ onChatRequest: ({ raw }) => bodies.push(JSON.parse(raw)) });
  t.after(() => mock.close());
  const backend = { baseUrl: mock.url, model: 'test', contextTokens: 8192, maxLines: 8 };
  const passage = { ...sample('RU'), profile: { synopsis: 'A short conversation.' },
    transcript: { language: 'en', byEvent: { 0: 'Your suitcase weighs more.' } } };
  const mode = { kind: 'audio', reasoning: 'low' };
  for (const exampleMode of [undefined, 'none', 'matched', 'unrelated']) {
    const result = await run(passage, { ...mode, exampleMode }, backend, () => {});
    assert.equal(result.cues, 8);
  }
  assert.equal(bodies.length, 4);
  assert.deepEqual(bodies[0], bodies[1]);
  for (const body of bodies.slice(2)) {
    assert.equal(body.reasoning_effort, 'low');
    assert.deepEqual(body.messages.slice(1), bodies[0].messages.slice(1));
    assert.ok(body.messages[0].content.startsWith(bodies[0].messages[0].content));
    assert.match(body.messages[0].content, /Independent translation examples/);
  }
  assert.match(bodies[2].messages[0].content, /red bag/);
  assert.doesNotMatch(bodies[3].messages[0].content, /red bag/);
});

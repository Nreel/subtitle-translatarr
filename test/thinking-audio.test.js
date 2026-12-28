'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { observe, conditions, run } = require('../bench/thinking-audio');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

test('opening effort trial returns to ordinary decoding for continuations and resets at scene gaps', async t => {
  const bodies = [];
  const mock = await startMockOpenAICompatible({ onChatRequest: ({ raw }) => bodies.push(JSON.parse(raw)) });
  t.after(() => mock.close());
  const backend = { baseUrl: mock.url, model: 'test', contextTokens: 8192, maxLines: 2, historyLines: 4 };
  const events = [0, 1, 2, 3, 10, 11].map((s, i) => ({
    start: s * 1e6, end: (s + 1) * 1e6, lines: ['Where is object ' + i + '?'],
  }));
  const sample = { targetLang: 'FR', subtitle: { format: 'srt', events }, profile: { synopsis: 'Searching.' },
    transcript: { language: 'en', byEvent: { 0: 'Where?', 2: 'Over there.' } } };
  const arm = { kind: 'audio', reasoning: 'low', openingOnly: true };
  await run(sample, arm, backend, () => {});
  await run(sample, { ...arm, reasoning: 'off' }, backend, () => {});
  assert.deepEqual(bodies.map(b => b.reasoning_effort), ['low', 'none', 'low', 'none', 'none', 'none']);
  assert.deepEqual(bodies[0].messages, bodies[3].messages);
  assert.deepEqual(bodies[1].messages, bodies[4].messages);
  await assert.rejects(run(sample, { ...arm, listenerTrial: false }, backend), /Conflicting/);
});

test('speech disagreement trial keeps the opening fixed and only revises the speech instruction', async t => {
  const bodies = [];
  const mock = await startMockOpenAICompatible({ onChatRequest: ({ raw }) => bodies.push(JSON.parse(raw)) });
  t.after(() => mock.close());
  const backend = { baseUrl: mock.url, model: 'test', contextTokens: 8192, maxLines: 2, historyLines: 4 };
  const sample = {
    targetLang: 'RU', openingReplies: new Map(), profile: { synopsis: 'At the gate.' },
    subtitle: { format: 'srt', events: [
      { start: 0, end: 1e6, lines: ['Are we', 'nearly there?'] },
      { start: 1e6, end: 2e6, lines: ['The gate', 'is open.'] },
    ] },
    transcript: { language: 'en', byEvent: { 1: 'The gate is shut.' } },
  };
  for (const reconcileSpeech of [false, true]) {
    await run(sample, { kind: 'audio', reasoning: 'low', listenerTrial: false, reconcileSpeech }, backend, () => {});
  }
  assert.deepEqual(bodies.map(b => b.reasoning_effort), ['none', 'low', 'low']);
  assert.deepEqual(bodies[1].messages.slice(1), bodies[2].messages.slice(1));
  assert.equal(JSON.parse(bodies[2].messages.at(-1).content).cues[0].transcript, 'The gate is shut.');
  assert.match(bodies[1].messages[0].content, /primary source for meaning/);
  assert.match(bodies[2].messages[0].content, /supported by surrounding dialogue/);
  await assert.rejects(run(sample, { kind: 'context', reasoning: 'off', reconcileSpeech: true }, backend), /requires audio/);
});

test('listener comparison holds the opening fixed and changes only requests with prior dialogue', async t => {
  const bodies = [];
  const mock = await startMockOpenAICompatible({ onChatRequest: ({ raw }) => bodies.push(JSON.parse(raw)) });
  t.after(() => mock.close());
  const backend = { baseUrl: mock.url, model: 'test', contextTokens: 8192, maxLines: 2, historyLines: 4 };
  const events = [0, 1, 2, 3, 10, 11].map((s, i) => ({
    start: s * 1e6, end: (s + 1) * 1e6, lines: ['Question number ' + i + '?'],
  }));
  for (const listenerTrial of [false, true]) {
    const result = await run({ subtitle: { format: 'srt', events }, targetLang: 'FR' },
      { kind: 'plain', reasoning: 'low', listenerTrial }, backend, () => {});
    assert.equal(result.cues, 6);
    assert.deepEqual(result.requests.map(r => r.history), [0, 2, 0]);
  }
  assert.deepEqual(bodies.map(b => b.reasoning_effort), ['none', 'low', 'none', 'none', 'low', 'none']);
  assert.deepEqual(bodies[0], bodies[3]);
  assert.deepEqual(bodies[2], bodies[5]);
  assert.deepEqual(bodies[1].messages.slice(1), bodies[4].messages.slice(1));
  assert.equal(bodies[4].messages[0].content.startsWith(bodies[1].messages[0].content +
    '\nTrack the speaker and the listener separately.'), true);
  const openingReplies = new Map();
  for (const listenerTrial of [true, false]) {
    await run({ subtitle: { format: 'srt', events }, targetLang: 'FR', openingReplies },
      { kind: 'plain', reasoning: 'low', listenerTrial }, backend, () => {});
  }
  assert.equal(openingReplies.size, 2);
  assert.deepEqual(bodies.slice(6).map(b => b.reasoning_effort), ['none', 'low', 'none', 'low']);
  assert.deepEqual(bodies[7].messages.slice(1), bodies[9].messages.slice(1));
});

test('each track gets the same six conditions with alternating order', () => {
  const key = c => c.kind + '/' + c.reasoning;
  const expected = ['audio/low', 'audio/off', 'context/low', 'context/off', 'plain/low', 'plain/off'];
  for (let i = 0; i < 6; i++) assert.deepEqual(conditions(i).map(key).sort(), expected);
  assert.notEqual(conditions(0)[0].kind, conditions(1)[0].kind);
  assert.notEqual(conditions(0)[0].reasoning, conditions(1)[0].reasoning);
});

test('observation records effort, coverage and truncation without any private text', async () => {
  const stats = [];
  const reply = { choices: [{ message: { reasoning_content: 'private', content: '' }, finish_reason: 'length' }],
    usage: { completion_tokens: 100 } };
  const client = { async request() { return reply; } };
  observe(client, entry => stats.push(entry));
  const body = { reasoning_effort: 'low', max_tokens: 100, messages: [
    { role: 'system', content: 'private' },
    { role: 'user', content: JSON.stringify({ lines: [{ japanese: 'private' }], cues: [{ transcript: 'private' }] }) },
  ] };
  assert.equal(await client.request('/v1/chat/completions', { body }), reply);
  assert.deepEqual(stats, [{ effort: 'low', template: null, reasoning: true, answer: false,
    finish: 'length', limit: 100, completion: 100, lines: 1, speech: 2, instructions: 7 }]);
});

test('matched pipeline requests include only the assigned profile, speech and effort', async t => {
  const bodies = [];
  const mock = await startMockOpenAICompatible({ onChatRequest: ({ raw }) => bodies.push(JSON.parse(raw)) });
  t.after(() => mock.close());
  const backend = { baseUrl: mock.url, model: 'test', contextTokens: 32768, maxLines: 8 };
  const sample = { targetLang: 'RU', profile: { synopsis: 'At Elm Station.' },
    transcript: { language: 'ja', byEvent: { 0: '大丈夫ですか。' } },
    subtitle: { format: 'srt', events: [{ start: 0, end: 2000000, lines: ['Are you', 'all right?'] }] } };
  for (const c of conditions(0)) {
    const stats = [];
    const result = await run(sample, c, backend, r => stats.push(r));
    assert.equal(result.cues, 1);
    assert.equal(stats.length, 1);
    assert.equal(stats[0].effort, c.reasoning === 'low' ? 'low' : 'none');
    assert.equal(stats[0].template, c.reasoning === 'low' ? null : false);
    assert.equal(stats[0].speech, Number(c.kind === 'audio'));
    const messages = bodies.at(-1).messages;
    assert.equal(messages[0].content.includes('Elm Station'), c.kind !== 'plain');
    assert.equal(messages.at(-1).content.includes('大丈夫ですか。'), c.kind === 'audio');
  }
  assert.equal(bodies.length, 6);
  await assert.rejects(run({}, { kind: 'context', reasoning: 'low' }, backend), /context/);
  await assert.rejects(run({ profile: {} }, { kind: 'audio', reasoning: 'off' }, backend), /speech/);
});

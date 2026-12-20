'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { episodeWindows, episodeMessages, episodeNotes, generateNotes } = require('../bench/episode');

test('episode ASR covers decoded audio independently of cue boundaries', () => {
  assert.deepEqual(episodeWindows(1), [[0, 1]]);
  assert.deepEqual(episodeWindows(54000), [[0, 28000], [26000, 54000]]);
  assert.deepEqual(episodeWindows(55000).at(-1), [52000, 55000]);
  for (const duration of [0, -1, 1.2, NaN, 14400000]) assert.throws(() => episodeWindows(duration));
});

test('episode evidence excludes target text, saved outputs and unrelated profile fields', () => {
  const rows = [{ start: 1234, end: 4888, text: ' Hello ', translation: 'private' }];
  const profile = { characters: [{ source: 'A', target: 'private' }], notes: 'private' };
  const messages = episodeMessages(rows, profile, [[1, 5]]);
  assert.deepEqual(JSON.parse(messages[1].content), {
    cast: [{ source: 'A' }], scenes: [{ seconds: [1, 5], evidence: [[1, 5, 'Hello']] }], transcript: [[1, 5, 'Hello']],
  });
  assert.throws(() => episodeMessages([], profile, []));
});

test('episode notes stay scoped and fail closed on incomplete or overlong responses', () => {
  const answer = JSON.stringify({ episode: 'overview', scenes: ['first', 'second'] });
  const notes = episodeNotes(answer, 2);
  assert.match(notes[1], /overview/);
  assert.doesNotMatch(notes[1], /first/);
  assert.throws(() => episodeNotes(answer, 3));
  assert.throws(() => episodeNotes(JSON.stringify({ episode: '', scenes: ['x'.repeat(1001)] }), 1));
});

test('focused notes include only overlapping speech and source dialogue for each scene', () => {
  const rows = [{ start: 0, end: 5000, text: 'First' }, { start: 5000, end: 9000, text: 'Next' }];
  const args = [rows, { characters: [] }, [[2, 5], [5, 8]]];
  const dialogue = [[{ speaker: 'A', text: 'Hi', translation: 'private' }], []];
  const input = JSON.parse(episodeMessages(...args, { dialogue })[1].content);
  assert.deepEqual(input.scenes[0].dialogue, [{ speaker: 'A', text: 'Hi' }]);
  assert.deepEqual(input.scenes.map(s => s.evidence[0][2]), ['First', 'Next']);
  assert.equal(input.scenes[0].evidence.length, 1);
  assert.throws(() => episodeMessages(...args, { dialogue: [] }));
  assert.deepEqual(JSON.parse(episodeMessages(...args, { focus: false })[1].content).scenes, args[2]);
});

test('one episode request provides all scene notes and rejects truncated output', async () => {
  const args = [[{ start: 0, end: 1000, text: 'Hello' }], { characters: [] }, [[0, 1], [2, 3]]];
  const reply = { content: JSON.stringify({ episode: 'overview', scenes: ['opening', ''] }), tokens: 91 };
  let calls = 0;
  const client = { async chat() { calls++; return reply; } };
  const result = await generateNotes(client, ...args);
  assert.equal(calls, 1);
  assert.equal(result.tokens, 91);
  assert.equal(result.notes.length, 2);
  reply.finish = 'length';
  await assert.rejects(generateNotes(client, ...args), /Truncated/);
});

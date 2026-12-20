'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sceneMessages, sceneNote, distinctionMessages } = require('../bench/scene');

const lines = [{ text: 'A', speaker: 'Alex', target: 'private' }, { text: 'B' }];
const rows = [0, 100, 200, 300].map(start => ({ start, end: start + 100, text: String(start) }));
const range = [100, 250];

test('missing cue speech stays missing without shifting later speech or copying translations', () => {
  const messages = distinctionMessages(lines, { 1: ' audio ' });
  assert.deepEqual(JSON.parse(messages[1].content), [
    { speaker: 'Alex', text: 'A' }, { text: 'B', speech: 'audio' },
  ]);
});

test('scene controls hold labels and dialogue constant, omit private fields and vary speech only', () => {
  const variants = ['dialogue', 'local', 'episode'].map(mode => sceneMessages(lines, rows, range, mode));
  assert.equal(new Set(variants.map(v => v[0].content)).size, 1);
  const inputs = variants.map(v => JSON.parse(v[1].content));
  for (const input of inputs) {
    assert.deepEqual(input.dialogue, [{ speaker: 'Alex', text: 'A' }, { text: 'B' }]);
    assert.deepEqual(input.sceneMs, range);
  }
  assert.deepEqual(inputs.map(v => v.speech.map(r => r[0])), [[], [100, 200], [0, 100, 200, 300]]);
});

test('invalid controls and absent scene speech cannot silently become a different arm', () => {
  assert.throws(() => sceneMessages(lines, rows, range, 'wrong'));
  assert.throws(() => sceneMessages(lines, rows, [1, 1], 'dialogue'));
  for (const mode of ['local', 'episode']) {
    assert.throws(() => sceneMessages(lines, rows, [400, 500], mode));
  }
});

test('generate fresh notes and reject truncated or unusable answers', async () => {
  let count = 0;
  const client = { chat: async () => ({ content: JSON.stringify({ note: String(++count) }) }) };
  const ask = () => sceneNote(client, lines, rows, range, 'local');
  assert.equal((await ask()).note, '1');
  assert.equal((await ask()).note, '2');
  for (const reply of [{ content: '{}' }, { content: '{"note":""}', finish: 'length' },
    { content: JSON.stringify({ note: 'x'.repeat(601) }) }]) {
    client.chat = async () => reply;
    await assert.rejects(ask, /Invalid scene note/);
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { screen, control } = require('../bench/speech-evidence');

test('speech selection sees whole cues without drafts, target or verdicts', async () => {
  const b = control(0, 'FR');
  b.subtitle.events[0].lines = ['I bought', 'six cups.'];
  const selected = await screen({ chat: async messages => {
    const data = JSON.parse(messages.at(-1).content);
    assert.deepEqual(Object.keys(data), ['language', 'rows']);
    assert.equal(data.rows.length, 8);
    assert.deepEqual(data.rows[0], { id: 1, subtitle: 'I bought six cups.', speech: 'I bought eight cups.' });
    return { content: '{"keep":[7,1]}' };
  } }, b);
  assert.deepEqual(selected.byEvent, { 0: 'I bought eight cups.', 6: 'The cat is sleeping.' });
  assert.equal(Object.keys(b.transcript.byEvent).length, 8);
});

test('empty selection is distinct from invalid or missing speech ids', async () => {
  const b = control(1, 'RU');
  delete b.transcript.byEvent[3];
  const trial = content => screen({ chat: async () => ({ content: '{"keep":' + content + '}' }) }, b);
  for (const invalid of ['[4]', '[0]', '[9]', '[1,1]', '["1"]', '{}', 'bad']) {
    await assert.rejects(trial(invalid), /selection/);
  }
  assert.deepEqual(await trial('[]'), { language: 'en', byEvent: {} });
});

test('reversed controls switch evidence sources only for resolvable claims', () => {
  for (const index of [0, 1]) {
    const normal = control(index, 'RU');
    const reversed = control(index, 'FR', true);
    for (let j = 0; j < 8; j++) {
      const i = 6 - 2 * Math.floor(j / 2) + j % 2;
      const swap = j === 4 || j === 6;
      const line = normal.subtitle.events[i].lines[0];
      const speech = normal.transcript.byEvent[i];
      assert.equal(reversed.subtitle.events[j].lines[0], swap ? speech : line);
      assert.equal(reversed.transcript.byEvent[j], swap ? line : speech);
    }
  }
});

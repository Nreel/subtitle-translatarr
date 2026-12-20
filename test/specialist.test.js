'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { translateScene } = require('../bench/specialist');

const cue = { source: 'A', target: 'B', instruction: 'Translate only CURRENT_SOURCE.', text: 'one' };
const reply = (content, finish_reason = 'stop') => ({ choices: [{ finish_reason, message: { content } }] });

test('specialist sends one cue with local rules and only its own bounded history', async () => {
  const requests = [];
  const results = await translateScene([
    { ...cue, rules: ['speaker gender: female'], reference: 'hidden' },
    { ...cue, text: 'two' }, { ...cue, text: 'three' },
  ], async request => {
    requests.push(request);
    return reply('draft' + requests.length);
  }, 1);
  assert.deepEqual(requests[0], {
    messages: [
      { role: 'system', content: 'TASK: Translate A subtitles into B.\nRULES: speaker gender: female.\nSTYLE: neutral.\nTranslate only CURRENT_SOURCE.' },
      { role: 'user', content: '[CURRENT_SOURCE]\none' },
    ], temperature: 0, max_tokens: 256,
  });
  assert.doesNotMatch(requests[2].messages[0].content, /female/);
  assert.equal(requests[2].messages[1].content,
    '[PREVIOUS_SOURCE]\ntwo\n\n[PREVIOUS_TRANSLATION]\ndraft2\n\n[CURRENT_SOURCE]\nthree');
  assert.deepEqual(results.map(r => r.translation), ['draft1', 'draft2', 'draft3']);
});

test('isolated control disables history and invalid replies cannot contaminate later cues', async () => {
  await translateScene([cue, cue], async request => {
    assert.equal(request.messages[1].content, '[CURRENT_SOURCE]\none');
    return reply('ok');
  }, 0);
  for (const bad of [reply(' '), reply('cut', 'length'), reply('[CURRENT_SOURCE]')]) {
    await assert.rejects(translateScene([cue, cue], async () => bad), /cue 1/);
  }
  await assert.rejects(translateScene([cue], null, -1), /history size/);
});

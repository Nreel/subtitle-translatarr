'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { samplingPresetForModel, publicModelPresets, TASK_SAMPLING_PRESETS } = require('../src/core/model-presets');

test('Gemma 4 model ids resolve to Google recommended sampling', () => {
  for (const model of [
    { id: 'gemma-4-26b-a4b-qat-ud-q4_k_xl' },
    { id: 'google/gemma-4-26B-A4B' },
    { name: 'Gemma 4 26B-A4B' },
    'gemma4:26b',
  ]) {
    const preset = samplingPresetForModel(model);
    assert.ok(preset, `expected preset for ${JSON.stringify(model)}`);
    assert.equal(preset.id, 'gemma4');
    assert.equal(preset.temperature, 1);
    assert.equal(preset.topP, 0.95);
    assert.equal(preset.topK, 64);
  }
});

test('public model presets serialize regexes for the browser UI', () => {
  const presets = publicModelPresets();
  const gemma = presets.find((preset) => preset.id === 'gemma4');
  assert.ok(gemma);
  assert.equal(typeof gemma.pattern, 'string');
  assert.equal(gemma.flags, 'i');
  assert.ok(new RegExp(gemma.pattern, gemma.flags).test('gemma-4-26b-a4b-qat-ud-q4_k_xl'));
  assert.equal(gemma.temperature, 1);
  assert.equal(gemma.topP, 0.95);
  assert.equal(gemma.topK, 64);
});

test('translation and context/glossary presets are separate task defaults', () => {
  assert.notEqual(TASK_SAMPLING_PRESETS.translation, TASK_SAMPLING_PRESETS.context);
  assert.equal(TASK_SAMPLING_PRESETS.translation.label, 'Translation preset');
  assert.equal(TASK_SAMPLING_PRESETS.context.label, 'Context/glossary preset');
});

test('other models have no built-in sampling preset', () => {
  assert.equal(samplingPresetForModel({ id: 'gpt-4o-mini' }), null);
  assert.equal(samplingPresetForModel({ id: 'qwen3.5-9b' }), null);
  assert.equal(samplingPresetForModel(null), null);
  assert.equal(samplingPresetForModel(''), null);
});

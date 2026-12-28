'use strict';

/**
 * Model-specific sampling recommendations.
 *
 * Gemma 4 best practices (Google): use the standardized sampling configuration
 * across all use cases: temperature 1.0, top_p 0.95, top_k 64. PolyStrata's
 * model-card defaults have no Gemma 4 entry, so the app supplies these
 * per-request instead of relying on server defaults. Thinking stays off.
 */
const MODEL_SAMPLING_PRESETS = [
  {
    id: 'gemma4',
    label: 'Gemma 4',
    pattern: /gemma[-_ ]?4(?![0-9])/i,
    temperature: 1,
    topP: 0.95,
    topK: 64,
    note: 'Gemma 4 recommended: temperature 1.0, top_p 0.95, top_k 64 (official best practices; thinking off).',
  },
];

// Task defaults used by the preset buttons when the selected model has no
// model-specific recommendation. Context/glossary drafting and translation are
// stored and edited independently in the UI.
const TASK_SAMPLING_PRESETS = {
  translation: {
    id: 'translation',
    label: 'Translation preset',
    temperature: 0.2,
    topP: 0.95,
    topK: null,
    presencePenalty: null,
    frequencyPenalty: null,
    seed: null,
    extraJson: '',
  },
  context: {
    id: 'context',
    label: 'Context/glossary preset',
    temperature: 0.2,
    topP: 0.95,
    topK: null,
    presencePenalty: null,
    frequencyPenalty: null,
    seed: null,
    extraJson: '',
  },
};

function samplingPresetForModel(model) {
  const parts = [];
  if (typeof model === 'string') parts.push(model);
  else if (model && typeof model === 'object') {
    for (const key of ['id', 'name', 'model', 'displayName']) {
      if (typeof model[key] === 'string' && model[key].trim()) parts.push(model[key]);
    }
  }
  const label = parts.join(' ');
  if (!label) return null;
  const preset = MODEL_SAMPLING_PRESETS.find((entry) => entry.pattern.test(label));
  return preset ? { ...preset } : null;
}

function publicModelPresets() {
  return MODEL_SAMPLING_PRESETS.map((preset) => ({
    id: preset.id,
    label: preset.label,
    pattern: preset.pattern.source,
    flags: preset.pattern.flags,
    temperature: preset.temperature,
    topP: preset.topP,
    topK: preset.topK,
    note: preset.note,
  }));
}

module.exports = {
  MODEL_SAMPLING_PRESETS,
  TASK_SAMPLING_PRESETS,
  samplingPresetForModel,
  publicModelPresets,
};

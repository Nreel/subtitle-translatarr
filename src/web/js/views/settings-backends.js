// Settings → Backends (priority-ordered OpenAI-compatible endpoints, test & models).

import { h, clear, makeSelect, parseOptionalNumber, parseOptionalInt, toast } from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import { fieldWrap, checkboxWrap, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';

const TASK_PRESETS = {
  translation: {
    temperature: 0.2,
    topP: 0.95,
    topK: null,
    presencePenalty: null,
    frequencyPenalty: null,
    seed: null,
    extraJson: '',
  },
  context: {
    temperature: 0.2,
    topP: 0.95,
    topK: null,
    presencePenalty: null,
    frequencyPenalty: null,
    seed: null,
    extraJson: '',
  },
};

const DEFAULT_CONTEXT_SAMPLING = {
  temperature: 0.2,
  topP: null,
  topK: null,
  presencePenalty: null,
  frequencyPenalty: null,
  seed: null,
  extraJson: '',
  reasoning: 'off',
};

const CONTEXT_MODE_INFO = 'Choose what the AI model (LLM) sees while translating. Every prompt (default): sends the title brief, characters, glossary and style rules with every request, like repeating the instructions each time; fastest, with no chat history. Conversation: sends the brief first, then includes recent source and translated lines as chat history for continuity; slower and uses more tokens (tokens are how text length is measured for the AI). No context: sends only the subtitle lines being translated — no brief, glossary or history, and glossary checking is turned off.';
const CONTEXT_MODE_HELP = [
  ['system', 'Every prompt', 'Default. The title brief, characters, glossary and style rules are sent with every request, like repeating the instructions each time. No chat history is kept between batches, so this is the fastest option and uses the fewest tokens (tokens measure text length for the AI).'],
  ['window', 'Conversation', 'Starts with the same brief, then includes recent source → translated line pairs (up to "History lines") as chat history so names, formality and tone stay consistent. Resets at scene gaps when that option is on; slower and uses more tokens (text length units for the AI).'],
  ['none', 'No context', 'No title brief, glossary, style rules or history are sent — the model sees only the subtitle lines being translated. Glossary checking is turned off.'],
];
const HISTORY_LINES_INFO = 'How many recent source/translated line pairs are kept as chat history for continuity when Context mode is Conversation. Ignored in Every prompt and No context modes.';
const MAX_LINES_INFO = 'Send up to 8 subtitle lines at a time by default (1–50). Smaller groups can help the model keep track of speakers. The app may send fewer lines to fit the model’s memory.';
const EXTRA_JSON_INFO = 'For advanced, provider-specific options such as min_p or repetition_penalty. Must be a JSON object. These reserved fields cannot be used: model, messages, stream, response_format, max_tokens, max_completion_tokens.';
const SYSTEM_PROMPT_INFO = 'Edit the instructions sent to the AI with translation requests. Supported placeholders: {{source}} = source language name, {{target}} = target language name, {{context}} = generated title brief, characters, glossary, style rules and notes for the file\'s season. When {{context}} is included, the app adds strict rules telling the AI to use character details (gender, relations, role and speaking style) to choose pronouns, gender agreement, forms of address and names, and to use glossary and do-not-translate terms exactly as written. Keep the JSON reply format (a "history"/"lines" user message and a {"1":"..."} reply shape) because the app checks the numbered JSON answers. Leave out the {{context}} placeholder to send no context. Reset restores the built-in prompt; an empty or unchanged value also uses the built-in prompt. For servers that reject JSON response formats, the plain-text fallback keeps its built-in numbered-line format.';
const SYSTEM_PROMPT_HELP = 'Instructions sent to the AI with translation requests. Placeholders: {{source}} (source language), {{target}} (target language), {{context}} (season brief, characters, glossary, style rules and notes). Keeping {{context}} makes the app add strict rules: the AI must use character details (gender, relations, role and speaking style) for pronouns, gender agreement, forms of address and names, and keep glossary and do-not-translate terms exactly as written. Leave out {{context}} to send no context. Keep the JSON-reply instruction; use Reset to restore the built-in prompt.';
const CONTEXT_SYSTEM_PROMPT_HELP = 'Instructions sent to the AI when generating a season/movie context and glossary profile. Placeholders: {{source}} = source language name, {{target}} = target language name, {{metadata}} = instructions on whether title metadata was supplied and how to use it (the metadata itself is sent separately in the user JSON). Keep the JSON-only reply instructions and field names; leave this empty or unchanged to use the built-in prompt.';

const CONTEXT_TOKEN_OPTIONS = [
  { value: '', label: "Model's default (auto)" },
  { value: '4096', label: '4k tokens' },
  { value: '8192', label: '8k tokens' },
  { value: '16384', label: '16k tokens' },
  { value: '32768', label: '32k tokens' },
  { value: '65536', label: '64k tokens' },
  { value: '128000', label: '128k tokens' },
  { value: '200000', label: '200k tokens' },
];

function defaultSystemPrompt() {
  const draft = state.settingsDraft;
  const server = state.settingsServer;
  return (draft && draft.promptDefaults && draft.promptDefaults.systemPrompt)
    || (server && server.promptDefaults && server.promptDefaults.systemPrompt)
    || '';
}

function normalizePromptForCompare(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim();
}

function defaultContextSystemPrompt() {
  const draft = state.settingsDraft;
  const server = state.settingsServer;
  return (draft && draft.promptDefaults && draft.promptDefaults.contextSystemPrompt)
    || (server && server.promptDefaults && server.promptDefaults.contextSystemPrompt)
    || '';
}

function defaultContextSettings() {
  const ctx = state.settingsDraft && state.settingsDraft.context && typeof state.settingsDraft.context === 'object'
    ? state.settingsDraft.context
    : {};
  return {
    temperature: ctx.temperature == null ? 0.2 : ctx.temperature,
    topP: ctx.topP == null ? null : ctx.topP,
    topK: ctx.topK == null ? null : ctx.topK,
    presencePenalty: ctx.presencePenalty == null ? null : ctx.presencePenalty,
    frequencyPenalty: ctx.frequencyPenalty == null ? null : ctx.frequencyPenalty,
    seed: ctx.seed == null ? null : ctx.seed,
    extraJson: typeof ctx.extraJson === 'string' ? ctx.extraJson : '',
    reasoning: ctx.reasoning || 'off',
  };
}

function ensureContextSettings(ui) {
  const b = ui.backend;
  const defaults = defaultContextSettings();
  if (!b.contextSettings || typeof b.contextSettings !== 'object' || Array.isArray(b.contextSettings)) {
    b.contextSettings = Object.assign({}, DEFAULT_CONTEXT_SAMPLING, defaults);
  } else {
    b.contextSettings = Object.assign({}, defaults, b.contextSettings);
  }
  return b.contextSettings;
}

function newBackendUi() {
  return {
    uid: ++state.backendUid,
    activeModelTab: 'translation',
    backend: {
      name: '',
      baseUrl: '',
      model: '',
      hasApiKey: false,
      enabled: true,
      contextMode: 'system',
      historyLines: 12,
      temperature: null,
      topP: null,
      topK: null,
      presencePenalty: null,
      frequencyPenalty: null,
      seed: null,
      extraJson: '',
      systemPrompt: '',
      contextSystemPrompt: '',
      reasoning: 'off',
      contextTokens: null,
      maxLines: 8,
      contextSettings: Object.assign({}, DEFAULT_CONTEXT_SAMPLING, defaultContextSettings()),
    },
    apiKeyInput: '',
    clearKey: false,
    testResult: null,
    models: [],
  };
}

function samplingPayload(source) {
  const value = source && typeof source === 'object' ? source : {};
  return {
    temperature: value.temperature == null ? null : value.temperature,
    topP: value.topP == null ? null : value.topP,
    topK: value.topK == null ? null : value.topK,
    presencePenalty: value.presencePenalty == null ? null : value.presencePenalty,
    frequencyPenalty: value.frequencyPenalty == null ? null : value.frequencyPenalty,
    seed: value.seed == null ? null : value.seed,
    extraJson: value.extraJson ?? '',
    reasoning: value.reasoning || 'off',
  };
}

function backendDraftPayload(ui) {
  const b = ui.backend;
  const payload = {
    name: b.name ?? '',
    baseUrl: b.baseUrl ?? '',
    model: b.model ?? '',
    enabled: b.enabled !== false,
    contextMode: b.contextMode || 'system',
    historyLines: b.historyLines == null ? 12 : b.historyLines,
    temperature: b.temperature == null ? null : b.temperature,
    topP: b.topP == null ? null : b.topP,
    topK: b.topK == null ? null : b.topK,
    presencePenalty: b.presencePenalty == null ? null : b.presencePenalty,
    frequencyPenalty: b.frequencyPenalty == null ? null : b.frequencyPenalty,
    seed: b.seed == null ? null : b.seed,
    extraJson: b.extraJson ?? '',
    systemPrompt: b.systemPrompt ?? '',
    contextSystemPrompt: b.contextSystemPrompt ?? '',
    reasoning: b.reasoning || 'off',
    contextTokens: b.contextTokens == null ? null : b.contextTokens,
    maxLines: b.maxLines == null ? 8 : b.maxLines,
    contextSettings: samplingPayload(b.contextSettings),
  };
  if (b.id) payload.id = b.id;
  if (ui.apiKeyInput) payload.apiKey = ui.apiKeyInput;
  else if (ui.clearKey) payload.apiKey = '';
  return payload;
}

function contextTokenOptions(current) {
  const options = CONTEXT_TOKEN_OPTIONS.slice();
  const currentText = current == null ? '' : String(current);
  if (currentText !== '' && !options.some((option) => option.value === currentText)) {
    options.push({ value: currentText, label: `${currentText} tokens (saved)` });
  }
  return options;
}

function modelPresetFor(model) {
  const label = String(model || '').trim();
  if (!label) return null;
  const serverPresets = state.settingsServer && Array.isArray(state.settingsServer.modelPresets)
    ? state.settingsServer.modelPresets
    : (state.settingsDraft && Array.isArray(state.settingsDraft.modelPresets) ? state.settingsDraft.modelPresets : []);
  for (const preset of serverPresets) {
    if (!preset || typeof preset.pattern !== 'string') continue;
    try {
      const pattern = new RegExp(preset.pattern, preset.flags || '');
      if (pattern.test(label)) return preset;
    } catch {
      // Ignore malformed server presets; they are developer-defined only.
    }
  }
  return null;
}

function setNumberInput(input, value) {
  input.value = value == null ? '' : String(value);
}

function buildSamplingPanel(ui, tab, panelId, tabId, getModelValue) {
  const b = ui.backend;
  const settings = tab === 'translation' ? b : ensureContextSettings(ui);
  const prefix = `backend-${ui.uid}-${tab}`;
  const fieldId = (name) => `${prefix}-${name}`;

  const temperatureInput = h('input', {
    type: 'number', id: fieldId('temperature'), class: 'input', 'data-field': 'temperature',
    min: 0, max: 1, step: '0.01', placeholder: "Model's default",
    value: settings.temperature == null ? '' : settings.temperature,
  });
  const reasoningSelect = makeSelect([
    { value: 'off', label: 'Off — default (fastest)' },
    { value: 'low', label: 'Low — some extra thinking' },
    { value: 'default', label: 'Provider default — let the backend decide' },
  ], settings.reasoning || 'off', { id: fieldId('reasoning'), class: 'input', 'data-field': 'reasoning' });

  const topPInput = h('input', {
    type: 'number', id: fieldId('topP'), class: 'input', 'data-field': 'topP',
    min: 0, max: 1, step: '0.01', placeholder: "Model's default",
    value: settings.topP == null ? '' : settings.topP,
  });
  const topKInput = h('input', {
    type: 'number', id: fieldId('topK'), class: 'input', 'data-field': 'topK',
    min: 0, max: 1000, step: 1, placeholder: "Model's default",
    value: settings.topK == null ? '' : settings.topK,
  });
  const presencePenaltyInput = h('input', {
    type: 'number', id: fieldId('presencePenalty'), class: 'input', 'data-field': 'presencePenalty',
    min: -2, max: 2, step: '0.01', placeholder: "Model's default",
    value: settings.presencePenalty == null ? '' : settings.presencePenalty,
  });
  const frequencyPenaltyInput = h('input', {
    type: 'number', id: fieldId('frequencyPenalty'), class: 'input', 'data-field': 'frequencyPenalty',
    min: -2, max: 2, step: '0.01', placeholder: "Model's default",
    value: settings.frequencyPenalty == null ? '' : settings.frequencyPenalty,
  });
  const seedInput = h('input', {
    type: 'number', id: fieldId('seed'), class: 'input', 'data-field': 'seed',
    min: 0, max: 2147483647, step: 1, placeholder: "Model's default",
    value: settings.seed == null ? '' : settings.seed,
  });
  const extraJsonInput = h('textarea', {
    id: fieldId('extraJson'), class: 'input', 'data-field': 'extraJson',
    rows: 2, maxlength: 4000, spellcheck: 'false',
    placeholder: '{"top_k":40,"min_p":0.05,"repetition_penalty":1.05}',
  });
  extraJsonInput.value = settings.extraJson || '';

  const noteEl = h('span', { class: 'hint', hidden: true });
  const setNote = (text) => {
    noteEl.textContent = text || '';
    noteEl.hidden = !text;
  };

  const applyValues = (values) => {
    const v = values || {};
    setNumberInput(temperatureInput, v.temperature);
    setNumberInput(topPInput, v.topP);
    setNumberInput(topKInput, v.topK);
    setNumberInput(presencePenaltyInput, v.presencePenalty);
    setNumberInput(frequencyPenaltyInput, v.frequencyPenalty);
    setNumberInput(seedInput, v.seed);
    if (v.extraJson !== undefined) extraJsonInput.value = v.extraJson ?? '';
  };

  const presetLabel = tab === 'translation' ? 'Translation preset' : 'Context/glossary preset';
  const applyTaskPreset = () => {
    const preset = modelPresetFor(getModelValue()) || TASK_PRESETS[tab];
    applyValues(preset);
    const modelPreset = modelPresetFor(getModelValue());
    setNote(modelPreset ? modelPreset.note : '');
  };

  const applyModelPreset = () => {
    const preset = modelPresetFor(getModelValue());
    if (!preset) {
      toast('No built-in sampling preset for this model.', 'error');
      return;
    }
    applyValues(preset);
    setNote(preset.note);
  };

  const resetToDefaults = () => {
    applyValues({
      temperature: null, topP: null, topK: null,
      presencePenalty: null, frequencyPenalty: null, seed: null, extraJson: '',
    });
    const preset = modelPresetFor(getModelValue());
    setNote(preset ? preset.note : '');
  };

  const taskPresetBtn = h('button', {
    type: 'button', class: 'btn btn-sm', id: fieldId('taskPreset'), 'data-action': 'task-preset',
  }, presetLabel);
  taskPresetBtn.addEventListener('click', applyTaskPreset);
  const modelPresetBtn = h('button', {
    type: 'button', class: 'btn btn-sm', id: fieldId('modelPreset'), 'data-action': 'model-preset',
  }, 'Apply model preset');
  modelPresetBtn.addEventListener('click', applyModelPreset);
  const resetBtn = h('button', {
    type: 'button', class: 'btn btn-sm', id: fieldId('resetSampling'), 'data-action': 'reset-sampling',
  }, 'Reset to model defaults');
  resetBtn.addEventListener('click', resetToDefaults);

  const panel = h('div', {
    class: 'model-panel',
    id: panelId,
    role: 'tabpanel',
    'aria-labelledby': tabId,
    dataset: { modelPanel: tab },
  },
  h('div', { class: 'form-grid' },
    fieldWrap('Thinking', reasoningSelect, {
      hint: 'When supported, lets the model think before answering. This roughly doubles tokens used per batch (tokens measure text length for the AI) and does not fix missing lines.',
    })),
  h('details', { class: 'sampling-details', open: true },
    h('summary', null, 'Advanced sampling'),
    h('div', { class: 'form-grid sampling-grid' },
      fieldWrap('Temperature', temperatureInput, {
        hint: "How creative or random the wording is, from 0 to 1. Leave blank for the model's default.",
      }),
      fieldWrap('Top P', topPInput, {
        hint: "Limits the model to its most likely word choices. Most people can leave this blank.",
      }),
      fieldWrap('Top K', topKInput, {
        hint: "Limits how many word choices the model considers. Most people can leave this blank; it is removed automatically if your provider does not support it.",
      }),
      fieldWrap('Presence penalty', presencePenaltyInput, {
        hint: "Discourages repeating words that have already appeared. Leave blank for the model's default.",
      }),
      fieldWrap('Frequency penalty', frequencyPenaltyInput, {
        hint: "Discourages repeating the same words too often. Leave blank for the model's default.",
      }),
      fieldWrap('Seed', seedInput, {
        hint: "Makes results repeatable: the same number gives the same output for the same requests. Leave blank for the model's default.",
      }),
      fieldWrap('Extra JSON', extraJsonInput, {
        className: 'span-2',
        info: EXTRA_JSON_INFO,
        hint: 'Advanced: extra options sent with each request as JSON. Only use this if your provider tells you to.',
      })),
    h('div', { class: 'sampling-actions' },
      taskPresetBtn,
      modelPresetBtn,
      resetBtn,
      noteEl,
      h('span', { class: 'hint' },
        "Top K is sent as a provider extra and is removed automatically if the server rejects it. OpenAI's standard API supports temperature, top_p, presence_penalty, frequency_penalty and seed; for other options like min_p and repetition_penalty, use Extra JSON (for example {\"min_p\":0.05,\"repetition_penalty\":1.05})."))));

  if (tab === 'translation') {
    const systemPromptInput = h('textarea', {
      id: fieldId('systemPrompt'), class: 'input system-prompt-input', 'data-field': 'systemPrompt',
      rows: 9, maxlength: 12000, spellcheck: 'false',
    });
    systemPromptInput.value = b.systemPrompt || defaultSystemPrompt();
    const resetPromptBtn = h('button', {
      type: 'button', class: 'btn btn-sm', id: fieldId('systemPromptReset'), 'data-action': 'reset-system-prompt',
    }, 'Reset to default');
    resetPromptBtn.addEventListener('click', () => {
      systemPromptInput.value = defaultSystemPrompt();
    });
    panel.appendChild(h('div', { class: 'system-prompt-block' },
      h('div', { class: 'system-prompt-head' },
        h('label', { for: systemPromptInput.id }, 'System prompt'),
        resetPromptBtn),
      h('p', { class: 'hint system-prompt-help' }, SYSTEM_PROMPT_HELP),
      systemPromptInput,
      h('details', { class: 'system-prompt-info' },
        h('summary', null, 'How to edit the system prompt'),
        h('p', { class: 'hint' }, SYSTEM_PROMPT_INFO))));
  }

  if (tab === 'context') {
    const contextPromptInput = h('textarea', {
      id: fieldId('contextSystemPrompt'), class: 'input system-prompt-input', 'data-field': 'contextSystemPrompt',
      rows: 13, maxlength: 12000, spellcheck: 'false',
    });
    contextPromptInput.value = b.contextSystemPrompt || defaultContextSystemPrompt();
    const resetContextPromptBtn = h('button', {
      type: 'button', class: 'btn btn-sm', id: fieldId('contextSystemPromptReset'), 'data-action': 'reset-context-prompt',
    }, 'Reset to default');
    resetContextPromptBtn.addEventListener('click', () => {
      contextPromptInput.value = defaultContextSystemPrompt();
    });
    panel.appendChild(h('div', { class: 'system-prompt-block' },
      h('div', { class: 'system-prompt-head' },
        h('label', { for: contextPromptInput.id }, 'Context / glossary generation prompt'),
        resetContextPromptBtn),
      h('p', { class: 'hint system-prompt-help' }, CONTEXT_SYSTEM_PROMPT_HELP),
      contextPromptInput,
      h('details', { class: 'system-prompt-info' },
        h('summary', null, 'What corresponds to what in this prompt'),
        h('ul', { class: 'hint' },
          h('li', null, 'The user message sent with this prompt is JSON containing source_language, target_language, lines (a sample of subtitle lines) and optional metadata (title, overview, genres, tags, characters, season/episode info). The {{metadata}} placeholder is replaced with instructions on whether that metadata was supplied and how to use it.'),
          h('li', null, 'The app expects a JSON reply with these keys: synopsis (story summary), genre, tone, setting, characters (array of {source, target, gender, role, relations, speech, notes}; the most important recurring characters, up to 20), glossary (array of {source, target} recurring names/terms, up to 40) and noTranslate (array of terms to keep unchanged).'),
          h('li', null, 'relations and speech must each be ONE plain string, never an object or list; keep each under about 200 characters and keep every field short. The app reads the reply as JSON, so return only the JSON object — no markdown or extra text. Keep the JSON reply format and field names.'),
          h('li', null, 'Reset restores the built-in prompt; an empty or unchanged value also uses the built-in prompt. Placeholders are case-insensitive: {{source}} (source language name), {{target}} (target language name), {{metadata}} (metadata instructions).')))));
  }

  return { panel, applyValues, setNote, taskPresetBtn, modelPresetBtn, resetBtn };
}

function buildModelSettingsTabs(ui, getModelValue) {
  const tabList = h('div', { class: 'model-tabs', role: 'tablist', 'aria-label': 'Model settings scope' });
  const panelsHost = h('div', { class: 'model-panels' });
  const order = ['translation', 'context'];
  const labels = { translation: 'Translation', context: 'Context / glossary' };
  const refs = {};

  const switchTab = (tab) => {
    if (!refs[tab]) return;
    ui.activeModelTab = tab;
    for (const name of order) {
      const active = name === tab;
      refs[name].button.classList.toggle('active', active);
      refs[name].button.setAttribute('aria-selected', active ? 'true' : 'false');
      refs[name].button.tabIndex = active ? 0 : -1;
      refs[name].panel.hidden = !active;
    }
  };

  for (const tab of order) {
    const panelId = `backend-${ui.uid}-panel-${tab}`;
    const tabId = `backend-${ui.uid}-tab-${tab}`;
    const built = buildSamplingPanel(ui, tab, panelId, tabId, getModelValue);
    const button = h('button', {
      type: 'button', class: 'model-tab', role: 'tab', id: tabId,
      'aria-controls': panelId, 'aria-selected': 'false', tabindex: '-1',
    }, labels[tab]);
    button.addEventListener('click', () => switchTab(tab));
    refs[tab] = { button, panel: built.panel, ...built };
    tabList.appendChild(button);
    panelsHost.appendChild(built.panel);
  }

  tabList.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = order.indexOf(ui.activeModelTab || 'translation');
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % order.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + order.length) % order.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = order.length - 1;
    switchTab(order[next]);
    refs[order[next]].button.focus();
  });

  const updateModelNotes = () => {
    const preset = modelPresetFor(getModelValue());
    for (const name of order) refs[name].setNote(preset ? preset.note : '');
  };

  switchTab(ui.activeModelTab || 'translation');
  return {
    node: h('div', { class: 'model-settings' },
      tabList,
      h('p', { class: 'hint model-tabs-hint' }, 'Sampling settings for Translation and Context / glossary are saved separately.'),
      panelsHost),
    updateModelNotes,
  };
}

export function renderBackendsSettings(host, sctx) {
  const refs = state.settingsRefs;
  const draft = ensureDraftShape();
  refs.section = 'backends';
  const backendCheckInput = h('input', {
    type: 'number', id: 'backends-backend-check', class: 'input', min: 5, max: 300, step: 1,
    value: draft.queue?.backendCheckSeconds ?? 60, required: true,
  });
  const cardsHost = h('div', { class: 'backend-cards', id: 'backend-cards' });
  const addBtn = h('button', { type: 'button', class: 'btn', id: 'add-backend-btn' }, 'Add backend');
  addBtn.addEventListener('click', () => {
    collectBackends();
    const ui = newBackendUi();
    state.backendUi.push(ui);
    renderBackendCards();
    const card = cardsHost.querySelector(`[data-uid="${ui.uid}"]`);
    const nameInput = card ? card.querySelector('[data-field="name"]') : null;
    if (nameInput) nameInput.focus();
  });
  refs.backends = { cardsHost, addBtn, backendCheckInput };

  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Backends',
      'OpenAI-compatible backends (AI services or local servers) are tried in priority order. If none can be reached, queued jobs wait instead of failing and start when a backend comes online.'),
    h('div', { class: 'card settings-panel' },
      h('h3', null, 'Backend availability'),
      h('div', { class: 'form-grid' },
        fieldWrap('Backend online check interval (seconds)', backendCheckInput, {
          hint: 'How often backends are checked again while queued jobs are waiting for one to come online, and when idle (5–300 seconds, default 60). New jobs are tried right away.',
        }))),
    cardsHost,
    h('div', { class: 'form-actions' }, addBtn),
    h('div', { class: 'settings-save-row' },
      saveButton('Save backends', () => saveBackendsSettings(sctx)))));
  renderBackendCards();
}

function renderBackendCards() {
  const refs = state.settingsRefs;
  if (!refs || !refs.backends) return;
  const cardsHost = refs.backends.cardsHost;
  clear(cardsHost);
  const list = state.backendUi;
  if (list.length === 0) {
    cardsHost.appendChild(h('div', { class: 'card empty-state' },
      h('p', null, 'No backends yet. Add an OpenAI-compatible server or service by entering its base URL, model and (if needed) API key.')));
    return;
  }

  list.forEach((ui, index) => {
    const b = ui.backend;
    ensureContextSettings(ui);
    const uid = ui.uid;
    const inputId = (name) => `backend-${uid}-${name}`;

    const enabledBox = checkboxWrap(inputId('enabled'), 'Enabled', b.enabled !== false, { 'data-field': 'enabled' });
    const nameInput = h('input', {
      type: 'text', id: inputId('name'), class: 'input', 'data-field': 'name',
      value: b.name || '', placeholder: 'OpenAI-compatible backend',
    });
    const baseUrlInput = h('input', {
      type: 'text', id: inputId('baseUrl'), class: 'input', 'data-field': 'baseUrl',
      value: b.baseUrl || '', placeholder: 'http://localhost:1234/v1', autocomplete: 'off', spellcheck: 'false',
    });
    const keyInput = h('input', {
      type: 'password', id: inputId('apiKey'), class: 'input', 'data-field': 'apiKey',
      value: ui.apiKeyInput || '', autocomplete: 'new-password',
      placeholder: b.hasApiKey ? 'Saved — leave blank to keep' : 'optional',
    });
    const clearKeyBox = checkboxWrap(inputId('clearKey'), 'Clear stored key', ui.clearKey, {
      disabled: !b.hasApiKey, 'data-field': 'clearKey',
    });
    keyInput.addEventListener('input', () => {
      if (keyInput.value) clearKeyBox.input.checked = false;
    });
    clearKeyBox.input.addEventListener('change', () => {
      if (clearKeyBox.input.checked) keyInput.value = '';
    });

    const listId = `backend-models-${uid}`;
    const datalist = h('datalist', { id: listId });
    const fillDatalist = () => {
      clear(datalist);
      for (const model of ui.models || []) {
        const id = typeof model === 'string' ? model : model.id;
        if (id) datalist.appendChild(h('option', { value: id }));
      }
    };
    fillDatalist();
    const modelInput = h('input', {
      type: 'text', id: inputId('model'), class: 'input', 'data-field': 'model',
      value: b.model || '', list: listId, placeholder: 'Model identifier', autocomplete: 'off', spellcheck: 'false',
    });

    const contextModeSelect = makeSelect([
      { value: 'system', label: 'Every prompt (default) — sends the title brief and glossary with each request' },
      { value: 'window', label: 'Conversation — sends the brief, then recent lines as chat history' },
      { value: 'none', label: 'No context — translates each batch on its own (no brief or history)' },
    ], b.contextMode || 'system', { id: inputId('contextMode'), class: 'input', 'data-field': 'contextMode' });
    const historyInput = h('input', {
      type: 'number', id: inputId('historyLines'), class: 'input', 'data-field': 'historyLines',
      min: 0, step: 1, value: b.historyLines ?? 12,
    });
    const contextTokensSelect = makeSelect(
      contextTokenOptions(b.contextTokens),
      b.contextTokens == null ? '' : String(b.contextTokens),
      { id: inputId('contextTokens'), class: 'input', 'data-field': 'contextTokens' },
    );
    const maxLinesInput = h('input', {
      type: 'number', id: inputId('maxLines'), class: 'input', 'data-field': 'maxLines',
      min: 1, max: 50, step: 1, value: b.maxLines ?? 8,
    });

    const modelTabs = buildModelSettingsTabs(ui, () => modelInput.value.trim());
    modelInput.addEventListener('input', () => modelTabs.updateModelNotes());
    modelTabs.updateModelNotes();

    const testResultEl = h('span', { class: 'test-result', role: 'status' });
    const updateTestResult = () => {
      const result = ui.testResult;
      if (!result) {
        testResultEl.className = 'test-result';
        testResultEl.textContent = '';
      } else if (result.pending) {
        testResultEl.className = 'test-result pending';
        testResultEl.textContent = 'Testing…';
      } else if (result.ok) {
        testResultEl.className = 'test-result ok';
        const modelName = result.model || ui.backend.model || 'model';
        const latency = typeof result.latencyMs === 'number' ? ` · ${Math.round(result.latencyMs)} ms` : '';
        const count = Array.isArray(result.models) && result.models.length ? ` · ${result.models.length} model(s)` : '';
        testResultEl.textContent = `OK · ${modelName}${latency}${count}`;
      } else {
        testResultEl.className = 'test-result error';
        testResultEl.textContent = result.error || 'Connection failed';
      }
    };
    updateTestResult();

    const card = h('article', { class: 'card backend-card', dataset: { uid: String(uid) } });
    const testBtn = h('button', { type: 'button', class: 'btn btn-sm', id: inputId('test') }, 'Test');
    testBtn.addEventListener('click', async () => {
      collectBackendCard(card, ui);
      const draft = backendDraftPayload(ui);
      ui.testResult = { pending: true };
      updateTestResult();
      testBtn.disabled = true;
      testBtn.textContent = 'Testing…';
      try {
        const result = await api('/api/backends/test', { method: 'POST', body: { backend: draft } });
        ui.testResult = result && typeof result === 'object' ? result : { ok: false, error: 'Empty response' };
        if (ui.testResult.ok && Array.isArray(ui.testResult.models)) {
          ui.models = ui.testResult.models;
          fillDatalist();
        }
      } catch (err) {
        ui.testResult = { ok: false, error: err.message };
      } finally {
        updateTestResult();
        if (testBtn.isConnected) { testBtn.disabled = false; testBtn.textContent = 'Test'; }
      }
    });

    const upBtn = h('button', {
      type: 'button', class: 'btn btn-sm btn-icon', 'aria-label': 'Move backend up', title: 'Move up',
      disabled: index === 0,
      onclick: () => {
        collectBackends();
        if (index > 0) {
          const tmp = state.backendUi[index - 1];
          state.backendUi[index - 1] = state.backendUi[index];
          state.backendUi[index] = tmp;
          renderBackendCards();
        }
      },
    }, '↑');
    const downBtn = h('button', {
      type: 'button', class: 'btn btn-sm btn-icon', 'aria-label': 'Move backend down', title: 'Move down',
      disabled: index === list.length - 1,
      onclick: () => {
        collectBackends();
        if (index < state.backendUi.length - 1) {
          const tmp = state.backendUi[index + 1];
          state.backendUi[index + 1] = state.backendUi[index];
          state.backendUi[index] = tmp;
          renderBackendCards();
        }
      },
    }, '↓');
    const deleteBtn = h('button', {
      type: 'button', class: 'btn btn-sm btn-danger', 'aria-label': 'Delete backend', title: 'Delete backend',
      onclick: () => {
        collectBackends();
        state.backendUi.splice(index, 1);
        renderBackendCards();
      },
    }, 'Delete');

    appendBackendCardContent(card, {
      index, uid, listLength: list.length, enabledBox, nameInput, baseUrlInput, keyInput, clearKeyBox,
      modelInput, contextModeSelect, historyInput, contextTokensSelect, maxLinesInput,
      modelTabs, datalist, testBtn, testResultEl, upBtn, downBtn, deleteBtn,
    });
    cardsHost.appendChild(card);
  });
}

function appendBackendCardContent(card, parts) {
  appendChildrenSafe(card, [
    h('div', { class: 'backend-head' },
      h('div', { class: 'backend-head-left' },
        h('span', { class: 'priority-badge' }, `Priority ${parts.index + 1}`),
        parts.enabledBox.label),
      h('div', { class: 'actions' }, parts.upBtn, parts.downBtn, parts.deleteBtn)),
    h('div', { class: 'form-grid' },
      fieldWrap('Name', parts.nameInput),
      fieldWrap('Base URL', parts.baseUrlInput, { hint: 'The API address of an OpenAI-compatible server, for example http://localhost:1234/v1.' }),
      fieldWrap('API key', parts.keyInput, { className: 'span-2' }),
      h('div', { class: 'field span-2' }, parts.clearKeyBox.label),
      fieldWrap('Model', parts.modelInput, { hint: 'Click Test to list models or type the model ID. New Gemma 4 connections use the recommended translation preset on first save if Advanced sampling is blank.' })),
    h('div', { class: 'form-grid cols-4' },
      fieldWrap('Context mode', parts.contextModeSelect, { info: CONTEXT_MODE_INFO }),
      fieldWrap('History lines', parts.historyInput, { info: HISTORY_LINES_INFO }),
      fieldWrap('Max lines per request', parts.maxLinesInput, { info: MAX_LINES_INFO }),
      fieldWrap('Context budget', parts.contextTokensSelect, {
        hint: "Model's default uses the model's own limit for how much text it can handle at once. Pick a value to cap request sizes (in tokens, which measure text length for the AI).",
      })),
    h('div', { class: 'context-mode-help' },
      h('div', { class: 'context-mode-help-title' }, 'Context mode options'),
      h('ul', null, CONTEXT_MODE_HELP.map(([name, title, description]) => h('li', null,
        h('strong', null, title),
        ' (', h('code', null, name), ') — ',
        description)))),
    parts.modelTabs.node,
    parts.datalist,
    h('div', { class: 'backend-test-row' }, parts.testBtn, parts.testResultEl),
  ]);
}

function appendChildrenSafe(node, children) {
  for (const child of children) {
    if (child) node.appendChild(child);
  }
}

function collectSamplingPanel(root) {
  const get = (name) => root.querySelector(`[data-field="${name}"]`);
  return samplingPayload({
    temperature: parseOptionalNumber(get('temperature').value),
    topP: parseOptionalNumber(get('topP').value),
    topK: parseOptionalInt(get('topK').value),
    presencePenalty: parseOptionalNumber(get('presencePenalty').value),
    frequencyPenalty: parseOptionalNumber(get('frequencyPenalty').value),
    seed: parseOptionalInt(get('seed').value),
    extraJson: get('extraJson').value,
    reasoning: get('reasoning').value,
  });
}

function collectBackendCard(card, ui) {
  const get = (name) => card.querySelector(`[data-field="${name}"]`);
  const b = ui.backend;
  b.name = get('name').value.trim();
  b.baseUrl = get('baseUrl').value.trim();
  b.model = get('model').value.trim();
  b.enabled = get('enabled').checked;
  b.contextMode = get('contextMode').value;
  const history = parseOptionalInt(get('historyLines').value);
  b.historyLines = history === null ? 12 : history;
  b.contextTokens = parseOptionalInt(get('contextTokens').value);
  const maxLines = parseOptionalInt(get('maxLines').value);
  b.maxLines = maxLines === null ? 8 : maxLines;
  const systemPromptNode = get('systemPrompt');
  if (systemPromptNode) {
    const rawPrompt = systemPromptNode.value;
    b.systemPrompt = normalizePromptForCompare(rawPrompt) === normalizePromptForCompare(defaultSystemPrompt())
      ? ''
      : rawPrompt;
  }
  const contextSystemPromptNode = get('contextSystemPrompt');
  if (contextSystemPromptNode) {
    const rawPrompt = contextSystemPromptNode.value;
    b.contextSystemPrompt = normalizePromptForCompare(rawPrompt) === normalizePromptForCompare(defaultContextSystemPrompt())
      ? ''
      : rawPrompt;
  }

  const translationPanel = card.querySelector('[data-model-panel="translation"]');
  if (translationPanel) {
    Object.assign(b, collectSamplingPanel(translationPanel));
  }
  const contextPanel = card.querySelector('[data-model-panel="context"]');
  if (contextPanel) {
    b.contextSettings = collectSamplingPanel(contextPanel);
  }

  ui.apiKeyInput = get('apiKey').value;
  ui.clearKey = get('clearKey').checked;
}

export function collectBackends() {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'backends' || !refs.backends || !state.settingsDraft) return;
  const draft = ensureDraftShape();
  if (refs.backends.backendCheckInput) {
    const parsed = parseOptionalInt(refs.backends.backendCheckInput.value);
    draft.queue.backendCheckSeconds = parsed === null
      ? 60
      : Math.max(5, Math.min(300, parsed));
  }
  const cards = refs.backends.cardsHost.querySelectorAll('.backend-card[data-uid]');
  for (const card of cards) {
    const uid = Number(card.getAttribute('data-uid'));
    const ui = state.backendUi.find((item) => item.uid === uid);
    if (ui) collectBackendCard(card, ui);
  }
}

async function saveBackendsSettings(sctx) {
  collectBackends();
  const draft = ensureDraftShape();
  const payload = state.backendUi.map((ui) => backendDraftPayload(ui));
  await sctx.saveSettingsPayload({
    backends: payload,
    queue: { backendCheckSeconds: draft.queue.backendCheckSeconds },
  }, 'Backends saved');
}

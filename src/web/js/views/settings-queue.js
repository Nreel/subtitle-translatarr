// Settings → Queue (automatic translation, context generation, concurrency, retry delay).

import { h, parseOptionalInt } from '../dom.js';
import { state } from '../store.js';
import { fieldWrap, checkboxWrap, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';

export function renderQueueSettings(host, sctx) {
  const refs = state.settingsRefs;
  const draft = ensureDraftShape();
  refs.section = 'queue';
  const queue = draft.queue;

  const autoTranslateBox = checkboxWrap(
    'q-auto-translate', 'Automatically queue missing target-language subtitles', queue.autoTranslate === true);
  const autoContextBox = checkboxWrap(
    'q-auto-context', 'Automatically generate context/glossary for titles that need translation', queue.autoContext === true);
  const backendCheckInput = h('input', {
    type: 'number', id: 'q-backend-check', class: 'input', min: 5, max: 300, step: 1,
    value: queue.backendCheckSeconds ?? 10, required: true,
  });
  refs.queue = { autoTranslateBox, autoContextBox, backendCheckInput };

  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Queue', 'Control automatic translation and how the durable queue retries work.'),
    h('div', { class: 'card settings-panel' },
      autoTranslateBox.label,
      autoContextBox.label,
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' },
          h('span', { class: 'field-label' }, 'Concurrency'),
          h('input', {
            type: 'number', id: 'q-concurrency', class: 'input', value: 1, disabled: true,
            'aria-label': 'Concurrency fixed to 1',
          }),
          h('span', { class: 'hint' }, 'Fixed at 1 — LLM requests are processed one at a time.')),
        fieldWrap('Backend online check interval (seconds)', backendCheckInput, {
          hint: 'How often to re-test backends while queued jobs are waiting for one to come online (5–300 s; default 10 s). New jobs are tried immediately.',
        })),
      h('div', { class: 'settings-save-row' }, saveButton('Save queue settings', () => saveQueueSettings(sctx))))));
}

export function collectQueueSettings() {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'queue' || !refs.queue || !state.settingsDraft) return;
  const draft = ensureDraftShape();
  const q = refs.queue;
  const backendCheckSeconds = parseOptionalInt(q.backendCheckInput.value);
  draft.queue.autoTranslate = q.autoTranslateBox.input.checked;
  draft.queue.autoContext = q.autoContextBox.input.checked;
  draft.queue.concurrency = 1;
  draft.queue.backendCheckSeconds = backendCheckSeconds === null
    ? 10
    : Math.max(5, Math.min(300, backendCheckSeconds));
}

async function saveQueueSettings(sctx) {
  collectQueueSettings();
  const draft = ensureDraftShape();
  await sctx.saveSettingsPayload({ queue: {
    autoTranslate: Boolean(draft.queue.autoTranslate),
    autoContext: Boolean(draft.queue.autoContext),
    concurrency: 1,
    backendCheckSeconds: draft.queue.backendCheckSeconds,
  } }, 'Queue settings saved');
}

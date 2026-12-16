// Settings → Queue (automatic translation, context generation, concurrency).

import { h } from '../dom.js';
import { state } from '../store.js';
import { checkboxWrap, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';

export function renderQueueSettings(host, sctx) {
  const refs = state.settingsRefs;
  const draft = ensureDraftShape();
  refs.section = 'queue';
  const queue = draft.queue;

  const autoContextBox = checkboxWrap(
    'q-auto-context', 'Automatically generate context/glossary for titles that need translation', queue.autoContext === true);
  refs.queue = { autoContextBox };

  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Queue', 'Automatic translation queueing follows the Library monitor mode (Settings → Connections). Auto context/glossary generation remains its own toggle and also respects monitored items. Concurrency is fixed at 1; backend availability checks are configured on the Backends tab.'),
    h('div', { class: 'card settings-panel' },
      autoContextBox.label,
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' },
          h('span', { class: 'field-label' }, 'Concurrency'),
          h('input', {
            type: 'number', id: 'q-concurrency', class: 'input', value: 1, disabled: true,
            'aria-label': 'Concurrency fixed to 1',
          }),
          h('span', { class: 'hint' }, 'Fixed at 1 — LLM requests are processed one at a time.'))),
      h('div', { class: 'settings-save-row' }, saveButton('Save queue settings', () => saveQueueSettings(sctx))))));
}

export function collectQueueSettings() {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'queue' || !refs.queue || !state.settingsDraft) return;
  const draft = ensureDraftShape();
  const q = refs.queue;
  draft.queue.autoContext = q.autoContextBox.input.checked;
  draft.queue.concurrency = 1;
}

async function saveQueueSettings(sctx) {
  collectQueueSettings();
  const draft = ensureDraftShape();
  await sctx.saveSettingsPayload({ queue: {
    autoContext: Boolean(draft.queue.autoContext),
    concurrency: 1,
  } }, 'Queue settings saved');
}

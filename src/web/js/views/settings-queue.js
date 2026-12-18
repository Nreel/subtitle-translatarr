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
    sectionHead('Queue', 'Which titles are queued for automatic translation is controlled by the Library monitor mode on the Connections tab. Automatically generating context/glossary (background notes and a list of names and terms) has its own switch here and also only covers monitored items. Concurrency is always 1. To connect or test your AI services, go to the Backends tab.'),
    h('div', { class: 'card settings-panel' },
      autoContextBox.label,
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' },
          h('span', { class: 'field-label' }, 'Concurrency'),
          h('input', {
            type: 'number', id: 'q-concurrency', class: 'input', value: 1, disabled: true,
            'aria-label': 'Concurrency fixed to 1',
          }),
          h('span', { class: 'hint' }, 'Always 1. Translation requests are handled one at a time.'))),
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

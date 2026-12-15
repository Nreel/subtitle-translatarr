// Settings → Status bar (duration of transient event/notification rows).

import { h, parseOptionalInt, toast } from '../dom.js';
import { state } from '../store.js';
import { fieldWrap, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';

export function renderStatusBarSettings(host, sctx) {
  const refs = state.settingsRefs;
  const draft = ensureDraftShape();
  refs.section = 'statusbar';
  const noticeSecondsInput = h('input', {
    type: 'number', id: 'sb-notification-seconds', class: 'input', min: 1, max: 300, step: 1,
    value: draft.statusBar?.notificationSeconds ?? 10, required: true,
  });
  refs.statusBar = { noticeSecondsInput };

  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Status bar', 'Choose how long recent event and notification rows stay visible in the status bar.'),
    h('div', { class: 'card settings-panel' },
      h('div', { class: 'form-grid' },
        fieldWrap('Notification display duration (seconds)', noticeSecondsInput, {
          hint: 'Applies to recent webhook, integration, queue, warning, and action notifications (1–300 s; default 10 s). Each notification shows a shrinking countdown bar and remaining seconds; bursts queue so none are dropped. Persistent progress rows are not affected.',
        })),
      h('div', { class: 'settings-save-row' }, saveButton('Save status bar settings', () => saveStatusBarSettings(sctx))))));
}

export function collectStatusBarSettings() {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'statusbar' || !refs.statusBar || !state.settingsDraft) return;
  const draft = ensureDraftShape();
  const parsed = parseOptionalInt(refs.statusBar.noticeSecondsInput.value);
  draft.statusBar.notificationSeconds = parsed === null
    ? 10
    : Math.max(1, Math.min(300, parsed));
}

async function saveStatusBarSettings(sctx) {
  collectStatusBarSettings();
  const draft = ensureDraftShape();
  const seconds = draft.statusBar.notificationSeconds;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
    toast('Notification display duration must be between 1 and 300 seconds.', 'error');
    return;
  }
  await sctx.saveSettingsPayload({
    statusBar: { notificationSeconds: seconds },
  }, 'Status bar settings saved');
}

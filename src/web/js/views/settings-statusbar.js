// Settings → Status bar (duration of transient event/notification rows and row visibility filters).

import { h, parseOptionalInt, toast } from '../dom.js';
import { state } from '../store.js';
import { fieldWrap, checkboxWrap, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';

const SHOW_OPTIONS = [
  ['jobs', 'Active job & recovery progress'],
  ['scans', 'Disk scans'],
  ['status', 'Waiting / queued / idle status'],
  ['webhooks', 'Webhook events'],
  ['integrations', 'Integration events'],
  ['queue', 'Queue events'],
  ['notifications', 'App notifications'],
];

export function renderStatusBarSettings(host, sctx) {
  const refs = state.settingsRefs;
  const draft = ensureDraftShape();
  refs.section = 'statusbar';
  const noticeSecondsInput = h('input', {
    type: 'number', id: 'sb-notification-seconds', class: 'input', min: 1, max: 300, step: 1,
    value: draft.statusBar?.notificationSeconds ?? 10, required: true,
  });
  const show = draft.statusBar?.show || {};
  const showBoxes = {};
  const showLabels = SHOW_OPTIONS.map(([key, label]) => {
    const box = checkboxWrap(`sb-show-${key}`, label, show[key] !== false);
    showBoxes[key] = box;
    return box.label;
  });
  refs.statusBar = { noticeSecondsInput, showBoxes };

  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Status bar', 'Choose how long recent event and notification rows stay visible in the status bar, and filter which notification rows appear. Persistent rows are all shown by default.'),
    h('div', { class: 'card settings-panel' },
      h('div', { class: 'form-grid' },
        fieldWrap('Notification display duration (seconds)', noticeSecondsInput, {
          hint: 'Applies to recent webhook, integration, queue, warning, and action notifications (1–300 s; default 10 s). Each notification shows a shrinking countdown bar and remaining seconds; bursts queue so none are dropped. Persistent progress rows are not affected.',
        })),
      h('div', { class: 'field' },
        h('span', { class: 'field-label' }, 'Show in status bar'),
        h('div', { class: 'checkbox-column' }, showLabels),
        h('span', { class: 'hint' }, 'Uncheck a row type to hide those transient notifications from the status bar. Persistent status and progress rows are shown by default.')),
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
  for (const [key] of SHOW_OPTIONS) {
    const box = refs.statusBar.showBoxes?.[key];
    if (box) draft.statusBar.show[key] = Boolean(box.input.checked);
  }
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
    statusBar: {
      notificationSeconds: seconds,
      show: { ...draft.statusBar.show },
    },
  }, 'Status bar settings saved');
}

// Shared form helpers and draft normalization for settings sections.

import { h, toast } from './dom.js';
import { state } from './store.js';

function positionTip({ currentTarget: badge }) {
  const left = badge.getBoundingClientRect().left + badge.clientLeft;
  const width = document.documentElement.clientWidth;
  const tipWidth = Math.min(300, width * 0.78);
  const x = Math.max(8, Math.min(left - 6, width - tipWidth - 8));
  badge.style.setProperty('--tip-left', (x - left) + 'px');
}

export function infoBadge(text) {
  const tip = String(text || '').trim();
  if (!tip) return null;
  return h('span', {
    class: 'info-badge',
    onpointerenter: positionTip,
    onfocus: positionTip,
    tabindex: '0',
    role: 'note',
    'aria-label': tip,
    'data-tip': tip,
  }, '?');
}

export function fieldWrap(labelText, control, opts) {
  const options = opts || {};
  const wrap = h('div', { class: `field ${options.className || ''}`.trim() });
  const labelNode = control.id
    ? h('label', { for: control.id }, labelText)
    : h('span', { class: 'field-label' }, labelText);
  if (options.info) {
    wrap.appendChild(h('div', { class: 'field-label-row' }, labelNode, infoBadge(options.info)));
  } else {
    wrap.appendChild(labelNode);
  }
  wrap.appendChild(control);
  if (options.hint) wrap.appendChild(h('span', { class: 'hint' }, options.hint));
  return wrap;
}

export function checkboxWrap(id, labelText, checked, attrs) {
  const input = h('input', Object.assign({ type: 'checkbox', id, checked: Boolean(checked) }, attrs || {}));
  const label = h('label', { class: 'checkbox', for: id }, input, h('span', null, labelText));
  return { input, label };
}

export function sectionHead(title, description) {
  return h('div', { class: 'settings-head' },
    h('h2', null, title),
    description ? h('p', null, description) : null);
}

export function saveButton(label, action) {
  const btn = h('button', { type: 'button', class: 'btn btn-primary' }, label);
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      await action();
    } catch (err) {
      toast(err.message || 'Could not save settings.', 'error');
    } finally {
      if (btn.isConnected) { btn.disabled = false; btn.textContent = label; }
    }
  });
  return btn;
}

export function ensureDraftShape() {
  const draft = state.settingsDraft;
  if (!draft) return null;
  if (!draft.languageProfile) draft.languageProfile = { targetLang: null, sourceLanguages: [], preferDialogue: true, trackPreference: 'standard', sourceLangMode: 'tag', untaggedSubtitleMode: 'guess', sourceLangLlmConfirm: false, sourceLangLlmPrompt: '', verifyTargetSubtitles: false, verifyTargetScope: 'monitored' };
  draft.languageProfile.audioMismatch ||= 'analyze';
  draft.languageProfile.audioOffline ||= 'text';
  if (!Array.isArray(draft.languageProfile.sourceLanguages)) draft.languageProfile.sourceLanguages = [];
  if (!draft.languageProfile.trackPreference) {
    draft.languageProfile.trackPreference = draft.languageProfile.preferDialogue === false ? 'first' : 'standard';
  }
  if (!['tag', 'guess'].includes(draft.languageProfile.sourceLangMode)) {
    draft.languageProfile.sourceLangMode = 'tag';
  }
  if (!['guess', 'skip'].includes(draft.languageProfile.untaggedSubtitleMode)) {
    draft.languageProfile.untaggedSubtitleMode = 'guess';
  }
  if (typeof draft.languageProfile.sourceLangLlmConfirm !== 'boolean') draft.languageProfile.sourceLangLlmConfirm = false;
  if (typeof draft.languageProfile.sourceLangLlmPrompt !== 'string') draft.languageProfile.sourceLangLlmPrompt = '';
  if (typeof draft.languageProfile.verifyTargetSubtitles !== 'boolean') draft.languageProfile.verifyTargetSubtitles = false;
  if (!['monitored', 'all'].includes(draft.languageProfile.verifyTargetScope)) {
    draft.languageProfile.verifyTargetScope = 'monitored';
  }
  if (!draft.output) draft.output = { format: 'ass' };
  if (!draft.preview || typeof draft.preview !== 'object') draft.preview = { lines: 100 };
  if (!Number.isFinite(Number(draft.preview.lines))) draft.preview.lines = 100;
  if (!draft.statusBar || typeof draft.statusBar !== 'object') draft.statusBar = { notificationSeconds: 10 };
  if (!Number.isFinite(Number(draft.statusBar.notificationSeconds))) draft.statusBar.notificationSeconds = 10;
  if (!draft.statusBar.show || typeof draft.statusBar.show !== 'object') draft.statusBar.show = {};
  for (const key of ['jobs', 'scans', 'status', 'webhooks', 'integrations', 'queue', 'notifications']) {
    if (typeof draft.statusBar.show[key] !== 'boolean') draft.statusBar.show[key] = true;
  }
  if (!draft.queue || typeof draft.queue !== 'object') {
    draft.queue = { autoContext: false, concurrency: 1, backendCheckSeconds: 60 };
  }
  if (typeof draft.queue.autoContext !== 'boolean') draft.queue.autoContext = false;
  if (draft.queue.concurrency === undefined || draft.queue.concurrency === null) draft.queue.concurrency = 1;
  if (draft.queue.backendCheckSeconds === undefined || draft.queue.backendCheckSeconds === null) {
    draft.queue.backendCheckSeconds = 60;
  } else {
    const backendCheckSeconds = Number(draft.queue.backendCheckSeconds);
    draft.queue.backendCheckSeconds = Number.isFinite(backendCheckSeconds)
      ? Math.max(5, Math.min(300, Math.round(backendCheckSeconds)))
      : 60;
  }
  if (!draft.context || typeof draft.context !== 'object') {
    draft.context = {
      temperature: 0.2, topP: null, topK: null, presencePenalty: null,
      frequencyPenalty: null, seed: null, extraJson: '', reasoning: 'off',
    };
  }
  if (!draft.metadata) draft.metadata = { providers: [], availableProviders: [], health: {}, checkIntervalSeconds: 300 };
  if (!Array.isArray(draft.metadata.providers)) draft.metadata.providers = [];
  if (!Array.isArray(draft.metadata.availableProviders)) draft.metadata.availableProviders = [];
  if (!draft.metadata.health || typeof draft.metadata.health !== 'object') draft.metadata.health = {};
  if (draft.metadata.checkIntervalSeconds === undefined || draft.metadata.checkIntervalSeconds === null) {
    draft.metadata.checkIntervalSeconds = 300;
  }
  if (!draft.arr) draft.arr = { pathMappings: [], webhooks: {}, health: {}, checkIntervalSeconds: 120 };
  if (!Array.isArray(draft.arr.pathMappings)) draft.arr.pathMappings = [];
  if (!draft.arr.webhooks) draft.arr.webhooks = {};
  if (!draft.arr.health || typeof draft.arr.health !== 'object') draft.arr.health = {};
  if (draft.arr.checkIntervalSeconds === undefined || draft.arr.checkIntervalSeconds === null) {
    draft.arr.checkIntervalSeconds = 120;
  }
  for (const source of ['sonarr', 'radarr', 'bazarr']) {
    if (!draft.arr[source] || typeof draft.arr[source] !== 'object') {
      draft.arr[source] = { url: null, hasApiKey: false };
    }
    if (draft.arr[source].url === undefined) draft.arr[source].url = null;
    if (draft.arr[source].hasApiKey === undefined) draft.arr[source].hasApiKey = false;
  }
  if (!draft.library || typeof draft.library !== 'object') draft.library = { monitorMode: 'monitored' };
  if (!['monitored', 'all', 'none'].includes(draft.library.monitorMode)) {
    draft.library.monitorMode = 'monitored';
  }
  if (!Array.isArray(draft.languages)) draft.languages = [];
  return draft;
}

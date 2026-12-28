// Settings page shell: section tabs, draft lifecycle, loading and saving.

import { h, clear, toast, deepClone } from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import { renderAudioSettings, collectAudioSettings, updateAudioHealth } from './settings-audio.js';
import { renderLanguageSettings, collectLanguageProfile, resetLanguageProfileNotice } from './settings-profile.js';
import { renderBackendsSettings, collectBackends } from './settings-backends.js';
import { renderQueueSettings, collectQueueSettings } from './settings-queue.js';
import { renderMetadataSettings, collectMetadataSettings, updateMetadataHealth } from './settings-metadata.js';
import { renderConnectionsSettings, collectConnections, updateConnectionsEvents, updateConnectionsHealth } from './settings-connections.js';
import { renderStatusBarSettings, collectStatusBarSettings } from './settings-statusbar.js';
import { renderAccountSettings } from './settings-account.js';
import { createSettingsSearch } from '../settings-search.js';

const SETTINGS_TABS = [
  ['language', 'Language profile'],
  ['backends', 'Backends'],
  ['audio', 'Audio analysis'],
  ['queue', 'Queue'],
  ['metadata', 'Metadata'],
  ['connections', 'Connections'],
  ['statusbar', 'Status bar'],
  ['account', 'Account'],
];

let settingsLoadId = 0;

export function resetSettingsState() {
  settingsLoadId += 1;
  resetLanguageProfileNotice();
  state.settingsServer = null;
  state.settingsDraft = null;
  state.settingsTab = 'language';
  state.settingsRefs = null;
  state.settingsTabButtons = {};
  state.backendUi = [];
  state.backendUid = 0;
  state.metadataCreds = {};
}

function setSettingsFromServer(settings, resetDraft) {
  state.settingsServer = settings;
  if (!resetDraft) return;
  state.settingsDraft = deepClone(settings);
  state.metadataCreds = {};
  state.backendUid = 0;
  state.backendUi = (Array.isArray(settings.backends) ? settings.backends : []).map((backend) => ({
    uid: ++state.backendUid,
    backend: deepClone(backend),
    apiKeyInput: '',
    clearKey: false,
    testResult: null,
    models: [],
  }));
}

async function loadSettings() {
  const data = await api('/api/settings');
  setSettingsFromServer(data, true);
}

async function saveSettingsPayload(payload, successMessage) {
  const result = await api('/api/settings', { method: 'PUT', body: payload });
  if (result && result.settings) setSettingsFromServer(result.settings, true);
  else await loadSettings();
  if (state.overview && result && result.settings && result.settings.statusBar) {
    state.overview.statusBar = { ...result.settings.statusBar };
  }
  toast(successMessage || 'Settings saved', 'success');
  if (state.activeView && state.activeView.type === 'settings') renderSettingsTab();
}

function updateSettingsTabButtons() {
  for (const [id, btn] of Object.entries(state.settingsTabButtons)) {
    const active = id === state.settingsTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
  }
}

function collectCurrentSettingsTab() {
  const refs = state.settingsRefs;
  if (!refs || !refs.section || !state.settingsDraft) return;
  if (refs.section === 'language') collectLanguageProfile();
  else if (refs.section === 'audio') collectAudioSettings();
  else if (refs.section === 'backends') collectBackends();
  else if (refs.section === 'queue') collectQueueSettings();
  else if (refs.section === 'metadata') collectMetadataSettings();
  else if (refs.section === 'connections') collectConnections();
  else if (refs.section === 'statusbar') collectStatusBarSettings();
}

function switchSettingsTab(tab) {
  if (tab === state.settingsTab) return;
  collectCurrentSettingsTab();
  state.settingsTab = tab;
  updateSettingsTabButtons();
  renderSettingsTab();
}

function renderSettingsTab() {
  const refs = state.settingsRefs;
  if (!refs || !refs.contentHost) return;
  const host = refs.contentHost;
  clear(host);
  refs.section = null;
  updateSettingsTabButtons();
  const sctx = { saveSettingsPayload, renderSettingsTab };
  switch (state.settingsTab) {
    case 'language': renderLanguageSettings(host, sctx); break;
    case 'audio': renderAudioSettings(host, sctx); break;
    case 'backends': renderBackendsSettings(host, sctx); break;
    case 'queue': renderQueueSettings(host, sctx); break;
    case 'metadata': renderMetadataSettings(host, sctx); break;
    case 'connections': renderConnectionsSettings(host, sctx); break;
    case 'statusbar': renderStatusBarSettings(host, sctx); break;
    case 'account': renderAccountSettings(host); break;
    default: renderLanguageSettings(host, sctx);
  }
}

function navigateToSetting(entry) {
  if (!entry) return;
  if (entry.section && entry.section !== state.settingsTab) switchSettingsTab(entry.section);
  if (entry.modelTab && entry.backendUid != null) {
    const tabButton = document.getElementById(`backend-${entry.backendUid}-tab-${entry.modelTab}`);
    if (tabButton) tabButton.click();
  }
  const target = entry.selector ? document.querySelector(entry.selector) : null;
  if (!target) return;
  const container = target.closest('.field, .checkbox, .webhook-row, .provider-head, .arr-api-card, .mapping-row')
    || target.closest('.card')
    || target;
  document.querySelectorAll('.setting-search-hit').forEach((node) => node.classList.remove('setting-search-hit'));
  container.classList.add('setting-search-hit');
  container.scrollIntoView({ block: 'center', behavior: 'smooth' });
  if (typeof target.focus === 'function' && !target.disabled) {
    try { target.focus({ preventScroll: true }); } catch { target.focus(); }
  }
  setTimeout(() => {
    if (container.isConnected) container.classList.remove('setting-search-hit');
  }, 2400);
}

function onSettingsOverview() {
  if (!state.activeView || state.activeView.type !== 'settings') return;
  if (state.settingsTab === 'audio') updateAudioHealth(state.overview?.audioHealth);
  if (state.settingsTab === 'metadata') {
    updateMetadataHealth(state.overview && state.overview.metadataHealth);
  }
  if (state.settingsTab === 'connections') {
    updateConnectionsHealth(state.overview && state.overview.arrHealth);
    updateConnectionsEvents();
  }
}

export function renderSettingsView() {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  resetLanguageProfileNotice();
  clear(viewEl);
  const loadId = ++settingsLoadId;
  const tabsBar = h('div', { class: 'settings-tabs', role: 'tablist', 'aria-label': 'Settings sections' });
  const contentHost = h('div', { class: 'settings-content', role: 'tabpanel', id: 'settings-panel' });
  const buttons = {};
  for (const [id, label] of SETTINGS_TABS) {
    const btn = h('button', {
      type: 'button', class: 'settings-tab', role: 'tab', id: `settings-tab-${id}`,
      'aria-controls': 'settings-panel',
      onclick: () => switchSettingsTab(id),
    }, label);
    buttons[id] = btn;
    tabsBar.appendChild(btn);
  }
  tabsBar.addEventListener('keydown', (event) => {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const currentIndex = SETTINGS_TABS.findIndex(([id]) => id === state.settingsTab);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % SETTINGS_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = SETTINGS_TABS.length - 1;
    const nextId = SETTINGS_TABS[nextIndex][0];
    switchSettingsTab(nextId);
    const nextBtn = state.settingsTabButtons[nextId];
    if (nextBtn) nextBtn.focus();
  });

  const search = createSettingsSearch({ onNavigate: navigateToSetting, prepare: collectCurrentSettingsTab });
  viewEl.appendChild(h('div', { class: 'page settings-page' },
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, 'Settings'),
        h('p', { class: 'subtitle' }, 'Configure languages, translation backends, queue behavior, metadata, webhooks, and your account.'))),
    search.node,
    tabsBar,
    contentHost));

  state.settingsTabButtons = buttons;
  state.settingsRefs = { contentHost, section: null, tabsBar };
  state.activeView = { type: 'settings', onOverview: onSettingsOverview };
  document.title = 'Settings · subtitle-translatarr';
  updateSettingsTabButtons();
  clear(contentHost);
  contentHost.appendChild(h('div', { class: 'card loading-card' }, 'Loading settings…'));
  window.scrollTo(0, 0);

  (async () => {
    try {
      await loadSettings();
    } catch (err) {
      if (err.status === 401) return;
      if (state.activeView && state.activeView.type === 'settings' && loadId === settingsLoadId) {
        clear(contentHost);
        contentHost.appendChild(h('div', { class: 'card empty-state' },
          h('h2', null, 'Could not load settings'),
          h('p', { class: 'form-error' }, err.message || 'Unknown error'),
          h('button', { type: 'button', class: 'btn', onclick: () => renderSettingsView() }, 'Retry')));
      }
      return;
    }
    if (!state.activeView || state.activeView.type !== 'settings' || loadId !== settingsLoadId) return;
    renderSettingsTab();
  })();
}

// Settings → Metadata (provider selection, write-only credentials, availability).

import { h, badge, toast } from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import { fieldWrap, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';
import { availabilityBadge, availabilityStatus, applyAvailabilitySlot, probeFeedback } from '../availability-ui.js';

export function renderMetadataSettings(host, sctx) {
  const refs = state.settingsRefs;
  const draft = ensureDraftShape();
  refs.section = 'metadata';
  const providers = draft.metadata.availableProviders;
  const selected = new Set(draft.metadata.providers);
  const entries = [];
  const healthSlots = new Map();
  const health = draft.metadata.health || {};
  refs.metadata = { entries, healthSlots, intervalInput: null };

  const intervalInput = h('input', {
    type: 'number', class: 'input', id: 'meta-check-interval',
    min: '0', max: '86400', step: '60',
    value: String(draft.metadata.checkIntervalSeconds ?? 300),
  });
  refs.metadata.intervalInput = intervalInput;
  const intervalCard = h('div', { class: 'card settings-panel' },
    h('h3', null, 'Source availability'),
    fieldWrap('Check interval (seconds)', intervalInput, {
      hint: 'How often the app checks in the background that your selected metadata services still respond. Default 300 (5 min). 0 turns off background checks. Values below 60 are raised to 60, and values above 86400 are lowered to 86400. Manual Test can be used once every 5 seconds per service.',
    }));

  const listHost = h('div', { class: 'form-section' });
  if (!providers || providers.length === 0) {
    listHost.appendChild(h('div', { class: 'card empty-state' },
      h('p', null, 'No metadata services are available in this version.')));
  } else {
    for (const provider of providers) {
      const cb = h('input', {
        type: 'checkbox', id: `meta-provider-${provider.id}`, checked: selected.has(provider.id),
      });
      const credInputs = new Map();
      const credFields = Array.isArray(provider.credentialFields) ? provider.credentialFields : [];

      const credGrid = h('div', { class: 'form-grid' });
      for (const fieldDef of credFields) {
        const input = h('input', {
          type: fieldDef.type === 'password' ? 'password' : 'text',
          id: `meta-cred-${provider.id}-${fieldDef.key}`, class: 'input',
          value: (state.metadataCreds[provider.id] && state.metadataCreds[provider.id][fieldDef.key]) || '',
          placeholder: fieldDef.placeholder || '', autocomplete: 'off',
          'data-provider': provider.id, 'data-field': fieldDef.key,
        });
        credInputs.set(fieldDef.key, input);
        credGrid.appendChild(fieldWrap(fieldDef.label || fieldDef.key, input, {
          hint: fieldDef.required ? 'Required' : '',
        }));
      }

      const initialHealth = health[provider.id] || null;
      const badgeHost = h('span', { class: 'availability-slot' });
      badgeHost.appendChild(availabilityBadge(initialHealth, 'Available'));
      const statusEl = h('span', { class: 'hint availability-status', role: 'status' },
        availabilityStatus(initialHealth, 'Available'));
      const slot = { badgeHost, statusEl };
      healthSlots.set(provider.id, slot);

      const testState = h('span', { class: 'test-result', role: 'status' });
      const testBtn = h('button', {
        type: 'button', class: 'btn btn-sm', id: `meta-test-${provider.id}`,
      }, 'Test');
      testBtn.addEventListener('click', async () => {
        if (testBtn.disabled) return;
        const override = {};
        for (const [key, input] of credInputs.entries()) {
          if (input.value.trim()) override[key] = input.value.trim();
        }
        testBtn.disabled = true;
        testBtn.textContent = 'Testing…';
        testState.className = 'test-result pending';
        testState.textContent = 'Testing…';
        try {
          const result = await api('/api/metadata/test', {
            method: 'POST',
            body: { providerId: provider.id, credentials: override },
          });
          const feedback = probeFeedback(result, 'Available');
          testState.className = `test-result ${feedback.ok ? 'ok' : (feedback.throttled ? 'pending' : 'error')}`;
          testState.textContent = feedback.text;
          if (!result.throttled) {
            draft.metadata.health = draft.metadata.health || {};
            draft.metadata.health[provider.id] = result;
            applyAvailabilitySlot(slot, result, 'Available');
          }
          if (result.throttled) toast(feedback.text, 'info');
          else toast(`${provider.name || provider.id}: ${feedback.text}`, feedback.ok ? 'success' : 'error');
        } catch (err) {
          testState.className = 'test-result error';
          testState.textContent = err.message || 'Test failed';
          toast(`${provider.name || provider.id}: ${err.message || 'Test failed'}`, 'error');
        } finally {
          if (testBtn.isConnected) { testBtn.disabled = false; testBtn.textContent = 'Test'; }
        }
      });

      const card = h('article', { class: 'card provider-card' },
        h('div', { class: 'provider-head' },
          cb,
          h('label', { class: 'provider-name', for: `meta-provider-${provider.id}` }, provider.name || provider.id),
          h('div', { class: 'provider-badges' },
            badge(provider.configured ? 'Configured' : 'Not configured', provider.configured ? 'badge-success' : 'badge-muted'),
            badgeHost)),
        provider.description ? h('p', { class: 'provider-desc' }, provider.description) : null,
        Array.isArray(provider.specialties) && provider.specialties.length
          ? h('div', { class: 'chips' }, provider.specialties.map((item) => badge(item, 'badge-muted')))
          : null,
        credFields.length ? credGrid : null,
        h('div', { class: 'backend-test-row provider-actions' }, testBtn, testState),
        statusEl);
      entries.push({ providerId: provider.id, providerName: provider.name || provider.id, checkbox: cb, inputs: credInputs, slot });
      listHost.appendChild(card);
    }
  }

  refs.metadata.entries = entries;
  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Metadata', 'Choose which metadata services (such as AniList, TMDB, and TVmaze) supply extra details like summaries, genres, and cast. The app uses these details as context (background information) for translations. Saved API keys and passwords are never shown again; they are only sent when you type a new value. Test uses what you typed above, even before saving, or the saved values if the fields are blank.'),
    intervalCard,
    listHost,
    h('div', { class: 'settings-save-row' }, saveButton('Save metadata settings', () => saveMetadataSettings(sctx)))));
}

export function collectMetadataSettings() {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'metadata' || !refs.metadata || !state.settingsDraft) return {};
  const draft = ensureDraftShape();
  const selected = [];
  const credentials = {};
  for (const entry of refs.metadata.entries) {
    if (entry.checkbox.checked) selected.push(entry.providerId);
    const providerCreds = {};
    for (const [key, input] of entry.inputs.entries()) {
      const value = input.value;
      if (value.trim()) providerCreds[key] = value;
    }
    if (Object.keys(providerCreds).length) {
      credentials[entry.providerId] = providerCreds;
      state.metadataCreds[entry.providerId] = Object.assign({}, providerCreds);
    } else {
      delete state.metadataCreds[entry.providerId];
    }
  }
  draft.metadata.providers = selected;
  if (refs.metadata.intervalInput) {
    const raw = refs.metadata.intervalInput.value.trim();
    draft.metadata.checkIntervalSeconds = raw === '' ? 300 : Number(raw);
  }
  return credentials;
}

export function updateMetadataHealth(health) {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'metadata' || !refs.metadata || !refs.metadata.healthSlots) return;
  if (!health || typeof health !== 'object') return;
  for (const [providerId, slot] of refs.metadata.healthSlots.entries()) {
    applyAvailabilitySlot(slot, health[providerId] || null, 'Available');
  }
}

async function saveMetadataSettings(sctx) {
  const credentials = collectMetadataSettings();
  const draft = ensureDraftShape();
  await sctx.saveSettingsPayload({
    metadata: {
      providers: draft.metadata.providers.slice(),
      credentials,
      checkIntervalSeconds: draft.metadata.checkIntervalSeconds,
    },
  }, 'Metadata settings saved');
}

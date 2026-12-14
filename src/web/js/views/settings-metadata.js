// Settings → Metadata (provider selection and write-only credentials).

import { h, badge } from '../dom.js';
import { state } from '../store.js';
import { fieldWrap, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';

export function renderMetadataSettings(host, sctx) {
  const refs = state.settingsRefs;
  const draft = ensureDraftShape();
  refs.section = 'metadata';
  const providers = draft.metadata.availableProviders;
  const selected = new Set(draft.metadata.providers);
  const entries = [];
  refs.metadata = { entries };

  const listHost = h('div', { class: 'form-section' });
  if (!providers || providers.length === 0) {
    listHost.appendChild(h('div', { class: 'card empty-state' },
      h('p', null, 'No metadata providers are available in this build.')));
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

      const card = h('article', { class: 'card provider-card' },
        h('div', { class: 'provider-head' },
          cb,
          h('label', { class: 'provider-name', for: `meta-provider-${provider.id}` }, provider.name || provider.id),
          badge(provider.configured ? 'Configured' : 'Not configured', provider.configured ? 'badge-success' : 'badge-muted')),
        provider.description ? h('p', { class: 'provider-desc' }, provider.description) : null,
        Array.isArray(provider.specialties) && provider.specialties.length
          ? h('div', { class: 'chips' }, provider.specialties.map((item) => badge(item, 'badge-muted')))
          : null,
        credFields.length ? credGrid : null);
      entries.push({ providerId: provider.id, checkbox: cb, inputs: credInputs });
      listHost.appendChild(card);
    }
  }

  refs.metadata.entries = entries;
  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Metadata', 'Select metadata sources used to build context. Credentials are only sent when you type a new value.'),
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
  return credentials;
}

async function saveMetadataSettings(sctx) {
  const credentials = collectMetadataSettings();
  const draft = ensureDraftShape();
  await sctx.saveSettingsPayload({
    metadata: { providers: draft.metadata.providers.slice(), credentials },
  }, 'Metadata settings saved');
}

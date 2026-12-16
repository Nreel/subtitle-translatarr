// Settings → Language profile (target language, ordered source languages, output format).

import { h, clear, makeSelect, parseOptionalInt, toast, queueMissingSummary } from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import { fieldWrap, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';

let languageProfileChangeNotice = false;

export function resetLanguageProfileNotice() {
  languageProfileChangeNotice = false;
}

function normalizeLanguageProfile(profile) {
  const raw = profile && typeof profile === 'object' ? profile : {};
  const targetLang = raw.targetLang || null;
  const sourceLanguages = Array.isArray(raw.sourceLanguages)
    ? raw.sourceLanguages.map((code) => String(code))
    : [];
  const trackPreference = ['standard', 'sdh', 'dialogue', 'first'].includes(raw.trackPreference)
    ? raw.trackPreference
    : (raw.preferDialogue === false ? 'first' : 'standard');
  const preferDialogue = typeof raw.preferDialogue === 'boolean'
    ? raw.preferDialogue
    : trackPreference !== 'first';
  return { targetLang, sourceLanguages, preferDialogue, trackPreference };
}

export function renderLanguageSettings(host, sctx) {
  const refs = state.settingsRefs;
  const draft = ensureDraftShape();
  refs.section = 'language';
  const lp = draft.languageProfile;
  const languages = draft.languages;
  const languageNames = new Map(languages.map((lang) => [lang.code, lang.name]));

  const targetSelect = makeSelect(
    [{ value: '', label: 'Select target language…' }].concat(languages.map((lang) => ({
      value: lang.code, label: `${lang.name} (${lang.code})`,
    }))),
    lp.targetLang || '',
    { id: 'lp-target', class: 'input' });

  const trackPreferenceSelect = makeSelect([
    { value: 'standard', label: 'Standard dialogue — prefer normal dialogue, avoid SDH/HI, forced, signs/songs, commentary' },
    { value: 'sdh', label: 'Hearing-impaired (SDH/HI) — prefer SDH dialogue when available' },
    { value: 'dialogue', label: 'Any dialogue — SDH treated equally with normal dialogue' },
    { value: 'first', label: 'First matching track — ignore subtitle type, use file order' },
  ], lp.trackPreference || (lp.preferDialogue === false ? 'first' : 'standard'), {
    id: 'lp-track-preference', class: 'input',
  });

  const formatSelect = makeSelect([
    { value: 'ass', label: '.ass — Advanced SubStation Alpha (default)' },
    { value: 'srt', label: '.srt — SubRip' },
  ], draft.output.format === 'srt' ? 'srt' : 'ass', { id: 'lp-format', class: 'input' });

  const previewLinesInput = h('input', {
    type: 'number', id: 'lp-preview-lines', class: 'input', min: 0, step: 1, required: true,
    value: draft.preview?.lines ?? 100,
  });

  const addSelect = makeSelect([{ value: '', label: 'Add source language…' }], '', { id: 'lp-add-select', class: 'input' });
  const addBtn = h('button', { type: 'button', class: 'btn', id: 'lp-add-btn' }, 'Add');
  const langListHost = h('div', { id: 'lp-list' });

  function updateAddOptions() {
    const selectedCodes = new Set(lp.sourceLanguages);
    const available = languages.filter((lang) => !selectedCodes.has(lang.code));
    clear(addSelect);
    if (available.length === 0) {
      addSelect.appendChild(h('option', { value: '' }, 'All languages added'));
      addSelect.disabled = true;
      addBtn.disabled = true;
      return;
    }
    addSelect.disabled = false;
    addBtn.disabled = false;
    addSelect.appendChild(h('option', { value: '' }, 'Add source language…'));
    for (const lang of available) {
      addSelect.appendChild(h('option', { value: lang.code }, `${lang.name} (${lang.code})`));
    }
    addSelect.value = '';
  }

  function renderLanguageList() {
    clear(langListHost);
    if (lp.sourceLanguages.length === 0) {
      langListHost.appendChild(h('p', { class: 'muted small' }, 'No source languages selected. Add one or more to guide detection.'));
      return;
    }
    const list = h('ol', { class: 'lang-list' });
    lp.sourceLanguages.forEach((code, index) => {
      const row = h('li', { class: 'lang-row' },
        h('span', { class: 'lang-name' }, languageNames.get(code) || code),
        h('span', { class: 'lang-code' }, code));
      const upBtn = h('button', {
        type: 'button', class: 'btn btn-sm btn-icon', 'aria-label': `Move ${code} up`, title: 'Move up',
        disabled: index === 0,
        onclick: () => {
          collectLanguageProfile();
          const listArr = lp.sourceLanguages;
          if (index > 0) {
            const tmp = listArr[index - 1];
            listArr[index - 1] = listArr[index];
            listArr[index] = tmp;
            renderLanguageList();
            updateAddOptions();
          }
        },
      }, '↑');
      const downBtn = h('button', {
        type: 'button', class: 'btn btn-sm btn-icon', 'aria-label': `Move ${code} down`, title: 'Move down',
        disabled: index === lp.sourceLanguages.length - 1,
        onclick: () => {
          collectLanguageProfile();
          const listArr = lp.sourceLanguages;
          if (index < listArr.length - 1) {
            const tmp = listArr[index + 1];
            listArr[index + 1] = listArr[index];
            listArr[index] = tmp;
            renderLanguageList();
            updateAddOptions();
          }
        },
      }, '↓');
      const removeBtn = h('button', {
        type: 'button', class: 'btn btn-sm btn-icon btn-danger', 'aria-label': `Remove ${code}`, title: 'Remove',
        onclick: () => {
          collectLanguageProfile();
          lp.sourceLanguages = lp.sourceLanguages.filter((item) => item !== code);
          renderLanguageList();
          updateAddOptions();
        },
      }, 'Remove');
      row.append(upBtn, downBtn, removeBtn);
      list.appendChild(row);
    });
    langListHost.appendChild(list);
  }

  addBtn.addEventListener('click', () => {
    collectLanguageProfile();
    const code = addSelect.value;
    if (code && !lp.sourceLanguages.includes(code)) {
      lp.sourceLanguages.push(code);
      renderLanguageList();
      updateAddOptions();
    }
  });

  refs.language = { targetSelect, trackPreferenceSelect, formatSelect, previewLinesInput, addSelect, addBtn, langListHost };

  let requeueNotice = null;
  if (languageProfileChangeNotice) {
    const requeueBtn = h('button', {
      type: 'button', class: 'btn btn-primary', id: 'lp-requeue-btn',
    }, 'Requeue items (monitor mode & language profile)');
    const noticeEl = h('div', {
      class: 'card settings-panel lp-requeue-notice', id: 'lp-requeue-notice', role: 'status',
    },
      h('p', null, 'The language profile changed. Requeue items to clear active jobs and queue missing translations for the current library monitor mode and language profile.'),
      h('div', { class: 'form-actions' }, requeueBtn));
    requeueBtn.addEventListener('click', async () => {
      if (requeueBtn.disabled) return;
      requeueBtn.disabled = true;
      requeueBtn.textContent = 'Requeuing…';
      try {
        const result = await api('/api/queue/requeue', { method: 'POST', body: {} });
        const summary = queueMissingSummary(result);
        const parts = [summary.text];
        if (result && result.cleared !== undefined && result.cleared !== null) {
          const cleared = Number(result.cleared);
          if (Number.isFinite(cleared)) parts.push(`Cleared ${cleared} active job${cleared === 1 ? '' : 's'}`);
        }
        if (result && result.unmonitored !== undefined && result.unmonitored !== null) {
          const unmonitored = Number(result.unmonitored);
          if (Number.isFinite(unmonitored) && unmonitored > 0) parts.push(`${unmonitored} unmonitored skipped`);
        }
        toast(parts.join(' · '), summary.variant);
        languageProfileChangeNotice = false;
        noticeEl.remove();
      } catch (err) {
        toast(err.message || 'Could not requeue items.', 'error');
        if (requeueBtn.isConnected) {
          requeueBtn.disabled = false;
          requeueBtn.textContent = 'Requeue items (monitor mode & language profile)';
        }
      }
    });
    requeueNotice = noticeEl;
  }

  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Language profile', 'Choose the language subtitles are translated into, the languages expected in your library, and the output format.'),
    h('div', { class: 'card settings-panel' },
      h('div', { class: 'form-grid' },
        fieldWrap('Target language', targetSelect),
        fieldWrap('Output format', formatSelect, {
          hint: 'Always written next to the video; existing target-language subtitles in any format are detected and skip translation.',
        }),
        fieldWrap('Track preview lines', previewLinesInput, {
          hint: 'How many lines subtitle track previews show (0 = all lines). Preview boxes scroll through longer results.',
        })),
      h('div', { class: 'field' },
        h('span', { class: 'field-label' }, 'Source languages (priority order)'),
        langListHost,
        h('div', { class: 'lang-add-row' }, addSelect, addBtn)),
      fieldWrap('Subtitle track preference', trackPreferenceSelect, {
        hint: 'Used when several tracks share the same source language: standard dialogue, SDH/HI, any dialogue, or first matching track in file order (embedded streams by stream index, then sidecars alphabetically). Forced, signs/songs, commentary and credits are treated as non-dialogue. Manual selection on a title page always overrides this.',
      }),
      h('div', { class: 'settings-save-row' },
        saveButton('Save language profile', () => saveLanguageSettings(sctx))))));
  if (requeueNotice) host.appendChild(requeueNotice);

  renderLanguageList();
  updateAddOptions();
}

export function collectLanguageProfile() {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'language' || !refs.language || !state.settingsDraft) return;
  const draft = ensureDraftShape();
  const lang = refs.language;
  draft.languageProfile.targetLang = lang.targetSelect.value || null;
  const trackPreference = ['standard', 'sdh', 'dialogue', 'first'].includes(lang.trackPreferenceSelect.value)
    ? lang.trackPreferenceSelect.value
    : 'standard';
  draft.languageProfile.trackPreference = trackPreference;
  draft.languageProfile.preferDialogue = trackPreference !== 'first';
  draft.languageProfile.sourceLanguages = Array.isArray(draft.languageProfile.sourceLanguages)
    ? draft.languageProfile.sourceLanguages : [];
  draft.output.format = lang.formatSelect.value === 'srt' ? 'srt' : 'ass';
  const previewLines = parseOptionalInt(lang.previewLinesInput.value);
  draft.preview = { lines: previewLines === null ? -1 : previewLines };
}

async function saveLanguageSettings(sctx) {
  collectLanguageProfile();
  const draft = ensureDraftShape();
  const lp = draft.languageProfile;
  if (!lp.targetLang) {
    toast('Choose a target language before saving.', 'error');
    return;
  }
  if (!Number.isInteger(draft.preview?.lines) || draft.preview.lines < 0) {
    toast('Track preview lines must be 0 (all) or a positive number.', 'error');
    return;
  }
  const nextProfile = {
    targetLang: lp.targetLang,
    sourceLanguages: lp.sourceLanguages.slice(),
    preferDialogue: Boolean(lp.preferDialogue),
    trackPreference: lp.trackPreference || 'standard',
  };
  const previousProfile = normalizeLanguageProfile(state.settingsServer?.languageProfile);
  const changed = JSON.stringify(previousProfile) !== JSON.stringify(normalizeLanguageProfile(nextProfile));
  const previousNotice = languageProfileChangeNotice;
  if (changed) languageProfileChangeNotice = true;
  try {
    await sctx.saveSettingsPayload({
      languageProfile: nextProfile,
      output: { format: draft.output.format === 'srt' ? 'srt' : 'ass' },
      preview: { lines: draft.preview.lines },
    }, 'Language profile saved');
  } catch (err) {
    languageProfileChangeNotice = previousNotice;
    throw err;
  }
}

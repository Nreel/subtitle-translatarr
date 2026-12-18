// Settings → Language profile (target language, ordered source languages, output format).

import { h, clear, makeSelect, parseOptionalInt, toast, queueMissingSummary } from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import { fieldWrap, checkboxWrap, infoBadge, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';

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
  const sourceLangMode = raw.sourceLangMode === 'guess' ? 'guess' : 'tag';
  const untaggedSubtitleMode = raw.untaggedSubtitleMode === 'skip' ? 'skip' : 'guess';
  const sourceLangLlmConfirm = sourceLangMode === 'guess' && raw.sourceLangLlmConfirm === true;
  const sourceLangLlmPrompt = typeof raw.sourceLangLlmPrompt === 'string'
    ? raw.sourceLangLlmPrompt.replace(/\r\n?/g, '\n').trim()
    : '';
  return {
    targetLang,
    sourceLanguages,
    preferDialogue,
    trackPreference,
    sourceLangMode,
    untaggedSubtitleMode,
    sourceLangLlmConfirm,
    sourceLangLlmPrompt,
    verifyTargetSubtitles: raw.verifyTargetSubtitles === true,
    verifyTargetScope: raw.verifyTargetScope === 'all' ? 'all' : 'monitored',
  };
}

function normalizePromptForCompare(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim();
}

function defaultSourceLangPrompt() {
  const draft = state.settingsDraft;
  const server = state.settingsServer;
  return (draft && draft.promptDefaults && draft.promptDefaults.sourceLangLlmPrompt)
    || (server && server.promptDefaults && server.promptDefaults.sourceLangLlmPrompt)
    || '';
}

const SOURCE_LANG_MODE_INFO = 'Choose how the app picks the source language sent to the LLM for translation prompts and context generation. '
  + 'Language tag uses the selected subtitle track metadata or sidecar filename and never runs LLM language guessing or LLM language checks. '
  + 'Guess from subtitle text uses app language detection on the subtitle lines, even when the tag says otherwise, and unlocks "Use LLM for language checks" below to confirm the source language before each translation job and to verify existing target subtitles when target verification is enabled. '
  + 'If the chosen source is unavailable (missing tag or inconclusive guess), the other is used as a fallback.';
const UNTAGGED_SUBTITLE_INFO = 'Controls subtitle tracks whose language is not tagged (undefined in metadata and no language token in the sidecar filename). '
  + 'Guess using app detection only runs app language detection on the subtitle lines; the detected language is used for track selection, target-subtitle detection and translation. When "How the app sends source language to LLM" is Language tag, this is app-level guessing only and no LLM language checks are called. '
  + 'When that setting is Guess from subtitle text, "Use LLM for language checks" below is unlocked and can confirm the language immediately before translation and verify existing target subtitles when enabled. '
  + 'Skip treats untagged tracks as no source-language subtitle track: automatic translation/context work stops and the file reports "No source-language subtitle track available". '
  + 'Manual track selection on a title page still overrides this setting.';
const SOURCE_LANG_LLM_INFO = 'Unlocked only when How the app sends source language to LLM is Guess from subtitle text. Off by default. When enabled, the app uses the LLM for language identification: it confirms the guessed source language once per translation job immediately before translating (falling back to the app guess when the reply is unusable), and target-subtitle verification uses the LLM instead of app-level detection when that verification feature is enabled. For verification, the LLM answer is checked against the expected target language and against app-level detection. Scans, queueing and context generation do not call the LLM for source confirmation.';
const SOURCE_LANG_PROMPT_HELP = 'System prompt for LLM language checks (source-language confirmation before translation and target-subtitle language verification). Placeholders: {{tag}} = track metadata/filename tag (or unknown), {{languages}} = supported language codes and names. Keep the JSON-only reply instruction and the "language" field.';
const SOURCE_LANG_PROMPT_INFO = [
  'This prompt is sent as the system message for source-language confirmation before translation and for target-subtitle verification, only when How the app sends source language to LLM is Guess from subtitle text and "Use LLM for language checks" is enabled. Source confirmation runs once per translated track; verification runs once per target track when target verification is enabled. Scans and queueing never call the LLM.',
  'The user message JSON is { "track_tag": "<track metadata/filename tag or null>", "lines": ["sampled subtitle line", ...] } (up to 10 short dialogue lines). The app validates the reply against its supported language list.',
  'The expected reply is ONLY a JSON object: {"language":"<language code or name>","language_name":"<English language name>"}. The app accepts common language codes (en, eng, ja) or names (English, Japanese). Keep the JSON-only contract and the "language" field.',
  'If the reply is missing, malformed, or not a supported language, source translation falls back to the app subtitle-text guess, and verification falls back to app-level detection. Verification also cross-checks the LLM answer against app detection across the supported language list. Reset restores the built-in prompt; an empty or unchanged value also uses the built-in default. Placeholders are case-insensitive.',
];

const VERIFY_TARGET_INFO = 'Off by default. When enabled, a language-check job verifies target-language subtitle tracks already present for scanned files (sidecars and embedded tracks) against the text content, not just the tag. Default identification is app-level language detection; when "Use LLM for language checks" is enabled (available in Guess from subtitle text mode) the LLM identifies the language and app detection cross-checks the answer. Results appear in Queue history, the status bar, and on the episode card. Mismatched target files can then be queued for translation from the Queue page or episode card; existing mismatched sidecars are moved aside to .bak files, never overwritten. Target verification scope chooses whether only titles/files monitored in Sonarr/Radarr are checked (missing monitored flags count as monitored) or all episodes regardless of monitored flags.';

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

  const sourceLangModeSelect = makeSelect([
    { value: 'tag', label: 'Language tag — track metadata / sidecar filename (no LLM language guessing)' },
    { value: 'guess', label: 'Guess from subtitle text — app language detection (unlocks Use LLM for language checks)' },
  ], lp.sourceLangMode === 'guess' ? 'guess' : 'tag', {
    id: 'lp-source-lang-mode', class: 'input',
  });

  const UNTAGGED_GUESS_LABELS = {
    tag: 'Guess using app detection only (no LLM language checks) — queue and translate',
    guess: 'Guess from subtitle text — app detection (Use LLM for language checks can be enabled below)',
  };
  const untaggedSubtitleModeSelect = makeSelect([
    { value: 'guess', label: UNTAGGED_GUESS_LABELS.tag },
    { value: 'skip', label: 'Skip — report no source-language subtitle track available' },
  ], lp.untaggedSubtitleMode === 'skip' ? 'skip' : 'guess', {
    id: 'lp-untagged-subtitle-mode', class: 'input',
  });
  const untaggedGuessOption = untaggedSubtitleModeSelect.querySelector('option[value="guess"]');

  const sourceLangLlmConfirmBox = checkboxWrap(
    'lp-source-lang-llm-confirm',
    'Use LLM for language checks — confirm source language before translation and verify target subtitles',
    Boolean(lp.sourceLangLlmConfirm),
  );
  const verifyTargetSubtitlesBox = checkboxWrap(
    'lp-verify-target-subtitles',
    'Check existing target-language subtitles — verify their text is actually in the target language',
    Boolean(lp.verifyTargetSubtitles),
  );
  const verifyTargetSubtitlesField = h('div', { class: 'field', id: 'lp-verify-target-subtitles-block' },
    h('div', { class: 'field-label-row' },
      verifyTargetSubtitlesBox.label,
      infoBadge(VERIFY_TARGET_INFO)),
    h('span', { class: 'hint' }, 'Off by default. Verification runs for target subtitles already present (sidecars and embedded tracks). Uses app-level language detection by default; if Use LLM for language checks is enabled, the LLM is used and cross-checked with app detection. Results appear in Queue history, the status bar, and the episode card.'));
  const verifyTargetScopeSelect = makeSelect([
    { value: 'monitored', label: 'Only monitored episodes — titles/files monitored in Sonarr/Radarr' },
    { value: 'all', label: 'All episodes — every scanned file, including unmonitored' },
  ], lp.verifyTargetScope === 'all' ? 'all' : 'monitored', {
    id: 'lp-verify-target-scope', class: 'input',
  });
  const verifyTargetScopeField = fieldWrap('Target verification scope', verifyTargetScopeSelect, {
    hint: 'Used when Check existing target-language subtitles is enabled. Only monitored checks titles/files whose Sonarr/Radarr monitored flag is not false (missing flags count as monitored); All episodes ignores monitored flags. Unmonitored files lose queued verification jobs when switching to Only monitored, and newly monitored files are checked on evaluation/sync.',
  });
  const sourceLangLlmPromptInput = h('textarea', {
    id: 'lp-source-lang-llm-prompt', class: 'input system-prompt-input',
    'data-field': 'sourceLangLlmPrompt', rows: 8, maxlength: 12000, spellcheck: 'false',
  });
  sourceLangLlmPromptInput.value = lp.sourceLangLlmPrompt || defaultSourceLangPrompt();
  const resetSourceLangPromptBtn = h('button', {
    type: 'button', class: 'btn btn-sm', id: 'lp-source-lang-llm-prompt-reset',
    'data-action': 'reset-source-lang-prompt',
  }, 'Reset to default');
  resetSourceLangPromptBtn.addEventListener('click', () => {
    sourceLangLlmPromptInput.value = defaultSourceLangPrompt();
  });
  const sourceLangLlmField = h('div', { class: 'field', id: 'lp-source-lang-llm-block' },
    h('div', { class: 'field-label-row' },
      sourceLangLlmConfirmBox.label,
      infoBadge(SOURCE_LANG_LLM_INFO)),
    h('span', { class: 'hint' }, 'Unlocked only when How the app sends source language to LLM is Guess from subtitle text. Off by default. Used for source confirmation before each translated track and for target-subtitle verification when that feature is enabled; no extra LLM call during scans or queueing.'),
    h('div', { class: 'system-prompt-block' },
      h('div', { class: 'system-prompt-head' },
        h('label', { for: sourceLangLlmPromptInput.id }, 'Language check prompt (source confirmation and target verification)'),
        resetSourceLangPromptBtn),
      h('p', { class: 'hint system-prompt-help' }, SOURCE_LANG_PROMPT_HELP),
      sourceLangLlmPromptInput,
      h('details', { class: 'system-prompt-info' },
        h('summary', null, 'How to edit the language confirmation prompt'),
        h('ul', { class: 'hint' }, SOURCE_LANG_PROMPT_INFO.map((text) => h('li', null, text))))));
  const updateSourceLangLlmVisibility = () => {
    const sourceMode = sourceLangModeSelect.value === 'guess' ? 'guess' : 'tag';
    const llmUnlocked = sourceMode === 'guess';
    sourceLangLlmField.hidden = !llmUnlocked;
    sourceLangLlmConfirmBox.input.disabled = !llmUnlocked;
    if (untaggedGuessOption) untaggedGuessOption.textContent = UNTAGGED_GUESS_LABELS[sourceMode];
  };
  sourceLangModeSelect.addEventListener('change', updateSourceLangLlmVisibility);
  updateSourceLangLlmVisibility();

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

  refs.language = {
    targetSelect,
    trackPreferenceSelect,
    sourceLangModeSelect,
    untaggedSubtitleModeSelect,
    sourceLangLlmConfirmBox,
    verifyTargetSubtitlesBox,
    verifyTargetScopeSelect,
    sourceLangLlmPromptInput,
    formatSelect,
    previewLinesInput,
    addSelect,
    addBtn,
    langListHost,
  };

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
      fieldWrap('How the app sends source language to LLM', sourceLangModeSelect, { info: SOURCE_LANG_MODE_INFO }),
      fieldWrap("What action should be performed when a track's subtitle language is not tagged (undefined)", untaggedSubtitleModeSelect, {
        info: UNTAGGED_SUBTITLE_INFO,
      }),
      verifyTargetSubtitlesField,
      verifyTargetScopeField,
      sourceLangLlmField,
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
  const sourceLangMode = lang.sourceLangModeSelect.value === 'guess' ? 'guess' : 'tag';
  const untaggedSubtitleMode = lang.untaggedSubtitleModeSelect.value === 'skip' ? 'skip' : 'guess';
  draft.languageProfile.sourceLangMode = sourceLangMode;
  draft.languageProfile.untaggedSubtitleMode = untaggedSubtitleMode;
  draft.languageProfile.sourceLangLlmConfirm = sourceLangMode === 'guess'
    && Boolean(lang.sourceLangLlmConfirmBox.input.checked);
  draft.languageProfile.verifyTargetSubtitles = Boolean(lang.verifyTargetSubtitlesBox.input.checked);
  draft.languageProfile.verifyTargetScope = lang.verifyTargetScopeSelect.value === 'all' ? 'all' : 'monitored';
  const rawSourceLangPrompt = lang.sourceLangLlmPromptInput.value;
  draft.languageProfile.sourceLangLlmPrompt = normalizePromptForCompare(rawSourceLangPrompt)
    === normalizePromptForCompare(defaultSourceLangPrompt())
    ? ''
    : rawSourceLangPrompt;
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
  const sourceLangMode = lp.sourceLangMode === 'guess' ? 'guess' : 'tag';
  const nextProfile = {
    targetLang: lp.targetLang,
    sourceLanguages: lp.sourceLanguages.slice(),
    preferDialogue: Boolean(lp.preferDialogue),
    trackPreference: lp.trackPreference || 'standard',
    sourceLangMode,
    untaggedSubtitleMode: lp.untaggedSubtitleMode === 'skip' ? 'skip' : 'guess',
    sourceLangLlmConfirm: sourceLangMode === 'guess' && Boolean(lp.sourceLangLlmConfirm),
    sourceLangLlmPrompt: typeof lp.sourceLangLlmPrompt === 'string' ? lp.sourceLangLlmPrompt : '',
    verifyTargetSubtitles: Boolean(lp.verifyTargetSubtitles),
    verifyTargetScope: lp.verifyTargetScope === 'all' ? 'all' : 'monitored',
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

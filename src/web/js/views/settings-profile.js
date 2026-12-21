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
    identifySpeakers: raw.identifySpeakers === true,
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

const SOURCE_LANG_MODE_INFO = 'Choose how the app decides which source language to send to the AI (LLM) for translation and context. '
  + 'Language tag uses the selected subtitle track\'s tag or the sidecar filename, and never uses the AI to guess or check the language. '
  + 'Guess from subtitle text detects the language from the subtitle lines, even if the tag says otherwise, and unlocks "Use LLM for language checks" below. '
  + 'If the chosen method finds no language (missing tag or unclear guess), the other method is used instead.';
const UNTAGGED_SUBTITLE_INFO = 'Controls subtitle tracks that have no language tag (no language in the track info or the sidecar filename). '
  + 'Guess using app detection reads the subtitle lines and uses the result to pick tracks, find target subtitles and translate. '
  + 'No AI is called for this; when "Use LLM for language checks" below is available, you can turn it on for extra checks. '
  + 'Skip treats the file as having no source-language subtitle: automatic translation and context work stop, and the file shows "No source-language subtitle track available". '
  + 'Picking a track manually on a title page still overrides this setting.';
const SOURCE_LANG_LLM_INFO = 'Only available when How the app sends source language to LLM is Guess from subtitle text. Off by default. '
  + 'When on, the AI (LLM) confirms the guessed source language once before each translation, falling back to the app\'s guess if its reply is unusable. '
  + 'When checking existing target-language subtitles is on, the AI identifies the language instead of built-in detection, and its answer is cross-checked against built-in detection and the target language. '
  + 'Scans, queueing and context generation do not call the AI for source confirmation.';
const SOURCE_LANG_PROMPT_HELP = 'Instructions sent to the AI for language checks (confirming the source language before translation and checking target subtitles). '
  + 'Placeholders: {{tag}} = language tag from the track info or filename (or unknown), {{languages}} = supported language codes and names. '
  + 'Keep the JSON-only reply instruction and the "language" field.';
const SOURCE_LANG_PROMPT_INFO = [
  'Used only when How the app sends source language to LLM is Guess from subtitle text and "Use LLM for language checks" is on. Source confirmation runs once per translated track; target checking runs once per target track when Check existing target-language subtitles is on. Scans and queueing never call the AI.',
  'The AI receives the track tag and up to 10 short subtitle lines as JSON: { "track_tag": "<track info/filename tag or null>", "lines": ["sampled subtitle line", ...] }. The app checks the reply against its list of supported languages.',
  'The reply must be ONLY a JSON object: {"language":"<language code or name>","language_name":"<English language name>"}. Common codes (en, eng, ja) or names (English, Japanese) are accepted. Keep the JSON-only rule and the "language" field.',
  'If the reply is missing, malformed or not a supported language, source confirmation falls back to the app\'s subtitle-text guess and target checking falls back to built-in detection (which also compares the AI answer with built-in detection). Reset restores the built-in prompt; an empty or unchanged value also uses the built-in default. Placeholders are not case-sensitive.',
];

const VERIFY_TARGET_INFO = 'Off by default. When on, it checks target-language subtitles you already have (sidecar files and tracks inside the video) by reading their text, to confirm they really are in the target language. '
  + 'It runs automatically when you turn the setting on or change its scope, when the app starts, when webhooks or scans find files (background or manual title scans, Bazarr path rescans, Sonarr/Radarr sync), when a translation finishes or an existing target subtitle is found, and when the target language, the "Use LLM for language checks" setting, the video file or the target subtitle changes. '
  + 'Built-in language detection is used by default; with "Use LLM for language checks" on, the AI identifies the language and built-in detection cross-checks the answer. '
  + 'Results appear in Queue history, the status bar and the episode card. Mismatched files can be queued for translation from Queue or the episode card; an existing mismatched sidecar is moved aside to a .bak file and never overwritten. '
  + 'Scope chooses whether to check only files monitored in Sonarr/Radarr (missing monitor flags count as monitored) or all episodes including unmonitored ones.';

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
    { value: 'standard', label: 'Standard dialogue — normal dialogue; avoid SDH/HI, forced, signs/songs, commentary' },
    { value: 'sdh', label: 'Hearing-impaired (SDH/HI) — prefer SDH/HI dialogue when available' },
    { value: 'dialogue', label: 'Any dialogue — treat SDH/HI the same as normal dialogue' },
    { value: 'first', label: 'First matching track — ignore subtitle type; use file order' },
  ], lp.trackPreference || (lp.preferDialogue === false ? 'first' : 'standard'), {
    id: 'lp-track-preference', class: 'input',
  });

  const sourceLangModeSelect = makeSelect([
    { value: 'tag', label: 'Language tag — use track info or filename (no AI)' },
    { value: 'guess', label: 'Guess from subtitle text — detect from subtitle lines (unlocks Use LLM for language checks)' },
  ], lp.sourceLangMode === 'guess' ? 'guess' : 'tag', {
    id: 'lp-source-lang-mode', class: 'input',
  });

  const UNTAGGED_GUESS_LABELS = {
    tag: 'Guess with built-in detection only (no AI checks) — queue and translate',
    guess: 'Guess from subtitle text — built-in detection (Use LLM for language checks can be enabled below)',
  };
  const untaggedSubtitleModeSelect = makeSelect([
    { value: 'guess', label: UNTAGGED_GUESS_LABELS.tag },
    { value: 'skip', label: 'Skip — show "No source-language subtitle track available"' },
  ], lp.untaggedSubtitleMode === 'skip' ? 'skip' : 'guess', {
    id: 'lp-untagged-subtitle-mode', class: 'input',
  });
  const untaggedGuessOption = untaggedSubtitleModeSelect.querySelector('option[value="guess"]');

  const sourceLangLlmConfirmBox = checkboxWrap(
    'lp-source-lang-llm-confirm',
    'Use LLM for language checks — confirm source language before translation and verify target subtitles',
    Boolean(lp.sourceLangLlmConfirm),
  );
  const identifySpeakersBox = checkboxWrap(
    'lp-identify-speakers', 'Identify speakers and listeners before translation', Boolean(lp.identifySpeakers),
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
    h('span', { class: 'hint' }, 'Off by default. Reads the text of existing sidecar and embedded target-language subtitles to confirm they really are in the target language. Runs automatically when you turn it on or change its scope, at app start, when scans or webhooks find files, when a translation finishes or a target subtitle is found, and when the target language, Use LLM for language checks, video file or target subtitle changes. Results appear in Queue history, the status bar and the episode card, where mismatched files can be queued for translation.'));
  const verifyTargetScopeSelect = makeSelect([
    { value: 'monitored', label: 'Only monitored episodes — files monitored in Sonarr/Radarr' },
    { value: 'all', label: 'All episodes — every scanned file, including unmonitored' },
  ], lp.verifyTargetScope === 'all' ? 'all' : 'monitored', {
    id: 'lp-verify-target-scope', class: 'input',
  });
  const verifyTargetScopeField = fieldWrap('Target verification scope', verifyTargetScopeSelect, {
    hint: 'Used when Check existing target-language subtitles is on. Only monitored checks files marked as monitored in Sonarr/Radarr (missing monitor flags count as monitored). All episodes checks every scanned file, including unmonitored ones. Switching to Only monitored removes pending checks for unmonitored files; newly monitored files are checked when files are scanned or synced.',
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
    h('span', { class: 'hint' }, 'Only available when How the app sends source language to LLM is Guess from subtitle text. Off by default. Confirms the source language before each translated track and powers target-subtitle checks when that feature is on; scans and queueing make no extra AI calls.'),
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
    identifySpeakersBox,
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
      h('p', null, 'Your language profile changed. Requeue items to clear active jobs and queue missing translations for the current monitor mode and language profile.'),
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
    sectionHead('Language profile', 'Choose the language subtitles are translated into, the languages to expect in your library, and the output format.'),
    h('div', { class: 'card settings-panel' },
      h('div', { class: 'form-grid' },
        fieldWrap('Target language', targetSelect, {
          hint: 'Subtitles are translated into this language.',
        }),
        fieldWrap('Output format', formatSelect, {
          hint: 'Output files are saved next to the video. If a target-language subtitle already exists in any format, translation is skipped.',
        }),
        fieldWrap('Track preview lines', previewLinesInput, {
          hint: 'How many lines each subtitle track preview shows (0 = all lines). Longer previews scroll.',
        })),
      h('div', { class: 'field' },
        h('span', { class: 'field-label' }, 'Source languages (priority order)'),
        h('span', { class: 'hint' }, 'You can rank Simplified and Traditional Chinese separately. Add Chinese last to include tracks with no script specified. For voice matching, include the spoken language here. Matching subtitles take priority for better timing. For speech recognition, enable Prefer matching audio and subtitle languages in Audio analysis to use matching pairs when available.'),
        langListHost,
        h('div', { class: 'lang-add-row' }, addSelect, addBtn)),
      fieldWrap('Subtitle track preference', trackPreferenceSelect, {
        hint: 'Used when several tracks share the same source language. File order means embedded tracks in their listed order, then sidecar files alphabetically. Forced, signs/songs, commentary and credits count as non-dialogue. Picking a track manually on a title page always overrides this.',
      }),
      fieldWrap('How the app sends source language to LLM', sourceLangModeSelect, { info: SOURCE_LANG_MODE_INFO }),
      fieldWrap("What action should be performed when a track's subtitle language is not tagged (undefined)", untaggedSubtitleModeSelect, {
        info: UNTAGGED_SUBTITLE_INFO,
      }),
      h('div', { class: 'field' }, identifySpeakersBox.label,
        h('span', { class: 'hint' }, 'Off by default. Reads subtitle labels while your model is offline. When it connects, the model checks dialogue against the saved characters to help choose gender and forms of address. Adds a queue step per file. Requires a character list and context enabled. This option alone uses text only. When a speaker is known, Russian translations also get a check for common gender mistakes, even with this option off. Unresolved lines appear in Queue history.')),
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
  draft.languageProfile.identifySpeakers = lang.identifySpeakersBox.input.checked;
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
    identifySpeakers: Boolean(lp.identifySpeakers),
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

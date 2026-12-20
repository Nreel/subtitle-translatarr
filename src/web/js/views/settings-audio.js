import { h, makeSelect, formatDate } from '../dom.js';
import { state } from '../store.js';
import { api } from '../api.js';
import { checkboxWrap, fieldWrap, saveButton, sectionHead } from '../settings-shared.js';
import { availabilityBadge, probeFeedback } from '../availability-ui.js';

function mode(entry) {
  if (!entry?.ok) return '';
  if (entry.detail === 'cuda') return 'GPU (CUDA)';
  if (entry.detail === 'cpu') return 'CPU';
  return 'Restart the updated service to check the token and show CPU or GPU mode.';
}

export function updateAudioHealth(entry) {
  const refs = state.settingsRefs?.audio;
  if (!refs || state.settingsRefs.section !== 'audio') return;
  const audio = state.settingsDraft.audio;
  if (entry?.checkedAt && (!audio.health || entry.checkedAt >= audio.health.checkedAt)) audio.health = entry;
  const health = audio.health;
  const detail = health ? [mode(health), health.error, 'Checked ' + formatDate(health.checkedAt),
    Number.isFinite(health.latencyMs) ? health.latencyMs + ' ms' : ''].filter(Boolean).join(' · ')
    : audio.url ? 'Test the connection to check the saved service.' : 'Enter the address of the PC running pyannote.';
  if (refs.status.dataset.summary === detail) return;
  refs.status.dataset.summary = detail;
  refs.status.replaceChildren(availabilityBadge(health, 'Online'), h('span', { class: 'hint' }, detail));
}

export function collectAudioSettings() {
  const { audio } = state.settingsDraft;
  const r = state.settingsRefs.audio;
  audio.draft = {
    url: r.url.value.trim(), token: r.token.value, reset: r.reset.input.checked,
    interval: r.interval.value, enabled: r.audioSpeakersBox.input.checked, speech: r.speech.input.checked, match: r.match.input.checked,
    mismatch: r.audioMismatch.value, offline: r.audioOffline.value,
  };
}

export function renderAudioSettings(host, sctx) {
  const refs = state.settingsRefs;
  refs.section = 'audio';
  const { audio, languageProfile } = state.settingsDraft;
  const draft = audio.draft;
  const profile = draft ? { audioSpeakers: draft.enabled, japaneseSpeech: draft.speech, preferMatchingAudio: draft.match, audioMismatch: draft.mismatch,
    audioOffline: draft.offline } : languageProfile;
  const audioSpeakersBox = checkboxWrap('lp-audio-speakers', 'Use audio to identify speakers', profile.audioSpeakers);
  const speech = checkboxWrap('lp-japanese-speech', 'Use speech for translation', profile.japaneseSpeech);
  const match = checkboxWrap('lp-match-audio', 'Prefer matching audio and subtitle languages', profile.preferMatchingAudio);
  const audioMismatch = makeSelect([
    { value: 'analyze', label: 'Translate the usual subtitles and analyze audio' },
    { value: 'text', label: 'Translate the usual subtitles using text only' },
    { value: 'skip', label: 'Skip the file until matching subtitles are found' },
  ], profile.audioMismatch, { id: 'lp-audio-mismatch', class: 'input' });
  const audioOffline = makeSelect([
    { value: 'text', label: 'Continue with text only' },
    { value: 'wait', label: 'Wait and retry automatically' },
  ], profile.audioOffline, { id: 'lp-audio-offline', class: 'input' });

  const url = h('input', { id: 'audio-url', type: 'url', class: 'input', value: draft?.url ?? audio.url,
    placeholder: 'http://192.168.1.10:5761', autocomplete: 'off' });
  const token = h('input', { id: 'audio-token', type: 'password', class: 'input', autocomplete: 'new-password',
    value: draft?.token || '', placeholder: audio.hasToken ? 'Saved token ••••••••' : 'Enter token' });
  const interval = h('input', { id: 'audio-interval', type: 'number', class: 'input', min: 0, max: 86400,
    value: draft?.interval ?? audio.checkIntervalSeconds });
  const reset = checkboxWrap('audio-environment', 'Use Docker settings', draft?.reset);
  const status = h('div', { class: 'form-actions', role: 'status' });
  const feedback = h('span', { class: 'hint', role: 'status' });
  const test = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Test connection');
  refs.audio = { url, token, interval, reset, status, speech, match, audioSpeakersBox, audioMismatch, audioOffline };
  function connection() {
    if (reset.input.checked) return { useEnvironment: true };
    return { url: url.value.trim(), ...(token.value.trim() ? { token: token.value.trim() } : {}) };
  }
  function refresh() {
    url.disabled = token.disabled = reset.input.checked;
    feedback.textContent = '';
    token.placeholder = audio.hasToken && url.value.trim() === audio.url ? 'Saved token ••••••••' : 'Enter token';
  }
  for (const field of [url, token, reset.input]) field.addEventListener('input', refresh);
  refresh();
  test.addEventListener('click', async () => {
    test.disabled = true;
    feedback.textContent = 'Checking…';
    const audio = connection();
    try {
      const result = await api('/api/audio/test', { method: 'POST', body: { audio } });
      if (JSON.stringify(audio) !== JSON.stringify(connection())) return;
      const info = probeFeedback(result, 'Connected');
      feedback.textContent = [info.text, info.ok && mode(result)].filter(Boolean).join(' · ');
      if (result.target === 'saved' && !result.throttled) updateAudioHealth(result);
    } catch (err) {
      feedback.textContent = err.message;
    } finally {
      test.disabled = false;
    }
  });
  const save = saveButton('Save audio settings', async () => {
    if (!interval.value || !interval.checkValidity()) throw new Error('Enter a check interval from 0 to 86400 seconds.');
    await sctx.saveSettingsPayload({
      audio: { ...connection(), checkIntervalSeconds: Number(interval.value) },
      languageProfile: { japaneseSpeech: speech.input.checked, preferMatchingAudio: match.input.checked, audioSpeakers: audioSpeakersBox.input.checked,
        audioMismatch: audioMismatch.value, audioOffline: audioOffline.value },
    }, 'Audio settings saved');
  });
  host.append(
    sectionHead('Audio analysis', 'Choose voice matching, speech recognition, or both. Each runs before translation.'),
    h('div', { class: 'card settings-panel' },
      h('div', { class: 'field' }, audioSpeakersBox.label,
        h('span', { class: 'hint' }, 'Off by default. Sends one audio track per file to your service. Reuses saved voice timings for up to 90 days. Choose Clear audio analysis on a file to start fresh. Includes the speaker and listener check when context and a character list are available.')),
      h('div', { class: 'field' }, speech.label,
        h('span', { class: 'hint' }, 'Off by default. Uses the first supported tagged audio track for meaning. Subtitles supply timing and fallback text. Requires a compatible Inference Server. Active jobs shows both sources. Clear audio analysis removes saved transcripts.'),
        h('span', { class: 'hint' }, 'Expected model: ' + (languageProfile.speechModel || 'Qwen3-ASR-1.7B') +
          '. It must match the model on the Inference Server.'))),
    h('div', { class: 'card settings-panel' },
      h('h3', null, 'Audio service'), status,
      h('div', { class: 'form-grid' },
        fieldWrap('Service URL', url, { hint: 'Use the address your subtitle server can reach. Use plain HTTP only on a trusted network.' }),
        fieldWrap('Authentication token', token, { hint: 'Copy from service.token. Leave blank to keep the token for the same address. Enter it again for a new address.' })),
      audio.environmentUrl ? h('div', { class: 'field' }, reset.label,
        h('span', { class: 'hint' }, audio.fromEnvironment ? 'Currently using ' + audio.environmentUrl + ' from Docker.' : 'Restore ' + audio.environmentUrl + ' and its Docker token on save.')) : null,
      h('div', { class: 'form-actions' }, test, feedback),
      fieldWrap('Check interval (seconds)', interval, { hint: 'Check the saved service every 300 seconds by default. Use 0 to stop automatic checks or 60–86400 seconds. Tests do not send audio. The header shows audio status when either option is on. Test checks the service. The queue checks the configured speech model separately.' })),
    h('div', { class: 'card settings-panel' },
      h('h3', null, 'Track selection and queue'),
      h('div', { class: 'field' }, match.label, h('span', { class: 'hint' }, 'Off by default. For speech recognition, prefer a supported audio track with subtitles allowed by your source languages. Checks the default audio first. Otherwise keeps your usual subtitles. Manual subtitle selections stay in effect.')),
      h('p', { class: 'hint' }, 'For voice matching, include the spoken language in Language profile → Source languages for better timing. Matching subtitles take priority for translation, starting with the default audio track. Manual picks still win.'),
      h('div', { class: 'form-grid' },
        fieldWrap('If no subtitle matches the audio language', audioMismatch, { hint: 'Applies when voice matching is enabled. Text only also skips speech recognition on a mismatch.' }),
        fieldWrap('If the audio service is offline', audioOffline, { hint: 'By default a failed step falls back to subtitles. Wait retries the failed audio step at the backend check interval, including speech model errors.' }))),
    h('div', { class: 'settings-save-row' }, save));
  updateAudioHealth(audio.health);
}

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLanguageProfile } = require('../src/core/config');
const { selectSourceTrack } = require('../src/core/tracks');
const { alignVoices } = require('../src/core/audio-speakers');
const { mapSpeakers, speakerHints, voiceMatches, fallbackVoices } = require('../src/core/speakers');

test('audio settings are opt-in and only accept the documented choices', () => {
  const profile = normalizeLanguageProfile({ audioSpeakers: 'true', audioMismatch: 'bad', audioOffline: 'bad' });
  assert.equal(profile.audioSpeakers, false);
  assert.equal(profile.audioMismatch, 'analyze');
  assert.equal(profile.audioOffline, 'text');
  const enabled = normalizeLanguageProfile({ audioSpeakers: true, audioMismatch: 'skip', audioOffline: 'wait' });
  assert.equal(enabled.audioSpeakers, true);
  assert.equal(enabled.audioMismatch, 'skip');
  assert.equal(enabled.audioOffline, 'wait');
});

test('prefer default audio, then other matching audio, only within allowed languages', () => {
  const tracks = ['EN', 'JA', 'DE'].map((code) => ({
    language: { code }, id: code, dialogue: true, audioStreams: [{ code: 'DE' }, { code: 'JA' }],
  }));
  const profile = { targetLang: 'RU', sourceLanguages: ['EN', 'JA'] };
  const pick = (patch) => selectSourceTrack(tracks, { ...profile, ...patch });
  assert.equal(pick().track.id, 'EN');
  profile.audioSpeakers = true;
  assert.equal(pick().track.id, 'JA');
  assert.equal(pick({ sourceLanguages: ['JA', 'DE'] }).track.id, 'DE');
  profile.sourceLanguages = ['EN'];
  assert.equal(pick().track.id, 'EN');
  assert.equal(pick({ audioMismatch: 'text' }).track.id, 'EN');
  assert.equal(pick({ audioMismatch: 'skip' }).reason, 'no-audio-match');
  assert.equal(pick({ targetLang: 'JA' }).reason, 'target-subtitle-present');
});

test('cue alignment rejects overlaps, silence, short turns, malformed data and multiple speakers', () => {
  const cues = [0, 1, 2, 3, 4].map((i) => ({
    start: i * 1e6, end: (i + 1) * 1e6, lines: i === 4 ? ['- hi', '- bye'] : ['hi'],
  }));
  const turn = (start, end, speaker = 'SPEAKER_00') => ({ start, end, speaker });
  assert.deepEqual(alignVoices(cues, [turn(4, 5), turn(0, 0.8), turn(1, 2),
    turn(1.2, 1.7, 'SPEAKER_01'), turn(2, 2.2)]), { 0: 'SPEAKER_00' });
  assert.throws(() => alignVoices(cues, [turn(0, 1, 'C1')]));
});

test('voice evidence crosses mapping windows without overriding conflicting names or guessing listeners', async () => {
  const characters = [{ source: 'Aya', gender: 'female' }, { source: 'Ken', gender: 'male' }];
  const units = Array.from({ length: 30 }, (_, i) => ({ eventIndex: i, speaker: i < 2 ? 'Ken' : '', text: 'Hi' }));
  const voices = { 0: 'SPEAKER_01', 1: 'SPEAKER_01', 29: 'SPEAKER_01' };
  let last;
  const rows = await mapSpeakers({ units, characters, voices, signal: new AbortController().signal,
    progress() {}, client: { async identifySpeakers({ lines }) { last = lines.at(-1); return []; } } });
  assert.equal(last.speaker, 'C2');
  assert.equal(last.voice, 'SPEAKER_01');
  const { hints } = speakerHints(units, characters, rows);
  assert.equal(hints[29].speakerGender, 'male');
  assert.equal(hints[29].to, undefined);
  units[1].speaker = 'Aya';
  assert.deepEqual(voiceMatches(units, speakerHints(units, characters).hints, voices), {});
});

test('a disputed voice cannot reintroduce a reversed call before or after identification', async () => {
  const characters = [{ source: 'Ari' }, { source: 'Mia' }];
  const units = ['Hello.', 'Wait.', 'Stop, Ari!', 'Okay.', 'Hello.', 'Wait.', 'Fine.']
    .map((text, eventIndex) => ({ eventIndex, text, speaker: ['Ari', 'Ari', '', '', 'Mia', 'Mia', ''][eventIndex] }));
  const voices = units.map((_, i) => i < 4 ? 'A' : 'B');
  const options = { units, characters, voices, signal: new AbortController().signal, progress() {} };
  const fallback = fallbackVoices(units, characters, voices);
  assert.equal(fallback[2], undefined);
  assert.equal(fallback[3], undefined);
  assert.deepEqual(fallback[6], { voice: 'B', speaker: 'C2' });
  const rows = await mapSpeakers({ ...options, client: { async identifySpeakers({ lines }) {
    assert.equal(lines[2].speaker, undefined);
    assert.equal(lines[3].voice, undefined);
    assert.equal(lines[6].speaker, 'C2');
    return [{ n: 3, speaker: 'C1', to: 'C2', evidence: [3] }];
  } } });
  assert.deepEqual(rows, fallback);
  units[2].text = 'I saw Ari.';
  assert.equal(fallbackVoices(units, characters, voices)[3].speaker, 'C1');
  const conflict = await mapSpeakers({ ...options, client: { async identifySpeakers() {
    return [{ n: 3, to: 'C1', evidence: [3] }];
  } } });
  assert.deepEqual(conflict[2], { to: 'C1' });
  assert.equal(conflict[3], undefined);
});

test('no-match text, skip and default offline policies do not block unrelated work', async () => {
  const { Worker } = require('../src/core/worker');
  const events = [];
  const worker = {
    settings: { getAudioConnection: () => ({ url: '', token: '' }) },
    loader: { loadTrack: async () => ({ subtitle: { events: [] } }) },
    speakerProgress: (job, stage) => events.push(stage),
  };
  const track = { language: { code: 'EN' }, audioStreams: [{ code: 'JA', index: 1 }] };
  const run = (audioMismatch, manual = false) => Worker.prototype.prepareAudio.call(
    worker, { manual }, track, { audioMismatch }, new AbortController().signal);
  assert.equal((await run('skip')).skip, true);
  await run('skip', true);
  await run('text');
  assert.deepEqual(events, ['audio-skipped', 'audio-skipped']);
  const previous = process.env.AUDIO_ANALYSIS_URL;
  try {
    delete process.env.AUDIO_ANALYSIS_URL;
    assert.equal(await run('analyze'), undefined);
    assert.equal(events.at(-1), 'audio-fallback');
  } finally {
    if (previous !== undefined) process.env.AUDIO_ANALYSIS_URL = previous;
  }
});

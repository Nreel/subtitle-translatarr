'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { resolveTools } = require('../src/core/ffmpeg');
const {
  classifyDialogueHints,
  classifyTrackFlags,
  detectAssDialogue,
  probeVideoFile,
  selectSourceTrack,
  hasTargetSubtitle,
  episodeLabel,
  findVideoFiles,
  TrackLoader,
} = require('../src/core/tracks');
const { makeVideoFixtures, writeSidecar, ASS_EN, SRT_EN, SRT_IT } = require('./helpers/fixtures');

const tools = resolveTools();

function tempDir(prefix = 'subtitle-translator-tracks-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTrack(overrides = {}) {
  return {
    id: overrides.id ?? 'track',
    translatable: true,
    format: 'srt',
    language: { code: 'EN' },
    dialogue: null,
    order: 0,
    ...overrides,
  };
}

test('classifyDialogueHints uses positive tokens first then negative tokens', () => {
  assert.equal(classifyDialogueHints({ fileName: 'Show.S01E01.Dialogue.en.srt' }), true);
  assert.equal(classifyDialogueHints({ fileName: 'video.mkv', title: 'Dialog track' }), true);
  assert.equal(classifyDialogueHints({ fileName: 'Show.S01E01.Signs.en.ass' }), false);
  assert.equal(classifyDialogueHints({ fileName: 'video.mkv', title: 'Songs & Karaoke' }), false);
  assert.equal(classifyDialogueHints({ fileName: 'video.en.op.srt' }), false);
  assert.equal(classifyDialogueHints({ fileName: 'video.en.nced.srt' }), false);
  assert.equal(classifyDialogueHints({ fileName: 'video.en.srt', title: 'Dialogue Signs' }), true);
  assert.equal(classifyDialogueHints({ fileName: 'video.en.srt', title: null }), null);
});

test('detectAssDialogue classifies ASS styles', () => {
  const makeAss = (styles) => {
    const lines = styles.map((style, index) => `Dialogue: 0,0:00:0${index}.00,0:00:0${index + 1}.00,${style},,0,0,0,,Line ${index}`);
    return `[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${lines.join('\n')}\n`;
  };
  assert.equal(detectAssDialogue(ASS_EN), true);
  assert.equal(detectAssDialogue(makeAss(['Signs', 'Signs'])), false);
  assert.equal(detectAssDialogue(makeAss(['Default', 'Signs', 'Signs'])), false);
  assert.equal(detectAssDialogue(makeAss(['Default', 'Signs'])), true);
  assert.equal(detectAssDialogue(makeAss(['Custom'])), true);
  assert.equal(detectAssDialogue(makeAss([''])), true);
  assert.equal(detectAssDialogue('[Script Info]\nScriptType: v4.00+\n\n[Events]\n'), null);
  const mixed = `[Script Info]
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,This is a real dialogue line with words
Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,Another real dialogue line
Dialogue: 0,0:00:01.00,0:00:01.10,Glow,,0,0,0,fx,7
Dialogue: 0,0:00:01.00,0:00:01.10,ED-TL,,0,0,0,,x
Dialogue: 0,0:00:01.00,0:00:01.10,ED-TL,,0,0,0,,y
`;
  assert.equal(detectAssDialogue(mixed), true, 'effect particles are ignored and longer dialogue outweighs tiny sign fragments');
});

test('selectSourceTrack handles missing target and present target including images', () => {
  const tracks = [
    makeTrack({ id: 'img', kind: 'image', translatable: false, language: { code: 'IT' } }),
    makeTrack({ id: 'en', language: { code: 'EN' } }),
  ];
  assert.deepEqual(selectSourceTrack(tracks, { targetLang: '', sourceLanguages: ['EN'] }), {
    action: 'skip',
    reason: 'no-target-language',
    targetPresent: false,
    track: null,
    sourceLang: null,
  });
  assert.deepEqual(selectSourceTrack(tracks, { targetLang: 'it', sourceLanguages: ['EN'] }), {
    action: 'skip',
    reason: 'target-subtitle-present',
    targetPresent: true,
    track: null,
    sourceLang: null,
  });
  assert.equal(hasTargetSubtitle(tracks, 'IT'), true);
  assert.equal(hasTargetSubtitle(tracks, ''), false);
});

test('selectSourceTrack follows source language priority and reports candidates', () => {
  const tracks = [
    makeTrack({ id: 'en-1', language: { code: 'EN' }, order: 0 }),
    makeTrack({ id: 'ja-1', language: { code: 'JA' }, order: 1 }),
    makeTrack({ id: 'en-2', language: { code: 'EN-US' }, order: 2 }),
  ];
  const result = selectSourceTrack(tracks, {
    targetLang: 'DE',
    sourceLanguages: ['JA', 'EN'],
  });
  assert.equal(result.action, 'translate');
  assert.equal(result.track.id, 'ja-1');
  assert.equal(result.sourceLang, 'JA');
  assert.equal(result.targetPresent, false);
  assert.deepEqual(result.candidates, ['ja-1']);

  const fallback = selectSourceTrack(tracks, {
    targetLang: 'DE',
    sourceLanguages: ['FR', 'EN'],
  });
  assert.equal(fallback.track.id, 'en-1');
  assert.equal(fallback.sourceLang, 'EN');
  assert.deepEqual(fallback.candidates, ['en-1', 'en-2']);

  const none = selectSourceTrack(tracks, { targetLang: 'DE', sourceLanguages: ['FR', 'RU'] });
  assert.deepEqual(none, {
    action: 'skip',
    reason: 'no-source-track',
    targetPresent: false,
    track: null,
    sourceLang: null,
  });
});

test('selectSourceTrack prefers dialogue, then unknown, and honors preferDialogue=false', () => {
  const explicitDialogue = makeTrack({ id: 'dialogue', dialogue: true, order: 5 });
  const unknown = makeTrack({ id: 'unknown', dialogue: null, order: 1 });
  const signs = makeTrack({ id: 'signs', dialogue: false, order: 0 });

  const pref = selectSourceTrack([signs, unknown, explicitDialogue], {
    targetLang: 'DE',
    sourceLanguages: ['EN'],
  });
  assert.equal(pref.track.id, 'dialogue');

  const unknownFallback = selectSourceTrack([signs, unknown], {
    targetLang: 'DE',
    sourceLanguages: ['EN'],
  });
  assert.equal(unknownFallback.track.id, 'unknown');

  const onlySigns = selectSourceTrack([signs], {
    targetLang: 'DE',
    sourceLanguages: ['EN'],
  });
  assert.equal(onlySigns.track.id, 'signs');

  const noPreference = selectSourceTrack([signs, unknown, explicitDialogue], {
    targetLang: 'DE',
    sourceLanguages: ['EN'],
    preferDialogue: false,
  });
  assert.equal(noPreference.track.id, 'signs');
});

test('classifyTrackFlags detects SDH, forced, and commentary hints/flags', () => {
  assert.deepEqual(classifyTrackFlags({ title: 'English (SDH)' }), { forced: false, commentary: false, sdh: true });
  assert.deepEqual(classifyTrackFlags({ forced: true, hearingImpaired: true }), { forced: true, commentary: false, sdh: true });
  assert.deepEqual(classifyTrackFlags({ title: 'English Commentary', commentary: true }), { forced: false, commentary: true, sdh: false });
  assert.deepEqual(
    classifyTrackFlags({ source: 'sidecar', fileName: 'Show.S01E01.en.forced.srt' }, 'Show.S01E01'),
    { forced: true, commentary: false, sdh: false },
  );
  assert.deepEqual(
    classifyTrackFlags({ source: 'sidecar', fileName: 'Show.S01E01.en.sdh.srt' }, 'Show.S01E01'),
    { forced: false, commentary: false, sdh: true },
  );
  assert.equal(
    classifyTrackFlags({ source: 'embedded', fileName: 'Hi.Score.Girl.mkv' }, 'Hi.Score.Girl').sdh,
    false,
    'the video filename is not treated as an SDH hint',
  );
});

test('selectSourceTrack falls back to the next source language when a language only has non-dialogue tracks', () => {
  const enSigns = makeTrack({ id: 'en-signs', language: { code: 'EN' }, dialogue: false, order: 0 });
  const jaSubs = makeTrack({ id: 'ja-subs', language: { code: 'JA' }, dialogue: null, order: 1 });
  const tracks = [enSigns, jaSubs];
  for (const trackPreference of ['standard', 'sdh', 'dialogue']) {
    const picked = selectSourceTrack(tracks, {
      targetLang: 'RU',
      sourceLanguages: ['EN', 'JA'],
      trackPreference,
    });
    assert.equal(picked.action, 'translate');
    assert.equal(picked.track.id, 'ja-subs', `${trackPreference} skips EN signs-only for JA`);
    assert.equal(picked.sourceLang, 'JA');
    assert.deepEqual(picked.candidates, ['ja-subs']);
  }

  const first = selectSourceTrack(tracks, {
    targetLang: 'RU',
    sourceLanguages: ['EN', 'JA'],
    trackPreference: 'first',
  });
  assert.equal(first.track.id, 'en-signs', 'first still picks the first matching EN track');

  const onlySigns = selectSourceTrack([enSigns], {
    targetLang: 'RU',
    sourceLanguages: ['EN', 'JA'],
    trackPreference: 'standard',
  });
  assert.equal(onlySigns.track.id, 'en-signs', 'non-dialogue track remains last resort when nothing else exists');
});

test('selectSourceTrack prefers tagged source tracks and falls back to untagged tracks', () => {
  const taggedJa = makeTrack({ id: 'ja', language: { code: 'JA' }, dialogue: true, order: 2 });
  const untaggedDialogue = makeTrack({ id: 'und-dialogue', language: null, dialogue: true, order: 3 });
  const untaggedUnknown = makeTrack({ id: 'und-unknown', language: { code: null, tag: null }, dialogue: null, order: 0 });
  const untaggedSigns = makeTrack({ id: 'und-signs', language: null, dialogue: false, order: 1 });

  const taggedWins = selectSourceTrack([untaggedDialogue, taggedJa], {
    targetLang: 'RU',
    sourceLanguages: ['EN', 'JA'],
  });
  assert.equal(taggedWins.track.id, 'ja');
  assert.equal(taggedWins.sourceLang, 'JA');

  const fallback = selectSourceTrack([untaggedUnknown, untaggedDialogue, untaggedSigns], {
    targetLang: 'RU',
    sourceLanguages: ['EN', 'JA'],
  });
  assert.equal(fallback.action, 'translate');
  assert.equal(fallback.track.id, 'und-dialogue');
  assert.equal(fallback.sourceLang, null);

  const onlySigns = selectSourceTrack([untaggedSigns], {
    targetLang: 'RU',
    sourceLanguages: ['EN'],
  });
  assert.equal(onlySigns.track.id, 'und-signs', 'untagged track remains last resort');

  const emptyProfile = selectSourceTrack([untaggedDialogue], {
    targetLang: 'RU',
    sourceLanguages: [],
  });
  assert.equal(emptyProfile.reason, 'no-source-track', 'empty source list stays manual-only');
});

test('selectSourceTrack uses guessed untagged languages and honors untaggedSubtitleMode', () => {
  const guessedEn = makeTrack({
    id: 'und-en', language: null, guess: { code: 'EN', name: 'English' }, dialogue: true, order: 0,
  });
  const guessedRu = makeTrack({
    id: 'und-ru', language: null, guess: { code: 'RU', name: 'Russian' }, dialogue: true, order: 0,
  });
  const base = { targetLang: 'RU', sourceLanguages: ['JA', 'EN'] };

  const byGuess = selectSourceTrack([guessedEn], base);
  assert.equal(byGuess.action, 'translate');
  assert.equal(byGuess.track.id, 'und-en');
  assert.equal(byGuess.sourceLang, 'EN');

  assert.equal(
    selectSourceTrack([guessedRu], { ...base, sourceLangMode: 'guess' }).reason,
    'target-subtitle-present',
    'guessed target language is detected as an existing target subtitle',
  );

  const skipped = selectSourceTrack([guessedEn], { ...base, untaggedSubtitleMode: 'skip' });
  assert.equal(skipped.action, 'skip');
  assert.equal(skipped.reason, 'no-source-track', 'skip policy ignores untagged tracks even when a guess exists');
  assert.equal(
    selectSourceTrack([guessedRu], { ...base, sourceLangMode: 'guess', untaggedSubtitleMode: 'skip' }).reason,
    'no-source-track',
    'skip policy does not infer a target subtitle from an untagged guess',
  );
});

test('selectSourceTrack honors standard, sdh, dialogue, and first preferences', () => {
  const tracks = [
    makeTrack({ id: 'signs', dialogue: false, order: 0 }),
    makeTrack({ id: 'sdh', dialogue: true, sdh: true, order: 1 }),
    makeTrack({ id: 'normal', dialogue: true, sdh: false, order: 2 }),
  ];
  const base = { targetLang: 'DE', sourceLanguages: ['EN'] };
  assert.equal(selectSourceTrack(tracks, { ...base, trackPreference: 'standard' }).track.id, 'normal');
  assert.equal(selectSourceTrack(tracks, { ...base, trackPreference: 'sdh' }).track.id, 'sdh');
  assert.equal(selectSourceTrack(tracks, { ...base, trackPreference: 'dialogue' }).track.id, 'sdh');
  assert.equal(selectSourceTrack(tracks, { ...base, trackPreference: 'first' }).track.id, 'signs');
});

test('selectSourceTrack breaks order ties by original order', () => {
  const first = makeTrack({ id: 'a', order: 2 });
  const second = makeTrack({ id: 'b', order: 2 });
  const third = makeTrack({ id: 'c', order: 1 });
  const result = selectSourceTrack([first, second, third], {
    targetLang: 'DE',
    sourceLanguages: ['EN'],
  });
  assert.equal(result.track.id, 'c');
  const tied = selectSourceTrack([first, second], {
    targetLang: 'DE',
    sourceLanguages: ['EN'],
  });
  assert.equal(tied.track.id, 'a');
});

test('episodeLabel formats season and episode numbers', () => {
  assert.equal(episodeLabel(1, 2), 'S01E02');
  assert.equal(episodeLabel(12, 7, 'Pilot'), 'S12E07 - Pilot');
  assert.equal(episodeLabel(null, 3), 'E03');
  assert.equal(episodeLabel(null, 3, 'Pilot'), 'E03 - Pilot');
  assert.equal(episodeLabel(1, null), '');
  assert.equal(episodeLabel(null, null, 'Pilot'), '');
  assert.equal(episodeLabel(1, 2, '   '), 'S01E02');
});

test('findVideoFiles walks recursively and skips hidden entries and deep folders', () => {
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'Season 1'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.hidden'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Season 1', 'Level 2'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'root.mkv'), '');
  fs.writeFileSync(path.join(dir, 'notes.txt'), '');
  fs.writeFileSync(path.join(dir, '.hidden.mkv'), '');
  fs.writeFileSync(path.join(dir, '.hidden', 'secret.mkv'), '');
  fs.writeFileSync(path.join(dir, 'Season 1', 'ep.mp4'), '');
  fs.writeFileSync(path.join(dir, 'Season 1', 'Level 2', 'deep.mkv'), '');

  const all = findVideoFiles(dir);
  assert.deepEqual(all, [
    path.join(dir, 'Season 1', 'Level 2', 'deep.mkv'),
    path.join(dir, 'Season 1', 'ep.mp4'),
    path.join(dir, 'root.mkv'),
  ].sort());

  const shallow = findVideoFiles(dir, { maxDepth: 1 });
  assert.deepEqual(shallow, [
    path.join(dir, 'Season 1', 'ep.mp4'),
    path.join(dir, 'root.mkv'),
  ].sort());

  assert.deepEqual(findVideoFiles(path.join(dir, 'missing')), []);
  const controller = new AbortController();
  controller.abort();
  assert.throws(() => findVideoFiles(dir, { signal: controller.signal }), /cancelled/);
});

const CUSTOM_ASS = `[Script Info]
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Signs,,0,0,0,,A sign on the wall
Dialogue: 0,0:00:02.00,0:00:03.00,Signs,,0,0,0,,Another sign
`;

test('TrackLoader loads sidecars with caching and clearCache', async () => {
  const dir = tempDir();
  const srtPath = path.join(dir, 'video.en.srt');
  const assPath = path.join(dir, 'video.signs.ass');
  fs.writeFileSync(srtPath, '1\n00:00:01,000 --> 00:00:02,000\nAre you coming to the club room?\n');
  fs.writeFileSync(assPath, CUSTOM_ASS);
  const loader = new TrackLoader({ tools, cacheDir: path.join(dir, '.cache') });

  const srtTrack = {
    id: `${path.join(dir, 'video.mkv')}::fvideo.en.srt`,
    videoPath: path.join(dir, 'video.mkv'),
    source: 'sidecar',
    path: srtPath,
    format: 'srt',
    translatable: true,
    reason: null,
  };
  const loaded = await loader.loadTrack(srtTrack);
  assert.equal(loaded.format, 'srt');
  assert.ok(loaded.chars > 0);
  assert.deepEqual(loaded.preview, ['Are you coming to the club room?']);
  assert.equal(loaded.guess?.code, 'EN');
  assert.equal(loaded.empty, false);
  assert.equal(await loader.loadTrack(srtTrack), loaded);

  fs.writeFileSync(srtPath, '1\n00:00:01,000 --> 00:00:02,000\nChanged line\n');
  const refreshed = await loader.loadTrack(srtTrack);
  assert.notEqual(refreshed, loaded);
  assert.deepEqual(refreshed.preview, ['Changed line']);

  const assTrack = {
    id: 'ass-track',
    videoPath: path.join(dir, 'video.mkv'),
    source: 'sidecar',
    path: assPath,
    format: 'ass',
    translatable: true,
    reason: null,
  };
  const lines = await loader.sampleLines([assTrack]);
  assert.deepEqual(lines, ['A sign on the wall', 'Another sign']);

  await assert.rejects(
    () => loader.loadTrack({ id: 'bad', source: 'sidecar', path: srtPath, format: 'srt', translatable: false, reason: 'nope' }),
    /nope/,
  );

  loader.clearCache();
  fs.writeFileSync(srtPath, '1\n00:00:01,000 --> 00:00:02,000\nFresh line\n');
  const fresh = await loader.loadTrack(srtTrack);
  assert.deepEqual(fresh.preview, ['Fresh line']);
});

test('TrackLoader sampleLines dedupes, skips failures, prefers dialogue styles, and caps output', async () => {
  const dir = tempDir();
  const mixedAss = `[Script Info]
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Signs,,0,0,0,,Sign text
Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,Hello World
Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,hello world
Dialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,Second line
`;
  const assPath = path.join(dir, 'video.en.ass');
  const srtPath = path.join(dir, 'video.it.srt');
  fs.writeFileSync(assPath, mixedAss);
  fs.writeFileSync(srtPath, SRT_IT);
  const loader = new TrackLoader({ tools, cacheDir: path.join(dir, '.cache') });

  const assTrack = {
    id: 'ass',
    source: 'sidecar',
    path: assPath,
    format: 'ass',
    translatable: true,
    order: 0,
  };
  const srtTrack = {
    id: 'srt',
    source: 'sidecar',
    path: srtPath,
    format: 'srt',
    translatable: true,
    order: 1,
  };
  const broken = {
    id: 'broken',
    source: 'sidecar',
    path: path.join(dir, 'missing.srt'),
    format: 'srt',
    translatable: true,
    order: 2,
  };

  const lines = await loader.sampleLines([broken, assTrack, srtTrack]);
  assert.deepEqual(lines, ['Hello World', 'Second line', 'Ciao, come stai?', 'Sto bene, grazie.']);

  const cappedLines = await loader.sampleLines([assTrack, srtTrack], { maxLines: 2 });
  assert.deepEqual(cappedLines, ['Hello World', 'Ciao, come stai?']);

  const cappedChars = await loader.sampleLines([assTrack, srtTrack], { maxChars: 12 });
  assert.deepEqual(cappedChars, ['Hello World']);
});

test('probeVideoFile detects embedded streams, sidecars, languages, order, and dialogue', async (t) => {
  if (!tools.ffmpeg) return t.skip(tools.error ?? 'ffmpeg not available');
  const dir = tempDir();
  const { video } = await makeVideoFixtures(dir, tools);
  writeSidecar(dir, 'video.it.srt');

  const file = await probeVideoFile(video, tools, { cacheDir: path.join(dir, '.cache') });
  assert.equal(file.path, video);
  assert.equal(file.name, 'video.mkv');
  assert.ok(file.size > 0);
  assert.ok(file.mtimeMs > 0);
  assert.equal(file.tracks.length, 3);

  const [ass, srt, sidecar] = file.tracks;
  assert.equal(ass.id, `${video}::s0`);
  assert.equal(ass.kind, 'embedded');
  assert.equal(ass.source, 'embedded');
  assert.equal(ass.ordinal, 0);
  assert.equal(ass.format, 'ass');
  assert.deepEqual(ass.language, { code: 'EN', tag: 'eng', origin: 'embedded' });
  assert.equal(ass.translatable, true);
  assert.equal(ass.reason, null);
  assert.equal(ass.dialogue, true);
  assert.equal(ass.forced, false);
  assert.equal(ass.sdh, false);
  assert.equal(ass.commentary, false);
  assert.equal(ass.order, 0);

  assert.equal(srt.id, `${video}::s1`);
  assert.equal(srt.kind, 'embedded');
  assert.equal(srt.ordinal, 1);
  assert.equal(srt.format, 'srt');
  assert.equal(srt.language, null);
  assert.equal(srt.dialogue, null);
  assert.equal(srt.order, 1);

  assert.equal(sidecar.id, `${video}::fvideo.it.srt`);
  assert.equal(sidecar.kind, 'sidecar');
  assert.equal(sidecar.source, 'sidecar');
  assert.equal(sidecar.fileName, 'video.it.srt');
  assert.equal(sidecar.path, path.join(dir, 'video.it.srt'));
  assert.equal(sidecar.format, 'srt');
  assert.deepEqual(sidecar.language, { code: 'IT', tag: 'it', origin: 'filename' });
  assert.equal(sidecar.dialogue, null);
  assert.equal(sidecar.order, 2);

  assert.equal(
    selectSourceTrack(file.tracks, { targetLang: 'IT', sourceLanguages: ['EN'] }).reason,
    'target-subtitle-present',
  );
  const toGerman = selectSourceTrack(file.tracks, { targetLang: 'DE', sourceLanguages: ['JA', 'EN'] });
  assert.equal(toGerman.action, 'translate');
  assert.equal(toGerman.track.id, ass.id);
  assert.equal(toGerman.sourceLang, 'EN');
  assert.deepEqual(toGerman.candidates, [ass.id]);

  const untaggedFallback = selectSourceTrack(file.tracks, { targetLang: 'RU', sourceLanguages: ['JA'] });
  assert.equal(untaggedFallback.action, 'translate');
  assert.equal(untaggedFallback.track.id, srt.id, 'untagged embedded track is used when no tagged source language matches');
  assert.equal(untaggedFallback.sourceLang, null);
  assert.deepEqual(untaggedFallback.candidates, [srt.id]);

  const noSource = selectSourceTrack(
    file.tracks.filter((track) => track.id !== srt.id),
    { targetLang: 'RU', sourceLanguages: ['JA'] },
  );
  assert.equal(noSource.reason, 'no-source-track');

  const loader = new TrackLoader({ tools, cacheDir: path.join(dir, '.cache') });
  const loaded = await loader.loadTrack(ass, { previewLines: 2 });
  assert.equal(loaded.format, 'ass');
  assert.deepEqual(loaded.preview, ['Hello, world', 'The meeting starts now']);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.cache')), [], 'extraction temp file removed');

  const lines = await loader.sampleLines(file.tracks);
  assert.ok(lines.includes('Hello, world'));
  assert.ok(lines.includes('Ciao, come stai?'));
});

test('probeVideoFile guesses untagged embedded and sidecar languages when enabled', async (t) => {
  if (!tools.ffmpeg) return t.skip(tools.error ?? 'ffmpeg not available');
  const dir = tempDir();
  const { video } = await makeVideoFixtures(dir, tools);
  writeSidecar(dir, 'video.und.srt', SRT_EN);

  const plain = await probeVideoFile(video, tools, { cacheDir: path.join(dir, '.cache') });
  assert.equal(plain.tracks.find((track) => track.format === 'srt' && track.source === 'embedded').guess, undefined);
  assert.equal(plain.tracks.find((track) => track.fileName === 'video.und.srt').guess, undefined);

  const guessed = await probeVideoFile(video, tools, {
    cacheDir: path.join(dir, '.cache'),
    guessUntaggedLanguage: true,
  });
  const embeddedSrt = guessed.tracks.find((track) => track.format === 'srt' && track.source === 'embedded');
  assert.equal(embeddedSrt.language, null);
  assert.equal(embeddedSrt.guess?.code, 'EN');
  const untaggedSidecar = guessed.tracks.find((track) => track.fileName === 'video.und.srt');
  assert.equal(untaggedSidecar.language?.code, null);
  assert.equal(untaggedSidecar.guess?.code, 'EN');
  const taggedAss = guessed.tracks.find((track) => track.format === 'ass' && track.source === 'embedded');
  assert.equal(taggedAss.guess, undefined, 'tagged tracks keep metadata language');
});

test('probeVideoFile throws for a missing video file', async () => {
  const dir = tempDir();
  await assert.rejects(
    () => probeVideoFile(path.join(dir, 'missing.mkv'), tools),
    /ENOENT|no such file/i,
  );
});

test('previewTrack honors line limits, 0 returns all lines, and embedded vtt/ass previews work', async (t) => {
  if (!tools.ffmpeg) return t.skip(tools.error ?? 'ffmpeg not available');
  const dir = tempDir();
  const { video } = await makeVideoFixtures(dir, tools);
  const srtLines = Array.from({ length: 8 }, (_, i) => `Line ${i + 1}`);
  const sidecarPath = path.join(dir, 'video.de.srt');
  fs.writeFileSync(sidecarPath, srtLines.map((line, i) => `${i + 1}\n00:00:0${i % 9},000 --> 00:00:0${i % 9},500\n${line}\n`).join('\n'), 'utf8');
  const sidecar = {
    id: `${video}::fvideo.de.srt`,
    videoPath: video,
    source: 'sidecar',
    path: sidecarPath,
    format: 'srt',
    translatable: true,
    order: 3,
  };
  const loader = new TrackLoader({ tools, cacheDir: path.join(dir, '.cache') });
  const capped = await loader.previewTrack(sidecar, { previewLines: 3 });
  assert.deepEqual(capped.preview, ['Line 1', 'Line 2', 'Line 3']);
  assert.equal(capped.lineLimit, 3);
  assert.equal(capped.partial, false);

  const all = await loader.previewTrack(sidecar, { previewLines: 0 });
  assert.deepEqual(all.preview, srtLines);
  assert.equal(all.lineLimit, 0);

  const file = await probeVideoFile(video, tools);
  const ass = file.tracks.find((track) => track.format === 'ass');
  const embeddedComplete = await loader.previewTrack(ass, { previewLines: 2, timeoutMs: 5000 });
  assert.equal(embeddedComplete.partial, false, 'short track was fully read, not cut short');
  assert.deepEqual(embeddedComplete.preview, ['Hello, world', 'The meeting starts now']);
  assert.equal(embeddedComplete.lineLimit, 2);
  const embeddedEarly = await loader.previewTrack(ass, { previewLines: 2, timeoutMs: 5000, maxChars: 1 });
  assert.equal(embeddedEarly.partial, true, 'forced early stop reports partial');
  assert.ok(Array.isArray(embeddedEarly.preview));
  const embeddedAll = await loader.previewTrack(ass, { previewLines: 0, timeoutMs: 5000 });
  assert.deepEqual(embeddedAll.preview, ['Hello, world', 'The meeting starts now', 'Line one', 'Line two']);
  assert.equal(embeddedAll.partial, false);

  // A VTT preview exercises the webvtt muxer; ordinal 1 is an SRT stream.
  const embeddedSrt = file.tracks.find((track) => track.format === 'srt');
  const vttPreview = await loader.previewTrack({ ...embeddedSrt, format: 'vtt' }, { previewLines: 5, timeoutMs: 5000 });
  assert.ok(vttPreview.preview.includes('Are you coming to the club room?'));
});

test('findVideoFiles ignores generated subtitle-translator temp files', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'real.mkv'), '');
  fs.writeFileSync(path.join(dir, 'real.subtitle-translator-123-0.tmp.mkv'), '');
  assert.deepEqual(findVideoFiles(dir).map((file) => path.basename(file)), ['real.mkv']);
});

test('season sampler covers multiple scenes even when one episode fills the budget', async () => {
  const loader = new TrackLoader();
  loader.loadTrack = async (id) => ({ subtitle: { events: Array.from({ length: 420 }, (_, i) =>
    ({ lines: [id + ' ' + i], speaker: 'Aya' })) } });
  const lines = await loader.sampleLines(['ep1', 'ep2', 'ep3']);
  assert.ok(lines.length <= 400);
  assert.ok(lines.join('').length <= 12000);
  for (const episode of ['ep1', 'ep2', 'ep3']) {
    assert.ok(lines.includes('[Aya] ' + episode + ' 0'));
    assert.ok(lines.includes('[Aya] ' + episode + ' 280'));
  }
});

test('Chinese source scripts retain priority even with generic audio, content guesses and strict matching', () => {
  const tracks = ['ZH', 'ZH-HANS', 'ZH-HANT'].map((code, order) =>
    makeTrack({ id: code, language: { code }, order, audioStreams: [{ code: 'ZH', index: 1 }], guess: { code: 'ZH' } }));
  const pick = (sourceLanguages, list = tracks) => selectSourceTrack(list, {
    sourceLanguages, targetLang: 'IT', audioSpeakers: true, audioMismatch: 'skip', sourceLangMode: 'guess',
  }).track?.id;
  assert.equal(pick(['ZH-HANT', 'ZH-HANS']), 'ZH-HANT');
  assert.equal(pick(['ZH-HANS', 'ZH-HANT']), 'ZH-HANS');
  assert.equal(pick(['ZH-HANT', 'ZH-HANS'], tracks.slice(0, 2)), 'ZH-HANS');
  assert.equal(pick(['ZH-HANT'], tracks.slice(0, 2)), undefined);
  assert.equal(pick(['ZH'], tracks.slice(1)), 'ZH-HANS');
});

test('track hints ignore the video title, respect suffixes and distinguish Hindi from HI', () => {
  const track = { source: 'sidecar', fileName: 'Signs.hi.srt', languageTag: 'hi' };
  assert.equal(classifyDialogueHints(track, 'Signs'), null);
  assert.equal(classifyTrackFlags(track, 'Signs').sdh, false);
  assert.equal(classifyTrackFlags({ ...track, fileName: 'Signs.en.hi.srt', languageTag: 'en' }, 'Signs').sdh, true);
  assert.equal(classifyDialogueHints({ ...track, fileName: 'Signs.en.dialogue.srt' }, 'Signs'), true);
  assert.equal(classifyDialogueHints({ source: 'embedded', fileName: 'Dialogue.mkv', title: 'Songs' }, 'Dialogue'), false);
  const line = style => '[Events]\nDialogue: 0,0:00:00.00,0:00:02.00,' + style + ',,0,0,0,,Hello there';
  assert.equal(detectAssDialogue(line('Red')), true);
  assert.equal(detectAssDialogue(line('ED1')), null, 'credits are filtered before scoring');
});

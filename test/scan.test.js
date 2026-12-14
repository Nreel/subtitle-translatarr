'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { resolveTools, execFile } = require('../src/core/ffmpeg');
const { ScanService, unsupportedReason } = require('../src/core/scan');
const { makeVideoFixtures, writeSidecar } = require('./helpers/fixtures');

const tools = resolveTools();

async function scanned(dir, includeSubfolders = false) {
  const scan = new ScanService({ tools, cacheDir: path.join(dir, '.cache') });
  const result = await scan.scan({ folder: dir, includeSubfolders });
  return { scan, result };
}

test('ffmpeg and ffprobe are available in the test environment', () => {
  assert.ok(tools.ffmpeg, tools.error ?? 'ffmpeg found');
  assert.ok(tools.ffprobe, tools.error ?? 'ffprobe found');
});

test('scan lists embedded streams and sidecars with languages', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-scan-'));
  const { video } = await makeVideoFixtures(dir);
  writeSidecar(dir, 'video.it.srt');

  const { result } = await scanned(dir);
  assert.equal(result.files.length, 1);
  const file = result.files[0];
  assert.equal(file.name, 'video.mkv');
  assert.equal(file.tracks.length, 3);

  const ass = file.tracks.find((track) => track.format === 'ass');
  assert.equal(ass.language.code, 'EN');
  assert.equal(ass.translatable, true);

  const untagged = file.tracks.find((track) => track.source === 'embedded' && track.format === 'srt');
  assert.equal(untagged.language, null, 'untagged stream has no language');

  const sidecar = file.tracks.find((track) => track.source === 'sidecar');
  assert.equal(sidecar.fileName, 'video.it.srt');
  assert.equal(sidecar.language.code, 'IT');
});

test('subfolder scanning is opt-in', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-scan-sub-'));
  const nested = path.join(dir, 'Season 01');
  await makeVideoFixtures(nested);

  const shallow = await scanned(dir, false);
  assert.equal(shallow.result.files.length, 0);

  const deep = await scanned(dir, true);
  assert.equal(deep.result.files.length, 1);
  assert.equal(deep.result.files[0].path, path.join(nested, 'video.mkv'));
});

test('preview returns text lines and a language guess', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-preview-'));
  const { video } = await makeVideoFixtures(dir);
  writeSidecar(dir, 'video.it.srt');
  const { scan, result } = await scanned(dir);
  const file = result.files[0];

  const untagged = file.tracks.find((track) => track.source === 'embedded' && track.format === 'srt');
  const loaded = await scan.loadTrack(untagged);
  assert.equal(loaded.format, 'srt');
  assert.ok(loaded.chars > 0);
  assert.ok(loaded.preview.length >= 1);
  assert.equal(loaded.guess?.code, 'EN', 'untagged English track is guessed from content');
  assert.equal(loaded.subtitle.events.length, 2);
  assert.ok(loaded.preview[0].includes('club room'));

  const sidecar = file.tracks.find((track) => track.source === 'sidecar');
  const italian = await scan.loadTrack(sidecar);
  assert.equal(italian.guess?.code, 'IT');
});

test('ASS markup never reaches the preview or the units', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-markup-'));
  await makeVideoFixtures(dir);
  const { scan, result } = await scanned(dir);
  const ass = result.files[0].tracks.find((track) => track.format === 'ass');

  const loaded = await scan.loadTrack(ass);
  assert.ok(!loaded.preview.some((line) => line.includes('{') || line.includes('<')));
  const { toUnits } = require('../src/core/subtitle');
  assert.deepEqual(toUnits(loaded.subtitle).map((unit) => unit.text), ['Hello, world', 'The meeting starts now', 'Line one', 'Line two']);
});

test('estimate sums characters across selected tracks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-estimate-'));
  await makeVideoFixtures(dir);
  writeSidecar(dir, 'video.it.srt');
  const { scan, result } = await scanned(dir);
  const tracks = result.files[0].tracks;

  const events = [];
  const estimate = await scan.estimate(tracks, { emit: (event) => events.push(event) });
  assert.equal(estimate.tracks, 3);
  assert.ok(estimate.chars > 0);
  assert.equal(events.filter((event) => event.type === 'estimate:track').length, 3);
});

test('image and unknown codecs are refused with a reason', () => {
  assert.match(unsupportedReason({ kind: 'image', codec: 'pgs_subtitle' }), /OCR/);
  assert.match(unsupportedReason({ kind: 'unsupported', codec: 'weird_sub' }), /not a text format/);
  assert.equal(unsupportedReason({ kind: 'embedded', codec: 'ass' }), null);
});

test('cache is reused until the video changes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-cache-'));
  const { video } = await makeVideoFixtures(dir);
  writeSidecar(dir, 'video.it.srt');
  const { scan, result } = await scanned(dir);
  const track = result.files[0].tracks.find((entry) => entry.format === 'ass');

  const first = await scan.loadTrack(track);
  const second = await scan.loadTrack(track);
  assert.equal(first, second, 'same object reused from cache');

  fs.writeFileSync(path.join(dir, 'video.it.srt'), '1\n00:00:01,000 --> 00:00:02,000\nchanged\n');
  const sidecar = result.files[0].tracks.find((entry) => entry.source === 'sidecar');
  const refreshed = await scan.loadTrack(sidecar);
  assert.match(refreshed.preview[0], /changed/);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.cache')), [], 'temp extraction files are cleaned up');
});

test('scan of a folder without videos yields an empty list', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-empty-'));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'no media here');
  const { result } = await scanned(dir);
  assert.equal(result.files.length, 0);
  assert.equal(result.errors.length, 0);
});

test('unreadable folder errors are included in the scan result', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-missing-'));
  const missing = path.join(dir, 'missing');
  const events = [];
  const scan = new ScanService({ tools, cacheDir: path.join(dir, '.cache') });
  const result = await scan.scan({ folder: missing, emit: (event) => events.push(event) });
  assert.equal(result.files.length, 0);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].path, missing);
  assert.ok(events.some((event) => event.type === 'scan:error' && event.path === missing));
});

test('directories named like sidecars are not listed as subtitle tracks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-sidecar-dir-'));
  await makeVideoFixtures(dir);
  fs.mkdirSync(path.join(dir, 'video.it.srt'));

  const { result } = await scanned(dir);
  assert.ok(!result.files[0].tracks.some((track) => track.source === 'sidecar' && track.fileName === 'video.it.srt'));
});

test('cancelling a scan during a file event rejects instead of returning partial results', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-cancel-scan-'));
  fs.writeFileSync(path.join(dir, 'video.mkv'), '');
  const controller = new AbortController();
  const scan = new ScanService({ tools, cacheDir: path.join(dir, '.cache') });
  await assert.rejects(
    () => scan.scan({
      folder: dir,
      signal: controller.signal,
      emit: (event) => {
        if (event.type === 'scan:file') controller.abort();
      },
    }),
    /cancelled/,
  );
});

test('estimate propagates cancellation from a track load', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-cancel-estimate-'));
  const scan = new ScanService({ tools, cacheDir: path.join(dir, '.cache') });
  const controller = new AbortController();
  scan.loadTrack = async () => {
    controller.abort();
    throw new Error('cancelled');
  };
  await assert.rejects(() => scan.estimate([{ id: 'track-1', translatable: true }], { signal: controller.signal }), /cancelled/);
});

test('sidecar language ignores dots in a dotted video basename', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-dotted-'));
  await makeVideoFixtures(dir);
  fs.renameSync(path.join(dir, 'video.mkv'), path.join(dir, 'S01E01.1080p.mkv'));
  writeSidecar(dir, 'S01E01.1080p.it.srt');

  const { result } = await scanned(dir);
  const sidecar = result.files[0].tracks.find((track) => track.source === 'sidecar');
  assert.equal(sidecar.fileName, 'S01E01.1080p.it.srt');
  assert.equal(sidecar.languageTag, 'it');
  assert.equal(sidecar.language.code, 'IT');
});

test('Chinese variant hints from titles are only applied to Chinese titles', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-title-lang-'));
  const srt = path.join(dir, 'line.srt');
  fs.writeFileSync(srt, '1\n00:00:01,000 --> 00:00:02,000\nHello\n', 'utf8');
  await execFile(tools.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=64x64:d=2',
    '-i',
    srt,
    '-i',
    srt,
    '-i',
    srt,
    '-map',
    '0:v',
    '-map',
    '1',
    '-map',
    '2',
    '-map',
    '3',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:s',
    'srt',
    '-metadata:s:s:0',
    'title=Traditional',
    '-metadata:s:s:1',
    'title=Traditional Chinese',
    '-metadata:s:s:2',
    'language=eng',
    '-metadata:s:s:2',
    'title=Traditional',
    path.join(dir, 'titles.mkv'),
  ]);

  const { result } = await scanned(dir);
  const tracks = result.files[0].tracks;
  const untaggedPlain = tracks.find((track) => track.title === 'Traditional' && !track.languageTag);
  const untaggedChinese = tracks.find((track) => track.title === 'Traditional Chinese');
  const taggedEnglish = tracks.find((track) => track.languageTag === 'eng');
  assert.equal(untaggedPlain.language, null, 'a non-Chinese title must not be labelled Chinese');
  assert.equal(untaggedChinese.language.code, 'ZH-HANT');
  assert.equal(taggedEnglish.language.code, 'EN');
});

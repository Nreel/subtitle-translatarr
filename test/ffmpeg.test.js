'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { resolveTools, execFile, embedStream, extractStream, probeSubtitles, verifyMux } = require('../src/core/ffmpeg');
const { packets } = require('./helpers/fixtures');

const tools = resolveTools();

const SRT_OLD_A = `1
00:00:30,000 --> 00:00:32,000
Old cue A
`;

const SRT_OLD_B = `1
00:00:45,000 --> 00:00:47,000
Old cue B
`;

// The translated cues. ffmpeg's interleave limit (default 100 s) makes the muxer
// hold packets back while other streams' queued packets trail them, which pushed
// these blocks past the frames of their own time.
const SRT_SPREAD = `1
00:01:00,000 --> 00:01:03,000
Cue A

2
00:02:00,000 --> 00:02:02,000
Cue B

3
00:03:10,000 --> 00:03:12,000
Cue C
`;

/** A 200 s clip that already carries two subtitle tracks, like a real episode file. */
async function makeEpisode(dir, tools) {
  const video = path.join(dir, 'episode.mkv');
  const oldA = path.join(dir, 'old-a.srt');
  const oldB = path.join(dir, 'old-b.srt');
  fs.writeFileSync(oldA, SRT_OLD_A, 'utf8');
  fs.writeFileSync(oldB, SRT_OLD_B, 'utf8');

  await execFile(tools.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=128x96:d=200',
    '-f',
    'lavfi',
    '-t',
    '200',
    '-i',
    'anullsrc=r=44100:cl=stereo',
    '-i',
    oldA,
    '-i',
    oldB,
    '-map',
    '0:v',
    '-map',
    '1:a',
    '-map',
    '2',
    '-map',
    '3',
    '-c',
    'copy',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:a',
    'aac',
    '-metadata:s:s:0',
    'language=eng',
    '-metadata:s:s:1',
    'language=eng',
    video,
  ]);
  return video;
}

/** Playback time a sequential reader has reached when it hits a byte offset. */
function mediaTimeAt(media, offset) {
  let reached = 0;
  for (const packet of media) {
    if (packet.pos > offset) break;
    reached = packet.ts;
  }
  return reached;
}

test('embedded cue blocks reach a sequential reader at their own time', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-mux-'));
  const video = await makeEpisode(dir, tools);
  const subPath = path.join(dir, 'spread.srt');
  fs.writeFileSync(subPath, SRT_SPREAD, 'utf8');
  const temp = path.join(dir, 'muxed.mkv');

  await embedStream(video, subPath, temp, tools, { languageTag: 'de', title: 'DE' });

  const streams = await probeSubtitles(temp, tools);
  const added = streams.find((stream) => stream.title === 'DE');
  assert.ok(added, 'the translated track is present with its title');
  assert.equal(added.codec, 'subrip');

  const media = await packets(temp, 'v:0', tools);
  const cues = await packets(temp, `s:${added.ordinal}`, tools);
  assert.equal(cues.length, 3, 'every cue made it into the container');

  for (const cue of cues) {
    const arrived = mediaTimeAt(media, cue.pos);
    assert.ok(
      arrived <= cue.ts + 5,
      `cue at ${cue.ts}s sits at byte ${cue.pos}, which a sequential reader reaches at ${arrived}s: past the cue, so it is dropped and never shown`,
    );
  }

  fs.rmSync(temp, { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('execFile enforces its timeout and cancellation', async () => {
  const slow = ['-e', 'setTimeout(() => {}, 1500)'];
  await assert.rejects(
    () => execFile(process.execPath, slow, { timeout: 100 }),
    /timed out/,
  );
  const controller = new AbortController();
  const pending = execFile(process.execPath, slow, { signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(() => pending, /cancelled/);
});

test('resolveTools ignores a directory supplied as ffmpegPath', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-tools-'));
  try {
    const resolved = resolveTools({ ffmpegPath: dir });
    assert.notEqual(resolved.ffmpeg, path.resolve(dir));
    if (resolved.ffmpeg) assert.ok(fs.statSync(resolved.ffmpeg).isFile());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractStream extracts WebVTT streams with ffmpeg muxer name webvtt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-vtt-extract-'));
  try {
    const srt = path.join(dir, 'cue.srt');
    fs.writeFileSync(srt, '1\n00:00:01,000 --> 00:00:02,000\nHello\n', 'utf8');
    const video = path.join(dir, 'vtt.mkv');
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
      '-map',
      '0:v',
      '-map',
      '1',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:s',
      'webvtt',
      video,
    ]);
    const dest = path.join(dir, 'out.vtt');
    const text = await extractStream(video, { ordinal: 0, format: 'vtt' }, dest, tools);
    assert.match(text, /WEBVTT/);
    assert.match(text, /00:(?:00:)?01\.000 --> 00:(?:00:)?02\.000/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('embedStream muxes an SRT subtitle into WebM as WebVTT', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-webm-'));
  try {
    const base = path.join(dir, 'base.webm');
    const sub = path.join(dir, 'new.srt');
    fs.writeFileSync(sub, '1\n00:00:01,000 --> 00:00:02,000\nHello\n', 'utf8');
    await execFile(tools.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=64x64:d=2',
      '-c:v',
      'libvpx',
      '-b:v',
      '50k',
      base,
    ]);
    const temp = path.join(dir, 'muxed.webm');
    await embedStream(base, sub, temp, tools, { languageTag: 'deu', title: 'DE' });
    const streams = await probeSubtitles(temp, tools);
    assert.equal(streams.length, 1);
    assert.equal(streams[0].codec, 'webvtt');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyMux rejects output that replaced an original stream of the same codec', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-verify-'));
  try {
    const subA = path.join(dir, 'a.srt');
    const subB = path.join(dir, 'b.srt');
    fs.writeFileSync(subA, '1\n00:00:01,000 --> 00:00:02,000\nA\n', 'utf8');
    fs.writeFileSync(subB, '1\n00:00:01,500 --> 00:00:02,500\nB\n', 'utf8');
    const make = (out, sub) => execFile(tools.ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=64x64:d=2',
      '-i',
      sub,
      '-map',
      '0:v',
      '-map',
      '1',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:s',
      'srt',
      out,
    ]);
    const original = path.join(dir, 'original.mkv');
    const replaced = path.join(dir, 'replaced.mkv');
    const added = path.join(dir, 'added.mkv');
    await make(original, subA);
    await make(replaced, subB);
    await assert.rejects(() => verifyMux(original, replaced, tools), /missing stream/);

    await embedStream(original, subB, added, tools, {});
    await verifyMux(original, added, tools);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

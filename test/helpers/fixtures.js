'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { execFile, resolveTools } = require('../../src/core/ffmpeg');

const ASS_EN = `[Script Info]
Title: fixture
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, Rating, Accessible, Hidden
Style: Default,Arial,18,&Hffffff,&H000000,&H000000,&H000000,0,0,0,0,100,100,0,0,3,1.5,0,2,0,1,0

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:03.25,Default,,0,0,0,,{\\c&HFF0000&}Hello{\\c}, world
Dialogue: 0,0:00:03.00,0:00:05.50,Default,,0,0,0,,<i>The meeting starts now</i>
Dialogue: 0,0:00:06.00,0:00:08.00,Default,,0,0,0,,Line one\\NLine two
`;

const SRT_EN = `1
00:00:01,000 --> 00:00:03,000
Are you coming to the club room?

2
00:00:04,250 --> 00:00:06,750
Yes, I will be there with Noa.
`;

const SRT_IT = `1
00:00:01,000 --> 00:00:03,000
Ciao, come stai?

2
00:00:04,000 --> 00:00:06,000
Sto bene, grazie.
`;

/**
 * Builds `video.mkv`: h264 + audio (AAC by default) + an ASS track tagged "eng" + an untagged SRT
 * track, so tests exercise both labelled and undefined-language streams.
 */
async function makeVideoFixtures(dir, tools = resolveTools(), audioLanguage = null, audioCodec = 'aac') {
  fs.mkdirSync(dir, { recursive: true });
  const assPath = path.join(dir, 'fixture-eng.ass');
  const srtPath = path.join(dir, 'fixture-und.srt');
  fs.writeFileSync(assPath, ASS_EN, 'utf8');
  fs.writeFileSync(srtPath, SRT_EN, 'utf8');

  await execFile(tools.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=128x96:d=10',
    '-f',
    'lavfi',
    '-t',
    '10',
    '-i',
    'anullsrc=r=44100:cl=stereo',
    '-i',
    assPath,
    '-i',
    srtPath,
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
    audioCodec,
    '-metadata:s:s:0',
    'language=eng',
    ...(audioLanguage ? ['-metadata:s:a:0', 'language=' + audioLanguage] : []),
    ...(tools.supportsCopyTs ? ['-copy_ts'] : []),
    path.join(dir, 'video.mkv'),
  ]);

  return { video: path.join(dir, 'video.mkv'), assPath, srtPath, tools };
}

/**
 * Builds `multi-video.mkv` with custom embedded subtitle tracks. Each track
 * spec: { format: 'ass'|'srt', content, language, title? }.
 */
async function makeMultiSubtitleVideoFixture(dir, tracks, tools = resolveTools()) {
  fs.mkdirSync(dir, { recursive: true });
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=black:s=128x96:d=10',
    '-f', 'lavfi', '-t', '10', '-i', 'anullsrc=r=44100:cl=stereo',
  ];
  tracks.forEach((track, index) => {
    const ext = track.format === 'srt' ? 'srt' : 'ass';
    const file = path.join(dir, `fixture-track-${index}.${ext}`);
    fs.writeFileSync(file, track.content, 'utf8');
    args.push('-i', file);
  });
  args.push('-map', '0:v', '-map', '1:a');
  tracks.forEach((_, index) => args.push('-map', String(index + 2)));
  args.push('-c', 'copy', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac');
  tracks.forEach((track, index) => {
    args.push('-metadata:s:s:' + index, `language=${track.language}`);
    if (track.title) args.push('-metadata:s:s:' + index, `title=${track.title}`);
  });
  args.push(path.join(dir, 'multi-video.mkv'));
  await execFile(tools.ffmpeg, args);
  return { video: path.join(dir, 'multi-video.mkv') };
}

/** Sidecar subtitle that mpv would pick up beside a video. */
function writeSidecar(dir, name, content = SRT_IT) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

/** Checksum of a single stream (`streamSpec` like "0:v"), proving nothing was re-encoded. */
async function streamMd5(file, streamSpec, tools = resolveTools()) {
  const { stdout } = await execFile(tools.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-map',
    streamSpec,
    '-f',
    'md5',
    '-',
  ]);
  const match = /md5=([0-9a-f]+)/i.exec(stdout);
  if (!match) throw new Error(`no md5 for ${streamSpec} in ${file}: ${stdout}`);
  return match[1];
}

/** Packets of a stream (`streamSpec` is an ffprobe selector such as "v:0" or
 * "s:1") as `{ ts, pos }`, so tests can check where a block sits relative to the
 * media around it: a player reads the file sequentially, so a block placed after
 * the frames of its own time arrives once that time has passed and is dropped. */
async function packets(file, streamSpec, tools = resolveTools()) {
  const { stdout } = await execFile(tools.ffprobe, [
    '-hide_banner',
    '-v',
    'error',
    '-select_streams',
    streamSpec,
    '-show_entries',
    'packet=pts_time,pos',
    '-of',
    'csv=p=0',
    file,
  ]);
  return stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ts, pos] = line.split(',');
      return { ts: Number(ts), pos: Number(pos) };
    });
}

module.exports = {
  makeVideoFixtures,
  makeMultiSubtitleVideoFixture,
  writeSidecar,
  streamMd5,
  packets,
  ASS_EN,
  SRT_EN,
  SRT_IT,
};

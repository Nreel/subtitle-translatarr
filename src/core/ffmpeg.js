'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const subtitle = require('./subtitle');
const { isInternalTempFile } = require('./temp');

const IMAGE_CODECS = new Set([
  'hdmv_pgs_subtitle',
  'pgs_subtitle',
  'pgssub',
  'dvd_subtitle',
  'dvdsub',
  'dvbsub',
  'dvb_subtitle',
  'xsub',
  'cdg_text',
  'text_ass',
]);

/** Subtitle codec -> text format usable by the subtitle parsers. */
const TEXT_FORMATS = {
  ass: 'ass',
  ssa: 'ass',
  subrip: 'srt',
  srt: 'srt',
  webvtt: 'vtt',
  mov_text: 'srt',
};

/** Container -> subtitle codec ffmpeg may write while byte-copying media. */
const CONTAINERS = {
  mkv: { muxer: 'matroska', subtitleCodec: null },
  webm: { muxer: 'matroska', subtitleCodec: 'webvtt' },
  mp4: { muxer: 'mp4', subtitleCodec: 'mov_text' },
  m4v: { muxer: 'mp4', subtitleCodec: 'mov_text' },
  mov: { muxer: 'mov', subtitleCodec: 'mov_text' },
};

const VIDEO_EXTENSIONS = ['mkv', 'webm', 'mp4', 'm4v', 'mov', 'avi', 'mpg', 'mpeg', 'ts', 'm2ts', 'ogv', 'flv', 'wmv', '3gp'];

function isVideoFile(fileName) {
  if (isInternalTempFile(fileName)) return false;
  return VIDEO_EXTENSIONS.includes(path.extname(fileName).slice(1).toLowerCase());
}

function execFile(binary, args, { signal, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('cancelled'));
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(binary, args, { windowsHide: true, signal });
    } catch (error) {
      reject(new Error(`could not start ${path.basename(String(binary))}: ${error.message}`));
      return;
    }
    const timer = timeout > 0
      ? setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
      }, timeout)
      : null;
    const clearTimer = () => {
      clearTimeout(timer);
    };
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimer();
      if (signal?.aborted) {
        reject(new Error('cancelled'));
        return;
      }
      if (timedOut) {
        reject(new Error(`${path.basename(String(binary))} timed out after ${timeout} ms`));
        return;
      }
      reject(new Error(`could not start ${path.basename(String(binary))}: ${error.message}`));
    });
    child.on('close', (code) => {
      clearTimer();
      if (signal?.aborted) {
        reject(new Error('cancelled'));
        return;
      }
      if (timedOut) {
        reject(new Error(`${path.basename(String(binary))} timed out after ${timeout} ms`));
        return;
      }
      if (code !== 0) {
        reject(new Error(ffmpegError(stderr, binary)));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function ffmpegError(stderr, binary) {
  const lines = stderr.split('\n').map((line) => line.trim()).filter(Boolean);
  const relevant = lines.slice(-4);
  return `${path.basename(binary)} failed: ${relevant.join(' ') || 'unknown error'}`;
}

function looksExecutable(candidate) {
  if (!candidate) return null;
  const absolute = path.resolve(candidate);
  try {
    if (!fs.statSync(absolute).isFile()) return null;
    if (process.platform !== 'win32') fs.accessSync(absolute, fs.constants.X_OK);
    return absolute;
  } catch {
    return null;
  }
}

function searchOnPath(name) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  const result = spawnSync(probe, [name], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) return null;
  const first = result.stdout.split('\n').map((line) => line.trim()).filter(Boolean)[0];
  return first ? path.resolve(first) : null;
}

/**
 * Locate ffmpeg and ffprobe. Explicit settings path wins, then env vars, then
 * PATH, then common install locations.
 */
function resolveTools({ ffmpegPath } = {}) {
  const win = process.platform === 'win32';
  const ffmpegName = win ? 'ffmpeg.exe' : 'ffmpeg';
  const ffprobeName = win ? 'ffprobe.exe' : 'ffprobe';

  const ffmpeg =
    looksExecutable(ffmpegPath) ??
    looksExecutable(process.env.FFMPEG_PATH) ??
    searchOnPath(ffmpegName) ??
    (win ? looksExecutable('C:\\ffmpeg\\bin\\ffmpeg.exe') : null) ??
    (win ? looksExecutable('C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe') : null) ??
    (!win ? looksExecutable('/usr/bin/ffmpeg') : null) ??
    (!win ? looksExecutable('/usr/local/bin/ffmpeg') : null);

  if (!ffmpeg) {
    return {
      ffmpeg: null,
      ffprobe: null,
      version: null,
      supportsCopyTs: false,
      error: 'ffmpeg not found. Install it (Windows: `winget install ffmpeg`, Linux: `sudo apt install ffmpeg`) or set the path in Step 1.',
    };
  }

  const ffprobe =
    looksExecutable(path.join(path.dirname(ffmpeg), ffprobeName)) ?? searchOnPath(ffprobeName);

  if (!ffprobe) {
    return {
      ffmpeg,
      ffprobe: null,
      version: null,
      supportsCopyTs: false,
      error: `ffmpeg found at ${ffmpeg}, but ffprobe is missing; subtitle analysis needs ffprobe. Install full ffmpeg (not just ffmpeg).`,
    };
  }

  let version = null;
  try {
    const result = spawnSync(ffmpeg, ['-version'], { encoding: 'utf8', windowsHide: true });
    version = result.stdout.split('\n')[0]?.replace(/^ffmpeg version\s*/, '') ?? null;
  } catch {
    version = null;
  }

  // ffmpeg <= 7.x rewrites text-subtitle start times unless `-copy_ts` is set
  // (a few dozen ms of drift); ffmpeg 8 dropped the option and no longer drifts.
  let supportsCopyTs = false;
  try {
    const help = spawnSync(ffmpeg, ['-hide_banner', '-h', 'full'], { encoding: 'utf8', windowsHide: true });
    supportsCopyTs = String(help.stdout ?? '').includes('copy_ts');
  } catch {
    supportsCopyTs = false;
  }

  return { ffmpeg, ffprobe, version, supportsCopyTs, error: null };
}

/**
 * Read subtitle streams of a video file. `ordinal` is the position among
 * subtitle streams, which is what `ffmpeg -map 0:s:<n>` expects.
 */
async function probeSubtitles(videoPath, tools, options) {
  return (await probeStreams(videoPath, tools, options)).subtitles;
}

async function probeStreams(videoPath, tools, { signal } = {}) {
  const { stdout } = await execFile(
    tools.ffprobe,
    [
      '-hide_banner',
      '-v',
      'error',
      '-show_entries',
      'stream=index,codec_name,codec_type:stream_tags=language,title:stream_disposition=default,forced,hearing_impaired,comment,visual_impaired',
      '-of',
      'json',
      videoPath,
    ],
    { signal },
  );

  let json;
  try {
    json = JSON.parse(stdout || '{}');
  } catch {
    throw new Error(`could not read subtitle list from ${path.basename(videoPath)}`);
  }

  const streams = json.streams ?? [];
  const audio = streams.filter((s) => s.codec_type === 'audio' && Number.isInteger(s.index)
    && !s.disposition?.comment && !s.disposition?.visual_impaired
    && !/\b(commentary|audio description|descriptive audio)\b/i.test(s.tags?.title ?? ''))
    .map((s) => ({ index: s.index, languageTag: s.tags?.language, default: Boolean(s.disposition?.default) }))
    .sort((a, b) => Number(b.default) - Number(a.default));
  const subtitles = streams.filter((s) => s.codec_type === 'subtitle').map((stream, ordinal) => {
    const codec = String(stream.codec_name ?? '').toLowerCase();
    const tags = stream.tags ?? {};
    const format = TEXT_FORMATS[codec] ?? null;
    const disposition = stream.disposition && typeof stream.disposition === 'object'
      ? stream.disposition
      : {};
    return {
      ordinal,
      streamIndex: Number(stream.index ?? ordinal),
      codec,
      kind: IMAGE_CODECS.has(codec) ? 'image' : format ? 'text' : 'unsupported',
      format,
      languageTag: tags.language ?? null,
      title: tags.title ?? null,
      default: Boolean(disposition.default),
      forced: Boolean(disposition.forced),
      hearingImpaired: Boolean(disposition.hearing_impaired),
      commentary: Boolean(disposition.comment),
    };
  });
  return { audio, subtitles };
}

/** Extract an embedded subtitle stream to a text file; video data is untouched. */
async function extractStream(videoPath, track, destPath, tools, { signal, durationSeconds } = {}) {
  const format = track.format ?? 'srt';
  const muxer = format === 'vtt' ? 'webvtt' : format;
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  if (typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    // Input duration limit: demux only the first N seconds for previews.
    args.push('-t', String(durationSeconds));
  }
  args.push('-i', videoPath, '-map', `0:s:${track.ordinal}`, '-f', muxer, destPath);
  await execFile(tools.ffmpeg, args, { signal });
  return fs.readFileSync(destPath, 'utf8');
}

/** Container support for an embed. The muxed subtitle is always written from an
 * SRT file: ffmpeg keeps subrip cue times verbatim, while muxing a raw .ass or
 * .vtt file loses the per-cue durations. Styles are not preserved either way
 * (translated tracks use the default style), so the player sees the same text. */
function embedPlan(videoPath) {
  const ext = path.extname(videoPath).slice(1).toLowerCase();
  const container = CONTAINERS[ext];
  if (!container) {
    return { error: `Embedding subtitles is not supported for .${ext}. Choose "sidecar files" output for these files.` };
  }
  return { container, tempExt: 'srt', outputExt: ext };
}

/**
 * How much the muxer shifted the subtitle cue times while writing the track into
 * `tempOutput`: extract the track back out and compare against the cue list that
 * went in. This measures what a player (ffmpeg-based demuxers) actually sees;
 * raw packet timestamps are unreliable for mov_text.
 */
async function muxTimeOffset(tempOutput, ordinal, sourceText, tools, { signal } = {}) {
  const probePath = `${tempOutput}.probe.srt`;
  try {
    await execFile(
      tools.ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-y', '-i', tempOutput, '-map', `0:s:${ordinal}`, '-f', 'srt', probePath],
      { signal },
    );
    const written = fs.readFileSync(probePath, 'utf8');
    const expected = subtitle.parse(sourceText, 'srt');
    const actual = subtitle.parse(written, 'srt');
    if (expected.events.length === 0 || actual.events.length === 0) return 0;
    return actual.events[0].start - expected.events[0].start;
  } finally {
    fs.rmSync(probePath, { force: true });
  }
}

/**
 * Mux a subtitle file into a video container using `-c copy` for every stream:
 * audio and video are byte-copied, nothing is re-encoded. Writes to `tempOutput`
 * so the original stays intact until the caller verifies and replaces it.
 * Cue times are verified after muxing and corrected in the subtitle file when
 * the ffmpeg build shifts them, so the embedded track shows at the same times
 * the player showed before.
 */
async function embedStream(videoPath, subtitleFile, tempOutput, tools, { languageTag, title, signal, offsetTolerance = 1000 } = {}) {
  const plan = embedPlan(videoPath);
  if (plan.error) throw new Error(plan.error);

  const existing = await probeSubtitles(videoPath, tools, { signal });
  const newOrdinal = existing.length;

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    videoPath,
    '-i',
    subtitleFile,
    '-map',
    '0',
    '-map',
    '1',
    '-map_metadata',
    '0',
    '-c',
    'copy',
  ];
  // ffmpeg builds that still have `-copy_ts` keep timestamps verbatim.
  if (tools.supportsCopyTs) args.push('-copy_ts');
  // ffmpeg's interleave limit (default 100 s) holds subtitle packets back until
  // the copied video/audio catch up, which appends every cue block to the end of
  // the file. Players read the file sequentially, so the cues arrive long after
  // their time and are dropped as already expired: the track shows in the list
  // but never on screen. Without the limit each block is written beside the
  // frames it belongs to.
  args.push('-max_interleave_delta', '0');
  if (plan.container.subtitleCodec) args.push(`-c:s:${newOrdinal}`, plan.container.subtitleCodec);
  if (languageTag) args.push('-metadata:s:s:' + newOrdinal, `language=${languageTag}`);
  if (title) args.push('-metadata:s:s:' + newOrdinal, `title=${title}`);
  args.push(tempOutput);

  let corrections = 0;
  for (;;) {
    await execFile(tools.ffmpeg, args, { signal, timeout: 300_000 });
    const sourceText = fs.readFileSync(subtitleFile, 'utf8');
    const offset = await muxTimeOffset(tempOutput, newOrdinal, sourceText, tools, { signal });
    if (Math.abs(offset) <= offsetTolerance) break;

    if (corrections >= 2) {
      throw new Error(
        `ffmpeg shifted the subtitle timing by ${Math.round(offset / 1000)} ms and correcting it did not help (${tools.version ?? 'unknown ffmpeg version'}); use "sidecar files" output for this file`,
      );
    }
    const parsed = subtitle.parse(sourceText, 'srt');
    parsed.events = parsed.events.map((event) => ({
      ...event,
      start: Math.max(0, event.start - offset),
      end: Math.max(0, event.end - offset),
    }));
    fs.writeFileSync(subtitleFile, subtitle.serialize(parsed, 'srt'), 'utf8');
    corrections += 1;
  }

  return tempOutput;
}

/** Compare codec lists of the muxed file against the original before replacing. */
async function verifyMux(videoPath, tempOutput, tools, { signal } = {}) {
  const read = async (file) => {
    const { stdout } = await execFile(
      tools.ffprobe,
      ['-hide_banner', '-v', 'error', '-show_entries', 'stream=codec_type,codec_name', '-of', 'json', file],
      { signal },
    );
    let json;
    try {
      json = JSON.parse(stdout || '{}');
    } catch {
      throw new Error(`could not read stream list from ${path.basename(file)}`);
    }
    return (json.streams ?? []).map((stream) => `${stream.codec_type}:${stream.codec_name}`);
  };

  const original = await read(videoPath);
  const muxed = await read(tempOutput);
  if (muxed.length <= original.length) {
    throw new Error(
      `muxed output is missing stream(s): ${muxed.length} streams for ${original.length} original streams plus the new subtitle; original file left untouched`,
    );
  }
  const muxedCounts = new Map();
  for (const entry of muxed) muxedCounts.set(entry, (muxedCounts.get(entry) ?? 0) + 1);

  for (const entry of original) {
    const before = original.filter((value) => value === entry).length;
    if ((muxedCounts.get(entry) ?? 0) < before) {
      throw new Error(`muxed output is missing ${entry} stream(s); original file left untouched`);
    }
  }
  return { original, muxed };
}

module.exports = {
  resolveTools,
  probeSubtitles,
  probeStreams,
  extractStream,
  embedStream,
  embedPlan,
  verifyMux,
  muxTimeOffset,
  execFile,
  isVideoFile,
  VIDEO_EXTENSIONS,
  TEXT_FORMATS,
  CONTAINERS,
};

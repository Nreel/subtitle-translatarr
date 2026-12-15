'use strict';

const path = require('node:path');
const { filenameCode } = require('./lang');
const { isInternalTempFile } = require('./temp');

/**
 * mpv / VLC / mpv-based players pick subtitle sidecars by matching the video
 * filename: `<video>.<lang>.<ext>` (mpv's --sub-autofind matches any file whose
 * name starts with the video name). Media Player and MPC read `<video>.<ext>`.
 *
 * Collisions get a numeric suffix: `movie.en.2.srt`.
 */
function sidecarPath(videoPath, targetCode, format, taken = new Set(), dirOverride = null) {
  const dir = dirOverride ?? path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  const ext = format === 'ass' ? 'ass' : format === 'vtt' ? 'vtt' : 'srt';
  const code = filenameCode(targetCode);
  const dirKey = String(dir).toLowerCase();

  const known = new Set([...taken].map((name) => name.toLowerCase()));
  const isTaken = (name) => known.has(name.toLowerCase()) || known.has(`${dirKey}|${name.toLowerCase()}`);

  let name = `${base}.${code}.${ext}`;
  let index = 2;
  while (isTaken(name)) {
    name = `${base}.${code}.${index}.${ext}`;
    index += 1;
  }
  taken.add(`${dirKey}|${name.toLowerCase()}`);
  return path.join(dir, name);
}

/** True when a filename is a subtitle file that belongs to the given video. */
function isSidecarOf(fileName, videoBase) {
  const lower = fileName.toLowerCase();
  if (isInternalTempFile(fileName)) return false;
  if (!/\.(srt|ass|ssa|vtt)$/.test(lower)) return false;
  const stem = lower.slice(0, lower.lastIndexOf('.'));
  const base = videoBase.toLowerCase();
  return stem === base || stem.startsWith(`${base}.`);
}

/**
 * Language token of a sidecar filename: `movie.pt-br.srt` -> "pt-br",
 * `movie.srt` -> null. mpv also accepts `<video>.<lang>.<name>`; keep the first
 * token only. When the video name/basename is given, dots inside it are kept
 * as part of the video name instead of being mistaken for the language token.
 */
function sidecarLanguageToken(fileName, videoName = null) {
  const lower = String(fileName).toLowerCase();
  const stem = lower.slice(0, lower.lastIndexOf('.'));
  if (videoName) {
    const video = path.basename(String(videoName)).toLowerCase();
    let base = null;
    if (stem === video) return null;
    if (stem.startsWith(`${video}.`)) {
      base = video;
    } else {
      const ext = path.extname(video);
      const withoutExt = ext ? video.slice(0, -ext.length) : '';
      if (withoutExt && stem === withoutExt) return null;
      if (withoutExt && stem.startsWith(`${withoutExt}.`)) base = withoutExt;
    }
    if (!base) return null;
    return stem.slice(base.length + 1).split('.')[0] || null;
  }
  const dot = stem.indexOf('.');
  if (dot === -1) return null;
  return stem.slice(dot + 1).split('.')[0] || null;
}

module.exports = { sidecarPath, isSidecarOf, sidecarLanguageToken };

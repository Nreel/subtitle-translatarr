'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { isVideoFile, probeSubtitles, extractStream } = require('./ffmpeg');
const { fromTag, variantFromTitle, detectLanguage } = require('./lang');
const { isSidecarOf, sidecarLanguageToken } = require('./naming');
const subtitle = require('./subtitle');

const SIDECAR_FORMAT = { srt: 'srt', ass: 'ass', ssa: 'ass', vtt: 'vtt' };
const MAX_DEPTH = 5;

/** Stable track identity across rescans, as long as stream order holds. */
function trackId(videoPath, track) {
  return track.kind === 'sidecar' ? `${videoPath}::f${track.fileName}` : `${videoPath}::s${track.ordinal}`;
}

const CHINESE_TITLE_HINT = /\b(?:zh|zho|chi)\b|chinese|mandarin|cantonese|中文|汉语|漢語|华语|華語|普通话|普通話|国语|國語|粤语|粵語|简体|簡體|繁体|繁體/i;

function titleLanguage(track) {
  if (!track.title || !CHINESE_TITLE_HINT.test(String(track.title))) return null;
  const variant = variantFromTitle(track.title);
  if (variant) return { code: variant, name: null, confidence: 'high', origin: 'title' };
  return null;
}

function videoLanguage(track) {
  const mapped = fromTag(track.languageTag);
  if (mapped?.code) {
    const variant = mapped.code === 'ZH' ? variantFromTitle(track.title) : null;
    return { code: variant ?? mapped.code, name: null, confidence: 'high', origin: 'tag' };
  }
  if (mapped && mapped.code === null) {
    return { code: null, name: null, confidence: 'high', origin: 'tag', unsupportedTag: track.languageTag };
  }
  return titleLanguage(track);
}

function sidecarLanguage(fileName, videoBase = null) {
  const token = sidecarLanguageToken(fileName, videoBase);
  const mapped = fromTag(token);
  if (mapped?.code) return { code: mapped.code, name: null, confidence: 'high', origin: 'filename' };
  if (mapped && mapped.code === null) {
    return { code: null, name: null, confidence: 'high', origin: 'filename', unsupportedTag: token };
  }
  return null;
}

function unsupportedReason(track) {
  if (track.kind === 'image') {
    return `image-based subtitles (${track.codec}) are bitmap tracks; translating them needs OCR, which subtitle-translatarr does not do`;
  }
  if (track.kind === 'unsupported') {
    return `subtitle codec ${track.codec} is not a text format subtitle-translatarr can read`;
  }
  return null;
}

/**
 * Lists video files plus their subtitle sources (embedded streams and mpv
 * sidecars), and loads track text on demand for previews and translation.
 */
class ScanService {
  constructor({ tools, cacheDir }) {
    this.tools = tools;
    this.cacheDir = cacheDir;
    this.cache = new Map();
  }

  async scan({ folder, includeSubfolders = true, signal, emit = () => {} }) {
    if (!this.tools?.ffprobe) throw new Error(this.tools?.error ?? 'ffmpeg/ffprobe not available');

    const videos = [];
    const errors = [];
    const walk = (dir, depth) => {
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (error) {
        const message = `cannot read folder: ${error.message}`;
        errors.push({ path: dir, message });
        emit({ type: 'scan:error', path: dir, message });
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (includeSubfolders && depth < MAX_DEPTH) walk(full, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        if (isVideoFile(entry.name)) videos.push(full);
      }
    };
    walk(folder, 0);

    emit({ type: 'scan:start', total: videos.length });

    const files = [];
    let done = 0;

    for (const videoPath of videos) {
      if (signal?.aborted) throw new Error('cancelled');
      done += 1;
      emit({ type: 'scan:file', path: videoPath, done, total: videos.length });
      if (signal?.aborted) throw new Error('cancelled');

      let stat;
      try {
        stat = fs.statSync(videoPath);
      } catch (error) {
        errors.push({ path: videoPath, message: error.message });
        continue;
      }

      const dir = path.dirname(videoPath);
      const base = path.basename(videoPath, path.extname(videoPath));
      let tracks = [];
      let embeddedError = null;

      try {
        const streams = await probeSubtitles(videoPath, this.tools, { signal });
        tracks = streams.map((stream) => ({
          ...stream,
          kind: stream.kind === 'image' ? 'image' : stream.kind === 'text' ? 'embedded' : 'unsupported',
          source: 'embedded',
          fileName: path.basename(videoPath),
          language: videoLanguage(stream),
        }));
      } catch (error) {
        if (signal?.aborted || error.message === 'cancelled') throw error;
        embeddedError = error.message;
        errors.push({ path: videoPath, message: error.message });
      }

      let siblings = [];
      try {
        siblings = fs.readdirSync(dir);
      } catch {
        siblings = [];
      }
      for (const name of siblings) {
        if (!isSidecarOf(name, base)) continue;
        const format = SIDECAR_FORMAT[path.extname(name).slice(1).toLowerCase()];
        if (!format) continue;
        const sidecarPath = path.join(dir, name);
        try {
          if (!fs.statSync(sidecarPath).isFile()) continue;
        } catch {
          continue;
        }
        tracks.push({
          kind: 'sidecar',
          source: 'sidecar',
          fileName: name,
          path: sidecarPath,
          codec: format,
          format,
          ordinal: null,
          streamIndex: null,
          languageTag: sidecarLanguageToken(name, base),
          title: null,
          language: sidecarLanguage(name, base),
        });
      }

      tracks = tracks.map((track) => ({
        ...track,
        id: trackId(videoPath, track),
        videoPath,
        translatable: track.kind === 'embedded' || track.kind === 'sidecar',
        reason: unsupportedReason(track),
      }));

      files.push({
        path: videoPath,
        name: path.basename(videoPath),
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        hasSubtitles: tracks.length > 0,
        embeddedError,
        tracks,
      });
    }

    emit({ type: 'scan:done', files, errors });
    return { files, errors };
  }

  /** Read a track's subtitle text, parse it, and cache the result. */
  async loadTrack(track, { signal, previewLines = 4 } = {}) {
    if (signal?.aborted) throw new Error('cancelled');
    const cacheKey = this.cacheKey(track);
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    if (!track.translatable) throw new Error(track.reason ?? 'track cannot be translated');

    let text;
    let format;
    if (track.source === 'sidecar') {
      format = track.format;
      text = fs.readFileSync(track.path, 'utf8');
    } else {
      if (!this.tools.ffmpeg) throw new Error(this.tools.error ?? 'ffmpeg not available');
      format = track.format ?? 'srt';
      fs.mkdirSync(this.cacheDir, { recursive: true });
      const temp = path.join(
        this.cacheDir,
        `extract-${crypto.randomBytes(8).toString('hex')}.${format === 'ass' ? 'ass' : format === 'vtt' ? 'vtt' : 'srt'}`,
      );
      try {
        text = await extractStream(track.videoPath, track, temp, this.tools, { signal });
      } finally {
        fs.rmSync(temp, { force: true });
      }
    }

    const parsed = subtitle.parse(text, format);
    const loaded = {
      id: track.id,
      format,
      subtitle: parsed,
      chars: subtitle.estimateChars(parsed),
      preview: subtitle.preview(parsed, previewLines),
      guess: detectLanguage(subtitle.preview(parsed, 12)),
      empty: parsed.events.length === 0,
    };
    this.cache.set(cacheKey, loaded);
    return loaded;
  }

  cacheKey(track) {
    let mtime = 0;
    try {
      const target = track.source === 'sidecar' ? track.path : track.videoPath;
      mtime = fs.statSync(target).mtimeMs;
    } catch {
      mtime = 0;
    }
    return `${track.id}|${mtime}`;
  }

  /** Total characters needed for a set of tracks; feeds the low-quota warning. */
  async estimate(tracks, { signal, emit = () => {} } = {}) {
    let chars = 0;
    let loaded = 0;
    for (const track of tracks) {
      if (signal?.aborted) throw new Error('cancelled');
      try {
        const entry = await this.loadTrack(track, { signal, previewLines: 4 });
        if (signal?.aborted) throw new Error('cancelled');
        chars += entry.chars;
      } catch (error) {
        if (signal?.aborted || error.message === 'cancelled') throw error;
        emit({ type: 'estimate:error', id: track.id, message: error.message });
        continue;
      }
      loaded += 1;
      emit({ type: 'estimate:track', id: track.id, done: loaded, total: tracks.length, chars });
    }
    return { chars, tracks: loaded };
  }

  clearCache() {
    this.cache.clear();
  }
}

module.exports = { ScanService, trackId, unsupportedReason };

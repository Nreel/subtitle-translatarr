'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const { isVideoFile, probeStreams, extractStream } = require('./ffmpeg');
const { fromTag, variantFromTitle, detectLanguage, toSourceCode } = require('./lang');
const { isSidecarOf, sidecarLanguageToken } = require('./naming');
const subtitle = require('./subtitle');
const { normalizeSourceLanguages, normalizeTrackPreference, languageProfileKey, matchesSource } = require('./language-profile');
const { createCancelledError, isCancelledError } = require('./util');

// Codes in the language profile, including TL for Filipino.
const speechLanguages = new Set('ZH EN YUE AR DE FR ES PT ID IT KO RU TH VI JA TR HI MS NL SV DA FI PL CS TL FA EL RO HU MK'.split(' '));

function supportsSpeech(stream, profile) {
  const code = languageProfileKey(stream.code);
  return speechLanguages.has(code) && !(profile.speechModel === 'whisper-tiny' && code === 'YUE');
}

function voiceStream(track, profile) {
  const streams = track.audioStreams || [];
  const code = languageProfileKey(trackLanguageCode(track, profile.sourceLangMode, profile));
  const match = streams.find(entry => code && languageProfileKey(entry.code) === code);
  const analyze = (profile.audioMismatch ?? 'analyze') === 'analyze';
  const spoken = profile.japaneseSpeech && analyze && speechStream(track, profile);
  return { match, stream: spoken || match || (analyze && streams[0]) };
}

function speechStream(track, profile) {
  const streams = (track?.audioStreams || []).filter(s => supportsSpeech(s, profile));
  const requireMatch = profile.audioSpeakers && ['skip', 'text'].includes(profile.audioMismatch);
  if (profile.preferMatchingAudio || requireMatch) {
    const code = languageProfileKey(trackLanguageCode(track, profile.sourceLangMode, profile));
    const match = streams.find(s => languageProfileKey(s.code) === code);
    if (match || requireMatch) return match;
  }
  return streams[0];
}

const SIDECAR_FORMAT = { srt: 'srt', ass: 'ass', ssa: 'ass', vtt: 'vtt' };
const POSITIVE_DIALOGUE_TOKENS = new Set(['dialog', 'dialogue']);
const NEGATIVE_DIALOGUE_TOKENS = new Set([
  'signs', 'sign', 'songs', 'song', 'karaoke', 'typesetting', 'typeset',
  'forced', 'commentary', 'credits', 'credit', 'op', 'ed', 'ncop', 'nced',
]);
const DIALOGUE_STYLE = /default|dialog|main|talk|speech/i;
const NON_DIALOGUE_STYLE = /sign|song|karaoke|typeset|(?:^|[^a-z])(?:nc)?(?:op|ed)(?![a-z])|opening|ending|title|credit|note/i;
const SAMPLE_STYLE = /default|dialog|main|talk/i;
const MAX_SAMPLE_LINE_CHARS = 500;
const SDH_TOKENS = new Set(['sdh', 'hi', 'cc', 'hearing', 'impaired', 'closed', 'captions']);

/** True/false when filename/title hints at the track type, null when unknown. */
function classifyDialogueHints(track, videoBase = null) {
  let name = track?.fileName ?? '';
  if (videoBase) {
    name = track.source === 'sidecar' ? name.slice(videoBase.length, name.lastIndexOf('.')) : '';
  }
  const text = `${name} ${track?.title ?? ''}`.toLowerCase();
  const tokens = text.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.some((token) => POSITIVE_DIALOGUE_TOKENS.has(token))) return true;
  if (tokens.some((token) => NEGATIVE_DIALOGUE_TOKENS.has(token))) return false;
  return null;
}

/**
 * Detect forced, commentary and SDH/HI track flags.
 * Embedded dispositions are authoritative; titles and sidecar name suffixes
 * (after the video basename) are hints. The video's own filename is excluded to
 * avoid false positives from words in the show/movie title.
 */
function classifyTrackFlags(track, videoBase = null) {
  let hintText = String(track?.title ?? '').toLowerCase();
  if (track?.source === 'sidecar' && videoBase) {
    const lower = String(track.fileName ?? '').toLowerCase();
    const stem = lower.slice(0, lower.lastIndexOf('.'));
    const prefix = `${String(videoBase).toLowerCase()}.`;
    // A leading .hi is the Hindi language tag, whereas .en.hi is SDH.
    if (stem.startsWith(prefix) && /^hi(?:[._-]|$)/.test(stem.slice(prefix.length))) hintText += ' ' + stem.slice(prefix.length + 2);
    else if (stem.startsWith(prefix)) hintText += ` ${stem.slice(prefix.length)}`;
  }
  const tokens = hintText.split(/[^a-z0-9]+/).filter(Boolean);
  const tokenSet = new Set(tokens);
  return {
    forced: Boolean(track?.forced) || tokenSet.has('forced'),
    commentary: Boolean(track?.commentary) || tokenSet.has('commentary') || tokenSet.has('comment'),
    sdh: Boolean(track?.hearingImpaired)
      || tokens.some((token) => SDH_TOKENS.has(token))
      || /hearing[\s_-]*impaired/i.test(hintText),
  };
}

/** Classify an ASS subtitle as dialogue (true) or signs/songs/etc. (false). */
function detectAssDialogue(text) {
  const parsed = subtitle.parse(text, 'ass');
  if (parsed.events.length === 0) return null;
  let dialogueChars = 0;
  let nonDialogueChars = 0;
  for (const event of parsed.events) {
    const style = String(event.style ?? '').trim();
    const chars = event.lines.reduce((sum, line) => sum + [...String(line ?? '')].length, 0);
    if (!style || DIALOGUE_STYLE.test(style)) {
      dialogueChars += chars;
    } else if (NON_DIALOGUE_STYLE.test(style)) {
      nonDialogueChars += chars;
    } else {
      dialogueChars += chars;
    }
  }
  return dialogueChars > 0 && dialogueChars >= nonDialogueChars;
}

function embeddedLanguage(stream) {
  const tag = stream.languageTag ?? null;
  const title = stream.title ?? null;
  const mapped = fromTag(tag, { extended: true });
  if (mapped?.code) {
    const code = mapped.code === 'ZH' ? variantFromTitle(title) ?? mapped.code : mapped.code;
    return { code, tag, origin: 'embedded' };
  }
  const variant = variantFromTitle(title);
  if (variant) return { code: variant, tag, origin: 'embedded' };
  if (mapped && mapped.code === null) {
    return { code: null, tag, origin: 'embedded', unsupportedTag: tag };
  }
  return null;
}

function sidecarLanguage(token) {
  const tag = token ?? null;
  const mapped = fromTag(tag, { extended: true });
  const language = { code: mapped?.code ?? null, tag, origin: 'filename' };
  if (mapped && mapped.code === null) language.unsupportedTag = tag;
  return language;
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

async function extractAssText(track, tools, signal, cacheDir = null) {
  if (signal?.aborted) throw createCancelledError();
  if (track.source === 'sidecar') {
    try {
      return fs.readFileSync(track.path, 'utf8');
    } catch {
      return null;
    }
  }
  if (!tools?.ffmpeg) return null;
  let temp;
  if (cacheDir) {
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      temp = path.join(cacheDir, `dialogue-${crypto.randomBytes(8).toString('hex')}.ass`);
    } catch {
      temp = path.join(os.tmpdir(), `translatarr-dialogue-${process.pid}-${crypto.randomBytes(6).toString('hex')}.ass`);
    }
  } else {
    temp = path.join(
      os.tmpdir(),
      `translatarr-dialogue-${process.pid}-${crypto.randomBytes(6).toString('hex')}.ass`,
    );
  }
  try {
    await extractStream(track.videoPath, track, temp, tools, { signal });
    return fs.readFileSync(temp, 'utf8');
  } catch (error) {
    if (isCancelledError(error, signal)) throw error;
    return null;
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/**
 * Probe one video file for embedded subtitle streams and sibling sidecars.
 * Throws when the video itself is missing or unreadable; unreadable sidecars
 * and dialogue extraction failures are ignored.
 */
async function probeVideoFile(videoPath, tools, { signal, cacheDir, inspectDialogue = true, guessUntaggedLanguage = false } = {}) {
  if (signal?.aborted) throw createCancelledError();
  const stat = fs.statSync(videoPath);
  const fileName = path.basename(videoPath);
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));

  const { subtitles: streams, audio } = await probeStreams(videoPath, tools, { signal });
  const audioStreams = audio.map((stream) => ({
    index: stream.index, code: embeddedLanguage(stream)?.code ?? null,
  }));
  const embedded = streams
    .slice()
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((stream) => {
      const kind = stream.kind === 'image' ? 'image' : stream.kind === 'text' ? 'embedded' : 'unsupported';
      const track = {
        id: `${videoPath}::s${stream.ordinal}`,
        videoPath,
        kind,
        source: 'embedded',
        fileName,
        ordinal: stream.ordinal,
        streamIndex: stream.streamIndex,
        codec: stream.codec,
        format: stream.format ?? null,
        languageTag: stream.languageTag ?? null,
        title: stream.title ?? null,
        language: embeddedLanguage(stream),
        translatable: kind === 'embedded',
        reason: null,
        dialogue: null,
        forced: Boolean(stream.forced),
        hearingImpaired: Boolean(stream.hearingImpaired),
        commentary: Boolean(stream.commentary),
        default: Boolean(stream.default),
        sdh: false,
        order: 0,
      };
      track.reason = unsupportedReason(track);
      return track;
    });

  let siblings = [];
  try {
    siblings = fs.readdirSync(dir);
  } catch {
    siblings = [];
  }
  const sidecars = [];
  for (const name of siblings) {
    if (name.startsWith('.')) continue;
    if (!isSidecarOf(name, base)) continue;
    const format = SIDECAR_FORMAT[path.extname(name).slice(1).toLowerCase()];
    if (!format) continue;
    const sidecarPath = path.join(dir, name);
    try {
      if (!fs.statSync(sidecarPath).isFile()) continue;
    } catch {
      continue;
    }
    const token = sidecarLanguageToken(name, base);
    sidecars.push({
      id: `${videoPath}::f${name}`,
      videoPath,
      kind: 'sidecar',
      source: 'sidecar',
      fileName: name,
      path: sidecarPath,
      ordinal: null,
      streamIndex: null,
      codec: format,
      format,
      languageTag: token,
      title: null,
      language: sidecarLanguage(token),
      translatable: true,
      reason: null,
      dialogue: null,
      forced: false,
      hearingImpaired: false,
      commentary: false,
      default: false,
      sdh: false,
      order: 0,
    });
  }
  sidecars.sort((a, b) => {
    const left = a.fileName.toLowerCase();
    const right = b.fileName.toLowerCase();
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  });

  const tracks = [...embedded, ...sidecars].map((track, order) => ({ ...track, order, audioStreams }));

  for (const track of tracks) {
    if (signal?.aborted) throw createCancelledError();
    const flags = classifyTrackFlags(track, base);
    track.forced = Boolean(track.forced || flags.forced);
    track.commentary = Boolean(track.commentary || flags.commentary);
    track.sdh = Boolean(flags.sdh);
    track.dialogue = (track.forced || track.commentary) ? false : classifyDialogueHints(track, base);
    let extractedText = null;
    if (track.dialogue === null && inspectDialogue && track.format === 'ass' && track.translatable) {
      try {
        extractedText = await extractAssText(track, tools, signal, cacheDir);
        if (extractedText !== null) track.dialogue = detectAssDialogue(extractedText);
      } catch (error) {
        if (isCancelledError(error, signal)) throw error;
        // Dialogue detection is best effort; keep null on parse/extract failure.
      }
      if (track.dialogue === undefined) track.dialogue = null;
    }
    if (!guessUntaggedLanguage || !track.translatable || track.language?.code) continue;
    let guessText = extractedText;
    try {
      if (guessText === null) {
        if (track.source === 'sidecar') {
          guessText = fs.readFileSync(track.path, 'utf8');
        } else if (track.videoPath && tools?.ffmpeg && track.format) {
          const streamed = await streamEmbeddedPreview(track.videoPath, track, tools, {
            maxCues: 10,
            timeoutMs: 10_000,
            signal,
          });
          guessText = streamed.text || null;
        }
      }
      if (guessText && guessText.trim()) {
        const format = track.format === 'ass' || track.format === 'ssa'
          ? 'ass'
          : (track.format === 'vtt' ? 'vtt' : 'srt');
        const parsed = subtitle.parse(guessText, format);
        track.guess = detectLanguage(subtitle.preview(parsed, 12)) || null;
      }
    } catch (error) {
      if (isCancelledError(error, signal)) throw error;
      // Language guessing is best effort; selection still falls back to untagged matching.
    }
  }

  if (signal?.aborted) throw createCancelledError();

  return {
    path: videoPath,
    name: fileName,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    tracks,
  };
}

/** App-detected subtitle language stored on a track, or null. */
function trackGuessCode(track) {
  const guess = track?.guess;
  const raw = guess && typeof guess === 'object' ? (guess.code || guess.lmCode) : null;
  return raw ? toSourceCode(raw) : null;
}

/**
 * Effective language code for selection/target checks. In guess mode content
 * detection wins over metadata; otherwise the metadata tag wins and a guessed
 * language is used only when the tag is missing (matching resolveSourceLanguage).
 */
function trackLanguageCode(track, sourceLangMode = 'tag', { untaggedSubtitleMode = 'guess' } = {}) {
  const hasTag = Boolean(track?.language?.code);
  if (!hasTag && untaggedSubtitleMode === 'skip') return null;
  const tagCode = hasTag ? toSourceCode(track.language.code) : null;
  const guessCode = trackGuessCode(track);
  if (tagCode === 'ZH' && (!guessCode || guessCode === 'ZH' || sourceLangMode !== 'guess')) {
    return track.language.code.toUpperCase();
  }
  if (sourceLangMode === 'guess') return guessCode || tagCode;
  return tagCode || guessCode;
}

/** True when any track (including untranslatable ones) is already in targetLang. */
function hasTargetSubtitle(tracks, targetLang, { sourceLangMode = 'tag', untaggedSubtitleMode = 'guess' } = {}) {
  const key = languageProfileKey(String(targetLang ?? '').trim());
  if (!key || !Array.isArray(tracks)) return false;
  return tracks.some((track) => {
    const code = trackLanguageCode(track, sourceLangMode, { untaggedSubtitleMode });
    return Boolean(code) && languageProfileKey(code) === key;
  });
}

function sortByOrder(tracks) {
  return tracks
    .map((track, index) => ({ track, index }))
    .sort((a, b) => {
      const left = Number.isFinite(a.track.order) ? a.track.order : 0;
      const right = Number.isFinite(b.track.order) ? b.track.order : 0;
      return left - right || a.index - b.index;
    })
    .map((entry) => entry.track);
}

/** Pure source-track selection for a language profile. */
function selectSourceTrack(tracks, profile = {}, options = {}) {
  const list = Array.isArray(tracks) ? tracks : [];
  const targetLang = String(profile?.targetLang ?? '').trim();
  const targetKey = languageProfileKey(targetLang);
  if (!targetKey) {
    return { action: 'skip', reason: 'no-target-language', targetPresent: false, track: null, sourceLang: null };
  }
  const sourceLangMode = profile?.sourceLangMode === 'guess' ? 'guess' : 'tag';
  const untaggedSubtitleMode = profile?.untaggedSubtitleMode === 'skip' ? 'skip' : 'guess';
  if (options?.ignoreTargetSubtitle !== true
    && hasTargetSubtitle(list, targetLang, { sourceLangMode, untaggedSubtitleMode })) {
    return { action: 'skip', reason: 'target-subtitle-present', targetPresent: true, track: null, sourceLang: null };
  }

  let priority = normalizeSourceLanguages(profile?.sourceLanguages);
  const audio = (profile.audioSpeakers || (profile.japaneseSpeech && profile.preferMatchingAudio)) && list.find((track) => track?.audioStreams)?.audioStreams;
  if (audio && priority.length) {
    const eligible = profile.japaneseSpeech && profile.preferMatchingAudio
      ? [...audio.filter(s => supportsSpeech(s, profile)),
        ...(profile.audioSpeakers ? audio.filter(s => !supportsSpeech(s, profile)) : [])]
      : audio;
    const ordered = eligible.flatMap(({ code }) => priority.filter((lang) =>
      languageProfileKey(lang) === languageProfileKey(code))).filter(Boolean);
    priority = [...new Set(profile.audioSpeakers && profile.audioMismatch === 'skip' ? ordered : [...ordered, ...priority])];
    if (!priority.length) return { action: 'skip', reason: 'no-audio-match', targetPresent: false, track: null, sourceLang: null };
  }
  if (priority.length === 0) {
    return { action: 'skip', reason: 'no-source-track', targetPresent: false, track: null, sourceLang: null };
  }
  const preference = normalizeTrackPreference(profile?.trackPreference, profile?.preferDialogue !== false);
  const isSdh = (track) => track.sdh === true;
  const pickByPreference = (matches) => {
    if (matches.length === 0) return null;
    if (preference === 'first') return sortByOrder(matches)[0];
    const dialogue = matches.filter((track) => track.dialogue === true);
    const unknown = matches.filter((track) => track.dialogue === null || track.dialogue === undefined);
    let pool = [];
    if (preference === 'sdh') {
      const sdh = matches.filter((track) => track.dialogue !== false && isSdh(track));
      if (sdh.length > 0) pool = sdh;
      else if (dialogue.length > 0) pool = dialogue;
      else if (unknown.length > 0) pool = unknown;
    } else if (preference === 'dialogue') {
      if (dialogue.length > 0) pool = dialogue;
      else if (unknown.length > 0) pool = unknown;
    } else {
      // standard: prefer normal dialogue, avoid SDH/HI when a standard track exists.
      const standardDialogue = dialogue.filter((track) => !isSdh(track));
      if (standardDialogue.length > 0) pool = standardDialogue;
      else if (dialogue.length > 0) pool = dialogue;
      else {
        const standardUnknown = unknown.filter((track) => !isSdh(track));
        if (standardUnknown.length > 0) pool = standardUnknown;
        else if (unknown.length > 0) pool = unknown;
      }
    }
    return pool.length > 0 ? sortByOrder(pool)[0] : null;
  };
  let nonDialogueFallback = null;

  for (const wanted of priority) {
    const matches = list.filter((track) => {
      if (!track || track.translatable === false) return false;
      const code = trackLanguageCode(track, sourceLangMode, { untaggedSubtitleMode });
      return matchesSource(wanted, code);
    });
    if (matches.length === 0) continue;

    const candidates = matches.map((entry) => entry.id);
    const picked = pickByPreference(matches);
    if (picked) {
      return {
        action: 'translate',
        track: picked,
        sourceLang: wanted,
        targetPresent: false,
        candidates,
      };
    }

    // Only sign/song/forced/commentary tracks exist for this language. Try
    // lower-priority source languages before falling back to these.
    if (!nonDialogueFallback) {
      nonDialogueFallback = {
        action: 'translate',
        track: sortByOrder(matches)[0],
        sourceLang: wanted,
        targetPresent: false,
        candidates,
      };
    }
  }

  if (audio && profile.audioSpeakers && profile.audioMismatch === 'skip') {
    return nonDialogueFallback || { action: 'skip', reason: 'no-audio-match', targetPresent: false, track: null, sourceLang: null };
  }

  // Untagged tracks (common in older/anime releases and sidecars without a
  // language suffix) cannot match a configured language via metadata. Use them
  // as a fallback when priority list is non-empty and no tagged language
  // matched; in guess mode the detected language already participated above.
  const untagged = untaggedSubtitleMode === 'skip'
    ? []
    : list.filter((track) => (
      track && track.translatable !== false && !track.language?.code
    ));
  if (untagged.length > 0) {
    const candidates = untagged.map((entry) => entry.id);
    const picked = pickByPreference(untagged);
    if (picked) {
      return {
        action: 'translate',
        track: picked,
        sourceLang: trackGuessCode(picked),
        targetPresent: false,
        candidates,
      };
    }
    if (!nonDialogueFallback) {
      const first = sortByOrder(untagged)[0];
      return {
        action: 'translate',
        track: first,
        sourceLang: trackGuessCode(first),
        targetPresent: false,
        candidates,
      };
    }
  }

  if (nonDialogueFallback) return nonDialogueFallback;
  return { action: 'skip', reason: 'no-source-track', targetPresent: false, track: null, sourceLang: null };
}

function pad2(value) {
  return String(Math.trunc(Number(value))).padStart(2, '0');
}

function isGiven(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

/** "S01E02 - Title" when both numbers exist, "E02" when only the episode does. */
function episodeLabel(seasonNumber, episodeNumber, title = null) {
  if (!isGiven(episodeNumber)) return '';
  const suffix = typeof title === 'string' && title.trim() ? ` - ${title.trim()}` : '';
  if (isGiven(seasonNumber)) {
    return `S${pad2(seasonNumber)}E${pad2(episodeNumber)}${suffix}`;
  }
  return `E${pad2(episodeNumber)}${suffix}`;
}

/**
 * Recursively list video files under `folder` as absolute paths. Hidden
 * entries are skipped, directories deeper than maxDepth are not entered, and
 * unreadable directories yield no files instead of throwing.
 */
function findVideoFiles(folder, { maxDepth = 5, signal } = {}) {
  if (signal?.aborted) throw new Error('cancelled');
  const root = path.resolve(folder);
  const files = [];
  const walk = (dir, depth) => {
    if (signal?.aborted) throw new Error('cancelled');
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (signal?.aborted) throw new Error('cancelled');
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth) walk(full, depth + 1);
        continue;
      }
      if (entry.isFile() && isVideoFile(entry.name)) files.push(full);
    }
  };
  walk(root, 0);
  return files.sort();
}

/** Loads subtitle tracks for translation, with file identity caching. */
/**
 * Extract just the first subtitle cues of an embedded track by streaming
 * ffmpeg's SRT/ASS output to stdout and stopping the process as soon as enough
 * cues arrived (or after a short timeout). This avoids demuxing the whole video
 * file just to show a few preview lines.
 */
function streamEmbeddedPreview(videoPath, track, tools, {
  maxCues = 10,
  maxChars = 200_000,
  timeoutMs = 15_000,
  signal,
} = {}) {
  return new Promise((resolve) => {
    if (!tools?.ffmpeg) {
      resolve({ text: '', timedOut: false, error: tools?.error ?? 'ffmpeg not available' });
      return;
    }
    const format = track.format ?? 'srt';
    const muxer = format === 'vtt' ? 'webvtt' : format;
    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-i', videoPath,
      '-map', `0:s:${track.ordinal}`,
      '-f', muxer,
      'pipe:1',
    ];
    let child;
    try {
      child = spawn(tools.ffmpeg, args, { windowsHide: true });
    } catch (error) {
      resolve({ text: '', timedOut: false, error: error.message });
      return;
    }
    let out = '';
    let settled = false;
    let timedOut = false;
    let complete = false;
    let errorMessage = null;
    let abortHandler = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal && abortHandler) {
        try {
          signal.removeEventListener('abort', abortHandler);
        } catch {
          // ignore
        }
        abortHandler = null;
      }
      try {
        child.stdout?.removeAllListeners();
        child.stderr?.removeAllListeners();
        child.removeAllListeners();
        child.kill('SIGKILL');
      } catch {
        // already exited
      }
      resolve({ text: out, timedOut, error: errorMessage, complete });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      finish();
    }, timeoutMs);
    const countCues = (text) => (format === 'ass'
      ? (text.match(/^Dialogue:/gm) ?? []).length
      : (text.match(/\n\s*\n/g) ?? []).length);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      out += chunk;
      if (countCues(out) >= maxCues || out.length > maxChars) finish();
    });
    child.stderr?.on('data', () => {});
    child.on('error', (error) => {
      errorMessage = error.message;
      finish();
    });
    child.on('close', () => {
      complete = true;
      finish();
    });
    if (signal) {
      if (signal.aborted) finish();
      else {
        abortHandler = () => finish();
        signal.addEventListener('abort', abortHandler, { once: true });
      }
    }
  });
}

class TrackLoader {
  constructor({ tools, cacheDir } = {}) {
    this.tools = tools;
    this.cacheDir = cacheDir;
    this.cache = new Map();
  }

  cacheKey(track) {
    const target = track.source === 'sidecar' ? track.path : track.videoPath;
    const stat = fs.statSync(target, { bigint: true, throwIfNoEntry: false });
    return [track.id, stat?.dev, stat?.ino, stat?.size, stat?.mtimeNs, stat?.ctimeNs].join('|');
  }

  async loadTrack(track, { signal, previewLines = 4 } = {}) {
    if (signal?.aborted) throw new Error('cancelled');
    const cacheKey = this.cacheKey(track);
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    if (!track.translatable) throw new Error(track.reason || 'track cannot be translated');

    let text;
    let format;
    if (track.source === 'sidecar') {
      format = track.format;
      text = fs.readFileSync(track.path, 'utf8');
    } else {
      if (!this.tools?.ffmpeg) throw new Error(this.tools?.error ?? 'ffmpeg not available');
      format = track.format ?? 'srt';
      fs.mkdirSync(this.cacheDir, { recursive: true });
      const ext = format === 'ass' ? 'ass' : format === 'vtt' ? 'vtt' : 'srt';
      const temp = path.join(
        this.cacheDir,
        `extract-${crypto.randomBytes(8).toString('hex')}.${ext}`,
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
    // Offline queue preparation can visit an entire library.
    if (this.cache.size >= 16) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(cacheKey, loaded);
    return loaded;
  }

  clearCache() {
    this.cache.clear();
  }

  /**
   * Preview a track: sidecars are read directly; embedded streams are streamed
   * from ffmpeg until enough cues arrive (or until all lines for 0, the stream
   * ends, or the time/byte budget is reached). `previewLines: 0` means all
   * lines, otherwise the returned list is capped at the requested count.
   */
  async previewTrack(track, { signal, previewLines = 6, timeoutMs, maxChars } = {}) {
    if (!track || !track.translatable) throw new Error(track?.reason || 'track cannot be previewed');
    const requested = Number.isFinite(previewLines) ? Math.round(previewLines) : 6;
    const limit = Math.max(0, requested);
    const allLines = limit === 0;
    const embedded = track.source !== 'sidecar';
    let text;
    let timedOut = false;
    let complete = true;
    if (!embedded) {
      text = fs.readFileSync(track.path, 'utf8');
    } else {
      if (!this.tools?.ffmpeg) throw new Error(this.tools?.error ?? 'ffmpeg not available');
      const effectiveTimeout = timeoutMs ?? (allLines
        ? 60_000
        : Math.min(60_000, Math.max(15_000, 15_000 + limit * 150)));
      const effectiveMaxChars = maxChars ?? (allLines
        ? 5_000_000
        : Math.max(200_000, Math.min(5_000_000, limit * 1000)));
      const streamed = await streamEmbeddedPreview(track.videoPath, track, this.tools, {
        maxCues: allLines ? Infinity : Math.max(10, limit + 4),
        maxChars: effectiveMaxChars,
        timeoutMs: effectiveTimeout,
        signal,
      });
      if (streamed.error && !streamed.text) throw new Error(streamed.error);
      text = streamed.text;
      timedOut = streamed.timedOut;
      complete = Boolean(streamed.complete);
    }
    let parsed;
    try {
      parsed = subtitle.parse(text, track.format ?? 'srt');
    } catch (error) {
      if (!embedded || !text.trim()) throw error;
      parsed = { events: [] };
    }
    const preview = subtitle.preview(parsed, allLines ? Infinity : limit);
    return {
      format: track.format ?? 'srt',
      chars: embedded ? null : subtitle.estimateChars(parsed),
      preview,
      guess: detectLanguage(subtitle.preview(parsed, 12)),
      empty: parsed.events.length === 0,
      partial: embedded && !complete,
      timedOut,
      lineLimit: limit,
    };
  }

  /**
   * Collect unique subtitle lines across tracks, preferring dialogue-styled
   * events, capped by line count and total characters. Tracks that fail to
   * load are skipped.
   */
  async sampleLines(tracks, { maxLines = 400, maxChars = 12000, signal } = {}) {
    const list = Array.isArray(tracks) ? tracks : [];
    const lines = [];
    const seen = new Set();
    let chars = 0;

    // Sample at most twelve tracks spread across the season, including both ends.
    const count = Math.min(list.length, 12, maxLines);
    for (let i = 0; i < count; i += 1) {
      const track = list[Math.round(i * (list.length - 1) / Math.max(1, count - 1))];
      if (signal?.aborted) throw new Error('cancelled');
      if (lines.length >= maxLines) break;
      let loaded;
      try {
        loaded = await this.loadTrack(track, { signal, previewLines: 0 });
      } catch (error) {
        if (signal?.aborted || error.message === 'cancelled') throw error;
        continue;
      }
      if (signal?.aborted) throw new Error('cancelled');

      const events = loaded.subtitle?.events ?? [];
      const dialogueEvents = events.filter((event) => !event.style || SAMPLE_STYLE.test(String(event.style)));
      const chosen = dialogueEvents.length > 0 ? dialogueEvents : events;
      const remaining = count - i;
      const quota = Math.ceil((maxLines - lines.length) / remaining);
      const budget = Math.min(maxChars - chars, Math.max(32, Math.ceil((maxChars - chars) / remaining)));
      const candidates = subtitle.toUnits({ events: chosen })
        .map(({ text, speaker }) => speaker ? '[' + speaker + '] ' + text : text)
        .map((line) => line.trim()).filter((line) => line && line.length <= MAX_SAMPLE_LINE_CHARS);
      // Keep short exchanges together while covering the beginning, middle and end.
      const sections = Math.min(3, Math.max(1, Math.floor(Math.min(quota / 6, budget / 120))), candidates.length);
      let taken = 0;
      let used = 0;
      for (let part = 0; part < sections; part += 1) {
        const start = Math.floor(part * candidates.length / sections);
        const end = Math.floor((part + 1) * candidates.length / sections);
        for (const line of candidates.slice(start, end)) {
          if (taken >= Math.ceil(quota * (part + 1) / sections)) break;
          const key = line.toLowerCase();
          if (seen.has(key)) continue;
          if (used + line.length > Math.ceil(budget * (part + 1) / sections)) continue;
          seen.add(key);
          lines.push(line);
          taken += 1;
          used += line.length;
          chars += line.length;
        }
      }
    }
    return lines;
  }
}

module.exports = {
  speechStream, voiceStream,
  classifyDialogueHints,
  classifyTrackFlags,
  detectAssDialogue,
  probeVideoFile,
  selectSourceTrack,
  hasTargetSubtitle,
  trackLanguageCode,
  episodeLabel,
  findVideoFiles,
  TrackLoader,
};

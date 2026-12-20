'use strict';

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { withAudio } = require('./audio-speakers');

const REVISION = '7278e1e70fe206f11671096ffdd38061171dd6e5';
const MODEL = 'Qwen3-ASR-1.7B';

// Bound the upload to the decoded FLAC duration even for older companions
// that reject the entire request for a single overhanging subtitle.
async function audioWindows(audio, windows) {
  const header = Buffer.from(await audio.slice(0, 26).arrayBuffer());
  if (header.length < 26 || header.toString('ascii', 0, 4) !== 'fLaC' ||
      (header[4] & 127) !== 0 || header.readUIntBE(5, 3) !== 34) return windows;
  const rate = header.readUIntBE(18, 3) >>> 4;
  const samples = Number(header.readBigUInt64BE(18) & 0xfffffffffn);
  if (!rate || !samples) return windows;
  const endMs = Math.floor(samples * 1000 / rate);
  // speechPlan guarantees ascending start times.
  const bounded = windows.filter(([start]) => start < endMs)
    .map(([start, end]) => [start, Math.min(end, endMs)]);
  if (!bounded.length) throw Object.assign(new Error('Subtitle timing falls outside the audio'), { permanent: true });
  return bounded;
}

function validate(rows, windows) {
  if (!Array.isArray(rows) || rows.length !== windows.length || !rows.some(r => typeof r?.text === 'string' && r.text.trim())) {
    throw new Error('Incomplete transcript');
  }
  return rows.map((row, i) => {
    const [start, end] = windows[i];
    if (row?.start !== start || row.end !== end || typeof row.text !== 'string' ||
        row.text.length > 4096) throw new Error('Invalid transcript');
    return { start, end, text: row.text };
  });
}

async function request(endpoint, headers, signal, init = {}) {
  const response = await fetch(endpoint, { redirect: 'error', headers, signal, ...init });
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 5000000) throw new Error('Speech response too large');
    chunks.push(chunk);
  }
  if (!response.ok) throw new Error('Speech service HTTP ' + response.status);
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new Error('Invalid speech service response'); }
}

function transcriptKey({ cache, video, index, url, model = MODEL, revision = REVISION }, options) {
  return cache.key(video, index, url, [model === MODEL ? 'qwen3-asr-1.7b' : model, revision, 'windows-120ms-v1', options]);
}

async function readTranscript(cache, key, windows) {
  if (!key) return null;
  try { return validate(await cache.read(key, 'segments'), windows); }
  catch { return null; }
}

// Times are source windows in milliseconds, never inferred word boundaries.
async function transcribe({ video, index, tools, windows, language = 'ja', vocabulary = [], url, token, cache,
  model = MODEL, revision = REVISION, signal, progress = () => {}, pollMs = 1000, group, episode, refresh = false }) {
  if (![model, revision].every(id => typeof id === 'string' && /^[a-zA-Z0-9_./-]{1,128}$/.test(id))
      || (model !== MODEL && revision === REVISION)) throw new Error('Set the speech model name and matching revision');
  if (!Number.isInteger(index) || index < 0 || !windows.length || !token || !revision) {
    throw new Error('Missing speech input');
  }
  windows = structuredClone(windows);
  vocabulary = structuredClone(vocabulary);
  const options = { language, windows, vocabulary };
  if (Buffer.byteLength(JSON.stringify(options)) > 131072) throw new Error('Speech options too large');
  const getKey = () => transcriptKey({ cache, video, index, url, model, revision }, options);
  signal.throwIfAborted();
  const key = await getKey();
  if (key && !refresh) {
    const saved = await readTranscript(cache, key, windows);
    signal.throwIfAborted();
    if (saved) {
      progress('Reusing transcript');
      return saved;
    }
  }

  const auth = { Authorization: 'Bearer ' + token };
  const limited = ms => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  const capabilities = await request(new URL('/v1/capabilities', url), auth, limited(8000));
  if (!capabilities.operations?.includes('transcribe') || capabilities.speech?.revision !== revision ||
      (capabilities.speech.model ?? MODEL) !== model) {
    throw new Error('Speech model unavailable or changed. Check the expected model and revision in Inference Server.');
  }
  const languages = capabilities.speech.languages ?? [capabilities.speech.language];
  if (!Array.isArray(languages) || !languages.includes(language)) {
    throw Object.assign(new Error('Audio service does not support ' + language + ' speech. Check the Inference Server version.'), { permanent: true });
  }
  const id = randomUUID();
  const tasks = new URL('/v1/tasks', url);
  const endpoint = new URL('/v1/tasks/' + id, url);
  const deadline = limited(7200000);
  let submitted = false;
  let done = false;
  let rows, sent;
  try {
    progress('Extracting ' + language.toUpperCase() + ' audio');
    await withAudio(video, index, tools, deadline, async audio => {
      sent = await audioWindows(audio, windows);
      const prefix = Buffer.from(JSON.stringify({ ...options, windows: sent,
        vocabulary: capabilities.speech.vocabulary === false ? [] : vocabulary }));
      const headers = { ...auth, 'X-Operation': 'transcribe', 'X-ASR-Revision': revision,
        'X-ASR-Model': model, 'X-Task-Id': id, 'X-Options-Bytes': String(prefix.length) };
      if (Number.isInteger(episode?.seasonNumber) && Number.isInteger(episode?.episodeNumber)) {
        headers['X-Episode'] = 'S' + String(episode.seasonNumber).padStart(2, '0') + 'E' + String(episode.episodeNumber).padStart(2, '0');
      }
      if (group && capabilities.speechGroups === true) headers['X-Speech-Group'] = group.id;
      // The server can accept the upload even when its reply is lost.
      if (headers['X-Speech-Group']) {
        group.release = async () => {
          const reply = await request(new URL('/v1/groups/' + group.id, url), auth,
            AbortSignal.timeout(140000), { method: 'DELETE' });
          if (reply?.released !== true) throw new Error('Speech group release unconfirmed');
          return reply;
        };
      }
      submitted = true;
      const task = await request(tasks, headers, deadline, { method: 'POST', body: new Blob([prefix, audio]) });
      if (task.id !== id) throw new Error('Unexpected speech task');
    });
    for (;;) {
      const task = await request(endpoint, auth, AbortSignal.any([deadline, AbortSignal.timeout(30000)]));
      if (task.id !== id || task.operation !== 'transcribe') throw new Error('Unexpected speech result');
      if (task.state === 'finished') {
        done = true;
        if (Array.isArray(task.segments) && task.segments.length === sent.length &&
            task.segments.every(row => typeof row?.text === 'string' && !row.text.trim())) {
          throw Object.assign(new Error('No speech recognized in the subtitle windows'), { permanent: true });
        }
        const segments = validate(task.segments, sent);
        rows = windows.map(([start, end], i) => ({ start, end, text: segments[i]?.text ?? '' }));
        break;
      }
      if (task.state !== 'running') {
        const message = {
          invalid_audio: 'Audio service rejected the extracted audio. Check mono 16 kHz FLAC and cue timing.',
          insufficient_memory: 'Insufficient speech model memory',
          polystrata_busy: 'PolyStrata is busy',
          polystrata_unavailable: 'Check the PolyStrata port and model',
          restore_pending: 'PolyStrata recovery pending',
        };
        throw Object.assign(new Error(Object.hasOwn(message, task.error) ? message[task.error] : 'Transcription failed'),
          { permanent: task.error === 'invalid_audio' });
      }
      const stages = ['Loading speech model', 'Checking PolyStrata and freeing GPU memory',
        'Releasing speech model and restoring PolyStrata'];
      progress(stages.includes(task.stage) ? task.stage : 'Transcribing ' + language.toUpperCase() + ' speech', task.percent);
      await delay(pollMs, undefined, { signal: deadline });
    }
  } finally {
    if (submitted && !done) await request(endpoint, auth, AbortSignal.timeout(5000), { method: 'DELETE' }).catch(() => {});
  }
  signal.throwIfAborted();
  if (key) {
    if (await getKey() !== key) throw new Error('Media changed during transcription');
    try { await cache.store(key, rows, signal, 'segments'); } catch {
      signal.throwIfAborted();
      progress('Using transcript for this job only. Check cache storage.');
    }
  }
  signal.throwIfAborted();
  return rows;
}

// Keep original event indices even for out-of-order ASS layers. A whole cue
// can span several printed lines, but cannot safely describe two speakers.
function speechPlan(events) {
  const cues = [];
  events.forEach(({ start, end, style, lines, speakers, rawText }, index) => {
    if (/(?:^|[\s_.-])(?:signs?|titles?|text|op|ed|songs?|lyrics?|karaoke|credits?|typeset)(?:$|[\s_.-]|\d)/i.test(style)
        || /[♪♫♬]/u.test(lines.join('')) || /\\(?:pos|move|k[fo]?)\d*[(\d]/i.test(rawText)
        || lines.every(line => /^\s*(?:\[.*\]|【.*】)\s*$/u.test(line))) return;
    cues.push({ start: Math.round(start / 1000), end: Math.round(end / 1000), index,
      mixed: new Set(speakers?.filter(Boolean)).size > 1 ||
        (lines.length > 1 && lines.some(line => /^\s*[-–—]/u.test(line))) });
  });
  cues.sort((a, b) => a.start - b.start);
  let lastEnd = 0;
  const windows = [];
  const indices = [];
  for (const [i, { start, end, index, mixed }] of cues.entries()) {
    const overlaps = start < lastEnd || cues[i + 1]?.start < end;
    lastEnd = Math.max(lastEnd, end);
    if (mixed || overlaps || !(start >= 0 && start < end && end <= 14400000 && end - start <= 30000)) continue;
    windows.push([start, end]);
    indices.push(index);
  }
  return { windows, indices };
}

function vocabularyFor(profile, model = MODEL) {
  if (model === 'whisper-tiny') return [];
  const terms = new Set();
  for (const { source } of [...(profile?.characters || []), ...(profile?.glossary || [])]) {
    if (typeof source !== 'string' || !/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー・]{1,64}$/u.test(source)) continue;
    if (terms.size === 64 || Buffer.byteLength([...terms, source].join('、')) > 2048) break;
    terms.add(source);
  }
  return [...terms];
}

module.exports = { transcribe, REVISION, MODEL, speechPlan, vocabularyFor, transcriptKey, readTranscript };

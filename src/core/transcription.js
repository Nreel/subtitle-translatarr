'use strict';

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { withAudio } = require('./audio-speakers');

const REVISION = '7278e1e70fe206f11671096ffdd38061171dd6e5';

function validate(rows, windows) {
  if (!Array.isArray(rows) || rows.length !== windows.length || !rows.some(r => typeof r?.text === 'string' && r.text.trim())) {
    throw new Error('Incomplete Japanese transcript');
  }
  return rows.map((row, i) => {
    const [start, end] = windows[i];
    if (row?.start !== start || row.end !== end || typeof row.text !== 'string' ||
        row.text.length > 4096) throw new Error('Invalid Japanese transcript');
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

// Times are source windows in milliseconds, never inferred word boundaries.
async function transcribe({ video, index, tools, windows, vocabulary = [], url, token, cache,
  revision = REVISION, signal, progress = () => {}, pollMs = 1000 }) {
  if (!Number.isInteger(index) || index < 0 || !windows.length || !token || !revision) {
    throw new Error('Missing speech input');
  }
  windows = structuredClone(windows);
  vocabulary = structuredClone(vocabulary);
  const options = { language: 'ja', windows, vocabulary };
  const prefix = Buffer.from(JSON.stringify(options));
  if (prefix.length > 131072) throw new Error('Speech options too large');
  const identity = ['qwen3-asr-1.7b', revision, 'windows-120ms-v1', options];
  const getKey = () => cache.key(video, index, url, identity);
  signal.throwIfAborted();
  const key = await getKey();
  if (key) {
    const saved = await cache.read(key, 'segments').catch(() => null);
    signal.throwIfAborted();
    if (saved) {
      let valid;
      try { valid = validate(saved, windows); } catch { /* Recompute damaged results. */ }
      if (valid) {
        progress('Reusing Japanese transcript');
        return valid;
      }
    }
  }

  const auth = { Authorization: 'Bearer ' + token };
  const limited = ms => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  const capabilities = await request(new URL('/v1/capabilities', url), auth, limited(8000));
  if (!capabilities.operations?.includes('transcribe') || capabilities.speech?.revision !== revision ||
      capabilities.speech.language !== 'ja') throw new Error('Japanese speech model unavailable or changed');
  const id = randomUUID();
  const tasks = new URL('/v1/tasks', url);
  const endpoint = new URL('/v1/tasks/' + id, url);
  const deadline = limited(7200000);
  let submitted = false;
  let done = false;
  let rows;
  try {
    progress('Extracting Japanese audio');
    await withAudio(video, index, tools, deadline, async audio => {
      const headers = { ...auth, 'X-Operation': 'transcribe', 'X-ASR-Revision': revision,
        'X-Task-Id': id, 'X-Options-Bytes': String(prefix.length) };
      submitted = true;
      const task = await request(tasks, headers, deadline, { method: 'POST', body: new Blob([prefix, audio]) });
      if (task.id !== id) throw new Error('Unexpected speech task');
    });
    for (;;) {
      const task = await request(endpoint, auth, AbortSignal.any([deadline, AbortSignal.timeout(30000)]));
      if (task.id !== id || task.operation !== 'transcribe') throw new Error('Unexpected speech result');
      if (task.state === 'finished') {
        done = true;
        rows = validate(task.segments, windows);
        break;
      }
      if (task.state !== 'running') {
        throw new Error(task.error === 'insufficient_memory' ? 'Insufficient speech model memory' : 'Transcription failed');
      }
      progress(task.stage === 'Loading Japanese speech model' ? task.stage : 'Transcribing Japanese', task.percent);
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

function vocabularyFor(profile) {
  const terms = new Set();
  for (const { source } of [...(profile?.characters || []), ...(profile?.glossary || [])]) {
    if (typeof source !== 'string' || !/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー・]{1,64}$/u.test(source)) continue;
    if (terms.size === 64 || Buffer.byteLength([...terms, source].join('、')) > 2048) break;
    terms.add(source);
  }
  return [...terms];
}

module.exports = { transcribe, REVISION, speechPlan, vocabularyFor };

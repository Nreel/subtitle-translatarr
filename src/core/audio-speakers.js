'use strict';

const fs = require('node:fs/promises');
const { openAsBlob } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { groupedVoices } = require('./audio-service');
const { execFile } = require('./ffmpeg');

// pyannote gives seconds; subtitle events use integer microseconds.
// Reject short, mixed and overlapping turns rather than guessing at a cut.
function alignVoices(events, turns) {
  if (!Array.isArray(turns) || turns.length > 50000) throw new Error('Invalid speaker timeline');
  const sorted = turns.map(({ start, end, speaker }) => {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start ||
        typeof speaker !== 'string' || !/^SPEAKER_[0-9]{1,5}$/.test(speaker)) {
      throw new Error('Invalid speaker turn');
    }
    return { start: Math.round(start * 1e6), end: Math.round(end * 1e6), speaker };
  }).sort((a, b) => a.start - b.start);
  const voices = {};
  let first = 0;
  const cues = events.map((event, index) => ({ ...event, index })).sort((a, b) => a.start - b.start);
  for (const { start, end, index, lines } of cues) {
    if (end <= start || (lines.length > 1 && lines.some((line) => /^[-–—]/u.test(line.trim())))) continue;
    while (first < sorted.length && sorted[first].end <= start) first++;
    const totals = new Map();
    for (let i = first; i < sorted.length && sorted[i].start < end; i++) {
      const turn = sorted[i];
      const overlap = Math.min(end, turn.end) - Math.max(start, turn.start);
      if (overlap > 0) totals.set(turn.speaker, (totals.get(turn.speaker) || 0) + overlap);
    }
    const [[voice, duration] = [], [, other = 0] = []] = [...totals].sort((a, b) => b[1] - a[1]);
    if (duration >= Math.max(350000, (end - start) * 0.55) && other < 120000) voices[index] = voice;
  }
  return voices;
}

async function probeAudio({ url, token }, fetchImpl = fetch, signal) {
  if (!url) return { ok: false, error: 'Set a service URL in Settings → Audio analysis.' };
  try {
    const timeout = AbortSignal.timeout(8000);
    const res = await fetchImpl(new URL('/health', url).href, {
      redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { 'X-Audio-Probe': '1', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    });
    if (!res.ok) {
      await res.body?.cancel();
      return { ok: false, error: [401, 403].includes(res.status)
        ? 'Check the audio service token.' : 'Audio service returned HTTP ' + res.status };
    }
    let body = '';
    for await (const chunk of res.body) {
      body += Buffer.from(chunk).toString();
      if (body.length > 64) break;
    }
    if (body.trim() !== 'ready') return { ok: false, error: 'Unexpected response. Check the pyannote service URL.' };
    const device = res.headers.get('x-audio-device');
    return { ok: true, ...(res.headers.get('x-audio-groups') === '1' && { audioGroups: true }), detail: ['cpu', 'cuda'].includes(device) ? device : 'legacy' };
  } catch {
    return { ok: false, error: 'Cannot reach pyannote. Check the address and start the service.' };
  }
}

async function analyzeAudio({ file: episode, track, stream, tools, events, signal, progress, url, token, cache, group, refresh = false }) {
  if (!Number.isInteger(stream.index)) throw new Error('Missing audio stream index');
  signal.throwIfAborted();
  const key = await cache?.key(track.videoPath, stream.index, url).catch(() => null);
  if (key && !refresh) {
    const saved = await cache.read(key).catch(() => null);
    signal.throwIfAborted();
    if (saved) {
      try {
        const voices = alignVoices(events, saved);
        progress('Reusing saved audio analysis');
        return voices;
      } catch { /* A malformed timeline is a cache miss. */ }
    }
  }
  // Avoid decoding whole episodes while the PC is asleep.
  const health = await probeAudio({ url, token }, fetch, signal);
  signal.throwIfAborted();
  if (!health.ok) throw Object.assign(new Error(health.error), { audioOffline: true });
  const endpoint = new URL('/diarize', url);
  progress('Extracting audio for speaker identification');
  return withAudio(track.videoPath, stream.index, tools, signal, async body => {
    progress('Grouping voices with pyannote');
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (Number.isInteger(episode?.seasonNumber) && Number.isInteger(episode?.episodeNumber)) {
      headers['X-Episode'] = 'S' + String(episode.seasonNumber).padStart(2, '0') +
        'E' + String(episode.episodeNumber).padStart(2, '0');
    }

    const turns = group && token && health.audioGroups
      ? await groupedVoices({ group, url, headers, body, signal, progress })
      : await legacyVoices(endpoint, headers, body, signal);
    const voices = alignVoices(events, turns);
    signal.throwIfAborted();
    if (key) {
      const current = await cache.key(track.videoPath, stream.index, url);
      if (current !== key) throw new Error('Media changed during audio analysis');
      try {
        await cache.write(key, turns, signal);
      } catch {
        signal.throwIfAborted();
        progress('Using voice timings for this job only. Check cache storage.');
      }
    }
    signal.throwIfAborted();
    return voices;
  });
}

async function legacyVoices(endpoint, headers, body, signal) {
  const response = await fetch(endpoint, {
    method: 'POST', body, redirect: 'error',
    headers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(7200000)]),
  }).catch((error) => { throw Object.assign(error, { audioOffline: true }); });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error('Audio service returned HTTP ' + response.status), {
      audioOffline: response.status >= 500 || [401, 403, 404, 429].includes(response.status),
    });
  }
  // The service flushes headers and whitespace heartbeats during long CPU jobs.
  let data = '';
  try {
    for await (const chunk of response.body) {
      data += Buffer.from(chunk).toString('utf8');
      if (data.length > 5000000) throw new Error('Speaker timeline too large');
    }
  } catch (error) {
    if (error instanceof TypeError || error.name === 'TimeoutError') error.audioOffline = true;
    throw error;
  }
  return JSON.parse(data).turns;
}

async function withAudio(video, index, tools, signal, use) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'subtitle-voices-'));
  try {
    const file = path.join(dir, 'dialogue.flac');

    await execFile(tools.ffmpeg, ['-nostdin', '-v', 'error', '-i', video,
      '-map', '0:' + index, '-af', 'aresample=16000:async=1:first_pts=0',
      '-ac', '1', '-ar', '16000', '-c:a', 'flac', file], { signal, timeout: 600000 });
    return await use(await openAsBlob(file, { type: 'audio/flac' }));
  } finally {
    await fs.rm(dir, { force: true, recursive: true });
  }
}

module.exports = { alignVoices, analyzeAudio, probeAudio, withAudio };

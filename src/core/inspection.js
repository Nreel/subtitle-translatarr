'use strict';

const { formatLLMContext, normalizeContextProfile, contextMatchesTargetLang } = require('./context');
const { languageProfileKey } = require('./language-profile');
const { toSourceCode } = require('./lang');
const { voiceStream, speechStream } = require('./tracks');
const { alignVoices } = require('./audio-speakers');
const { MODEL, speechPlan, vocabularyFor, transcriptKey, readTranscript } = require('./transcription');
const { speakerKey } = require('./speakers');
const subtitle = require('./subtitle');
const { buildClient } = require('./backends');
const { runTranslation } = require('./pipeline');
const { httpError } = require('./util');

function translationLimits(client, contextProfile) {
  const llmContext = formatLLMContext(contextProfile);
  const historyLines = Number.isFinite(client.historyLines) ? client.historyLines : 12;
  const historyEstimate = client.contextMode === 'window' && historyLines > 0
    ? Array.from({ length: historyLines }, () => ({ source: 'x'.repeat(320), target: 'x'.repeat(320) }))
    : [];
  let batchBytes = null;
  let batchLines = null;
  if (typeof client.batchLimits === 'function') {
    const limits = client.batchLimits({ context: llmContext, history: historyEstimate });
    batchBytes = limits.bytes;
    batchLines = limits.lines;
  }
  return { batchBytes, batchLines, historyLines };
}

// No health probes or model calls. Use the normal splitter and request formatter,
// stopping at the transport boundary. Never return headers or arbitrary extra JSON.
async function firstRequest(app, track, loaded, profile, contextProfile, speech) {
  const backend = app.settings.getBackends().find(b => b.enabled !== false);
  if (!backend) throw httpError(400, 'Enable a translation backend to preview its request.');
  const controller = new AbortController();
  const client = buildClient(backend, { fetchImpl: async () => { throw new Error('Preview is offline'); } });
  let request;
  client.request = async (_, { body }) => {
    const allowed = ['model', 'messages', 'temperature', 'top_p', 'top_k', 'seed', 'presence_penalty',
      'frequency_penalty', 'max_tokens', 'max_completion_tokens', 'response_format', 'reasoning_effort', 'cache_prompt'];
    request = Object.fromEntries(allowed.filter(k => Object.hasOwn(body, k) && !Object.hasOwn(client.extraParams, k))
      .map(k => [k, body[k]]));
    controller.abort();
    throw new Error('cancelled');
  };
  const outcome = await runTranslation({
    jobs: [{ track, sourceLang: track.language?.code ? toSourceCode(track.language.code) : null }],
    scan: { loadTrack: async () => loaded }, client, signal: controller.signal,
    previewOnly: true, concurrency: 1, outputMode: 'sidecar',
    sourceLangMode: profile.sourceLangMode, targetLang: profile.targetLang, contextProfile, speech,
    ...translationLimits(client, contextProfile),
  });
  if (!request) throw httpError(400, outcome.errors[0]?.message || 'No request for this track.');
  return { backend: backend.name, request };
}

async function inspectTrack(app, titleId, fileId, trackId, mode) {
  const title = app.state.titles[titleId];
  const file = Object.values(title?.files || {}).find(f => f.id === fileId);
  const track = file?.tracks?.find(t => t.id === trackId);
  if (!track || !file.exists) throw httpError(404, 'File or subtitle track unavailable.');
  if (!track.translatable) throw httpError(400, 'Select a readable source subtitle.');
  const profile = app.settings.getLanguageProfile();
  const { url } = app.settings.getAudioConnection();
  const cache = app.audioCache;
  const season = app.library.seasonNumberForFile(title, file);
  const saved = app.library.contextForSeason(title, season)?.profile;
  const initialTrack = app.loader.cacheKey(track);
  const initialVideo = app.loader.cacheKey({ videoPath: file.path });
  const loaded = await app.loader.loadTrack(track, { signal: AbortSignal.timeout(60000) });
  const events = loaded.subtitle?.events;
  if (!events?.length) throw httpError(400, 'No readable subtitle cues.');
  const model = app.worker.speechModel;
  const stream = speechStream(track, profile);
  const language = stream && languageProfileKey(stream.code).toLowerCase();
  const byEvent = {};
  let speech;
  if (stream && (mode === 'analysis' || profile.japaneseSpeech)) {
    const { windows, indices } = speechPlan(events);
    const vocabulary = language === 'ja' ? vocabularyFor(saved, model.model) : [];
    const key = await transcriptKey({ cache, video: file.path, index: stream.index, url, ...model },
      { language, windows, vocabulary }).catch(() => null);
    const rows = await readTranscript(cache, key, windows);
    if (rows) {
      rows.forEach(({ text }, i) => { if (text.trim()) byEvent[indices[i]] = text.trim(); });
      speech = { language, byEvent, key: speakerKey(track.id, subtitle.toUnits(loaded.subtitle), [], events) };
    }
  }
  function checkCurrent() {
    if (app.state.titles[titleId] !== title || !Object.values(title.files).includes(file)
        || app.loader.cacheKey({ videoPath: file.path }) !== initialVideo
        || !file.tracks.includes(track) || app.loader.cacheKey(track) !== initialTrack) {
      throw httpError(409, 'The file changed during inspection. Refresh and try again.');
    }
  }
  if (mode === 'request') {
    checkCurrent();
    const context = normalizeContextProfile(saved);
    return firstRequest(app, track, loaded, profile,
      contextMatchesTargetLang(context, profile.targetLang) ? context : normalizeContextProfile(null), speech);
  }
  const voice = voiceStream(track, profile).stream;
  let voices = {};
  if (voice) {
    const key = await cache.key(file.path, voice.index, url).catch(() => null);
    const turns = key && await cache.read(key).catch(() => null);
    if (turns) {
      try { voices = alignVoices(events, turns); } catch { /* Invalid cache is a miss. */ }
    }
  }
  const rows = [];
  events.forEach(({ start, end, lines }, i) => {
    if (voices[i] || byEvent[i]) rows.push({ cue: i + 1, start: Math.round(start / 1000),
      end: Math.round(end / 1000), source: lines.join(' '), voice: voices[i], transcript: byEvent[i] });
  });
  checkCurrent();
  return { rows, total: events.length, voiceLanguage: voice?.code, language, model: model.model || MODEL,
    voices: Object.keys(voices).length, transcripts: Object.keys(byEvent).length };
}

module.exports = { inspectTrack, translationLimits };

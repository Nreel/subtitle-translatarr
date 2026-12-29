'use strict';

// Private extracted subtitle JSON on stdin. No library paths or app settings.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildClient } = require('../src/core/backends');
const { translationLimits } = require('../src/core/inspection');
const { runTranslation } = require('../src/core/pipeline');
const sub = require('../src/core/subtitle');

async function measure({ text, format, subtitle, glossary = [], join = false, countHint = false,
  targetLang = 'RU', reading = null, examples = false, observeReply = null, grouping = false,
  intent = false, profile = null, transcript = null, observeRequest = null,
  adaptive = false, listenerTrial, openingReplies, reconcileSpeech = false, sourceHistory = false,
  openingOnly = false, exampleMode = 'none', transformMessages, fetchImpl }, mode, backend) {
  if (!['system', 'continuous', 'reset', 'split'].includes(mode)) throw Error('Unknown mode');
  const source = subtitle ?? sub.parse(text, format);
  const units = sub.toUnits(source);
  const reset = mode === 'reset' || mode === 'split';
  const contextProfile = { glossary, ...profile,
    window: { ...profile?.window, resetContinuityAtScene: reset, sceneGapSeconds: 3 } };
  const client = buildClient({ ...backend, contextMode: mode === 'system' ? 'system' : 'window' }, {fetchImpl});
  if (observeRequest) require('./thinking-audio').observe(client, observeRequest);
  // Diagnostic control only. Keep scene packing but withhold history.
  if (mode === 'split') client.historyLines = 0;
  const requests = [], batches = [], output = [], planning = [];
  const limits = translationLimits(client, contextProfile);
  const effective = adaptive ? require('./history-budget').install(client, limits, planning, contextProfile) : limits;
  const joined = [];
  if (grouping) require('./timestamp-groups').install(client);
  if (reading) require('./reading-budget').install(client, source, reading);
  if (join === 'quoted') {
    require('./cue-study').joinClient(client, source, joined, true, require('./quoted-dialogue').spansLines);
  } else if (join) require('./cue-study').joinClient(client, source, joined, join === 'aligned');
  const chat = client.chat.bind(client);
  const effort = client.reasoning;
  client.chat = async (messages, options) => {
    let data;
    try { data = JSON.parse(messages.at(-1).content); } catch { /* text fallback */ }
    requests.push({ size: data?.lines?.length, history: data?.history?.length });
    if (exampleMode !== 'none' && data?.lines?.length) {
      messages = require('./relevant-examples').illustrate(messages, data.lines.map(r => r.text), targetLang, exampleMode);
    }
    if (sourceHistory && data?.history?.length) {
      messages = require('./glossary-choices').withoutDrafts(messages);
    }
    if (reconcileSpeech && [...(data?.lines ?? []), ...(data?.cues ?? [])].some(line => line.japanese || line.transcript)) {
      messages = require('./speech-conflicts').reconcile(messages);
    }
    if (openingOnly) {
      if (!Array.isArray(data?.history)) throw Error('Opening trial requires JSON history');
      client.reasoning = data.history.length ? 'off' : effort;
    }
    if (listenerTrial !== undefined) {
      // Both arms establish the preceding exchange with ordinary decoding.
      client.reasoning = data?.history?.length ? effort : 'off';
      if (listenerTrial && data?.history?.length) {
        const rule = 'Track the speaker and the listener separately. When the listener is unchanged, ' +
          'keep the form of address established in the translation history. Follow new audience cues in the current dialogue.';
        messages = messages.map(m => m.role === 'system' ? { ...m, content: m.content + '\n' + rule } : m);
      }
    }
    if (intent && data?.lines?.length) messages = require('./question-intent').instruct(messages);
    if (transformMessages && data?.lines?.length) messages = transformMessages(messages, data);
    if (examples && data?.lines?.length) {
      messages = require('./history-address').demonstrate(messages, targetLang, examples === true ? 'informal' : examples);
    }
    if (countHint && data?.lines?.length) {
      const n = data.lines.length;
      const rule = 'Return exactly ' + n + ' values for keys 1 through ' + n +
        '. Each input text is one indivisible unit. Never move words to another key.';
      messages = messages.map(m => m.role === 'system' ? { ...m, content: m.content + ' ' + rule } : m);
    }
    const opening = listenerTrial !== undefined && openingReplies && data?.lines?.length && !data?.history?.length
      ? JSON.stringify([messages, options?.responseFormat, options?.temperature, options?.maxTokens]) : null;
    const cached = opening && openingReplies.get(opening);
    const reply = cached ? structuredClone(cached) : await chat(messages, options);
    if (opening && !cached) openingReplies.set(opening, structuredClone(reply));
    if (observeReply && data?.lines?.length) observeReply(data, reply.content);
    return reply;
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'continuity-'));
  const track = { id: 'sample', source: 'embedded', ordinal: 0, fileName: 'sample.mkv',
    videoPath: path.join(dir, 'sample.mkv'), translatable: true };
  const started = Date.now();
  try {
    const result = await runTranslation({
      jobs: [{ track, sourceLang: 'EN' }], targetLang, client, contextProfile,
      speech: transcript && { language: transcript.language, byEvent: transcript.byEvent,
        key: require('../src/core/speakers').speakerKey(track.id, units, [], source.events) },
      ...effective, concurrency: 1, format: 'srt', outputMode: 'sidecar',
      scan: { loadTrack: async () => ({ subtitle: source, chars: sub.estimateChars(source) }) },
      emit(event) {
        if (event.type !== 'lines:done') return;
        batches.push({ first: event.results[0].line, size: event.results.length, calls: requests.length });
        output.push(...event.results.map(row => row.target));
      },
    });
    const ms = Date.now() - started;
    if (result.errors.length || !result.results.length) throw Error(result.errors[0]?.message || 'No output');
    const saved = sub.parse(fs.readFileSync(result.results[0].target, 'utf8'), 'srt');
    if (output.length !== units.length || output.some(s => !s.trim()) ||
        saved.events.length !== source.events.length || saved.events.some((event, i) =>
          event.start !== source.events[i].start || event.end !== source.events[i].end)) {
      throw Error('Missing output or changed cue timing');
    }
    return { mode, targetLang, ms, cues: saved.events.length, tokens: result.tokensUsed,
      ...(adaptive ? { planning } : {}),
      warnings: result.warnings.length, batches, requests, output, joined };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function compare({ text, format }, runs) {
  const source = sub.parse(text, format);
  const units = sub.toUnits(source);
  const modes = ['system', 'continuous', 'reset', 'split'];
  const ordered = modes.map(mode => runs.find(run => run.mode === mode));
  if (ordered.some(run => !run || run.output.length !== units.length || run.cues !== source.events.length)) {
    throw Error('Need all four runs on the same input');
  }
  const shape = run => JSON.stringify(run.batches.map(({ first, size }) => [first, size]));
  if (shape(ordered[0]) !== shape(ordered[1]) || shape(ordered[2]) !== shape(ordered[3])) {
    throw Error('Batch boundaries changed within a comparison pair');
  }
  const metrics = ordered.map(({ mode, ms, requests, batches, tokens, warnings }) => ({
    mode, ms, tokens, warnings, batches: batches.length, calls: requests.length,
    extraCalls: requests.length - batches.length, withHistory: requests.filter(r => r.history > 0).length,
    singletons: batches.filter(b => b.size === 1).length,
  }));
  const openings = ordered[0].batches.filter(({ first }) => {
    const i = first - 1;
    const unit = units[i];
    return i > 0 && unit.lineIndex === 0 && unit.text.length <= 35 &&
      source.events[unit.eventIndex].start - source.events[units[i - 1].eventIndex].end <= 3e6;
  });
  const count = Math.min(12, openings.length);
  const selected = Array.from({ length: count }, (_, i) =>
    openings[Math.floor((i + 0.5) * openings.length / count)].first);
  const singletons = ordered[2].batches.filter(b => b.size === 1).map(b => b.first);
  const review = [...new Set([...selected, ...singletons])].map(first => {
    const cue = units[first - 1].eventIndex;
    let start = first - 1, end = first;
    while (start && units[start - 1].eventIndex >= cue - 1) start--;
    while (end < units.length && units[end].eventIndex <= cue + 1) end++;
    return {
      first, start: start + 1,
      source: units.slice(start, end).map(({ text, eventIndex }) => ({ text, offset: eventIndex - cue })),
      translations: Object.fromEntries(ordered.map(run => [run.mode, run.output.slice(start, end)])),
    };
  });
  return { cues: source.events.length, units: units.length, metrics, selected, singletons, review };
}

async function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  if (process.argv[2] === '--compare') {
    const runs = process.argv.slice(3).map(file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
    console.log(JSON.stringify(compare(input, runs), null, 2));
    return;
  }
  const baseUrl = 'http://127.0.0.1:8780';
  const model = 'gemma-4-26b-a4b-qat-ud-q4_k_xl';
  const models = await (await fetch(baseUrl + '/v1/models')).json();
  if (!models.data.some(m => m.id === model)) throw Error('Unexpected backend');
  const result = await measure(input, process.argv[2], { baseUrl, model, maxLines: 8,
    contextTokens: 32768, temperature: 1, topP: 0.95, topK: 64, reasoning: 'off', historyLines: 12 });
  console.log(JSON.stringify(result));
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { measure, compare };

'use strict';

const { createHash } = require('node:crypto');
const { groupOrQuote } = require('./russian-address');

function speakerKey(trackId, units, characters, events = []) {
  return createHash('sha256').update(JSON.stringify([trackId, units, characters, events.map(({ start, end }) => [start, end])])).digest('hex');
}

function speakerHints(units, characters, mapped = {}, addressRules = []) {
  const names = new Map();
  const cast = {};
  characters.forEach((person, index) => {
    const id = 'C' + (index + 1);
    const { source, target, gender, relations, speech, role } = person;
    cast[id] = { source, target, gender, relations, speech, role };
    for (const name of [source, target]) {
      if (!name) continue;
      const key = name.trim().toLowerCase();
      if (!names.has(key)) names.set(key, id);
      else if (names.get(key) !== id) names.set(key, null);
    }
  });
  const hints = units.map((unit, index) => {
    const label = unit.speaker?.trim();
    const match = names.get(label?.toLowerCase());
    const guess = mapped[index];
    const hint = {};
    if (guess?.voice) hint.voice = guess.voice;
    if (match) hint.speaker = match;
    else if (label) hint.label = label;
    for (const field of ['speaker', 'to']) {
      const id = guess?.[field];
      if (!hint[field] && typeof id === 'string' && Object.hasOwn(cast, id)) hint[field] = id;
    }
    if (hint.to === hint.speaker) delete hint.to;
    const speaker = cast[hint.speaker];
    if (speaker?.gender) {
      hint.speakerName = speaker.source;
      hint.speakerGender = speaker.gender;
    }
    const listener = cast[hint.to];
    if (listener?.gender) hint.listenerGender = listener.gender;
    if (speaker && listener && !guess?.addressException && !groupOrQuote(unit.text)) {
      const rule = addressRules.find((row) => row.speaker === speaker.source && row.listener === listener.source);
      if (rule) {
        hint.speakerName = speaker.source;
        hint.listenerName = listener.source;
        hint.addressForm = rule.form;
        if (rule.relationship) hint.relationship = rule.relationship;
      }
    }
    return hint;
  });
  return { cast, hints };
}

// Count distinct timed cues, never wrapped lines. Conflicting names veto propagation.
// A voice can support a speaker assignment, never the identity of the listener.
function voiceMatches(units, hints, voices, mapped = {}) {
  const evidence = new Map();
  units.forEach(({ eventIndex }, i) => {
    const voice = voices[eventIndex];
    const id = hints[i].speaker || mapped[i]?.speaker;
    if (!voice || !id) return;
    if (!evidence.has(voice)) evidence.set(voice, { ids: new Set(), cues: new Set(), labels: new Set() });
    const group = evidence.get(voice);
    group.ids.add(id);
    group.cues.add(eventIndex);
    if (hints[i].speaker) group.labels.add(eventIndex);
  });
  const result = {};
  units.forEach(({ eventIndex }, i) => {
    const voice = voices[eventIndex];
    if (!voice || hints[i].label) return;
    const group = evidence.get(voice);
    if (group?.ids.size > 1) return;
    result[i] = { voice };
    if (group && (group.labels.size >= 2 || group.cues.size >= 3)) {
      const [speaker] = group.ids;
      if (speaker !== mapped[i]?.to) result[i].speaker = speaker;
    }
  });
  return result;
}

// A model can only select a known character. Keep evidence local to each exchange.
async function mapSpeakers({ client, units, characters, signal, progress, voices = {} }) {
  const { cast, hints } = speakerHints(units, characters);
  const anchors = voiceMatches(units, hints, voices);
  const mapped = {};
  const size = 24;
  for (let start = 0; start < units.length; start += size) {
    if (signal.aborted) throw new Error('cancelled');
    const end = Math.min(start + size, units.length);
    const offset = Math.max(0, start - 3);
    const lines = units.slice(offset, end + 3).map((unit, i) => ({
      n: offset + i + 1, cue: unit.eventIndex, text: unit.text, ...anchors[offset + i], ...hints[offset + i],
    }));
    const rows = await client.identifySpeakers({ cast, lines, signal });
    const seen = new Set();
    for (const row of rows) {
      if (!Number.isInteger(row?.n) || row.n <= start || row.n > end) continue;
      const index = row.n - 1;
      if (seen.has(index)) {
        delete mapped[index];
        continue;
      }
      seen.add(index);
      if (!Array.isArray(row.evidence) || !row.evidence.some((n) =>
        Number.isInteger(n) && n > offset && n <= offset + lines.length)) continue;
      if (hints[index].speaker && row.speaker && hints[index].speaker !== row.speaker) continue;
      const result = {};
      for (const key of ['speaker', 'to']) {
        const id = row[key];
        if (typeof id === 'string' && Object.hasOwn(cast, id)) result[key] = id;
      }
      if (['group', 'quote', 'sarcasm', 'register'].includes(row.addressException)) {
        result.addressException = row.addressException;
        if (row.addressException === 'group' || row.addressException === 'quote') delete result.to;
      }
      if (Object.keys(result).length) mapped[index] = result;
    }
    progress(end, units.length);
  }
  for (const [index, match] of Object.entries(voiceMatches(units, hints, voices, mapped))) {
    mapped[index] = { ...match, ...mapped[index] };
  }
  return mapped;
}

module.exports = { speakerKey, speakerHints, mapSpeakers, voiceMatches };

'use strict';

const { createHash } = require('node:crypto');
const { groupOrQuote } = require('./russian-address');

function speakerKey(trackId, units, characters, events = []) {
  return createHash('sha256').update(JSON.stringify([trackId, units, characters, events.map(({ start, end }) => [start, end])])).digest('hex');
}

// Recover only explicit vocatives with a saved directional rule. A mention
// elsewhere in the text, a voice match or rank alone cannot identify a listener.
function directListeners(units, mapped, names, cast, rules) {
  const listeners = new Map();
  if (!rules.length) return listeners;
  for (let first = 0, end; first < units.length; first = end) {
    end = first + 1;
    const unit = units[first];
    if (Number.isInteger(unit.eventIndex)) {
      while (end < units.length && units[end].eventIndex === unit.eventIndex) end++;
    }
    const speaker = names.get(unit.speaker?.trim().toLowerCase());
    if (!speaker || !unit.text?.includes(',')) continue;
    const parts = units.slice(first, end);
    const text = parts.map(p => p.text).join(' ').trim();
    const match = /^([^,]{1,80}),\s+(?:(?:have|can|could|will|would|are|were|do|did|should|must|may|won't|don't|can't|how are|what do|why did)\s+)?you\b/iu.exec(text);
    if (!match || groupOrQuote(text) || /\byou\s+(?:and|as a group|three|four|two|lot|guys|people|all|both|yourselves)\b/iu.test(text)) continue;
    const to = names.get(match[1].trim().toLowerCase());
    if (!to || to === speaker || !rules.some(rule =>
      rule.speaker === cast[speaker].source && rule.listener === cast[to].source)) continue;
    if (parts.some((part, i) => {
      const guess = mapped[first + i];
      return part.speaker !== unit.speaker || /^\s*[-—–]/u.test(part.text) || guess?.addressException
        || (guess?.to && guess.to !== to) || (guess?.speaker && guess.speaker !== speaker);
    })) continue;
    parts.forEach((part, i) => {
      if (/\b(?:you|your|yourself|yours)\b/iu.test(part.text)) listeners.set(first + i, to);
    });
  }
  return listeners;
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
  const explicit = directListeners(units, mapped, names, cast, addressRules);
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
    if (!hint.to && explicit.has(index)) hint.to = explicit.get(index);
    if (hint.to === hint.speaker) delete hint.to;
    const speaker = cast[hint.speaker];
    if (speaker?.gender) {
      hint.speakerName = speaker.source;
      hint.speakerGender = speaker.gender;
    }
    const listener = cast[hint.to];
    if (listener?.gender) hint.listenerGender = listener.gender;
    if (listener?.source && /\b(?:you|your|yours|yourself)\b/iu.test(unit.text)) {
      hint.listenerName = listener.source;
    }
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
async function mapSpeakers({ client, units, characters, signal, progress, voices = {},
  events = [], focusListeners = false, onRetry = () => {}, onGap = () => {} }) {
  const { cast, hints } = speakerHints(units, characters);
  const anchors = voiceMatches(units, hints, voices);
  const mapped = {};
  const size = 24;
  async function batch(start, end, retry) {
    if (signal.aborted) throw new Error('cancelled');
    const offset = Math.max(0, start - 3);
    const lines = units.slice(offset, end + 3).map((unit, i) => ({
      n: offset + i + 1, cue: unit.eventIndex, text: unit.text, ...anchors[offset + i], ...hints[offset + i],
    }));
    const focused = focusListeners && lines.every(line => line.speaker);
    if (focused) {
      lines.forEach((line, i) => {
        const current = events[line.cue];
        const before = events[lines[i - 1]?.cue];
        if (current?.style) line.style = current.style;
        if (current && before && current.start - before.end > 3_000_000) line.newScene = true;
      });
    }
    let rows;
    try {
      rows = await client.identifySpeakers({ cast, lines, signal, focused });
      if (!Array.isArray(rows)) throw Object.assign(new Error('Invalid speaker batch'), { speakerBatch: true });
    } catch (error) {
      if (signal.aborted || !error.speakerBatch) throw error;
      if (!retry && end - start > 1) {
        const middle = Math.ceil((start + end) / 2);
        onRetry(start + 1, end);
        await batch(start, middle, true);
        await batch(middle, end, true);
      } else {
        onGap(start + 1, end);
        progress(end, units.length);
      }
      return;
    }
    if (signal.aborted) throw new Error('cancelled');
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
      if (focused && groupOrQuote(units[index].text)) delete result.to;
      if (Object.keys(result).length) mapped[index] = result;
    }
    progress(end, units.length);
  }
  for (let start = 0; start < units.length; start += size) {
    await batch(start, Math.min(start + size, units.length), false);
  }
  // A wrapped sentence with one known speaker may span two requests.
  // Do not carry a listener into a different turn, quotation or group.
  if (focusListeners) {
    for (let first = 0, end; first < units.length; first = end) {
      end = first + 1;
      const cue = units[first].eventIndex;
      if (!Number.isInteger(cue) || !hints[first].speaker) continue;
      while (end < units.length && units[end].eventIndex === cue) end++;
      if (end === first + 1) continue;
      const parts = units.slice(first, end);
      if (parts.some((part, i) => hints[first + i].speaker !== hints[first].speaker
        || mapped[first + i]?.addressException || /^\s*[-–—]/u.test(part.text))) continue;
      if (groupOrQuote(parts.map(p => p.text).join(' '))) continue;
      const ids = new Set(parts.map((_, i) => mapped[first + i]?.to).filter(Boolean));
      if (ids.size !== 1 || ids.has(hints[first].speaker)) continue;
      const [to] = ids;
      for (let i = first; i < end; i++) {
        if (/\b(?:you|your|yourself|yours)\b/i.test(units[i].text)) mapped[i] = { ...mapped[i], to };
      }
    }
  }
  for (const [index, match] of Object.entries(voiceMatches(units, hints, voices, mapped))) {
    mapped[index] = { ...match, ...mapped[index] };
  }
  return mapped;
}

module.exports = { speakerKey, speakerHints, mapSpeakers, voiceMatches };

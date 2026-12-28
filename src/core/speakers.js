'use strict';

const { createHash } = require('node:crypto');
const { groupOrQuote } = require('./russian-address');
const { nameIndex, labelKey, bracketName, vocatives, key: nameKey } = require('./episode-cast');

function speakerKey(trackId, units, characters, events = []) {
  return createHash('sha256').update(JSON.stringify([trackId, units, characters, events.map(({ start, end }) => [start, end])])).digest('hex');
}

// Recover only explicit vocatives with a saved directional rule. A mention
// elsewhere in the text, a voice match or rank alone cannot identify a listener.
function directListeners(units, mapped, names, cast, rules, matchLabel) {
  const listeners = new Map();
  if (!rules.length) return listeners;
  for (let first = 0, end; first < units.length; first = end) {
    end = first + 1;
    const unit = units[first];
    if (Number.isInteger(unit.eventIndex)) {
      while (end < units.length && units[end].eventIndex === unit.eventIndex) end++;
    }
    const speaker = matchLabel(unit.speaker);
    if (!speaker || !unit.text?.includes(',')) continue;
    const parts = units.slice(first, end);
    const text = parts.map(p => p.text).join(' ').trim();
    const match = /^([^,]{1,80}),\s+(?:(?:have|can|could|will|would|are|were|do|did|should|must|may|won't|don't|can't|how are|what do|why did)\s+)?you\b/iu.exec(text);
    if (!match || groupOrQuote(text) || /\byou\s+(?:and|as a group|three|four|two|lot|guys|people|all|both|yourselves)\b/iu.test(text)) continue;
    const to = names.get(nameKey(match[1]));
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

function speakerHints(units, characters, mapped = {}, addressRules = [], readBrackets = true) {
  const names = nameIndex(characters);
  const variants = nameIndex(characters, labelKey);
  const matchLabel = label => {
    const exact = names.get(nameKey(label));
    if (exact !== undefined) return exact; // Includes ambiguous exact labels.
    const id = variants.get(labelKey(label));
    return id && !characters[Number(id.slice(1)) - 1].provisional ? id : null;
  };
  const cast = {};
  characters.forEach((person, index) => {
    const id = 'C' + (index + 1);
    const { source, target, gender, relations, speech, role } = person;
    cast[id] = { source, target, gender, relations, speech, role };
    if (person.aliases?.length) cast[id].aliases = person.aliases;
  });
  const explicit = directListeners(units, mapped, names, cast, addressRules, matchLabel);
  const hints = units.map((unit, index) => {
    const bracket = readBrackets ? bracketName(unit.text) : null;
    const plausible = bracket && (variants.has(labelKey(bracket)) || /^\p{Lu}\p{Ll}{2,24}$/u.test(bracket));
    const label = unit.speaker?.trim() || (plausible ? bracket : '');
    const match = matchLabel(label);
    const guess = mapped[index];
    const hint = {};
    if (guess?.voice) hint.voice = guess.voice;
    if (match) hint.speaker = match;
    else if (label) hint.label = label;
    for (const field of ['speaker', 'to']) {
      const id = guess?.[field];
      if (field === 'speaker' && hint.label) continue;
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
function voiceMatches(units, hints, voices, mapped = {}, provisional = new Set(), calls = []) {
  const evidence = new Map();
  const disputed = new Set();
  units.forEach(({ eventIndex }, i) => {
    const voice = voices[eventIndex];
    if (!voice) return;
    if (hints[i].label) disputed.add(voice);
    if (!evidence.has(voice)) evidence.set(voice, {
      ids: new Set(), cues: new Set(), labels: new Set(), listeners: new Set(),
    });
    const group = evidence.get(voice);
    if (calls[i]) group.listeners.add(calls[i]);
    if (mapped[i]?.to) group.listeners.add(mapped[i].to);
    const id = hints[i].speaker || mapped[i]?.speaker;
    if (!id) return;
    group.ids.add(id);
    group.cues.add(eventIndex);
    if (hints[i].speaker) group.labels.add(eventIndex);
  });
  // Reject the cluster before sending voice anchors to the model and again
  // after mapping. Otherwise a rejected reversed call can return via audio.
  for (const [voice, group] of evidence) {
    if (group.ids.size > 1) disputed.add(voice);
    const [id] = group.ids;
    if (id && !provisional.has(id) && group.listeners.has(id)) disputed.add(voice);
  }
  const result = {};
  units.forEach(({ eventIndex }, i) => {
    const voice = voices[eventIndex];
    if (!voice || disputed.has(voice)) return;
    const group = evidence.get(voice);
    result[i] = { voice };
    if (group.labels.size >= 2 || group.cues.size >= 3) {
      const [speaker] = group.ids;
      if (!provisional.has(speaker)) result[i].speaker = speaker;
    }
  });
  return result;
}

function speakerEvidence(units, characters, voices) {
  const { cast, hints } = speakerHints(units, characters);
  const provisional = new Set(characters.flatMap((p, i) => p.provisional ? ['C' + (i + 1)] : []));
  // A unique given name is weak evidence for an ID proposed by the model,
  // never an automatic label. Shared tokens do not count.
  const mentions = nameIndex(characters.map(person => ({
    ...person,
    aliases: [...(person.aliases || []), person.source.split(' ')[0], person.provisional && person.role],
  })));
  const cues = units.map(unit => vocatives(unit.text).map(name => mentions.get(nameKey(name))).filter(Boolean));
  const calls = cues.map((ids, i) => ids.length === 1 && !groupOrQuote(units[i].text) ? ids[0] : null);
  const matches = mapped => voiceMatches(units, hints, voices, mapped, provisional, calls);
  return { cast, hints, provisional, cues, calls, matches };
}

function fallbackVoices(units, characters, voices) {
  return speakerEvidence(units, characters, voices).matches();
}

// A model can only select a known character. Keep evidence local to each exchange.
async function mapSpeakers({ client, units, characters, signal, progress, voices = {},
  events = [], focusListeners = false, onRetry = () => {}, onGap = () => {} }) {
  const { cast, hints, provisional, cues, calls, matches } = speakerEvidence(units, characters, voices);
  const names = nameIndex(characters);
  const anchors = matches();
  const mapped = {};
  const report = end => progress(end, units.length, Object.values(mapped).filter(row => row.speaker || row.to).length);
  const size = 24;
  async function batch(start, end, retry) {
    if (signal.aborted) throw new Error('cancelled');
    const offset = Math.max(0, start - 3);
    const lines = units.slice(offset, end + 3).map((unit, i) => ({
      n: offset + i + 1, cue: unit.eventIndex, text: unit.text, ...anchors[offset + i], ...hints[offset + i],
    }));
    const focused = focusListeners && lines.every(line => line.speaker);
    const scenes = [];
    const sceneFor = new Map();
    lines.forEach((line, i) => {
      const current = events[line.cue];
      const before = events[lines[i - 1]?.cue];
      if (focused && current?.style) line.style = current.style;
      if (current && before && current.start - before.end > 3_000_000) line.newScene = true;
      if (!i || line.newScene) scenes.push({ ids: new Set(), labelled: false });
      const scene = scenes.at(-1);
      if (line.speaker) scene.ids.add(line.speaker);
      if (line.speaker || line.voice) scene.labelled = true;
      for (const id of cues[line.n - 1]) scene.ids.add(id);
      sceneFor.set(line.n, scene);
    });
    const grounded = provisional.size > 0 || scenes.some(scene => scene.ids.size);
    const supported = (scene, id) => scene.ids.has(id) || (!provisional.has(id) && (scene.labelled || !grounded));
    const local = Object.fromEntries(Object.entries(cast).filter(([id]) => scenes.some(scene => supported(scene, id))));
    if (!Object.keys(local).length) {
      report(end);
      return;
    }
    const keyed = !focusListeners && Object.keys(local).length === 2 &&
      scenes.some(s => s.ids.size === 2) && lines.every(l => !l.speaker && !l.voice && !l.label);
    if (keyed) lines.forEach(line => {
      if (calls[line.n - 1]) line.to = calls[line.n - 1];
    });
    let rows;
    try {
      rows = await client.identifySpeakers({ cast: local, lines, signal, focused, keyed });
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
        report(end);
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
      const scene = sceneFor.get(row.n);
      if (!Array.isArray(row.evidence) || !row.evidence.some(n => sceneFor.get(n) === scene)) continue;
      if (hints[index].speaker && row.speaker && hints[index].speaker !== row.speaker) continue;
      const result = {};
      for (const key of ['speaker', 'to']) {
        const id = row[key];
        if (typeof id !== 'string' || !Object.hasOwn(local, id)) continue;
        if (!supported(scene, id)) continue;
        if (grounded && !scene.labelled && scene.ids.size < 2 &&
            (key === 'speaker' || !cues[index].includes(id))) continue;
        result[key] = id;
      }
      if (['group', 'quote', 'sarcasm', 'register'].includes(row.addressException)) {
        result.addressException = row.addressException;
        if (row.addressException === 'group' || row.addressException === 'quote') delete result.to;
      }
      if (hints[index].label) delete result.speaker;
      // The same vocative can appear in the overlap of a keyed window
      // and an ordinary window. Reject reversed calls in either format.
      const addressed = calls[index];
      if (addressed && (result.speaker === addressed || (result.to && result.to !== addressed))) continue;
      if (groupOrQuote(units[index].text)) delete result.to;
      if (result.to === (hints[index].speaker || result.speaker)) delete result.to;
      // A partial guess about an unlabelled temporary character cannot
      // establish a pair. Keep only independently named listeners.
      if (!scene.labelled && provisional.has(result.speaker) && !result.to) delete result.speaker;
      if (!scene.labelled && provisional.has(result.to) && !result.speaker && result.to !== addressed) delete result.to;
      if (Object.keys(result).length) mapped[index] = result;
    }
    report(end);
  }
  for (let start = 0; start < units.length; start += size) {
    await batch(start, Math.min(start + size, units.length), false);
  }
  // A direct question ending in a name can identify the listener even
  // when the model omitted them. Require a labelled, single speaker.
  units.forEach((unit, i) => {
    const speaker = hints[i].speaker;
    const line = unit.text;
    if (!speaker || mapped[i]?.addressException || groupOrQuote(line) ||
        /thought|internal|monologue/iu.test(events[unit.eventIndex]?.style || '') ||
        !/\byou\b/iu.test(line) || /\byou (?:and|lot|as a group|people)\b/iu.test(line) ||
        !/^[^,]+,\s*[^,!?]+[!?]$/u.test(line) || /^\s*[-–—]/u.test(line) ||
        events[unit.eventIndex]?.lines?.length > 1) return;
    const to = names.get(nameKey(vocatives(line)[0]));
    if (to && to !== speaker && !mapped[i]?.to) mapped[i] = { ...mapped[i], to };
  });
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
  for (const [index, match] of Object.entries(matches(mapped))) {
    mapped[index] = { ...match, ...mapped[index] };
  }
  return mapped;
}

module.exports = { speakerKey, speakerHints, mapSpeakers, voiceMatches, fallbackVoices };

'use strict';

const { createHash } = require('node:crypto');

function speakerKey(trackId, units, characters) {
  return createHash('sha256').update(JSON.stringify([trackId, units, characters])).digest('hex');
}

function speakerHints(units, characters, mapped = {}) {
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
    if (cast[hint.to]?.gender) hint.listenerGender = cast[hint.to].gender;
    return hint;
  });
  return { cast, hints };
}

// A model can only select a known character. Keep evidence local to each exchange.
async function mapSpeakers({ client, units, characters, signal, progress }) {
  const { cast, hints } = speakerHints(units, characters);
  const mapped = {};
  const size = 24;
  for (let start = 0; start < units.length; start += size) {
    if (signal.aborted) throw new Error('cancelled');
    const end = Math.min(start + size, units.length);
    const offset = Math.max(0, start - 3);
    const lines = units.slice(offset, end + 3).map((unit, i) => ({
      n: offset + i + 1, cue: unit.eventIndex, text: unit.text, ...hints[offset + i],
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
      if (Object.keys(result).length) mapped[index] = result;
    }
    progress(end, units.length);
  }
  return mapped;
}

module.exports = { speakerKey, speakerHints, mapSpeakers };

'use strict';

const { redistribute } = require('./cue-placement');
const { verifyChanges } = require('./meaning-location');
const { wrap } = require('./cue-study');

function starts(length) {
  if (length < 4) return [];
  const result = [];
  for (let i = 0; i <= length - 4; i += 2) result.push(i);
  if (result.at(-1) !== length - 4) result.push(length - 4);
  return result;
}

async function inspect(client, rows, start) {
  const group = rows.slice(start, start + 4);
  if (start < 0 || group.length !== 4) throw Error('Expected four cues');
  let raw;
  const split = await redistribute({
    async chat(...args) {
      const result = await client.chat(...args);
      raw = result.content;
      return result;
    },
  }, group);
  if (!split) return { start, status: 'invalid', raw };
  const changed = [];
  for (let i = 0; i < group.length; i++) {
    if (group[i][1] !== split[i]) changed.push(start + i);
  }
  if (!changed.length) return { start, status: 'same' };
  const ok = await verifyChanges(client, group, split);
  return { start, status: ok ? 'accepted' : 'rejected', split, changed };
}

// Compare complete edits. An overlapping window cannot judge a move
// when it sees only one side of the boundary.
function overlap(records, edit) {
  const votes = { agree: 0, differ: 0, invalid: 0 };
  for (const other of records) {
    if (other.start === edit.start ||
        edit.changed.some(i => i < other.start || i >= other.start + 4)) continue;
    if (other.status === 'invalid') votes.invalid++;
    else if (edit.changed.every(i => other.split?.[i - other.start] === edit.split[i - edit.start])) votes.agree++;
    else votes.differ++;
  }
  return votes;
}

// Diagnostic only. Keep the number of lines fixed and measure the
// best available break without changing any timestamps or source text.
function impact(events, translated, edit, targetLang) {
  return edit.changed.map(index => {
    const e = events[index], lines = translated[index].lines;
    const text = edit.split[index - edit.start];
    const after = lines.length === 1 ? [text] :
      lines.length === 2 && /\s/u.test(text) ? wrap(text, targetLang) : null;
    const duration = (e.end - e.start) / 1e6;
    const stats = parts => ({
      cps: duration > 0 ? Array.from(parts.join(' ')).length / duration : null,
      longest: Math.max(...parts.map(p => Array.from(p).length)),
    });
    return { index, before: stats(lines), after: after && stats(after),
      speaker: e.speaker, style: e.style, tagged: !!e.rawText?.includes('{') };
  });
}

module.exports = { starts, inspect, overlap, impact };

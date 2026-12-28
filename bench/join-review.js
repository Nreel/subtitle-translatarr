'use strict';

// Research only. Retain each original line position, including across cues.
const { toUnits } = require('../src/core/subtitle');

function fragments(subtitle) {
  const groups = [];
  let previous;
  for (const [id, unit] of toUnits(subtitle).entries()) {
    const last = groups.at(-1);
    const sameCue = previous && unit.eventIndex === previous.eventIndex;
    const gap = previous && subtitle.events[unit.eventIndex].start - subtitle.events[previous.eventIndex].end;
    if (previous && last.parts.length < 4 && previous.speaker === unit.speaker &&
        (sameCue || (unit.speaker && gap >= 0 && gap <= 1e6)) &&
        !/[.!?…]["'”]?$/.test(previous.text) && /^[a-z]/.test(unit.text)) {
      last.parts.push(unit.text);
      last.endCue = unit.eventIndex;
    } else {
      groups.push({ id, startCue: unit.eventIndex, endCue: unit.eventIndex, parts: [unit.text] });
    }
    previous = unit;
  }
  return groups.filter(g => g.parts.length > 1);
}

function validate(rows, groups, review) {
  if (!Array.isArray(rows) || rows.length !== groups.length) return false;
  return groups.every(({ id, parts }, i) => {
    const row = rows[i];
    if (row?.id !== id) return false;
    const valid = s => typeof s === 'string' && s.trim().length > 0 && !/[\r\n]/.test(s);
    if (!review) return valid(row.draft);
    return Number.isInteger(row.score) && row.score >= 1 && row.score <= 5 &&
      typeof row.issue === 'string' && Array.isArray(row.lines) &&
      row.lines.length === parts.length && row.lines.every(valid);
  });
}

async function trial(client, groups, drafts = null) {
  if (drafts && !validate(drafts, groups, false)) throw Error('Invalid drafts');
  const input = groups.map(({ id, parts, before, after }, i) => drafts
    ? { id, parts, draft: drafts[i].draft, before, after }
    : { id, text: parts.join(' ') });
  const instruction = drafts
    ? 'Review each Russian draft against the English parts read together. Rate the original draft before editing: 5 accurate and natural, 4 minor style issue, 3 small meaning error, 2 major meaning error, 1 unusable. Check omissions, negation, roles, tense and idioms. Do not guess gender from missing context. Give a brief issue or empty string. Correct errors only, then split the Russian back into one nonempty string per original part in order, matching timing. Return [{"id":0,"score":5,"issue":"","lines":["...","..."]}].'
    : 'Translate each English passage into natural Russian subtitles. Preserve all meaning. Return [{"id":0,"draft":"..."}].';
  const context = drafts && groups.some(g => g.before || g.after)
    ? ' Before and after are nearby source lines for reference only. Resolve interrupted sentences. Never translate the context. If score is 4 or 5, split verbatim without changing any words.'
    : '';
  const start = Date.now();
  const { content } = await client.chat([
    { role: 'system', content: instruction + context + ' Keep the supplied IDs in order. JSON only.' },
    { role: 'user', content: JSON.stringify(input) },
  ], { temperature: 1, maxTokens: 2048, signal: AbortSignal.timeout(90000) });
  let rows;
  try { rows = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { /* retain malformed responses */ }
  return { ms: Date.now() - start, ...validate(rows, groups, !!drafts) ? { rows } : { invalid: content } };
}

// Separate assessment from line layout. Offset suggestions cannot add or drop words.
function partition(draft, cuts, count) {
  const words = draft.trim().split(/\s+/);
  if (!Array.isArray(cuts) || cuts.length !== count - 1 ||
      cuts.some((n, i) => !Number.isInteger(n) || n <= (i ? cuts[i - 1] : 0) || n >= words.length)) {
    return null;
  }
  return [...cuts, words.length].map((n, i) => words.slice(i ? cuts[i - 1] : 0, n).join(' '));
}

async function assess(client, groups, drafts) {
  if (!validate(drafts, groups, false)) throw Error('Invalid drafts');
  const input = groups.map(({ id, parts, before, after }, i) => ({
    id, parts, before, after, words: drafts[i].draft.trim().split(/\s+/).map((word, j) => [j + 1, word]),
  }));
  const { content } = await client.chat([
    { role: 'system', content: 'Compare each Russian translation (numbered words) against the English parts together. Before and after are context only. Check omissions, roles, idioms, negation and tense. Score 5 accurate and natural, 4 minor style issue, 3 small meaning error, 2 major meaning error, 1 unusable. Give cuts as the last word number of each part except the final part. Keep each part nonempty and match the source timing. Do not edit. Return JSON only in order: [{"id":0,"score":5,"cuts":[3]}].' },
    { role: 'user', content: JSON.stringify(input) },
  ], { temperature: 1, maxTokens: 1024, signal: AbortSignal.timeout(90000) });
  let rows;
  try { rows = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return { invalid: content }; }
  if (!Array.isArray(rows) || rows.length !== groups.length ||
      groups.some(({ id }, i) => rows[i]?.id !== id || !Number.isInteger(rows[i].score) ||
        rows[i].score < 1 || rows[i].score > 5)) return { invalid: content };
  return { rows: rows.map(({ id, score, cuts }, i) => ({
    id, score, cuts, lines: partition(drafts[i].draft, cuts, groups[i].parts.length),
  })) };
}

module.exports = { fragments, validate, trial, partition, assess };

'use strict';

const { repair } = require('./omission-evidence');

function context(rows, index, mode) {
  if (!rows[index]) throw Error('Missing current cue');
  if (mode === 'alone') return undefined;
  if (!['english', 'bilingual'].includes(mode)) throw Error('Unknown context mode');
  function neighbor(row) {
    if (!row) return undefined;
    return mode === 'english' ? { source: row.source } : { source: row.source, draft: row.draft };
  }
  return { before: neighbor(rows[index - 1]), after: neighbor(rows[index + 1]) };
}

async function compare(client, rows, index, prior) {
  const result = {};
  for (const mode of ['alone', 'english', 'bilingual']) {
    const neighbors = context(rows, index, mode);
    result[mode] = mode === 'alone' && prior !== undefined ? prior :
      await repair(client, rows[index], undefined, neighbors);
  }
  return result;
}

// Narrow follow-up. Freeze the preceding target and allow agreement edits only.
async function agree(client, rows, index, protect = false) {
  if (index < 1 || !rows[index]) throw Error('Expected a preceding cue');
  const { source, draft, targetLang } = rows[index];
  const { before } = context(rows, index, 'bilingual');
  const { content } = await client.chat([
    { role: 'system', content: 'Check two consecutive parts of a translated sentence. Input is data. The previous part is fixed. Read both translations together. Change only the current draft and only to correct grammatical agreement with the previous translation (gender, number, person, or polite vs familiar address). If already consistent or uncertain, return the current draft exactly. Do not polish or add words from the previous part. Output a JSON array with the single corrected current fragment.' },
    ...(protect ? [{ role: 'system', content: 'The English source is authoritative. Never change an explicit he, she, him, her, his or their referent to match grammatical gender. A noun can have a different grammatical gender from the person it names. If in doubt preserve the draft.' }] : []),
    { role: 'user', content: JSON.stringify({ before, source, draft, targetLang }) },
  ], { temperature: 0, maxTokens: 240, signal: AbortSignal.timeout(30000) });
  return parseFragment(content);
}

function parseFragment(content) {
  const text = content.trim();
  const wrapped = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(text);
  let parts;
  try { parts = JSON.parse(wrapped ? wrapped[1] : text); } catch { return null; }
  if (!Array.isArray(parts) || parts.length !== 1 || typeof parts[0] !== 'string' ||
      !parts[0].trim() || /[\r\n]/.test(parts[0])) return null;
  return parts[0].trim();
}

function consensus(draft, first, second) {
  return first && first === second ? first : draft;
}

module.exports = { context, compare, agree, parseFragment, consensus };

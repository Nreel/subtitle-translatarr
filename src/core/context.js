'use strict';

const { languageProfileKey } = require('./language-profile');

const MAX_CHARACTERS = 100;
const MAX_GLOSSARY = 500;
const MAX_NO_TRANSLATE = 200;

const FORMALITY_VALUES = ['default', 'formal', 'informal'];
const PROFANITY_VALUES = ['default', 'keep', 'soften'];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function trimmedString(value, maxLength) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (typeof maxLength === 'number' && trimmed.length > maxLength) {
    return trimmed.slice(0, maxLength).trimEnd();
  }
  return trimmed;
}

function intInRange(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function floatInRange(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function nullableString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeMaxLineChars(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(20, Math.min(500, Math.round(value)));
}

function normalizeCharacters(value) {
  const out = [];
  if (!Array.isArray(value)) return out;
  for (const entry of value) {
    if (!isPlainObject(entry)) continue;
    const source = trimmedString(entry.source, 200);
    if (!source) continue;
    out.push({
      source,
      target: trimmedString(entry.target, 200),
      gender: trimmedString(entry.gender, 60),
      role: trimmedString(entry.role, 150),
      relations: trimmedString(entry.relations, 400),
      speech: trimmedString(entry.speech, 400),
      notes: trimmedString(entry.notes, 400),
    });
    if (out.length >= MAX_CHARACTERS) break;
  }
  return out;
}

// Resolve names only within this season. Never let contradictory directions
// for the same ordered pair silently win by array order.
function normalizeAddressRules(value, characters) {
  if (!Array.isArray(value)) return [];
  const names = new Map();
  for (const { source } of characters) {
    const key = source.toLowerCase();
    names.set(key, names.has(key) ? null : source);
  }
  const rules = new Map();
  for (const row of value.slice(0, 200)) {
    const speaker = names.get(trimmedString(row?.speaker).toLowerCase());
    const listener = names.get(trimmedString(row?.listener).toLowerCase());
    const form = trimmedString(row?.form).toLowerCase();
    if (!speaker || !listener || speaker === listener || !['ты', 'вы'].includes(form)) continue;
    const key = JSON.stringify([speaker, listener]);
    if (rules.has(key)) {
      if (rules.get(key)?.form !== form) rules.set(key, null);
      continue;
    }
    rules.set(key, { speaker, listener, form, relationship: trimmedString(row.relationship, 200) });
  }
  return [...rules.values()].filter(Boolean);
}

function normalizeGlossary(value) {
  const out = [];
  if (!Array.isArray(value)) return out;
  for (const entry of value) {
    if (!isPlainObject(entry)) continue;
    const source = trimmedString(entry.source);
    const rawTarget = trimmedString(entry.target);
    if (!source || !rawTarget) continue;
    const preserve = entry.preserve === true;
    out.push({
      source,
      target: preserve ? source : rawTarget,
      caseSensitive: entry.caseSensitive === true,
      preserve,
    });
    if (out.length >= MAX_GLOSSARY) break;
  }
  return out;
}

function normalizeNoTranslate(value) {
  const out = [];
  if (!Array.isArray(value)) return out;
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const term = item.trim();
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(term);
    if (out.length >= MAX_NO_TRANSLATE) break;
  }
  return out;
}

function normalizeStyle(value) {
  const source = isPlainObject(value) ? value : {};
  return {
    formality: FORMALITY_VALUES.includes(source.formality) ? source.formality : 'default',
    register: trimmedString(source.register, 200),
    profanity: PROFANITY_VALUES.includes(source.profanity) ? source.profanity : 'default',
    keepLineBreaks: typeof source.keepLineBreaks === 'boolean' ? source.keepLineBreaks : true,
    maxLineChars: normalizeMaxLineChars(source.maxLineChars),
  };
}

function normalizeWindow(value) {
  const source = isPlainObject(value) ? value : {};
  return {
    previousLines: intInRange(source.previousLines, 0, 30, 12),
    followingLines: intInRange(source.followingLines, 0, 30, 3),
    maxChars: intInRange(source.maxChars, 0, 20000, 4000),
    sceneGapSeconds: floatInRange(source.sceneGapSeconds, 0.5, 30, 3),
    resetContinuityAtScene: source.resetContinuityAtScene !== false,
  };
}

function emptyProfile() {
  return {
    synopsis: '',
    genre: '',
    tone: '',
    setting: '',
    characters: [],
    addressRules: [],
    glossary: [],
    noTranslate: [],
    style: {
      formality: 'default',
      register: '',
      profanity: 'default',
      keepLineBreaks: true,
      maxLineChars: null,
    },
    window: {
      previousLines: 12,
      followingLines: 3,
      maxChars: 4000,
      sceneGapSeconds: 3,
      resetContinuityAtScene: true,
    },
    notes: '',
    targetLang: null,
    updatedAt: null,
  };
}

function normalizeContextProfile(value) {
  const source = isPlainObject(value) ? value : {};
  const targetLang = nullableString(source.targetLang);
  const characters = normalizeCharacters(source.characters);
  return {
    synopsis: trimmedString(source.synopsis, 2000),
    genre: trimmedString(source.genre, 200),
    tone: trimmedString(source.tone, 200),
    setting: trimmedString(source.setting, 1000),
    characters,
    addressRules: normalizeAddressRules(source.addressRules, characters),
    glossary: normalizeGlossary(source.glossary),
    noTranslate: normalizeNoTranslate(source.noTranslate),
    style: normalizeStyle(source.style),
    window: normalizeWindow(source.window),
    notes: trimmedString(source.notes, 4000),
    targetLang: targetLang ? targetLang.toUpperCase() : null,
    updatedAt: nullableString(source.updatedAt),
  };
}

/** Season numbers are non-negative integers; anything else means title-wide/movie context. */
function normalizeSeasonNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.trunc(number);
}

function seasonKeyFor(value) {
  const seasonNumber = normalizeSeasonNumber(value);
  return seasonNumber === null ? 'default' : String(seasonNumber);
}

function seasonNumberForKey(key) {
  if (key === 'default' || key === null || key === undefined) return null;
  return normalizeSeasonNumber(key);
}

function seasonLabelFor(value, kind = 'series') {
  const seasonNumber = normalizeSeasonNumber(value);
  if (seasonNumber === null) return kind === 'movie' ? 'Movie' : 'Title';
  if (seasonNumber === 0) return 'Specials';
  return `Season ${seasonNumber}`;
}

/**
 * Extract season/episode numbers from common media naming patterns:
 * S01E02, Season 2 / Season 2 Episode 3, 2x03, and bare S02.
 */
function parseSeasonEpisode(...texts) {
  for (const raw of texts) {
    if (typeof raw !== 'string' || !raw) continue;
    const text = raw.replace(/[._]+/g, ' ');
    let match = /\bS(\d{1,2})\s*E(\d{1,4})\b/i.exec(text);
    if (match) {
      return { seasonNumber: Number(match[1]), episodeNumber: Number(match[2]) };
    }
    match = /(?:^|[^0-9])(\d{1,2})x(\d{2,4})(?![0-9])/i.exec(text);
    if (match) {
      return { seasonNumber: Number(match[1]), episodeNumber: Number(match[2]) };
    }
    match = /\bSeason\s+(\d{1,2})(?:\s*(?:Episode|Ep)\s*(\d{1,4}))?\b/i.exec(text);
    if (match) {
      return {
        seasonNumber: Number(match[1]),
        episodeNumber: match[2] !== undefined ? Number(match[2]) : null,
      };
    }
    match = /\bS(\d{1,2})\b/i.exec(text);
    if (match) {
      return { seasonNumber: Number(match[1]), episodeNumber: null };
    }
  }
  return { seasonNumber: null, episodeNumber: null };
}

/** True when a saved context profile was written for the current target language. */
function contextMatchesTargetLang(profile, targetLang) {
  const wanted = languageProfileKey(targetLang);
  const actual = languageProfileKey(profile?.targetLang);
  return Boolean(wanted && actual && wanted === actual);
}

function normalizeContextProfileMap(value) {
  const out = {};
  if (!isPlainObject(value)) return out;
  for (const [key, profile] of Object.entries(value)) {
    if (typeof key !== 'string' || key.length === 0) continue;
    if (!isPlainObject(profile)) continue;
    out[key] = normalizeContextProfile(profile);
  }
  return out;
}

function isContextEmpty(profile) {
  const p = normalizeContextProfile(profile);
  if (p.synopsis || p.genre || p.tone || p.setting || p.notes) return false;
  if (p.characters.length > 0 || p.glossary.length > 0 || p.noTranslate.length > 0) return false;
  if (
    p.style.formality !== 'default' ||
    p.style.register !== '' ||
    p.style.profanity !== 'default' ||
    p.style.keepLineBreaks !== true ||
    p.style.maxLineChars !== null
  ) {
    return false;
  }
  return true;
}

function effectiveGlossary(profile) {
  const p = normalizeContextProfile(profile);
  const out = [];
  const seen = new Set();
  const add = (source, target, caseSensitive, preserve) => {
    const s = typeof source === 'string' ? source.trim() : '';
    const t = typeof target === 'string' ? target.trim() : '';
    if (!s || !t) return;
    const key = s.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      source: s,
      target: preserve ? s : t,
      caseSensitive: Boolean(caseSensitive),
      preserve: Boolean(preserve),
    });
  };

  for (const entry of p.glossary) {
    add(entry.source, entry.preserve ? entry.source : entry.target, entry.caseSensitive, entry.preserve);
  }
  for (const character of p.characters) {
    add(character.source, character.target, false, false);
  }
  const reservedTokens = out.map((entry) => termTokens(entry.source));
  for (const term of p.noTranslate) {
    if (reservedTokens.some((tokens) => containsTokenSequence(tokens, termTokens(term)))) continue;
    add(term, term, false, true);
  }
  return out;
}

function conflictSources(p) {
  const glossary = [];
  const glossarySeen = new Set();
  for (const entry of p.glossary) {
    const key = entry.source.toLowerCase();
    if (glossarySeen.has(key)) continue;
    glossarySeen.add(key);
    glossary.push({ source: entry.source, target: entry.preserve ? entry.source : entry.target });
  }
  const characters = [];
  const characterSeen = new Set();
  for (const character of p.characters) {
    if (!character.target) continue;
    const key = character.source.toLowerCase();
    if (characterSeen.has(key)) continue;
    characterSeen.add(key);
    characters.push({ source: character.source, target: character.target });
  }
  return { glossary, characters };
}

function profileTermConflicts(profile) {
  const p = normalizeContextProfile(profile);
  const conflicts = [];
  const { glossary, characters } = conflictSources(p);
  for (const term of p.noTranslate) {
    const glossaryMatch = glossary.find((entry) => termCoveredBySource(term, entry.source));
    if (glossaryMatch) {
      conflicts.push({ term, kind: 'glossary', target: glossaryMatch.target });
      continue;
    }
    const characterMatch = characters.find((entry) => termCoveredBySource(term, entry.source));
    if (characterMatch) {
      conflicts.push({ term, kind: 'character', target: characterMatch.target });
    }
  }
  return conflicts;
}

/**
 * Drop noTranslate terms covered by a glossary entry or a character with a
 * target, using the same token-containment rule as profileTermConflicts().
 */
function stripConflictingNoTranslate(profile) {
  const p = normalizeContextProfile(profile);
  const { glossary, characters } = conflictSources(p);
  p.noTranslate = p.noTranslate.filter((term) => (
    !glossary.some((entry) => termCoveredBySource(term, entry.source))
    && !characters.some((entry) => termCoveredBySource(term, entry.source))
  ));
  return p;
}

function truncateLineAware(text, maxChars) {
  if (typeof maxChars !== 'number' || !(maxChars > 0) || text.length <= maxChars) return text;
  if (maxChars <= 1) return '…';
  const budget = maxChars - 1;
  const lines = text.split('\n');
  let out = '';
  for (const line of lines) {
    const candidate = out ? `${out}\n${line}` : line;
    if (candidate.length <= budget) {
      out = candidate;
      continue;
    }
    if (!out) out = line.slice(0, budget).trimEnd();
    break;
  }
  return `${out}…`;
}

function cleanLines(lines) {
  if (!Array.isArray(lines)) return [];
  const out = [];
  for (const line of lines) {
    if (line == null) continue;
    const text = String(line).trim();
    if (text) out.push(text);
  }
  return out;
}

/** Priority 0 = terminology/character essentials, 3 = neighbor lines dropped first. */
const CONTEXT_SECTION_PRIORITY = { brief: 2, characters: 0, glossary: 0, noTranslate: 0, style: 1, notes: 2, before: 3, after: 3 };

/**
 * Drop whole sections lowest-priority first (last matching section first,
 * never the last remaining one) until the joined text fits the limit.
 */
function dropSectionsOverLimit(sections, limit) {
  if (!(typeof limit === 'number' && Number.isFinite(limit) && limit > 0)) return sections;
  const kept = sections.slice();
  const joinedLength = () => kept.reduce((sum, section, index) => sum + section.text.length + (index > 0 ? 2 : 0), 0);
  for (const priority of [3, 2, 1]) {
    while (joinedLength() > limit && kept.length > 1) {
      let removeIndex = -1;
      for (let index = kept.length - 1; index >= 0; index -= 1) {
        if (kept[index].priority === priority) {
          removeIndex = index;
          break;
        }
      }
      if (removeIndex < 0) break;
      kept.splice(removeIndex, 1);
    }
  }
  return kept;
}

function formatLLMContext(profile, { previousLines = [], followingLines = [], maxChars } = {}) {
  const p = normalizeContextProfile(profile);
  const sections = [];
  const add = (kind, text) => sections.push({ priority: CONTEXT_SECTION_PRIORITY[kind], text });

  const brief = [];
  if (p.synopsis) brief.push(`Synopsis: ${p.synopsis}`);
  if (p.genre) brief.push(`Genre: ${p.genre}`);
  if (p.tone) brief.push(`Tone: ${p.tone}`);
  if (p.setting) brief.push(`Setting: ${p.setting}`);
  if (brief.length > 0) add('brief', ['Translation brief:', ...brief].join('\n'));

  if (p.characters.length > 0) {
    const lines = ['Characters:'];
    for (const character of p.characters) {
      const extras = [];
      if (character.gender) extras.push(`gender: ${character.gender}`);
      if (character.role) extras.push(`role: ${character.role}`);
      if (character.relations) extras.push(`relations: ${character.relations}`);
      if (character.speech) extras.push(`speech: ${character.speech}`);
      if (character.notes) extras.push(`notes: ${character.notes}`);
      const target = character.target ? ` => ${character.target}` : '';
      const suffix = extras.length > 0 ? ` (${extras.join('; ')})` : '';
      lines.push(`- ${character.source}${target}${suffix}`);
    }
    add('characters', lines.join('\n'));
  }

  if (p.glossary.length > 0) {
    const lines = ['Glossary:'];
    for (const entry of p.glossary) {
      const notes = [];
      if (entry.caseSensitive) notes.push('case-sensitive');
      if (entry.preserve) notes.push('preserve');
      const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
      lines.push(`- ${entry.source} => ${entry.target}${suffix}`);
    }
    add('glossary', lines.join('\n'));
  }

  const coveredSources = p.glossary.map((entry) => entry.source);
  for (const character of p.characters) {
    if (character.target) coveredSources.push(character.source);
  }
  const coveredTokens = coveredSources.map((source) => termTokens(source));
  const noTranslate = p.noTranslate.filter(
    (term) => !coveredTokens.some((tokens) => containsTokenSequence(tokens, termTokens(term))),
  );
  if (noTranslate.length > 0) {
    const lines = ['Do not translate:'];
    for (const term of noTranslate) lines.push(`- ${term}`);
    add('noTranslate', lines.join('\n'));
  }

  const style = [];
  if (p.style.formality !== 'default') style.push(`- Formality: ${p.style.formality}`);
  if (p.style.register) style.push(`- Register: ${p.style.register}`);
  if (p.style.profanity !== 'default') style.push(`- Profanity: ${p.style.profanity}`);
  if (p.style.keepLineBreaks === false) style.push('- Keep line breaks: no');
  if (p.style.maxLineChars !== null) style.push(`- Max line length: ${p.style.maxLineChars} characters`);
  if (style.length > 0) add('style', ['Style:', ...style].join('\n'));

  if (p.notes) add('notes', `Notes:\n${p.notes}`);

  const prev = cleanLines(previousLines);
  if (prev.length > 0) {
    const lines = ['Source lines before this batch (context only, already translated):'];
    prev.forEach((line, index) => lines.push(`${index + 1}. ${line}`));
    add('before', lines.join('\n'));
  }

  const next = cleanLines(followingLines);
  if (next.length > 0) {
    const lines = ['Source lines after this batch (context only, do not translate yet):'];
    next.forEach((line, index) => lines.push(`${index + 1}. ${line}`));
    add('after', lines.join('\n'));
  }

  const limit = maxChars == null
    ? p.window.maxChars
    : (typeof maxChars === 'number' && Number.isFinite(maxChars) ? maxChars : p.window.maxChars);
  const kept = dropSectionsOverLimit(sections, limit);
  let text = kept.map((section) => section.text).join('\n\n');
  text = truncateLineAware(text, limit);
  return text;
}

function contextWindowLines(units, startIndex, endIndexExclusive, { previousLines = 0, followingLines = 0 } = {}) {
  const list = Array.isArray(units) ? units : [];
  const length = list.length;
  const rawStart = Number.isFinite(startIndex) ? Math.trunc(startIndex) : 0;
  const start = Math.max(0, Math.min(length, rawStart));
  const rawEnd = Number.isFinite(endIndexExclusive) ? Math.trunc(endIndexExclusive) : start;
  const end = Math.max(start, Math.min(length, rawEnd));
  const prevCount = Math.max(0, Math.trunc(Number.isFinite(previousLines) ? previousLines : 0));
  const nextCount = Math.max(0, Math.trunc(Number.isFinite(followingLines) ? followingLines : 0));
  const textOf = (unit) => String(unit && unit.text != null ? unit.text : '');

  const previous = prevCount > 0
    ? list.slice(Math.max(0, start - prevCount), start).map(textOf)
    : [];
  const following = nextCount > 0
    ? list.slice(end, Math.min(length, end + nextCount)).map(textOf)
    : [];
  return { previous, following };
}

function groupIntoScenes(units, subtitle, sceneGapSeconds = 3) {
  const list = Array.isArray(units) ? units : [];
  if (list.length === 0) return [];
  const events = subtitle && Array.isArray(subtitle.events) ? subtitle.events : [];
  const gapSeconds = typeof sceneGapSeconds === 'number' && Number.isFinite(sceneGapSeconds) ? sceneGapSeconds : 3;
  const gapMicros = gapSeconds * 1e6;

  const groups = [];
  list.forEach((unit, index) => {
    const eventIndex = unit && Number.isInteger(unit.eventIndex) ? unit.eventIndex : null;
    const last = groups[groups.length - 1];
    if (last && last.eventIndex === eventIndex) {
      last.indices.push(index);
    } else {
      groups.push({ eventIndex, indices: [index] });
    }
  });

  const scenes = [];
  let current = [];
  let previousEnd = null;
  for (const group of groups) {
    let start = null;
    let end = null;
    let known = false;
    if (group.eventIndex !== null) {
      const event = events[group.eventIndex];
      if (isPlainObject(event)) {
        known = true;
        if (typeof event.start === 'number' && Number.isFinite(event.start)) start = event.start;
        if (typeof event.end === 'number' && Number.isFinite(event.end)) end = event.end;
      }
    }

    const shouldSplit =
      current.length > 0 &&
      start !== null &&
      previousEnd !== null &&
      start - previousEnd > gapMicros;
    if (shouldSplit) {
      scenes.push(current);
      current = [];
    }
    current.push(...group.indices);
    if (known) previousEnd = end;
  }
  if (current.length > 0) scenes.push(current);
  return scenes;
}

function parseFlag(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return false;
  const text = value.trim().toLowerCase();
  return text === 'true' || text === '1' || text === 'yes' || text === 'y';
}

function parseGlossaryText(text) {
  const entries = [];
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    let source = '';
    let target = '';
    let caseSensitive = false;
    let preserve = false;
    if (line.includes('\t')) {
      const cols = line.split('\t').map((part) => part.trim());
      source = cols[0] || '';
      target = cols[1] || '';
      caseSensitive = parseFlag(cols[2] || '');
      preserve = parseFlag(cols[3] || '');
    } else {
      const equals = line.indexOf('=');
      if (equals < 0) continue;
      source = line.slice(0, equals).trim();
      target = line.slice(equals + 1).trim();
    }
    if (!source || !target) continue;
    entries.push({ source, target, caseSensitive, preserve });
  }
  return normalizeGlossary(entries);
}

function countDelimiter(line, delimiter) {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      count += 1;
    }
  }
  return count;
}

function detectCsvDelimiter(text) {
  const line = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r\n?|\n/)
    .find((entry) => {
      const trimmed = entry.trim();
      return trimmed.length > 0 && !trimmed.startsWith('#');
    }) || '';
  const semicolons = countDelimiter(line, ';');
  const commas = countDelimiter(line, ',');
  const tabs = countDelimiter(line, '\t');
  if (semicolons > commas && semicolons >= tabs) return ';';
  if (tabs > commas && tabs > semicolons) return '\t';
  return ',';
}

function parseDelimitedRows(text, delimiter) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function isGlossaryHeaderRow(cells) {
  if (!Array.isArray(cells) || cells.length === 0) return false;
  const lower = cells.map((cell) => String(cell ?? '').trim().toLowerCase());
  const first = lower[0] || '';
  const second = lower[1] || '';
  if (!first || !second) return false;
  const looksSource = /\bsource\b/.test(first);
  const looksTarget = /\btarget\b/.test(second);
  if (looksSource && looksTarget) return true;
  if (/\bsource\b/.test(lower.join(' ')) && /\btarget\b/.test(lower.join(' '))) return true;
  const langCode = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,4})?$/i;
  if (langCode.test(first) && langCode.test(second)) return true;
  return false;
}

function parseDelimitedGlossary(text, delimiter) {
  const rows = parseDelimitedRows(text, delimiter);
  const meaningful = rows.filter((row) => {
    if (!Array.isArray(row) || row.length === 0) return false;
    const first = String(row[0] ?? '').trim();
    if (!first) return false;
    if (first.startsWith('#')) return false;
    return row.some((cell) => String(cell ?? '').trim().length > 0);
  });
  if (meaningful.length === 0) return [];

  let sourceIdx = 0;
  let targetIdx = 1;
  let caseIdx = 2;
  let preserveIdx = 3;
  let start = 0;
  if (isGlossaryHeaderRow(meaningful[0])) {
    const header = meaningful[0].map((cell) => String(cell ?? '').trim().toLowerCase());
    const sIdx = header.findIndex((cell) => /\bsource\b/.test(cell));
    const tIdx = header.findIndex((cell) => /\btarget\b/.test(cell));
    if (sIdx >= 0) sourceIdx = sIdx;
    if (tIdx >= 0) targetIdx = tIdx;
    const cIdx = header.findIndex((cell) => /case/.test(cell));
    const pIdx = header.findIndex((cell) => /preserve|keep/.test(cell));
    caseIdx = cIdx >= 0 ? cIdx : -1;
    preserveIdx = pIdx >= 0 ? pIdx : -1;
    start = 1;
  }

  const entries = [];
  for (let i = start; i < meaningful.length; i += 1) {
    const cols = meaningful[i];
    const source = String(cols[sourceIdx] ?? '').trim();
    const target = String(cols[targetIdx] ?? '').trim();
    if (!source || !target) continue;
    const caseSensitive = caseIdx >= 0 ? parseFlag(cols[caseIdx] ?? '') : false;
    const preserve = preserveIdx >= 0 ? parseFlag(cols[preserveIdx] ?? '') : false;
    entries.push({ source, target, caseSensitive, preserve });
  }
  return normalizeGlossary(entries);
}

function parseGlossaryFile(text, fileName) {
  const name = String(fileName ?? '').toLowerCase();
  if (name.endsWith('.csv')) {
    return parseDelimitedGlossary(text, detectCsvDelimiter(text));
  }
  if (name.endsWith('.tsv')) {
    return parseDelimitedGlossary(text, '\t');
  }
  const firstMeaningful = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r\n?|\n/)
    .find((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith('#');
    });
  if (firstMeaningful && firstMeaningful.includes('\t')) {
    return parseDelimitedGlossary(text, '\t');
  }
  return parseGlossaryText(text);
}

function glossaryToTSV(entries) {
  const normalized = normalizeGlossary(entries);
  const clean = (value) => String(value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  const lines = ['source\ttarget\tcaseSensitive\tpreserve'];
  for (const entry of normalized) {
    lines.push(
      [clean(entry.source), clean(entry.target), entry.caseSensitive ? 'true' : 'false', entry.preserve ? 'true' : 'false'].join('\t'),
    );
  }
  return lines.join('\n');
}

function termTokens(text) {
  return String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

/** True when needleTokens appears contiguously inside haystackTokens. */
function containsTokenSequence(haystackTokens, needleTokens) {
  if (!Array.isArray(needleTokens) || needleTokens.length === 0) return false;
  const limit = haystackTokens.length - needleTokens.length;
  for (let start = 0; start <= limit; start += 1) {
    let match = true;
    for (let offset = 0; offset < needleTokens.length; offset += 1) {
      if (haystackTokens[start + offset] !== needleTokens[offset]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

/** A no-translate term is covered when its token sequence is contained in the source name. */
function termCoveredBySource(term, source) {
  const needleTokens = termTokens(term);
  if (needleTokens.length === 0) return false;
  return containsTokenSequence(termTokens(source), needleTokens);
}

const TERM_START_WORD = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{N}]/u;
const TERM_END_WORD = /[\p{Script=Latin}\p{Script=Cyrillic}\p{N}]$/u;
const UNICODE_WORD_CHAR = /[\p{L}\p{N}]/u;

function codePointAtStart(text, index) {
  if (index < 0 || index >= text.length) return '';
  return String.fromCodePoint(text.codePointAt(index));
}

function codePointBefore(text, index) {
  if (index <= 0) return '';
  let start = index - 1;
  const low = text.charCodeAt(start);
  if (low >= 0xDC00 && low <= 0xDFFF && start > 0) {
    const high = text.charCodeAt(start - 1);
    if (high >= 0xD800 && high <= 0xDBFF) start -= 1;
  }
  return String.fromCodePoint(text.codePointAt(start));
}

/**
 * True when term occurs in text. Terms bounded by Latin/Cyrillic letters or digits
 * require token boundaries (so 'Lia' does not match inside 'Emilia' and 'API' does
 * not match inside 'APIv2'); other scripts (e.g. CJK) keep plain substring matching.
 */
function termOccursInText(text, term, caseSensitive = false) {
  const rawText = String(text ?? '');
  const rawTerm = String(term ?? '');
  if (!rawTerm) return false;
  const haystack = caseSensitive ? rawText : rawText.toLowerCase();
  const needle = caseSensitive ? rawTerm : rawTerm.toLowerCase();
  const checkStart = TERM_START_WORD.test(needle);
  const checkEnd = TERM_END_WORD.test(needle);
  if (!checkStart && !checkEnd) return haystack.includes(needle);
  let from = 0;
  while (from <= haystack.length) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) return false;
    const before = codePointBefore(haystack, index);
    const end = index + needle.length;
    const after = codePointAtStart(haystack, end);
    const startOk = !checkStart || !before || !UNICODE_WORD_CHAR.test(before);
    const endOk = !checkEnd || !after || !UNICODE_WORD_CHAR.test(after);
    if (startOk && endOk) return true;
    from = index + 1;
  }
  return false;
}

function inflectionMatches(expected, translated) {
  const expectedTokens = termTokens(expected);
  if (expectedTokens.length === 0) return false;
  const translatedTokens = termTokens(translated);
  if (translatedTokens.length === 0) return false;
  return expectedTokens.every((token) => {
    // Short Russian nouns in a longer name can take a case ending (Дом → Доме).
    if (expectedTokens.length > 1 && /^[а-яё]{3}$/iu.test(token)) {
      return translatedTokens.some((word) => word === token || (word.startsWith(token)
        && /^(а|у|е|ом|ы|ов|ам|ами|ах)$/iu.test(word.slice(token.length))));
    }
    if (token.length <= 3) return translatedTokens.includes(token);
    const stem = token.slice(0, Math.max(3, token.length - 2));
    return translatedTokens.some((candidate) => candidate.startsWith(stem) && candidate.length <= token.length + 3);
  });
}

function validateGlossary(profile, sourceTexts, translatedTexts, { lineOffset = 0, units = [] } = {}) {
  const entries = effectiveGlossary(profile);
  if (entries.length === 0) return [];
  const sources = Array.isArray(sourceTexts) ? sourceTexts : [];
  const translations = Array.isArray(translatedTexts) ? translatedTexts : [];
  const offset = Number.isFinite(lineOffset) ? Math.trunc(lineOffset) : 0;
  const violations = [];
  sources.forEach((rawSource, localIndex) => {
    const sourceLine = String(rawSource ?? '');
    if (!sourceLine) return;
    const translatedLine = String(translations[localIndex] ?? '');
    const translatedLower = translatedLine.toLowerCase();
    for (const entry of entries) {
      const expected = entry.preserve ? entry.source : entry.target;
      const occurs = termOccursInText(sourceLine, entry.source, entry.caseSensitive);
      if (!occurs) continue;
      const present = entry.caseSensitive
        ? translatedLine.includes(expected)
        : translatedLower.includes(expected.toLowerCase());
      if (present) continue;
      if (!entry.preserve && !entry.caseSensitive && inflectionMatches(expected, translatedLine)) continue;
      // Natural word order can shift a term across a display break within
      // the same speaker's timed cue. Never borrow from another cue or turn.
      const unit = units[localIndex];
      if (!entry.preserve && !entry.caseSensitive && unit?.speaker
        && [localIndex - 1, localIndex + 1].some((i) => units[i]?.eventIndex === unit.eventIndex
          && units[i]?.speaker === unit.speaker
          && !termOccursInText(sources[i], entry.source, false)
          && inflectionMatches(expected, translations[i]))) continue;
      violations.push({ lineIndex: offset + localIndex, source: entry.source, expected, preserve: entry.preserve });
    }
  });
  return violations;
}

function correctionNote(violations) {
  if (!Array.isArray(violations) || violations.length === 0) return '';
  const parts = violations.map((violation) => {
    const source = String(violation.source ?? '');
    const expected = String(violation.expected ?? '');
    const line = Number.isFinite(violation.lineIndex) ? violation.lineIndex + 1 : 1;
    return `line ${line}: '${source}' -> '${expected}'`;
  });
  return `Terminology check: keep these source terms translated consistently (correct grammar/inflection is allowed): ${parts.join('; ')}.`;
}

function profileStats(profile) {
  const text = formatLLMContext(profile);
  const chars = text.length;
  return { chars, tokens: Math.ceil(chars / 3) };
}

module.exports = {
  emptyProfile,
  normalizeContextProfile,
  normalizeContextProfileMap,
  normalizeSeasonNumber,
  seasonKeyFor,
  seasonNumberForKey,
  seasonLabelFor,
  parseSeasonEpisode,
  contextMatchesTargetLang,
  isContextEmpty,
  effectiveGlossary,
  profileTermConflicts,
  stripConflictingNoTranslate,
  formatLLMContext,
  contextWindowLines,
  groupIntoScenes,
  parseGlossaryText,
  parseGlossaryFile,
  glossaryToTSV,
  validateGlossary,
  termOccursInText,
  correctionNote,
  profileStats,
};

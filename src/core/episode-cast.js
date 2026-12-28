'use strict';

// Candidates are separate from the translation brief. Never add names to the
// glossary, edit a character card, or inherit relationships from another season.
const key = value => value?.trim().normalize('NFC').toLowerCase();
const list = items => [...new Set(items.filter(Boolean))];

function providerCast(characters = []) {
  return characters.slice(0, 24).map(({ name, nativeName, aliases = [], gender }) => ({
    source: name.slice(0, 200),
    aliases: list([nativeName, ...aliases]).slice(0, 13).map(a => a.slice(0, 200)),
    gender: gender?.slice(0, 60) || '',
  }));
}

function nameIndex(characters, normalize = key) {
  const names = new Map();
  characters.forEach(({ source, target, aliases = [] }, index) => {
    const id = 'C' + (index + 1);
    for (const name of list([source, target, ...aliases])) {
      const k = normalize(name);
      names.set(k, names.has(k) && names.get(k) !== id ? null : id);
    }
  });
  return names;
}

// Only explicit labels get this fallback. Keep every name component,
// accent and boundary. Never use it to merge cast cards or guess a listener.
function labelKey(value) {
  return key(value)?.replace(/[’ʼ]/gu, "'")
    .replace(/(?<=[\p{L}\p{M}])\s*[-‐‑–]\s*(?=\p{L})/gu, ' ')
    .replace(/\s+/gu, ' ');
}

function bracketName(text) {
  return /^\s*(?:[-–—]\s*)?\[([\p{L}][\p{L}\p{M} .’ʼ'‐‑–-]{0,59})\]\s+(?=\p{L})/u.exec(text)?.[1];
}

function vocatives(text) {
  if (/[«»"“”「」『』]/u.test(text)) return [];
  const leading = /^([^,!?]{1,60}),\s+(?:(?:can|do|did|are|will|have|would|could)\s+)?you\b/iu.exec(text);
  const trailing = /,\s*([^,!?\.]{1,60})[!?.]$/u.exec(text);
  const call = /^([\p{L}’'-]{2,40})(?:[!?.！。？]$|[、，])/u.exec(text);
  return list([leading?.[1], trailing?.[1], call?.[1]]);
}

function episodeCast(units, profile, record, others = []) {
  const cast = profile.characters.slice();
  const labels = new Set();
  const calls = new Map();
  for (const { speaker, text, eventIndex } of units) {
    if (speaker) labels.add(key(speaker));
    const bracket = bracketName(text);
    if (bracket) labels.add(key(bracket));
    for (const name of vocatives(text)) {
      const k = key(name);
      if (!calls.has(k)) calls.set(k, new Set());
      calls.get(k).add(eventIndex);
    }
  }
  const saved = nameIndex(cast);
  const providers = record?.castIndex || [];
  const index = nameIndex(providers);
  const limit = Math.min(100, cast.length + 8);
  // Only enrich an edited profile with spellings of people still on its cards.
  const edited = record && (!record.generatedAt || record.generatedAt !== record.updatedAt);
  const present = name => labels.has(key(name)) || calls.has(key(name));
  providers.forEach((person, i) => {
    const names = list([person.source, ...person.aliases]);
    const matches = list(names.map(n => saved.get(key(n))));
    if (matches.length > 1 || names.some(n => saved.get(key(n)) === null)) return;
    const unique = names.filter(n => index.get(key(n)) === 'C' + (i + 1));
    if (matches.length) {
      if (!unique.some(n => saved.has(key(n)))) return;
      const pos = Number(matches[0].slice(1)) - 1;
      const aliases = unique.filter(n => !saved.has(key(n)) && present(n));
      if (aliases.length) cast[pos] = { ...cast[pos], aliases };
    } else if (!edited && cast.length < limit && unique.includes(person.source) && unique.some(present)) {
      cast.push({ source: person.source, gender: person.gender, provisional: true,
        aliases: unique.filter(n => n !== person.source && present(n)) });
    }
  });
  if (edited) return cast;

  // A role is only a clue for the mapper. Never bind it as a label or
  // transfer another season's target spelling, speech, rules or relationships.
  const candidates = new Map();
  for (const other of others) {
    for (const person of other.characters) {
      const title = /^(\p{Lu}[\p{L}-]{2,30}),\s/u.exec(person.role)?.[1];
      const role = title && calls.get(key(title))?.size >= 2 ? title : '';
      if (!role && !present(person.source)) continue;
      const k = key(role || person.source);
      const old = candidates.get(k);
      if (old === null || (old && (old.source !== person.source || old.gender !== person.gender))) {
        candidates.set(k, null);
      } else candidates.set(k, { source: person.source, gender: person.gender, role });
    }
  }
  const known = nameIndex(cast);
  const roles = new Set(cast.map(p => key(p.role?.split(',')[0])).filter(Boolean));
  const paired = [...candidates.values()].filter(p => p?.role && !roles.has(key(p.role)) &&
    !known.has(key(p.role)) && !known.has(key(p.source))).length >= 2;
  for (const [k, person] of candidates) {
    if (!person || known.has(k) || known.has(key(person.source)) || cast.length >= limit) continue;
    if (person.role && (!paired || roles.has(k))) continue;
    cast.push({ ...person, provisional: true });
    known.set(key(person.source), 'added');
  }
  return cast;
}

module.exports = { providerCast, episodeCast, nameIndex, labelKey, bracketName, vocatives, key };

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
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
} = require('../src/core/context');

test('emptyProfile returns a fresh default profile', () => {
  const a = emptyProfile();
  const b = emptyProfile();
  assert.deepEqual(a, {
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
  });
  a.characters.push({
    source: 'x', target: '', gender: '', role: '', relations: '', speech: '', notes: '',
  });
  a.window.previousLines = 1;
  assert.equal(b.characters.length, 0);
  assert.equal(b.window.previousLines, 12);
});

test('normalizeContextProfile fills defaults and tolerates garbage input', () => {
  assert.deepEqual(normalizeContextProfile(null), emptyProfile());
  assert.deepEqual(normalizeContextProfile('nonsense'), emptyProfile());
  assert.deepEqual(normalizeContextProfile([]), emptyProfile());

  const normalized = normalizeContextProfile({
    synopsis: `  ${'a'.repeat(2500)}  `,
    genre: `  ${'g'.repeat(250)}`,
    tone: `  ${'t'.repeat(250)}`,
    setting: `  ${'s'.repeat(1200)}`,
    notes: `  ${'n'.repeat(5000)}`,
    targetLang: '  DE  ',
    updatedAt: '  2026-01-01T00:00:00.000Z  ',
    ignored: 'drop me',
  });
  assert.equal(normalized.synopsis.length, 2000);
  assert.equal(normalized.genre.length, 200);
  assert.equal(normalized.tone.length, 200);
  assert.equal(normalized.setting.length, 1000);
  assert.equal(normalized.notes.length, 4000);
  assert.equal(normalized.targetLang, 'DE');
  assert.equal(normalized.updatedAt, '2026-01-01T00:00:00.000Z');
  assert.ok(!('ignored' in normalized));

  const nulls = normalizeContextProfile({ targetLang: '   ', updatedAt: 42 });
  assert.equal(nulls.targetLang, null);
  assert.equal(nulls.updatedAt, null);
});

test('normalizeContextProfile clamps style and window settings', () => {
  const clamped = normalizeContextProfile({
    style: {
      formality: 'sideways',
      register: ` ${'r'.repeat(250)} `,
      profanity: 'loud',
      keepLineBreaks: 'no',
      maxLineChars: 5,
    },
    window: {
      previousLines: -4,
      followingLines: 99,
      maxChars: -10,
      sceneGapSeconds: 0.1,
    },
  });
  assert.equal(clamped.style.formality, 'default');
  assert.equal(clamped.style.profanity, 'default');
  assert.equal(clamped.style.register.length, 200);
  assert.equal(clamped.style.keepLineBreaks, true);
  assert.equal(clamped.style.maxLineChars, 20);
  assert.equal(clamped.window.previousLines, 0);
  assert.equal(clamped.window.followingLines, 30);
  assert.equal(clamped.window.maxChars, 0);
  assert.equal(clamped.window.sceneGapSeconds, 0.5);

  const upper = normalizeContextProfile({
    style: { formality: 'informal', profanity: 'keep', keepLineBreaks: false, maxLineChars: 999 },
    window: { previousLines: 99, followingLines: -1, maxChars: 50000, sceneGapSeconds: 999 },
  });
  assert.equal(upper.style.formality, 'informal');
  assert.equal(upper.style.profanity, 'keep');
  assert.equal(upper.style.keepLineBreaks, false);
  assert.equal(upper.style.maxLineChars, 500);
  assert.equal(upper.window.previousLines, 30);
  assert.equal(upper.window.followingLines, 0);
  assert.equal(upper.window.maxChars, 20000);
  assert.equal(upper.window.sceneGapSeconds, 30);

  const rounded = normalizeContextProfile({
    style: { maxLineChars: null },
    window: { previousLines: 2.6, followingLines: 2.4, maxChars: 100.5, sceneGapSeconds: 2.25 },
  });
  assert.equal(rounded.style.maxLineChars, null);
  assert.equal(rounded.window.previousLines, 3);
  assert.equal(rounded.window.followingLines, 2);
  assert.equal(rounded.window.maxChars, 101);
  assert.equal(rounded.window.sceneGapSeconds, 2.25);

  const invalid = normalizeContextProfile({
    style: { maxLineChars: 'abc' },
    window: { previousLines: 'x', followingLines: null, maxChars: NaN, sceneGapSeconds: Infinity },
  });
  assert.equal(invalid.style.maxLineChars, null);
  assert.equal(invalid.window.previousLines, 12);
  assert.equal(invalid.window.followingLines, 3);
  assert.equal(invalid.window.maxChars, 4000);
  assert.equal(invalid.window.sceneGapSeconds, 3);
  assert.equal(invalid.window.resetContinuityAtScene, true);
  assert.equal(
    normalizeContextProfile({ window: { resetContinuityAtScene: false } }).window.resetContinuityAtScene,
    false,
  );
});

test('normalizeContextProfile sanitizes characters, glossary and noTranslate lists', () => {
  const manyCharacters = Array.from({ length: 130 }, (_, index) => ({ source: `c${index}`, target: `t${index}` }));
  const manyGlossary = Array.from({ length: 520 }, (_, index) => ({ source: `s${index}`, target: `d${index}` }));
  const manyNoTranslate = Array.from({ length: 230 }, (_, index) => `term${index}`);

  const normalized = normalizeContextProfile({
    characters: [
      null,
      { source: '   ', target: 'nope' },
      {
        source: ' Alice ',
        target: ' アリス ',
        gender: ' female ',
        role: ' protagonist ',
        relations: ' ally of Bob ',
        speech: ' informal, nicknames ',
        notes: ' lead ',
      },
      { source: 'Bob' },
      {
        source: ` ${'s'.repeat(260)} `,
        target: ` ${'t'.repeat(260)} `,
        gender: ` ${'g'.repeat(80)} `,
        role: ` ${'r'.repeat(200)} `,
        relations: ` ${'n'.repeat(500)} `,
        speech: ` ${'p'.repeat(500)} `,
        notes: ` ${'o'.repeat(500)} `,
      },
      ...manyCharacters,
    ],
    glossary: [
      { source: 'empty target', target: '   ' },
      { source: '  Hello ', target: ' Hallo ', caseSensitive: 'true', preserve: 'yes' },
      { source: 'NASA', target: 'ignored', preserve: true, caseSensitive: true },
      { source: '', target: 'x' },
      ...manyGlossary,
    ],
    noTranslate: [' Foo ', '', 'foo', 'bar', 42, ...manyNoTranslate],
  });

  assert.equal(normalized.characters.length, 100);
  assert.deepEqual(normalized.characters[0], {
    source: 'Alice',
    target: 'アリス',
    gender: 'female',
    role: 'protagonist',
    relations: 'ally of Bob',
    speech: 'informal, nicknames',
    notes: 'lead',
  });
  assert.deepEqual(normalized.characters[1], {
    source: 'Bob', target: '', gender: '', role: '', relations: '', speech: '', notes: '',
  });
  assert.equal(normalized.characters[2].source.length, 200);
  assert.equal(normalized.characters[2].target.length, 200);
  assert.equal(normalized.characters[2].gender.length, 60);
  assert.equal(normalized.characters[2].role.length, 150);
  assert.equal(normalized.characters[2].relations.length, 400);
  assert.equal(normalized.characters[2].speech.length, 400);
  assert.equal(normalized.characters[2].notes.length, 400);

  const legacy = normalizeContextProfile({ characters: [{ source: 'Old', target: 'Старый', gender: 'male', notes: 'note' }] });
  assert.deepEqual(legacy.characters[0], {
    source: 'Old', target: 'Старый', gender: 'male', role: '', relations: '', speech: '', notes: 'note',
  });

  assert.equal(normalized.glossary.length, 500);
  assert.deepEqual(normalized.glossary[0], {
    source: 'Hello',
    target: 'Hallo',
    caseSensitive: false,
    preserve: false,
  });
  assert.deepEqual(normalized.glossary[1], {
    source: 'NASA',
    target: 'NASA',
    caseSensitive: true,
    preserve: true,
  });

  assert.equal(normalized.noTranslate.length, 200);
  assert.equal(normalized.noTranslate[0], 'Foo');
  assert.equal(normalized.noTranslate[1], 'bar');
  assert.ok(!normalized.noTranslate.slice(0, 2).includes('foo'));
});

test('season helpers normalize numbers, keys and labels', () => {
  assert.equal(normalizeSeasonNumber(2), 2);
  assert.equal(normalizeSeasonNumber('03'), 3);
  assert.equal(normalizeSeasonNumber(0), 0);
  assert.equal(normalizeSeasonNumber(-1), null);
  assert.equal(normalizeSeasonNumber('abc'), null);
  assert.equal(normalizeSeasonNumber(null), null);
  assert.equal(seasonKeyFor(0), '0');
  assert.equal(seasonKeyFor(4), '4');
  assert.equal(seasonKeyFor(null), 'default');
  assert.equal(seasonNumberForKey('default'), null);
  assert.equal(seasonNumberForKey('3'), 3);
  assert.equal(seasonLabelFor(1, 'series'), 'Season 1');
  assert.equal(seasonLabelFor(0, 'series'), 'Specials');
  assert.equal(seasonLabelFor(null, 'series'), 'Title');
  assert.equal(seasonLabelFor(null, 'movie'), 'Movie');
});

test('parseSeasonEpisode recognizes common series naming patterns', () => {
  assert.deepEqual(parseSeasonEpisode('Show.S02E03.mkv'), { seasonNumber: 2, episodeNumber: 3 });
  assert.deepEqual(parseSeasonEpisode('Season 2/Dark - 2x03.mkv'), { seasonNumber: 2, episodeNumber: 3 });
  assert.deepEqual(parseSeasonEpisode('Show Season 4 Episode 5.mkv'), { seasonNumber: 4, episodeNumber: 5 });
  assert.deepEqual(parseSeasonEpisode('Show.S03.1080p.mkv'), { seasonNumber: 3, episodeNumber: null });
  assert.deepEqual(parseSeasonEpisode('Movie.2024.1080p.mkv'), { seasonNumber: null, episodeNumber: null });
  assert.deepEqual(parseSeasonEpisode('Show.1920x1080.mkv'), { seasonNumber: null, episodeNumber: null });
});

test('contextMatchesTargetLang requires the saved profile target language to match', () => {
  assert.equal(contextMatchesTargetLang({ targetLang: 'ru' }, 'RU'), true);
  assert.equal(contextMatchesTargetLang({ targetLang: 'EN-US' }, 'en'), true);
  assert.equal(contextMatchesTargetLang({ targetLang: 'EN' }, 'RU'), false);
  assert.equal(contextMatchesTargetLang({ targetLang: null }, 'RU'), false);
  assert.equal(contextMatchesTargetLang({ targetLang: 'RU' }, null), false);
});

test('normalizeContextProfileMap normalizes profiles and skips invalid entries', () => {
  assert.deepEqual(normalizeContextProfileMap(null), {});
  assert.deepEqual(normalizeContextProfileMap(['x']), {});
  const map = normalizeContextProfileMap({
    '/movies': { synopsis: '  plot ', window: { previousLines: 100 } },
    '/movies/a.srt': { notes: 'override' },
    bad: 'not a profile',
    list: [],
    '': { synopsis: 'no key' },
  });
  assert.deepEqual(Object.keys(map).sort(), ['/movies', '/movies/a.srt']);
  assert.equal(map['/movies'].synopsis, 'plot');
  assert.equal(map['/movies'].window.previousLines, 30);
  assert.equal(map['/movies/a.srt'].notes, 'override');
});

test('isContextEmpty ignores default settings and timestamps', () => {
  assert.equal(isContextEmpty(emptyProfile()), true);
  assert.equal(isContextEmpty({ targetLang: 'DE', updatedAt: '2026-01-01T00:00:00.000Z' }), true);
  assert.equal(isContextEmpty({ window: { previousLines: 20, sceneGapSeconds: 1 } }), true);
  assert.equal(isContextEmpty({ synopsis: 'plot' }), false);
  assert.equal(isContextEmpty({ notes: 'n' }), false);
  assert.equal(isContextEmpty({ characters: [{ source: 'A', target: '' }] }), false);
  assert.equal(isContextEmpty({ glossary: [{ source: 'a', target: 'b' }] }), false);
  assert.equal(isContextEmpty({ noTranslate: ['API'] }), false);
  assert.equal(isContextEmpty({ style: { formality: 'formal' } }), false);
  assert.equal(isContextEmpty({ style: { register: 'casual' } }), false);
  assert.equal(isContextEmpty({ style: { profanity: 'keep' } }), false);
  assert.equal(isContextEmpty({ style: { keepLineBreaks: false } }), false);
  assert.equal(isContextEmpty({ style: { maxLineChars: 40 } }), false);
});

test('effectiveGlossary merges and dedupes with explicit glossary winning', () => {
  const entries = effectiveGlossary({
    glossary: [
      { source: 'Google', target: '谷歌' },
      { source: 'NASA', target: 'ignored', preserve: true, caseSensitive: true },
      { source: 'hello', target: 'Hallo', caseSensitive: true },
      { source: 'HELLO', target: 'OTHER' },
    ],
    characters: [
      { source: 'google', target: 'グーグル' },
      { source: 'Alice', target: 'アリス' },
      { source: 'Bob', target: '' },
      { source: 'NASA', target: 'ナサ' },
    ],
    noTranslate: ['google', 'Alice', 'Foo'],
  });
  assert.deepEqual(entries, [
    { source: 'Google', target: '谷歌', caseSensitive: false, preserve: false },
    { source: 'NASA', target: 'NASA', caseSensitive: true, preserve: true },
    { source: 'hello', target: 'Hallo', caseSensitive: true, preserve: false },
    { source: 'Alice', target: 'アリス', caseSensitive: false, preserve: false },
    { source: 'Foo', target: 'Foo', caseSensitive: false, preserve: true },
  ]);
  assert.deepEqual(effectiveGlossary(emptyProfile()), []);
});

test('noTranslate terms contained in glossary or character tokens are skipped by effectiveGlossary', () => {
  const entries = effectiveGlossary({
    glossary: [{ source: 'Fujinari Academy', target: 'Академия Фуджинари' }],
    characters: [
      { source: 'Subaru Natsuki', target: 'Субару Нацуки' },
      { source: 'Emilia', target: 'Эмилия' },
      { source: 'Bob', target: '' },
    ],
    noTranslate: ['Subaru', 'Fujinari', 'Lia', 'Subaru Natsuki'],
  });
  assert.deepEqual(entries, [
    { source: 'Fujinari Academy', target: 'Академия Фуджинари', caseSensitive: false, preserve: false },
    { source: 'Subaru Natsuki', target: 'Субару Нацуки', caseSensitive: false, preserve: false },
    { source: 'Emilia', target: 'Эмилия', caseSensitive: false, preserve: false },
    { source: 'Lia', target: 'Lia', caseSensitive: false, preserve: true },
  ]);
  assert.deepEqual(
    effectiveGlossary({
      characters: [{ source: 'Bob', target: '' }],
      noTranslate: ['Bob'],
    }),
    [{ source: 'Bob', target: 'Bob', caseSensitive: false, preserve: true }],
    'characters without a target do not cover no-translate terms',
  );
});

test('profileTermConflicts uses token containment and avoids Lia/Emilia false positives', () => {
  const profile = {
    glossary: [{ source: 'Fujinari Academy', target: 'Академия Фуджинари' }],
    characters: [
      { source: 'Subaru Natsuki', target: 'Субару Нацуки' },
      { source: 'Emilia', target: 'Эмилия' },
      { source: 'Bob', target: '' },
    ],
    noTranslate: ['Subaru', 'Fujinari', 'Lia', 'Bob', 'API'],
  };
  assert.deepEqual(profileTermConflicts(profile), [
    { term: 'Subaru', kind: 'character', target: 'Субару Нацуки' },
    { term: 'Fujinari', kind: 'glossary', target: 'Академия Фуджинари' },
  ]);
  assert.deepEqual(
    profileTermConflicts({
      glossary: [{ source: 'Emilia', target: 'Эмилия' }],
      noTranslate: ['Lia'],
    }),
    [],
    'plain substring overlap is not a token conflict',
  );
  assert.deepEqual(
    profileTermConflicts({
      glossary: [{ source: 'Subaru', target: 'Субару' }],
      characters: [{ source: 'Subaru Natsuki', target: 'Субару Нацуки' }],
      noTranslate: ['Subaru'],
    }),
    [{ term: 'Subaru', kind: 'glossary', target: 'Субару' }],
    'glossary wins over character for conflicts',
  );
});

test('stripConflictingNoTranslate drops covered terms with the profileTermConflicts precedence rule', () => {
  const sanitized = stripConflictingNoTranslate({
    glossary: [
      { source: 'Fujinari Academy', target: 'Академия Фуджинари' },
      { source: 'Subaru', target: 'Субару' },
    ],
    characters: [
      { source: 'Subaru Natsuki', target: 'Субару Нацуки' },
      { source: 'Emilia', target: 'Эмилия' },
      { source: 'Bob', target: '' },
    ],
    noTranslate: ['Subaru', 'Subaru Natsuki', 'Fujinari', 'Lia', 'Bob', 'API', '  Subaru  '],
  });
  assert.deepEqual(sanitized.noTranslate, ['Lia', 'Bob', 'API']);
  assert.deepEqual(profileTermConflicts(sanitized), []);
  assert.deepEqual(
    stripConflictingNoTranslate({
      glossary: [{ source: 'Emilia', target: 'Эмилия' }],
      noTranslate: ['Lia'],
    }).noTranslate,
    ['Lia'],
    'plain substring overlaps are preserved',
  );
  assert.deepEqual(
    stripConflictingNoTranslate({
      characters: [{ source: 'Bob', target: '' }],
      noTranslate: ['Bob'],
    }).noTranslate,
    ['Bob'],
    'characters without a target do not remove no-translate terms',
  );
  assert.deepEqual(stripConflictingNoTranslate({ targetLang: 'RU' }).noTranslate, [], 'normalizes the profile');
});

test('formatLLMContext suppresses noTranslate terms covered by glossary or characters', () => {
  const profile = {
    glossary: [{ source: 'Fujinari Academy', target: 'Академия Фуджинари' }],
    characters: [
      { source: 'Subaru Natsuki', target: 'Субару Нацуки' },
      { source: 'Emilia', target: 'Эмилия' },
    ],
    noTranslate: ['Subaru', 'Fujinari', 'Lia', 'API'],
  };
  const text = formatLLMContext(profile);
  assert.ok(text.includes('Characters:\n- Subaru Natsuki => Субару Нацуки\n- Emilia => Эмилия'));
  assert.ok(text.includes('Glossary:\n- Fujinari Academy => Академия Фуджинари'));
  assert.ok(text.includes('Do not translate:\n- Lia\n- API'));
  assert.ok(!text.includes('\n- Subaru\n'));
  assert.ok(!text.includes('\n- Fujinari\n'));
  assert.equal(profile.noTranslate.length, 4, 'stored profile data stays intact');

  const allCovered = formatLLMContext({
    characters: [{ source: 'Subaru Natsuki', target: 'Субару Нацуки' }],
    noTranslate: ['Subaru'],
  });
  assert.ok(!allCovered.includes('Do not translate:'));
});

test('Re:ZERO Subaru character plus noTranslate Subaru has no conflict or warning', () => {
  const profile = {
    characters: [{ source: 'Subaru Natsuki', target: 'Субару Нацуки' }],
    noTranslate: ['Subaru'],
  };
  assert.deepEqual(effectiveGlossary(profile), [
    { source: 'Subaru Natsuki', target: 'Субару Нацуки', caseSensitive: false, preserve: false },
  ]);
  assert.deepEqual(profileTermConflicts(profile), [
    { term: 'Subaru', kind: 'character', target: 'Субару Нацуки' },
  ]);
  const prompt = formatLLMContext(profile);
  assert.ok(prompt.includes('- Subaru Natsuki => Субару Нацуки'));
  assert.ok(!prompt.includes('Do not translate:'));
  assert.deepEqual(
    validateGlossary(profile, ['Subaru Natsuki speaks with Emilia'], ['Субару Нацуки говорит с Эмилией']),
    [],
  );
});

test('formatLLMContext renders structured sections and neighbor lines', () => {
  const profile = {
    synopsis: 'A heist in space.',
    genre: 'Sci-fi',
    tone: 'Dry',
    setting: 'Orbital station',
    characters: [
      { source: 'Alice', target: 'アリス', gender: 'female', notes: 'leader' },
      {
        source: 'Subaru',
        target: 'Субару',
        gender: 'male',
        role: 'protagonist',
        relations: 'allied with Emilia',
        speech: 'informal, nicknames',
        notes: 'summoned student',
      },
      { source: 'Bob', target: '' },
    ],
    glossary: [
      { source: 'FTL', target: '超光速', caseSensitive: true },
      { source: 'NASA', target: 'NASA', preserve: true },
    ],
    noTranslate: ['API', 'Wi-Fi'],
    style: {
      formality: 'formal',
      register: 'technical',
      profanity: 'soften',
      keepLineBreaks: false,
      maxLineChars: 42,
    },
    notes: 'Keep locations consistent.',
  };
  const text = formatLLMContext(profile, {
    previousLines: ['Before one', 'Before two'],
    followingLines: ['After one'],
  });

  assert.ok(text.includes('Translation brief:'));
  assert.ok(text.includes('Synopsis: A heist in space.'));
  assert.ok(text.includes('Genre: Sci-fi'));
  assert.ok(text.includes('Tone: Dry'));
  assert.ok(text.includes('Setting: Orbital station'));
  assert.ok(text.includes('Characters:'));
  assert.ok(text.includes('- Alice => アリス (gender: female; notes: leader)'));
  assert.ok(text.includes(
    '- Subaru => Субару (gender: male; role: protagonist; relations: allied with Emilia; speech: informal, nicknames; notes: summoned student)',
  ));
  assert.ok(text.includes('- Bob'));
  assert.ok(text.includes('Glossary:'));
  assert.ok(text.includes('- FTL => 超光速 (case-sensitive)'));
  assert.ok(text.includes('- NASA => NASA (preserve)'));
  assert.ok(text.includes('Do not translate:'));
  assert.ok(text.includes('- API'));
  assert.ok(text.includes('- Wi-Fi'));
  assert.ok(text.includes('Style:'));
  assert.ok(text.includes('- Formality: formal'));
  assert.ok(text.includes('- Register: technical'));
  assert.ok(text.includes('- Profanity: soften'));
  assert.ok(text.includes('- Keep line breaks: no'));
  assert.ok(text.includes('- Max line length: 42 characters'));
  assert.ok(text.includes('Notes:\nKeep locations consistent.'));
  assert.ok(text.includes('Source lines before this batch (context only, already translated):\n1. Before one\n2. Before two'));
  assert.ok(text.includes('Source lines after this batch (context only, do not translate yet):\n1. After one'));
});

test('profileTermConflicts reports no-translate conflicts with glossary and characters', () => {
  const profile = {
    glossary: [{ source: 'Fujinari Academy', target: 'Академия Фуджинари' }],
    characters: [
      { source: 'Alice', target: 'Алиса' },
      { source: 'Bob', target: '' },
    ],
    noTranslate: ['fujinari academy', 'ALICE', 'Bob', 'API'],
  };
  assert.deepEqual(profileTermConflicts(profile), [
    { term: 'fujinari academy', kind: 'glossary', target: 'Академия Фуджинари' },
    { term: 'ALICE', kind: 'character', target: 'Алиса' },
  ]);
  assert.deepEqual(profileTermConflicts(emptyProfile()), []);
});

test('formatLLMContext suppresses conflicting no-translate terms without mutating the profile', () => {
  const profile = {
    glossary: [{ source: 'Fujinari Academy', target: 'Академия Фуджинари' }],
    characters: [
      { source: 'Alice', target: 'Алиса' },
      { source: 'Bob', target: '' },
    ],
    noTranslate: ['fujinari academy', 'ALICE', 'Bob', 'API'],
  };
  const text = formatLLMContext(profile);
  assert.ok(text.includes('Glossary:\n- Fujinari Academy => Академия Фуджинари'));
  assert.ok(text.includes('Do not translate:\n- Bob\n- API'));
  assert.ok(!text.includes('- fujinari academy'));
  assert.ok(!text.includes('- ALICE'));
  assert.equal(profile.noTranslate.length, 4, 'stored profile data stays intact');

  const allConflict = formatLLMContext({
    glossary: [{ source: 'Fujinari Academy', target: 'Академия Фуджинари' }],
    noTranslate: ['Fujinari Academy'],
  });
  assert.ok(!allConflict.includes('Do not translate:'));
});

test('formatLLMContext omits empty sections and handles empty profiles', () => {
  assert.equal(formatLLMContext(emptyProfile()), '');
  assert.equal(formatLLMContext({}), '');
  assert.equal(formatLLMContext(emptyProfile(), { previousLines: [], followingLines: [] }), '');

  const onlySynopsis = formatLLMContext({ synopsis: 'Plot' });
  assert.ok(onlySynopsis.includes('Translation brief:'));
  assert.ok(onlySynopsis.includes('Synopsis: Plot'));
  for (const absent of ['Characters:', 'Glossary:', 'Do not translate:', 'Style:', 'Notes:', 'Source lines']) {
    assert.ok(!onlySynopsis.includes(absent), `should not include ${absent}`);
  }

  const neighboursOnly = formatLLMContext(emptyProfile(), {
    previousLines: ['A'],
    followingLines: ['B'],
  });
  assert.ok(neighboursOnly.includes('Source lines before this batch (context only, already translated):\n1. A'));
  assert.ok(neighboursOnly.includes('Source lines after this batch (context only, do not translate yet):\n1. B'));
});

test('formatLLMContext truncates line-aware with maxChars and respects unlimited window', () => {
  const profile = {
    synopsis: `Line one ${'x'.repeat(200)}\nLine two ${'y'.repeat(200)}`,
    window: { maxChars: 60 },
  };
  const text = formatLLMContext(profile);
  assert.ok(text.length <= 60);
  assert.ok(text.endsWith('…'));

  const override = formatLLMContext(profile, { maxChars: 30 });
  assert.ok(override.length <= 30);
  assert.ok(override.endsWith('…'));

  const unlimited = formatLLMContext(profile, { maxChars: 0 });
  assert.ok(unlimited.length > 60);
  assert.ok(!unlimited.endsWith('…'));

  const defaultProfile = { synopsis: 'short' };
  assert.equal(formatLLMContext(defaultProfile), 'Translation brief:\nSynopsis: short');
});

test('formatLLMContext drops neighbor, notes and brief sections before characters and glossary under a tight limit', () => {
  const profile = {
    synopsis: `Synopsis ${'s'.repeat(120)}`,
    characters: [{ source: 'Alice', target: 'Алиса', gender: 'female', relations: 'sister of Bob', role: 'captain', speech: 'formal' }],
    glossary: [{ source: 'FTL', target: '超光速' }],
    noTranslate: ['API'],
    style: { formality: 'formal' },
    notes: `Notes ${'n'.repeat(120)}`,
    window: { maxChars: 4000 },
  };
  const options = {
    previousLines: [`Before ${'p'.repeat(80)}`],
    followingLines: [`After ${'f'.repeat(80)}`],
  };
  const full = formatLLMContext(profile, options);
  assert.ok(full.includes('Translation brief:'));
  assert.ok(full.includes('Notes:'));
  assert.ok(full.includes('Source lines before this batch'));
  assert.ok(full.includes('Source lines after this batch'));

  const tightLimit = 300;
  const tight = formatLLMContext(profile, { ...options, maxChars: tightLimit });
  assert.ok(tight.length <= tightLimit);
  assert.ok(tight.includes('Characters:\n- Alice => Алиса (gender: female; role: captain; relations: sister of Bob; speech: formal)'));
  assert.ok(tight.includes('Glossary:\n- FTL => 超光速'));
  assert.ok(tight.includes('Do not translate:\n- API'));
  assert.ok(tight.includes('Style:\n- Formality: formal'));
  assert.ok(!tight.includes('Source lines before this batch'), 'neighbors are dropped first');
  assert.ok(!tight.includes('Source lines after this batch'), 'neighbors are dropped first');
  assert.ok(!tight.includes('Notes:'), 'notes are dropped before terminology');
  assert.ok(!tight.includes('Translation brief:'), 'synopsis brief is dropped before terminology');

  const fromWindow = formatLLMContext({ ...profile, window: { maxChars: tightLimit } }, options);
  assert.ok(fromWindow.length <= tightLimit);
  assert.ok(fromWindow.includes('Characters:'));
  assert.ok(fromWindow.includes('Glossary:'));
  assert.ok(!fromWindow.includes('Source lines'));
  assert.ok(!fromWindow.includes('Notes:'));

  const keepsAtLeastOne = formatLLMContext({ synopsis: 'x'.repeat(200) }, { maxChars: 20 });
  assert.ok(keepsAtLeastOne.length <= 20);
  assert.ok(keepsAtLeastOne.endsWith('…'));
});
test('contextWindowLines returns bounded neighbor texts', () => {
  const units = ['u0', 'u1', 'u2', 'u3', 'u4'].map((text) => ({ text }));
  assert.deepEqual(contextWindowLines(units, 2, 3, { previousLines: 2, followingLines: 2 }), {
    previous: ['u0', 'u1'],
    following: ['u3', 'u4'],
  });
  assert.deepEqual(contextWindowLines(units, 0, 1, { previousLines: 2, followingLines: 1 }), {
    previous: [],
    following: ['u1'],
  });
  assert.deepEqual(contextWindowLines(units, 4, 5, { previousLines: 5, followingLines: 5 }), {
    previous: ['u0', 'u1', 'u2', 'u3'],
    following: [],
  });
  assert.deepEqual(contextWindowLines(units, 2, 3, {}), { previous: [], following: [] });
  assert.deepEqual(contextWindowLines([], 0, 1, { previousLines: 2, followingLines: 2 }), {
    previous: [],
    following: [],
  });
  assert.deepEqual(contextWindowLines([{ text: 'a' }, { text: 'b' }], 99, 100, { previousLines: 1, followingLines: 1 }), {
    previous: ['b'],
    following: [],
  });
});

function subtitleFrom(events) {
  return { format: 'srt', info: {}, events };
}

function unitsFor(events) {
  const units = [];
  events.forEach((event, eventIndex) => {
    (event.lines || [event.text || '']).forEach((text, lineIndex) => {
      units.push({ eventIndex, lineIndex, text });
    });
  });
  return units;
}

test('groupIntoScenes splits on scene gaps and keeps multi-line events intact', () => {
  const events = [
    { start: 0, end: 1_000_000, lines: ['a1', 'a2'] },
    { start: 2_500_000, end: 3_000_000, lines: ['b1'] },
    { start: 7_000_000, end: 8_000_000, lines: ['c1'] },
    { start: 9_000_000, end: 10_000_000, lines: ['d1', 'd2'] },
  ];
  const subtitle = subtitleFrom(events);
  const units = unitsFor(events);
  assert.deepEqual(groupIntoScenes(units, subtitle, 3), [
    [0, 1, 2],
    [3, 4, 5],
  ]);
  assert.deepEqual(groupIntoScenes(units, subtitle, 1), [
    [0, 1],
    [2],
    [3, 4, 5],
  ]);
  assert.deepEqual(groupIntoScenes([], subtitle, 3), []);
});

test('groupIntoScenes treats the threshold strictly and tolerates bad times', () => {
  const exact = subtitleFrom([
    { start: 0, end: 1_000_000 },
    { start: 4_000_000, end: 5_000_000 },
    { start: 8_000_001, end: 9_000_000 },
  ]);
  const units = exact.events.map((event, eventIndex) => ({ eventIndex, text: `e${eventIndex}` }));
  assert.deepEqual(groupIntoScenes(units, exact, 3), [[0, 1], [2]]);

  const nonMonotonic = subtitleFrom([
    { start: 5_000_000, end: 6_000_000 },
    { start: 1_000_000, end: 2_000_000 },
    { start: 4_000_000, end: 5_000_000 },
  ]);
  const nmUnits = nonMonotonic.events.map((event, eventIndex) => ({ eventIndex, text: `e${eventIndex}` }));
  assert.deepEqual(groupIntoScenes(nmUnits, nonMonotonic, 3), [[0, 1, 2]]);

  const invalid = subtitleFrom([
    { start: 0, end: 1_000_000 },
    { start: Number.NaN, end: undefined },
    { start: 100_000_000, end: 101_000_000 },
  ]);
  const invalidUnits = invalid.events.map((event, eventIndex) => ({ eventIndex, text: `e${eventIndex}` }));
  const scenes = groupIntoScenes(invalidUnits, invalid, 1);
  assert.deepEqual(scenes.flat(), [0, 1, 2]);
  assert.deepEqual(scenes, [[0, 1, 2]]);

  const missingTimes = { events: [{}, { start: 0 }] };
  assert.deepEqual(groupIntoScenes([{ eventIndex: 0 }, { eventIndex: 1 }], missingTimes, 3), [[0, 1]]);
});

test('parseGlossaryText parses equals and tab separated lines with flags and comments', () => {
  const entries = parseGlossaryText([
    '# comment',
    '',
    '  Hello = Hallo  ',
    'Foo\tBar\tfalse\tfalse',
    'Case\tSelective\ttrue\tfalse',
    'NASA\tignored\ttrue\ttrue',
    'key = value = extra',
    'no separator',
    'missing =   ',
  ].join('\n'));
  assert.deepEqual(entries, [
    { source: 'Hello', target: 'Hallo', caseSensitive: false, preserve: false },
    { source: 'Foo', target: 'Bar', caseSensitive: false, preserve: false },
    { source: 'Case', target: 'Selective', caseSensitive: true, preserve: false },
    { source: 'NASA', target: 'NASA', caseSensitive: true, preserve: true },
    { source: 'key', target: 'value = extra', caseSensitive: false, preserve: false },
  ]);
});

test('glossaryToTSV round-trips through parseGlossaryFile', () => {
  const entries = [
    { source: 'Hello', target: 'Hallo', caseSensitive: false, preserve: false },
    { source: 'Case', target: 'Selective', caseSensitive: true, preserve: false },
    { source: 'NASA', target: 'NASA', caseSensitive: true, preserve: true },
  ];
  const tsv = glossaryToTSV(entries);
  const lines = tsv.split('\n');
  assert.equal(lines[0], 'source\ttarget\tcaseSensitive\tpreserve');
  assert.equal(lines.length, 4);
  assert.equal(lines[3], 'NASA\tNASA\ttrue\ttrue');
  assert.deepEqual(parseGlossaryFile(tsv, 'glossary.tsv'), entries);
  assert.deepEqual(parseGlossaryFile(tsv, 'GLOSSARY.TSV'), entries);
  assert.deepEqual(parseGlossaryFile(tsv, 'glossary.bin'), entries);
});

test('parseGlossaryFile handles quoted CSV, headers, language code headers and semicolons', () => {
  const csv = [
    'Source,Target,CaseSensitive,Preserve',
    '"Hello, world","Hallo, Welt",false,false',
    '"Say ""hi""","Sag ""hallo""",true,false',
    '"NASA","NASA",true,true',
  ].join('\n');
  assert.deepEqual(parseGlossaryFile(csv, 'glossary.csv'), [
    { source: 'Hello, world', target: 'Hallo, Welt', caseSensitive: false, preserve: false },
    { source: 'Say "hi"', target: 'Sag "hallo"', caseSensitive: true, preserve: false },
    { source: 'NASA', target: 'NASA', caseSensitive: true, preserve: true },
  ]);

  const languageHeader = 'EN,DE\nHello,Hallo\nWorld,Welt\n';
  assert.deepEqual(parseGlossaryFile(languageHeader, 'terms.csv'), [
    { source: 'Hello', target: 'Hallo', caseSensitive: false, preserve: false },
    { source: 'World', target: 'Welt', caseSensitive: false, preserve: false },
  ]);

  const semicolon = 'Source;Target\nHello;Hallo\n"Hi; there";"Hallo; da"\n';
  assert.deepEqual(parseGlossaryFile(semicolon, 'terms.csv'), [
    { source: 'Hello', target: 'Hallo', caseSensitive: false, preserve: false },
    { source: 'Hi; there', target: 'Hallo; da', caseSensitive: false, preserve: false },
  ]);

  const tsvWithHeader = 'source\ttarget\nHello\tHallo\n';
  assert.deepEqual(parseGlossaryFile(tsvWithHeader, 'terms.tsv'), [
    { source: 'Hello', target: 'Hallo', caseSensitive: false, preserve: false },
  ]);

  const tsvNoHeader = '"Hello"\t"Hallo"\n';
  assert.deepEqual(parseGlossaryFile(tsvNoHeader, 'terms.tsv'), [
    { source: 'Hello', target: 'Hallo', caseSensitive: false, preserve: false },
  ]);

  const reordered = 'Target,Source,Preserve\nHallo,Hello,false\n';
  assert.deepEqual(parseGlossaryFile(reordered, 'terms.csv'), [
    { source: 'Hello', target: 'Hallo', caseSensitive: false, preserve: false },
  ]);
});

test('parseGlossaryFile falls back to equals/tab text for txt and unknown extensions', () => {
  const text = '# terms\nHello = Hallo\nFoo\tBar\tfalse\ttrue\n';
  const expected = [
    { source: 'Hello', target: 'Hallo', caseSensitive: false, preserve: false },
    { source: 'Foo', target: 'Foo', caseSensitive: false, preserve: true },
  ];
  assert.deepEqual(parseGlossaryFile(text, 'terms.txt'), expected);
  assert.deepEqual(parseGlossaryFile(text, 'terms'), expected);

  const noTab = 'Hello = Hallo\nNASA = NASA\n';
  assert.deepEqual(parseGlossaryFile(noTab, 'terms.txt'), [
    { source: 'Hello', target: 'Hallo', caseSensitive: false, preserve: false },
    { source: 'NASA', target: 'NASA', caseSensitive: false, preserve: false },
  ]);
  assert.deepEqual(parseGlossaryFile('', 'empty.tsv'), []);
  assert.deepEqual(parseGlossaryFile('Source,Target\n', 'empty.csv'), []);
});

test('validateGlossary enforces glossary, preserve, characters and noTranslate terms', () => {
  const profile = {
    glossary: [
      { source: 'API', target: 'API', preserve: true },
      { source: 'Apple', target: 'Apfel', caseSensitive: true },
      { source: 'hello', target: 'hallo' },
    ],
    characters: [{ source: 'Alice', target: 'アリス' }],
    noTranslate: ['Foo'],
  };
  const sources = [
    'Use the API.',
    'I like Apple.',
    'Alice said Foo.',
    'Hello there, Alice and Foo.',
    'apple hello',
  ];
  const translations = [
    'Nutze die API.',
    'Ich mag apfel.',
    '彼女がバーと言った。',
    '彼女とバー、HALLOですよ。',
    'Apfel HALLO',
  ];
  assert.deepEqual(validateGlossary(profile, sources, translations), [
    { lineIndex: 1, source: 'Apple', expected: 'Apfel', preserve: false },
    { lineIndex: 2, source: 'Alice', expected: 'アリス', preserve: false },
    { lineIndex: 2, source: 'Foo', expected: 'Foo', preserve: true },
    { lineIndex: 3, source: 'Alice', expected: 'アリス', preserve: false },
    { lineIndex: 3, source: 'Foo', expected: 'Foo', preserve: true },
  ]);
  assert.deepEqual(validateGlossary(emptyProfile(), sources, translations), []);
  assert.deepEqual(validateGlossary(profile, [], []), []);

  const caseSensitive = profile.glossary[1];
  assert.deepEqual(validateGlossary({ glossary: [caseSensitive] }, ['apple'], ['apple']), []);
  assert.deepEqual(validateGlossary({ glossary: [caseSensitive] }, ['Apple'], ['Apfel']), []);
  assert.equal(validateGlossary({ glossary: [caseSensitive] }, ['Apple'], ['apple']).length, 1);
  assert.deepEqual(validateGlossary({ noTranslate: ['API'] }, ['API'], ['api']), []);
  assert.equal(validateGlossary({ noTranslate: ['API'] }, ['API'], ['schnittstelle']).length, 1);
});

test('validateGlossary matches sources on Latin/Cyrillic word boundaries and keeps CJK substring matching', () => {
  assert.equal(termOccursInText('Emilia arrives', 'Lia'), false);
  assert.equal(termOccursInText('Lia arrives', 'Lia'), true);
  assert.equal(termOccursInText("Student Council's rules", 'Student Council'), true);
  assert.equal(termOccursInText('Use the API.', 'API'), true);
  assert.equal(termOccursInText('APIv2 is here', 'API'), false);
  assert.equal(termOccursInText('リリスとアリス', 'アリス'), true);
  assert.equal(termOccursInText('超光速航法', '超光速'), true);

  assert.deepEqual(
    validateGlossary({ noTranslate: ['Lia'] }, ['Emilia arrives'], ['Эмилия приходит']),
    [],
    'Lia inside Emilia is not a source occurrence',
  );
  assert.deepEqual(
    validateGlossary({ noTranslate: ['Lia'] }, ['Lia arrives'], ['Эмилия приходит']),
    [{ lineIndex: 0, source: 'Lia', expected: 'Lia', preserve: true }],
  );
  assert.deepEqual(
    validateGlossary(
      { noTranslate: ['API'] },
      ['APIv2 is here', 'Use the API.'],
      ['без термина', 'без термина'],
    ),
    [{ lineIndex: 1, source: 'API', expected: 'API', preserve: true }],
    'API matches as a standalone word but not as a prefix of APIv2',
  );
  assert.deepEqual(
    validateGlossary(
      { noTranslate: ['Student Council'] },
      ["Student Council's rules"],
      ['правила'],
    ),
    [{ lineIndex: 0, source: 'Student Council', expected: 'Student Council', preserve: true }],
    'apostrophe does not block a trailing boundary',
  );
  assert.deepEqual(
    validateGlossary(
      { noTranslate: ['アリス'] },
      ['アリスとボブ'],
      ['Боб'],
    ),
    [{ lineIndex: 0, source: 'アリス', expected: 'アリス', preserve: true }],
    'CJK terms still match substrings without word boundaries',
  );
});

test('validateGlossary tolerates inflections for non-preserve non-case-sensitive entries', () => {
  const profile = {
    glossary: [
      { source: 'Student council', target: 'Студенческий совет' },
      { source: 'Fujinari Academy', target: 'Академия Фуджинари' },
    ],
    characters: [{ source: 'Alice', target: 'Алиса' }],
  };
  assert.deepEqual(
    validateGlossary(
      profile,
      ['Student council at Fujinari Academy with Alice'],
      ['Студенческого совета встреча в Академии Фуджинари с Алисой'],
    ),
    [],
  );
  const omitted = validateGlossary(
    profile,
    ['Student council at Fujinari Academy'],
    ['Студенческого совета встреча в Академии'],
  );
  assert.deepEqual(omitted, [
    { lineIndex: 0, source: 'Fujinari Academy', expected: 'Академия Фуджинари', preserve: false },
  ]);
  const wrongLine = validateGlossary(
    { glossary: [{ source: 'Yume', target: 'Yūme' }] },
    ['Yume arrives'],
    ['Girl arrives'],
  );
  assert.deepEqual(wrongLine, [
    { lineIndex: 0, source: 'Yume', expected: 'Yūme', preserve: false },
  ]);
  const preserveProfile = {
    glossary: [{ source: 'Студенческий совет', target: 'Студенческий совет', preserve: true }],
  };
  assert.equal(
    validateGlossary(preserveProfile, ['Студенческий совет собирается'], ['Студенческого совета']).length,
    1,
    'preserve entries still require exact matching',
  );
});

test('validateGlossary reports global line numbers with lineOffset', () => {
  const profile = { glossary: [{ source: 'Yume', target: 'Yūme' }] };
  const violations = validateGlossary(profile, ['Setup', 'Yume arrives'], ['Aufbau', 'Mädchen kommt'], { lineOffset: 4 });
  assert.deepEqual(violations, [
    { lineIndex: 5, source: 'Yume', expected: 'Yūme', preserve: false },
  ]);
  const note = correctionNote(violations);
  assert.ok(note.includes("line 6: 'Yume' -> 'Yūme'"));
});

test('correctionNote lists violations with line numbers', () => {
  assert.equal(correctionNote([]), '');
  assert.equal(correctionNote(), '');
  const note = correctionNote([
    { lineIndex: 1, source: 'Apple', expected: 'Apfel', preserve: false },
    { lineIndex: 2, source: 'Foo', expected: 'Foo', preserve: true },
  ]);
  assert.ok(note.includes("'Apple' -> 'Apfel'"));
  assert.ok(note.includes("'Foo' -> 'Foo'"));
  assert.ok(note.includes('line 2'));
  assert.ok(note.includes('line 3'));
});

test('profileStats measures formatted LLM context and tokens', () => {
  assert.deepEqual(profileStats(emptyProfile()), { chars: 0, tokens: 0 });
  const profile = {
    synopsis: 'A short plot.',
    notes: 'Some notes.',
    window: { maxChars: 4000 },
  };
  const formatted = formatLLMContext(profile);
  const stats = profileStats(profile);
  assert.deepEqual(stats, { chars: formatted.length, tokens: Math.ceil(formatted.length / 3) });
  assert.ok(stats.chars > 0);
  assert.ok(stats.tokens > 0);

  const truncated = profileStats({ synopsis: 'x'.repeat(500), window: { maxChars: 30 } });
  assert.ok(truncated.chars <= 30);
  assert.equal(truncated.tokens, Math.ceil(truncated.chars / 3));
});

test('Russian case endings on short words in place names retain the glossary match', () => {
  const profile = { glossary: [{ source: 'Verdigris House', target: 'Дом Вердегрис' }] };
  assert.deepEqual(validateGlossary(profile, ['Verdigris House'], ['в Доме Вердегрис...']), []);
  assert.equal(validateGlossary(profile, ['Verdigris House'], ['в Домике Вердегрис']).length, 1);
});

test('glossary accepts reordered terms only within the same labeled cue and speaker', () => {
  const term = { source: 'Verdigris House', target: 'Дом Вердегрис' };
  const check = (other, entry = term) => validateGlossary({ glossary: [entry] },
    ['Did something happen', 'at the Verdigris House?!'], ['В Доме Вердегрис', 'что-то случилось?!'],
    { units: [other, { eventIndex: 142, speaker: 'Maomao' }] });
  assert.deepEqual(check({ eventIndex: 142, speaker: 'Maomao' }), []);
  assert.equal(check({ eventIndex: 143, speaker: 'Maomao' }).length, 1);
  assert.equal(check({ eventIndex: 142, speaker: 'Jinshi' }).length, 1);
  assert.equal(check({ eventIndex: 142, speaker: 'Maomao' }, { ...term, caseSensitive: true }).length, 1);
});

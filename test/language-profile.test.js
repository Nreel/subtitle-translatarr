'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeSourceLanguages,
  languageProfileKey,
  selectProfileTracks,
} = require('../src/core/language-profile');

test('source languages normalize to an ordered, unique priority list', () => {
  assert.deepEqual(
    normalizeSourceLanguages([' ja ', 'EN-US', 'en', 'PT-BR', 'pt', null, 'ZH-HANT', 'zh']),
    ['JA', 'EN-US', 'PT-BR', 'ZH-HANT', 'ZH'],
  );
  assert.deepEqual(normalizeSourceLanguages('EN'), []);
  assert.deepEqual(normalizeSourceLanguages(undefined), []);
});

test('language profile keys map regional and script variants to their base language', () => {
  assert.equal(languageProfileKey('EN-US'), 'EN');
  assert.equal(languageProfileKey('EN-GB'), 'EN');
  assert.equal(languageProfileKey('PT-BR'), 'PT');
  assert.equal(languageProfileKey('PT-PT'), 'PT');
  assert.equal(languageProfileKey('ZH-HANS'), 'ZH');
  assert.equal(languageProfileKey('ZH-HANT'), 'ZH');
  assert.equal(languageProfileKey('JA'), 'JA');
  assert.equal(languageProfileKey(''), '');
});

test('selectProfileTracks picks the highest-priority language present per file', () => {
  const files = [
    {
      name: 'ep1',
      tracks: [
        { id: 'ep1-en', translatable: true, language: { code: 'EN-US' } },
        { id: 'ep1-ja', translatable: true, language: { code: 'JA' } },
        { id: 'ep1-de', translatable: true, language: { code: 'DE' } },
        { id: 'ep1-image', translatable: false, language: { code: 'JA' } },
      ],
    },
    {
      name: 'ep2',
      tracks: [
        { id: 'ep2-en', translatable: true, language: { code: 'EN' } },
        { id: 'ep2-ja-signs', translatable: true, language: { code: 'JA' } },
        { id: 'ep2-ja-dialogue', translatable: true, language: { code: 'JA' } },
      ],
    },
    {
      name: 'ep3',
      tracks: [
        { id: 'ep3-unknown', translatable: true, language: null },
        { id: 'ep3-de', translatable: true, language: { code: 'DE' } },
      ],
    },
  ];
  const result = selectProfileTracks(files, ['JA', 'EN'], (track) => track.language?.code ?? null);
  assert.equal(result.active, true);
  assert.equal(result.matchedFiles, 2);
  assert.deepEqual([...result.selected].sort(), ['ep1-ja', 'ep2-ja-dialogue', 'ep2-ja-signs']);

  const fallback = selectProfileTracks(files, ['JA', 'EN', 'DE'], (track) => track.language?.code ?? null);
  assert.deepEqual([...fallback.selected].sort(), [
    'ep1-ja',
    'ep2-ja-dialogue',
    'ep2-ja-signs',
    'ep3-de',
  ], 'fallback priority reaches ep3 while ep1/ep2 keep higher-priority tracks');
});

test('selectProfileTracks selects nothing when no track matches or priority is empty', () => {
  const files = [{ tracks: [{ id: 'x', translatable: true, language: { code: 'FR' } }] }];
  const noMatch = selectProfileTracks(files, ['JA'], (track) => track.language?.code ?? null);
  assert.equal(noMatch.active, true);
  assert.equal(noMatch.matchedFiles, 0);
  assert.equal(noMatch.selected.size, 0);
  const inactive = selectProfileTracks(files, [], (track) => track.language?.code ?? null);
  assert.equal(inactive.active, false);
  assert.equal(inactive.selected.size, 0);
});

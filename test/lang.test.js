'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const lang = require('../src/core/lang');

test('subtitle language tags map to language codes', () => {
  assert.equal(lang.fromTag('eng').code, 'EN');
  assert.equal(lang.fromTag('fre').code, 'FR');
  assert.equal(lang.fromTag('ger').code, 'DE');
  assert.equal(lang.fromTag('pol').code, 'PL');
  assert.equal(lang.fromTag('chi').code, 'ZH');
  assert.equal(lang.fromTag('ind').code, 'ID');
  assert.equal(lang.fromTag('por').code, 'PT');
  assert.equal(lang.fromTag('rus').code, 'RU');
  assert.equal(lang.fromTag('jpn').code, 'JA');
  assert.equal(lang.fromTag('pt-BR').code, 'PT-BR');
  assert.equal(lang.fromTag('zh-TW').code, 'ZH-HANT');
  assert.equal(lang.fromTag('en-GB').code, 'EN-GB');
});

test('tags outside the base map are reported as unsupported without extended mode', () => {
  assert.equal(lang.fromTag('tha').code, null);
  assert.equal(lang.fromTag('vie').code, null);
  assert.equal(lang.fromTag('tha').tag, 'tha');
});

test('the extended table maps those tags for local models', () => {
  assert.equal(lang.fromTag('tha', { extended: true }).code, 'TH');
  assert.equal(lang.fromTag('vie', { extended: true }).code, 'VI');
  assert.equal(lang.fromTag('hrv', { extended: true }).code, 'HR');
  assert.equal(lang.fromTag('nno', { extended: true }).code, 'NN');
  assert.equal(lang.fromTag('zzz', { extended: true }), null);
  assert.ok(lang.LM_TARGETS.some((entry) => entry.code === 'TH'), 'local target list offers Thai');
  assert.ok(!lang.BASE_TARGETS.some((entry) => entry.code === 'TH'), 'base list does not');
  assert.equal(lang.languageName('SR'), 'Serbian');
});

test('missing or meaningless tags yield no language', () => {
  assert.equal(lang.fromTag(null), null);
  assert.equal(lang.fromTag('und'), null);
  assert.equal(lang.fromTag(''), null);
  assert.equal(lang.fromTag('zzz'), null);
});

test('stream titles resolve Chinese variants', () => {
  assert.equal(lang.variantFromTitle('Simplified'), 'ZH-HANS');
  assert.equal(lang.variantFromTitle('Traditional'), 'ZH-HANT');
  assert.equal(lang.variantFromTitle('Japanese'), null);
});

test('source codes drop regional variants', () => {
  assert.equal(lang.toSourceCode('EN-US'), 'EN');
  assert.equal(lang.toSourceCode('PT-BR'), 'PT');
  assert.equal(lang.toSourceCode('ZH-HANT'), 'ZH');
  assert.equal(lang.toSourceCode('DE'), 'DE');
});

test('source language resolution prefers tag or guess according to mode', () => {
  const guess = { code: 'EN', name: 'English', confidence: 'high' };
  assert.equal(lang.resolveSourceLanguage('tag', 'JA', guess), 'JA');
  assert.equal(lang.resolveSourceLanguage('guess', 'JA', guess), 'EN');
  assert.equal(lang.resolveSourceLanguage('tag', 'en-US', guess), 'EN');
  assert.equal(lang.resolveSourceLanguage('guess', 'JA', { code: null, lmCode: 'TH' }), 'TH');
  assert.equal(lang.resolveSourceLanguage('guess', 'JA', null), 'JA');
  assert.equal(lang.resolveSourceLanguage('tag', null, guess), 'EN');
  assert.equal(lang.resolveSourceLanguage('tag', null, null), null);
  assert.equal(lang.resolveSourceLanguage('guess', null, null), null);
});

test('filename code is the ISO primary subtag', () => {
  assert.equal(lang.filenameCode('EN-US'), 'en');
  assert.equal(lang.filenameCode('ZH-HANS'), 'zh');
  assert.equal(lang.filenameCode(null), 'und');
});

test('Matroska tags use ISO-639-2', () => {
  assert.equal(lang.iso3ForCode('EN'), 'eng');
  assert.equal(lang.iso3ForCode('DE'), 'deu');
  assert.equal(lang.iso3ForCode('PT-BR'), 'por');
  assert.equal(lang.iso3ForCode('ZH-HANT'), 'zho');
  assert.equal(lang.iso3ForCode('TH'), 'tha');
  assert.equal(lang.iso3ForCode('HR'), 'hrv');
});

test('script heuristics identify non-Latin tracks', () => {
  assert.equal(lang.detectLanguage(['今日は天気です']).code, 'JA');
  assert.equal(lang.detectLanguage(['안녕하세요 친구']).code, 'KO');
  assert.equal(lang.detectLanguage(['今天天气很好']).code, 'ZH');
  assert.equal(lang.detectLanguage(['Это очень просто']).code, 'RU');
  assert.equal(lang.detectLanguage(['Και σου λέωsomething']).code, 'EL');
  assert.equal(lang.detectLanguage(['مرحبا كيف حالك']).code, 'AR');
});

test('Thai text is recognized as extended-only but writable in extended mode', () => {
  const guess = lang.detectLanguage(['สวัสดี friends everywhere']);
  assert.equal(guess.code, null);
  assert.equal(guess.name, 'Thai');
  assert.equal(guess.lmCode, 'TH');
});

test('Latin scripts are disambiguated by distinctive words', () => {
  assert.equal(lang.detectLanguage(['und ich bin nicht hier']).code, 'DE');
  assert.equal(lang.detectLanguage(['je ne suis pas là']).code, 'FR');
  assert.equal(lang.detectLanguage(['und ich bin nicht hier und das ist gut']).code, 'DE');
  assert.equal(lang.detectLanguage(['você não está aqui porque isso']).code, 'PT');
  assert.equal(lang.detectLanguage(['jest nie się dobrze']).code, 'PL');
});

test('empty text gives no guess', () => {
  assert.equal(lang.detectLanguage([]), null);
  assert.equal(lang.detectLanguage(['   ']), null);
});

test('BCP-47 tags with multiple subtags and regions normalize correctly', () => {
  assert.equal(lang.fromTag('zh-Hant-TW').code, 'ZH-HANT');
  assert.equal(lang.fromTag('zh-Hans-CN').code, 'ZH-HANS');
  assert.equal(lang.fromTag('zh-MO').code, 'ZH-HANT');
  assert.equal(lang.fromTag('zh-CN').code, 'ZH-HANS');
  assert.equal(lang.fromTag('es-419').code, 'ES');
  assert.equal(lang.fromTag('pt-Latn-BR').code, 'PT-BR');
  assert.equal(lang.fromTag('en-US-x-foo').code, 'EN-US');
  assert.equal(lang.fromTag('engx'), null);
});

test('ISO 639-2 aliases cover deprecated and bibliographic codes', () => {
  assert.equal(lang.fromTag('in').code, 'ID');
  assert.equal(lang.fromTag('ina'), null);
  assert.equal(lang.fromTag('ice', { extended: true }).code, 'IS');
  assert.equal(lang.fromTag('mya', { extended: true }).code, 'MY');
});

test('known unsupported tags are reported even without the extended table', () => {
  assert.equal(lang.fromTag('hin').code, null);
  assert.equal(lang.fromTag('hin').tag, 'hin');
  assert.equal(lang.fromTag('hin', { extended: true }).code, 'HI');
  assert.equal(lang.fromTag('mkd').code, null);
});

test('Georgian script is not mistaken for Burmese', () => {
  assert.equal(lang.detectLanguage(['ქართული ენა']), null);
  assert.equal(lang.detectLanguage(['မြန်မာစာ']).lmCode, 'MY');
});

test('word counting handles adjacent repeated words', () => {
  assert.equal(lang.detectLanguage(['nie nie']).confidence, 'high');
});

test('language titles only hint Chinese variants on full words', () => {
  assert.equal(lang.variantFromTitle('Simple English'), null);
  assert.equal(lang.variantFromTitle('Simplified Chinese'), 'ZH-HANS');
  assert.equal(lang.variantFromTitle('zh-Hans'), 'ZH-HANS');
});

test('filenameCode sanitizes separators and illegal characters', () => {
  assert.equal(lang.filenameCode('EN_US'), 'en');
  assert.equal(lang.filenameCode('../../evil'), 'und');
  assert.equal(lang.filenameCode('EN:US'), 'und');
});

test('source codes trim whitespace and unknown iso3 codes fall back safely', () => {
  assert.equal(lang.toSourceCode(' de '), 'DE');
  assert.equal(lang.iso3ForCode(null), 'und');
});

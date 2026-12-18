'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeDetectedLanguage,
  detectSubtitleLanguage,
  sampleLanguageText,
  evaluateLanguageMatch,
  combineVerificationStatuses,
  verificationSummary,
} = require('../src/core/language-check');

test('normalizeDetectedLanguage accepts core, extended-only and LLM result shapes', () => {
  assert.deepEqual(normalizeDetectedLanguage({ code: 'en-us', name: 'English' }), { code: 'EN', name: 'English' });
  assert.deepEqual(
    normalizeDetectedLanguage({ code: null, lmCode: 'TH', name: 'Thai', confidence: 'high' }),
    { code: 'TH', name: 'Thai', confidence: 'high' },
  );
  assert.deepEqual(normalizeDetectedLanguage({ code: 'de', language_name: 'German' }), { code: 'DE', name: 'German' });
  assert.equal(normalizeDetectedLanguage(null), null);
  assert.equal(normalizeDetectedLanguage({ code: '' }), null);
});

test('detectSubtitleLanguage identifies app-level languages used for verification', () => {
  assert.equal(detectSubtitleLanguage(['Are you coming to the club room?', 'Yes, I will be there.']).code, 'EN');
  assert.equal(detectSubtitleLanguage(['Привет, как дела?', 'Все хорошо, спасибо.']).code, 'RU');
  assert.equal(detectSubtitleLanguage([]), null);
});

test('sampleLanguageText keeps unique lines within limits', () => {
  const lines = ['Hello', 'Hello', '  World  ', 'Three', 'Four'];
  assert.deepEqual(sampleLanguageText(lines, { maxLines: 3, maxChars: 100 }), ['Hello', 'World', 'Three']);
  assert.deepEqual(sampleLanguageText(['abcdef', 'ghijkl'], { maxChars: 8 }), ['abcdef']);
});

test('evaluateLanguageMatch compares app detection against the expected target', () => {
  const verified = evaluateLanguageMatch({
    expectedLang: 'RU',
    appDetected: { code: 'RU', name: 'Russian' },
  });
  assert.equal(verified.status, 'verified');
  assert.equal(verified.detectedBy, 'app');
  assert.equal(verified.detected.by, 'app');

  const mismatch = evaluateLanguageMatch({
    expectedLang: 'RU',
    appDetected: { code: 'EN', name: 'English' },
  });
  assert.equal(mismatch.status, 'mismatch');
  assert.equal(mismatch.detected.code, 'EN');

  const unknown = evaluateLanguageMatch({ expectedLang: 'RU', appDetected: null });
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.detected, null);
});

test('evaluateLanguageMatch validates LLM answers with app detection and supports fallback', () => {
  const llmVerified = evaluateLanguageMatch({
    expectedLang: 'RU',
    appDetected: { code: 'RU', name: 'Russian' },
    llmAttempted: true,
    llmDetected: { code: 'RU', name: 'Russian' },
  });
  assert.equal(llmVerified.status, 'verified');
  assert.equal(llmVerified.detectedBy, 'llm');

  const llmWrong = evaluateLanguageMatch({
    expectedLang: 'RU',
    appDetected: { code: 'EN', name: 'English' },
    llmAttempted: true,
    llmDetected: { code: 'EN', name: 'English' },
  });
  assert.equal(llmWrong.status, 'mismatch');
  assert.equal(llmWrong.detectedBy, 'llm');

  const crossCheck = evaluateLanguageMatch({
    expectedLang: 'RU',
    appDetected: { code: 'EN', name: 'English' },
    llmAttempted: true,
    llmDetected: { code: 'RU', name: 'Russian' },
  });
  assert.equal(crossCheck.status, 'ambiguous', 'app detection catches an LLM answer that contradicts the text');
  assert.equal(crossCheck.disagreement, true);
  assert.equal(crossCheck.detectedBy, 'llm');

  const fallback = evaluateLanguageMatch({
    expectedLang: 'RU',
    appDetected: { code: 'RU', name: 'Russian' },
    llmAttempted: true,
    llmDetected: null,
  });
  assert.equal(fallback.status, 'verified');
  assert.equal(fallback.detectedBy, 'app');
  assert.equal(fallback.llmFailed, true);
});

test('verification status combines worst track result and builds readable summaries', () => {
  assert.equal(combineVerificationStatuses(['verified', 'verified']), 'verified');
  assert.equal(combineVerificationStatuses(['verified', 'mismatch']), 'mismatch');
  assert.equal(combineVerificationStatuses(['verified', 'ambiguous']), 'ambiguous');
  assert.equal(combineVerificationStatuses([]), 'unknown');

  const mismatchSummary = verificationSummary('mismatch', 'RU', [{
    trackId: 't1',
    trackLabel: 'RU — sidecar video.ru.srt',
    status: 'mismatch',
    detected: { code: 'EN', name: 'English', by: 'app' },
    detectedBy: 'app',
  }]);
  assert.match(mismatchSummary, /expected Russian \(RU\), detected English \(EN\) by app detection/);
  assert.match(mismatchSummary, /video\.ru\.srt/);

  const ambiguousSummary = verificationSummary('ambiguous', 'RU', [{
    trackId: 't1',
    trackLabel: 'RU — sidecar video.ru.srt',
    status: 'ambiguous',
    detected: { code: 'RU', name: 'Russian', by: 'llm' },
    detectedBy: 'llm',
    llmDetected: { code: 'RU', name: 'Russian' },
    appDetected: { code: 'EN', name: 'English' },
  }]);
  assert.match(ambiguousSummary, /LLM reports Russian \(RU\), app detection suggests English \(EN\)/);

  const verifiedSummary = verificationSummary('verified', 'RU', [{
    trackId: 't1',
    trackLabel: 'RU — sidecar video.ru.srt',
    status: 'verified',
    detected: { code: 'RU', name: 'Russian', by: 'llm' },
    detectedBy: 'llm',
  }]);
  assert.match(verifiedSummary, /Target subtitle verified: Russian \(RU\) by LLM/);
});

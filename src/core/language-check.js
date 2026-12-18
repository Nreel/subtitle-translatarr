'use strict';

/**
 * Helpers shared by source-language reporting and target-subtitle language
 * verification: normalize detected languages, sample lines, compare an
 * expected profile language against app/LLM detections, and build summaries.
 */

const { detectLanguage, toSourceCode, languageName } = require('./lang');
const { languageProfileKey } = require('./language-profile');

/** Bump when app-level detection eligibility/algorithm changes; stale non-verified results requeue. */
const VERIFICATION_DETECTOR_VERSION = 2;

/** Normalize an app guess or LLM answer to `{ code, name, confidence? }`. */
function normalizeDetectedLanguage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value.code || value.lmCode || value.language || null;
  if (!raw) return null;
  const code = toSourceCode(raw);
  if (!code) return null;
  const name = typeof value.name === 'string' && value.name.trim()
    ? value.name.trim()
    : (typeof value.language_name === 'string' && value.language_name.trim()
      ? value.language_name.trim()
      : languageName(code));
  const out = { code, name };
  if (typeof value.confidence === 'string' && value.confidence) out.confidence = value.confidence;
  return out;
}

/** App-level detection for a list of preview/subtitle lines. */
function detectSubtitleLanguage(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  return normalizeDetectedLanguage(detectLanguage(lines));
}

/** Small, unique subtitle sample suitable for an LLM language request. */
function sampleLanguageText(lines, { maxLines = 10, maxChars = 800 } = {}) {
  const out = [];
  const seen = new Set();
  let chars = 0;
  for (const raw of Array.isArray(lines) ? lines : []) {
    const line = String(raw ?? '').trim();
    if (!line) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    if (out.length >= maxLines || chars + line.length > maxChars) break;
    seen.add(key);
    out.push(line);
    chars += line.length;
  }
  return out;
}

/** Human-friendly language label used in verification summaries. */
function formatLanguageLabel(value) {
  if (typeof value === 'string' && value.trim()) {
    const code = toSourceCode(value);
    const name = languageName(code);
    return name && name !== code ? `${name} (${code})` : code;
  }
  const det = normalizeDetectedLanguage(value);
  if (!det) return 'unknown';
  return det.name && det.name !== det.code ? `${det.name} (${det.code})` : (det.code || det.name);
}

/**
 * Compare app and/or LLM detections against the expected target language.
 * LLM answers are cross-checked with app detection when the app has a guess:
 * an LLM answer that claims the expected language while app detection clearly
 * points at another supported language is reported as ambiguous instead of
 * silently verified.
 */
function evaluateLanguageMatch({
  expectedLang,
  appDetected = null,
  llmAttempted = false,
  llmDetected = null,
}) {
  const expectedKey = languageProfileKey(String(expectedLang ?? '').trim());
  const app = normalizeDetectedLanguage(appDetected);
  const llm = normalizeDetectedLanguage(llmDetected);
  const appKey = app ? languageProfileKey(app.code) : null;
  const llmKey = llm ? languageProfileKey(llm.code) : null;

  if (llm) {
    const detected = { ...llm, by: 'llm' };
    if (llmKey !== expectedKey) {
      return {
        status: 'mismatch',
        detected,
        detectedBy: 'llm',
        disagreement: Boolean(app && appKey !== expectedKey),
        llmFailed: false,
      };
    }
    if (app && appKey !== expectedKey) {
      return {
        status: 'ambiguous',
        detected,
        detectedBy: 'llm',
        disagreement: true,
        llmFailed: false,
      };
    }
    return {
      status: 'verified',
      detected,
      detectedBy: 'llm',
      disagreement: false,
      llmFailed: false,
    };
  }

  if (llmAttempted) {
    if (!app) {
      return {
        status: 'unknown',
        detected: null,
        detectedBy: null,
        disagreement: false,
        llmFailed: true,
      };
    }
    return {
      status: appKey === expectedKey ? 'verified' : 'mismatch',
      detected: { ...app, by: 'app' },
      detectedBy: 'app',
      disagreement: false,
      llmFailed: true,
    };
  }

  if (!app) {
    return {
      status: 'unknown',
      detected: null,
      detectedBy: null,
      disagreement: false,
      llmFailed: false,
    };
  }
  return {
    status: appKey === expectedKey ? 'verified' : 'mismatch',
    detected: { ...app, by: 'app' },
    detectedBy: 'app',
    disagreement: false,
    llmFailed: false,
  };
}

/** Overall job status from per-track statuses (worst result wins). */
function combineVerificationStatuses(statuses) {
  const list = Array.isArray(statuses) ? statuses : [];
  if (list.length === 0) return 'unknown';
  if (list.includes('mismatch')) return 'mismatch';
  if (list.includes('ambiguous')) return 'ambiguous';
  if (list.includes('unknown')) return 'unknown';
  return 'verified';
}

function verificationSummary(status, expectedLang, tracks = []) {
  const expected = formatLanguageLabel(expectedLang);
  const list = Array.isArray(tracks) ? tracks : [];
  if (list.length === 0) return 'No target-language subtitle tracks found to verify';
  const suffix = (track) => (track && track.trackLabel ? ` — ${track.trackLabel}` : '');
  const plural = list.length > 1 ? ` (${list.length} tracks)` : '';

  if (status === 'verified') {
    const byLabels = [...new Set(list.map((track) => (track.detectedBy === 'llm' ? 'LLM' : 'app detection')))];
    const by = byLabels.join('/');
    if (list.length === 1) {
      const first = list[0];
      return `Target subtitle verified: ${formatLanguageLabel(first.detected || first.expected || expectedLang)} by ${by}${suffix(first)}`;
    }
    return `Target subtitles verified: ${expected} by ${by}${plural}`;
  }
  if (status === 'mismatch') {
    const bad = list.find((track) => track.status === 'mismatch') || list[0];
    const detected = formatLanguageLabel(bad.detected);
    const by = bad.detectedBy === 'llm' ? 'LLM' : (bad.detectedBy === 'app' ? 'app detection' : 'unknown detector');
    return `Target subtitle language mismatch: expected ${expected}, detected ${detected} by ${by}${suffix(bad)}${list.length > 1 ? ` (${list.length} tracks checked)` : ''}`;
  }
  if (status === 'ambiguous') {
    const bad = list.find((track) => track.status === 'ambiguous') || list[0];
    const llm = formatLanguageLabel(bad.llmDetected || bad.detected);
    const app = formatLanguageLabel(bad.appDetected);
    return `Target subtitle language check ambiguous: LLM reports ${llm}, app detection suggests ${app} (expected ${expected})${suffix(bad)}`;
  }
  const bad = list.find((track) => track.status === 'unknown') || list[0];
  const reason = bad && bad.error ? ` — ${bad.error}` : '';
  return `Target subtitle language could not be verified: expected ${expected}${reason}${suffix(bad)}`;
}

module.exports = {
  VERIFICATION_DETECTOR_VERSION,
  normalizeDetectedLanguage,
  detectSubtitleLanguage,
  sampleLanguageText,
  formatLanguageLabel,
  evaluateLanguageMatch,
  combineVerificationStatuses,
  verificationSummary,
};

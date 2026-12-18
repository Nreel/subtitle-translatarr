// Shared language provenance and target-verification display helpers.

export function formatLanguageLabel(value) {
  if (!value) return 'unknown';
  if (typeof value === 'string') return value;
  const code = value.code || value.lmCode || null;
  const name = value.name || value.language_name || code;
  if (!code) return String(name || 'unknown');
  if (!name || String(name).toUpperCase() === String(code).toUpperCase()) return String(code);
  return `${name} (${code})`;
}

function detectionByLabel(by) {
  if (by === 'llm') return 'LLM';
  if (by === 'app') return 'app';
  if (by === 'track-tag') return 'track tag';
  return 'unknown';
}

/**
 * One-line source language provenance for a translation job history row:
 * picked track, detected language + detector when detection ran, and the
 * language actually sent to the LLM.
 */
export function sourceLanguageSummary(info) {
  if (!info || typeof info !== 'object') return '';
  const track = info.trackLabel
    || (info.trackLanguage
      ? `${formatLanguageLabel(info.trackLanguage)}${info.trackLanguage.tag ? ` [${info.trackLanguage.tag}]` : ''}`
      : 'unknown');
  const parts = [`Source track: ${track}`];
  if (info.detected) {
    parts.push(`detected ${formatLanguageLabel(info.detected)} by ${detectionByLabel(info.detected.by)}`);
  } else if (info.detectionEnabled) {
    parts.push('detection inconclusive');
  }
  if (info.sent) {
    parts.push(`sent to LLM ${formatLanguageLabel(info.sent)} (${detectionByLabel(info.sent.by)})`);
  }
  if (info.llmFailed) parts.push('LLM returned no language; fell back to app detection');
  return parts.join(' · ');
}

export function verificationBadgeMeta(verification) {
  const status = verification && verification.status ? verification.status : 'unknown';
  if (status === 'verified') return { label: 'Target language verified', variant: 'badge-success', status };
  if (status === 'mismatch') return { label: 'Target language mismatch', variant: 'badge-danger', status };
  if (status === 'ambiguous') return { label: 'Target language ambiguous', variant: 'badge-warning', status };
  return { label: 'Target language unverified', variant: 'badge-warning', status };
}

export function verificationSummaryText(verification) {
  if (!verification || typeof verification !== 'object') return '';
  return String(verification.summary || '').trim();
}

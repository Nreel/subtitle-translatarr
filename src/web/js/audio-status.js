// Use the saved connection only. Testing a draft must never change the header.
export function audioStatus(overview) {
  if (!(overview?.languageProfile?.audioSpeakers || overview?.languageProfile?.japaneseSpeech)) return null;
  const check = overview.audioHealthCheck;
  const health = overview.audioHealth;
  if (!check?.configured) return { label: 'Audio setup needed', dot: 'warn', detail: 'Set the service URL in Settings → Audio analysis.' };
  if (check.checking) return { label: 'Checking audio', dot: 'unknown', detail: 'Checking pyannote availability.' };
  if (!check.automatic) return { label: 'Audio checks off', dot: 'unknown', detail: 'Test the connection in Settings → Audio analysis.' };
  if (!health) return { label: 'Audio pending', dot: 'unknown', detail: 'Waiting for the first audio check.' };
  if (!health.ok) return { label: 'Audio offline', dot: 'bad', detail: health.error || 'Cannot reach pyannote.' };
  const device = health.detail === 'cuda' ? 'GPU' : health.detail === 'cpu' ? 'CPU' : '';
  return { label: 'Audio online' + (device ? ' · ' + device : ''), dot: 'ok', detail: 'pyannote is available.' };
}

export function audioRetry(overview) {
  if (!(overview?.languageProfile?.audioSpeakers || overview?.languageProfile?.japaneseSpeech) || overview.languageProfile.audioOffline !== 'wait') return null;
  const waiting = (overview.activeJobs || []).filter((j) => j.state === 'queued' && Number.isFinite(j.audioRetryAt));
  if (!waiting.length) return null;
  return { count: waiting.length, at: Math.min(...waiting.map((j) => j.audioRetryAt)) };
}

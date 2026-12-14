'use strict';

const { normalizeArrUrl } = require('./arr-sync');

const DEFAULT_TIMEOUT_MS = 8000;

function bazarrErrorDetail(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    return String(parsed?.message || parsed?.error || parsed?.detail || raw).slice(0, 200);
  } catch {
    return raw.slice(0, 200);
  }
}

/**
 * Minimal authenticated Bazarr API request. Bazarr accepts its API key (from
 * Bazarr Settings → General → Security → API Key) via the X-API-KEY header.
 */
async function bazarrFetch(connection, pathname, {
  method = 'GET',
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal,
} = {}) {
  const base = normalizeArrUrl(connection?.url);
  if (!base) throw new Error('Bazarr URL is not configured');
  const apiKey = typeof connection?.apiKey === 'string' ? connection.apiKey.trim() : '';
  if (!apiKey) throw new Error('Bazarr API key is not configured');
  if (typeof fetchImpl !== 'function') throw new Error('fetch is not available');

  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason ?? 'cancelled');
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason ?? 'cancelled');
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error('request timed out')), timeoutMs);
  try {
    const response = await fetchImpl(`${base}${pathname}`, {
      method,
      headers: {
        'X-API-KEY': apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      const detail = bazarrErrorDetail(text);
      throw new Error(`Bazarr API returned ${response.status}${detail ? `: ${detail}` : ''}`);
    }
    return text;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(signal?.aborted ? 'cancelled' : 'request timed out');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/** Verify Bazarr URL + API key without changing any Bazarr data. */
async function testBazarrConnection(connection, options = {}) {
  try {
    const text = await bazarrFetch(connection, '/api/series?start=0&length=1', options);
    let total = null;
    try {
      const parsed = JSON.parse(text);
      if (Number.isFinite(parsed?.total)) total = parsed.total;
    } catch {
      // A successful 2xx response is enough even without a JSON counter.
    }
    return { ok: true, total, error: null };
  } catch (error) {
    return { ok: false, total: null, error: error?.message || String(error) };
  }
}

/**
 * Ask Bazarr to rescan disk for the title that owns a newly written subtitle.
 * Uses Bazarr's documented PATCH /api/series|movies?action=scan-disk endpoint.
 */
async function requestBazarrScan(title, connection, options = {}) {
  if (!connection || (!connection.url && !connection.apiKey)) {
    return { ok: false, skipped: true, reason: 'Bazarr API connection is not configured' };
  }
  if (!title || (title.source !== 'sonarr' && title.source !== 'radarr')) {
    return { ok: false, skipped: true, reason: 'title source is not Sonarr or Radarr' };
  }
  const rawId = title.arrId;
  const arrId = typeof rawId === 'number' ? rawId : Number(rawId);
  if (!Number.isInteger(arrId) || arrId <= 0) {
    return { ok: false, skipped: true, reason: 'title has no numeric Sonarr/Radarr id' };
  }
  const route = title.source === 'sonarr' ? 'series' : 'movies';
  const idParam = title.source === 'sonarr' ? 'seriesid' : 'radarrid';
  await bazarrFetch(
    connection,
    `/api/${route}?${idParam}=${encodeURIComponent(arrId)}&action=scan-disk`,
    { ...options, method: 'PATCH' },
  );
  return { ok: true };
}

module.exports = {
  bazarrFetch,
  testBazarrConnection,
  requestBazarrScan,
  DEFAULT_TIMEOUT_MS,
};

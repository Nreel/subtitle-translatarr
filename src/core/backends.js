'use strict';

/**
 * OpenAI-compatible backend configuration, probing and priority pool.
 *
 * Backends are tried in their configured order. Health is cached for a short
 * TTL, runtime failures cool a backend down, and any config change changes the
 * fingerprint so the next resolve re-probes it.
 */

const { OpenAIClient, normalizeOpenAIBaseUrl } = require('./openai');
const { OpenAICompatibleClient, normalizeReasoning, CONTEXT_MODES } = require('./openai-compatible');

const BACKEND_FIELDS = [
  'id',
  'name',
  'baseUrl',
  'apiKey',
  'model',
  'enabled',
  'contextMode',
  'historyLines',
  'temperature',
  'topP',
  'topK',
  'presencePenalty',
  'frequencyPenalty',
  'seed',
  'extraJson',
  'systemPrompt',
  'contextSystemPrompt',
  'reasoning',
  'contextTokens',
  'maxLines',
  'contextSettings',
];

function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

function clampNumber(value, min, max, fallback = null) {
  const number = toNumber(value);
  if (number === null) return fallback;
  return Math.min(max, Math.max(min, number));
}

function clampInt(value, min, max, fallback) {
  const number = toNumber(value);
  if (number === null) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function clampNullableInt(value, min, max) {
  const number = toNumber(value);
  if (number === null) return null;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function clampNullableNumber(value, min, max) {
  const number = toNumber(value);
  if (number === null) return null;
  return Math.min(max, Math.max(min, number));
}

function trimmedString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizePromptTemplate(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').trim().slice(0, 12000);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Independent context/glossary sampling settings stored per backend. */
function normalizeBackendContextSettings(value) {
  if (!isPlainObject(value)) return null;
  return {
    temperature: clampNullableNumber(value.temperature, 0, 1),
    topP: clampNullableNumber(value.topP, 0, 1),
    topK: clampNullableInt(value.topK, 0, 1000),
    presencePenalty: clampNullableNumber(value.presencePenalty, -2, 2),
    frequencyPenalty: clampNullableNumber(value.frequencyPenalty, -2, 2),
    seed: clampNullableInt(value.seed, 0, 2147483647),
    extraJson: typeof value.extraJson === 'string' ? value.extraJson.trim().slice(0, 4000) : '',
    reasoning: normalizeReasoning(value.reasoning),
  };
}

function normalizeBackend(value, index = 0, { existing } = {}) {
  const source = value && typeof value === 'object' ? value : {};
  const hasApiKey = Object.prototype.hasOwnProperty.call(source, 'apiKey');

  let apiKey = '';
  if (hasApiKey) {
    apiKey = typeof source.apiKey === 'string' ? source.apiKey.trim() : '';
  } else if (existing && typeof existing === 'object') {
    apiKey = typeof existing.apiKey === 'string' ? existing.apiKey.trim() : '';
  }

  const extra = typeof source.extraJson === 'string' ? source.extraJson.trim().slice(0, 4000) : '';
  const contextSource = Object.prototype.hasOwnProperty.call(source, 'contextSettings')
    ? source.contextSettings
    : (existing && typeof existing === 'object' ? existing.contextSettings : null);

  return {
    id: trimmedString(source.id) || `backend-${index + 1}`,
    name: trimmedString(source.name) || `Backend ${index + 1}`,
    baseUrl: normalizeOpenAIBaseUrl(source.baseUrl),
    apiKey,
    model: trimmedString(source.model) || null,
    enabled: typeof source.enabled === 'boolean' ? source.enabled : true,
    contextMode: CONTEXT_MODES.includes(source.contextMode) ? source.contextMode : 'system',
    historyLines: clampInt(source.historyLines, 2, 60, 12),
    temperature: clampNullableNumber(source.temperature, 0, 1),
    topP: clampNullableNumber(source.topP, 0, 1),
    topK: clampNullableInt(source.topK, 0, 1000),
    presencePenalty: clampNullableNumber(source.presencePenalty, -2, 2),
    frequencyPenalty: clampNullableNumber(source.frequencyPenalty, -2, 2),
    seed: clampNullableInt(source.seed, 0, 2147483647),
    extraJson: extra,
    systemPrompt: normalizePromptTemplate(source.systemPrompt),
    contextSystemPrompt: normalizePromptTemplate(source.contextSystemPrompt),
    reasoning: normalizeReasoning(source.reasoning),
    contextTokens: clampNullableInt(source.contextTokens, 1024, 1_000_000),
    maxLines: clampInt(source.maxLines, 1, 50, 12),
    contextSettings: normalizeBackendContextSettings(contextSource),
  };
}

function normalizeBackends(value, { existing = [] } = {}) {
  if (!Array.isArray(value)) return [];
  const existingById = new Map();
  if (Array.isArray(existing)) {
    for (const entry of existing) {
      if (entry && typeof entry === 'object' && typeof entry.id === 'string' && entry.id.trim()) {
        existingById.set(entry.id.trim(), entry);
      }
    }
  }

  const usedIds = new Set();
  const result = [];
  value.forEach((raw, index) => {
    const rawId = raw && typeof raw === 'object' ? trimmedString(raw.id) : '';
    const candidateId = rawId || `backend-${index + 1}`;
    const backend = normalizeBackend(raw, index, { existing: existingById.get(candidateId) });
    if (usedIds.has(backend.id)) {
      const base = backend.id;
      let suffix = 2;
      while (usedIds.has(`${base}-${suffix}`)) suffix += 1;
      backend.id = `${base}-${suffix}`;
    }
    usedIds.add(backend.id);
    result.push(backend);
  });
  return result;
}

function publicBackend(backend) {
  const source = backend && typeof backend === 'object' ? backend : {};
  const result = {};
  for (const field of BACKEND_FIELDS) {
    if (field === 'apiKey') result.hasApiKey = Boolean(source.apiKey);
    else result[field] = source[field];
  }
  return result;
}

function publicBackends(list) {
  return Array.isArray(list) ? list.map(publicBackend) : [];
}

function buildClient(backend, { forContext = false, contextSettings = {}, model = null, fetchImpl, timeout } = {}) {
  const source = backend && typeof backend === 'object' ? backend : {};
  const settings = contextSettings && typeof contextSettings === 'object' ? contextSettings : {};
  const useContext = forContext;

  const options = {
    baseUrl: source.baseUrl,
    apiKey: source.apiKey || '',
    model: model || source.model || null,
    contextMode: source.contextMode,
    historyLines: source.historyLines,
    temperature: useContext ? settings.temperature ?? null : source.temperature ?? null,
    topP: useContext ? settings.topP ?? null : source.topP ?? null,
    topK: useContext ? settings.topK ?? null : source.topK ?? null,
    presencePenalty: useContext ? settings.presencePenalty ?? null : source.presencePenalty ?? null,
    frequencyPenalty: useContext ? settings.frequencyPenalty ?? null : source.frequencyPenalty ?? null,
    seed: useContext ? settings.seed ?? null : source.seed ?? null,
    extraJson: useContext ? (typeof settings.extraJson === 'string' ? settings.extraJson : '') : source.extraJson || '',
    systemPrompt: source.systemPrompt || '',
    contextSystemPrompt: source.contextSystemPrompt || '',
    reasoning: useContext ? normalizeReasoning(settings.reasoning) : normalizeReasoning(source.reasoning),
    contextLength: source.contextTokens ?? null,
    maxLines: source.maxLines,
    label: source.name,
    sequential: true,
  };

  if (typeof fetchImpl === 'function') options.fetch = fetchImpl;
  if (Number.isFinite(timeout)) options.timeout = timeout;

  return new OpenAIClient(options);
}

function normalizeModelEntries(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return list.filter((entry) => entry && typeof entry.id === 'string' && entry.id.trim());
}

async function probeBackend(backend, { fetchImpl, signal, timeoutMs = 8000, clientFactory } = {}) {
  const source = backend && typeof backend === 'object' ? backend : {};
  const backendId = source.id ?? null;
  const name = source.name ?? '';
  const baseUrl = source.baseUrl ? normalizeOpenAIBaseUrl(source.baseUrl) : null;
  const startedAt = Date.now();

  const result = (fields) => ({
    ok: false,
    backendId,
    name,
    baseUrl,
    model: null,
    models: [],
    error: null,
    latencyMs: Date.now() - startedAt,
    unreachable: false,
    ...fields,
  });

  if (signal?.aborted) {
    return result({ error: 'cancelled', unreachable: true });
  }

  try {
    const client = typeof clientFactory === 'function'
      ? clientFactory(source)
      : buildClient(source, { fetchImpl, timeout: timeoutMs });
    const listing = await client.listModels({ signal, timeout: timeoutMs });
    const models = normalizeModelEntries(listing?.models);
    const configured = typeof source.model === 'string' && source.model.trim() ? source.model.trim() : null;
    let model = configured;
    if (!model) {
      const picked = OpenAICompatibleClient.pickModel(models, null);
      model = picked?.id ?? null;
    }
    if (!model) {
      return result({
        models,
        error: 'No chat model available on backend',
        latencyMs: Date.now() - startedAt,
      });
    }
    return result({
      ok: true,
      model,
      models,
      latencyMs: Date.now() - startedAt,
      unreachable: false,
    });
  } catch (error) {
    const cancelled = Boolean(signal?.aborted) || error?.message === 'cancelled';
    const message = cancelled ? 'cancelled' : (error?.message || String(error));
    return result({
      error: message,
      unreachable: Boolean(error && (error.retryable === true || error.status == null)),
      latencyMs: Date.now() - startedAt,
    });
  }
}

function fingerprintFor(backend) {
  return JSON.stringify([
    backend.baseUrl,
    backend.apiKey,
    backend.model,
    backend.contextMode,
    backend.historyLines,
    backend.temperature,
    backend.topP,
    backend.topK,
    backend.presencePenalty,
    backend.frequencyPenalty,
    backend.seed,
    backend.extraJson,
    backend.systemPrompt,
    backend.contextSystemPrompt,
    backend.reasoning,
    backend.contextTokens,
    backend.maxLines,
    backend.contextSettings,
    backend.enabled,
  ]);
}

function emptyState(lastUsedAt = null) {
  return {
    fingerprint: null,
    probeAt: 0,
    healthy: null,
    model: null,
    models: [],
    error: null,
    unreachable: false,
    cooldownUntil: 0,
    lastUsedAt,
  };
}

class BackendPool {
  constructor({
    getBackends,
    getContextSettings = () => ({}),
    fetchImpl,
    probeTimeoutMs = 8000,
    healthTtlMs = 10000,
    cooldownMs = 15000,
    now = () => Date.now(),
    probe = probeBackend,
  } = {}) {
    this.getBackends = typeof getBackends === 'function' ? getBackends : () => [];
    this.getContextSettings = typeof getContextSettings === 'function' ? getContextSettings : () => ({});
    this.fetchImpl = fetchImpl;
    this.probeTimeoutMs = probeTimeoutMs;
    this.healthTtlMs = healthTtlMs;
    this.cooldownMs = cooldownMs;
    this.now = now;
    this.probe = probe;
    this.states = new Map();
    this.healthCycle = null;
    this.healthInFlight = new Map();
  }

  fingerprintForId(backendId) {
    const list = this.getBackends();
    const backends = Array.isArray(list) ? list : [];
    const backend = backends.find((entry) => entry && entry.id === backendId);
    return backend ? fingerprintFor(backend) : null;
  }

  stateFor(backend, fingerprint) {
    const previous = this.states.get(backend.id);
    if (!previous) {
      const state = emptyState();
      state.fingerprint = fingerprint;
      this.states.set(backend.id, state);
      return state;
    }
    if (previous.fingerprint === null) {
      previous.fingerprint = fingerprint;
      return previous;
    }
    if (previous.fingerprint !== fingerprint) {
      const state = emptyState(previous.lastUsedAt);
      state.fingerprint = fingerprint;
      this.states.set(backend.id, state);
      return state;
    }
    return previous;
  }

  contextSettingsFor(backend) {
    if (backend && isPlainObject(backend.contextSettings)) return backend.contextSettings;
    const settings = this.getContextSettings(backend);
    return settings && typeof settings === 'object' ? settings : {};
  }

  async resolve({ forContext = false, signal, force = false } = {}) {
    const list = this.getBackends();
    const backends = Array.isArray(list) ? list : [];
    const errors = [];

    for (const backend of backends) {
      if (!backend || backend.enabled === false) continue;
      const fingerprint = fingerprintFor(backend);
      const state = this.stateFor(backend, fingerprint);
      const currentTime = this.now();

      if (!force && state.cooldownUntil > currentTime) continue;

      if (
        !force &&
        state.healthy === true &&
        state.probeAt > 0 &&
        state.fingerprint === fingerprint &&
        currentTime - state.probeAt < this.healthTtlMs
      ) {
        return {
          ok: true,
          backend,
          model: state.model,
          models: state.models,
          client: buildClient(backend, {
            forContext,
            contextSettings: this.contextSettingsFor(backend),
            model: state.model,
          }),
          fromCache: true,
        };
      }

      let result;
      try {
        result = await this.probe(backend, {
          fetchImpl: this.fetchImpl,
          signal,
          timeoutMs: this.probeTimeoutMs,
        });
      } catch (error) {
        result = {
          ok: false,
          error: error?.message || String(error),
          unreachable: Boolean(error && (error.retryable === true || error.status == null)),
          models: [],
          model: null,
        };
      }

      const checkedAt = this.now();
      if (result && result.ok) {
        state.probeAt = checkedAt;
        state.healthy = true;
        state.model = result.model ?? null;
        state.models = Array.isArray(result.models) ? result.models : [];
        state.error = null;
        state.unreachable = false;
        state.cooldownUntil = 0;
        return {
          ok: true,
          backend,
          model: state.model,
          models: state.models,
          client: buildClient(backend, {
            forContext,
            contextSettings: this.contextSettingsFor(backend),
            model: state.model,
          }),
          fromCache: false,
        };
      }

      const cancelled = Boolean(signal?.aborted);
      const message = cancelled
        ? 'cancelled'
        : (result?.error || 'Probe failed');
      state.probeAt = checkedAt;
      state.healthy = false;
      state.model = null;
      state.models = Array.isArray(result?.models) ? result.models : [];
      state.error = message;
      state.unreachable = Boolean(result?.unreachable);
      errors.push({ backendId: backend.id, name: backend.name, error: message });

      if (cancelled) {
        return { ok: false, errors, cancelled: true };
      }
    }

    return { ok: false, errors };
  }

  markFailure(backendId, error) {
    const state = this.states.get(backendId) || emptyState();
    if (!this.states.has(backendId)) this.states.set(backendId, state);
    if (state.fingerprint === null) state.fingerprint = this.fingerprintForId(backendId);
    const message = error && typeof error === 'object' && 'message' in error
      ? String(error.message)
      : String(error ?? '');
    state.cooldownUntil = this.now() + this.cooldownMs;
    state.healthy = false;
    state.error = message;
    state.probeAt = 0;
  }

  markSuccess(backendId) {
    const state = this.states.get(backendId) || emptyState();
    if (!this.states.has(backendId)) this.states.set(backendId, state);
    if (state.fingerprint === null) state.fingerprint = this.fingerprintForId(backendId);
    state.cooldownUntil = 0;
    state.healthy = true;
    state.error = null;
    state.lastUsedAt = new Date(this.now()).toISOString();
  }

  invalidate() {
    for (const state of this.states.values()) {
      state.probeAt = 0;
      state.cooldownUntil = 0;
      state.healthy = null;
      state.error = null;
      state.unreachable = false;
    }
  }

  describe() {
    const list = this.getBackends();
    const backends = Array.isArray(list) ? list : [];
    return backends.map((backend) => {
      const fingerprint = fingerprintFor(backend);
      const state = this.states.get(backend.id);
      const current = state && state.fingerprint === fingerprint ? state : null;
      return {
        id: backend.id,
        name: backend.name,
        enabled: backend.enabled,
        baseUrl: backend.baseUrl,
        model: current?.model || backend.model || null,
        health: {
          ok: current && typeof current.healthy === 'boolean' ? current.healthy : null,
          error: current?.error ?? null,
          checkedAt: current && current.probeAt > 0 ? new Date(current.probeAt).toISOString() : null,
          cooldownUntil: current && current.cooldownUntil > 0 ? new Date(current.cooldownUntil).toISOString() : null,
          lastUsedAt: current?.lastUsedAt ?? null,
        },
      };
    });
  }

  async test(backend, { signal } = {}) {
    return this.probe(backend, {
      fetchImpl: this.fetchImpl,
      signal,
      timeoutMs: this.probeTimeoutMs,
    });
  }

  async probeHealthState(backend, { signal } = {}) {
    if (!backend || backend.enabled === false) return null;
    const backendId = backend.id;
    const existing = this.healthInFlight.get(backendId);
    if (existing) return existing;
    const fingerprint = fingerprintFor(backend);
    const state = this.stateFor(backend, fingerprint);
    const startedAt = this.now();
    let promise;
    promise = (async () => {
      let result;
      try {
        result = await this.probe(backend, {
          fetchImpl: this.fetchImpl,
          signal,
          timeoutMs: this.probeTimeoutMs,
        });
      } catch (error) {
        result = {
          ok: false,
          error: error?.message || String(error),
          unreachable: Boolean(error && (error.retryable === true || error.status == null)),
          models: [],
          model: null,
        };
      }
      const checkedAt = this.now();
      if (result && result.ok) {
        state.probeAt = checkedAt;
        state.healthy = true;
        state.model = result.model ?? null;
        state.models = Array.isArray(result.models) ? result.models : [];
        state.error = null;
        state.unreachable = false;
        state.cooldownUntil = 0;
      } else {
        state.probeAt = checkedAt;
        state.healthy = false;
        state.model = null;
        state.models = Array.isArray(result?.models) ? result.models : [];
        state.error = signal?.aborted ? 'cancelled' : (result?.error || 'Probe failed');
        state.unreachable = Boolean(result?.unreachable);
      }
      return {
        backendId,
        name: backend.name,
        ok: Boolean(result?.ok),
        error: state.error,
        model: state.model,
        latencyMs: Number.isFinite(result?.latencyMs)
          ? result.latencyMs
          : Math.max(0, checkedAt - startedAt),
        checkedAt: checkedAt > 0 ? new Date(checkedAt).toISOString() : null,
      };
    })().finally(() => {
      if (this.healthInFlight.get(backendId) === promise) this.healthInFlight.delete(backendId);
    });
    this.healthInFlight.set(backendId, promise);
    return promise;
  }

  async refreshHealth({ signal, gapMs = 100 } = {}) {
    if (this.healthCycle) return this.healthCycle;
    let cycle;
    cycle = (async () => {
      const list = this.getBackends().filter((backend) => backend && backend.enabled !== false);
      const results = [];
      for (let index = 0; index < list.length; index += 1) {
        if (signal?.aborted) break;
        const result = await this.probeHealthState(list[index], { signal });
        if (result) results.push(result);
        if (index < list.length - 1 && gapMs > 0 && !signal?.aborted) {
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, gapMs);
            if (typeof timer.unref === 'function') timer.unref();
          });
        }
      }
      return results;
    })().finally(() => {
      if (this.healthCycle === cycle) this.healthCycle = null;
    });
    this.healthCycle = cycle;
    return cycle;
  }
}

module.exports = {
  normalizeBackend,
  normalizeBackends,
  publicBackend,
  publicBackends,
  buildClient,
  probeBackend,
  BackendPool,
};

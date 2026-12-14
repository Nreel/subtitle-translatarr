'use strict';

const DEFAULT_INTERVAL_SECONDS = 300;
const MIN_INTERVAL_SECONDS = 60;
const MAX_INTERVAL_SECONDS = 86400;
const MAX_BACKOFF_MS = 24 * 60 * 60 * 1000;
const MANUAL_COOLDOWN_MS = 5000;
const INTER_TARGET_DELAY_MS = 150;

function normalizeIntervalSeconds(value, fallback = DEFAULT_INTERVAL_SECONDS) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  if (number <= 0) return 0;
  return Math.max(MIN_INTERVAL_SECONDS, Math.min(MAX_INTERVAL_SECONDS, Math.round(number)));
}

function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

/**
 * Shared availability monitor for external sources (metadata providers and Arr
 * connections). Safety guards:
 * - single-flight per target (no overlapping probes for the same target)
 * - sequential target probes with a small gap between targets
 * - minimum interval clamp (60s), 0 disables background checks
 * - jitter on scheduled checks/delays to avoid synchronized bursts
 * - exponential failure backoff (up to 24h)
 * - manual Test cooldown per target (5s) to prevent button-spam
 */
class AvailabilityMonitor {
  constructor({
    name = 'availability',
    getTargets,
    getIntervalSeconds,
    probeTarget,
    logger = console,
    now = () => Date.now(),
    random = Math.random,
    manualCooldownMs = MANUAL_COOLDOWN_MS,
    interTargetDelayMs = INTER_TARGET_DELAY_MS,
  }) {
    this.name = name;
    this.getTargets = typeof getTargets === 'function' ? getTargets : () => [];
    this.getIntervalSeconds = typeof getIntervalSeconds === 'function'
      ? getIntervalSeconds
      : () => DEFAULT_INTERVAL_SECONDS;
    this.probeTarget = probeTarget;
    this.logger = logger || {};
    this.now = now;
    this.random = random;
    this.manualCooldownMs = manualCooldownMs;
    this.interTargetDelayMs = interTargetDelayMs;
    this.health = new Map();
    this.inFlight = new Map();
    this.manualAt = new Map();
    this.timer = null;
    this.running = false;
    this.started = false;
    this.closed = false;
  }

  targets() {
    const list = this.getTargets();
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && id) : [];
  }

  intervalSeconds() {
    return normalizeIntervalSeconds(this.getIntervalSeconds(), DEFAULT_INTERVAL_SECONDS);
  }

  intervalMs() {
    return this.intervalSeconds() * 1000;
  }

  view() {
    const out = {};
    const targets = new Set([...this.targets(), ...this.health.keys()]);
    for (const target of targets) {
      const entry = this.health.get(target);
      out[target] = entry ? {
        ok: Boolean(entry.ok),
        error: entry.error ?? null,
        latencyMs: Number.isFinite(entry.latencyMs) ? entry.latencyMs : null,
        checkedAt: entry.checkedAt ?? null,
        failures: Number.isFinite(entry.failures) ? entry.failures : 0,
        nextCheckAt: entry.nextCheckAt ?? null,
        detail: entry.detail ?? null,
      } : null;
    }
    return out;
  }

  stateFor(target) {
    return this.health.get(target) || null;
  }

  clearTarget(target) {
    this.health.delete(target);
    this.manualAt.delete(target);
  }

  async check(target, { manual = false, override = null } = {}) {
    if (typeof target !== 'string' || !target) throw new Error('availability target is required');
    const existing = this.inFlight.get(target);
    if (existing) return existing;

    const promise = (async () => {
      const startedAt = this.now();
      let result;
      try {
        result = await this.probeTarget(target, { manual, override });
      } catch (error) {
        result = {
          ok: false,
          error: error?.message || String(error),
          latencyMs: Math.max(0, this.now() - startedAt),
          checkedAt: new Date(this.now()).toISOString(),
        };
      }
      if (!result || typeof result !== 'object') {
        result = { ok: false, error: 'empty probe result' };
      }
      const previous = this.health.get(target);
      const failures = result.ok ? 0 : ((previous?.failures ?? 0) + 1);
      const latencyMs = Number.isFinite(result.latencyMs)
        ? result.latencyMs
        : Math.max(0, this.now() - startedAt);
      const checkedAt = result.checkedAt || new Date(this.now()).toISOString();
      const baseMs = this.intervalMs();
      let nextCheckAt = null;
      if (baseMs > 0) {
        const backoffMs = result.ok
          ? baseMs
          : Math.min(MAX_BACKOFF_MS, Math.max(baseMs, 60_000) * (2 ** Math.min(failures, 5)));
        const jitterMs = Math.floor(backoffMs * 0.1 * Math.max(0, Math.min(1, this.random())));
        nextCheckAt = new Date(this.now() + backoffMs + jitterMs).toISOString();
      }
      const entry = {
        ok: Boolean(result.ok),
        error: result.ok ? null : (result.error || 'unavailable'),
        latencyMs,
        checkedAt,
        failures,
        nextCheckAt,
        detail: result.detail ?? null,
      };
      this.health.set(target, entry);
      return { ...entry, target };
    })().finally(() => {
      if (this.inFlight.get(target) === promise) this.inFlight.delete(target);
    });
    this.inFlight.set(target, promise);
    return promise;
  }

  async test(target, override = null) {
    if (typeof target !== 'string' || !target) throw new Error('availability target is required');
    const now = this.now();
    const last = this.manualAt.get(target);
    if (last !== undefined && now - last < this.manualCooldownMs) {
      const cached = this.health.get(target);
      return {
        ...(cached ? { ...cached } : { ok: false, error: 'Please wait before testing again.' }),
        target,
        throttled: true,
        retryAfterMs: Math.max(0, this.manualCooldownMs - (now - last)),
      };
    }
    this.manualAt.set(target, now);
    return this.check(target, { manual: true, override });
  }

  schedule(delayMs = null) {
    this.clearTimer();
    if (this.closed || !this.started) return;
    const base = this.intervalMs();
    if (base <= 0) return;
    const jitter = Math.floor(base * 0.1 * Math.max(0, Math.min(1, this.random())));
    const delay = delayMs === null ? base + jitter : Math.max(0, delayMs);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.runCycle()
        .catch((error) => this.logger.warn?.(`${this.name} availability cycle failed: ${error?.message || error}`))
        .finally(() => { this.schedule(); });
    }, delay);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  start() {
    this.closed = false;
    this.started = true;
    this.schedule();
  }

  stop() {
    this.closed = true;
    this.started = false;
    this.clearTimer();
  }

  refreshNextChecks() {
    const baseMs = this.intervalMs();
    for (const entry of this.health.values()) {
      if (!entry) continue;
      if (baseMs <= 0) {
        entry.nextCheckAt = null;
        continue;
      }
      const failures = Number.isFinite(entry.failures) ? entry.failures : 0;
      const delayMs = entry.ok
        ? baseMs
        : Math.min(MAX_BACKOFF_MS, Math.max(baseMs, 60_000) * (2 ** Math.min(failures, 5)));
      const checked = Date.parse(entry.checkedAt || '');
      entry.nextCheckAt = new Date((Number.isFinite(checked) ? checked : this.now()) + delayMs).toISOString();
    }
  }

  refreshSchedule() {
    this.refreshNextChecks();
    this.restart();
  }

  restart() {
    if (!this.started) return;
    this.schedule();
  }

  async runCycle() {
    if (this.running || this.closed) return;
    this.running = true;
    try {
      const list = this.targets();
      for (let index = 0; index < list.length; index += 1) {
        if (this.closed) break;
        const target = list[index];
        const current = this.health.get(target);
        if (current?.nextCheckAt) {
          const due = Date.parse(current.nextCheckAt);
          if (Number.isFinite(due) && due > this.now()) continue;
        }
        await this.check(target);
        if (index < list.length - 1 && this.interTargetDelayMs > 0 && !this.closed) {
          await sleep(this.interTargetDelayMs);
        }
      }
    } finally {
      this.running = false;
    }
  }
}

module.exports = {
  AvailabilityMonitor,
  normalizeIntervalSeconds,
  DEFAULT_INTERVAL_SECONDS,
  MIN_INTERVAL_SECONDS,
  MAX_INTERVAL_SECONDS,
  MANUAL_COOLDOWN_MS,
};

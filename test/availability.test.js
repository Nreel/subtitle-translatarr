'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { AvailabilityMonitor, normalizeIntervalSeconds } = require('../src/core/availability');

test('normalizeIntervalSeconds defaults, clamps and allows disabling', () => {
  assert.equal(normalizeIntervalSeconds(undefined), 300);
  assert.equal(normalizeIntervalSeconds(''), 300);
  assert.equal(normalizeIntervalSeconds('nope'), 300);
  assert.equal(normalizeIntervalSeconds(-10), 0);
  assert.equal(normalizeIntervalSeconds(0), 0);
  assert.equal(normalizeIntervalSeconds(1), 60);
  assert.equal(normalizeIntervalSeconds(59.9), 60);
  assert.equal(normalizeIntervalSeconds(300.4), 300);
  assert.equal(normalizeIntervalSeconds(999999), 86400);
});

test('check is single-flight per target and records ok health', async () => {
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  let probes = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const monitor = new AvailabilityMonitor({
    getTargets: () => ['alpha'],
    getIntervalSeconds: () => 60,
    now: () => clock,
    random: () => 0,
    probeTarget: async () => {
      probes += 1;
      await gate;
      return { ok: true, latencyMs: 12, checkedAt: new Date(clock).toISOString(), detail: { version: 1 } };
    },
  });
  const first = monitor.check('alpha');
  const second = monitor.check('alpha');
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(probes, 1);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(a.failures, 0);
  assert.equal(a.latencyMs, 12);
  assert.equal(a.nextCheckAt, new Date(clock + 60_000).toISOString());
  assert.deepEqual(monitor.view().alpha, {
    ok: true,
    error: null,
    latencyMs: 12,
    checkedAt: new Date(clock).toISOString(),
    failures: 0,
    nextCheckAt: new Date(clock + 60_000).toISOString(),
    detail: { version: 1 },
  });
});

test('failures back off exponentially and success resets the backoff', async () => {
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  let outcome = false;
  const monitor = new AvailabilityMonitor({
    getTargets: () => ['target'],
    getIntervalSeconds: () => 60,
    now: () => clock,
    random: () => 0,
    probeTarget: async () => ({ ok: outcome, error: outcome ? null : 'down', latencyMs: 1, checkedAt: new Date(clock).toISOString() }),
  });
  let result = await monitor.check('target');
  assert.equal(result.ok, false);
  assert.equal(result.failures, 1);
  assert.equal(Date.parse(result.nextCheckAt), clock + 120_000, 'first failure doubles the base interval');
  result = await monitor.check('target');
  assert.equal(result.failures, 2);
  assert.equal(Date.parse(result.nextCheckAt), clock + 240_000, 'second failure doubles again');

  outcome = true;
  result = await monitor.check('target');
  assert.equal(result.ok, true);
  assert.equal(result.failures, 0);
  assert.equal(Date.parse(result.nextCheckAt), clock + 60_000, 'success resets to base interval');
});

test('manual test is rate-limited per target and recovers after cooldown', async () => {
  let clock = 100_000;
  let probes = 0;
  const monitor = new AvailabilityMonitor({
    getTargets: () => ['target'],
    getIntervalSeconds: () => 60,
    now: () => clock,
    random: () => 0,
    manualCooldownMs: 5000,
    probeTarget: async () => {
      probes += 1;
      return { ok: true, latencyMs: 5, checkedAt: new Date(clock).toISOString() };
    },
  });
  const first = await monitor.test('target');
  assert.equal(first.ok, true);
  assert.equal(first.throttled, undefined);
  clock += 1000;
  const second = await monitor.test('target');
  assert.equal(second.throttled, true);
  assert.equal(second.retryAfterMs, 4000);
  assert.equal(second.ok, true, 'throttled response returns cached health');
  assert.equal(probes, 1);
  clock += 4000;
  const third = await monitor.test('target');
  assert.equal(third.throttled, undefined);
  assert.equal(third.ok, true);
  assert.equal(probes, 2);
});

test('runCycle probes sequentially and skips targets still in failure backoff', async () => {
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  const order = [];
  const monitor = new AvailabilityMonitor({
    getTargets: () => ['a', 'b'],
    getIntervalSeconds: () => 60,
    now: () => clock,
    random: () => 0,
    interTargetDelayMs: 0,
    probeTarget: async (target) => {
      order.push(target);
      const ok = target !== 'a';
      return { ok, error: ok ? null : 'down', latencyMs: 1, checkedAt: new Date(clock).toISOString() };
    },
  });
  await monitor.runCycle();
  assert.deepEqual(order, ['a', 'b']);
  // 'a' failed and is backed off for 120s; 'b' succeeded and is due after 60s.
  clock += 61_000;
  await monitor.runCycle();
  assert.deepEqual(order, ['a', 'b', 'b']);
  assert.equal(monitor.view().a.failures, 1);
  assert.equal(monitor.view().b.failures, 0);
});

test('disabled interval (0) produces no next check and schedules no timer', async () => {
  const monitor = new AvailabilityMonitor({
    getTargets: () => ['target'],
    getIntervalSeconds: () => 0,
    probeTarget: async () => ({ ok: true, latencyMs: 1, checkedAt: new Date().toISOString() }),
  });
  monitor.start();
  assert.equal(monitor.timer, null);
  const result = await monitor.check('target');
  assert.equal(result.nextCheckAt, null);
  monitor.stop();
  assert.equal(monitor.started, false);
});

test('view includes tested targets even when not currently configured', async () => {
  const monitor = new AvailabilityMonitor({
    getTargets: () => [],
    getIntervalSeconds: () => 60,
    probeTarget: async () => ({ ok: true, latencyMs: 2, checkedAt: new Date().toISOString() }),
  });
  await monitor.test('extra');
  assert.equal(monitor.view().extra.ok, true);
  monitor.clearTarget('extra');
  assert.deepEqual(monitor.view(), {});
});


test('refreshSchedule recomputes nextCheckAt for a changed interval and disables with 0', async () => {
  let interval = 300;
  const checkedAt = '2026-01-01T00:00:00.000Z';
  const clock = Date.parse(checkedAt);
  const monitor = new AvailabilityMonitor({
    getTargets: () => ['target'],
    getIntervalSeconds: () => interval,
    now: () => clock,
    random: () => 0,
    probeTarget: async () => ({ ok: true, latencyMs: 3, checkedAt }),
  });
  await monitor.check('target');
  assert.equal(monitor.stateFor('target').nextCheckAt, '2026-01-01T00:05:00.000Z');
  interval = 60;
  monitor.refreshSchedule();
  assert.equal(monitor.stateFor('target').nextCheckAt, '2026-01-01T00:01:00.000Z');
  interval = 0;
  monitor.refreshSchedule();
  assert.equal(monitor.stateFor('target').nextCheckAt, null);
});

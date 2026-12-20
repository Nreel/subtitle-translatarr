'use strict';

function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

/**
 * Split translation units into request-sized batches, keeping input order.
 * A single unit longer than the cap still gets its own batch.
 */
function chunkUnits(units, maxBytes = 96_000, maxLines = Infinity, groupKey = null) {
  const batches = [];
  let current = [];
  let bytes = 0;

  const cost = unit => byteLength(JSON.stringify(unit.text)) + 1;
  const append = (start, end, size) => {
    const count = end - start;
    if (current.length && (bytes + size > maxBytes || current.length + count > maxLines)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    for (let i = start; i < end; i++) current.push(units[i]);
    bytes += size;
  };
  for (let i = 0; i < units.length;) {
    const key = groupKey?.(units[i]);
    let end = i + 1;
    let size = cost(units[i]);
    if (key != null) {
      while (end < units.length && groupKey(units[end]) === key) size += cost(units[end++]);
    }
    // Keep the hard caps even if a whole cue cannot fit an empty request.
    if (end - i > 1 && (size > maxBytes || end - i > maxLines)) {
      for (let j = i; j < end; j++) append(j, j + 1, cost(units[j]));
    } else {
      append(i, end, size);
    }
    i = end;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/**
 * Run `worker` over items with at most `limit` in flight. The worker receives a
 * shared abort signal as its third argument, which is aborted when the run is
 * cancelled or the first worker fails; no new items start after that, and all
 * in-flight workers are awaited before the failure is rethrown.
 */
async function mapLimit(items, limit, worker, signal) {
  if (signal?.aborted) throw new Error('cancelled');
  const results = new Array(items.length);
  const concurrency = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 1;
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason ?? 'cancelled');
  signal?.addEventListener('abort', onAbort, { once: true });
  let cursor = 0;
  let stopped = false;
  let firstError = null;

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!stopped && cursor < items.length) {
      if (signal?.aborted) {
        stopped = true;
        if (!firstError) firstError = new Error('cancelled');
        controller.abort(signal.reason ?? 'cancelled');
        return;
      }
      const index = cursor;
      cursor += 1;
      try {
        results[index] = await worker(items[index], index, controller.signal);
      } catch (error) {
        stopped = true;
        if (signal?.aborted) {
          if (!firstError) firstError = new Error('cancelled');
          controller.abort(signal?.reason ?? 'cancelled');
        } else {
          if (!firstError) firstError = error;
          controller.abort(error);
        }
        return;
      }
    }
  });

  try {
    await Promise.allSettled(runners);
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
  if (firstError) throw firstError;
  if (signal?.aborted) throw new Error('cancelled');
  return results;
}

module.exports = { chunkUnits, mapLimit, byteLength };

'use strict';

const assert = require('node:assert/strict');
const sub = require('../src/core/subtitle');
const { wrap } = require('./cue-study');

// Compare runs on one parsed excerpt. Report only joined cues for layout.
function audit(subtitle, base, joined, split) {
  const { targetLang } = base;
  const ids = joined.joined;
  const runs = { base, joined, split };
  assert.deepEqual(ids, split.joined);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(base.mode, 'reset');
  assert.equal(joined.mode, 'reset');
  assert.equal(split.mode, 'split');
  assert.ok(!split.requests.some(r => r.history));
  const outputs = {};
  const stats = {};
  for (const [name, run] of Object.entries(runs)) {
    assert.equal(run.targetLang, targetLang);
    assert.deepEqual(run.batches.map(b => [b.first, b.size]), base.batches.map(b => [b.first, b.size]));
    assert.equal(run.output.length, sub.toUnits(subtitle).length);
    outputs[name] = sub.fromUnits(subtitle, run.output).events;
    stats[name] = { calls: run.requests.length, history: run.requests.filter(r => r.history).length,
      extra: run.requests.length - run.batches.length, ms: run.ms, tokens: run.tokens };
  }
  outputs.local = outputs.base.map((e, i) => {
    if (!ids.includes(i)) return e;
    const draft = e.lines.join(' ');
    const lines = wrap(draft, targetLang);
    assert.equal(lines?.join(' '), draft.trim().replace(/\s+/g, ' '));
    return { ...e, lines };
  });
  for (const [name, events] of Object.entries(outputs)) {
    const saved = sub.parse(sub.serialize({ format: 'srt', events }, 'srt'), 'srt').events;
    assert.equal(saved.length, subtitle.events.length);
    saved.forEach((e, i) => {
      assert.equal(e.start, subtitle.events[i].start);
      assert.equal(e.end, subtitle.events[i].end);
    });
    const selected = ids.map(id => saved[id]);
    stats[name] = { ...stats[name], long: selected.filter(e => e.lines.some(l => l.length > 42)).length,
      fast: selected.filter(e => e.lines.join(' ').length * 1e6 > 20 * (e.end - e.start)).length,
      unexpectedLines: selected.filter(e => e.lines.length !== 2).length };
  }
  return { targetLang, stats, count: ids.length, review: ids.map(id => ({
    id, source: subtitle.events[id].lines, ...Object.fromEntries(Object.entries(outputs).map(([k, v]) => [k, v[id].lines])),
  })) };
}

module.exports = { audit };

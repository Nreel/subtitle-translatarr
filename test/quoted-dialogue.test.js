'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { typographic, variant, controls, spansLines, reflow } = require('../bench/quoted-dialogue');
const { measure } = require('../bench/continuity');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

test('typographic variant preserves original cues, timing and line boundaries', () => {
  const source = { events: controls.map((s, start) => ({ start, lines: s.split('\n') })) };
  const out = variant(source);
  assert.deepEqual(out.events[0], { start: 0, lines: ['“The last train leaves', 'at midnight.”'] });
  assert.deepEqual(source.events[0].lines, controls[0].split('\n'));
  assert.deepEqual(source.events.map(spansLines), [true, true, false, false, false, false]);
  assert.equal(out.events[2].lines[0], 'Did she really say “never again”?');
});

test('quote substitution skips ambiguous, marked and unmatched input', () => {
  for (const text of [...controls.slice(4), '"A" or "B"', '<i>"yes"</i>', '"12"', '“yes”',
    '{\\i1}"yes"', '""', '6" by 3"', '"a «nested» word"']) {
    assert.deepEqual(typographic([text]), [text]);
  }
});

test('artificial breaks preserve the quoted text and avoid existing splits or speaker turns', () => {
  const e = { lines: ['She said "leave it', 'there."'], start: 200, end: 500 };
  assert.equal(reflow(e), null);
  assert.equal(reflow({ lines: ['"Nothing."'] }), null);
  assert.equal(reflow({ lines: ['He said "leave it."', '- Yes.'] }), null);
  assert.equal(reflow({ ...e, lines: ['"One Two Three."'] }), null);
  const flat = { ...e, lines: [e.lines.join(' ')] };
  const r = reflow(flat);
  assert.deepEqual({ ...r, lines: [r.lines.join(' ')] }, flat);
  assert.equal(spansLines(r), true);
  assert.equal(flat.lines.length, 1);
});

test('quoted joining merges only eligible pairs and restores breaks before export', async t => {
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const cues = [controls[0], 'We saw\na bird.', '- "You did\n- what?"', 'They said "go"\nat once.'];
  const subtitle = { format: 'srt', events: cues.map((s, i) => ({
    start: i * 1e6, end: (i + 1) * 1e6, lines: s.split('\n'),
  })) };
  const r = await measure({ subtitle, join: 'quoted' }, 'reset',
    { baseUrl: mock.url, model: 'test', maxLines: 8, contextTokens: 32768 });
  assert.deepEqual(r.joined, [0]);
  assert.equal(r.requests[0].size, 7);
  assert.equal(r.output.length, 8);
  assert.equal(r.output.slice(0, 2).join(' '), 'ru: "The last train leaves at midnight."');
  assert.equal(r.output[2], 'ru: We saw');
});

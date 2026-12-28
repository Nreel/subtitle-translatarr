'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controls, compare } = require('../bench/grammar-stress');

test('grammar stress controls pair errors with intact endings and protect speaker changes', () => {
  for (const lang of ['RU', 'FR']) {
    const cases = controls(lang);
    assert.equal(cases.length, 16);
    for (const kind of ['intact', 'mismatch', 'misleading', 'turn']) {
      assert.equal(cases.filter(c => c.kind === kind).length, 4);
    }
    for (const { rows, expected, kind } of cases) {
      assert.equal(rows.at(-1).draft !== expected, kind === 'mismatch');
      assert.equal(rows[0].speaker !== rows.at(-1).speaker, kind === 'turn');
    }
  }
  assert.throws(() => controls('DE'), /Unsupported/);
});

test('grammar review varies context without leaking answers or modifying drafts', async () => {
  const { rows } = controls('FR')[1];
  const original = structuredClone(rows);
  const prompts = [];
  const client = { async chat(messages) {
    prompts.push(JSON.parse(messages.at(-1).content));
    return { content: JSON.stringify([String(prompts.length)]) };
  } };
  const result = await compare(client, rows);
  assert.equal(result.both, rows[2].draft);
  assert.equal(result.third, '3');
  assert.equal(result.sourceOnly, '4');
  assert.equal(result.short, '5');
  assert.deepEqual(prompts[2], rows.map(({ source, draft, speaker }) => ({ source, draft, speaker })));
  assert.deepEqual(prompts[3].slice(0, 2), rows.slice(0, 2).map(({ source, speaker }) => ({ source, speaker })));
  assert.deepEqual(prompts[3][2], prompts[2][2]);
  assert.deepEqual(prompts[4], prompts[2].slice(1));
  assert.deepEqual(rows, original);
});

test('two-cue windows reuse the short review and reject malformed replies', async () => {
  let calls = 0;
  const client = { async chat() { calls++; return { content: '[]' }; } };
  const { rows, expected } = controls('RU').at(-1);
  const result = await compare(client, rows);
  assert.equal(calls, 4);
  assert.equal(result.both, expected);
  assert.equal(result.short, result.third);
  assert.ok(!result.sourceOnly);
});

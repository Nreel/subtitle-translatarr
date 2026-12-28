'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controls, comparison, boundaryControls, boundaryComparison,
  generatedControls, frenchControls, generatedTrial, fragmentControls, fragmentComparison,
  caseControls, caseComparison } = require('../bench/replies');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

test('paired replies differ only in the surrounding evidence', () => {
  for (const scenes of [controls(), boundaryControls(), generatedControls(), frenchControls()]) {
    for (let i = 0; i < scenes.length; i += 2) {
      const a = scenes[i], b = scenes[i + 1];
      assert.deepEqual(a.lines, b.lines);
      assert.notDeepEqual([a.previous, a.following], [b.previous, b.following]);
    }
  }
  const [source, history, together] = boundaryComparison(boundaryControls()[1]);
  assert.equal(source.request.history, undefined);
  assert.equal(source.request.context, history.request.context);
  assert.equal(history.request.history[0].target, boundaryControls()[1].target);
  assert.deepEqual(together.request.lines.slice(1), source.request.lines);
});

test('French controls use French in both batches and rotate the comparison order', async t => {
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const settings = { baseUrl: mock.url, model: 'test', targetLang: 'FR', contextTokens: 32768 };
  const results = [];
  await generatedTrial(settings, frenchControls()[0], 0, 1, row => results.push(row));
  assert.deepEqual(results.map(r => r.name), ['prefix', 'history', 'together', 'default']);
  for (const { system } of mock.requests) assert.match(system, /from English to French/);
});

test('context comparisons omit duplicate conditions and preserve line hints', () => {
  assert.deepEqual(comparison(controls()[0]).map(c => c.name), ['isolated', 'default', 'guided']);
  const hints = [{ label: 'Speaker' }];
  const cases = comparison({ lines: ['No.'], previous: ['Older', 'Last'], following: ['Next', 'Later'], hints });
  const [isolated, nearby, normal, guided] = cases;
  assert.equal(isolated.request.context, '');
  assert.match(nearby.request.context, /Last[\s\S]*Next/);
  assert.doesNotMatch(nearby.request.context, /Older|Later/);
  assert.match(normal.request.context, /Older[\s\S]*Later/);
  assert.deepEqual(guided.request, normal.request);
  assert.notEqual(guided.systemPrompt, normal.systemPrompt);
  for (const row of cases) assert.deepEqual(row.request.hints, hints);
});

test('continuation and command controls keep the final phrase, numbering and speaker fixed', () => {
  const scenes = fragmentControls();
  for (let i = 0; i < scenes.length; i += 2) {
    assert.equal(scenes[i].lines[1], scenes[i + 1].lines[1]);
    assert.notEqual(scenes[i].lines[0], scenes[i + 1].lines[0]);
    assert.deepEqual(scenes[i].hints, scenes[i + 1].hints);
    const [baseline, syntax, reading] = fragmentComparison(scenes[i]);
    assert.deepEqual(syntax.request, baseline.request);
    assert.notEqual(syntax.systemPrompt, baseline.systemPrompt);
    assert.deepEqual(reading.request.lines, baseline.request.lines);
    assert.equal(reading.systemPrompt, baseline.systemPrompt);
    assert.ok(reading.request.context.includes(scenes[i].lines.join(' ')));
  }
});

test('capitalization trial changes only the initial letter of the second line', () => {
  for (const scene of caseControls()) {
    const [original, lower] = caseComparison(scene);
    assert.deepEqual(original.request, scene);
    assert.equal(lower.request.lines[0], scene.lines[0]);
    assert.equal(lower.request.lines[1][0], scene.lines[1][0].toLowerCase());
    assert.equal(lower.request.lines[1].slice(1), scene.lines[1].slice(1));
    assert.deepEqual(lower.request.hints, scene.hints);
  }
});

test('only Conversation receives generated history and a wrapped question moves intact', async t => {
  const mock = await startMockOpenAICompatible();
  t.after(() => mock.close());
  const settings = { baseUrl: mock.url, model: 'test', contextTokens: 32768 };
  const previous = ['Wait.', 'Who did', 'you see?'];
  const lines = ['Nobody.', 'I swear.'];
  const results = [];
  await generatedTrial(settings, { previous, lines, questionLines: 2 }, 0, 0, row => results.push(row));
  assert.deepEqual(results.map(r => r.name), ['prefix', 'default', 'history', 'together']);
  assert.deepEqual(results.map(r => r.requests), [1, 1, 1, 1]);
  const [prefix, normal, history, together] = mock.requests;
  assert.deepEqual(prefix.lines, previous);
  assert.deepEqual(normal.lines, lines);
  assert.deepEqual(normal.history, []);
  assert.deepEqual(history.lines, lines);
  assert.deepEqual(history.history, previous.map((source, i) => ({ source, translation: results[0].output[i] })));
  assert.deepEqual(together.lines, [...previous.slice(1), ...lines]);
  assert.doesNotMatch(together.system, /Who did/);
  assert.deepEqual(together.history, []);
  await assert.rejects(generatedTrial(settings, { previous, lines, questionLines: 4 }, 0, 0), /batch sizes/);
  assert.equal(mock.requests.length, 4);
});

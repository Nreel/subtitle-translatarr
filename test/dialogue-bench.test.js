'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fixture, score, settings, trial, recheck, measureMapping, evaluateListeners } = require('../bench/dialogue');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');
const { buildClient } = require('../src/core/backends');

test('focused prompt uses real speaker IDs, scene gaps and styles without revealing listener answers', async t => {
  const data = fixture();
  const script = [{ status: 200, body: { choices: [{ message: {
    content: JSON.stringify({ lines: [{ n: 5, to: 'C2', evidence: [4, 5] }] }),
  }, finish_reason: 'stop' }] } }];
  let body;
  const server = await startMockOpenAICompatible({ script, onChatRequest({ raw }) { body = JSON.parse(raw); } });
  t.after(() => server.close());
  const client = buildClient({ ...settings('off', data.profile), baseUrl: server.url });
  const report = await measureMapping(data, client, AbortSignal.timeout(5000), true);
  const { lines } = JSON.parse(body.messages[1].content);
  assert.equal(lines[8].newScene, true);
  assert.equal(lines[4].speaker, 'C1');
  assert.equal(lines[4].style, 'Default');
  assert.ok(lines.every(line => !line.to && !line.addressForm));
  assert.equal(report.hints[4].addressForm, 'ты');
  assert.equal(report.calls[0].finish, 'stop');
});

test('dialogue probes distinguish contrary evidence from valid neutral phrasing', () => {
  assert.equal(score('Переоцениваете меня.', 'ты'), 'conflict');
  assert.equal(score('Ты меня переоцениваешь.', 'ты'), 'match');
  assert.equal(score('Я была одна.', 'male'), 'conflict');
  assert.equal(score('Хочу уединиться.', 'female'), 'review');
  assert.equal(score('Ты или вы?', 'вы'), 'review');
  assert.equal(score('Я была уверена.', 'female'), 'match');
  assert.equal(score('Как пожелаешь.', 'вы'), 'conflict');
});

test('mapping measures wrong, absent and spurious listeners separately from translation', async () => {
  const data = fixture();
  const report = evaluateListeners(data, { 0: { to: 'C2' }, 1: { to: 'C3' }, 12: { to: 'C2' } });
  assert.deepEqual(report.listenersSeen.slice(0, 3), [[1, 'C2', 'C2'], [2, 'C1', 'C3'], [4, 'C1', null]]);
  assert.deepEqual(report.falseAssignments, [13]);
  const client = {
    async chat() { return { finish: 'length', tokens: 4000 }; },
    async identifySpeakers() {
      await this.chat([], { maxTokens: 3072 });
      throw Error('No usable speaker map returned');
    },
  };
  const failed = await measureMapping(data, client, AbortSignal.timeout(1000));
  assert.equal(failed.error, 'No usable speaker map returned');
  assert.equal(failed.calls[0].finish, 'length');
  assert.equal(failed.calls[0].limit, 3072);
});

test('benchmark listener recheck requires another local turn and skips known pairs and groups', async () => {
  const data = fixture();
  const rows = { 0: { to: 'C2' }, 1: { addressException: 'register' } };
  const asked = [];
  const changes = await recheck(data, rows, { async chat(messages) {
    const { requested, lines } = JSON.parse(messages[1].content);
    asked.push(requested);
    if (requested === 9) assert.ok(lines.every(line => line.n >= 9));
    const answers = { 5: ['C2', 4], 6: ['C3', 5], 9: ['C2', 8], 10: ['C2', 10], 12: ['C9', 11] };
    const [to, evidence] = answers[requested] || [];
    return { content: to ? JSON.stringify({ to, evidence }) : 'invalid' };
  } });
  assert.deepEqual(changes, [[5, 'C2', 4]]);
  assert.ok(!asked.some(n => [1, 2, 13, 14].includes(n)));
  assert.equal(rows[4].to, 'C2');
});

test('benchmark compares real batched requests, keeps labels out of prompts and writes to scratch only', async t => {
  const data = fixture();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dialogue-test-'));
  const bodies = [];
  const server = await startMockOpenAICompatible({ onChatRequest: ({ raw }) => bodies.push(JSON.parse(raw)) });
  t.after(async () => {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const run = await trial(data, 'rules', {}, dir, AbortSignal.timeout(10000), server.url);
  assert.equal(run.output.length, 16);
  assert.equal(run.marks.length, 16);
  assert.ok(fs.readdirSync(dir).some(file => file.endsWith('.ass')));
  assert.equal(bodies[0].temperature, 0);
  assert.equal(bodies[0].reasoning_effort, 'none');
  assert.match(bodies[0].messages[0].content, /"Mira","Leon","ты"/);
  assert.doesNotMatch(JSON.stringify(bodies), /listenersSeen|checks|focus/);
  assert.equal(JSON.parse(bodies[0].messages[1].content).lines.length, 8);
  assert.equal(settings('baseline', data.profile).temperature, 1);
});

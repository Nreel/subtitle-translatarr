'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const subtitle = require('../src/core/subtitle');
const { speakerKey } = require('../src/core/speakers');
const { speechPlan } = require('../src/core/transcription');
const { runTranslation } = require('../src/core/pipeline');
const { OpenAIClient } = require('../src/core/openai');
const { chunkUnits } = require('../src/core/batch');

const script = [
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:02.00,Default,Aki,0,0,0,,Look here.',
  'Dialogue: 0,0:00:02.00,0:00:04.00,Default,Aki,0,0,0,,{\\i1}We should\\Nleave now.{\\i0}',
  'Dialogue: 0,0:00:05.00,0:00:07.00,Default,,0,0,0,,- Why?\\N- Trust me.',
].join('\n');

async function translate(t, { limit = 2, speech = true, overflow = false, mixed = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const parsed = subtitle.parse(script, 'ass');
  const units = subtitle.toUnits(parsed);
  assert.deepEqual(speechPlan(parsed.events).indices, [0, 1]);
  const key = speakerKey('sub', units, [], parsed.events);
  const track = { id: 'sub', videoPath: path.join(dir, 'show.mkv'), fileName: 'show.mkv' };
  const requests = [], active = [], completed = [];
  const client = new OpenAIClient({ baseUrl: 'http://localhost', model: 'test', contextMode: 'window', historyLines: 8 });
  const terms = ['Смотри.', 'Нам пора', 'уходить.', '- Зачем?', '- Поверь мне.'];
  client.chat = async messages => {
    const body = JSON.parse(messages.at(-1).content);
    requests.push(body);
    if (overflow && body.lines.length > 1 && body.cues) throw Object.assign(new Error('overflow'), { contextOverflow: true });
    return { content: JSON.stringify(Object.fromEntries(body.lines.map(({ n, text }) =>
      [n, terms[units.findIndex(unit => unit.text === text)]]))) };
  };
  const result = await runTranslation({
    jobs: [{ track, sourceLang: 'EN' }], targetLang: 'RU', format: 'ass', outputMode: 'sidecar',
    batchLines: limit, client, scan: { loadTrack: async () => ({ subtitle: parsed, chars: 60 }) },
    speech: speech ? { key, byEvent: { 0: '見て', 1: '行こう' } } : null,
    speakerMap: mixed ? { key, rows: { 1: { voice: 'a' }, 2: { voice: 'b' } } } : null,
    emit: e => {
      if (e.type === 'line:start') active.push(e.lines);
      if (e.type === 'lines:done') completed.push(...e.results);
    },
  });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(completed.map(row => row.target), terms);
  const ass = fs.readFileSync(result.results[0].target, 'utf8');
  assert.ok(ass.includes('0:00:02.00,0:00:04.00,Default,Aki,0,0,0,,{\\i1}Нам пора\\Nуходить.{\\i0}'));
  assert.ok(ass.includes('- Зачем?\\N- Поверь мне.'));
  assert.equal(subtitle.toUnits(subtitle.parse(ass, 'ass')).length, units.length);
  return { requests, active, completed };
}

test('a wrapped cue moves intact to the next batch with one transcript and separate numbered lines', async t => {
  const { requests, active } = await translate(t);
  assert.deepEqual(requests.map(r => r.lines.length), [1, 2, 2]);
  assert.deepEqual(requests[1].cues, [{ lines: [1, 2], japanese: '行こう' }]);
  assert.deepEqual(requests[1].lines.map(l => l.label), ['Aki', 'Aki']);
  assert.equal(JSON.stringify(requests).split('行こう').length, 2);
  assert.doesNotMatch(JSON.stringify(requests), /speechCue|cuePart/);
  assert.deepEqual(active.map(rows => rows.map(r => r.line)), [[1], [2, 3], [4, 5]]);
  assert.deepEqual((await translate(t, { speech: false })).requests.map(r => r.lines.length), [1, 2, 2]);
});

test('split fragments and conflicting voices fall back to subtitles', async t => {
  for (const options of [{ limit: 1 }, { mixed: true }, { overflow: true }]) {
    const { requests, completed } = await translate(t, options);
    assert.doesNotMatch(JSON.stringify(requests.filter(r => !options.overflow || !r.cues)), /行こう/);
    assert.deepEqual(completed.map(r => r.japanese), ['見て', '', '', '', '']);
  }
});

test('byte caps use escaped UTF-8 size and keep a group intact only when it fits', () => {
  const units = ['a', '界', '"'].map((text, i) => ({ text, group: i ? 0 : null }));
  const sizes = cap => chunkUnits(units, cap, 8, u => u.group).map(c => c.length);
  assert.deepEqual(sizes(11), [1, 2]);
  assert.deepEqual(sizes(10), [2, 1]);
});

test('overflow renumbers shared cues, excludes private context and keeps adjacent identical transcripts separate', async () => {
  const client = new OpenAIClient({ baseUrl: 'http://localhost', model: 'test', contextMode: 'none' });
  const hints = [{}, ...[1, 2].flatMap(() => {
    const speechCue = { count: 2 };
    return Array.from({ length: 2 }, () => ({ speechCue, japanese: '同じ', speakerName: 'Private' }));
  })];
  const requests = [];
  client.chat = async messages => {
    assert.doesNotMatch(JSON.stringify(messages), /Private|speechCue/);
    const body = JSON.parse(messages.at(-1).content);
    requests.push(body);
    if (body.lines.length > 2) throw Object.assign(new Error('overflow'), { contextOverflow: true });
    return { content: JSON.stringify(Object.fromEntries(body.lines.map(l => [l.n, '訳' + l.n]))) };
  };
  await client.translate({ texts: ['one','two','three','four','five'], hints, targetLang: 'JA' });
  assert.deepEqual(requests[0].cues.map(c => c.lines), [[2, 3], [4, 5]]);
  assert.deepEqual(requests.filter(r => r.lines.length === 2).map(r => r.cues[0].lines), [[1, 2], [1, 2]]);
  const fallback = client.buildMessages({ format: 'text', lines: ['two','three'], hints: hints.slice(1,3) });
  assert.equal(JSON.stringify(fallback).split('同じ').length, 2);
});

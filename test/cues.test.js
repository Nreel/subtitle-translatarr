'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, settings } = require('../bench/dialogue');
const { plan, parseOrdered, reflow, compareCues } = require('../bench/cues');
const { buildClient } = require('../src/core/backends');
const subtitle = require('../src/core/subtitle');

test('ordered output rejects omissions, duplicates, reordered numbers, extra tags and added breaks', () => {
  for (const value of ['{}', '{"1":"a","1":"b","2":"c"}', '{"2":"b","1":"a"}',
    '{"1":"a","2":""}', '{"1":"<i>a","2":"b"}', '{"1":"a\\nb","2":"c"}',
    '{"1":"a","2":"b","3":"c"}', '{"1":"a","2":"b","\\u0031":"c"}']) {
    assert.throws(() => parseOrdered(value, 2));
  }
  assert.deepEqual(parseOrdered(JSON.stringify({ 1: 'He said "yes":', 2: 'Okay' }), 2), ['He said "yes":', 'Okay']);
  assert.deepEqual(reflow('one two three four'), ['one two', 'three four']);
  assert.equal(reflow('single'), undefined);
  assert.equal(reflow('a'.repeat(43) + ' word'), undefined);
});

test('cue grouping preserves turns, tags, conflicting hints, overlaps and exceptions', () => {
  const { profile } = fixture();
  const source = subtitle.parse('[Events]\n' + [
    'I was\\Nalone.', 'I was\\Nalone.', 'I was\\Nalone.', 'I was\\Nalone.',
    '- Stop\\N- now!', '{\\i1}I was\\Nalone.{\\i0}', 'I was\\Nalone.',
  ].map(text => 'Dialogue: 0,0:00:01.00,0:00:03.00,Default,Mira,0,0,0,,' + text).join('\n'), 'ass');
  source.events[1].speakers = ['Mira', 'Leon'];
  const rows = { 0: { to: 'C2' }, 4: { to: 'C2' }, 5: { to: 'C3' }, 6: { addressException: 'quote' } };
  const { batches } = plan(source, profile, rows, { 0: 'one', 1: 'mixed' });
  const joined = batches.flatMap(b => b.whole.filter(p => p.parts));
  assert.deepEqual(joined.map(p => p.parts.map(x => x.id)), [['0.0', '0.1'], ['6.0', '6.1']]);
  assert.equal(joined[0].hint.listenerName, 'Leon');
  assert.equal(joined[0].hint.japanese, 'one');
  assert.ok(!joined[0].hint.speechCue);
  assert.equal(batches[0].fragments[2].hint.japanese, undefined);
});

test('cue comparison freezes batches and speech, falls back by ID, and leaves the source untouched', async () => {
  const data = fixture(null, true);
  const before = structuredClone(data.source);
  const client = buildClient(settings('cold', data.profile));
  const requests = [], reports = [];
  client.chat = async (messages, options) => {
    requests.push(messages);
    const keys = options.responseFormat.json_schema.schema.required;
    const plain = messages[1].content.includes('\n1: [');
    return { content: plain ? '{"1":"bad","1":"duplicate"}' :
      JSON.stringify(Object.fromEntries(keys.map(k => [k, keys.length === 8 ? 'baseline' : 'short']))) };
  };
  await compareCues({ ...data, rows: { 0: { to: 'C2' } }, client, speech: { 0: 'utterance' }, report: r => reports.push(r) });
  assert.equal(reports.length, 12);
  const count = requests.length / reports.length;
  assert.equal(count, 3);
  assert.equal(JSON.parse(requests[0][1].content).lines.length, 8);
  assert.equal(JSON.parse(requests[count][1].content).lines[0].text, 'Leon, did you bring your notebook?');
  assert.match(requests[2 * count][1].content, /speakerName="Mira".*listenerName="Leon"/);
  assert.ok(requests.slice(0, count * 6).every(m => !m[1].content.includes('utterance')));
  for (let i = count * 6; i < requests.length; i += count) {
    assert.equal(requests[i][1].content.split('utterance').length, 2);
  }
  for (const r of reports) {
    assert.equal(r.output.length, data.units.length);
    assert.equal(r.output[0], 'baseline');
    if (r.variant === 'plain') assert.equal(r.failures.length, count);
    if (r.variant === 'whole') assert.equal(r.failures[0].reason, 'Unsafe reflow');
  }
  assert.deepEqual(data.source, before);
});

test('read-only dialogue preserves numbered fragments, shared speech, and reply schema', async () => {
  const data = fixture(null, true);
  const client = buildClient(settings('cold', data.profile));
  const calls = [], reports = [];
  client.chat = async (messages, options) => {
    const body = JSON.parse(messages[1].content);
    calls.push({ body, schema: options.responseFormat });
    return { content: JSON.stringify(Object.fromEntries(body.lines.map(({ n }) => [n, 'line ' + n]))) };
  };
  await compareCues({ ...data, rows: { 0: { to: 'C2' } }, client, contextOnly: true,
    speech: { 0: 'audio' }, report: r => reports.push(r) });
  assert.equal(reports.length, 8);
  const size = calls.length / reports.length;
  for (let i = 0; i < calls.length; i += 2 * size) {
    const a = calls[i], b = calls[i + size];
    const { dialogue, ...rest } = b.body;
    assert.deepEqual(rest, a.body);
    assert.deepEqual(dialogue[0], { lines: [1, 2], text: 'Leon, did you bring your notebook?' });
    assert.deepEqual(a.schema, b.schema);
    assert.equal(JSON.stringify(b.body).split('audio').length, i < 4 * size ? 1 : 2);
    for (let j = 0; j < size; j++) {
      const { lines, dialogue = [] } = calls[i + size + j].body;
      for (const item of dialogue) {
        assert.equal(item.text, item.lines.map(n => lines[n - 1].text).join(' '));
      }
    }
  }
  for (const r of reports) {
    assert.deepEqual(r.failures, []);
    assert.equal(r.drafts.length, data.units.length);
    assert.ok(r.drafts.every(d => d.ids.length === 1));
  }
});

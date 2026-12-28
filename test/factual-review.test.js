'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ask, compare, generate, cases, prior, groups, answerGroup, shuffledGroups } = require('../bench/factual-review');

test('mixed groups have four yes and four no answers with no competing translations', () => {
  const rows = ['FR', 'RU'].flatMap(cases);
  const batches = shuffledGroups(rows);
  assert.deepEqual(batches, shuffledGroups(rows));
  for (const batch of batches.slice(1)) {
    const members = batch.map(r => rows[r.ids[0]]);
    assert.equal(new Set(members.map(r => r.source)).size, 9);
    assert.equal(members.filter(r => r.incorrect).length, 4);
    assert.equal(members.filter(r => r.expected !== 'UNKNOWN' && (r.expected === 'YES') !== r.incorrect).length, 4);
  }
});

test('grouped questions separate source, languages and competing drafts without labels', async () => {
  for (const make of [cases, prior]) {
    const rows = ['FR', 'RU'].flatMap(make);
    const [english, ...drafts] = groups(rows);
    assert.equal(drafts.length, 4);
    const ids = rows.map((_, i) => i);
    for (const entries of [english, drafts.flat()]) {
      assert.deepEqual(entries.flatMap(r => r.ids).sort((a, b) => a - b), ids);
    }
    for (const group of drafts) {
      assert.equal(new Set(group.map(r => rows[r.ids[0]].lang)).size, 1);
      assert.equal(new Set(group.map(r => r.question)).size, group.length);
      assert.equal(group.filter(r => rows[r.ids[0]].incorrect).length, 4);
    }
    const batch = drafts[0].slice(0, 2);
    const client = content => ({ async chat(messages) {
      assert.deepEqual(JSON.parse(messages[1].content),
        batch.map(({ question, line }, i) => ({ n: i + 1, line, question })));
      return { content };
    } });
    assert.deepEqual(await answerGroup(client('{"2":"UNKNOWN","1":"NO"}'), batch), ['NO', 'UNKNOWN']);
    const fenced = '```json\r\n{"1":"YES","2":"NO"}\r\n```';
    assert.deepEqual(await answerGroup(client(fenced), batch), ['YES', 'NO']);
    for (const reply of ['bad', '["YES","NO"]', '{"1":"YES"}', 'null', '{"0":"YES","1":"NO"}',
      'Comment\n' + fenced, fenced + '\nComment', fenced + '\n' + fenced]) {
      assert.deepEqual(await answerGroup(client(reply), batch), ['INVALID', 'INVALID']);
    }
  }
});

test('questions are asked independently with the same wording and no reference answers', async () => {
  const sent = [];
  const client = { async chat(messages) {
    sent.push(JSON.parse(messages[1].content));
    return { content: ['Did the listener pay?', 'YES', 'NO'][sent.length - 1] };
  } };
  const { source, draft } = cases('FR')[1];
  const question = await generate(client, source);
  const a = await ask(client, source, question);
  const b = await ask(client, draft, question);
  assert.deepEqual(sent, [{ source }, { line: source, question }, { line: draft, question }]);
  assert.equal(compare(a, b), 'flag');
});

test('missing facts and malformed responses cannot establish agreement or contradiction', async () => {
  const client = content => ({ chat: async () => ({ content }) });
  for (const reply of ['UNKNOWN', 'YES because', '', 'NO\nYES']) {
    const label = await ask(client(reply), 'Text', 'Question?');
    assert.equal(label, reply === 'UNKNOWN' ? 'UNKNOWN' : 'INVALID');
    for (const other of ['YES', 'NO', label]) {
      assert.equal(compare(label, other), 'abstain');
      assert.equal(compare(other, label), 'abstain');
    }
  }
  for (const reply of ['UNKNOWN', 'One thing? Two things?', 'Reason\nQuestion?', 'x'.repeat(181) + '?']) {
    assert.equal(await generate(client(reply), 'Text'), null);
  }
  assert.equal(compare('NO', 'NO'), 'agree');
  assert.equal(compare('NO', 'YES'), 'flag');
});

test('fresh controls contrast direction and limits while retaining unknown cases', () => {
  for (const lang of ['FR', 'RU']) {
    const rows = cases(lang);
    assert.equal(rows.filter(r => r.expected === 'UNKNOWN').length, 2);
    assert.equal(rows.filter(r => r.incorrect).length, 8);
    assert.equal(rows.filter(r => !r.incorrect).length, 10);
    for (const r of rows.filter(r => r.incorrect)) {
      const intact = rows.find(c => c.source === r.source && !c.incorrect);
      assert.equal(intact.question, r.question);
      assert.notEqual(intact.draft, r.draft);
    }
    const previous = prior(lang);
    assert.equal(new Set(previous.map(r => r.question)).size, 8);
    assert.ok(previous.every(r => r.question.endsWith('?') && !rows.some(c => c.source === r.source)));
  }
});

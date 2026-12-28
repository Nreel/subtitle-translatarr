'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { cases, check, repair, contrasts, evidence, windowed } = require('../bench/detail-review');

test('the independent editor gets at most five adjacent source cues on each side', async () => {
  const events = Array.from({ length: 13 }, (_, i) => ({ lines: ['Cue', String(i)] }));
  for (const i of [0, 6, 12]) {
    const row = { source: 'Cue ' + i, draft: 'Test', lang: 'FR', profile: 'private', transcript: 'private' };
    const extended = windowed(row, events, i);
    await check({ async chat(messages) {
      const lines = events.map(e => e.lines.join(' '));
      assert.deepEqual(JSON.parse(messages[1].content), {
        source: row.source, lang: row.lang, draft: row.draft,
        before: lines.slice(0, i).slice(-5), after: lines.slice(i + 1).slice(0, 5),
      });
      return { content: 'KEEP' };
    } }, extended, false);
    assert.throws(() => windowed(row, events, i + 1), /mismatch/);
  }
});

test('detail controls keep wording fixed while varying the preceding evidence', () => {
  for (const lang of ['FR', 'RU']) {
    const rows = cases(lang);
    for (const kind of ['plain', 'added', 'supported', 'shift', 'intact']) {
      assert.equal(rows.filter(r => r.kind === kind).length, 4);
    }
    for (const r of rows.filter(r => r.kind === 'added')) {
      const related = contrasts(lang).filter(v => v.source === r.source);
      assert.equal(related.length, 3);
      assert.ok(related.every(v => v.draft === r.draft));
      assert.equal(new Set(related.map(v => v.before)).size, 3);
    }
  }
  assert.throws(() => cases('XX'), /Unknown/);
});

test('matched reviewers see the same dialogue without labels or alternate drafts', async () => {
  const r = contrasts('RU')[0];
  const { before, source, draft, lang } = r;
  const prompts = [];
  const client = content => ({ async chat(messages) {
    assert.deepEqual(JSON.parse(messages[1].content), { source, lang, draft, before });
    prompts.push(messages[0].content);
    return { content };
  } });
  assert.equal(await check(client('CHANGE'), r, false), 'flag');
  assert.equal(await check(client('KEEP'), r, true), 'agree');
  assert.notEqual(prompts[0], prompts[1]);
  assert.equal(await check(client('Not sure'), r, true), 'abstain');
  assert.equal(await evidence(client('ADDED'), r), 'flag');
  assert.equal(await evidence(client('SUPPORTED'), r), 'agree');
  assert.equal(await evidence(client('UNKNOWN'), r), 'abstain');
});

test('repair proposals preserve the draft on uncertainty, echo or multiple lines', async () => {
  const r = cases('FR')[1];
  const { draft } = r;
  const answer = content => repair({ chat: async () => ({ content }) }, r);
  for (const content of ['', 'UNKNOWN', 'KEEP', 'KEEP because', r.source, r.before, draft, 'A → B', 'A\nB']) {
    assert.deepEqual(await answer(content), { proposed: false, text: draft });
  }
  const text = cases('FR')[0].draft;
  assert.deepEqual(await answer(text), { proposed: true, text });
  assert.equal(r.draft, draft);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { idiomControls, parseEvidence, repair, study, candidates, compare } = require('../bench/omission-evidence');

const row = { source: 'Only two remained.', draft: 'Il en restait deux.', targetLang: 'FR', reference: 'hidden' };

test('evidence is a single exact span, distinct from no omission and invalid replies', () => {
  assert.equal(parseEvidence('[]', row.source), '');
  assert.equal(parseEvidence('["Only"]', row.source), 'Only');
  assert.equal(parseEvidence('["two remained"]', row.source), 'two remained');
  assert.equal(parseEvidence('["in"]', 'Waiting in line.'), 'in');
  for (const reply of ['["only"]', '["On"]', '["wo"]', '["."]', '[""]', '["two","Only"]', '[1]', '{}', 'Only']) {
    assert.equal(parseEvidence(reply, row.source), null);
  }
});

test('reviewing every cue leaves selective comparisons unchanged', async () => {
  const answers = ['OK', '[]', '["Changed."]'];
  const result = await study({ async chat() { return { content: answers.shift() }; } }, row, { repairAll: true });
  assert.deepEqual(candidates('original', result), {
    coverage: 'original', quoted: 'original', either: 'original', both: 'original', all: 'Changed.',
  });
  assert.deepEqual(candidates('original', { verdict: 'OK', quote: 'Only', direct: 'A', guided: 'B' }), {
    coverage: 'original', quoted: 'B', either: 'A', both: 'original', all: 'A',
  });
  assert.deepEqual(candidates('original', { verdict: 'BAD', quote: 'Only', direct: null, guided: null }), {
    coverage: 'original', quoted: 'original', either: 'original', both: 'original', all: 'original',
  });
});

test('direct and evidence-guided repair differ only by the quoted phrase', async () => {
  const calls = [];
  const answers = ['OK', '["Only"]', '["Il en restait deux."]', '["Il n’en restait que deux."]'];
  const result = await study({ async chat(messages, options) {
    assert.equal(options.temperature, 0);
    const payload = JSON.parse(messages.at(-1).content);
    assert.ok(!('reference' in payload));
    calls.push(payload);
    return { content: answers.shift() };
  } }, row);
  assert.deepEqual(calls[3], { ...calls[2], missing: 'Only' });
  assert.equal(result.direct, row.draft);
  assert.equal(result.guided, 'Il n’en restait que deux.');
});

test('unverified evidence cannot trigger a guided edit', async () => {
  for (const reply of ['[]', '["invented"]']) {
    const answers = ['OK', reply];
    const result = await study({ async chat() {
      assert.ok(answers.length);
      return { content: answers.shift() };
    } }, row);
    assert.equal(result.guided, undefined);
    assert.equal(result.direct, undefined);
  }
});

test('repair rejects blank, multiline and multi-cue responses', async () => {
  for (const content of ['[" "]', '["a","b"]', JSON.stringify(['a\nb']), '{}', 'invalid']) {
    assert.equal(await repair({ async chat() { return { content }; } }, row), null);
  }
});

test('idiom controls use matched sources and language-specific translations', () => {
  const ru = idiomControls('RU'), fr = idiomControls('FR');
  assert.deepEqual(ru.map(r => r.source), fr.map(r => r.source));
  assert.equal(ru.length, 12);
  assert.ok(ru.every((r, i) => r.draft !== fr[i].draft));
  assert.throws(() => idiomControls('EN'));
});

test('paired preference requires agreement after swapping order and hides labels', async () => {
  for (const votes of [['B', 'A'], ['B', 'B'], ['TIE', 'A'], ['A', 'B'], ['B', '?']]) {
    const requests = [];
    const result = await compare({ async chat(messages) {
      requests.push(JSON.parse(messages.at(-1).content));
      return { content: votes[requests.length - 1] };
    } }, { ...row, before: 'Wait.', after: 'Where?' }, 'candidate');
    const context = { before: 'Wait.', after: 'Where?', source: row.source };
    assert.deepEqual(requests, [
      { ...context, A: row.draft, B: 'candidate' }, { ...context, A: 'candidate', B: row.draft },
    ]);
    assert.equal(result.selected, votes.join('') === 'BA' ? 'candidate' : row.draft);
    if (votes[1] === '?') assert.equal(result.votes[1], null);
  }
  assert.deepEqual(await compare({}, row, row.draft), { votes: [], selected: row.draft });
});

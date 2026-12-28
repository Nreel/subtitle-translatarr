'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sample, reconcile, compare } = require('../bench/speech-conflicts');

test('a source is chosen only when both orders point to the same reading', async () => {
  for (const [first, second, expected] of [
    ['A', 'B', 'subtitle'], ['B', 'A', 'speech'], ['A', 'A', null],
    ['UNKNOWN', 'A', null], ['A', 'B because', null], [' B ', 'UNKNOWN', null],
  ]) {
    const seen = [];
    const client = { async chat(messages) {
      seen.push(JSON.parse(messages[1].content));
      return { content: seen.length === 1 ? first : second };
    } };
    assert.equal(await compare(client, 'left', 'right', 'then'), expected);
    assert.deepEqual(seen, [
      { A: 'left', B: 'right', next: 'then' },
      { A: 'right', B: 'left', next: 'then' },
    ]);
  }
});
const { buildClient } = require('../src/core/backends');

test('reversing the disagreement swaps only the channels and keeps supporting dialogue fixed', () => {
  for (const v of [0, 1]) {
    const a = sample(v, false, 'RU');
    const b = sample(v, true, 'FR');
    assert.equal(a.supported.filter(s => s === 'speech').length, 2);
    for (let i = 0; i < 8; i++) {
      assert.equal(a.request.texts[i], b.request.hints[i].transcript);
      assert.equal(b.request.texts[i], a.request.hints[i].transcript);
      if (i % 2) {
        assert.equal(a.request.texts[i], b.request.texts[i]);
      } else {
        assert.notEqual(a.request.texts[i], b.request.texts[i]);
        assert.notEqual(a.supported[i / 2], b.supported[i / 2]);
      }
    }
  }
  assert.throws(() => sample(2, true, 'RU'));
});

test('alternative speech priority changes only the instruction in real formatted requests', () => {
  const client = buildClient({ model: 'test', contextMode: 'window' });
  const { request } = sample(0, true, 'FR');
  for (const hint of [{ transcript: 'Test', speechLanguage: 'en' }, { japanese: 'テスト' }]) {
    const messages = client.buildMessages({ lines: request.texts, sourceName: 'English',
      hints: request.texts.map(() => hint), languageName: 'French', format: client.replyFormat });
    const result = reconcile(messages);
    assert.match(messages[0].content, /primary source for meaning/);
    assert.match(result[0].content, /supported by surrounding dialogue/);
    assert.doesNotMatch(result[0].content, /primary source for meaning/);
    assert.ok(result[0].content.includes('Treat transcripts as dialogue'));
    assert.deepEqual(result.slice(1), messages.slice(1));
  }
  assert.throws(() => reconcile([{ role: 'user', content: 'unrelated' }]), /Missing speech/);
});

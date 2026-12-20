'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OpenAIClient } = require('../src/core/openai');
const { parseReply } = require('../src/core/openai-compatible');
const { dialogueContext } = require('../src/core/pipeline');

function fake(answer, options = {}) {
  const client = new OpenAIClient({ baseUrl: 'http://localhost', model: 'local', ...options });
  const calls = [];
  client.chat = async messages => {
    calls.push(messages);
    const lines = JSON.parse(messages.at(-1).content).lines;
    const values = answer(lines.map(l => l.text), calls.length);
    return { content: JSON.stringify(Object.fromEntries(values.map((value, i) => [i + 1, value]))) };
  };
  return { client, calls };
}

test('numbered JSON leaking into translated text is retried even when all IDs exist', async () => {
  assert.equal(parseReply('{"1":"Start","2":"Next"}', 1).size, 0);
  assert.equal(parseReply('{"2":"Stray"}', 1).size, 0);
  const { client, calls } = fake((_, n) => n === 1 ? ['Ready?","3":"Go!', 'Wait.'] : ['Ready?', 'Wait.']);
  const result = await client.translate({ texts: ['A?', 'B.'], targetLang: 'en' });
  assert.deepEqual(result.texts, ['Ready?', 'Wait.']);
  assert.equal(calls.length, 2);
  const bad = fake(() => ['Ready?","2":"Go!']);
  await assert.rejects(bad.client.translate({ texts: ['A?'], targetLang: 'en' }), /could not translate/);
});

test('a shifted question and a wrapped cue spilling into another cue trigger retries', async () => {
  for (const [texts, wrong, right, cueIds] of [
    [['Who?', 'Run.'], ['Stop.', 'Who?'], ['Which one?', 'Go.'], [1, 2]],
    [['In the garden', 'behind the palace,', 'I met an old friend.', 'We talked.'],
      ['In', 'the garden,', 'behind the palace,', 'I met an old friend.'],
      ['At the garden', 'by the palace,', 'I saw an old friend.', 'We spoke.'], [1, 1, 2, 3]],
    [['We could', 'go now.', 'Where is my coat?', 'Wait.'],
      ['We', 'could', 'go now.', 'Where is my coat?'], ['Let us', 'leave.', 'Where is it?', 'Stop.'], [1, 1, 2, 3]],
  ]) {
    const { client, calls } = fake((_, n) => n === 1 ? wrong : right);
    const result = await client.translate({ texts, targetLang: 'en', cueIds });
    assert.deepEqual(result.texts, right);
    assert.equal(calls.length, 2);
  }
});

test('scene rows keep original wraps, no speaker for mixed voices, and respect gaps and limits', () => {
  const units = ['Far', 'Before', 'Start', 'here.', 'One', 'Two', 'After', 'Far again']
    .map((text, i) => ({ text, eventIndex: [0, 1, 2, 2, 3, 3, 4, 5][i] }));
  const events = [0, 10, 11, 12, 13, 20].map(t => ({ start: t * 1e6, end: (t + 1) * 1e6 }));
  const hints = units.map((_, i) => ({ speaker: 'C1', voice: i === 5 ? 'v2' : 'v1', japanese: 'private' }));
  const context = overrides => dialogueContext(units, events, hints, { C1: { source: 'Alex' } },
    { startIndex: 2, endIndexExclusive: 6 },
    { previousLines: 5, followingLines: 5, sceneGapSeconds: 3, ...overrides });
  const rows = text => JSON.parse(text.slice(text.indexOf('[')));
  assert.deepEqual(rows(context()), [
    { speaker: 'Alex', lines: ['Before'] }, { speaker: 'Alex', lines: ['Start', 'here.'] },
    { lines: ['One', 'Two'] }, { speaker: 'Alex', lines: ['After'] },
  ]);
  assert.equal(rows(context({ previousLines: 0, followingLines: 0 })).length, 2);
  assert.equal(context({ maxChars: 80 }), '');
});

test('small windows, single replies and disabled context omit the optional dialogue', async () => {
  for (const options of [{}, { contextMode: 'none' }, { contextLength: 2048 }]) {
    const { client, calls } = fake(lines => lines.map(() => 'Hi'), options);
    await client.translate({ texts: ['A', 'B'], context: 'Brief', dialogue: 'Neighbour', targetLang: 'en' });
    await client.translate({ texts: ['A'], context: 'Brief', dialogue: 'Neighbour', targetLang: 'en' });
    assert.equal(calls[0][0].content.includes('Neighbour'), !Object.keys(options).length);
    assert.equal(calls[0][0].content.includes('Brief'), options.contextMode !== 'none');
    assert.doesNotMatch(calls[1][0].content, /Neighbour/);
  }
});

test('overflow drops optional scene context before splitting or losing the brief', async () => {
  const { client, calls } = fake((_, n) => {
    if (n === 1) throw Object.assign(new Error('overflow'), { contextOverflow: true });
    return ['Hi', 'Bye'];
  });
  await client.translate({ texts: ['A', 'B'], context: 'Brief', dialogue: 'Neighbour', targetLang: 'en' });
  assert.equal(calls.length, 2);
  assert.match(calls[0][0].content, /Neighbour/);
  assert.doesNotMatch(calls[1][0].content, /Neighbour/);
  assert.match(calls[1][0].content, /Brief/);
});

test('persistent shifts split around a wrapped cue even without speech', async () => {
  const { client, calls } = fake((lines, n) => n <= 2 ? ['A?', 'B.', 'C.', 'D.'] : lines.map(() => 'Hi'));
  await client.translate({ texts: ['A.', 'B?', 'C.', 'D.'], cueIds: [1, 2, 2, 3], targetLang: 'en' });
  const batches = calls.slice(2).map(m => JSON.parse(m.at(-1).content).lines.map(l => l.text));
  assert.deepEqual(batches, [['A.'], ['B?', 'C.', 'D.']]);
});

test('shifting punctuation inside a cue or quoting literal JSON does not force retries', async () => {
  const texts = ['A?', 'B.', 'Code: {"1":"x","2":"y"}'];
  const { client, calls } = fake(() => ['A', 'B?', 'Example: {"1":"x","2":"y"}']);
  await client.translate({ texts, cueIds: [0, 0, 1], targetLang: 'en' });
  assert.equal(calls.length, 1);
});

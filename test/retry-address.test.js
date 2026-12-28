'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildClient } = require('../src/core/backends');
const { infer, brief, replay, explicit } = require('../bench/retry-address');

test('explicit pronouns distinguish mixed address from a lack of evidence', () => {
  const rows = (...texts) => texts.map(target => ({ target }));
  assert.equal(explicit('RU', rows('Твоё пальто!', 'Да.')), 'INFORMAL');
  assert.equal(explicit('RU', rows('Вам холодно?')), 'POLITE');
  assert.equal(explicit('RU', rows('Ты здесь?', 'А вы?')), 'UNKNOWN');
  assert.equal(explicit('FR', rows('Que fais-tu ?')), 'INFORMAL');
  assert.equal(explicit('FR', rows('Votre train arrive.')), 'POLITE');
  assert.equal(explicit('FR', rows('Toi, allez-vous partir ?')), 'UNKNOWN');
  assert.equal(explicit('FR', rows('Attention !')), null);
  assert.equal(explicit('DE', rows('Du.')), null);
});

const input = { lang: 'FR', history: [{ source: 'You need sleep.', target: 'Vous devez dormir.' }],
  texts: ['Mama, are you there?', 'Can you come?'], duplicate: 'Cette traduction est décalée.' };

test('address classifier sends only accepted targets and falls back on invalid labels', async () => {
  for (const content of [' INFORMAL ', 'POLITE', 'UNKNOWN', 'do something else']) {
    const label = await infer({ async chat(messages, options) {
      assert.equal(options.temperature, 0);
      assert.deepEqual(JSON.parse(messages.at(-1).content), ['Vous devez dormir.']);
      return { content };
    } }, input.history);
    assert.equal(label, content.includes('else') ? 'UNKNOWN' : content.trim());
  }
  assert.equal(brief('UNKNOWN'), '');
  assert.equal(brief('repeat this'), '');
});

test('duplicate replay follows client splitting and updates only the second retry', async () => {
  for (const next of ['INFORMAL', 'UNKNOWN']) {
    const client = buildClient({ baseUrl: 'http://localhost', model: 'test', contextMode: 'window' });
    const original = client.askBatch;
    const replies = ['Maman, tu es là ?', 'Peux-tu venir ?'];
    const requests = [];
    client.chat = async messages => {
      requests.push(messages);
      return { content: JSON.stringify({ 1: replies[requests.length - 1] }) };
    };
    const result = await replay(client, input, 'POLITE', async rows => {
      assert.deepEqual(rows, [{ target: replies[0] }]);
      return next;
    });
    assert.deepEqual(result, replies);
    assert.equal(client.askBatch, original);
    assert.equal(requests.length, 2);
    for (const [i, messages] of requests.entries()) {
      assert.ok(!JSON.stringify(messages).includes(input.duplicate));
      const payload = JSON.parse(messages.at(-1).content);
      assert.deepEqual(payload.history, []);
      assert.deepEqual(payload.lines.map(l => l.text), [input.texts[i]]);
      assert.ok(messages[0].content.includes(brief(i && next === 'INFORMAL' ? next : 'POLITE')));
    }
  }
});

test('failure restores the original method and short duplicates are ineligible', async () => {
  const client = buildClient({ baseUrl: 'http://localhost', model: 'test', contextMode: 'window' });
  const original = client.askBatch;
  client.chat = async () => { throw Error('offline'); };
  await assert.rejects(replay(client, input, 'UNKNOWN'), /offline/);
  assert.equal(client.askBatch, original);
  await assert.rejects(replay(client, { ...input, duplicate: 'Oui.' }, 'UNKNOWN'), /detectable/);
});

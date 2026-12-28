'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { OpenAICompatibleClient, OpenAICompatibleError, DEFAULT_CONTEXT_SYSTEM_PROMPT, DEFAULT_SOURCE_LANG_PROMPT, renderSourceLangPrompt, parseLanguageReply, detectServer, normalizeBaseUrl, reasoningValue, parsePartial, parseReply, detectEcho, detectShift, detectPlaceholder } = require('../src/core/openai-compatible');
const { isBackendUnavailableError } = require('../src/core/util');
const { ScanService } = require('../src/core/scan');
const { runTranslation } = require('../src/core/pipeline');
const { resolveTools } = require('../src/core/ffmpeg');
const { makeVideoFixtures, writeSidecar } = require('./helpers/fixtures');
const { startMockOpenAICompatible } = require('./helpers/mock-openai-compatible');

const tools = resolveTools();

function client(url, options = {}) {
  return new OpenAICompatibleClient({ baseUrl: url, model: 'translate-gemma-4-sub-e4b', ...options });
}

/* ---------- server discovery ---------- */

test('normalizeBaseUrl accepts bare hosts, /v1 suffixes and trailing slashes', () => {
  assert.equal(normalizeBaseUrl('localhost:1235'), 'http://localhost:1235');
  assert.equal(normalizeBaseUrl('http://localhost:1234/v1'), 'http://localhost:1234');
  assert.equal(normalizeBaseUrl('http://192.168.1.20:1234/v1/'), 'http://192.168.1.20:1234');
  assert.equal(normalizeBaseUrl('http://localhost'), 'http://localhost:1234', 'no port means the default 1234 port');
  assert.equal(normalizeBaseUrl('http://localhost:80'), 'http://localhost', 'an explicit default port is kept, not replaced');
  assert.equal(normalizeBaseUrl('   '), null);
  assert.equal(normalizeBaseUrl('not a url at all'), null);
});

test('detectServer tries the saved address first, then localhost ports', async () => {
  const mock = await startMockOpenAICompatible();
  const found = await detectServer({ candidates: ['http://127.0.0.1:9', mock.url] });
  assert.equal(found.ok, true);
  assert.equal(found.baseUrl, mock.url);
  assert.equal(found.attempts[0].ok, false, 'a dead candidate is recorded, not fatal');
  assert.ok(found.models.length > 0);

  const pinned = await detectServer({ baseUrl: mock.url, candidates: ['http://127.0.0.1:9'] });
  assert.equal(pinned.baseUrl, mock.url);

  const missed = await detectServer({ candidates: ['http://127.0.0.1:9'] });
  assert.equal(missed.ok, false);
  assert.match(missed.error, /No OpenAI-compatible server answered/);
  assert.match(missed.error, /check the server URL/);
  await mock.close();
});

test('embedding models are dropped and catalogue metadata is kept', async () => {
  const mock = await startMockOpenAICompatible();
  const { models } = await client(mock.url).listModels();
  assert.deepEqual(models.map((model) => model.id), ['translate-gemma-4-sub-e4b', 'qwen/qwen3.5-9b']);
  assert.equal(models[0].loaded, true);
  assert.equal(models[0].contextLength, 8192, 'the loaded instance context drives batching');
  assert.equal(models[0].parallel, 4);
  assert.equal(models[0].name, 'Translate Gemma4 Sub E4B');
  assert.equal(models[1].loaded, false);

  // Servers without the richer catalogue (llmster) still get a usable list.
  const bare = await startMockOpenAICompatible({ catalogue: false });
  const bareModels = await client(bare.url).listModels();
  assert.equal(bareModels.models.length, 2);
  assert.equal(bareModels.models[0].loaded, false);
  assert.equal(bareModels.models[0].contextLength, null);
  await mock.close();
  await bare.close();
});

test('detectServer probes a saved address once when it matches a candidate', async () => {
  const missed = await detectServer({ baseUrl: 'http://127.0.0.1:9/v1', candidates: ['http://127.0.0.1:9'] });
  assert.equal(missed.ok, false);
  assert.equal(missed.attempts.length, 1);
});

test('model choice prefers the pinned id, then the loaded model', () => {
  const models = [
    { id: 'a', loaded: false },
    { id: 'b', loaded: true },
    { id: 'c', loaded: false },
  ];
  assert.equal(OpenAICompatibleClient.pickModel(models, 'c').id, 'c');
  assert.equal(OpenAICompatibleClient.pickModel(models, null).id, 'b');
  assert.equal(OpenAICompatibleClient.pickModel(models, 'missing').id, 'b', 'a stale pin falls back to the loaded model');
  assert.equal(OpenAICompatibleClient.pickModel([], null), null);
});

/* ---------- batch alignment ---------- */

/** The batch a JSON request carried: `{history, lines:[{n,text}]}`. */
function batchOf(request) {
  return JSON.parse(request.lastUser);
}

test('a batch is sent as numbered JSON and comes back keyed by those numbers', async () => {
  const mock = await startMockOpenAICompatible();
  const result = await client(mock.url).translate({ texts: ['First line', 'Second line'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: First line', 'ru: Second line']);
  assert.ok(result.tokens > 0);

  const body = mock.requests[0].body;
  assert.equal(body.response_format.type, 'json_schema', 'the reply shape is constrained, not hoped for');
  assert.deepEqual(body.response_format.json_schema.schema.required, ['1', '2'], 'every line number must be answered');
  assert.deepEqual(batchOf(mock.requests[0]).lines, [{ n: 1, text: 'First line' }, { n: 2, text: 'Second line' }]);
  await mock.close();
});

test('a server that rejects the grammar degrades to JSON, and the shape is remembered', async () => {
  const mock = await startMockOpenAICompatible({ rejectSchema: true });
  const c = client(mock.url);
  const result = await c.translate({ texts: ['Alpha', 'Beta'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Alpha', 'ru: Beta']);
  assert.deepEqual(mock.requests.map((request) => request.format), ['json_schema', 'json_object'], 'the rejected shape is not asked again');
  assert.equal(c.replyFormat, 'json');
  await mock.close();
});

test('a 502 invalid-JSON gateway error degrades the reply shape without retrying the same grammar', async () => {
  const mock = await startMockOpenAICompatible({
    script: [{ status: 502, body: { error: { message: "model did not return valid JSON: Expecting ':' delimiter" } } }],
  });
  const c = client(mock.url);
  const result = await c.translate({ texts: ['Alpha', 'Beta'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Alpha', 'ru: Beta']);
  assert.deepEqual(mock.requests.map((request) => request.format), ['json_object'], 'the invalid schema reply degrades immediately');
  assert.equal(c.replyFormat, 'json');
  await mock.close();
});

test('a server that rejects every structured shape falls back to numbered text', async () => {
  const mock = await startMockOpenAICompatible({ rejectFormats: true, behavior: 'renumber' });
  const c = client(mock.url);
  const result = await c.translate({ texts: ['one', 'two', 'three'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: one', 'ru: two', 'ru: three'], 'renumbered lines are taken in position order');
  assert.deepEqual(mock.requests.map((request) => request.format), ['json_schema', 'json_object', null], 'the plain shape asks for no response_format');
  assert.equal(c.replyFormat, 'text');
  await mock.close();
});

test('a reply missing keys is halved until every line lands', async () => {
  const mock = await startMockOpenAICompatible({ behavior: 'drops' });
  const texts = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);
  const result = await client(mock.url).translate({ texts, targetLang: 'RU' });
  assert.deepEqual(result.texts, texts.map((line) => `ru: ${line}`), 'every line lands back on its own cue');
  assert.ok(mock.requests.length > 1, 'an incomplete batch is re-requested in smaller pieces');
  assert.ok(mock.requests.every((request) => request.lines.length <= 12));
  await mock.close();
});

test('glossary edits stay with the right lines after splitting and do not enter history', async t => {
  const mock = await startMockOpenAICompatible({ behavior: 'drops' });
  t.after(() => mock.close());
  const c = client(mock.url, { contextMode: 'window', historyLines: 8, temperature: 0.8 });
  const texts = Array.from({ length: 8 }, (_, i) => 'line ' + (i + 1));
  const glossaryDraft = texts.map(line => 'draft ' + line);
  const hints = texts.map((_, i) => [1, 6].includes(i) ? { termCorrection: {
    draft: glossaryDraft[i], terms: [{ source: 'line', expected: 'Zeile', preserve: false }],
  } } : {});
  const history = [{ source: 'Start', target: 'Anfang' }];
  const result = await c.translate({ texts, targetLang: 'DE', hints, glossaryDraft, history });
  const requests = mock.requests.map(req => JSON.parse(req.lastUser));
  assert.deepEqual(requests.filter(r => r.lines.length === 2).map(r => r.lines.map(l => l.text)),
    [texts.slice(0, 2), texts.slice(6)]);
  assert.equal(result.texts[3], glossaryDraft[3]);
  for (const [i, { lines, history: prior }] of requests.entries()) {
    assert.equal(mock.requests[i].body.temperature, 0);
    assert.deepEqual(prior, [{ source: 'Start', translation: 'Anfang' }]);
    assert.ok(lines.some(l => l.termCorrection));
    lines.forEach((line, j) => {
      assert.equal(line.n, j + 1);
      assert.deepEqual(line.termCorrection, hints[texts.indexOf(line.text)].termCorrection);
    });
  }
  const messages = c.buildMessages({ lines: texts, languageName: 'German', format: 'text', hints });
  assert.match(messages[0].content, /termCorrection/);
  assert.match(messages[0].content, /draft line 7/);
  assert.doesNotMatch(messages[0].content, /Speaker hints/);
});

test('only a glossary retry can fall back to a draft on unusable output or context overflow', async t => {
  const mock = await startMockOpenAICompatible({ behavior: 'empty' });
  t.after(() => mock.close());
  const c = client(mock.url);
  const req = { texts: ['Wait for Delta.'], targetLang: 'DE', glossaryDraft: ['Warte auf sie.'],
    hints: [{ termCorrection: { draft: 'Warte auf sie.', terms: [{ source: 'Delta', expected: 'Delta', preserve: true }] } }] };
  assert.deepEqual((await c.translate(req)).texts, req.glossaryDraft);
  assert.equal(mock.requests.length, 2);
  c.askBatch = async () => { throw new OpenAICompatibleError('overflow', { contextOverflow: true }); };
  assert.deepEqual((await c.translate(req)).texts, req.glossaryDraft);
  await assert.rejects(c.translate({ ...req, glossaryDraft: undefined }), /overflow/);
  c.askBatch = async () => { throw new OpenAICompatibleError('offline', { retryable: true }); };
  await assert.rejects(c.translate(req), /offline/);
  await assert.rejects(c.translate({ ...req, signal: AbortSignal.abort() }), /cancelled/);
});

test('a merged batch whose rows shifted is refused, not written onto the wrong cues', async () => {
  // Every key came back, so the reply looks complete; the tell is one row
  // repeating an earlier translation for a different source line.
  const mock = await startMockOpenAICompatible({ behavior: 'shift' });
  const texts = Array.from({ length: 8 }, (_, index) => `line ${index + 1} of the student council show`);
  const result = await client(mock.url).translate({ texts, targetLang: 'RU' });
  assert.deepEqual(result.texts, texts.map((line) => `ru: ${line}`), 'a shifted batch must never reach the cues');
  assert.ok(mock.requests.length > 1, 'the batch is halved until the guard stops firing');
  await mock.close();
});

test('an echoed batch is retried warmer and degrades to single lines', async () => {
  const mock = await startMockOpenAICompatible({ behavior: 'source' });
  const texts = ['The letters gently rise up', 'and dance before my eyes'];
  const result = await client(mock.url).translate({ texts, targetLang: 'RU' });
  assert.equal(result.texts.length, 2);
  assert.ok(mock.requests.some((request) => request.body.temperature > 0.2), 'the retry runs warmer than the echo');
  await mock.close();
});

test('a reply with no usable content is reported, not silently dropped', async () => {
  const mock = await startMockOpenAICompatible({ behavior: 'empty' });
  await assert.rejects(
    () => client(mock.url).translate({ texts: ['one', 'two'], targetLang: 'RU' }),
    (error) => error instanceof OpenAICompatibleError && /could not translate one line/.test(error.message),
  );
  await mock.close();
});

test('complete JSON keys map by number', () => {
  const map = parseReply('{"2":"Мир","1":"Привет"}', 2);
  assert.equal(map.get(0), 'Привет');
  assert.equal(map.get(1), 'Мир');
});

test('a JSON reply wrapped in prose or fences still parses', () => {
  const map = parseReply('```json\n{"1":"Привет"}\n```', 1);
  assert.equal(map.get(0), 'Привет');
});

test('complete numbering maps by number', () => {
  const map = parsePartial('1: Привет\n2: Мир', 2).map;
  assert.equal(map.get(0), 'Привет');
  assert.equal(map.get(1), 'Мир');
});

test('numbering that does not cover the batch is taken in position order', () => {
  // translate-gemma answers the right lines but numbers them from "2:"; the
  // numbers cannot identify a cue, the order can.
  const map = parsePartial('2: Привет\n3: Мир', 2).map;
  assert.equal(map.get(0), 'Привет');
  assert.equal(map.get(1), 'Мир');
});

test('a reply whose line count does not match the batch maps nothing', () => {
  assert.equal(parsePartial('1: a\n2: b\n3: c', 2).map.size, 0, 'extra content');
  assert.equal(parsePartial('1: a', 2).map.size, 0, 'dropped line');
  assert.equal(parsePartial('', 2).map.size, 0, 'empty reply');
});

test('the guards catch an echoed batch, a shifted batch and an emptied line', () => {
  assert.equal(detectEcho(['Hello there my friend', 'x'], ['Hello there my friend', 'y']), 0, 'source handed back unchanged');
  assert.equal(detectEcho(['Yes.', 'Да'], ['Yes.', 'Да']), -1, 'a short line may legitimately read the same');
  const repeated = 'the same translation again here';
  assert.equal(detectShift([], ['a different line here', 'another line here'], [repeated, repeated]), 1, 'a copy of an earlier translation');
  assert.equal(detectShift([{ source: 'earlier line here', target: repeated }], ['a different line here'], [repeated]), 0, 'history carries the original');
  assert.equal(detectPlaceholder(['Hello there', 'x'], ['...', 'y']), 0, 'punctuation is not a translation');
});

test('thinking is off by default and follows the UI choice', async () => {
  const mock = await startMockOpenAICompatible();
  await client(mock.url).translate({ texts: ['a', 'b'], targetLang: 'RU' });
  assert.equal(mock.requests[0].reasoning, 'none', 'off maps to reasoning_effort=none');
  assert.equal(mock.requests[0].thinking, false, 'off also tells the chat template to skip thinking');

  await client(mock.url, { reasoning: 'low' }).translate({ texts: ['a', 'b'], targetLang: 'RU' });
  assert.equal(mock.requests[1].reasoning, 'low');
  assert.equal(mock.requests[1].thinking, null, 'a chosen effort leaves the template alone');

  await client(mock.url, { reasoning: 'default' }).translate({ texts: ['a', 'b'], targetLang: 'RU' });
  assert.equal(mock.requests[2].reasoning, null, 'server default omits the parameter');
  assert.equal(mock.requests[2].thinking, null);
  await mock.close();
});

test('a server that rejects the thinking flag retries without it', async () => {
  const mock = await startMockOpenAICompatible({ rejectThinking: true });
  const c = client(mock.url);
  const result = await c.translate({ texts: ['a', 'b'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: a', 'ru: b']);
  assert.equal(c.thinkingKwargsUnsupported, true);
  assert.equal(mock.requests.length, 2, 'the rejected request is resent bare');
  assert.equal(mock.requests[1].thinking, null);
  await mock.close();
});

test('a thinking model that answers in prose still yields its JSON', async () => {
  const map = parseReply('Thinking:\nI considered {"1":"x"} first.\nFinal: {"1":"Привет","2":"Мир"}', 2);
  assert.equal(map.get(0), 'Привет');
  assert.equal(map.get(1), 'Мир');
});

/* ---------- sampling and extra request JSON ---------- */

test('sampling options are sent only when finite and non-null', async () => {
  const mock = await startMockOpenAICompatible();
  await client(mock.url).translate({ texts: ['Hello'], targetLang: 'RU' });
  const defaults = mock.requests[0].body;
  for (const key of ['top_p', 'top_k', 'min_p', 'repeat_penalty', 'presence_penalty', 'frequency_penalty', 'seed']) {
    assert.ok(!(key in defaults), `${key} is omitted when unset`);
  }

  const configured = client(mock.url, {
    topP: 0.9,
    topK: 40,
    minP: 0.05,
    repeatPenalty: 1.1,
    presencePenalty: 0.3,
    frequencyPenalty: 0.2,
    seed: 123,
  });
  await configured.translate({ texts: ['Hello'], targetLang: 'RU' });
  const body = mock.requests[1].body;
  assert.equal(body.top_p, 0.9);
  assert.equal(body.top_k, 40);
  assert.equal(body.min_p, 0.05);
  assert.equal(body.repeat_penalty, 1.1);
  assert.equal(body.presence_penalty, 0.3);
  assert.equal(body.frequency_penalty, 0.2);
  assert.equal(body.seed, 123);

  await client(mock.url, { topP: null, topK: undefined, seed: Number.NaN }).translate({ texts: ['Hello'], targetLang: 'RU' });
  const nulls = mock.requests[2].body;
  for (const key of ['top_p', 'top_k', 'seed']) {
    assert.ok(!(key in nulls), `${key} is omitted when null or non-finite`);
  }
  await mock.close();
});

test('extra request JSON merges after built-ins and wins for allowed keys', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, {
    topP: 0.5,
    topK: 20,
    repeatPenalty: 1.2,
    extraJson: JSON.stringify({
      top_p: 0.8,
      top_k: 30,
      repetition_penalty: 1.05,
      top_a: 0.1,
      dry_multiplier: 0.7,
    }),
  });
  await c.translate({ texts: ['Hello'], targetLang: 'RU' });
  const body = mock.requests[0].body;
  assert.equal(body.top_p, 0.8, 'extra JSON overrides the built-in top_p');
  assert.equal(body.top_k, 30, 'extra JSON overrides the built-in top_k');
  assert.equal(body.repeat_penalty, 1.2, 'built-in repeat_penalty stays unless overridden');
  assert.equal(body.repetition_penalty, 1.05, 'provider spelling passes through');
  assert.equal(body.top_a, 0.1);
  assert.equal(body.dry_multiplier, 0.7);

  const objectClient = client(mock.url, { extraJson: { min_p: 0.02 } });
  await objectClient.translate({ texts: ['Hello'], targetLang: 'RU' });
  assert.equal(mock.requests[1].body.min_p, 0.02, 'a plain object is accepted too');
  await mock.close();
});

test('invalid extra request JSON and reserved keys throw before contacting the server', async () => {
  const mock = await startMockOpenAICompatible();
  const invalid = [
    '{not json',
    '[]',
    '"text"',
    42,
    JSON.stringify({ messages: [] }),
    JSON.stringify({ model: 'other' }),
    JSON.stringify({ stream: true }),
    JSON.stringify({ response_format: { type: 'text' } }),
    JSON.stringify({ max_tokens: 10 }),
    JSON.stringify({ max_completion_tokens: 10 }),
  ];
  for (const extraJson of invalid) {
    const c = client(mock.url, { extraJson });
    await assert.rejects(
      () => c.translate({ texts: ['Hello'], targetLang: 'RU' }),
      (error) => error instanceof OpenAICompatibleError && /Extra request JSON/.test(error.message),
      `extraJson=${String(extraJson)}`,
    );
  }
  assert.equal(mock.requests.length, 0, 'no request is sent with invalid extra JSON');
  await mock.close();
});

test('a server that rejects a sampling field strips it and remembers that', async () => {
  const cases = [
    { key: 'top_p', options: { topP: 0.9 } },
    { key: 'top_k', options: { topK: 40 } },
    { key: 'min_p', options: { minP: 0.05 } },
    { key: 'repeat_penalty', options: { repeatPenalty: 1.1 } },
    { key: 'presence_penalty', options: { presencePenalty: 0.3 } },
    { key: 'frequency_penalty', options: { frequencyPenalty: 0.2 } },
    { key: 'seed', options: { seed: 123 } },
  ];
  for (const { key, options } of cases) {
    const mock = await startMockOpenAICompatible({
      script: [{ status: 400, body: { error: { message: `Unknown field '${key}' is not supported` } } }],
    });
    const c = client(mock.url, options);
    const result = await c.translate({ texts: ['Hello'], targetLang: 'RU' });
    assert.deepEqual(result.texts, ['ru: Hello']);
    assert.equal(mock.requests.length, 1, `${key}: the retry succeeds`);
    assert.ok(!(key in mock.requests[0].body), `${key} is omitted from the retried request`);
    assert.equal(c.unsupportedFields.has(key), true, `${key} is remembered`);

    await c.translate({ texts: ['Again'], targetLang: 'RU' });
    assert.ok(!(key in mock.requests[1].body), `${key} stays omitted on later requests`);
    await mock.close();
  }
});

test('a rejected sampling key from extra request JSON is removed and remembered', async () => {
  const mock = await startMockOpenAICompatible({
    script: [{ status: 400, body: { error: { message: "Invalid 'repetition_penalty' value" } } }],
  });
  const c = client(mock.url, { extraJson: '{"repetition_penalty":1.05,"top_k":40}' });
  const result = await c.translate({ texts: ['Hello'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Hello']);
  const retried = mock.requests[0].body;
  assert.ok(!('repetition_penalty' in retried));
  assert.equal(retried.top_k, 40, 'unrelated extra keys stay');
  assert.ok(!Object.prototype.hasOwnProperty.call(c.extraParams, 'repetition_penalty'));
  assert.equal(c.extraParams.top_k, 40);
  assert.equal(c.unsupportedFields.has('repetition_penalty'), true);

  await c.translate({ texts: ['Again'], targetLang: 'RU' });
  assert.ok(!('repetition_penalty' in mock.requests[1].body));
  assert.equal(mock.requests[1].body.top_k, 40);

  const extraMock = await startMockOpenAICompatible({
    script: [{ status: 400, body: { error: { message: "Unsupported parameter: 'top_k'" } } }],
  });
  const extraClient = client(extraMock.url, { extraJson: { top_k: 25, top_a: 0.1 } });
  await extraClient.translate({ texts: ['Hello'], targetLang: 'RU' });
  assert.ok(!('top_k' in extraMock.requests[0].body));
  assert.equal(extraMock.requests[0].body.top_a, 0.1);
  assert.ok(!Object.prototype.hasOwnProperty.call(extraClient.extraParams, 'top_k'));
  assert.equal(extraClient.unsupportedFields.has('top_k'), true);
  await mock.close();
  await extraMock.close();
});

test('rejected sampling fields do not consume the retry budget', async () => {
  const script = [
    { status: 400, body: { error: { message: "Invalid 'top_p' value" } } },
    { status: 400, body: { error: { message: "Invalid 'top_k' value" } } },
    { status: 400, body: { error: { message: "Invalid 'min_p' value" } } },
    { status: 400, body: { error: { message: "Invalid 'repeat_penalty' value" } } },
    { status: 400, body: { error: { message: "Invalid 'presence_penalty' value" } } },
    { status: 400, body: { error: { message: "Invalid 'frequency_penalty' value" } } },
    { status: 400, body: { error: { message: "Invalid 'seed' value" } } },
  ];
  const mock = await startMockOpenAICompatible({ script });
  const c = client(mock.url, {
    topP: 0.9,
    topK: 40,
    minP: 0.05,
    repeatPenalty: 1.1,
    presencePenalty: 0.3,
    frequencyPenalty: 0.2,
    seed: 123,
    extraJson: '{"repetition_penalty":1.05}',
  });
  const result = await c.translate({ texts: ['Hello'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Hello']);
  const body = mock.requests[0].body;
  for (const key of ['top_p', 'top_k', 'min_p', 'repeat_penalty', 'repetition_penalty', 'presence_penalty', 'frequency_penalty', 'seed']) {
    assert.ok(!(key in body), `${key} was stripped before the request succeeded`);
  }
  assert.equal(c.unsupportedFields.has('repeat_penalty'), true);
  await mock.close();
});

test('a server that rejects every optional parameter in turn still completes the request', async () => {
  const mock = await startMockOpenAICompatible({
    rejectThinking: true,
    rejectCache: true,
    script: [{ status: 400, body: { error: { message: "Invalid 'reasoning_effort' value: 'none'" } } }],
  });
  const c = client(mock.url);
  const result = await c.translate({ texts: ['a', 'b'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: a', 'ru: b']);
  assert.equal(c.reasoningUnsupported, true);
  assert.equal(c.thinkingKwargsUnsupported, true);
  assert.equal(c.cachePromptUnsupported, true);
  const last = mock.requests.at(-1);
  assert.equal(last.reasoning, null);
  assert.equal(last.thinking, null);
  assert.equal(last.cachePrompt, null);
  await mock.close();
});

test('a server that rejects the thinking parameter retries without it', async () => {
  const mock = await startMockOpenAICompatible({
    script: [{ status: 400, body: { error: { message: "Invalid 'reasoning_effort' value: 'none'" } } }],
  });
  const c = client(mock.url);
  const result = await c.translate({ texts: ['a'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: a']);
  assert.equal(c.reasoningUnsupported, true);
  assert.equal(mock.requests[0].reasoning, null, 'the retry was sent without the parameter');
  await mock.close();
});

test('a rate-limited server is retried, a rejected request is not', async () => {
  const retry = await startMockOpenAICompatible({ script: [{ status: 429 }, { status: 500 }] });
  const result = await client(retry.url).translate({ texts: ['again'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: again']);
  assert.equal(retry.requests.length, 1, 'only the successful attempt reaches the chat handler');

  const rejected = await startMockOpenAICompatible({ script: [{ status: 400, body: { error: { message: 'bad request' } } }] });
  await assert.rejects(
    () => client(rejected.url).translate({ texts: ['x'], targetLang: 'RU' }),
    (error) => error instanceof OpenAICompatibleError && error.status === 400 && !error.retryable,
  );
  await retry.close();
  await rejected.close();
});

/* ---------- context modes ---------- */

test('system mode puts the context and the instruction in every batch', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, { contextMode: 'system' });
  const options = { targetLang: 'RU', sourceLang: 'EN', targetName: 'Russian', sourceName: 'English', context: 'Yume is the president' };
  await c.translate({ texts: ['a', 'b'], ...options });
  await c.translate({ texts: ['c', 'd'], ...options });
  assert.equal(mock.requests.length, 2);
  for (const request of mock.requests) {
    assert.match(request.system, /Translate each subtitle line from English to Russian/);
    assert.match(request.system, /Yume is the president/);
    assert.equal(batchOf(request).history.length, 0, 'history is not carried in system mode');
  }
  assert.equal(requestRole(mock.requests[0], 'system'), 1);
  assert.equal(requestRole(mock.requests[0], 'user'), 1, 'the batch is one JSON message, not a replayed conversation');
  await mock.close();
});

test('none mode sends no context at all', async () => {
  const mock = await startMockOpenAICompatible();
  await client(mock.url, { contextMode: 'none' }).translate({ texts: ['a', 'b'], targetLang: 'RU', context: 'Yume is the president' });
  assert.ok(!mock.requests[0].system.includes('Yume'));
  await mock.close();
});

test('custom system prompt template fills placeholders and keeps context optional', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, {
    systemPrompt: 'Translate {{source}} -> {{target}}.\r\nCONTEXT:\r\n{{context}}\r\nJSON only.',
  });
  await c.translate({
    texts: ['a'], targetLang: 'RU', targetName: 'Russian', sourceName: 'English',
    context: 'Yume is the president',
  });
  assert.equal(
    mock.requests[0].system,
    'Translate English -> Russian.\nCONTEXT:\nTranslation brief and terminology rules (follow strictly; use character gender, relations, role and speech to choose pronouns, gender agreement and forms of address, and keep names, terms, register and style exactly as specified):\nYume is the president\nJSON only.',
  );
  await client(mock.url, {
    contextMode: 'none',
    systemPrompt: 'Only {{source}} to {{target}}. {{context}}',
  }).translate({
    texts: ['b'], targetLang: 'RU', targetName: 'Russian', sourceName: 'English',
    context: 'hidden',
  });
  assert.equal(mock.requests[1].system, 'Only English to Russian.');
  await mock.close();
});

test('window mode replays previous pairs and serialises batches', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, { contextMode: 'window', historyLines: 2 });
  assert.equal(c.sequential, true);
  await c.translate({ texts: ['one', 'two'], targetLang: 'RU' });
  await c.translate({ texts: ['three', 'four'], targetLang: 'RU', history: [{ source: 'one', target: 'ru: one' }, { source: 'two', target: 'ru: two' }] });
  const second = batchOf(mock.requests[1]);
  assert.deepEqual(second.history, [{ source: 'one', translation: 'ru: one' }, { source: 'two', translation: 'ru: two' }]);
  assert.deepEqual(second.lines, [{ n: 1, text: 'three' }, { n: 2, text: 'four' }]);

  // A lone line is asked without history: translation-tuned models echo it.
  await c.translate({ texts: ['five'], targetLang: 'RU', history: [{ source: 'three', target: 'ru: three' }] });
  assert.equal(batchOf(mock.requests[2]).history.length, 0);
  await mock.close();
});

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)),
  };
}

function slowResponse(signal, payload) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(JSON.stringify(payload)), 200);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      }, { once: true });
    }),
  };
}

test('an already-aborted signal cancels before contacting the server', async () => {
  let calls = 0;
  const c = new OpenAICompatibleClient({
    baseUrl: 'http://localhost:1234',
    model: 'm',
    fetch: async () => {
      calls += 1;
      return jsonResponse({ data: [{ id: 'm' }] });
    },
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(c.translate({ texts: ['one'], targetLang: 'RU', signal: controller.signal }), /cancelled/);
  await assert.rejects(c.listModels({ signal: controller.signal }), /cancelled/);
  assert.equal(calls, 0);
});

test('request timeout also covers reading the response body', async () => {
  const c = new OpenAICompatibleClient({
    baseUrl: 'http://localhost:1234',
    model: 'm',
    timeout: 25,
    fetch: async (url, init) => slowResponse(init.signal, { data: [] }),
  });
  await assert.rejects(
    c.request('/v1/models'),
    (error) => error instanceof OpenAICompatibleError && /timed out/i.test(error.message) && error.retryable,
  );
});

test('aborting while the response body is downloading rejects as cancelled', async () => {
  const controller = new AbortController();
  const c = new OpenAICompatibleClient({
    baseUrl: 'http://localhost:1234',
    model: 'm',
    fetch: async (url, init) => {
      const response = slowResponse(init.signal, { data: [] });
      setTimeout(() => controller.abort(), 10);
      return response;
    },
  });
  await assert.rejects(c.request('/v1/models', { signal: controller.signal }), /cancelled/);
});

test('an unreadable success response is reported', async () => {
  const c = new OpenAICompatibleClient({
    baseUrl: 'http://localhost:1234',
    model: 'm',
    fetch: async () => jsonResponse('<html>gateway</html>'),
  });
  await assert.rejects(
    c.request('/v1/models'),
    (error) => error instanceof OpenAICompatibleError && /unreadable/i.test(error.message),
  );
});

test('listModels propagates cancellation from the catalogue probe', async () => {
  const controller = new AbortController();
  let calls = 0;
  const c = new OpenAICompatibleClient({
    baseUrl: 'http://localhost:1234',
    model: 'm',
    fetch: async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ data: [{ id: 'm' }] });
      controller.abort();
      throw new Error('socket closed');
    },
  });
  await assert.rejects(c.listModels({ signal: controller.signal }), /cancelled/);
});

test('a zero continuity window sends no history', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, { contextMode: 'window', historyLines: 0 });
  await c.translate({
    texts: ['one', 'two'],
    targetLang: 'RU',
    history: [{ source: 'old', target: 'ru: old' }],
  });
  assert.equal(batchOf(mock.requests[0]).history.length, 0);
  await mock.close();
});

test('a prompt that does not fit the context window is refused before sending', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, { contextLength: 1200 });
  const huge = 'word '.repeat(1500);
  await assert.rejects(
    c.translate({ texts: [huge], targetLang: 'RU' }),
    (error) => error instanceof OpenAICompatibleError && error.contextOverflow,
  );
  assert.equal(mock.requests.length, 0);
  await mock.close();
});

function requestRole(request, role) {
  return request.messages.filter((message) => message.role === role).length;
}

test('batch size follows the model context window and shrinks with context and history', () => {
  const tiny = client('http://localhost:1234', { contextLength: 900 });
  const normal = client('http://localhost:1234', { contextLength: 2000 });
  assert.ok(tiny.batchLimits().bytes < normal.batchLimits().bytes, 'a small loaded context means smaller batches');
  assert.ok(tiny.batchLimits().lines < normal.batchLimits().lines, 'and fewer lines per batch');
  const big = client('http://localhost:1234', { contextLength: 16_000 });
  const huge = client('http://localhost:1234', { contextLength: 131_072 });
  assert.ok(big.batchLimits().bytes > normal.batchLimits().bytes, 'roomier context means bigger batches up to the cap');
  assert.equal(huge.batchLimits().bytes, big.batchLimits().bytes, 'batches stay capped so quality holds');
  assert.ok(normal.batchLimits({ context: 'x'.repeat(1200) }).bytes < normal.batchLimits().bytes, 'context text eats into the batch');
  assert.ok(normal.batchLimits({ history: Array.from({ length: 12 }, () => ({ source: 'a'.repeat(60), target: 'b'.repeat(60) })) }).bytes < normal.batchLimits().bytes, 'history eats into the batch too');
  const crowded = normal.batchLimits({ history: Array.from({ length: 12 }, () => ({ source: 'a'.repeat(600), target: 'b'.repeat(600) })) });
  assert.ok(crowded.bytes >= 240 && crowded.lines >= 1, 'never drops below one usable batch');
});

test('a request never asks for more tokens than the context window has left', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, { contextLength: 1200 });
  const texts = Array.from({ length: 24 }, (_, index) => `line ${index} ${(index + 1) * 20} characters of subtitle text padded out`.slice(0, 90));
  const result = await c.translate({ texts, targetLang: 'RU' });
  assert.equal(result.texts.length, texts.length);
  assert.ok(result.texts.every((text) => text && text.length > 0), 'every line came back');
  for (const request of mock.requests) {
    assert.ok(request.maxTokens > 0 && request.maxTokens <= 1200, `reply budget ${request.maxTokens} fits the 1200-token window`);
  }
  await mock.close();
});

test('a batch too large for the window is split before anything is sent', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, { contextLength: 1024 });
  const texts = Array.from({ length: 16 }, (_, index) => `${index} `.repeat(40) + 'long subtitle line');
  const result = await c.translate({ texts, targetLang: 'RU' });
  assert.equal(result.texts.length, texts.length);
  assert.ok(mock.requests.length > 1, 'the oversized batch was split into several requests');
  for (const request of mock.requests) {
    assert.ok(request.maxTokens <= 1024, 'no request asks past the window');
  }
  await mock.close();
});

test('a server that refuses a batch for context halves it instead of retrying', async () => {
  const mock = await startMockOpenAICompatible({
    script: [{ status: 500, body: { error: { message: 'Context size has been exceeded.' } } }],
  });
  const c = client(mock.url, { contextLength: 4096 });
  const result = await c.translate({ texts: ['one', 'two', 'three', 'four'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: one', 'ru: two', 'ru: three', 'ru: four']);
  assert.equal(mock.requests.length, 2, 'the refused batch was split, not sent again verbatim');
  assert.equal(mock.requests[0].lines.length, 2);
  assert.equal(mock.requests[1].lines.length, 2);
  await mock.close();
});

test('the thinking parameter follows the values the server advertises', async () => {
  assert.equal(reasoningValue('off', ['off', 'on']), 'off', 'catalogues that advertise off/on');
  assert.equal(reasoningValue('low', ['off', 'on']), 'on', 'a requested effort maps onto the only thinking value it has');
  assert.equal(reasoningValue('off', []), 'none', 'a server that lists nothing keeps the OpenAI-style value');
  assert.equal(reasoningValue('default', ['off', 'on']), undefined, 'server default sends nothing');

  const mock = await startMockOpenAICompatible();
  await client(mock.url, { reasoning: 'off', reasoningOptions: ['off', 'on'] }).translate({ texts: ['a'], targetLang: 'RU' });
  assert.equal(mock.requests[0].reasoning, 'off', 'a value the server does not list would be ignored silently');
  await mock.close();
});

test('cache_prompt is sent, and dropped when the server rejects it', async () => {
  const mock = await startMockOpenAICompatible();
  await client(mock.url).translate({ texts: ['a', 'b'], targetLang: 'RU' });
  assert.equal(mock.requests[0].cachePrompt, true, 'llama.cpp reuses the shared prompt prefix');
  await mock.close();

  const rejecting = await startMockOpenAICompatible({ rejectCache: true });
  const c = client(rejecting.url);
  await c.translate({ texts: ['a', 'b'], targetLang: 'RU' });
  assert.equal(c.cachePromptUnsupported, true);
  assert.equal(rejecting.requests[0].cachePrompt, true, 'the first attempt asked for KV reuse');
  assert.equal(rejecting.requests[1].cachePrompt, null, 'the retry went without the flag');
  await c.translate({ texts: ['c'], targetLang: 'RU' });
  assert.equal(rejecting.requests[2].cachePrompt, null, 'later batches stop asking for it');
  await rejecting.close();
});

/* ---------- pipeline integration ---------- */

async function setupRun({ behavior = 'faithful', chatDelayMs = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-lm-'));
  await makeVideoFixtures(dir);
  writeSidecar(dir, 'video.th.srt'); // a track outside the base map, mapped for model translation

  const scan = new ScanService({ tools, cacheDir: path.join(dir, '.cache') });
  const { files } = await scan.scan({ folder: dir });
  const mock = await startMockOpenAICompatible({ behavior, chatDelayMs });
  return { dir, files, tracks: files[0].tracks, scan, mock, events: [] };
}

function jobs(tracks) {
  return tracks.map((track) => ({ track, sourceLang: track.language?.code ?? null }));
}

test('OpenAI-compatible translation writes sidecars and counts tokens', async () => {
  const ctx = await setupRun();
  const client = new OpenAICompatibleClient({ baseUrl: ctx.mock.url, model: 'translate-gemma-4-sub-e4b', contextLength: 8192 });
  const result = await runTranslation({
    jobs: jobs(ctx.tracks),
    targetLang: 'RU',
    context: 'student council anime',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    batchBytes: client.batchLimits({ context: 'student council anime' }).bytes,
    batchLines: client.batchLimits({ context: 'student council anime' }).lines,
    engineLabel: 'OpenAI-compatible',
    emit: (event) => ctx.events.push(event),
  });

  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.ok(result.tokensUsed > 0, 'token usage is reported for the local run');
  assert.equal(result.billedChars, 0, 'nothing is billed locally');

  const written = fs.readFileSync(result.results[0].target, 'utf8');
  assert.match(written, /ru: Hello, world/, 'ASS markup is dropped and the line is translated');
  assert.ok(ctx.events.some((event) => event.type === 'state' && event.state === 'contacting OpenAI-compatible'));
  await ctx.mock.close();
});

test('small context windows split a track into several requests', async () => {
  const ctx = await setupRun();
  const client = new OpenAICompatibleClient({ baseUrl: ctx.mock.url, model: 'translate-gemma-4-sub-e4b', contextLength: 600 });
  await runTranslation({
    jobs: jobs(ctx.tracks.slice(0, 1)),
    targetLang: 'RU',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    batchBytes: 24,
    emit: () => {},
  });
  assert.ok(ctx.mock.requests.length > 1, 'the track was sent in batches');
  const lines = ctx.mock.requests.flatMap((request) => batchOf(request).lines.map((line) => line.text));
  assert.equal(new Set(lines).size, lines.length, 'no line is translated twice');
  await ctx.mock.close();
});

test('continuity mode sends batches in order with the previous lines attached', async () => {
  const ctx = await setupRun();
  const cues = Array.from({ length: 14 }, (_, index) => `${index + 1}\n00:00:0${index % 10},000 --> 00:00:0${(index % 10) + 1},500\nLine ${index + 1} of the student council show`).join('\n\n');
  writeSidecar(ctx.dir, 'video.th.srt', cues);
  const rescan = await ctx.scan.scan({ folder: ctx.dir });
  const track = rescan.files[0].tracks.find((item) => item.kind === 'sidecar' && item.fileName === 'video.th.srt');

  const client = new OpenAICompatibleClient({
    baseUrl: ctx.mock.url,
    model: 'translate-gemma-4-sub-e4b',
    contextMode: 'window',
    historyLines: 4,
    contextLength: 600,
  });
  await runTranslation({
    jobs: [{ track, sourceLang: 'TH' }],
    targetLang: 'RU',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    batchBytes: 120,
    historyLines: 4,
    emit: () => {},
  });

  assert.ok(ctx.mock.requests.length > 1, 'the long track is sent in batches');
  const batches = ctx.mock.requests.map((request) => batchOf(request));
  const multiLine = batches.filter((batch) => batch.lines.length > 1);
  assert.ok(multiLine.length > 0, 'continuity needs batches bigger than one line');
  for (const batch of multiLine.slice(1)) {
    assert.ok(batch.history.length > 0, 'the previous lines are attached');
    assert.ok(batch.history.length <= 4, 'the window stays bounded');
    assert.ok(batch.history.every((pair) => pair.translation && pair.source), 'history holds source and translation');
  }
  const order = batches.map((batch) => batch.lines.map((line) => line.text)).flat();
  assert.equal(new Set(order).size, order.length, 'batches run in order without overlap');
  await ctx.mock.close();
});

test('a cancelled OpenAI-compatible run stops cleanly', async () => {
  const ctx = await setupRun({ chatDelayMs: 200 });
  const controller = new AbortController();
  const client = new OpenAICompatibleClient({ baseUrl: ctx.mock.url, model: 'translate-gemma-4-sub-e4b', contextLength: 400 });
  const run = runTranslation({
    jobs: jobs(ctx.tracks),
    targetLang: 'RU',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    batchBytes: client.batchLimits().bytes,
    signal: controller.signal,
    emit: (event) => ctx.events.push(event),
  });
  setTimeout(() => controller.abort(), 30);

  const result = await run;
  assert.equal(result.cancelled, true);
  assert.ok(ctx.events.some((event) => event.type === 'state' && event.state === 'stopped'));
  await ctx.mock.close();
});

/* ---------- context draft generation ---------- */

test('generateContext drafts a structured profile from sampled lines', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url);
  const draft = await c.generateContext({
    texts: ['Yume joins the student council.', 'SOS Brigade meets after school.'],
    targetLang: 'RU',
    targetName: 'Russian',
    sourceLang: 'EN',
    sourceName: 'English',
  });

  assert.deepEqual(draft, {
    synopsis: 'Students run a radio club.',
    genre: 'school comedy',
    tone: 'light',
    setting: 'high school',
    characters: [{
      source: 'Yume',
      target: 'Юмэ',
      gender: 'female',
      role: '',
      relations: '',
      speech: '',
      notes: 'club president',
    }],
    glossary: [{ source: 'student council', target: 'школьный совет' }],
    noTranslate: ['SOS Brigade'],
  });
  assert.equal(mock.requests.length, 1);
  const request = mock.requests[0];
  assert.equal(request.format, 'json_schema');
  assert.equal(request.contextRequest, true);
  assert.ok(request.body.max_tokens > 4096 && request.body.max_tokens <= 8192, 'context budget is raised but clamped to the model window');
  const schema = request.body.response_format.json_schema.schema;
  assert.deepEqual(schema.properties.characters.items.required, [
    'source', 'target', 'gender', 'role', 'relations', 'speech', 'notes',
  ]);
  assert.deepEqual(schema.properties.addressRules.items.properties.form.enum, ['ты', 'вы']);
  assert.match(request.system, /addressRules.*each supported direction/);
  assert.equal(schema.properties.characters.maxItems, 20);
  assert.equal(schema.properties.characters.items.properties.source.maxLength, 100);
  assert.equal(schema.properties.characters.items.properties.target.maxLength, 100);
  assert.equal(schema.properties.characters.items.properties.gender.maxLength, 40);
  assert.equal(schema.properties.characters.items.properties.role.maxLength, 120);
  assert.equal(schema.properties.characters.items.properties.relations.maxLength, 300);
  assert.equal(schema.properties.characters.items.properties.speech.maxLength, 300);
  assert.equal(schema.properties.characters.items.properties.notes.maxLength, 300);
  assert.equal(schema.properties.synopsis.maxLength, 1200);
  assert.equal(schema.properties.genre.maxLength, 120);
  assert.equal(schema.properties.tone.maxLength, 120);
  assert.equal(schema.properties.setting.maxLength, 600);
  assert.equal(schema.properties.glossary.maxItems, 50);
  assert.equal(schema.properties.glossary.items.properties.source.maxLength, 100);
  assert.equal(schema.properties.glossary.items.properties.target.maxLength, 100);
  assert.equal(schema.properties.noTranslate.maxItems, 40);
  assert.equal(schema.properties.noTranslate.items.maxLength, 100);
  assert.match(request.system, /relations and speech are each ONE plain string/i);
  assert.match(request.system, /translation context profile/i);
  assert.match(request.system, /Prioritise character information/i);
  assert.match(request.system, /gender, role\/position, relationships/i);
  assert.match(request.system, /speech style\/register/i);
  const payload = JSON.parse(request.lastUser);
  assert.deepEqual(payload.lines, ['Yume joins the student council.', 'SOS Brigade meets after school.']);
  assert.equal(payload.target_language, 'Russian');
  assert.equal('metadata' in payload, false);
  await mock.close();
});

test('generateContext includes title metadata in the prompt and user JSON', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url);
  const metadata = {
    providerId: 'anilist',
    providerName: 'AniList',
    id: '1',
    title: 'Re:ZERO - Starting Life in Another World',
    originalTitle: 'Re:ゼロから始める異世界生活',
    altTitles: ['Re:Zero'],
    year: 2016,
    kind: 'anime',
    overview: 'A student is summoned to another world.',
    genres: ['fantasy', 'drama'],
    tags: ['isekai'],
    characters: [{
      name: 'Subaru Natsuki',
      nativeName: 'ナツキ・スバル',
      role: 'MAIN',
      description: 'A student summoned to another world.',
      gender: 'male',
      age: '17',
      aliases: ['Subaru'],
    }],
    creators: ['Tappei Nagatsuki'],
    episode: { season: 1, episode: 1, title: 'The End of the Beginning', overview: '' },
    url: 'https://anilist.co/anime/1',
  };
  const draft = await c.generateContext({
    texts: ['Yume joins the student council.'],
    targetLang: 'RU',
    targetName: 'Russian',
    sourceLang: 'EN',
    sourceName: 'English',
    metadata,
  });

  assert.equal(draft.genre, 'school comedy');
  assert.equal(mock.requests.length, 1);
  const [request] = mock.requests;
  const payload = JSON.parse(request.lastUser);
  assert.deepEqual(payload.metadata, metadata);
  assert.deepEqual(payload.lines, ['Yume joins the student council.']);
  assert.match(request.system, /English to Russian/);
  assert.match(request.system, /target-language \(Russian\)/);
  assert.match(request.system, /title metadata/i);
  assert.match(request.system, /metadata together with the subtitle lines/i);
  assert.doesNotMatch(request.system, /No title metadata was supplied/);
  assert.doesNotMatch(request.system, /\{\{/);
  assert.match(request.system, /actually appear or are clearly relevant/i);
  assert.match(request.system, /target-language/i);
  assert.match(request.system, /characters with gender, age, role, aliases and description/i);
  assert.match(request.system, /primary source for gender, role\/position, relationships and speech style/i);
  assert.match(request.system, /when multiple sources conflict, prefer the more specific and detailed description/i);
  await mock.close();
});

test('source-language confirmation prompt renders placeholders and parses replies', () => {
  assert.match(DEFAULT_SOURCE_LANG_PROMPT, /\{\{tag\}\}/);
  assert.match(DEFAULT_SOURCE_LANG_PROMPT, /\{\{languages\}\}/);
  assert.match(DEFAULT_SOURCE_LANG_PROMPT, /ONLY a JSON object/i);
  assert.equal(
    renderSourceLangPrompt('CUSTOM {{ tag }} | {{ LANGUAGES }}', { tag: 'JA', languages: 'EN=English' }),
    'CUSTOM JA | EN=English',
  );
  const defaultRendered = renderSourceLangPrompt('', { tag: 'JA' });
  assert.match(defaultRendered, /says JA/);
  assert.match(defaultRendered, /EN=English/);
  assert.deepEqual(parseLanguageReply('{"language":"English","language_name":"English"}'), { code: 'EN', name: 'English' });
  assert.deepEqual(parseLanguageReply('```json\n{"language":"ja","language_name":"Japanese"}\n```'), { code: 'JA', name: 'Japanese' });
  assert.deepEqual(parseLanguageReply('{"language":"pt-BR"}'), { code: 'PT', name: 'Portuguese' });
  assert.deepEqual(parseLanguageReply('{"language":"eng"}'), { code: 'EN', name: 'English' });
  assert.deepEqual(parseLanguageReply('English (EN)'), { code: 'EN', name: 'English' });
  assert.deepEqual(parseLanguageReply('Language: Japanese'), { code: 'JA', name: 'Japanese' });
  assert.equal(parseLanguageReply('Klingon'), null);
  assert.equal(parseLanguageReply(''), null);
});

test('detectLanguage sends sampled lines and custom prompt, with format fallback and invalid fallback', async () => {
  const mock = await startMockOpenAICompatible({
    catalogue: false,
    detectedLanguage: { language: 'English', language_name: 'English' },
  });
  const c = client(mock.url);
  const result = await c.detectLanguage({
    texts: ['Hello, world.', 'What are you doing?'],
    tag: 'JA',
    prompt: 'CUSTOM {{tag}} | {{languages}}',
  });
  assert.equal(result.code, 'EN');
  assert.equal(result.name, 'English');
  assert.ok(result.tokens > 0);
  assert.equal(mock.requests.length, 1);
  const request = mock.requests[0];
  assert.equal(request.languageRequest, true);
  assert.match(request.system, /^CUSTOM JA \| /);
  assert.equal(request.format, 'json_schema');
  assert.equal(request.body.temperature, 0);
  assert.deepEqual(JSON.parse(request.lastUser), {
    track_tag: 'JA',
    lines: ['Hello, world.', 'What are you doing?'],
  });
  await mock.close();

  const plain = await startMockOpenAICompatible({
    catalogue: false,
    rejectFormats: true,
    detectedLanguage: { language: 'Japanese', language_name: 'Japanese' },
  });
  const parsed = await client(plain.url).detectLanguage({ texts: ['こんにちは'], tag: null });
  assert.equal(parsed.code, 'JA');
  assert.equal(parsed.name, 'Japanese');
  assert.deepEqual(plain.requests.map((entry) => entry.format), ['json_schema', 'json_object', null]);
  assert.deepEqual(JSON.parse(plain.requests[2].lastUser), { track_tag: null, lines: ['こんにちは'] });
  await plain.close();

  const empty = await startMockOpenAICompatible({ catalogue: false, behavior: 'empty' });
  assert.equal(await client(empty.url).detectLanguage({ texts: ['Hello'], tag: 'JA' }), null);
  await empty.close();
});

test('generateContext default prompt renders languages and no-metadata instructions', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url);
  assert.equal(c.contextSystemPrompt, '');
  assert.match(DEFAULT_CONTEXT_SYSTEM_PROMPT, /\{\{source\}\}/);
  assert.match(DEFAULT_CONTEXT_SYSTEM_PROMPT, /\{\{target\}\}/);
  assert.match(DEFAULT_CONTEXT_SYSTEM_PROMPT, /\{\{metadata\}\}/);
  assert.match(
    DEFAULT_CONTEXT_SYSTEM_PROMPT,
    /noTranslate ONLY for terms that must stay in the source language\/script unchanged/i,
  );
  assert.match(
    DEFAULT_CONTEXT_SYSTEM_PROMPT,
    /do NOT put character names or glossary terms that have target-language.*renderings in noTranslate/i,
  );

  await c.generateContext({
    texts: ['Yume joins the student council.'],
    targetLang: 'RU',
    targetName: 'Russian',
    sourceLang: 'EN',
    sourceName: 'English',
  });

  const request = mock.requests[0];
  assert.equal(request.contextRequest, true);
  assert.match(request.system, /English to Russian/);
  assert.match(request.system, /translation context profile/i);
  assert.match(request.system, /No title metadata was supplied; base everything only on the supplied lines/);
  assert.doesNotMatch(request.system, /title metadata \(title/i);
  assert.doesNotMatch(request.system, /\{\{/);
  await mock.close();
});

test('generateContext renders a custom contextSystemPrompt template', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, {
    contextSystemPrompt: '  CUSTOM {{ source }} -> {{TARGET}}\r\n{{ metadata }}  ',
  });
  assert.equal(c.contextSystemPrompt, 'CUSTOM {{ source }} -> {{TARGET}}\n{{ metadata }}');

  await c.generateContext({
    texts: ['Yume joins the student council.'],
    targetLang: 'RU',
    targetName: 'Russian',
    sourceLang: 'EN',
    sourceName: 'English',
  });
  let request = mock.requests[0];
  assert.equal(request.contextRequest, true, 'mock recognizes the custom prompt by its user payload');
  assert.match(request.system, /^CUSTOM English -> Russian\nNo title metadata was supplied;/);
  assert.doesNotMatch(request.system, /\{\{/);
  assert.equal(request.system.includes('translation context profile'), false);

  await c.generateContext({
    texts: ['Yume joins the student council.'],
    targetLang: 'RU',
    targetName: 'Russian',
    sourceLang: 'EN',
    sourceName: 'English',
    metadata: { title: 'Re:ZERO', overview: 'Another world.' },
  });
  request = mock.requests[1];
  assert.equal(request.contextRequest, true);
  assert.match(request.system, /^CUSTOM English -> Russian\nTitle metadata \(title,/);
  assert.match(request.system, /metadata together with the subtitle lines/i);
  assert.match(request.system, /target-language \(Russian\) renderings/);
  assert.doesNotMatch(request.system, /No title metadata was supplied/);
  assert.doesNotMatch(request.system, /\{\{/);
  assert.equal(JSON.parse(request.lastUser).metadata.title, 'Re:ZERO');
  await mock.close();
});

test('generateContext falls back to the default prompt for whitespace contextSystemPrompt', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url, { contextSystemPrompt: ' \r\n\t ' });
  assert.equal(c.contextSystemPrompt, '');

  await c.generateContext({ texts: ['a line'], targetLang: 'RU' });
  const request = mock.requests[0];
  assert.equal(request.contextRequest, true);
  assert.match(request.system, /translation context profile/i);
  assert.match(request.system, /the source language/);
  assert.match(request.system, /No title metadata was supplied/);
  await mock.close();
});

test('generateContext accepts empty subtitle lines when metadata is supplied', async () => {
  const mock = await startMockOpenAICompatible();
  const c = client(mock.url);
  const metadata = {
    title: 'Re:ZERO',
    overview: 'Another world.',
    genres: ['fantasy'],
    characters: [],
  };
  const draft = await c.generateContext({
    texts: [],
    targetLang: 'RU',
    targetName: 'Russian',
    sourceLang: 'EN',
    sourceName: 'English',
    metadata,
  });

  assert.equal(draft.genre, 'school comedy');
  assert.equal(mock.requests.length, 1);
  const payload = JSON.parse(mock.requests[0].lastUser);
  assert.deepEqual(payload.lines, []);
  assert.deepEqual(payload.metadata, metadata);
  assert.match(mock.requests[0].system, /title metadata/i);
  await mock.close();
});

test('generateContext falls back to json_object when the grammar is rejected', async () => {
  const mock = await startMockOpenAICompatible({ rejectSchema: true });
  const c = client(mock.url);
  const draft = await c.generateContext({ texts: ['a line'], targetLang: 'RU' });
  assert.equal(draft.synopsis, 'Students run a radio club.');
  assert.equal(mock.requests.length, 2);
  assert.equal(mock.requests[0].format, 'json_schema');
  assert.equal(mock.requests[1].format, 'json_object');
  assert.ok(mock.requests[1].body.max_tokens > 4096 && mock.requests[1].body.max_tokens <= 8192);
  await mock.close();
});

test('generateContext maps legacy character field names onto the new fields', async () => {
  const mock = await startMockOpenAICompatible({
    draft: {
      synopsis: 'Students run a radio club.',
      genre: '',
      tone: '',
      setting: '',
      characters: [{
        name: 'Subaru',
        translation: 'Субару',
        gender: 'male',
        position: 'protagonist',
        relationships: 'allied with Emilia',
        speechStyle: 'informal, nicknames',
        register: 'generic',
        notes: 'summoned student',
      }],
      glossary: [],
      noTranslate: [],
    },
  });
  const c = client(mock.url);
  const draft = await c.generateContext({ texts: ['a line'], targetLang: 'RU' });
  assert.deepEqual(draft.characters, [{
    source: 'Subaru',
    target: 'Субару',
    gender: 'male',
    role: 'protagonist',
    relations: 'allied with Emilia',
    speech: 'informal, nicknames',
    notes: 'summoned student',
  }]);
  await mock.close();
});

test('generateContext falls back quickly after a 502 structured-output error without retrying', async () => {
  const mock = await startMockOpenAICompatible({
    script: [{ status: 502, body: { error: { message: 'structured output incomplete: finish_reason=length' } } }],
  });
  const c = client(mock.url);
  const draft = await c.generateContext({ texts: ['a line'], targetLang: 'RU' });
  assert.equal(draft.synopsis, 'Students run a radio club.');
  assert.equal(mock.requests.length, 1, 'the structured 502 is attempted once, not retried in chat');
  assert.equal(mock.requests[0].format, 'json_object');
  await mock.close();
});

test('generateContext falls back when the server rejects malformed structured JSON', async () => {
  const mock = await startMockOpenAICompatible({
    script: [{ status: 502, body: { error: { message: 'model did not return valid JSON: duplicate JSON key: source' } } }],
  });
  const c = client(mock.url);
  const draft = await c.generateContext({ texts: ['a line'], targetLang: 'RU' });
  assert.equal(draft.synopsis, 'Students run a radio club.');
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].format, 'json_object');
  await mock.close();
});

test('generateContext falls back to plain JSON when structured reply shapes fail', async () => {
  const structured = { status: 502, body: { error: { message: 'structured output incomplete: finish_reason=length' } } };
  const mock = await startMockOpenAICompatible({ script: [structured, { ...structured }] });
  const c = client(mock.url);
  const draft = await c.generateContext({ texts: ['a line'], targetLang: 'RU' });
  assert.equal(draft.synopsis, 'Students run a radio club.');
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].format, null, 'plain fallback asks for no response_format');
  assert.ok(mock.requests[0].body.max_tokens > 4096 && mock.requests[0].body.max_tokens <= 8192);
  await mock.close();
});

test('generateContext reports a readable error when all reply shapes fail', async () => {
  const structured = { status: 502, body: { error: { message: 'structured output incomplete: finish_reason=length' } } };
  const mock = await startMockOpenAICompatible({ script: [structured, { ...structured }, { ...structured }] });
  const c = client(mock.url);
  await assert.rejects(
    c.generateContext({ texts: ['a line'], targetLang: 'RU' }),
    (error) => error instanceof OpenAICompatibleError
      && /returned 502/i.test(error.message)
      && /structured output/i.test(error.message),
  );
  await mock.close();
});

test('generateContext throws OpenAICompatibleError when the reply is unusable', async () => {
  const mock = await startMockOpenAICompatible({ behavior: 'empty' });
  const c = client(mock.url);
  await assert.rejects(
    c.generateContext({ texts: ['a line'], targetLang: 'RU' }),
    (error) => error instanceof OpenAICompatibleError && /unusable|empty/i.test(error.message),
  );
  await mock.close();
});

test('generateContext works through the OpenAI-compatible client', async () => {
  const { OpenAIClient } = require('../src/core/openai');
  const mock = await startMockOpenAICompatible();
  const c = new OpenAIClient({ baseUrl: mock.url, model: 'gpt-test', apiKey: 'sk-test' });
  const metadata = { title: 'Re:ZERO', overview: 'Another world.', genres: ['fantasy'] };
  const draft = await c.generateContext({
    texts: ['a line'],
    targetLang: 'RU',
    targetName: 'Russian',
    metadata,
  });
  assert.equal(draft.genre, 'school comedy');
  assert.equal(mock.requests[0].contextRequest, true);
  assert.deepEqual(JSON.parse(mock.requests[0].lastUser).metadata, metadata);
  assert.match(mock.requests[0].system, /title metadata/i);
  await mock.close();
});

test('OpenAI-compatible generateContext falls back on 502 structured output without retrying', async () => {
  const { OpenAIClient } = require('../src/core/openai');
  const mock = await startMockOpenAICompatible({
    script: [{ status: 502, body: { error: { message: 'structured output incomplete: finish_reason=length' } } }],
  });
  const c = new OpenAIClient({ baseUrl: mock.url, model: 'gpt-test', apiKey: 'sk-test' });
  const draft = await c.generateContext({ texts: ['a line'], targetLang: 'RU' });
  assert.equal(draft.genre, 'school comedy');
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].format, 'json_object');
  assert.ok(mock.requests[0].body.max_tokens > 4096 && mock.requests[0].body.max_tokens <= 8192);
  await mock.close();
});

test('system context prompt calls the brief terminology rules to follow strictly', async () => {
  const mock = await startMockOpenAICompatible();
  await client(mock.url, { contextMode: 'system' }).translate({ texts: ['a'], targetLang: 'RU', context: 'brief' });
  const { system } = mock.requests[0];
  assert.match(system, /follow strictly/i);
  assert.match(system, /brief/);
  assert.match(system, /character details \(gender, relations, role, speech\)/i);
  assert.match(system, /glossary and do-not-translate terms exactly as written/i);
  assert.match(system, /character gender, relations, role and speech to choose pronouns, gender agreement and forms of address/i);
  await mock.close();
});

test('isBackendUnavailableError only treats retryable OpenAI-compatible failures as backend outages', () => {
  assert.equal(isBackendUnavailableError(new OpenAICompatibleError('Mock request timed out', { retryable: true })), true);
  assert.equal(isBackendUnavailableError(new OpenAICompatibleError('Mock returned an unusable context draft')), false);
  assert.equal(isBackendUnavailableError(new OpenAICompatibleError('Mock returned an empty context draft', { status: null })), false);
  assert.equal(isBackendUnavailableError(new OpenAICompatibleError('Mock returned 502: structured output incomplete', {
    status: 502,
    retryable: false,
  })), false);
  assert.equal(isBackendUnavailableError(new Error('fetch failed')), true);
  assert.equal(isBackendUnavailableError(new Error('Cannot reach Mock at http://127.0.0.1:1234')), true);
  const flagged = new Error('wrapped backend outage');
  flagged.retryableBackend = true;
  assert.equal(isBackendUnavailableError(flagged), true);
});

test('generateContext reports the finish reason for unusable and empty context drafts', async () => {
  const unusable = {
    status: 200,
    body: {
      choices: [{ message: { role: 'assistant', content: '{"synopsis":' }, finish_reason: 'length' }],
    },
  };
  const empty = {
    status: 200,
    body: {
      choices: [{ message: { role: 'assistant', content: '{"synopsis":""}' }, finish_reason: 'length' }],
    },
  };
  const mock = await startMockOpenAICompatible({ script: [unusable, empty] });
  const c = client(mock.url);
  await assert.rejects(
    c.generateContext({ texts: ['a line'], targetLang: 'RU' }),
    (error) => error instanceof OpenAICompatibleError
      && error.status === null
      && error.retryable === false
      && /unusable context draft \(finish_reason=length\)/.test(error.message),
  );
  await assert.rejects(
    c.generateContext({ texts: ['a line'], targetLang: 'RU' }),
    (error) => error instanceof OpenAICompatibleError
      && error.status === null
      && error.retryable === false
      && /empty context draft \(finish_reason=length\)/.test(error.message),
  );
  await mock.close();
});

test('speaker hints follow recursive splits and do not enter translations', async () => {
  const mock = await startMockOpenAICompatible({ behavior: 'drops' });
  try {
    const texts = ['First', 'Second', 'Third', 'Fourth'];
    const batches = [];
    const c = client(mock.url);
    assert.equal(c.maxLines, 8);
    const result = await c.translate({
      onBatchStart: (indices) => batches.push(indices.map((i) => texts[i])),
      texts, targetLang: 'RU', hints: texts.map((_, i) => ({ speaker: 'C' + i })),
      cast: Object.fromEntries(texts.map((source, i) => ['C' + i, { source }])),
    });
    assert.equal(result.texts.length, 4);
    assert.deepEqual(batches, mock.requests.map((request) => request.lines));
    assert.deepEqual(batches.at(-1), ['Third', 'Fourth']);
    for (const request of mock.requests) {
      const body = JSON.parse(request.lastUser);
      for (const line of body.lines) assert.equal(body.speakers[line.speaker].source, line.text);
    }
  } finally { await mock.close(); }
});

test('plain fallback separates hints from subtitle text and disabled context omits them', async () => {
  for (const mode of ['system', 'none']) {
    const mock = await startMockOpenAICompatible({ rejectFormats: true });
    try {
      await client(mock.url, { contextMode: mode }).translate({
        texts: ['I was worried.'], targetLang: 'RU',
        cast: { C1: { source: 'Maomao', gender: 'Female' } }, hints: [{ speaker: 'C1' }],
      });
      const request = mock.requests.at(-1);
      assert.equal(request.system.includes('Maomao'), mode === 'system');
      assert.equal(request.lastUser, '1: I was worried.');
      if (mode === 'none') assert.ok(mock.requests.every((entry) => !entry.lastUser.includes('C1')));
    } finally { await mock.close(); }
  }
});

test('gender retry sends inline speaker and listener gender with zero temperature', async () => {
  const mock = await startMockOpenAICompatible();
  try {
    const hint = { speaker: 'C1', speakerName: 'Jinshi', speakerGender: 'Мужской', listenerGender: 'Женский',
      genderCorrection: { draft: 'Я хочу побыть одна...', replace: 'одна', with: 'один' } };
    await client(mock.url, { temperature: 1 }).translate({
      texts: ['I want to be alone...'], targetLang: 'RU', cast: { C1: { source: 'Jinshi' } }, hints: [hint],
    });
    const request = mock.requests[0];
    assert.equal(request.body.temperature, 0);
    assert.equal(JSON.parse(request.lastUser).lines[0].speakerGender, 'Мужской');
    assert.equal(JSON.parse(request.lastUser).lines[0].listenerGender, 'Женский');
    assert.match(request.system, /first-person singular/);
  } finally { await mock.close(); }
});

test('repeated phrase guidance is local to the actual request and respects disabled context', async () => {
  const { OpenAIClient } = require('../src/core/openai');
  for (const contextMode of ['none', 'system', 'window']) {
    const client = new OpenAIClient({ baseUrl: 'http://localhost', model: 'test', contextMode });
    const requests = [];
    client.chat = async messages => {
      requests.push(JSON.parse(messages.at(-1).content));
      if (requests.length === 1) throw Object.assign(new Error('overflow'), { contextOverflow: true });
      return { content: '{"1":"Здесь.","2":"Там."}' };
    };
    const hint = { previousWording: { source: 'Secret passage', translation: 'Тайный ход' } };
    await client.translate({ texts: ['Where?', 'There.', 'Secret passage?', 'Yes.'],
      targetLang: 'RU', hints: [{}, {}, hint, {}] });
    assert.equal(requests[1].repeatedTerms, undefined);
    if (contextMode === 'none') assert.doesNotMatch(JSON.stringify(requests), /Тайный ход/);
    else {
      assert.equal(requests[0].repeatedTerms[0].n, 3);
      assert.deepEqual(requests[2].repeatedTerms, [{ n: 1, source: 'Secret passage', target: 'Тайный ход' }]);
    }
  }
});

test('speaker ID keyed replies retain original line numbers and validate evidence IDs', async () => {
  const llm = client('http://localhost:9000');
  llm.chat = async messages => {
    const body = JSON.parse(messages[1].content);
    assert.deepEqual(body.lines, { L1: { text: 'Hello', to: 'C2' }, L2: { text: 'Hi' } });
    return { content: '{"L2":{"speaker":"C2","listener":null,"supporting":["L1"]},"L1":["C1","C2",["L1","L42"]],"L9":[]}' };
  };
  const args = { cast: {}, lines: [{ n: 25, text: 'Hello', to: 'C2' }, { n: 26, text: 'Hi' }], keyed: true };
  assert.deepEqual(await llm.identifySpeakers(args), [
    { n: 26, speaker: 'C2', to: null, evidence: [25] }, { n: 25, speaker: 'C1', to: 'C2', evidence: [25] },
  ]);
  llm.chat = async () => ({ content: '{"L1":[],"L1":["C2","C1",["L1"]]}' });
  await assert.rejects(llm.identifySpeakers(args), /No usable/);
  llm.chat = async () => ({ finish: 'length', content: '{"L1":["C1","C2",["L1"]]}' });
  await assert.rejects(llm.identifySpeakers(args), /No usable/);
});

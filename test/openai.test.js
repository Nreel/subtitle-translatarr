'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { OpenAIClient, normalizeOpenAIBaseUrl } = require('../src/core/openai');

/**
 * Minimal OpenAI-compatible server: `/models` and `/chat/completions` under any
 * path, recording method, path, headers and body of every request.
 */
async function startMockOpenAI({
  models = [{ id: 'gpt-4o-mini', context_length: 128000 }],
  rejectMaxTokens = false,
  rejectTemperature = false,
  rejectSchema = false,
} = {}) {
  const requests = [];

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? JSON.parse(raw) : null;
    requests.push({ method: request.method, path: url.pathname, headers: request.headers, body });

    const json = (status, payload) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(payload));
    };

    if (request.method === 'GET' && url.pathname.endsWith('/api/v1/models')) {
      json(404, { error: { message: 'mock: optional server catalogue must not be called' } });
      return;
    }

    if (request.method === 'GET' && url.pathname.endsWith('/models')) {
      json(200, { object: 'list', data: models.map((model) => ({ object: 'model', id: model.id, ...model })) });
      return;
    }

    if (request.method === 'POST' && url.pathname.endsWith('/chat/completions')) {
      if (rejectMaxTokens && body.max_tokens !== undefined) {
        json(400, {
          error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." },
        });
        return;
      }
      if (rejectTemperature && body.temperature !== undefined) {
        json(400, { error: { message: 'temperature is not supported for this model' } });
        return;
      }
      if (rejectSchema && body.response_format?.type === 'json_schema') {
        json(400, { error: { message: 'Invalid response_format: json_schema is not supported by this server' } });
        return;
      }

      const lastUser = body.messages.at(-1)?.content ?? '';
      let lines = null;
      try {
        const parsed = JSON.parse(lastUser);
        if (parsed && Array.isArray(parsed.lines)) lines = parsed.lines.map((line) => String(line.text ?? ''));
      } catch {
        lines = null;
      }
      if (!lines) {
        lines = [];
        for (const line of String(lastUser).split('\n')) {
          const match = /^\s*(\d{1,4})\s*[:.)]\s*(.+)$/.exec(line.trim());
          if (match) lines.push(match[2]);
        }
      }

      const format = body.response_format?.type ?? null;
      const translated = lines.map((line) => `ru: ${line}`);
      const content = format === 'json_schema' || format === 'json_object'
        ? JSON.stringify(Object.fromEntries(translated.map((value, index) => [String(index + 1), value])))
        : translated.map((value, index) => `${index + 1}: ${value}`).join('\n');

      json(200, {
        choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
      return;
    }

    json(404, { error: { message: 'mock: unknown endpoint' } });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  server.unref();

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('normalizeOpenAIBaseUrl normalises hosts, paths, ports and rejects invalid addresses', () => {
  assert.equal(normalizeOpenAIBaseUrl('localhost:1234'), 'http://localhost:1234/v1');
  assert.equal(normalizeOpenAIBaseUrl('localhost:1234/v1/'), 'http://localhost:1234/v1');
  assert.equal(normalizeOpenAIBaseUrl('127.0.0.1:1234'), 'http://127.0.0.1:1234/v1');
  assert.equal(normalizeOpenAIBaseUrl('[::1]:1234'), 'http://[::1]:1234/v1');
  assert.equal(normalizeOpenAIBaseUrl('::1'), 'http://[::1]/v1');

  assert.equal(normalizeOpenAIBaseUrl('api.openai.com'), 'https://api.openai.com/v1');
  assert.equal(normalizeOpenAIBaseUrl('api.openai.com/v1/'), 'https://api.openai.com/v1');
  assert.equal(normalizeOpenAIBaseUrl('https://api.openai.com'), 'https://api.openai.com/v1');
  assert.equal(normalizeOpenAIBaseUrl('https://api.openai.com/'), 'https://api.openai.com/v1');

  assert.equal(normalizeOpenAIBaseUrl('https://example.com/custom/openai/v1/'), 'https://example.com/custom/openai/v1');
  assert.equal(normalizeOpenAIBaseUrl('https://api.openai.com/v1?key=x#frag'), 'https://api.openai.com/v1');
  assert.equal(normalizeOpenAIBaseUrl('https://example.com:8443/proxy?x=1'), 'https://example.com:8443/proxy');
  assert.equal(normalizeOpenAIBaseUrl('example.com:8443/v1'), 'https://example.com:8443/v1');
  assert.equal(normalizeOpenAIBaseUrl('http://localhost:80/v1'), 'http://localhost:80/v1');
  assert.equal(normalizeOpenAIBaseUrl('https://api.openai.com:443'), 'https://api.openai.com:443/v1');

  assert.equal(normalizeOpenAIBaseUrl('ftp://example.com/v1'), null);
  assert.equal(normalizeOpenAIBaseUrl('not a url at all'), null);
  assert.equal(normalizeOpenAIBaseUrl('http://'), null);
  assert.equal(normalizeOpenAIBaseUrl(''), null);
  assert.equal(normalizeOpenAIBaseUrl('   '), null);
  assert.equal(normalizeOpenAIBaseUrl(null), null);
  assert.equal(normalizeOpenAIBaseUrl(undefined), null);
});

test('OpenAI client sends Bearer auth and uses base-url paths without the catalogue probe', async () => {
  const mock = await startMockOpenAI();
  const client = new OpenAIClient({
    baseUrl: `${mock.url}/custom/v1`,
    model: 'gpt-4o-mini',
    apiKey: 'sk-test-key',
  });
  assert.equal(client.label, 'OpenAI-compatible');
  assert.equal(client.sequential, true);

  const { models } = await client.listModels();
  assert.deepEqual(models.map((model) => model.id), ['gpt-4o-mini']);
  const result = await client.translate({ texts: ['Hello', 'World'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Hello', 'ru: World']);

  assert.deepEqual(mock.requests.map((request) => request.path), [
    '/custom/v1/models',
    '/custom/v1/chat/completions',
  ]);
  for (const request of mock.requests) {
    assert.equal(request.headers.authorization, 'Bearer sk-test-key');
  }
  assert.ok(mock.requests.every((request) => !request.path.includes('/api/v1/models')));
  await mock.close();
});

test('OpenAI auth header is omitted when no key is configured', async () => {
  const mock = await startMockOpenAI();
  const client = new OpenAIClient({ baseUrl: mock.url, model: 'gpt-4o-mini' });
  await client.listModels();
  const result = await client.translate({ texts: ['Hello'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Hello']);
  assert.equal(client.baseUrl, `${mock.url}/v1`);
  for (const request of mock.requests) {
    assert.equal(request.headers.authorization, undefined);
  }
  assert.deepEqual(mock.requests.map((request) => request.path), [
    '/v1/models',
    '/v1/chat/completions',
  ]);
  await mock.close();
});

test('OpenAI model list enriches context metadata and filters embedding models', async () => {
  const mock = await startMockOpenAI({
    models: [
      { id: 'gpt-a', context_length: 128000 },
      { id: 'gpt-b', context_window: 32000 },
      { id: 'gpt-c', max_context_length: 16000 },
      { id: 'text-embedding-3-small' },
      { id: 'embed-local', type: 'embedding' },
    ],
  });
  const client = new OpenAIClient({ baseUrl: `${mock.url}/v1`, model: 'gpt-a' });
  const { models, baseUrl } = await client.listModels();
  assert.equal(baseUrl, `${mock.url}/v1`);
  assert.deepEqual(models.map((model) => model.id), ['gpt-a', 'gpt-b', 'gpt-c']);
  assert.deepEqual(models.map((model) => model.contextLength), [128000, 32000, 16000]);
  assert.ok(models.every((model) => model.loaded === false));
  assert.equal(mock.requests.length, 1, 'only /models is requested, no catalogue probe');
  assert.equal(mock.requests[0].path, '/v1/models');
  await mock.close();
});

test('OpenAI chat request carries the expected body and translation line contract', async () => {
  const mock = await startMockOpenAI();
  const client = new OpenAIClient({
    baseUrl: `${mock.url}/v1`,
    model: 'gpt-4o-mini',
    apiKey: 'sk-key',
    temperature: 0.2,
  });
  const result = await client.translate({ texts: ['One', 'Two', 'Three'], targetLang: 'RU' });
  assert.equal(result.texts.length, 3, 'one translation per input line');
  assert.deepEqual(result.texts, ['ru: One', 'ru: Two', 'ru: Three']);
  assert.equal(result.model, 'gpt-4o-mini');
  assert.equal(result.tokens, 15);

  const chat = mock.requests.find((request) => request.method === 'POST');
  assert.equal(chat.path, '/v1/chat/completions');
  assert.equal(chat.headers.authorization, 'Bearer sk-key');
  const body = chat.body;
  assert.equal(body.model, 'gpt-4o-mini');
  assert.equal(body.stream, false);
  assert.equal(typeof body.max_tokens, 'number');
  assert.equal(body.temperature, 0.2);
  assert.equal(body.cache_prompt, true);
  assert.equal(body.reasoning_effort, 'none');
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
  assert.equal(body.response_format.type, 'json_schema');
  await mock.close();
});

test('OpenAI chat retries max_tokens as max_completion_tokens and remembers the field', async () => {
  const mock = await startMockOpenAI({ rejectMaxTokens: true });
  const client = new OpenAIClient({ baseUrl: `${mock.url}/v1`, model: 'gpt-4o-mini' });
  const result = await client.translate({ texts: ['Hello', 'World'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Hello', 'ru: World']);

  let chats = mock.requests.filter((request) => request.path.endsWith('/chat/completions'));
  assert.equal(chats.length, 2);
  assert.ok(chats[0].body.max_tokens > 0);
  assert.ok(chats[1].body.max_completion_tokens > 0);
  assert.ok(!('max_tokens' in chats[1].body));
  assert.equal(client.maxTokensField, 'max_completion_tokens');

  const again = await client.translate({ texts: ['Again'], targetLang: 'RU' });
  assert.deepEqual(again.texts, ['ru: Again']);
  chats = mock.requests.filter((request) => request.path.endsWith('/chat/completions'));
  assert.equal(chats.length, 3, 'later batches use the accepted field directly');
  assert.ok(chats[2].body.max_completion_tokens > 0);
  assert.ok(!('max_tokens' in chats[2].body));
  await mock.close();
});

test('sampling defaults to the model default and omits temperature from the request', async () => {
  const mock = await startMockOpenAI();
  const client = new OpenAIClient({ baseUrl: `${mock.url}/v1`, model: 'gpt-4o-mini' });
  await client.translate({ texts: ['Hello'], targetLang: 'RU' });
  const chat = mock.requests.find((request) => request.path.endsWith('/chat/completions'));
  assert.ok(!('temperature' in chat.body), 'temperature is left to the model when not overridden');
  await mock.close();
});

test('OpenAI chat drops temperature when the server rejects it', async () => {
  const mock = await startMockOpenAI({ rejectTemperature: true });
  const client = new OpenAIClient({ baseUrl: `${mock.url}/v1`, model: 'gpt-4o-mini', temperature: 0.2 });
  const result = await client.translate({ texts: ['Hello'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Hello']);
  const chats = mock.requests.filter((request) => request.path.endsWith('/chat/completions'));
  assert.equal(chats.length, 2);
  assert.equal(chats[0].body.temperature, 0.2);
  assert.ok(!('temperature' in chats[1].body));
  assert.equal(client.temperatureUnsupported, true);
  await mock.close();
});

test('OpenAI chat degrades from json_schema to json_object when the schema is rejected', async () => {
  const mock = await startMockOpenAI({ rejectSchema: true });
  const client = new OpenAIClient({ baseUrl: `${mock.url}/v1`, model: 'gpt-4o-mini' });
  const result = await client.translate({ texts: ['Hello', 'World'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Hello', 'ru: World']);
  const formats = mock.requests
    .filter((request) => request.path.endsWith('/chat/completions'))
    .map((request) => request.body.response_format?.type ?? null);
  assert.deepEqual(formats, ['json_schema', 'json_object']);
  assert.equal(client.replyFormat, 'json');
  await mock.close();
});

test('OpenAI batching is serial by default so single-model servers do not queue concurrent requests', async () => {
  const mock = await startMockOpenAI();
  try {
    assert.equal(new OpenAIClient({ baseUrl: mock.url, model: 'm', contextMode: 'system' }).sequential, true);
    assert.equal(new OpenAIClient({ baseUrl: mock.url, model: 'm', contextMode: 'none' }).sequential, true);
    assert.equal(new OpenAIClient({ baseUrl: mock.url, model: 'm' }).sequential, true);
    assert.equal(new OpenAIClient({ baseUrl: mock.url, model: 'm', contextMode: 'window' }).sequential, true);
    assert.equal(new OpenAIClient({ baseUrl: mock.url, model: 'm', sequential: false }).sequential, false);
  } finally {
    await mock.close();
  }
});

test('OpenAI client sends configured sampling fields and extra JSON', async () => {
  const mock = await startMockOpenAI();
  const defaults = new OpenAIClient({ baseUrl: `${mock.url}/v1`, model: 'gpt-4o-mini' });
  await defaults.translate({ texts: ['Hello'], targetLang: 'RU' });
  const defaultBody = mock.requests.find((request) => request.method === 'POST').body;
  for (const key of ['top_p', 'top_k', 'min_p', 'repeat_penalty', 'presence_penalty', 'frequency_penalty', 'seed']) {
    assert.ok(!(key in defaultBody), `${key} is omitted by default`);
  }

  const mock2 = await startMockOpenAI();
  const client = new OpenAIClient({
    baseUrl: `${mock2.url}/v1`,
    model: 'gpt-4o-mini',
    temperature: 0.2,
    topP: 0.9,
    presencePenalty: 0.3,
    frequencyPenalty: 0.2,
    seed: 7,
    extraJson: '{"top_k":40,"min_p":0.05,"repetition_penalty":1.05}',
  });
  const result = await client.translate({ texts: ['Hello'], targetLang: 'RU' });
  assert.deepEqual(result.texts, ['ru: Hello']);
  const body = mock2.requests.find((request) => request.method === 'POST').body;
  assert.equal(body.temperature, 0.2);
  assert.equal(body.top_p, 0.9);
  assert.equal(body.presence_penalty, 0.3);
  assert.equal(body.frequency_penalty, 0.2);
  assert.equal(body.seed, 7);
  assert.equal(body.top_k, 40, 'provider extension via extra JSON');
  assert.equal(body.min_p, 0.05);
  assert.equal(body.repetition_penalty, 1.05);
  assert.ok(!('repeat_penalty' in body), 'no legacy spelling is added by the client');
  await mock.close();
  await mock2.close();
});

test('OpenAI client rejects invalid extra request JSON before sending', async () => {
  const mock = await startMockOpenAI();
  const client = new OpenAIClient({
    baseUrl: `${mock.url}/v1`,
    model: 'gpt-4o-mini',
    extraJson: '{"model":"other"}',
  });
  await assert.rejects(
    () => client.translate({ texts: ['Hello'], targetLang: 'RU' }),
    (error) => error.name === 'OpenAICompatibleError' && /Extra request JSON/.test(error.message),
  );
  assert.equal(mock.requests.length, 0);
  await mock.close();
});

test('OpenAI client rejects requests with an invalid base URL', async () => {
  const client = new OpenAIClient({ baseUrl: 'ftp://example.com/v1', model: 'm' });
  await assert.rejects(client.listModels(), /OpenAI-compatible server URL/);
});

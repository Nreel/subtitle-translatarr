'use strict';

const http = require('node:http');

/**
 * Stand-in for an OpenAI-compatible server for tests. Implements the endpoints
 * subtitle-translatarr reads (`GET /v1/models`, optional `GET /api/v1/models`) and chat
 * completions, records every chat request (batch lines, `response_format`, `reasoning_effort`)
 * so tests can assert prompt shape, and can script the failure modes real local
 * models show: dropped keys, merged batches whose rows shifted, echoed source
 * text, renumbered replies, empty replies, retries and error statuses.
 *
 * @param {{
 *   models?: Array<{id:string, type?:string, loaded?:boolean, contextLength?:number, parallel?:number, displayName?:string}>,
 *   catalogue?: boolean,          // false makes /api/v1/models 404, like servers without a catalogue
 *   behavior?: 'faithful'|'source'|'drops'|'shift'|'renumber'|'label'|'plain'|'empty',
 *   rejectSchema?: boolean,       // 400 on response_format json_schema, like older servers
 *   rejectFormats?: boolean,      // 400 on any response_format, like a plain OpenAI proxy
 * rejectThinking?: boolean, // 400 on chat_template_kwargs, like servers that do not read it
 * rejectCache?: boolean, // 400 on cache_prompt, like servers without KV reuse
 * script?: Array<{status:number, body?:object}>, // scripted chat failures
 *   chatDelayMs?: number,
 *   prefix?: string,             // marker written into every translated line
 *   draft?: object,              // reply object for generateContext requests
 * }} options
 */
async function startMockOpenAICompatible({
  models = [
    { id: 'translate-gemma-4-sub-e4b', loaded: true, contextLength: 8192, parallel: 4, displayName: 'Translate Gemma4 Sub E4B' },
    { id: 'qwen/qwen3.5-9b', loaded: false, contextLength: 262_144, displayName: 'Qwen3.5 9B' },
    { id: 'text-embedding-nomic-embed-text-v1.5', type: 'embedding', loaded: true },
  ],
  catalogue = true,
  behavior = 'faithful',
  rejectSchema = false,
  rejectFormats = false,
  rejectThinking = false,
  rejectCache = false,
  script = [],
  chatDelayMs = 0,
  onChatRequest = null,
  prefix = 'ru:',
  detectedLanguage = { language: 'EN', language_name: 'English' },
  draft = {
    synopsis: 'Students run a radio club.',
    genre: 'school comedy',
    tone: 'light',
    setting: 'high school',
    characters: [{ source: 'Yume', target: 'Юмэ', gender: 'female', notes: 'club president' }],
    glossary: [{ source: 'student council', target: 'школьный совет' }],
    noTranslate: ['SOS Brigade'],
  },
} = {}) {
  const requests = [];
  let scriptIndex = 0;

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');

    if (request.method === 'GET' && url.pathname === '/v1/models') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ object: 'list', data: models.map((model) => ({ id: model.id, object: 'model' })) }));
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/v1/models') {
      if (!catalogue) {
        response.writeHead(404, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ message: 'no v1 catalogue' }));
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({
        models: models.map((model) => ({
          type: model.type ?? 'llm',
          key: model.id,
          display_name: model.displayName ?? model.id,
          quantization: { name: 'Q4_K_XL', bits_per_weight: 4 },
          size_bytes: 5_000_000_000,
          params_string: '7.5B',
          max_context_length: model.contextLength ?? 4096,
          loaded_instances: model.loaded ? [{ id: model.id, config: { context_length: model.contextLength ?? 4096, parallel: model.parallel ?? 1 } }] : [],
          capabilities: { vision: false, reasoning: { default: 'on' } },
        })),
      }));
      return;
    }

    if (request.method === 'POST' && url.pathname === '/v1/chat/completions') {
      if (typeof onChatRequest === 'function') {
        try {
          onChatRequest({ raw });
        } catch {
          // test hook errors must not break the server
        }
      }
      const scripted = script[scriptIndex];
      scriptIndex += 1;
      if (scripted) {
        response.writeHead(scripted.status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(scripted.body ?? { error: { message: `mock ${scripted.status}` } }));
        return;
      }
      if (chatDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, chatDelayMs));
      if (response.destroyed || response.writableEnded || request.socket?.destroyed) return;

      const body = JSON.parse(raw);
      const lastUser = body.messages.at(-1)?.content ?? '';
      const format = body.response_format?.type ?? null;
      const system = body.messages[0]?.content ?? '';

      // A context-draft request carries plain string lines under "lines"; a
      // translation request carries {n, text} objects. A user-edited context
      // prompt may omit the default phrase, so fall back to the payload shape.
      let parsedUser = null;
      try {
        parsedUser = JSON.parse(lastUser);
      } catch {
        parsedUser = null;
      }
      const isLanguageRequest = Boolean(
        parsedUser
        && Object.prototype.hasOwnProperty.call(parsedUser, 'track_tag')
        && Array.isArray(parsedUser.lines),
      );
      if (isLanguageRequest) {
        requests.push({
          body,
          format,
          messages: body.messages,
          system,
          lastUser,
          languageRequest: true,
          trackTag: parsedUser.track_tag,
          lines: parsedUser.lines,
        });
        if ((rejectSchema && format === 'json_schema') || (rejectFormats && format)) {
          response.writeHead(400, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify({ error: { message: `Invalid response_format: ${format} is not supported by this server` } }));
          return;
        }
        const content = behavior === 'empty'
          ? ''
          : format
            ? JSON.stringify(detectedLanguage)
            : String(detectedLanguage.language_name ?? detectedLanguage.language ?? '');
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({
          choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 30, completion_tokens: 8, total_tokens: 38 },
        }));
        return;
      }

      const isContextRequest = /translation context profile/i.test(system)
        || Boolean(
          parsedUser
          && Array.isArray(parsedUser.lines)
          && parsedUser.lines.every((line) => typeof line === 'string')
          && !Array.isArray(parsedUser.history)
          && !('n' in parsedUser),
        );
      if (isContextRequest) {
        requests.push({
          body,
          format,
          messages: body.messages,
          system,
          lastUser,
          contextRequest: true,
        });
        if ((rejectSchema && format === 'json_schema') || (rejectFormats && format)) {
          response.writeHead(400, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify({ error: { message: `Invalid response_format: ${format} is not supported by this server` } }));
          return;
        }
        const content = behavior === 'empty'
          ? ''
          : behavior === 'source'
            ? 'not json'
            : JSON.stringify(draft);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({
          choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 50, completion_tokens: 40, total_tokens: 90 },
        }));
        return;
      }

      // The JSON protocol carries the batch inside the user message; the plain
      // fallback carries numbered lines.
      let batch = null;
      try {
        const parsed = JSON.parse(lastUser);
        if (parsed && Array.isArray(parsed.lines)) {
          batch = { history: Array.isArray(parsed.history) ? parsed.history : [], lines: parsed.lines.map((line) => String(line.text ?? '')) };
        }
      } catch {
        batch = null;
      }
      const lines = batch ? batch.lines : numberedFrom(lastUser);
      requests.push({
        body,
        reasoning: body.reasoning_effort ?? null,
        thinking: body.chat_template_kwargs?.enable_thinking ?? null,
        cachePrompt: body.cache_prompt ?? null,
        maxTokens: body.max_tokens ?? null,
        format,
        lines,
        history: batch?.history ?? null,
        messages: body.messages,
        system: body.messages[0]?.content ?? '',
        lastUser,
      });

      if ((rejectSchema && format === 'json_schema') || (rejectFormats && format)) {
        response.writeHead(400, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: `Invalid response_format: ${format} is not supported by this server` } }));
        return;
      }

      if (rejectThinking && body.chat_template_kwargs) {
        response.writeHead(400, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'Unknown field chat_template_kwargs: enable_thinking is not supported' } }));
        return;
      }

      if (rejectCache && body.cache_prompt) {
        response.writeHead(400, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'Unknown field cache_prompt is not supported by this server' } }));
        return;
      }

      const translated = (line) => `${prefix} ${line}`;
      const json = format === 'json_schema' || format === 'json_object';
      let content;

      if (parsedUser?.cast && system.startsWith('Identify speakers')) {
        content = JSON.stringify({ lines: [{ n: 1, speaker: 'C1', to: 'C2', evidence: [1] }] });
      } else if (behavior === 'gender' && parsedUser?.speakers) {
        const values = lines.map(translated);
        values[0] = parsedUser.lines[0].genderCorrection ? 'Я хочу побыть одна...' : 'Я хочу побыть один...';
        content = objectOf(values, 1);
      } else if (behavior === 'empty') {
        content = '';
      } else if (behavior === 'source') {
        // Hand the source back untranslated (TranslateGemma does this on merged batches).
        content = json ? objectOf(lines) : lines.join('\n');
      } else if (behavior === 'drops' && lines.length > 3) {
        // Long batches answer only their head.
        content = json ? objectOf(lines.slice(0, 3).map(translated), 1) : lines.slice(0, 3).map((line, index) => `${index + 1}: ${translated(line)}`).join('\n');
      } else if (behavior === 'shift' && lines.length > 2) {
        // A merged batch shifts every row up by one and pads the freed row with a copy (#16555).
        const values = lines.map((_, index) => translated(lines[Math.min(index + 1, lines.length - 1)]));
        content = json ? objectOf(values, 1) : values.map((value, index) => `${index + 1}: ${value}`).join('\n');
      } else if (behavior === 'renumber' && !json) {
        // Measured on translate-gemma-4-sub-e4b: the right lines in the right order, numbered from "2:".
        content = lines.map((line, index) => `${index + 2}: ${translated(line)}`).join('\n');
      } else if (behavior === 'plain' && !json) {
        content = lines.map(translated).join('\n');
      } else if (behavior === 'label' && !json) {
        content = lines.map((line, index) => `n: ${index + 1}: ${translated(line)}`).join('\n');
      } else if (json) {
        content = objectOf(lines.map(translated), 1);
      } else {
        content = lines.map((line, index) => `${index + 1}: ${translated(line)}`).join('\n');
      }

      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({
        choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: lines.length * 6, total_tokens: 100 + lines.length * 6 },
      }));
      return;
    }

    response.writeHead(404, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: { message: 'mock: unknown endpoint' } }));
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

/** A reply object keyed by line number, 1-based. */
function objectOf(values, start = 1) {
  return JSON.stringify(Object.fromEntries(values.map((value, index) => [String(start + index), value])));
}

/** The batch the client asked about, pulled out of its numbered user message. */
function numberedFrom(message) {
  const lines = [];
  for (const line of String(message ?? '').split('\n')) {
    const match = /^\s*(\d{1,4})\s*[:.)]\s*(.+)$/.exec(line.trim());
    if (match) lines.push(match[2]);
  }
  return lines;
}

module.exports = { startMockOpenAICompatible, numberedFrom };

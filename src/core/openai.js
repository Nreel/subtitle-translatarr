'use strict';

/**
 * OpenAI-compatible API client: talks to any server exposing the OpenAI-style
 * `/models` and `/chat/completions` endpoints under a configurable base path
 * (default `https://api.openai.com/v1`, or a self-hosted endpoint).
 *
 * It reuses the translation pipeline of OpenAICompatibleClient, but requests go to the
 * normalised base URL directly (the base already carries `/v1` or a custom
 * path), model discovery only uses OpenAI-style `/models` (no optional server
 * catalogue), and requests carry `Authorization: Bearer <key>` when a key is
 * configured. Some OpenAI models reject `max_tokens` or a custom `temperature`;
 * the chat retry loop adapts to those 400 responses.
 */

const { OpenAICompatibleClient } = require('./openai-compatible');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * Normalise a user-entered OpenAI-compatible base URL.
 *
 * - trims input and rejects empty / non-http(s) / invalid values (returns null)
 * - bare hosts get `http://` for loopback hosts and `https://` otherwise
 * - trailing slashes, query strings and fragments are stripped
 * - an empty path (or `/`) becomes `/v1`; custom paths are preserved
 * - explicit ports are preserved
 */
function normalizeOpenAIBaseUrl(value) {
  if (value == null) return null;
  let text = String(value).trim();
  if (!text) return null;

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  if (!hasScheme) {
    if (/^::1(?=$|[/?#])/.test(text)) text = text.replace(/^::1/, '[::1]');
    const authority = text.split(/[/?#]/, 1)[0].replace(/^.*@/, '');
    let host;
    if (authority.startsWith('[')) {
      const end = authority.indexOf(']');
      host = end > 0 ? authority.slice(1, end) : '';
    } else {
      host = authority.replace(/:\d+$/, '');
    }
    const scheme = LOCAL_HOSTS.has(host.toLowerCase()) ? 'http' : 'https';
    text = `${scheme}://${text}`;
  }

  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;

  const portMatch = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#]*@)?(?:\[[^\]]*\]|[^:/?#]*):(\d+)(?=[/?#]|$)/i.exec(text);
  const port = portMatch ? String(Number(portMatch[1])) : url.port;
  let pathname = url.pathname.replace(/\/+$/, '');
  if (!pathname) pathname = '/v1';

  return `${url.protocol}//${url.hostname}${port ? `:${port}` : ''}${pathname}`;
}

class OpenAIClient extends OpenAICompatibleClient {
  /** @param {ConstructorParameters<typeof OpenAICompatibleClient>[0]} options */
  constructor({ baseUrl, ...options } = {}) {
    super({
      ...options,
      baseUrl,
      apiPrefix: '',
      catalogue: false,
      label: options.label ?? 'OpenAI-compatible',
    });
    this.baseUrl = normalizeOpenAIBaseUrl(baseUrl);
    // Single-model OpenAI-compatible servers (llama.cpp, PolyStrata)
    // queue concurrent chat requests and warn about it; serialize batches by
    // default. Callers with true parallel capacity can pass sequential: false.
    this.sequential = typeof options.sequential === 'boolean'
      ? options.sequential
      : true;
  }
}

module.exports = { OpenAIClient, normalizeOpenAIBaseUrl };

'use strict';

// Research only. The app normally budgets every possible history row before
// a scene starts. Here we price the current batch and prior translations at
// request time, including any recognized speech and character hints.
const { OpenAICompatibleClient } = require('../src/core/openai-compatible');
const { formatLLMContext } = require('../src/core/context');

function recentHistory(client, request) {
  const history = request.history ?? [];
  const available = request.texts.length > 1 ? Math.min(client.historyLines, history.length) : 0;
  const room = (context, keep) => {
    const messages = client.buildMessages({
      lines: request.texts, hints: request.hints, cast: request.cast,
      languageName: request.targetName ?? request.targetLang, sourceName: request.sourceName,
      context, history: keep ? history.slice(-keep) : null, format: client.replyFormat,
    });
    return client.slotTokens() - 120 - OpenAICompatibleClient.promptTokens(messages);
  };
  const expanded = [request.context, request.dialogue].filter(Boolean).join('\n');
  // Mirror the client's threshold for including the extra scene description.
  const scene = !!request.dialogue && request.texts.length > 1 && room(expanded, 0) >= 2048;
  const context = scene ? expanded : request.context;
  const reserve = scene || client.reasoning === 'low' ? 2048 : 768;
  let keep = available;
  while (keep > 0 && room(context, keep) < reserve) keep--;
  return { available, keep, scene, reserve, room: room(context, keep) };
}

function install(client, limits, planning, profile) {
  if (client.contextMode !== 'window') throw Error('Need Conversation mode');
  const unreserved = client.batchLimits({ context: formatLLMContext(profile), history: [] });
  const translate = client.translate.bind(client);
  client.translate = async request => {
    const plan = recentHistory(client, request);
    planning.push(plan);
    const history = plan.keep ? request.history.slice(-plan.keep) : [];
    return translate({ ...request, history });
  };
  // Respect the number of lines selected by the user. The real client still
  // handles overflows, retries, and splitting a request around whole cues.
  return { ...limits, batchLines: unreserved.lines, batchBytes: unreserved.bytes };
}

module.exports = { recentHistory, install };

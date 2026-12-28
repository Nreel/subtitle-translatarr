'use strict';

// Record request settings and coverage without retaining prompts, transcripts
// or private model reasoning. An accepted parameter alone is weak evidence.
function observe(client, record) {
  const request = client.request.bind(client);
  client.request = async (endpoint, options) => {
    const reply = await request(endpoint, options);
    const body = options?.body;
    if (!body?.messages) return reply;
    const choice = reply?.choices?.[0];
    let data;
    try { data = JSON.parse(body.messages.at(-1).content); } catch { /* plain fallback */ }
    const items = [...(data?.lines ?? []), ...(data?.cues ?? [])];
    record({
      effort: body.reasoning_effort ?? null,
      template: body.chat_template_kwargs?.enable_thinking ?? null,
      reasoning: Boolean(choice?.message?.reasoning_content),
      answer: Boolean(choice?.message?.content),
      finish: choice?.finish_reason ?? null,
      limit: body.max_tokens ?? body.max_completion_tokens,
      completion: reply?.usage?.completion_tokens ?? null,
      ...(Number.isFinite(reply?.usage?.prompt_tokens) ? { prompt: reply.usage.prompt_tokens } : {}),
      lines: data?.lines?.length ?? null,
      speech: items.filter(item => item?.japanese || item?.transcript).length,
      instructions: body.messages.find(m => m.role === 'system')?.content.length ?? 0,
    });
    return reply;
  };
}

function conditions(index) {
  const arms = ['plain', 'context', 'audio'];
  const rotate = index % arms.length;
  return [...arms.slice(rotate), ...arms.slice(0, rotate)].flatMap((kind, i) =>
    ((index + i) % 2 ? ['low', 'off'] : ['off', 'low']).map(reasoning => ({ kind, reasoning })));
}

async function run({ subtitle, targetLang, profile, transcript, openingReplies },
  { kind, reasoning, adaptive = false, listenerTrial, reconcileSpeech = false, openingOnly = false,
    exampleMode = 'none' }, backend, record) {
  if (openingOnly && listenerTrial !== undefined) throw Error('Conflicting effort trials');
  if (reconcileSpeech && kind !== 'audio') throw Error('Speech comparison requires audio');
  if (!['plain', 'context', 'audio'].includes(kind) || !['off', 'low'].includes(reasoning)) {
    throw Error('Invalid translation condition');
  }
  if (kind !== 'plain' && !profile) throw Error('Missing generated context');
  if (kind === 'audio' && !Object.values(transcript?.byEvent ?? {}).some(t => t.trim())) {
    throw Error('Missing speech');
  }
  const { measure } = require('./continuity');
  return measure({ subtitle, targetLang, observeRequest: record, adaptive, listenerTrial, openingReplies, reconcileSpeech, openingOnly, exampleMode,
    profile: kind === 'plain' ? null : profile, transcript: kind === 'audio' ? transcript : null },
  'reset', { ...backend, reasoning });
}

module.exports = { observe, conditions, run };

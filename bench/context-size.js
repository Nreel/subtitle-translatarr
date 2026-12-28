'use strict';

const { buildClient } = require('../src/core/backends');
const { translationLimits } = require('../src/core/inspection');
const { toUnits } = require('../src/core/subtitle');

// Separate the planner's history allowance from actual text supplied to Gemma.
function plan(backend, profile, budgets, lengths) {
  return budgets.map(contextTokens => ({
    contextTokens,
    limits: lengths.map(historyLines => {
      const client = buildClient({ ...backend, contextMode: 'window', contextTokens, historyLines });
      return translationLimits(client, profile);
    }),
  }));
}

function tail(subtitle, output, cap = 8) {
  const units = toUnits(subtitle);
  if (!Number.isInteger(cap) || cap < 2 || units.length !== output.length ||
      output.some(t => typeof t !== 'string' || !t.trim())) throw Error('Invalid history sample');
  let cut = Math.max(0, units.length - cap);
  while (cut < units.length && units[cut].lineIndex !== 0) cut++;
  if (units.length - cut < 2) throw Error('No complete multi-line batch');
  return {
    history: units.slice(0, cut).map((u, i) => ({ source: u.text, target: output[i] })),
    texts: units.slice(cut).map(u => u.text),
    cueIds: units.slice(cut).map(u => u.eventIndex),
  };
}

// Direct client comparison to hold the final batch fixed even when the
// pipeline would have chosen smaller batches for a larger history reserve.
async function historyTrial(backend, sample, targetLang, historyLines) {
  if (!Number.isInteger(historyLines) || historyLines < 1 || sample.history.length < historyLines) {
    throw Error('Not enough history');
  }
  const targetName = { RU: 'Russian', FR: 'French' }[targetLang];
  if (!targetName) throw Error('Unsupported target');
  const client = buildClient({ ...backend, contextMode: 'window', historyLines });
  const calls = [], request = client.request.bind(client);
  client.request = async (endpoint, options) => {
    const reply = await request(endpoint, options);
    const data = JSON.parse(options.body.messages.at(-1).content);
    calls.push({ history: data.history.length, lines: data.lines.length, prompt: reply.usage?.prompt_tokens ?? null });
    return reply;
  };
  const result = await client.translate({ ...sample, sourceLang: 'EN', sourceName: 'English', targetName, targetLang,
    signal: AbortSignal.timeout(120000) });
  return { texts: result.texts, calls };
}

module.exports = { plan, tail, historyTrial };

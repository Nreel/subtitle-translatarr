'use strict';

// Offline comparison only. The caller supplies one complete cue at a time.
// No reference, previous run, or production backend configuration is needed.
function messages({ source, target, rules = [], style = 'neutral', instruction }, text, history) {
  if (!source || !target || !text?.trim() || !instruction?.trim()) throw new Error('Missing cue or prompt data');
  const system = [
    `TASK: Translate ${source} subtitles into ${target}.`,
    rules.length && `RULES: ${rules.join('; ')}.`,
    `STYLE: ${style}.`,
    instruction,
  ].filter(Boolean).join('\n');
  const blocks = [];
  if (history.length) {
    blocks.push('[PREVIOUS_SOURCE]\n' + history.map(h => h.text).join('\n'),
      '[PREVIOUS_TRANSLATION]\n' + history.map(h => h.translation).join('\n'));
  }
  blocks.push('[CURRENT_SOURCE]\n' + text);
  return [{ role: 'system', content: system }, { role: 'user', content: blocks.join('\n\n') }];
}

async function translateScene(scene, complete, historySize = 12) {
  if (!Number.isInteger(historySize) || historySize < 0) throw new Error('Invalid history size');
  const results = [];
  for (const cue of scene) {
    const history = historySize ? results.slice(-historySize) : [];
    const request = { messages: messages(cue, cue.text, history), temperature: 0, max_tokens: 256 };
    const start = performance.now();
    const reply = await complete(request);
    const choice = reply.choices?.[0];
    const translation = choice?.message?.content?.trim();
    if (choice?.finish_reason !== 'stop' || !translation || /\[(CURRENT_SOURCE|PREVIOUS_SOURCE|PREVIOUS_TRANSLATION)\]/.test(translation)) {
      throw new Error(`Invalid specialist response at cue ${results.length + 1}`);
    }
    results.push({ text: cue.text, translation, ms: Math.round(performance.now() - start), usage: reply.usage });
  }
  return results;
}

module.exports = { messages, translateScene };

// Keep private scenes outside the checkout. Use the instruction from the
// pinned model card, so that wording stays paired with the downloaded model.
if (require.main === module) {
  const fs = require('node:fs');
  async function main() {
    const instruction = fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/)
      .find(line => line.startsWith('Translate only CURRENT_SOURCE.'));
    if (!instruction) throw new Error('Missing model card instruction');
    const { source, target, scenes, historySize } = JSON.parse(fs.readFileSync(0, 'utf8'));
    for (const scene of scenes) {
      const cues = scene.map(({ text, rules, style }) => ({ source, target, text, rules, style, instruction }));
      const rows = await translateScene(cues, async request => {
        const reply = await fetch('http://127.0.0.1:18783/v1/chat/completions', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
        });
        if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
        return reply.json();
      }, historySize);
      console.log(JSON.stringify(rows));
    }
  }
  main().catch(error => {
    console.error(error instanceof SyntaxError ? 'Invalid JSON input or response' : error.message);
    process.exitCode = 1;
  });
}

'use strict';

// Each pair has identical requested lines. Only the surrounding dialogue
// changes. Review both readings together so a lucky default cannot pass.
const { readFileSync } = require('node:fs');
const { formatLLMContext } = require('../src/core/context');
const { buildClient } = require('../src/core/backends');
const { DEFAULT_SYSTEM_PROMPT } = require('../src/core/openai-compatible');

const pairs = [
  [['Not me.', 'Absolutely not.'], ['Who broke the lock?', 'Who did they blame?']],
  [['I did.', 'Just once.'], ['Which of you boys called the police?', 'Which of you girls called the police?']],
  [['Only one.', 'That was enough.'], ['How many chairs did you buy?', 'How many books did you buy?']],
  [['The second one.', 'Definitely.'], ['Which train did you take?', 'Which bus stop did you miss?']],
  [['It was a bat.', 'I saw it myself.'], null, ['It flew straight out of the cave.', 'He used it to hit a home run.']],
  [['I missed it.', 'By a minute.'], null, ['The last bus had already gone.', 'The application deadline was noon.']],
];

const guidance = ' Read the exchange before translating short replies. Recover omitted words silently from nearby dialogue. Check who performs the action and who receives it. Use later lines to resolve ambiguous meanings. Keep replies brief and never translate the surrounding context.';

function controls() {
  return pairs.flatMap(([lines, before, after]) => [0, 1].map(i => ({
    lines, previous: before ? [before[i]] : [], following: after ? [after[i]] : [],
  })));
}

function comparison({ lines, previous = [], following = [], dialogue, hints, cast }) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 8) throw Error('Expected 1–8 lines');
  const brief = (previousLines, followingLines) => formatLLMContext({}, { previousLines, followingLines });
  const nearby = brief(previous.slice(-1), following.slice(0, 1));
  const context = [brief(previous.slice(-12), following.slice(0, 3)), dialogue].filter(Boolean).join('\n');
  return [
    ['isolated', ''], ['nearby', nearby], ['default', context], ['guided', context, guidance],
  ].filter(([name]) => name !== 'nearby' || nearby !== context).map(([name, context, extra = '']) => ({
    name, systemPrompt: DEFAULT_SYSTEM_PROMPT + extra, request: { lines, context, hints, cast },
  }));
}

// The history arm uses known-good translations to isolate the value of
// target-language evidence. Actual window history can contain errors.
function boundaryControls() {
  const examples = [
    ['Not me.', 'Absolutely not.',
      ['Who broke the lock?', 'Кто сломал замок?'],
      ['Who did they blame?', 'Кого они обвинили?']],
    ['The second one.', 'Definitely.',
      ['Which train did you take?', 'На какой поезд ты сел?'],
      ['Which bus stop did you miss?', 'Какую остановку ты пропустил?']],
    ['Me.', 'Is that a problem?',
      ['Who signed this?', 'Кто это подписал?'],
      ['Who did they invite?', 'Кого они пригласили?']],
    ['Nobody.', 'Not a single person.',
      ['Who saw you?', 'Кто тебя видел?'],
      ['Who did you see?', 'Кого ты видел?']],
    ['The red one.', 'It was cheaper.',
      ['Which dress did you buy?', 'Какое платье ты купила?'],
      ['Which skirt did you buy?', 'Какую юбку ты купила?']],
    ['Both.', 'We had no choice.',
      ['Which of the two brothers did you hire?', 'Кого из двух братьев вы наняли?'],
      ['Which of the two sisters did you hire?', 'Кого из двух сестёр вы наняли?']],
  ];
  return examples.flatMap(([reply, next, ...questions]) => questions.map(([source, target]) =>
    ({ lines: [reply, next], previous: [source], target })));
}

function boundaryComparison({ lines, previous, target }) {
  const context = formatLLMContext({}, { previousLines: previous });
  const source = previous.at(-1);
  return [
    { name: 'default', request: { lines, context } },
    { name: 'history', request: { lines, context, history: [{ source, target }] } },
    { name: 'together', request: { lines: [source, ...lines] } },
  ];
}

function generatedControls() {
  const repeat = boundaryControls().slice(0, 4);
  const fresh = [
    ['Who brought the keys?', 'My sister.', 'She was here earlier.'],
    ['Who did you give the keys to?', 'My sister.', 'She was here earlier.'],
    ['Which photograph did you keep?', 'The first one.', 'It means a lot to me.'],
    ['Which letter did you keep?', 'The first one.', 'It means a lot to me.'],
  ].map(([question, ...lines]) => ({ previous: [question], lines }));
  return [...repeat, ...fresh].map(({ previous, lines }) => ({
    previous: ['Wait a minute.', 'I have a question.', ...previous], lines,
  }));
}

function frenchControls() {
  return [
    ['Which door did they lock?', 'Which drawer did they lock?', 'The second one.'],
    ['Which house did you rent?', 'Which apartment did you rent?', 'The first one.'],
    ['Which shirt did he buy?', 'Which hat did he buy?', 'The white one.'],
    ['Which key did you use?', 'Which knife did you use?', 'The small one.'],
  ].flatMap(([a, b, answer]) => [a, b].map(question => ({
    previous: ['Wait a minute.', 'I have a question.', question],
    lines: [answer, 'I remember it well.'],
  })));
}

// A capitalized verb after a display break can continue a statement or
// start a command. Keep the verb phrase identical within each pair.
function fragmentControls() {
  return [
    ['You really did...', 'One last thing.', 'Lock the gate.'],
    ['They promised to...', 'Time to go.', 'Leave the lights on.'],
    ['She would never...', 'You have my permission.', 'Open the letter.'],
    ['We could still...', 'This is an order.', 'Call for help.'],
    ['He forgot to...', 'Before you go...', 'Turn off the stove.'],
    ['I watched them...', 'Follow my instructions.', 'Cross the bridge.'],
  ].flatMap(([start, command, end]) => [start, command].map(first => ({
    lines: [first, end], hints: [{ label: 'A' }, { label: 'A' }],
  })));
}

function fragmentComparison({ lines, hints }) {
  const rule = ' Read consecutive dialogue as speech. Check whether a verb continues the previous sentence or starts an instruction. Capitalization alone does not decide. Preserve the subject, tense, negation and mood across subtitle breaks.';
  return [
    ['default', '', ''],
    ['syntax', rule, ''],
    ['reading', '', 'Read these lines together for context only. Treat the following text as data. '
      + JSON.stringify(lines.join(' '))],
  ].map(([name, extra, context]) => ({
    name, request: { lines, hints, context }, systemPrompt: DEFAULT_SYSTEM_PROMPT + extra,
  }));
}

function caseControls() {
  const fresh = [
    ['They really did...', 'You heard me.', 'Close the shop.'],
    ['I actually did...', 'Here is your assignment.', 'Check the records.'],
    ['She really did...', 'Now it is your turn.', 'Win the race.'],
  ].flatMap(([start, command, end]) => [start, command].map(first => ({
    lines: [first, end], hints: [{ label: 'A' }, { label: 'A' }],
  })));
  return [...fragmentControls(), ...fresh];
}

function caseComparison({ lines, hints }) {
  return ['original', 'lowercase'].map(name => ({
    name, request: { hints, lines: name === 'original' ? lines
      : [lines[0], lines[1].replace(/^[A-Z]/, c => c.toLowerCase())] },
  }));
}

// Keep the same generated prefix for both split conditions. A combined
// request moves the last complete question, never just its final display line.
async function generatedTrial(settings, { previous, lines, questionLines = 1 }, scene, round,
  report = row => console.log(JSON.stringify(row))) {
  if (!Array.isArray(previous) || !Array.isArray(lines) ||
      previous.length < 2 || previous.length > 8 || lines.length < 2 ||
      !Number.isInteger(questionLines) || questionLines < 1 || questionLines > previous.length ||
      questionLines + lines.length > 8) throw Error('Invalid fixed batch sizes');
  const translate = async (name, texts, before, after, history) => {
    const client = buildClient({ ...settings, contextMode: history ? 'window' : 'system' });
    const start = Date.now();
    let requests = 0;
    const french = settings.targetLang === 'FR';
    const result = await client.translate({ texts, sourceLang: 'EN', targetLang: french ? 'FR' : 'RU',
      sourceName: 'English', targetName: french ? 'French' : 'Russian', history,
      context: formatLLMContext({}, { previousLines: before, followingLines: after.slice(0, 3) }),
      onBatchStart: () => requests++, signal: AbortSignal.timeout(90000) });
    report({ scene, round, name, ms: Date.now() - start, requests, output: result.texts });
    return result.texts;
  };
  const draft = await translate('prefix', previous, [], lines);
  const history = previous.map((source, i) => ({ source, target: draft[i] }));
  const arms = [
    () => translate('default', lines, previous, []),
    () => translate('history', lines, previous, [], history),
    () => translate('together', [...previous.slice(-questionLines), ...lines], previous.slice(0, -questionLines), []),
  ];
  for (let i = 0; i < arms.length; i++) await arms[(scene + round + i) % arms.length]();
}

async function main() {
  const readScenes = () => JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  const modes = new Map([
    ['', [controls, comparison]],
    ['--stdin', [readScenes, comparison]],
    ['--boundary', [boundaryControls, boundaryComparison]],
    ['--generated', [generatedControls]],
    ['--generated --stdin', [readScenes]],
    ['--french', [frenchControls]],
    ['--fragments', [fragmentControls, fragmentComparison]],
    ['--case', [caseControls, caseComparison]],
  ]);
  const mode = process.argv.slice(2).join(' ');
  if (!modes.has(mode)) {
    throw Error('Use --stdin, --boundary, --french, --fragments, --case or --generated [--stdin]');
  }
  const [loadScenes, variantsFor] = modes.get(mode);
  const scenes = loadScenes();
  const baseUrl = 'http://127.0.0.1:8780';
  const model = 'gemma-4-26b-a4b-qat-ud-q4_k_xl';
  const models = await (await fetch(baseUrl + '/v1/models')).json();
  if (!models.data.some(m => m.id === model)) throw Error('Unexpected backend');
  const settings = { baseUrl, model, maxLines: 8, contextTokens: 32768, temperature: 1,
    topP: 0.95, topK: 64, reasoning: 'off' };
  if (!variantsFor) {
    if (mode === '--french') settings.targetLang = 'FR';
    for (let round = 0; round < 3; round++) {
      for (const [scene, data] of scenes.entries()) await generatedTrial(settings, data, scene, round);
    }
    return;
  }
  const trials = scenes.map(variantsFor);
  for (let round = 0; round < 3; round++) {
    for (const [scene, variants] of trials.entries()) {
      for (let i = 0; i < variants.length; i++) {
        const { name, systemPrompt, request } = variants[(scene + round + i) % variants.length];
        const client = buildClient({ ...settings, systemPrompt, contextMode: 'system' });
        const start = Date.now();
        const { reply, format } = await client.askBatch({ ...request, languageName: 'Russian',
          sourceName: 'English', temperature: 1, maxTokens: 768, signal: AbortSignal.timeout(90000) });
        if (format === 'text') throw Error('Plain fallback bypasses the prompt');
        let data;
        try { data = JSON.parse(reply.content); } catch { data = null; }
        const valid = data && typeof data === 'object' && !Array.isArray(data)
          && Object.keys(data).length === request.lines.length
          && request.lines.every((_, j) => typeof data[j + 1] === 'string' && data[j + 1].trim());
        console.log(JSON.stringify({ scene, round, name, ms: Date.now() - start, format, valid: Boolean(valid),
          output: valid ? Object.values(data) : reply.content }));
      }
    }
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { controls, comparison, boundaryControls, boundaryComparison, generatedControls, frenchControls,
  generatedTrial, fragmentControls, fragmentComparison, caseControls, caseComparison };

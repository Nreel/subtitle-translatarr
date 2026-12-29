'use strict';

// Private JSON array on stdin. Each entry supplies one fixed askBatch request
// (lines, optional hints, cast and context). Keep the output private too.
const { readFileSync } = require('node:fs');
const { buildClient } = require('../src/core/backends');
const { DEFAULT_SYSTEM_PROMPT: baseline } = require('../src/core/openai-compatible');

const role = 'You are a professional audiovisual translator and native {{target}} speaker specializing in film and television subtitles. Your translations must sound like authentic spoken dialogue written by a native speaker.';
const style = 'Use idiomatic spoken dialogue. Preserve emotion, humor, sarcasm, politeness, personality, uncertainty, hesitation and interruptions. Avoid literal idioms, unnatural syntax and unnecessary repetition. Never invent details or soften dialogue.';
const people = 'Distinguish speaker, listener and people discussed. Apply agreement to the person described. Address is directional. A subordinate may speak formally and receive an informal reply. Reconsider address whenever either participant changes. Distinguish speech, thoughts, quotations and groups.';
const combined = `${role}
Translate {{source}} subtitles into {{target}}. Preserve meaning and do not censor.
${style}
Read the exchange as a whole. Interpret consecutive fragments together without restarting sentences. Keep each fragment at its original number and preserve internal line breaks.
${people}
Follow the character profiles, directed address rules, glossary and protected terms. Keep terminology consistent.
Use history and surrounding dialogue only as context. Translate only lines in the user JSON. Return only a JSON object mapping each n to its translation.
Silently check meaning, agreement, address, omissions and repetition.
{{context}}`;
const variants = {
  baseline, role: role + '\n' + baseline, style: style + '\n' + baseline,
  people: people + '\n' + baseline, combined,
  examples: combined.replace('{{context}}', `Examples for illustration only, never include in output.
Male superior to male subordinate, informal: You were right. I was mistaken. → Ты был прав. Я ошибся.
Male subordinate to male superior, formal: You were right. I was mistaken. → Вы были правы. Я ошибся.
Female to male, informal: I was worried you were hurt. → Я волновалась, что ты пострадал.
{{context}}`),
  russian: `Вы профессиональный переводчик кино и телесериалов, носитель языка перевода. Реплики должны звучать естественно.
Переведите субтитры с {{source}} на {{target}}. Сохраняйте смысл без цензуры.
Передавайте эмоции, юмор, сарказм, вежливость, характер, сомнения, заминки и обрывы речи. Избегайте калек, неестественных конструкций и лишних повторов. Не добавляйте деталей и не смягчайте реплики.
Читайте диалог целиком. Переводите соседние фрагменты как единое целое без повторного начала фразы. Сохраните номер каждого фрагмента и внутренние переносы строк.
Различайте говорящего, адресата и тех, о ком говорят. Согласуйте слова с тем, кого они описывают. Подчинённый может обращаться на вы и слышать в ответ ты. При смене любого участника заново определите форму обращения. Различайте речь, мысли, цитаты и обращения к группе.
Соблюдайте описания персонажей, направления обращений, глоссарий и непереводимые термины. Используйте термины последовательно.
История и окружающий диалог нужны только для контекста. Переведите только lines из JSON пользователя. Верните только объект JSON, где каждому n соответствует его перевод.
Молча проверьте смысл, согласование, обращения, пропуски и повторы.
{{context}}`,
};

const listenerVariants = {
  baseline,
  secondPerson: baseline + '\nIn direct speech, when YOU is the subject of a verb or adjective, use listenerGender from THAT line, even if the previous line addressed someone else. For singular informal Russian ты, male takes ты пришёл, ты был готов and female takes ты пришла, ты была готова. Keep formal вы plural.',
  inline: baseline + '\nEach optional grammar field describes the participants for that line of direct speech only. Use it for agreement, never print it.',
};

const wrapVariants = {
  baseline,
  continuous: baseline.replace('Translate each line on its own; never move words between lines.',
    'Read each sentence across display breaks. Translate it once in natural spoken word order. Keep every numbered part meaningful, without repeating or dropping words at breaks. Never move dialogue between timed cues.'),
  joined: baseline,
  aligned: baseline,
};

const grammarVariants = {
  baseline,
  english: baseline + '\nRead the whole sentence before translating. Use natural spoken phrasing. Check case and agreement against the translated noun, including across line breaks. Preserve who did what, negation and uncertainty. Do not resolve ambiguity by adding facts.',
  native: baseline + '\nСначала прочитай предложение целиком. Переводи так, как говорят в жизни. Проверь падеж и согласование по роду и числу с русским существительным, в том числе на стыке строк. Сохрани, кто что сделал, отрицание и степень уверенности. Не додумывай факты при неоднозначности.',
};

const plainVariants = {
  short: 'Translate the following English dialogue into natural Russian. Return only the translation.',
  detailed: 'Translate English dialogue into spoken Russian. Keep who did what to whom, negation, uncertainty, and unreal conditions. Check agreement for I and you separately. Return only the translation.',
};

function joinCues({ lines, cueIds }) {
  if (!Array.isArray(cueIds) || cueIds.length !== lines.length || !cueIds.every(Number.isInteger)) {
    throw Error('Supply one integer cue ID per display line');
  }
  const joined = [];
  lines.forEach((line, i) => {
    if (i && cueIds[i] === cueIds[i - 1]) joined[joined.length - 1] += ' ' + line;
    else joined.push(line);
  });
  return joined;
}

function inlineParticipants(hints = []) {
  return hints.map(h => {
    if (!h.listenerGender || !h.addressForm) return h;
    const form = gender => gender === 'male' ? 'мужской род' : 'женский род';
    if (![h.speakerGender, h.listenerGender].every(g => ['male', 'female'].includes(g))) return h;
    const you = h.addressForm === 'ты' ? 'ты — ' + form(h.listenerGender) : 'вы — множественное число';
    return { ...h, grammar: 'Я — ' + form(h.speakerGender) + ', ' + you };
  });
}

async function main() {
  const scenes = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  const model = 'gemma-4-26b-a4b-qat-ud-q4_k_xl';
  const baseUrl = 'http://127.0.0.1:8780';
  const models = await (await fetch(baseUrl + '/v1/models')).json();
  if (!models.data.some(m => m.id === model)) throw Error('Unexpected backend');
  const mode = process.argv[2] || '--default';
  const prompts = new Map([['--default', variants], ['--listener', listenerVariants],
    ['--wraps', wrapVariants], ['--grammar', grammarVariants], ['--plain', plainVariants]]).get(mode);
  if (!prompts) throw Error('Unknown prompt comparison');
  const wraps = mode === '--wraps';
  const names = Object.keys(prompts);
  for (let round = 0; round < 3; round++) {
    for (const [scene, request] of scenes.entries()) {
      if (mode === '--plain') {
        if (!request.source || !request.context) throw Error('Supply source and context for plain dialogue');
      } else if (!request.lines.length || request.lines.length > 8) throw Error('Expected 1–8 lines');
      if (wraps && request.context && !request.joinedContext) throw Error('Supply matching joinedContext');
      const joined = wraps ? joinCues(request) : null;
      if (wraps && request.hints?.some((h, i) => i && request.cueIds[i] === request.cueIds[i - 1]
        && JSON.stringify(h) !== JSON.stringify(request.hints[i - 1]))) throw Error('Mixed hints in a cue');
      for (let i = 0; i < names.length; i++) {
        const name = names[(scene + round * (prompts === variants ? 3 : 1) + i) % names.length];
        const merge = name === 'joined' || name === 'aligned';
        const lines = merge ? joined : request.lines;
        const context = name === 'aligned' ? request.joinedContext : request.context;
        const client = buildClient({ model, baseUrl, contextMode: 'system', maxLines: 8,
          contextTokens: 32768, temperature: 1, topP: 0.95, topK: 64,
          reasoning: 'off', systemPrompt: prompts[name] });
        const start = Date.now();
        if (mode === '--plain') {
          const { content } = await client.chat([
            { role: 'system', content: prompts[name] },
            { role: 'user', content: request.context + ':\n' + request.source },
          ], { temperature: 1, maxTokens: 180, signal: AbortSignal.timeout(30000) });
          console.log(JSON.stringify({ round, scene, name, ms: Date.now() - start, output: content }));
          continue;
        }
        const hints = merge ? request.hints?.filter((_, j) => !j || request.cueIds[j] !== request.cueIds[j - 1])
          : name === 'inline' ? inlineParticipants(request.hints) : request.hints;
        const { reply, format } = await client.askBatch({ ...request, lines, context, hints, languageName: 'Russian',
          sourceName: 'English', temperature: 1, maxTokens: 768, signal: AbortSignal.timeout(90000) });
        if (format === 'text') throw Error('Plain fallback bypasses the prompt');
        let data;
        try { data = JSON.parse(reply.content); } catch { data = null; }
        const valid = data != null && !Array.isArray(data) && Object.keys(data).length === lines.length
          && lines.every((_, j) => typeof data[j + 1] === 'string' && data[j + 1].trim());
        console.log(JSON.stringify({ round, scene, name, format, ms: Date.now() - start,
          valid, output: valid ? Object.values(data) : reply.content }));
      }
    }
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { variants, listenerVariants, wrapVariants, grammarVariants, plainVariants, inlineParticipants };

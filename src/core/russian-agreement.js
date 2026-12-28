'use strict';

const { groupOrQuote } = require('./russian-address');

// Limit corrections to familiar, unambiguous singular constructions.
// Do not infer the subject of an arbitrary verb from the line's speaker.
const pairs = [
  ['был', 'была'], ['стал', 'стала'], ['хотел', 'хотела'], ['смог', 'смогла'],
  ['мог', 'могла'], ['знал', 'знала'], ['сказал', 'сказала'], ['сделал', 'сделала'],
  ['думал', 'думала'], ['видел', 'видела'], ['слышал', 'слышала'], ['понял', 'поняла'],
  ['пришёл', 'пришла'], ['ушёл', 'ушла'], ['решил', 'решила'], ['забыл', 'забыла'],
  ['волновался', 'волновалась'], ['боялся', 'боялась'], ['ошибся', 'ошиблась'],
  ['готов', 'готова'], ['уверен', 'уверена'], ['должен', 'должна'], ['рад', 'рада'],
  ['виноват', 'виновата'], ['согласен', 'согласна'], ['устал', 'устала'],
  ['прав', 'права'], ['сам', 'сама'], ['один', 'одна'],
];

function genderIndex(value) {
  const gender = String(value ?? '').trim().toLowerCase();
  if (['male', 'man', 'мужской', 'мужчина', 'муж.', 'м', 'm'].includes(gender)) return 0;
  if (['female', 'woman', 'женский', 'женщина', 'жен.', 'ж', 'f'].includes(gender)) return 1;
  return null;
}

function agreementIssue(text, gender, listenerGender) {
  const addressed = /^\s*[-—–]?\s*ты\s+/iu.test(text);
  const index = genderIndex(addressed ? listenerGender : gender);
  if (index === null || typeof text !== 'string' || /[«»"„“”]|\n/u.test(text)) return null;
  const start = text.match(/^\s*[-—–]?\s*/u)[0];
  const phrase = text.slice(start.length);
  const compound = /^(?:я|ты)\s+(?:не\s+)?((?:был|была)\s+(?:не\s+)?(?:готова?|уверена?|рада?|виновата?|один|одна|прав|права|согласен|согласна))(?=\s*(?:$|[.!?…,]))/iu.exec(phrase);
  if (compound) {
    const replace = compound[1];
    const corrected = replace.replace(/[а-яё]+/giu, (word) => {
      const pair = pairs.find((forms) => forms.includes(word.toLowerCase()));
      if (!pair) return word;
      return word === word.toUpperCase() ? pair[index].toUpperCase() : pair[index];
    });
    if (corrected === replace) return null;
    return { draft: text, replace, with: corrected, expected: text.replace(replace, corrected) };
  }
  const alone = /^(?:я\s+)?(?:просто\s+)?(?:хочу|желаю|предпочитаю)\s+(?:немного\s+)?(?:побыть|остаться|быть)\s+(один|одна)(?=\s*(?:$|[.!?…,]))/iu.exec(phrase);
  const match = alone ?? /^(?:я|ты)\s+(?:(?:не|уже|ещё|еще|тоже|просто|никогда|всегда|тогда|очень)\s+){0,3}([а-яё]+)(?=$|[\s.!?…,])/iu.exec(phrase);
  if (!match) return null;
  const word = match[1];
  const lower = word.toLowerCase();
  const pair = pairs.find((forms) => forms[1 - index].replaceAll('ё', 'е') === lower.replaceAll('ё', 'е'));
  if (!pair) return null;
  // "Я один раз ..." and "Я права человека ..." can contain counts or nouns.
  if (!alone && ['один', 'одна', 'прав', 'права'].includes(lower)
    && !/^\s*(?:$|[.!?…])/u.test(phrase.slice(match[0].length))) return null;
  const replacement = word === word.toUpperCase() ? pair[index].toUpperCase() : pair[index];
  const offset = start.length + match[0].length - word.length;
  return { draft: text, replace: word, with: replacement,
    expected: text.slice(0, offset) + replacement + text.slice(offset + word.length) };
}

// A labelled first-person past action has a known subject on both sides.
// Copulas and adjectives can require other edits ("была готова"), so leave
// those, inferred identities, quotes and second person to the normal check.
function confirmedPastAction(issue, unit, event, hint, person) {
  if (!person || !unit.speaker || unit.lineIndex !== 0 || hint.label) return false;
  const label = unit.speaker.trim().toLowerCase();
  if (![person.source, person.target].some(name => name?.trim().toLowerCase() === label)) return false;
  if (/[‘’]([^‘’]+)[‘’]/u.test(event.lines.join(' ')) || /(?:^|\s)'[^']+'/.test(event.lines.join(' '))) return false;
  if (!/^I(?:\s|['’](?:ve|d)\b)/iu.test(unit.text.trim()) ||
      !/^я\s/iu.test(issue.draft.trim()) ||
      /[«»"„“”「」『』]|(?:^|\n)\s*[-–—]/u.test(event.lines.join('\n'))) return false;
  return /^(?:хотел|смог|мог|знал|сказал|сделал|думал|видел|слышал|понял|решил|забыл|устал)а?$/iu.test(issue.replace)
    || /^(?:пришёл|пришел|пришла|ушёл|ушел|ушла|волновался|волновалась|боялся|боялась|ошибся|ошиблась)$/iu.test(issue.replace);
}

// A listener assignment alone does not establish the grammatical subject.
// Veto ambiguous turns even when the model supplied a one-to-one mapping.
function ambiguousTurn(event, mapping) {
  const source = event.lines.join(' ');
  return !!mapping?.addressException || groupOrQuote(source)
    || /(?:^|\s)['‘][^'’]+['’]|\byou (?:and|lot|four|five)\b|\byourselves\b/iu.test(source)
    || (event.lines.length > 1 && event.lines.some(line => /^\s*[-–—]/u.test(line)))
    || /thought|internal|monologue|narrat|italic/iu.test(event.style || '')
    || /\\i1\b/u.test(event.rawText || '');
}

const actions = [
  ...pairs.filter(([word]) => /л(?:ся)?$/u.test(word) && !['был', 'стал'].includes(word)),
  ['помог', 'помогла'], ['спас', 'спасла'], ['вернулся', 'вернулась'], ['опоздал', 'опоздала'],
  ...['победил', 'проиграл', 'выиграл', 'лишил', 'потерял', 'получил',
    'вернул', 'ответил', 'обещал', 'закончил', 'начал', 'выбрал', 'оставил']
    .map(word => [word, word + 'а']),
];

// Only a request for model confirmation. Never edit inferred dialogue directly.
function listenerActionIssue(draft, source, event, hint) {
  const index = genderIndex(hint.listenerGender);
  if (index === null || !hint.to || !hint.speaker || hint.speaker === hint.to || hint.label
      || event.lines.length !== 1 || hint.addressForm === 'вы' || groupOrQuote(draft)
      || /(?:^|\s)(?:вы|вас|вам|вами|ваш\p{L}*)(?!\p{L})/iu.test(draft)
      || /[‘’']|[.!?…]\s+\S/u.test(draft)) return null;

  // Require a subject in the source. An omitted target pronoun is safe only
  // after a singular imperative whose complement explicitly refers to "you".
  const command = /^(?:don['’]t|do not) (?:think|assume|believe) (?:that )?you\b/iu.test(source);
  if (!command && !/^(?:I (?:know|knew|think|thought|heard|see|saw|hope|remember) (?:that )?|when |if |why did |did |have )?you\b/iu.test(source)) return null;
  const prefix = command
    ? /^не (?:думай|считай|полагай), что (?:ты )?/iu
    : /^(?:(?:я (?:знаю|знала?|думаю|думала?|слышала?|вижу|видела?|помню), что|когда|если|почему) )?ты /iu;
  const start = prefix.exec(draft)?.[0];
  if (!start) return null;
  const rest = draft.slice(start.length);
  const match = /^((?:(?:не|уже|ещё|еще|просто) ){0,2})([а-яё]+)(?!\p{L})/iu.exec(rest);
  if (!match) return null;
  const action = word => actions.find(pair => pair.some(form =>
    form.replaceAll('ё', 'е') === word.replaceAll('ё', 'е')));
  const first = action(match[2]);
  if (!first) return null;
  let replace = match[2];
  const agree = (pair, word) => pair[index].replaceAll('ё', 'е') === word ? word : pair[index];
  let corrected = agree(first, replace);
  // "You ... by doing ..." can become two finite verbs. Never assume a
  // following causal clause has the same subject without that source link.
  const tail = rest.slice(match[0].length);
  const linked = /^((?: (?:только |лишь )?(?:потому|тем), что |, (?:только |лишь )?потому что )(?:ты )?)([а-яё]+)(?!\p{L})/u.exec(tail);
  // Some drafts omit the comma before the participle. Require a matching
  // English action and object instead of allowing an arbitrary trailing noun.
  const participle = command && /\bby depriving me of\b/iu.test(source)
    && /^ (?:только |лишь |только лишь )?лишив меня /u.test(tail);
  // Without an explicit pronoun a following noun may be the real subject.
  if (!linked && !participle && !start.endsWith('ты ') && !/^(?:$|[.!?…,])/u.test(tail)) return null;
  if (linked) {
    const second = action(linked[2]);
    if (!second || !/\bby [a-z]+ing\b/iu.test(source) || /\b(?:he|she|they|we|because)\b/iu.test(source)) return null;
    if (!linked[1].endsWith('ты ') && !/^(?:$|[.!?…,]| (?:меня|мне|нас|нам|ему|ей|его|их)(?!\p{L}))/u.test(tail.slice(linked[0].length))) return null;
    replace += linked[0];
    corrected += linked[1] + agree(second, linked[2]);
  }
  if (replace === corrected) return null;
  const offset = start.length + match[1].length;
  return { draft, replace, with: corrected, expected: draft.slice(0, offset) + corrected + draft.slice(offset + replace.length) };
}

module.exports = { agreementIssue, confirmedPastAction, ambiguousTurn, listenerActionIssue };

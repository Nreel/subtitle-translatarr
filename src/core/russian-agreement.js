'use strict';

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

module.exports = { agreementIssue, confirmedPastAction };

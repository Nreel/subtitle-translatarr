'use strict';

// Only verify a known one-to-one exchange. Avoid quoted dialogue and plurals.
function groupOrQuote(text) {
  return /[«»"„“”「」『』\n]|\b(?:you (?:all|both|two|three|guys|folks|people)|all of you|both of you|everyone|everybody|y'all)\b|皆さん|お前ら|君たち|あなたたち|(?:^|[^\p{L}])(?:вы (?:все|оба|обе|вдвоём|вдвоем)|вас (?:всех|обоих|обеих)|вам (?:всем|обоим|обеим)|ребята|господа|друзья)(?!\p{L})/iu.test(text);
}

const pronouns = [
  ['ты', 'вы'], ['тебя', 'вас'], ['тебе', 'вам'], ['тебе', 'вас'],
  ['тобой', 'вами'], ['тобою', 'вами'], ['твой', 'ваш'], ['твоя', 'ваша'],
  ['твоё', 'ваше'], ['твои', 'ваши'], ['твоего', 'вашего'], ['твоему', 'вашему'],
  ['твоим', 'вашим'], ['твоём', 'вашем'], ['твою', 'вашу'], ['твоей', 'вашей'],
  ['твоих', 'ваших'], ['твоими', 'вашими'],
];

const words = (text) => text.toLowerCase().replaceAll('ё', 'е').match(/[а-я]+/gu) || [];
const forms = pronouns.map((pair) => pair.map((word) => word.replaceAll('ё', 'е')));
const sides = [0, 1].map((i) => new Set(forms.map((pair) => pair[i])));

function addressIssue(text, form) {
  if (!['ты', 'вы'].includes(form) || !text || groupOrQuote(text)) return null;
  const expected = form === 'ты' ? 0 : 1;
  const tokens = words(text);
  const conflict = tokens.find((word) => sides[1 - expected].has(word));
  if (!conflict || tokens.some((word) => sides[expected].has(word))) return null;
  // Skip other cues that suggest a group or more than one addressee.
  if (/(?:^|[^\p{L}])(?:всех вас|всем вам|вы с |вы и |вы вдво|вы трое|вас двое|каждый из вас)/iu.test(text)) return null;
  return { draft: text, conflict, expectedForm: form };
}

function pairedInflection(singular, plural) {
  if (forms.some(([a, b]) => a === singular && b === plural)) return true;
  if (singular.length < 2) return false;
  if (plural === singular + 'те' || plural === singular.replace(/ся$/, 'тесь')) return true;
  if (['прав', 'готов', 'уверен', 'виноват', 'рад'].some((word) =>
    (singular === word || singular === word + 'а') && plural === word + 'ы')) return true;
  const endings = [['ешь', 'ете'], ['ишь', 'ите'], ['ешься', 'етесь'], ['ишься', 'итесь'],
    ['лся', 'лись'], ['лась', 'лись'], ['ла', 'ли'], ['л', 'ли']];
  return endings.some(([a, b]) => singular.length > a.length && singular.endsWith(a)
    && singular.slice(0, -a.length) + b === plural);
}

// A correction must preserve content, punctuation and word order. Unsupported
// morphology gets a warning instead of accepting a fluent-looking paraphrase.
function validAddressEdit(issue, candidate) {
  if (!candidate || groupOrQuote(candidate) || addressIssue(candidate, issue.expectedForm)) return false;
  const singular = issue.expectedForm === 'ты';
  const before = words(issue.draft);
  const after = words(candidate);
  const skeleton = (s) => s.replace(/[а-яё]+/giu, '#');
  if (before.length !== after.length || skeleton(issue.draft) !== skeleton(candidate)) return false;
  if (!after.some((word) => sides[singular ? 0 : 1].has(word)) ||
      after.some((word) => sides[singular ? 1 : 0].has(word))) return false;
  if (/^(ты|вы)$/u.test(after[0]) && after.slice(1, 4).some((word) =>
    singular ? /(?:ете|ите)(?:сь)?$|^(?:правы|готовы|уверены|рады|должны|были)$/u.test(word)
      : /(?:ешь|ишь)(?:ся)?$|^(?:права?|готова?|уверен|уверена|рада?|должен|должна|был|была)$/u.test(word))) return false;
  return before.every((word, i) => word === after[i] ||
    (singular ? pairedInflection(after[i], word) : pairedInflection(word, after[i])));
}

// Only propose the dative after a known governing verb. "О тебе" instead
// requires "о вас". A second conflicting pronoun rules out this single edit.
function proposedAddressEdit(issue) {
  if (issue.expectedForm !== 'вы' || issue.conflict !== 'тебе') return null;
  // A second clause may need verb agreement even without a pronoun.
  if (/[,;:—]|[.!?…]\s+\S|(?:ешь|ёшь|ишь)(?:ся)?(?!\p{L})/iu.test(issue.draft)) return null;
  const candidate = issue.draft.replace(/(?<!\p{L})(помогу )тебе(?!\p{L})/iu, '$1вам');
  return candidate !== issue.draft && validAddressEdit(issue, candidate) ? candidate : null;
}

// Advisory only. Two different cues must agree, and even a single conflicting
// form or obvious group address cancels the suggestion.
function recentAddress(cues) {
  const counts = [0, 0];
  for (const cue of cues) {
    if (groupOrQuote(cue)) return null;
    const tokens = words(cue);
    sides.forEach((side, index) => {
      if (tokens.some(word => side.has(word))) counts[index]++;
    });
  }
  if (counts[0] >= 2 && !counts[1]) return 'ты';
  if (counts[1] >= 2 && !counts[0]) return 'вы';
  return null;
}

module.exports = { groupOrQuote, addressIssue, validAddressEdit, proposedAddressEdit, recentAddress };

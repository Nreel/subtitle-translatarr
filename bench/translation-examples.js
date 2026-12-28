'use strict';

// Original prompt examples, unrelated to the evaluated passages.
const rows = [
  ['- Did you sell both bikes? - Just one.', '— Ты продал оба велосипеда? — Только один.', '– Tu as vendu les deux vélos ? – Un seul.'],
  ['I almost missed the last ferry.', 'Я чуть не опоздал на последний паром.', 'J’ai failli rater le dernier ferry.'],
  ['If the lighthouse goes dark,', 'Если маяк погаснет,', 'Si le phare s’éteint,'],
  ["don't leave the harbor.", 'не выходи из гавани.', 'ne quitte pas le port.'],
  ['Wait, wait!', 'Стой, стой!', 'Attends, attends !'],
  ["It was Mina who called, not me.", 'Звонила Мина, а не я.', 'C’est Mina qui a appelé, pas moi.'],
];

function insertExamples(messages, lang, { feminine = false, formal = false } = {}) {
  if (!['RU', 'FR'].includes(lang)) throw Error('No demonstration for this language');
  if (messages.at(-1)?.role !== 'user') throw Error('Expected a translation request');
  const lines = rows.map(([text], i) => ({ n: i + 1, text }));
  const answer = Object.fromEntries(rows.map((row, i) => [i + 1, row[lang === 'RU' ? 1 : 2]]));
  if (feminine) {
    if (lang !== 'RU' || formal) throw Error('Gender contrast requires informal Russian');
    answer[1] = '— Ты продала оба велосипеда? — Только один.';
    answer[2] = 'Я чуть не опоздала на последний паром.';
  }
  if (formal) {
    const ru = lang === 'RU';
    answer[1] = ru ? '— Вы продали оба велосипеда? — Только один.' : '– Vous avez vendu les deux vélos ? – Un seul.';
    answer[4] = ru ? 'не выходите из гавани.' : 'ne quittez pas le port.';
    answer[5] = ru ? 'Стойте, стойте!' : 'Attendez, attendez !';
  }
  return [
    ...messages.slice(0, -1),
    { role: 'user', content: JSON.stringify({ history: [], lines }) },
    { role: 'assistant', content: JSON.stringify(answer) },
    messages.at(-1),
  ];
}

const addressControls = [
  'You have the wrong key.', 'Are you coming tomorrow?', 'Did you hear the news?',
  'Please sign here.', 'Where do you live?', 'You can take my seat.',
  'You both need to listen.', 'Are you all ready?', 'You two were right.',
  'Please take your seats, everyone.', 'You three can go home.', 'Where are you two going?',
];

module.exports = { insertExamples, addressControls };

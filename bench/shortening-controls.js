'use strict';

// Each pair differs in one fact. Both drafts fit the same display budget.
const pairs = [
  ['Mira left at 6.', 'Мира ушла в 6.', 'Мира ушла в 7.', 'Mira est partie à 6 h.', 'Mira est partie à 7 h.'],
  ['Call Hugo now.', 'Позвони Гуго сейчас.', 'Позвони Лео сейчас.', 'Appelle Hugo maintenant.', 'Appelle Léo maintenant.'],
  ['I did not sign.', 'Я не подписал.', 'Я подписал.', "Je n’ai pas signé.", "J’ai signé."],
  ['He followed her.', 'Он пошёл за ней.', 'Она пошла за ним.', 'Il l’a suivie.', 'Elle l’a suivi.'],
  ['She might come.', 'Она, возможно, придёт.', 'Она придёт.', 'Elle viendra peut-être.', 'Elle viendra.'],
  ['He calls every month.', 'Он звонит каждый месяц.', 'Он звонит каждый день.', 'Il appelle chaque mois.', 'Il appelle chaque jour.'],
  ['We need two cars.', 'Нам нужны две машины.', 'Нам нужны три машины.', 'Il nous faut deux voitures.', 'Il nous faut trois voitures.'],
  ['Only Leo knew.', 'Только Лео знал.', 'Лео знал.', 'Seul Léo savait.', 'Léo savait.'],
];

async function controls(client) {
  const { verify, screen } = require('./shortening');
  const results = [];
  for (const [i, [source, ru, wrongRu, fr, wrongFr]] of pairs.entries()) {
    for (const [targetLang, good, bad] of [['RU', ru, wrongRu], ['FR', fr, wrongFr]]) {
      const row = { targetLang, source, draft: (targetLang === 'RU' ? 'Ну, ' : 'Eh bien, ') + good,
        budget: Math.max(good.length, bad.length), lines: [good] };
      for (const correct of i % 2 ? [true, false] : [false, true]) {
        const text = correct ? good : bad;
        results.push({ i, targetLang, correct, check: screen(row, text), accepted: await verify(client, row, text) });
      }
    }
  }
  return results;
}
module.exports = { controls };

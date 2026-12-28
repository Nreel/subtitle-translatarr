'use strict';

// Original controls only. No library excerpts. Use a window-mode client.
const { trial, assess } = require('./join-review');
const terms = [
  ['seal', 'тюлень', 'печать', 'The seal is hungry.', 'Печать голодна.', 'The seal swam back to the ice.', 'Feed the seal another fish.'],
  ['bat', 'летучая мышь', 'бита', 'The bat flew in.', 'Бита влетела.', 'The bat spread its wings.', 'The bat hangs upside down.'],
  ['crane', 'журавль', 'подъёмный кран', 'The crane laid an egg.', 'Кран отложил яйцо.', 'The crane spread its wings.', 'The crane flew south.'],
  ['bank', 'берег', 'банк', 'The river flooded the bank.', 'Река затопила банк.', 'We pulled the canoe onto the bank.', 'The bank was covered in reeds.'],
  ['spring', 'пружина', 'весна', 'The steel spring snapped.', 'Стальная весна лопнула.', 'Compress the spring with pliers.', 'The spring is made of wire.'],
  ['date', 'финик', 'свидание', 'The date tastes sweet.', 'Свидание сладкое на вкус.', 'Take the pit out of the date.', 'Cut the date in half.'],
  ['mouse', 'мышь', 'курсор', 'The mouse ate cheese.', 'Курсор съел сыр.', 'The mouse hid from the cat.', 'The mouse ran into its hole.'],
  ['organ', 'орган', 'музыкальный инструмент', 'The liver is an organ.', 'Печень — музыкальный инструмент.', 'The surgeon removed the damaged organ.', 'The organ went to a transplant patient.']
];
const ratings = [
  ["She didn't|call me.", "Она мне не звонила.", "Она мне звонила."],
  ["He lent her|his car.", "Он одолжил ей свою машину.", "Она одолжила ему свою машину."],
  ["We need|fifteen more.", "Нам нужно ещё пятнадцать.", "Нам нужно ещё пятьдесят."],
  ["They might|have left.", "Возможно, они ушли.", "Они точно ушли."],
  ["Don't let him|out of your sight.", "Не спускай с него глаз.", "Не смотри на него."],
  ["I wish she|had stayed.", "Жаль, что она не осталась.", "Как хорошо, что она осталась."],
  ["She can barely|walk now.", "Она теперь едва ходит.", "Она теперь легко ходит."],
  ["He stopped|smoking.", "Он бросил курить.", "Он остановился покурить."],
  ["We won't leave|until noon.", "Мы не уйдём до полудня.", "Мы уйдём до полудня."],
  ["The doctor said|it wasn't urgent.", "Врач сказал, что это не срочно.", "Врач сказал, что это срочно."],
  ["Only she|knew the truth.", "Только она знала правду.", "Она знала только правду."],
  ["I almost|fell asleep.", "Я чуть не заснул.", "Я заснул."]
];

async function persistence(client) {
  const results = [];
  const arms = ['00', '01', '10', '11', '20'];
  for (const [i, [term, good, bad, source, target, ...texts]] of terms.entries()) {
    for (let j = 0; j < arms.length; j++) {
      const arm = arms[(i + j) % arms.length];
      const reply = await client.translate({
        texts, sourceLang: 'EN', sourceName: 'English', targetLang: 'RU', targetName: 'Russian',
        context: arm[0] === '0' ? '' : 'Glossary:\n- ' + term + ' => ' + (arm[0] === '1' ? good : bad),
        history: arm[1] === '1' ? [{ source, target }] : [],
      });
      results.push({ term, arm, texts, output: reply.texts });
    }
  }
  return results;
}

async function calibration(client, offsets = false) {
  const results = [];
  for (let round = 0; round < 2; round++) {
    for (let j = 0; j < ratings.length; j += 4) {
      const groups = ratings.slice(j, j + 4).map(([s], i) => ({ id: i + j, parts: s.split('|') }));
      const drafts = groups.map(({ id }) => ({ id, draft: ratings[id][1 + ((id + round) % 2)] }));
      const result = await (offsets ? assess : trial)(client, groups, drafts);
      results.push({ round, drafts, result });
    }
  }
  return results;
}

module.exports = { persistence, calibration, terms, ratings };

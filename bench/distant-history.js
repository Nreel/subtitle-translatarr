'use strict';

// Original controls. A name, speaker, relative and addressee vary in the
// earlier exchange only. The last line switches to a group in both versions.
const earlier = [
  ['I was alone at the station.', 'Я была одна на станции.', 'Я был один на станции.'],
  ['I sent you a map.', 'Я отправила вам карту.', 'Я отправил тебе карту.'],
  ['Rey is waiting outside.', 'Рэй ждёт снаружи.', 'Рей ждёт снаружи.'],
  ['The red bag belongs to my cousin.', 'Красная сумка моей двоюродной сестры.', 'Красная сумка моего двоюродного брата.'],
];

const texts = [
  'I arrived early.', 'I was worried.', 'Do you still have the map?',
  'Can you show it to me?', 'Rey is on the platform now.',
  'My cousin wants the red bag back.', 'Everyone, please take your seats.',
];
const places = [
  ['The information desk', 'Справочная'], ['The bicycle rack', 'Велопарковка'],
  ['The waiting room', 'Зал ожидания'], ['The ticket office', 'Касса'],
  ['The entrance', 'Вход'], ['The exit', 'Выход'],
  ['The cafe', 'Кафе'], ['The lift', 'Лифт'],
];
const positions = [
  ['near the clock', 'рядом с часами'], ['by the stairs', 'у лестницы'],
  ['on the left', 'слева'], ['on the right', 'справа'],
];
const filler = positions.flatMap(([en, ru], i) => places.slice(i * 2, i * 2 + 2).flatMap(([p, q]) => [
  [p + ' is ' + en + '.', q + ' ' + ru + '.'],
  ['Is that far from here?', 'Это далеко отсюда?'],
  ['Only a few steps.', 'Всего несколько шагов.'],
  ['Good to know.', 'Полезно знать.'],
]));

function sample(version, mode) {
  if (![0, 1].includes(version)) throw Error('Unknown version');
  const gap = { recent: 0, eight: 8, distant: 32, clipped: 32, selected: 32 }[mode];
  if (!Number.isInteger(gap)) throw Error('Unknown mode');
  const evidence = earlier.map(([source, a, b]) => ({ source, target: version ? b ?? a : a }));
  const intervening = filler.slice(0, gap).map(([source, target]) => ({ source, target }));
  const history = evidence.concat(mode === 'selected' ? intervening.slice(-8) : intervening);
  return { historyLines: mode === 'clipped' ? 12 : history.length, history, texts: [...texts],
    sourceLang: 'EN', sourceName: 'English', targetLang: 'RU', targetName: 'Russian',
    context: 'At a railway station. The same traveler continues speaking to the same person until addressing the group.' };
}

// Flip just one decision from version zero. Russian past tense also
// marks the speaker in the line about sending the map.
function singleChange(factor) {
  const request = sample(0, 'selected');
  const other = sample(1, 'selected').history;
  const { history } = request;
  switch (factor) {
    case 'speaker':
      history[0] = other[0];
      history[1].target = 'Я отправил вам карту.';
      break;
    case 'listener':
      history[1].target = 'Я отправила тебе карту.';
      break;
    case 'name':
      history[2] = other[2];
      break;
    case 'relative':
      history[3] = other[3];
      break;
    default: throw Error('Unknown factor');
  }
  return request;
}

module.exports = { sample, singleChange };

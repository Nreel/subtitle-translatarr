'use strict';

const { confirmedEdit, ownerConflict, retry } = require('./repair-study');

const examples = [
  ['His jacket is wet.', 'Его куртка мокрая.'],
  ['Her coat is red.', 'Её пальто красное.'],
  ['His phone is off.', 'Его телефон выключен.'],
  ['Her train arrived.', 'Её поезд прибыл.'],
  ['His cousin is missing.', 'Его двоюродный брат пропал.'],
  ['Her daughter is a pilot.', 'Её дочь — пилот.'],
  ['His shoes are dirty.', 'Его ботинки грязные.'],
  ['Her voice was shaking.', 'Её голос дрожал.'],
  ['His flight leaves at 8.', 'Его рейс вылетает в 8.'],
  ['Her rent went up again.', 'Её арендная плата снова выросла.'],
  ['His grandmother lives alone.', 'Его бабушка живёт одна.'],
  ['Her answer was no.', 'Её ответ был отрицательным.'],
];

const unchanged = [
  ['Her reply surprised him.', 'Его удивил её ответ.'],
  ['His silence frightened her.', 'Её напугало его молчание.'],
  ['Her friend invited him.', 'Его пригласил её друг.'],
  ['His mother recognized her.', 'Её узнала его мать.'],
  ['She shook her head.', 'Она покачала головой.'],
  ['He lost his patience.', 'Он потерял терпение.'],
  ['She took her time.', 'Она не торопилась.'],
  ['He locked his car.', 'Он запер свою машину.'],
  ['Her name is Nina.', 'Её зовут Нина.'],
  ['His hands were cold.', 'У него замёрзли руки.'],
  ['I saw her leave.', 'Я видел, как она ушла.'],
  ['Her book is on his desk.', 'Её книга на его столе.'],
];

async function holdout(client) {
  const results = [];
  for (const [index, [source, good]] of [...examples, ...unchanged].entries()) {
    const drafts = [good];
    if (index < examples.length) drafts.push(good.replace(/^Его|^Её/u, s => s === 'Его' ? 'Её' : 'Его'));
    for (const draft of drafts) {
      const row = { source, draft };
      const flagged = ownerConflict(source, draft);
      const independent = flagged ? await retry(client, row, 'isolated') : null;
      results.push({ source, good, draft, flagged, independent, edit: confirmedEdit(row, independent) });
    }
  }
  return results;
}

module.exports = { holdout };

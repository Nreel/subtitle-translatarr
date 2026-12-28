'use strict';

const { randomInt } = require('node:crypto');
const { fromUnits, toUnits } = require('../src/core/subtitle');
const { denseDialogue } = require('./reading-budget');

// Return separate sheets so the reviewer need not see the prompt assignments.
function prepare(subtitle, runs) {
  const { events } = subtitle;
  const arms = Object.keys(runs);
  const outputs = {};
  const first = runs[arms[0]];
  const shape = run => JSON.stringify(run.batches.map(b => [b.first, b.size]));
  for (const [name, run] of Object.entries(runs)) {
    if (run.output.length !== toUnits(subtitle).length || shape(first) !== shape(run) ||
        first.targetLang !== run.targetLang) throw Error('Unmatched runs');
    outputs[name] = fromUnits(subtitle, run.output).events;
  }
  const dense = new Set(events.flatMap((event, i) => denseDialogue(event) ? [i] : []));
  const selected = new Set(dense);
  for (let start = 0; start < events.length; start += 16) {
    const near = events.findIndex((_, i) => i >= start && !dense.has(i) &&
      (dense.has(i - 1) || dense.has(i + 1)));
    if (near >= 0) selected.add(near);
  }
  const key = [], sheet = [];
  for (const i of [...selected].sort((a, b) => a - b)) {
    const order = arms.slice();
    for (let k = order.length - 1; k > 0; k--) {
      const j = randomInt(k + 1);
      [order[k], order[j]] = [order[j], order[k]];
    }
    key.push({ id: i, dense: dense.has(i), order });
    sheet.push({ id: i, source: events[i].lines.join(' '),
      answers: order.map(name => outputs[name][i].lines.join(' ')) });
  }
  return { sheet, key };
}

function tally(key, scores) {
  const totals = {};
  for (const { id, order, dense } of key) {
    const marks = scores[id];
    if (!Array.isArray(marks) || marks.length !== order.length ||
        order.some((_, i) => ![0, 1, 2].includes(marks[i]))) throw Error('Missing or invalid rating');
    order.forEach((name, i) => {
      totals[name] ??= { dense: [0, 0, 0], neighbor: [0, 0, 0] };
      totals[name][dense ? 'dense' : 'neighbor'][marks[i]]++;
    });
  }
  return totals;
}

module.exports = { prepare, tally };

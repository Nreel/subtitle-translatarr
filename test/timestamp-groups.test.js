'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../bench/timestamp-groups');

function fixture() {
  const client = {
    translate(request) { return request; },
    buildMessages({ hints }) {
      return [{ content: 'Translate.' }, { content: JSON.stringify({ hints }) }];
    },
  };
  install(client);
  return client;
}

test('timestamp grouping preserves speaker hints and numbers each retry locally', () => {
  const c = fixture();
  const input = { cueIds: [12, 13, 13, 14], hints: [null, { speaker: 'A' }] };
  const { hints } = c.translate(input);
  const build = h => JSON.parse(c.buildMessages({ hints: h })[1].content);
  assert.deepEqual(build(hints), {
    hints: [null, { speaker: 'A' }, null, null], timestampGroups: [[1], [2, 3], [4]],
  });
  assert.deepEqual(build(hints.slice(1)).timestampGroups, [[1, 2], [3]]);
  assert.deepEqual(build(hints.slice(2)), { hints: [null, null] });
  assert.deepEqual(input.hints, [null, { speaker: 'A' }]);
});

test('timestamp grouping skips text fallback, glossary review and ungrouped requests', () => {
  const c = fixture();
  for (const input of [{}, { cueIds: [0, 0], glossaryDraft: ['a', 'b'] }]) {
    assert.equal(c.translate(input), input);
  }
  const { hints } = c.translate({ cueIds: [0, 0] });
  assert.equal(c.buildMessages({ hints, format: 'text' })[0].content, 'Translate.');
  assert.deepEqual(JSON.parse(c.buildMessages({ hints })[1].content).timestampGroups, [[1, 2]]);
});

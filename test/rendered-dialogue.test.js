'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect, screen, patch, vet, retry, spill, repeatedQuote } = require('../bench/rendered-dialogue');
const { controls, spillControls } = require('../bench/rendered-controls');

test('flag an entire repeated quoted suffix for review without editing dialogue', () => {
  const source = ['a ticket to', '"Quiet Harbor"...'];
  const draft = ['pour « Port calme »...', '« Port calme »...'];
  assert.equal(repeatedQuote(source, draft), true);
  assert.equal(patch(source, draft), null);
  assert.equal(repeatedQuote(source, ['для «Тихой гавани»...', '«Тихой гавани»...']), true);
  for (const intact of [
    ['Quiet Harbor', '"Quiet Harbor"...'], ['- A ticket to', '"Quiet Harbor"...'],
    ['He said "go" then', '"Quiet Harbor"...'], ['a ticket to', 'Quiet Harbor'],
    ['<i>a ticket to</i>', '"Quiet Harbor"...'], ['one line'],
  ]) assert.equal(repeatedQuote(intact, draft), false);
  assert.equal(repeatedQuote(source, ['pour', draft[1]]), false);
  assert.equal(repeatedQuote(source, [draft[0], '« Port calme »?']), false);
  for (const lang of ['RU', 'FR']) {
    for (const item of controls(lang).filter(c => c.kind === 'intact')) {
      assert.equal(repeatedQuote(item.event.lines, item.draft), false);
    }
  }
});

test('planted rendering faults are detected and mechanical edits exactly restore their counterparts', () => {
  for (const lang of ['RU', 'FR']) {
    const cases = controls(lang);
    let restored = 0, skipped = 0, intact = 0;
    for (const [i, { event: { lines }, draft, kind }] of cases.entries()) {
      const result = patch(lines, draft);
      if (kind === 'intact') {
        assert.equal(result, null);
        intact++;
      } else {
        assert.ok(inspect(lines, draft).length);
        if (result) {
          assert.deepEqual(result, cases[i - 1].draft);
          restored++;
        } else skipped++;
      }
    }
    assert.deepEqual([restored, skipped, intact], [4, 4, 18]);
  }
});

test('overlapping words and repeated turns need review even when a line matches exactly', () => {
  const source = ['Yes, yes!', 'Yes!'], draft = ['Oui,\noui !', 'oui !'];
  assert.deepEqual(inspect(source, draft), ['copy']);
  assert.deepEqual(screen(source, draft), ['overlap']);
  assert.equal(patch(source, draft), null);
  assert.deepEqual(screen(['Wait!', 'Wait!'], ['Attends !', 'Attends !']), []);
  assert.deepEqual(patch(['Stop!', 'Where?'], ['Stop !', 'Stop !\nOù ?']), ['Stop !', 'Où ?']);
});

test('quote repairs require supporting source punctuation and leave unexplained marks alone', () => {
  const source = ['"Come', 'closer."'];
  assert.deepEqual(patch(source, ['« Viens', 'ici."']), ['« Viens', 'ici. »']);
  assert.deepEqual(patch(source, ['"Viens', 'ici.\\']), ['"Viens', 'ici."']);
  assert.deepEqual(patch(source, ['«Подойди","', 'ближе»']), ['«Подойди', 'ближе»']);
  assert.equal(patch(['Open the path'], ['Ouvre C:\\']), null);
  assert.equal(patch(source, ['«Подойди', 'ближе']), null);
  assert.deepEqual(screen(['The red gate'], ['Les « portes rouges']), ['added']);
  assert.equal(patch(['"Part one'], ['« Première partie']), null);
  assert.deepEqual(inspect(['Hello'], []), ['shape']);
});

test('extra proposal checks reject English echoes, literal escapes and new stray quotes', () => {
  assert.equal(vet(['"Leave now."'], ['« Leave now. »']), null);
  assert.equal(vet(['Stop!'], ['Стой!\\nСтой!']), null);
  assert.equal(vet(['Yes.'], ['« Oui.']), null);
  assert.deepEqual(vet(['Yes.'], ['Oui.']), ['Oui.']);
});

test('retry leaves intact cues alone and hides the draft from independent translation', async () => {
  const inputs = [];
  const c = { async chat(messages) {
    inputs.push(JSON.parse(messages.at(-1).content));
    return { content: '["- Oui.","- Non."]' };
  } };
  const b = { event: { lines: ['- Yes.', '- No.'] }, lang: 'FR', draft: ['- Oui.', '- Non.'] };
  assert.equal(await retry(c, b, 'edit'), null);
  assert.equal(inputs.length, 0);
  const broken = { ...b, draft: ['- Oui.\n- Non.', '- Non.'] };
  for (const arm of ['translate', 'edit']) assert.deepEqual(await retry(c, broken, arm), b.draft);
  assert.equal(inputs[0].draft, undefined);
  assert.deepEqual(inputs[1].draft, broken.draft);
  assert.deepEqual(inputs[1].source, b.event.lines);
});

test('retry rewraps a continuous cue and abstains on invalid shape, residual damage or cross-cue drift', async () => {
  const b = { event: { lines: ['"Please', 'wait."'] }, lang: 'FR', draft: ['« Merci', 'de patienter."'] };
  const replies = ['["« Merci de patienter. »"]', '[]', '["x","y"]', 'oops', '["« Attendons"]'];
  const c = { async chat(messages) {
    assert.deepEqual(JSON.parse(messages.at(-1).content).source, ['"Please wait."']);
    return { content: replies.shift() };
  } };
  assert.equal((await retry(c, b, 'edit')).join(' '), '« Merci de patienter. »');
  for (let i = 0; i < 4; i++) assert.equal(await retry(c, b, 'translate'), null);
  assert.equal(await retry({}, { ...b, draft: ['« Merci', 'de patienter'] }, 'edit'), null);
});

test('paired drift requires a balanced source quote split across the two drafts', () => {
  for (const lang of ['RU', 'FR']) for (const { rows, intact } of spillControls(lang)) {
    assert.ok(spill(...rows));
    assert.ok(!spill(...rows.map((r, i) => ({ ...r, draft: intact[i] }))));
    assert.ok(!spill(rows[0], { ...rows[1], source: '"More dialogue."' }));
  }
});

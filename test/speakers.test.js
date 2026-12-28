'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mapSpeakers, speakerHints, speakerKey } = require('../src/core/speakers');

test('malformed speaker ranges retry locally, keeping successful batches and reporting gaps', async () => {
  const options = { characters: [{ source: 'Aya' }, { source: 'Ken' }],
    units: Array.from({ length: 50 }, (_, i) => ({ eventIndex: i, speaker: 'Aya', text: 'You?' })),
    progress() {}, signal: new AbortController().signal };
  let calls = 0;
  const gaps = [];
  const client = { async identifySpeakers() {
    calls++;
    if ([2, 4].includes(calls)) throw Object.assign(Error('invalid'), { speakerBatch: true });
    const n = ({ 1: 1, 3: 25, 5: 49 })[calls];
    return [{ n, to: 'C2', evidence: [n] }];
  } };
  const rows = await mapSpeakers({ ...options, client, onGap: (...range) => gaps.push(range) });
  assert.deepEqual(Object.keys(rows), ['0', '24', '48']);
  assert.deepEqual(gaps, [[37, 48]]);
  const offline = { identifySpeakers: async () => { throw Error('offline'); } };
  await assert.rejects(mapSpeakers({ ...options, client: offline }), /offline/);
  await assert.rejects(mapSpeakers({ ...options, client, signal: AbortSignal.abort() }), /cancel/);
});

test('focused listener pass keeps known labels, shares wrapped addresses and avoids groups', async () => {
  const units = ['Your case', 'you must face', 'Both of you'].map((text, i) => ({
    text, speaker: 'Aya', eventIndex: i === 2 ? 1 : 0,
  }));
  const rows = await mapSpeakers({ units, characters: [{ source: 'Aya' }, { source: 'Ken' }],
    events: [{ start: 0, end: 1000 }, { start: 5000000, end: 6000000 }], focusListeners: true,
    client: { identifySpeakers: async ({ focused, lines }) => {
      assert.ok(focused && lines[2].newScene);
      return [1, 3].map(n => ({ n, to: 'C2', evidence: [n] }));
    } }, signal: new AbortController().signal, progress() {} });
  assert.deepEqual(rows, { 0: { to: 'C2' }, 1: { to: 'C2' } });
});

test('mapping rejects contradictions, unknown IDs, duplicates and missing evidence', async () => {
  const characters = [{ source: 'Aya' }, { source: 'Ken' }];
  const units = Array.from({ length: 6 }, (_, i) => ({ eventIndex: i, text: 'Hello', speaker: i ? '' : 'Aya' }));
  const client = { identifySpeakers: async () => [
    { n: 1, speaker: 'C2', to: 'C1', evidence: [1] },
    { n: 2, speaker: 'C9', evidence: [2] },
    { n: 3, speaker: 'C1', evidence: [3] },
    { n: 3, speaker: 'C2', evidence: [3] },
    { n: 4, speaker: 'C1', evidence: [99] },
    { n: 5, speaker: 'C2', to: 'C1', evidence: [5] },
    { n: 6, speaker: 'C2' },
  ] };
  const rows = await mapSpeakers({ client, units, characters, signal: new AbortController().signal, progress() {} });
  assert.deepEqual(speakerHints(units, characters, rows).hints,
    [{ speaker: 'C1' }, {}, {}, {}, { speaker: 'C2', to: 'C1' }, {}]);
  assert.notEqual(speakerKey('track', units, characters), speakerKey('track', units, characters.reverse()));
});

test('status bar hides repeated progress but preserves milestones and all errors', async () => {
  const code = require('node:fs').readFileSync(require.resolve('../src/web/js/notifications.js'), 'utf8');
  const { showQueueNotice } = await import('data:text/javascript,' + encodeURIComponent(code));
  for (const eventType of ['speakers-progress', 'stage-ready', 'started', 'queued', 'verify-verified']) {
    assert.equal(showQueueNotice({ eventType, ok: true }), false);
    assert.equal(showQueueNotice({ eventType, ok: false }), true);
  }
  for (const eventType of ['speakers-started', 'speakers-done', 'done', 'requeued', 'failed']) {
    assert.equal(showQueueNotice({ eventType, ok: true }), true);
  }
});

test('inline gender comes from the speaker and listener separately', () => {
  const { hints } = speakerHints([{ speaker: 'Jinshi' }], [
    { source: 'Jinshi', gender: 'Мужской' }, { source: 'Maomao', gender: 'Женский' },
  ], { 0: { speaker: 'C2', to: 'C2' } });
  assert.deepEqual(hints[0], { speaker: 'C1', speakerName: 'Jinshi', speakerGender: 'Мужской', to: 'C2', listenerGender: 'Женский' });
});

test('listener checks need an identified pair, a clear subject and a supported action', () => {
  const { listenerActionIssue, ambiguousTurn } = require('../src/core/russian-agreement');
  const hint = { speaker: 'C1', to: 'C2', speakerGender: 'female', listenerGender: 'male' };
  const check = (source, draft, overrides = {}, lines = [source]) =>
    listenerActionIssue(draft, source, { lines }, { ...hint, ...overrides });
  const source = "Don't assume you won by helping me.";
  const draft = 'Не думай, что выиграла только потому, что помогла мне.';
  assert.equal(check(source, draft).expected, 'Не думай, что выиграл только потому, что помог мне.');
  assert.equal(check('I know you left.', 'Я знаю, что ты уже ушла.').expected, 'Я знаю, что ты уже ушёл.');
  assert.equal(check('Did you win?', 'Ты победил?', { listenerGender: 'female' }).expected, 'Ты победила?');
  assert.equal(check('If you helped.', 'Если ты помогла.').expected, 'Если ты помог.');
  for (const join of [' лишь тем, что ', ', лишь потому что ', ', потому что ']) {
    const issue = check(source, 'Не думай, что выиграла' + join + 'помогла мне.');
    assert.equal(issue.expected, 'Не думай, что выиграл' + join + 'помог мне.');
    assert.equal(check(source, 'Не думай, что выиграла' + join + 'помогла команда.'), null);
  }
  const phrase = 'Не считай, что выиграла только лишь лишив меня шанса.';
  assert.equal(check("Don't assume you won by depriving me of a chance.", phrase).expected,
    'Не считай, что выиграл только лишь лишив меня шанса.');
  assert.equal(check(source, phrase), null);
  assert.equal(check('You were late.', 'Ты опоздала.').expected, 'Ты опоздал.');
  assert.equal(check('You returned.', 'Ты вернулся.', { listenerGender: 'female' }).expected, 'Ты вернулась.');
  for (const override of [{ speaker: null }, { to: null }, { to: 'C1' }, { label: 'Unknown' },
    { listenerGender: 'unknown' }, { addressForm: 'вы' }]) assert.equal(check(source, draft, override), null);
  assert.equal(check(source, draft, {}, [source, 'Another line']), null);
  for (const [text, translation] of [
    ['Won?', 'Победила?'], ['I know you won.', 'Я знаю, что победила.'],
    ["Don't assume she won.", 'Не думай, что победила.'],
    ["Don't think you won.", 'Не думай, что победила команда.'],
    [source, 'Не думай, что выиграла только потому, что помогла команда.'],
    ["Don't assume you won because she helped.", draft],
    ['You won.', 'Ты выиграл.'], ['You won.', 'Вы выиграли.'], ['You won.', '«Ты выиграла».'],
    ['You won.', 'Ты победила. Я рада.'], ['You won.', 'Победа за тобой.'],
    ['You won.', 'Ты выиграла у вас дома.'], ['You won.', 'Ты победительница.'],
  ]) assert.equal(check(text, translation), null, translation);
  for (const lines of [['You both won.'], ['You and Sam won.'], ['"You won."'], ["'You won.'"],
    ['- You won.', '- No.'], ['You', 'all won.']]) assert.ok(ambiguousTurn({ lines }));
  for (const addressException of ['quote', 'register', 'group', 'sarcasm']) {
    assert.ok(ambiguousTurn({ lines: [source] }, { addressException }));
  }
  assert.ok(ambiguousTurn({ lines: [source], style: 'Thoughts' }));
  assert.ok(ambiguousTurn({ lines: [source], rawText: '{\\i1}You won.' }));
  assert.equal(ambiguousTurn({ lines: ["Don't think you've won."] }), false);
});

test('Russian gender checks distinguish self-reference, quotations, counts and other people', () => {
  const { agreementIssue } = require('../src/core/russian-agreement');
  assert.equal(agreementIssue('Я хочу побыть одна...', 'Мужской').expected, 'Я хочу побыть один...');
  assert.equal(agreementIssue('Хочу остаться один.', 'female').expected, 'Хочу остаться одна.');
  assert.equal(agreementIssue('Я не был готов.', 'Женский').expected, 'Я не была готова.');
  assert.equal(agreementIssue('Я тоже волновалась.', 'male').expected, 'Я тоже волновался.');
  assert.equal(agreementIssue('Я хочу побыть одна...', 'unknown'), null);
  for (const text of ['Я хочу побыть один...', 'Она была одна.', 'Я думаю, она одна.', 'Ты была одна?',
    '«Я хочу побыть одна...»', 'Я хочу побыть однажды там.', 'Я знаю, что она хотела побыть одна.']) {
    assert.equal(agreementIssue(text, 'male'), null);
  }
  assert.equal(agreementIssue('Ты была готова?', 'female', 'male').expected, 'Ты был готов?');
  assert.equal(agreementIssue('Ты пришёл?', 'male', 'female').expected, 'Ты пришла?');
  assert.equal(agreementIssue('Ты была готова?', 'male'), null);
  assert.equal(agreementIssue('Вы были готовы?', 'male', 'female'), null);
  assert.equal(agreementIssue('Я один раз видела её.', 'female'), null);
});

test('address rules require unique named pairs and distinguish group speech and quotation', () => {
  const { normalizeContextProfile } = require('../src/core/context');
  const { addressIssue, validAddressEdit } = require('../src/core/russian-address');
  const characters = [{ source: 'A' }, { source: 'B' }];
  const rule = { speaker: 'A', listener: 'B', form: 'ты' };
  const profile = normalizeContextProfile({ characters, addressRules: [rule, { ...rule, form: 'вы' },
    { ...rule, listener: 'A' }, { ...rule, listener: 'missing' }, { ...rule, speaker: 'B', listener: 'A', form: 'ВЫ' }] });
  assert.deepEqual(profile.addressRules, [{ speaker: 'B', listener: 'A', form: 'вы', relationship: '' }]);
  assert.deepEqual(normalizeContextProfile({ characters: [...characters, { source: 'a' }], addressRules: [rule] }).addressRules, []);
  for (const text of ['You both need to go.', 'All of you!', 'He said "You are wrong".']) {
    assert.equal(speakerHints([{ text, speaker: 'A' }], characters, { 0: { to: 'C2' } }, [rule]).hints[0].addressForm, undefined);
  }
  for (const text of ['Вы оба правы.', '«Вы правы».', 'Вы все готовы?', 'Я тебе верю.', 'Я говорю о твоих делах.']) {
    assert.equal(addressIssue(text, 'ты'), null);
  }
  assert.ok(validAddressEdit(addressIssue('Это ваше решение.', 'ты'), 'Это твоё решение.'));
  assert.ok(validAddressEdit(addressIssue('Ты меня переоцениваешь.', 'вы'), 'Вы меня переоцениваете.'));
  assert.ok(!validAddressEdit(addressIssue('Вы меня переоцениваете.', 'ты'), 'Ты меня переоцениваете.'));
});

test('audio badge and retry timer require audio identification and reflect the saved monitor', async () => {
  const code = require('node:fs').readFileSync(require.resolve('../src/web/js/audio-status.js'), 'utf8');
  const { audioStatus, audioRetry } = await import('data:text/javascript,' + encodeURIComponent(code));
  const overview = {
    languageProfile: { audioSpeakers: false, audioOffline: 'wait' },
    audioHealthCheck: { configured: true, automatic: true, checking: false },
    audioHealth: { ok: true, detail: 'cuda' },
    activeJobs: [20, 10].map((audioRetryAt) => ({ state: 'queued', audioRetryAt })),
  };
  assert.equal(audioStatus(overview), null);
  assert.equal(audioRetry(overview), null);
  overview.languageProfile.japaneseSpeech = true;
  assert.match(audioStatus(overview).label, /GPU/);
  assert.deepEqual(audioRetry(overview), { count: 2, at: 10 });
  overview.languageProfile.japaneseSpeech = false;
  overview.languageProfile.audioSpeakers = true;
  assert.deepEqual(audioRetry(overview), { count: 2, at: 10 });
  overview.languageProfile.audioOffline = 'text';
  assert.equal(audioRetry(overview), null);
  assert.match(audioStatus(overview).label, /GPU/);
  overview.audioHealth.detail = 'cpu';
  assert.match(audioStatus(overview).label, /CPU/);
  overview.audioHealth.ok = false;
  assert.equal(audioStatus(overview).label, 'Audio offline');
  overview.audioHealthCheck.checking = true;
  assert.equal(audioStatus(overview).label, 'Checking audio');
  overview.audioHealthCheck.checking = false;
  overview.audioHealthCheck.automatic = false;
  assert.equal(audioStatus(overview).label, 'Audio checks off');
  overview.audioHealthCheck.configured = false;
  assert.equal(audioStatus(overview).label, 'Audio setup needed');
});

test('automatic Russian verb inflection needs explicit speaker and direct first person', () => {
  const { agreementIssue, confirmedPastAction } = require('../src/core/russian-agreement');
  const check = (text, draft, speaker = 'Lee', lineIndex = 0, hint = {}) =>
    confirmedPastAction(agreementIssue(draft, 'male', 'male'),
      { text, speaker, lineIndex }, { lines: [text] }, hint, { source: 'Lee' });
  assert.equal(check('I did hear the stories,', 'Я слышала рассказы,'), true);
  assert.equal(check('I heard it.', 'Я слышала.', ''), false);
  assert.equal(check('I heard it.', 'Я слышала.', 'Lee', 0, { label: 'Lee' }), false);
  assert.equal(check('I heard it.', 'Я слышала.', 'Other'), false);
  assert.equal(check('I heard it.', 'Я слышала.', 'Lee', 1), false);
  assert.equal(check('She heard it.', 'Я слышала.'), false);
  assert.equal(check('I heard it.', 'Ты слышала.'), false);
  assert.equal(check('I said "yes".', 'Я сказала да.'), false);
  assert.equal(check('I was ready.', 'Я была готова.'), false);
});

test('a named direct question recovers a missing listener only with a matching saved rule', () => {
  const cast = [{ source: 'Jin', gender: 'male' }, { source: 'Aya', gender: 'female' }, { source: 'Ren' }];
  const rules = [{ speaker: 'Jin', listener: 'Aya', form: 'ты' }, { speaker: 'Aya', listener: 'Jin', form: 'вы' }];
  const make = (text, speaker = 'Jin') => ({ text, eventIndex: 2, speaker });
  const hints = (parts, mapped = {}, people = cast) => speakerHints(parts, people, mapped, rules).hints;
  const question = make('Aya, have you ever been');
  const [a, b] = hints([question, make('to the sea?')]);
  assert.equal(a.to, 'C2');
  assert.equal(a.listenerGender, 'female');
  const noRule = speakerHints([make('Are you sure?')], cast, { 0: { to: 'C2' } }).hints[0];
  assert.equal(noRule.listenerName, 'Aya');
  assert.equal(noRule.addressForm, undefined);
  assert.equal(a.addressForm, 'ты');
  assert.equal(b.to, undefined);
  assert.equal(hints([make('Jin,', 'Aya'), make('are you sure?', 'Aya')])[1].addressForm, 'вы');
  for (const line of ['Aya, are you both ready?', 'Aya, you and Ren should go.', 'I asked Aya, have you seen her?',
    'Aya, did you say “yes”?', 'Ren, did you agree?', 'Aya, they said you should go.']) {
    assert.equal(hints([make(line)])[0].to, undefined);
  }
  assert.equal(hints([question, make('ready?', 'Ren')])[0].to, undefined);
  assert.equal(hints([question], { 0: { addressException: 'register' } })[0].to, undefined);
  assert.equal(hints([question], { 0: { to: 'C3' } })[0].to, 'C3');
  assert.equal(hints([question], {}, [...cast, { source: 'Aya' }])[0].to, undefined);
  assert.equal(hints([make('Aya, are you sure?', '')], { 0: { speaker: 'C1' } })[0].to, undefined);
});

test('episode cast uses provider aliases and only evidenced omissions, without editing the brief', () => {
  const { episodeCast, providerCast } = require('../src/core/episode-cast');
  const profile = { characters: [{ source: 'Aya', gender: 'manual' }, { source: 'Ken' }],
    addressRules: [{ speaker: 'Aya', listener: 'Ken', form: 'ты' }] };
  const saved = structuredClone(profile);
  const castIndex = providerCast([
    { name: 'Aya', gender: 'other', nativeName: '彩', aliases: ['A', 'Shared'] },
    { name: 'Guest', gender: 'female', aliases: ['G', 'Shared'], description: 'unused' },
    { name: 'Unseen', aliases: ['U'] },
  ]);
  const units = ['彩', 'G', 'Shared'].map((speaker, eventIndex) => ({ speaker, eventIndex, text: 'Hello' }));
  units.push({ text: '[A] Are you ready?', eventIndex: 3 }, { text: 'I saw Unseen.', eventIndex: 4 });
  const record = { castIndex, generatedAt: 'then', updatedAt: 'then' };
  const cast = episodeCast(units, profile, record);
  assert.equal(cast.length, 3);
  assert.equal(cast[2].source, 'Guest');
  assert.equal(cast[2].description, undefined);
  const { hints } = speakerHints(units, cast, { 0: { to: 'C2' }, 2: { speaker: 'C1' } }, profile.addressRules);
  assert.deepEqual(hints.map(h => h.speaker), ['C1', 'C3', undefined, 'C1', undefined]);
  assert.equal(hints[0].speakerGender, 'manual');
  assert.equal(hints[0].addressForm, 'ты');
  assert.deepEqual(profile, saved);
  const edited = episodeCast(units, profile, { ...record, updatedAt: 'now' });
  assert.equal(edited.length, 2);
  assert.equal(speakerHints(units, edited).hints[0].speaker, 'C1');
});

test('explicit speaker labels tolerate punctuation only when the full name is unique', () => {
  const people = [
    { source: 'Ana-María', gender: 'female', aliases: ["O'Neil"] },
    { source: 'Lee', target: 'Ли Юн' }, { source: 'Kai Li', provisional: true },
  ];
  const labels = ['ANA  MARÍA', 'Ana‑María', 'O’Neil', 'Ли-Юн', 'Ana', 'AnaMaria', 'Ana Maria', 'Kai-Li'];
  const units = labels.map(speaker => ({ speaker, text: 'Hello.' }));
  units.push({ text: '[Ana‐María] Hello.' }, { text: 'Ana María is here.' });
  const { hints } = speakerHints(units, people, { 4: { speaker: 'C1' } });
  assert.deepEqual(hints.map(h => h.speaker),
    ['C1', 'C1', 'C1', 'C2', undefined, undefined, undefined, undefined, 'C1', undefined]);
  assert.equal(hints[0].speakerGender, 'female');
  assert.equal(hints[4].label, 'Ana');
  assert.deepEqual(speakerHints(units, people, {}, [], false).hints[8], {});
  const conflict = [...people, { source: 'Other', aliases: ['Ana María'] }];
  const collision = speakerHints(units, conflict, { 8: { speaker: 'C1' } }).hints;
  assert.equal(collision[0].speaker, undefined);
  assert.equal(collision[1].speaker, undefined);
  assert.equal(collision[8].label, 'Ana‐María');
  assert.equal(collision[8].speaker, undefined);
  assert.equal(speakerHints([{ speaker: 'Ana María' }], conflict).hints[0].speaker, 'C4');
});

test('a speaker spelling variant does not relax listener matching or invent rules', () => {
  const people = [{ source: 'Jean-Paul' }, { source: 'Min-Ji' }];
  const rule = { speaker: 'Jean-Paul', listener: 'Min-Ji', form: 'вы' };
  const units = ['Min-Ji', 'Min Ji'].map((name, eventIndex) =>
    ({ eventIndex, speaker: 'Jean Paul', text: name + ', are you ready?' }));
  const { hints } = speakerHints(units, people, {}, [rule]);
  assert.equal(hints[0].addressForm, 'вы');
  assert.deepEqual(hints[1], { speaker: 'C1' });
});

test('another season supplies candidates only with corroboration and no imported rules or ambiguous roles', () => {
  const { episodeCast } = require('../src/core/episode-cast');
  const other = { characters: [
    { source: 'Ada', role: 'Falcon, first scout', gender: 'female', relations: 'old', target: 'old' },
    { source: 'Bea', role: 'Hawk, second scout' },
  ] };
  const units = ['Hi, Falcon!', 'Wait, Falcon!', 'Stop, Hawk!', 'Why, Hawk?']
    .map((text, eventIndex) => ({ text, eventIndex }));
  const make = (lines, others = [other]) => episodeCast(lines, { characters: [] }, null, others);
  assert.deepEqual(make(units.slice(0, 3)), []);
  const cast = make(units);
  assert.deepEqual(cast.map(c => c.source), ['Ada', 'Bea']);
  assert.equal(cast[0].relations, undefined);
  assert.equal(cast[0].target, undefined);
  assert.equal(speakerHints([{ speaker: 'Falcon' }], cast).hints[0].speaker, undefined);
  assert.deepEqual(make(units, [other, { characters: [{ source: 'Cal', role: 'Hawk, third scout' }] }]), []);
});

test('unnamed exchanges require local support for additional cast and reject reversed calls', async () => {
  const characters = [{ source: 'Aya', provisional: true }, { source: 'Ken' }, { source: 'Other' }];
  const units = ['Wait, Ken!', 'Really, Aya?', 'Can you help?', 'Wait, Ken!', 'Fine.']
    .map((text, eventIndex) => ({ text, eventIndex }));
  const events = units.map((_, i) => ({ start: i < 3 ? 0 : 5e6, end: i < 3 ? 1e6 : 6e6 }));
  const rows = await mapSpeakers({ units, characters, events, progress() {}, signal: new AbortController().signal,
    client: { async identifySpeakers({ keyed, cast, lines }) {
      assert.equal(keyed, true);
      assert.deepEqual(Object.keys(cast), ['C1', 'C2']);
      assert.equal(lines[0].to, 'C2');
      return [
        { n: 1, speaker: 'C1', to: 'C2', evidence: [1] },
        { n: 2, speaker: 'C1', to: 'C2', evidence: [2] },
        { n: 3, speaker: 'C3', to: 'C2', evidence: [4] },
        { n: 4, speaker: 'C1', to: 'C2', evidence: [4] },
        { n: 5, speaker: 'C2', to: 'C1', evidence: [5] },
      ];
    } } });
  assert.deepEqual(rows, { 0: { speaker: 'C1', to: 'C2' }, 3: { to: 'C2' } });
});

test('unknown labels veto propagation and explicit questions can recover a named listener', async () => {
  const units = ['Can you help, Ken?', 'Are you both coming, Ken?', 'Can you help, Ken?', 'Hello']
    .map((text, eventIndex) => ({ text, eventIndex, speaker: ['Aya', 'Aya', 'Guest', ''][eventIndex] }));
  const rows = await mapSpeakers({ units, characters: [{ source: 'Aya' }, { source: 'Ken' }],
    progress() {}, signal: new AbortController().signal,
    voices: Object.fromEntries(units.map((_, i) => [i, 'SPEAKER_01'])),
    client: { async identifySpeakers() { return [{ n: 3, speaker: 'C1', evidence: [3] }]; } } });
  assert.deepEqual(rows, { 0: { to: 'C2' } });
});

test('a temporary identity needs a complete pair or independent evidence', async () => {
  const characters = [{ source: 'Aya', provisional: true }, { source: 'Ken', provisional: true }];
  const units = ['Wait, Ken!', 'Really, Aya?', 'Fine.', 'Okay?']
    .map((text, eventIndex) => ({ text, eventIndex }));
  const options = { units, characters, progress() {}, signal: new AbortController().signal };
  const rows = await mapSpeakers({ ...options, client: { identifySpeakers: async () => [
    { n: 1, to: 'C2', evidence: [1] }, { n: 2, speaker: 'C2', to: 'C1', evidence: [2] },
    { n: 3, speaker: 'C2', evidence: [3] }, { n: 4, to: 'C1', evidence: [4] },
  ] } });
  assert.deepEqual(rows, { 0: { to: 'C2' }, 1: { speaker: 'C2', to: 'C1' } });
  units[0].speaker = units[1].speaker = 'Aya';
  const voices = { 0: 'SPEAKER_01', 1: 'SPEAKER_01', 3: 'SPEAKER_01' };
  const voiceRows = await mapSpeakers({ ...options, voices, client: { async identifySpeakers({ lines }) {
    assert.equal(lines[3].speaker, undefined);
    return [];
  } } });
  assert.deepEqual(voiceRows[3], { voice: 'SPEAKER_01' });
});

test('ordinary windows reject a speaker who is explicitly being addressed', async () => {
  const characters = [{ source: 'Aya', provisional: true }, { source: 'Ken' }];
  const units = ['Wait, Ken!', 'Really, Aya?'].map((text, eventIndex) => ({ text, eventIndex }));
  const rows = await mapSpeakers({ units, characters, focusListeners: true,
    progress() {}, signal: new AbortController().signal, client: { async identifySpeakers({ keyed }) {
      assert.equal(keyed, false);
      return [{ n: 1, speaker: 'C2', to: 'C1', evidence: [1] }, { n: 2, speaker: 'C2', to: 'C1', evidence: [2] }];
    } } });
  assert.deepEqual(rows, { 1: { speaker: 'C2', to: 'C1' } });
});

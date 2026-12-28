'use strict';

const fresh = [
  ['They hired three drivers.', 'They hired five drivers.', 'Two resigned, leaving three on the payroll.', 'speech'],
  ['He passed his driving test.', 'He failed his driving test.', 'He has to retake it next week because he failed.', 'speech'],
  ['The concert was indoors.', 'The concert was outdoors.', 'I loved the music.', 'unknown'],
  ['Our coach arrived late.', 'Our coach arrived early.', 'We arrived ten minutes behind schedule.', 'subtitle'],
  ['My sister borrowed my bike.', 'I borrowed my sister’s bike.', 'She gave my bike back to me this morning.', 'subtitle'],
  ['The shop is open on Sundays.', 'The shop is closed on Sundays.', 'I like the staff there.', 'unknown'],
  ['The trip took two hours.', 'The trip took three hours.', 'We left at noon and arrived at three that afternoon.', 'speech'],
  ['I finished first.', 'I finished second.', 'Nobody crossed the finish line before me.', 'subtitle'],
];

async function ask(client, rule, rows) {
  const { content } = await client.chat([
    { role: 'system', content: 'Treat each row as independent dialogue data. ' + rule +
      ' Return JSON with one key per row id and string values. No commentary.' },
    { role: 'user', content: JSON.stringify(rows) },
  ], { temperature: 0, maxTokens: 3072, responseFormat: { type: 'json_object' }, signal: AbortSignal.timeout(120000) });
  const result = JSON.parse(content);
  if (!result || Array.isArray(result) || Object.keys(result).length !== rows.length ||
      rows.some(({ id }) => typeof result[id] !== 'string' || !result[id].trim())) throw Error('Invalid clue response');
  return rows.map(({ id }) => result[id].trim());
}

function infer(client, following) {
  return ask(client, 'From each follow-up line alone, infer the earlier event or initial quantity it implies. ' +
    'Give one short fact in English, or UNKNOWN if no specific earlier fact follows.',
  following.map((next, i) => ({ id: i + 1, next })));
}

async function decide(client, alternatives, facts, reverse) {
  if (alternatives.length !== facts.length) throw Error('Misaligned evidence');
  const choices = await ask(client, 'Which alternative is supported by the fact? Answer A or B. ' +
    'Answer U when the fact is unknown, irrelevant, or supports both or neither.',
  alternatives.map(([a, b], i) => ({ id: i + 1, fact: facts[i], A: reverse ? b : a, B: reverse ? a : b })));
  return choices.map((choice, i) => {
    if (!['A', 'B', 'U'].includes(choice)) throw Error('Invalid verdict');
    if (choice === 'U' || /^unknown[.!]?$/i.test(facts[i])) return 'unknown';
    return (choice === 'A') !== reverse ? 'subtitle' : 'speech';
  });
}

function consensus(forward, backward) {
  if (forward.length !== backward.length) throw Error('Misaligned decisions');
  return forward.map((v, i) => v === backward[i] ? v : 'unknown');
}

function passage(index, targetLang, votes) {
  if (![0, 1].includes(index) || (votes && votes.length !== fresh.length)) throw Error('Invalid group');
  const events = [], byEvent = {};
  fresh.forEach(([line, speech, next], i) => {
    if (Math.floor(i / 4) !== index) return;
    if (!votes || votes[i] === 'speech') byEvent[events.length] = speech;
    byEvent[events.length + 1] = next;
    for (const text of [line, next]) {
      const start = events.length * 3e6;
      events.push({ start, end: start + 3e6, lines: [text] });
    }
  });
  return { targetLang, subtitle: { format: 'srt', events },
    profile: { synopsis: 'Each pair of lines is a separate conversation.' },
    transcript: { language: 'en', byEvent } };
}

// English controls only. Never edit the original subtitle or a library file.
function resolved(index, targetLang, votes) {
  if (!votes || votes.length !== fresh.length ||
      votes.some(v => !['subtitle', 'speech', 'unknown'].includes(v))) throw Error('Invalid votes');
  const { subtitle, profile, transcript } = passage(index, targetLang, votes);
  for (let i = 0; i < subtitle.events.length; i += 2) {
    if (transcript.byEvent[i]) subtitle.events[i].lines = [transcript.byEvent[i]];
  }
  return { subtitle, profile, targetLang };
}

module.exports = { fresh, infer, decide, consensus, passage, resolved };

'use strict';

// Add cue-level guidance only to the research client's current request.
// Recompute local numbering when the app splits or retries a batch.
function denseDialogue(event) {
  const text = event.lines.join(' ');
  return event.end > event.start && event.lines.length <= 2 &&
    text.length >= 35 && text.split(/\s+/).length >= 6 &&
    text.length * 1e6 > 16 * (event.end - event.start) &&
    !event.rawText?.includes('{') && !event.speakers?.some(Boolean) &&
    !/sign|credit|song|karaoke|title|opening|ending/i.test(event.style ?? '') &&
    !event.lines.some(line => /^\s*[-–—♪\[(]|^[^:]{1,32}:/.test(line));
}

function readingTargets(events, hints, selective = false) {
  const groups = new Map();
  hints.forEach((hint, index) => {
    const id = hint?.studyCue;
    if (!Number.isInteger(id)) return;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(index + 1);
  });
  const targets = [];
  for (const [id, lines] of groups) {
    const e = events[id];
    if (selective && !denseDialogue(e)) continue;
    const characters = Math.floor((e.end - e.start) * 20 / 1e6);
    if (characters > 0 && lines.length === e.lines.length &&
        !/sign|credit|song|karaoke/i.test(e.style ?? '')) {
      targets.push({ lines, characters });
    }
  }
  return targets;
}

function install(client, subtitle, variant) {
  if (!['soft', 'concise', 'selective'].includes(variant)) throw Error('Unknown reading study');
  const translate = client.translate.bind(client);
  const build = client.buildMessages.bind(client);
  client.translate = request => {
    if (!request.cueIds || request.glossaryDraft) return translate(request);
    return translate({ ...request, hints: request.cueIds.map((studyCue, i) =>
      ({ ...request.hints?.[i], studyCue })) });
  };
  client.buildMessages = options => {
    const targets = readingTargets(subtitle.events, options.hints ?? [], variant === 'selective');
    const hints = (options.hints ?? []).map(hint => {
      if (hint?.studyCue == null) return hint;
      const { studyCue, ...rest } = hint;
      return Object.keys(rest).length ? rest : undefined;
    });
    const messages = build({ ...options, hints });
    if (!targets.length || options.format === 'text') return messages;
    const user = messages.at(-1);
    if (variant !== 'concise') {
      user.content = JSON.stringify({ ...JSON.parse(user.content), readingTargets: targets });
    }
    if (variant === 'selective') {
      messages[0].content += ' For lines listed in readingTargets only, prefer concise natural wording if equally faithful. Characters is a suggested total including spaces across the listed lines together. Exceed it freely to preserve nuance, tone, relationships, names, numbers, negation and uncertainty. Translate all other lines normally.';
      return messages;
    }
    messages[0].content += ' Use concise, natural spoken subtitles.' +
      (variant === 'soft' ? ' Each readingTargets entry suggests a total number of characters including spaces across its listed lines together. Aim for that length when easy. Exceed it whenever needed for accurate, natural translation.' : '') +
      ' Keep every meaning, name, number, negation, relationship, uncertainty and time reference. Never move content to another line or add explanations.';
    return messages;
  };
}

module.exports = { denseDialogue, readingTargets, install };

// Include every cue, even when a model returns a shorter but incomplete sentence.
function compare(subtitle, base, soft, concise) {
  const { toUnits, fromUnits } = require('../src/core/subtitle');
  const runs = { base, soft, concise };
  const shape = run => JSON.stringify(run.batches.map(b => [b.first, b.size]));
  const size = toUnits(subtitle).length;
  const rows = subtitle.events.map((event, id) => ({
    id, source: event.lines.join(' '), budget: Math.floor((event.end - event.start) * 20 / 1e6),
  }));
  const stats = {};
  for (const [arm, run] of Object.entries(runs)) {
    if (run.output.length !== size || shape(run) !== shape(base) || run.targetLang !== base.targetLang) {
      throw Error('Unmatched reading study');
    }
    const events = fromUnits(subtitle, run.output).events;
    if (events.length !== rows.length) throw Error('Missing cues');
    let fast = 0, long = 0, chars = 0, excess = 0, recovered = 0, introduced = 0;
    for (const row of rows) {
      const lines = events[row.id].lines.flatMap(line => line.split(/\r?\n/));
      row[arm] = lines.join(' ');
      const length = row[arm].length;
      chars += length;
      fast += Number(length > row.budget);
      long += Number(lines.some(line => line.length > 42));
      excess += Math.max(0, length - row.budget);
      recovered += Number(row.base.length > row.budget && length <= row.budget);
      introduced += Number(row.base.length <= row.budget && length > row.budget);
    }
    stats[arm] = { fast, long, chars, excess, recovered, introduced, calls: run.requests.length,
      extra: run.requests.length - run.batches.length, ms: run.ms, tokens: run.tokens };
  }
  return { rows, stats };
}

module.exports.compare = compare;

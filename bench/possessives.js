'use strict';

// Each subject and referent combination appears in each frame.
const frames = [
  ['is searching for', 'mother is ill.'],
  ['is waiting for', 'brother is late.'],
  ['just called', 'sister needs help.'],
  ['is talking to', 'father got a new job.'],
  ['is visiting', 'car broke down.'],
  ['is meeting', 'phone went missing.'],
  ['is looking for', 'passport was stolen.'],
  ['went to see', 'dog ran away.'],
];

function cases() {
  return frames.flatMap(([verb, rest], frame) =>
    ['She', 'He'].flatMap(subject => ['His', 'Her'].map(owner => ({
      frame, subject, owner, source: subject + ' ' + verb + ' ' +
        (subject === 'She' ? 'Daniel' : 'Anna') + '. ' + owner + ' ' + rest,
    }))));
}

function score(target, owner) {
  const forms = target.match(/(?<![а-яё])(?:его|её|ее)(?![а-яё])/giu) ?? [];
  if (forms.length !== 1) return 'review';
  return (forms[0].toLowerCase() === 'его') === (owner === 'His') ? 'match' : 'wrong';
}

const guidance = 'Preserve the owner of each possession or family relationship. Resolve each possessive independently of the subject of the preceding sentence. Keep explicitly stated gender.';

async function study(client, split = false) {
  const rows = cases();
  const results = [];
  for (const guided of [false, true]) {
    // Balanced mix per batch, same order in both arms.
    for (let i = 0; i < (split ? 8 : 4); i++) {
      const group = frames.map((_, frame) => rows[frame * 4 + (frame + i) % 4])
        .filter((_, frame) => !split || Math.floor(frame / 4) === Math.floor(i / 4));
      const response = await client.translate({
        texts: group.flatMap(g => split ? g.source.split(/(?<=\.) /) : [g.source]),
        targetLang: 'RU', targetName: 'Russian',
        sourceLang: 'EN', sourceName: 'English', history: [],
        context: guided ? guidance : '',
      });
      group.forEach((g, j) => {
        const target = split ? response.texts.slice(j * 2, j * 2 + 2).join(' ') : response.texts[j];
        results.push({ ...g, guided, target, result: score(target, g.owner) });
      });
    }
  }
  return results;
}

module.exports = { cases, score, study, guidance };

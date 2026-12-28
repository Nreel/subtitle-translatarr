'use strict';

// Exercise both ways of sending the same English cue through JSON. Leave
// unmatched quotes, measurements, nested quotes and styled markup alone.
function typographic(lines) {
  const text = lines.join('\n');
  if (/[<>\\{}“”«»]/u.test(text) || (text.match(/"/g) || []).length !== 2) return lines;
  const match = /(^|[\s(])"([^"]+)"(?=$|[\s.,!?;:)\u2014])/u.exec(text);
  if (!match || !/\p{L}/u.test(match[2]) || /^\s|\s$/u.test(match[2])) return lines;
  return text.replace(match[0], () => match[1] + '“' + match[2] + '”').split('\n');
}

function variant(subtitle) {
  return { ...subtitle, events: subtitle.events.map(e => ({ ...e, lines: typographic(e.lines) })) };
}

const controls = [
  '"The last train leaves\nat midnight."',
  'The sign says, "Please wait\nuntil the light turns green."',
  'Did she really say "never again"?',
  'He wrote "stop" on the note.',
  'The screen is 24" wide and 16" tall.',
  '"I thought you said...',
];

function spansLines({ lines }) {
  return lines.length === 2 && lines.every(line => line.includes('"')) && typographic(lines) !== lines;
}

// Stress test only. Place a break inside an otherwise intact quotation,
// preferring the most balanced eligible split. Keep every word in the cue.
function reflow(event) {
  const { eligible } = require('./cue-study');
  if (event.lines.length > 2 || event.lines.some(s => /^\s*[-–—♪]/u.test(s)) ||
      spansLines(event) || typographic(event.lines) === event.lines) return null;
  const text = event.lines.join(' ');
  const first = text.indexOf('"'), last = text.lastIndexOf('"');
  let best = null, score = Infinity;
  for (let i = first + 1; i < last; i++) {
    if (text[i] !== ' ' || /\s/u.test(text[i - 1])) continue;
    const candidate = { ...event, lines: [text.slice(0, i), text.slice(i + 1)] };
    const imbalance = Math.abs(candidate.lines[0].length - candidate.lines[1].length);
    if (imbalance < score && eligible(candidate) && spansLines(candidate)) {
      best = candidate;
      score = imbalance;
    }
  }
  return best;
}

module.exports = { typographic, variant, controls, spansLines, reflow };

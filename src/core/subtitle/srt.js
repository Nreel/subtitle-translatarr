'use strict';

const { parseTime, formatTime } = require('./time');

const TIME = String.raw`\d+(?::\d{2}){1,2}(?:[.,]\d{1,3})?`;
const TIMESTAMP_RE = new RegExp(String.raw`^\s*(${TIME})\s*-->\s*(${TIME})`);
const INDEX_RE = /^\s*\d+\s*$/;

/**
 * SubRip parser. Tolerates missing indices, trailing attributes on the
 * timestamp line (e.g. "X-Y" layer markers) and CRLF input.
 * @returns {{events: Array<{start:number,end:number,text:string}>}}
 */
function parse(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const events = [];
  let i = 0;
  while (i < lines.length) {
    const timestamp = TIMESTAMP_RE.exec(lines[i]);
    if (!timestamp) {
      i += 1;
      continue;
    }
    const start = parseTime(timestamp[1]);
    const end = parseTime(timestamp[2]);
    i += 1;
    const body = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !TIMESTAMP_RE.test(lines[i]) &&
      !(INDEX_RE.test(lines[i]) && i + 1 < lines.length && TIMESTAMP_RE.test(lines[i + 1]))
    ) {
      body.push(lines[i]);
      i += 1;
    }
    events.push({ start, end, lines: body });
  }
  return { events };
}

function serialize(subtitle) {
  const out = [];
  let number = 0;
  for (const event of subtitle.events ?? []) {
    if (!event.lines || event.lines.length === 0) continue;
    number += 1;
    out.push(String(number));
    out.push(`${formatTime(event.start, ',')} --> ${formatTime(event.end, ',')}`);
    out.push(...event.lines);
    out.push('');
  }
  return out.join('\n');
}

module.exports = { parse, serialize };

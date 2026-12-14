'use strict';

const { parseTime, formatTime } = require('./time');

const TIME = String.raw`\d+(?::\d{2}){1,2}(?:[.,]\d{1,3})?`;
const CUE_RE = new RegExp(String.raw`^\s*(${TIME})\s*-->\s*(${TIME})`);
const BLOCK_RE = /^(?:NOTE(?:[ \t]|$)|STYLE[ \t]*$|REGION[ \t]*$)/;

/** WebVTT parser: skips NOTE/STYLE/REGION blocks and cue identifiers. */
function parse(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const events = [];
  let i = /^WEBVTT(?:[ \t]|$)/.test(lines[0] ?? '') ? 1 : 0;
  let atBlockStart = true;
  while (i < lines.length) {
    if (lines[i].trim() === '') {
      atBlockStart = true;
      i += 1;
      continue;
    }
    if (atBlockStart && BLOCK_RE.test(lines[i])) {
      while (i < lines.length && lines[i].trim() !== '') i += 1;
      atBlockStart = true;
      continue;
    }
    const cue = CUE_RE.exec(lines[i]);
    if (!cue) {
      atBlockStart = false;
      i += 1;
      continue;
    }
    atBlockStart = false;
    const start = parseTime(cue[1]);
    const end = parseTime(cue[2]);
    i += 1;
    const body = [];
    while (i < lines.length && lines[i].trim() !== '' && !CUE_RE.test(lines[i])) {
      body.push(lines[i]);
      i += 1;
    }
    events.push({ start, end, lines: body });
  }
  return { events };
}

function serialize(subtitle) {
  const out = ['WEBVTT', ''];
  for (const event of subtitle.events ?? []) {
    if (event.lines.length === 0) continue;
    out.push(`${formatTime(event.start, '.')} --> ${formatTime(event.end, '.')}`);
    out.push(...event.lines);
    out.push('');
  }
  return out.join('\n');
}

module.exports = { parse, serialize };

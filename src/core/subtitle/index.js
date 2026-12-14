'use strict';

const srt = require('./srt');
const ass = require('./ass');
const vtt = require('./vtt');
const { countChars, stripMarkup } = require('./time');

const PARSERS = { srt, ass, vtt };

/**
 * Parse subtitle text into a format-neutral model:
 * `{ format, info, events: [{ start, end, lines: string[] }] }`
 * Markup (ASS override tags, HTML tags) is dropped; `\N` becomes a line break.
 */
function parse(text, format) {
  const parser = PARSERS[format];
  if (!parser) throw new Error(`unsupported subtitle format: ${format}`);
  const parsed = parser.parse(text);
  const events = parsed.events
    .filter((event) => !event.comment)
    .map((event) => ({
      start: event.start,
      end: event.end,
      style: event.style,
      lines: event.lines
        .flatMap((line) => splitLines(line, format))
        .map((line) => stripMarkup(line))
        .filter((line) => line.length > 0),
    }))
    .filter((event) => event.lines.length > 0);
  return { format, info: parsed.info ?? {}, events };
}

function splitLines(line, format) {
  if (format === 'ass') return line.replace(/\\N/gi, '\n').replace(/\\h/g, ' ').split(/\n+/);
  return line.split(/\n+/);
}

/** Serialize the neutral model into the requested format. */
function serialize(subtitle, format) {
  const serializer = PARSERS[format];
  if (!serializer) throw new Error(`unsupported subtitle format: ${format}`);
  return serializer.serialize(subtitle);
}

/** Flattened translation units: one array element per subtitle line. */
function toUnits(subtitle) {
  const units = [];
  subtitle.events.forEach((event, eventIndex) => {
    event.lines.forEach((line, lineIndex) => {
      units.push({ eventIndex, lineIndex, text: line });
    });
  });
  return units;
}

/** Rebuild events from translated texts, aligned with `toUnits()` order. */
function fromUnits(subtitle, texts) {
  const units = toUnits(subtitle);
  const events = subtitle.events.map((event) => ({ ...event, lines: [] }));
  units.forEach((unit, index) => {
    const text = String(texts[index] ?? '').trim();
    if (text.length === 0) return;
    events[unit.eventIndex].lines.push(text);
  });
  return { format: subtitle.format, info: subtitle.info, events: events.filter((event) => event.lines.length > 0) };
}

function estimateChars(subtitle) {
  let total = 0;
  for (const event of subtitle.events) {
    for (const line of event.lines) total += countChars(line);
  }
  return total;
}

/** First lines of an event list, for the language-identification popup. */
function preview(subtitle, maxLines = 4) {
  if (maxLines <= 0) return [];
  const lines = [];
  for (const event of subtitle.events) {
    for (const line of event.lines) {
      lines.push(line);
      if (lines.length >= maxLines) break;
    }
    if (lines.length >= maxLines) break;
  }
  return lines;
}

module.exports = { parse, serialize, toUnits, fromUnits, estimateChars, preview, countChars, SUPPORTED_FORMATS: ['srt', 'ass', 'vtt'] };

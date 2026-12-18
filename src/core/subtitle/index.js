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
  const events = [];
  for (const event of parsed.events) {
    if (event.comment) continue;
    let lines;
    const speakers = [];
    if (format === 'ass') {
      // ass.js already strips markup, splits \N lines and filters untranslatable
      // segments while keeping the raw segment list for the round-trip serializer.
      lines = Array.isArray(event.lines) ? event.lines.filter((line) => line.length > 0) : [];
    } else {
      lines = event.lines
        .flatMap((line) => splitLines(line, format))
        .map((line) => {
          const plain = stripMarkup(line);
          if (plain && format === 'vtt') {
            const voices = [...line.matchAll(/<v(?:\.[^\s>]*)?\s+([^>]+)>/gi)];
            const single = voices.length === 1 && !line.slice(0, voices[0].index).trim()
              && !/<\/v>\s*\S/i.test(line);
            speakers.push(single ? voices[0][1].trim().slice(0, 100) : '');
          }
          return plain;
        })
        .filter((line) => line.length > 0);
    }
    if (lines.length === 0) continue;
    const neutral = {
      start: event.start,
      end: event.end,
      style: event.style,
      lines,
    };
    if (event.speaker) neutral.speaker = event.speaker;
    if (speakers.some(Boolean)) neutral.speakers = speakers;
    if (format === 'ass') {
      neutral.rawText = event.raw ?? '';
      neutral.assSegments = Array.isArray(event.assSegments) ? event.assSegments : [];
      if (event.assSource) neutral.assSource = event.assSource;
    }
    events.push(neutral);
  }
  const result = { format, info: parsed.info ?? {}, events };
  if (parsed.source) result.source = parsed.source;
  return result;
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
      const speaker = event.speakers?.[lineIndex] || event.speaker;
      units.push({ eventIndex, lineIndex, text: line, ...(speaker ? { speaker } : {}) });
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
  return {
    ...subtitle,
    format: subtitle.format,
    info: subtitle.info,
    events: events.filter((event) => event.lines.length > 0),
  };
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

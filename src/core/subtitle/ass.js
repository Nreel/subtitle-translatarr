'use strict';

const { parseTime, formatTime } = require('./time');

const STYLE_DEFAULT = {
  name: 'Default',
  font: 'Arial',
  size: 16,
  primaryColour: '&HFFFFFF',
  secondaryColour: '&H000000',
  outlineColour: '&H000000',
  backColour: '&H000000',
  weight: 0,
  italic: 0,
  underline: 0,
  scaleX: 100,
  scaleY: 100,
  spacing: 0,
  angle: 0,
  borderStyle: 3,
  outline: 1.5,
  shadow: 0,
  alignment: 2,
};

// Particle/lighting effect styles are visual animation, not translatable text.
// They can occur tens of thousands of times in anime "Full Subtitles" tracks.
const EFFECT_STYLE = /^(?:glow|fx|effects?|particles?|sparks?|sparkles?|flares?|beams?|rays?|dust|orbs?|shapes?|masks?|drawings?)(?:[\s_-]*\d+)?$/i;
const DRAWING_OVERRIDE = /\\p[1-9](?!\d)/i;

function isEffectStyle(style) {
  return EFFECT_STYLE.test(String(style ?? '').trim());
}

function isVectorDrawing(rawText) {
  return DRAWING_OVERRIDE.test(String(rawText ?? ''));
}

/**
 * ASS/SSA parser. Reads script info, styles (kept for reference) and events.
 * `Format:` lines define field order, so trailing Text may contain commas.
 */
function parse(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const info = {};
  const styles = [];
  const events = [];
  let section = '';
  let format = null;

  for (const line of lines) {
    const header = /^\s*\[(.+)\]\s*$/.exec(line);
    if (header) {
      section = header[1].toLowerCase();
      format = null;
      continue;
    }
    const kv = /^\s*([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    const value = kv[2];

    if (section === 'script info') {
      info[key.toLowerCase()] = value;
    } else if (section === 'v4 styles' || section === 'v4+ styles' || section === 'styles') {
      if (key === 'Format') {
        format = value.split(',').map((field) => field.trim().toLowerCase());
      } else if (key === 'Style' || key === 'Style-AA' || key === 'StyleCMML') {
        const fields = splitFields(value, format);
        styles.push({ name: fields[0] ?? 'Default', ...fieldsToObject(fields, format) });
      }
    } else if (section === 'events' || section === 'aegisub events') {
      if (key === 'Format') {
        format = value.split(',').map((field) => field.trim().toLowerCase());
      } else if (key === 'Dialogue' || key === 'Comment') {
        const fields = splitFields(value, format);
        const obj = fieldsToObject(fields, format);
        const raw = obj.text ?? fields[fields.length - 1] ?? '';
        if (key === 'Dialogue' && (isEffectStyle(obj.style) || isVectorDrawing(raw))) continue;
        events.push({
          start: parseTime(obj.start ?? ''),
          end: parseTime(obj.end ?? ''),
          style: obj.style ?? 'Default',
          comment: key === 'Comment',
          raw,
          lines: raw.split(/\n/),
        });
      }
    }
  }

  return { info, styles, events };
}

const DEFAULT_FIELDS = ['order', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];

/**
 * `String.split(',', limit)` drops the tail, and ASS Text may contain commas,
 * so split everything except the last field and rejoin the remainder.
 */
function splitFields(value, format) {
  const names = format ?? DEFAULT_FIELDS;
  const parts = value.split(',');
  if (parts.length <= names.length) return parts;
  return [...parts.slice(0, names.length - 1), parts.slice(names.length - 1).join(',')];
}

function fieldsToObject(fields, format) {
  const names = format ?? DEFAULT_FIELDS;
  const obj = {};
  names.forEach((name, index) => {
    if (fields[index] !== undefined) obj[name] = fields[index];
  });
  return obj;
}

function hexColour(value) {
  const match = /&H([0-9A-F]{1,8})(?![0-9A-F])/i.exec(String(value));
  if (match) return match[1].slice(-6).padStart(6, '0');
  return STYLE_DEFAULT.primaryColour.replace(/^&H/i, '');
}

function buildHeader(info) {
  const playResX = Number(info.playresx) || 1280;
  const playResY = Number(info.playresy) || 720;
  const wrap = info.wrapstyle ?? 'Normal';
  const scaled = info.scaledresandfonts ?? 'No';
  const style = info.style ?? STYLE_DEFAULT;
  const primary = hexColour(style.primaryColour ?? STYLE_DEFAULT.primaryColour);
  return [
    '[Script Info]',
    'Title: translated by Subtitle Translator',
    'ScriptType: v4.00+',
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    `WrapStyle: ${wrap}`,
    `ScaledResAndFonts: ${scaled}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, Rating, Accessible, Hidden',
    `Style: Default, ${style.font ?? STYLE_DEFAULT.font}, ${style.size ?? STYLE_DEFAULT.size}, &H${primary}, &H000000FF, &H000000FF, &H000000AA, 0, 0, 0, 0, 100, 100, 0, 0, ${style.borderStyle ?? STYLE_DEFAULT.borderStyle}, ${style.outline ?? STYLE_DEFAULT.outline}, 0, ${style.alignment ?? STYLE_DEFAULT.alignment}, 0, 1, 0`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ].join('\n');
}

/** ASS uses ms with three decimals; legacy files with centiseconds are re-emitted in ms. */
function serialize(subtitle) {
  const header = buildHeader(subtitle.info ?? {});
  const body = (subtitle.events ?? [])
    .filter((event) => event.lines.length > 0)
    .map((event) => {
      const text = event.lines.map((line) => line.replace(/\s+/g, ' ')).join('\\N');
      return `Dialogue: 0,${formatTime(event.start, '.')},${formatTime(event.end, '.')},${event.style || 'Default'},,0,0,0,,${text}`;
    });
  return `${header}\n${body.join('\n')}\n`;
}

module.exports = { parse, serialize, STYLE_DEFAULT };

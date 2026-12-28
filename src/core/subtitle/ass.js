'use strict';

const { parseTime, formatTime, stripMarkup } = require('./time');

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

// Visual/animation styles (particles, glows, flashes, shape layers, ...) are not
// translatable text. They can occur tens of thousands of times in anime "Full Subtitles"
// tracks, so they stay in the ASS file untouched but never reach the model.
const EFFECT_STYLE = /(?:^|[\s_.-])(?:glow|fx|effects?|particles?|emitters?|sparks?|sparkles?|twinkle|flares?|beams?|rays?|dust|orbs?|shapes?|masks?|drawings?|lights?|lighting|flash|blur|smoke|fire|flames?|embers?|rain|snow|wind|waves?|motion|speed|impact|shake|vibrate|wobble|glitter|shimmer|strobe|overlays?|background|bg|textures?|patterns?|circles?|squares?|triangles?|stars?|hearts?|bubbles?|auras?|energy|magic|water|splash|ambient|transitions?|transforms?|glitch|distort|vignette|comet|meteor|lightning|shadow|outline|stroke|bevel|extrude|watermark)(?:$|[\s_.-]|\d)/i;

// Symbol/icon fonts render letters as pictures: the subtitle text is glyph indices
// ("1jβj?" etc), not words. Keep those events verbatim and out of translation.
const SYMBOL_FONT = /(?:^|[\s_-])(?:wingdings?|webdings|symbols?|symbola|zapf\s*dingbats?|dingbats?|marlett|bookshelf\s*symbol|mt\s*extra|segmdl2|segoe\s+mdl2(?:\s+assets)?|seguisym|seguiemj|segoe\s+ui\s+(?:symbol|emoji)|font\s*awesome|material\s*(?:icons|symbols)|icomoon|glyphicons|entypo|themify|ionicons|octicons|emojione|emoji|noto\s+(?:color\s+)?emoji|apple\s+color\s+emoji|openmoji|twemoji|bravura|mathjax|stix)(?:$|[\s_-]|\d)/i;

// Styles that are never dialogue text: karaoke syllable tracks, OP/ED credits,
// songs/lyrics, inserted song text, etc. In anime "Dialog - ENG" ASS tracks these
// can contain tens of thousands of tiny per-syllable events ("to", "ki", "ya")
// that must stay untouched instead of becoming per-syllable LLM requests.
const SKIP_STYLE = /(?:^|[^A-Za-z0-9])(?:karaoke|kfx|k-templater?|songs?|lyrics?|openings?|endings?|credits?|staff|insert|romaji|furigana|ncop|nced|op|ed)(?:$|[^A-Za-z0-9]|\d)/i;

// Broad hint used only for glyph-garbage detection, never to skip readable signs.
const NON_DIALOGUE_STYLE = /(?:^|[\s_.-])(?:signs?|songs?|karaoke|typeset(?:ting)?|op|ed|openings?|endings?|titles?|credits?|notes?|lyrics?|logos?|symbols?|shapes?|effects?|fx)(?:$|[\s_.-]|\d)/i;

const MUSIC_CHARS = '♪♫♩♬🎵🎶';
const MUSIC_LEAD = new RegExp(`^[${MUSIC_CHARS}]+\\s*`, 'u');
const MUSIC_TRAIL = new RegExp(`\\s*[${MUSIC_CHARS}]+$`, 'u');
const PUA_OR_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uE000-\uF8FF\uFFFD]/;

// Leading/trailing override blocks around a line are kept verbatim and glued back
// around the translated text (SubtitleEdit's AssaTagStripper approach).
const LEADING_BLOCKS = /^\s*(?:\{[^}]*\}\s*)*/;
const TRAILING_BLOCKS = /(?:\s*\{[^}]*\})+\s*$/;
const BLOCK_RE = /\{[^}]*\}/g;
const LINE_GLOBAL_TAG = /^(?:an\d|a\d+|q\d|pos\([^)]*\)|move\([^)]*\)|org\([^)]*\)|fade?\([^)]*\)|i?clip\([^)]*\))$/;
const DRAWING_BLOCK = /\{[^}]*\\p[1-9]/i;
const KARAOKE_TAG = /\\(?:kf|ko|kt|k)\s*\d/i;
const VECTOR_CLIP_PATH = /\\(?:i?clip)\s*\((?:\s*\d+\s*,)?\s*m\b/i;
const MIN_TRANSLATABLE_DURATION_US = 60_000;
const INLINE_FONT_TAG = /\\fn([^\\}]*)/g;

const DEFAULT_FIELDS = ['order', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
const SSA_DEFAULT_FIELDS = ['marked', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];

function isEffectStyle(style) {
  return EFFECT_STYLE.test(String(style ?? '').trim());
}

function isNonDialogueStyle(style) {
  return NON_DIALOGUE_STYLE.test(String(style ?? '').trim());
}

function isSkippableStyle(style) {
  return SKIP_STYLE.test(String(style ?? '').trim());
}

function hasKaraokeTags(rawText) {
  return KARAOKE_TAG.test(String(rawText ?? ''));
}

function hasVectorClipPath(rawText) {
  return VECTOR_CLIP_PATH.test(String(rawText ?? ''));
}

/**
 * Detect junk styles by content shape, independent of their names:
 * - karaoke/credit syllable styles: >100 events, 70%+ tiny fragments, avg <=5 chars;
 * - clip-mask animation styles: >=30 events, majority vector-clip paths, avg <1s;
 * - flicker/title animation frames: >=50 events, 80%+ under 0.3s, avg <0.3s.
 */
function findJunkStyles(rawEvents) {
  const stats = new Map();
  for (const rawEvent of rawEvents) {
    if (rawEvent.key === 'comment' || rawEvent.effect) continue;
    if (isEffectStyle(rawEvent.style) || isSkippableStyle(rawEvent.style)) continue;
    if (isVectorDrawing(rawEvent.rawText)) continue;
    const plain = stripMarkup(rawEvent.rawText.replace(/\\h/g, ' ').replace(/\\[Nn]/g, ' ')).trim();
    if (!plain || !/\p{L}/u.test(plain) || hasUnrenderableGlyphs(plain)) continue;
    const key = rawEvent.style.toLowerCase();
    let entry = stats.get(key);
    if (!entry) {
      entry = {
        total: 0,
        short: 0,
        chars: 0,
        clip: 0,
        shortDuration: 0,
        duration: 0,
      };
      stats.set(key, entry);
    }
    const duration = Math.max(0, rawEvent.end - rawEvent.start);
    entry.total += 1;
    entry.chars += plain.length;
    entry.duration += duration;
    if (plain.length <= 4) entry.short += 1;
    if (duration < 300_000) entry.shortDuration += 1;
    if (hasVectorClipPath(rawEvent.rawText)) entry.clip += 1;
  }
  const result = new Set();
  for (const [style, entry] of stats.entries()) {
    const avgDuration = entry.duration / entry.total;
    const karaokeLike = entry.total >= 100
      && entry.short / entry.total >= 0.7
      && entry.chars / entry.total <= 5;
    const clipAnimated = entry.total >= 30
      && entry.clip / entry.total >= 0.7
      && avgDuration < 1_000_000;
    const flickerLike = entry.total >= 50
      && entry.shortDuration / entry.total >= 0.8
      && avgDuration < 300_000;
    if (karaokeLike || clipAnimated || flickerLike) result.add(style);
  }
  return result;
}

function isSymbolFont(font) {
  return SYMBOL_FONT.test(String(font ?? '').trim());
}

function hasInlineSymbolFont(rawText) {
  const text = String(rawText ?? '');
  INLINE_FONT_TAG.lastIndex = 0;
  for (const block of text.match(BLOCK_RE) ?? []) {
    INLINE_FONT_TAG.lastIndex = 0;
    let match;
    while ((match = INLINE_FONT_TAG.exec(block)) !== null) {
      if (isSymbolFont(match[1])) return true;
    }
  }
  return false;
}

/**
 * True when an event contains a non-text ASS vector drawing. Drawings can appear in
 * leading, middle or trailing override blocks; the whole event is left untouched.
 */
function isVectorDrawing(rawText) {
  return DRAWING_BLOCK.test(String(rawText ?? ''));
}

/** Fallback for malformed drawings whose \p1 tag was lost: "m 0 0 l 10 10 ...". */
function isBareDrawingText(text) {
  const value = String(text ?? '').trim();
  return /^m\s+/i.test(value) && /[lm]\s+-?\d/i.test(value) && /^[0-9\s.,lempbnsct-]+$/i.test(value);
}

function hasUnrenderableGlyphs(text) {
  return PUA_OR_CONTROL.test(String(text ?? ''));
}

function peelMusicWrappers(text) {
  let value = String(text ?? '').trim();
  let changed = true;
  while (changed) {
    changed = false;
    const lead = MUSIC_LEAD.exec(value);
    if (lead) {
      value = value.slice(lead[0].length);
      changed = true;
    }
    const trail = MUSIC_TRAIL.exec(value);
    if (trail) {
      value = value.slice(0, trail.index);
      changed = true;
    }
    value = value.trim();
  }
  return value;
}

/**
 * Conservatively detect text that is really a custom font's glyph index string rather
 * than language text: short whitespace-free tokens mixing Latin and Greek letters are a
 * common sign/template artifact ("1jβj?") and never occur in normal dialogue.
 */
function looksLikeGlyphGarbage(text) {
  const value = String(text ?? '').trim();
  if (!value) return true;
  if (!/\s/.test(value) && value.length <= 32) {
    const latin = /[A-Za-z]/.test(value);
    const greek = /[\u0370-\u03FF\u1F00-\u1FFF]/.test(value);
    if (latin && greek) return true;
  }
  return false;
}

function isTranslatableText(text, styleName) {
  const value = String(text ?? '').trim();
  if (!value) return false;
  if (hasUnrenderableGlyphs(value)) return false;
  const bare = peelMusicWrappers(value);
  if (!bare) return false;
  if (!/\p{L}/u.test(bare)) return false;
  if (isNonDialogueStyle(styleName) && looksLikeGlyphGarbage(bare)) return false;
  return true;
}

/** Split raw ASS text on \N / \n while preserving separators and per-line formatting. */
function splitAssSegments(rawText) {
  const tokens = String(rawText ?? '').split(/(\\[Nn])/);
  const segments = [];
  for (let index = 0; index < tokens.length; index += 2) {
    const raw = tokens[index] ?? '';
    const sep = tokens[index + 1] ?? '';
    const plainLine = stripMarkup(raw.replace(/\\h/g, ' '));
    const plain = peelMusicWrappers(plainLine);
    segments.push({ raw, sep, plain, translatable: false });
  }
  return segments;
}

function defaultFieldsForScript(info, seenV4Styles) {
  const scriptType = String(info.scripttype ?? '').toLowerCase();
  if (seenV4Styles && !/v4\.00\+/.test(scriptType)) return SSA_DEFAULT_FIELDS;
  return DEFAULT_FIELDS;
}

/**
 * ASS/SSA parser. Reads script info, styles (kept for reference) and events.
 * `Format:` lines define field order, so trailing Text may contain commas.
 *
 * Non-dialogue events (comments, drawings, visual effects, symbol-font glyphs, music-only
 * lines, pure tag lines) stay in `source.lines` verbatim and never become translation
 * units. Every parsed event keeps its original source line and raw text/segments so the
 * serializer can round-trip the whole script and only replace translated dialogue text.
 */
function parse(text) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const info = {};
  const styles = [];
  const rawEvents = [];
  let section = '';
  let format = null;
  let seenV4Styles = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const header = /^\s*\[(.+)\]\s*$/.exec(line);
    if (header) {
      section = header[1].toLowerCase();
      format = null;
      if (section === 'v4 styles') seenV4Styles = true;
      continue;
    }
    const kv = /^\s*([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    const lowerKey = key.toLowerCase();
    const value = kv[2];

    if (section === 'script info') {
      info[lowerKey] = value;
    } else if (section === 'v4 styles' || section === 'v4+ styles' || section === 'styles') {
      if (lowerKey === 'format') {
        format = value.split(',').map((field) => field.trim().toLowerCase());
      } else if (lowerKey === 'style' || lowerKey === 'style-aa' || lowerKey === 'stylecmml') {
        const fields = splitFields(value, format);
        const obj = fieldsToObject(fields, format);
        styles.push({ ...obj, name: fields[0] ?? obj.name ?? 'Default' });
      }
    } else if (section === 'events' || section === 'aegisub events') {
      if (lowerKey === 'format') {
        format = value.split(',').map((field) => field.trim().toLowerCase());
      } else if (lowerKey === 'dialogue' || lowerKey === 'dialog' || lowerKey === 'comment') {
        const eventFormat = format ?? defaultFieldsForScript(info, seenV4Styles);
        const fields = splitFields(value, eventFormat);
        const obj = fieldsToObject(fields, eventFormat);
        const textIndex = eventFormat.indexOf('text');
        const rawText = obj.text ?? (textIndex >= 0 ? fields[textIndex] : fields[fields.length - 1]) ?? '';
        const prefix = value.slice(0, Math.max(0, value.length - rawText.length));
        const lead = line.slice(0, Math.max(0, line.length - value.length));
        rawEvents.push({
          key: lowerKey,
          lineIndex: index,
          start: parseTime(obj.start ?? ''),
          end: parseTime(obj.end ?? ''),
          style: (obj.style ?? 'Default').trim() || 'Default',
          speaker: String(obj.name || obj.actor || '').trim().slice(0, 100),
          effect: String(obj.effect ?? '').trim(),
          rawText,
          lead,
          prefix,
        });
      }
    }
  }

  const styleMap = new Map();
  for (const style of styles) {
    if (style && style.name !== undefined) {
      styleMap.set(String(style.name).trim().toLowerCase(), style);
    }
  }

  const junkStyles = findJunkStyles(rawEvents);
  const events = [];
  for (const rawEvent of rawEvents) {
    if (rawEvent.key === 'comment') {
      const segments = splitAssSegments(rawEvent.rawText);
      events.push({
        start: rawEvent.start,
        end: rawEvent.end,
        style: rawEvent.style,
        comment: true,
        raw: rawEvent.rawText,
        lines: segments.map((segment) => segment.plain).filter(Boolean),
      });
      continue;
    }
    if (rawEvent.end - rawEvent.start < MIN_TRANSLATABLE_DURATION_US) continue;

    const style = styleMap.get(rawEvent.style.toLowerCase()) ?? null;
    const styleFont = style?.fontname ?? style?.fontName ?? '';
    if (isEffectStyle(rawEvent.style)
      || isSkippableStyle(rawEvent.style)
      || junkStyles.has(rawEvent.style.toLowerCase())) continue;
    if (rawEvent.effect) continue;
    if (hasKaraokeTags(rawEvent.rawText)) continue;
    if (isVectorDrawing(rawEvent.rawText)) continue;
    if (isBareDrawingText(stripMarkup(rawEvent.rawText.replace(/\\h/g, ' ')))) continue;
    if (isSymbolFont(styleFont) || hasInlineSymbolFont(rawEvent.rawText)) continue;

    const segments = splitAssSegments(rawEvent.rawText);
    for (const segment of segments) {
      if (!segment.plain) continue;
      if (!isTranslatableText(segment.plain, rawEvent.style)) continue;
      segment.translatable = true;
    }
    const translatedLines = segments.filter((segment) => segment.translatable).map((segment) => segment.plain);
    if (translatedLines.length === 0) continue;

    events.push({
      start: rawEvent.start,
      end: rawEvent.end,
      style: rawEvent.style,
      comment: false,
      ...(rawEvent.speaker ? { speaker: rawEvent.speaker } : {}),
      raw: rawEvent.rawText,
      lines: translatedLines,
      sourceLine: rawEvent.lineIndex,
      assSource: {
        lineIndex: rawEvent.lineIndex,
        lead: rawEvent.lead,
        prefix: rawEvent.prefix,
      },
      assSegments: segments,
    });
  }

  return {
    info,
    styles,
    events,
    source: { format: 'ass', lines },
  };
}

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
    'Title: translated by subtitle-translatarr',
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

function isLineGlobalBlock(block) {
  const inner = block.slice(1, -1);
  const tags = inner.split('\\').slice(1).filter((tag) => tag.length > 0);
  if (tags.length === 0) return false;
  return tags.every((tag) => LINE_GLOBAL_TAG.test(tag.trim()));
}

function stripLeadingBlocks(text) {
  const match = LEADING_BLOCKS.exec(text);
  return match ? match[0] : '';
}

function isSingleTagWrapper(inner, tagName) {
  const re = new RegExp(`<(/?)${tagName}(?:\\s[^>]*)?>`, 'gi');
  let depth = 0;
  let match;
  while ((match = re.exec(inner)) !== null) {
    depth += match[1] ? -1 : 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/**
 * Rebuild one raw ASS text line around translated text:
 * - leading/trailing override blocks stay verbatim;
 * - whole-line <i>/<b>/<u>/<font> wrappers and ♪/♫ music wrappers are peeled and restored;
 * - position/animation/alignment tags that apply to the whole line are hoisted to the
 *   front; inline styling blocks are dropped (the model never sees them).
 */
function preserveAssFormatting(raw, target) {
  let translated = String(target ?? '').replace(/\s+/g, ' ').trim();
  if (!translated) return raw;

  let rest = String(raw ?? '');
  let prefix = '';
  let suffix = '';

  const moveWhitespace = () => {
    const start = rest.trimStart();
    prefix += rest.slice(0, rest.length - start.length);
    const trimmed = start.trimEnd();
    suffix = start.slice(trimmed.length) + suffix;
    rest = trimmed;
  };

  const leading = stripLeadingBlocks(rest);
  if (leading) {
    prefix += leading;
    rest = rest.slice(leading.length);
  }
  const trailing = TRAILING_BLOCKS.exec(rest);
  if (trailing) {
    suffix = trailing[0] + suffix;
    rest = rest.slice(0, trailing.index);
  }
  moveWhitespace();

  let changed = true;
  while (changed && rest) {
    changed = false;
    const openMatch = /^<(i|b|u|font)(?:\s[^>]*)?>/i.exec(rest);
    if (openMatch) {
      const tagName = openMatch[1].toLowerCase();
      const closeRe = new RegExp(`</${tagName}>\\s*$`, 'i');
      const closeMatch = closeRe.exec(rest);
      if (closeMatch && closeMatch.index >= openMatch[0].length) {
        const inner = rest.slice(openMatch[0].length, closeMatch.index);
        if (isSingleTagWrapper(inner, tagName)) {
          prefix += openMatch[0];
          suffix = rest.slice(closeMatch.index) + suffix;
          rest = inner;
          moveWhitespace();
          changed = true;
          continue;
        }
      }
    }
    const leadMusic = MUSIC_LEAD.exec(rest);
    if (leadMusic) {
      prefix += leadMusic[0];
      rest = rest.slice(leadMusic[0].length);
      changed = true;
    }
    const trailMusic = MUSIC_TRAIL.exec(rest);
    if (trailMusic) {
      suffix = trailMusic[0] + suffix;
      rest = rest.slice(0, trailMusic.index);
      changed = true;
    }
    if (changed) moveWhitespace();
  }

  // Hoist whole-line override blocks found in the middle; drop inline style blocks.
  for (const block of rest.match(BLOCK_RE) ?? []) {
    if (isLineGlobalBlock(block)) prefix += block;
  }

  return `${prefix}${translated}${suffix}`;
}

function rebuildAssText(rawText, segments, translatedLines) {
  const sourceSegments = Array.isArray(segments) && segments.length > 0
    ? segments
    : splitAssSegments(rawText);
  const translations = Array.isArray(translatedLines) ? translatedLines : [];
  let translationIndex = 0;
  let out = '';
  for (const segment of sourceSegments) {
    let content = segment.raw;
    if (segment.translatable) {
      const target = translations[translationIndex];
      translationIndex += 1;
      const targetText = target === undefined ? '' : String(target).trim();
      if (targetText && targetText === segment.plain) {
        // Untouched line (or identical translation): keep inline formatting byte-exact.
        content = segment.raw;
      } else if (targetText) {
        content = preserveAssFormatting(segment.raw, targetText);
      }
    }
    out += content + (segment.sep ?? '');
  }
  return out;
}

function serializePreserved(subtitle) {
  const lines = subtitle.source.lines.slice();
  const events = Array.isArray(subtitle.events) ? subtitle.events : [];
  for (const event of events) {
    if (!event || !event.assSource || !Number.isInteger(event.assSource.lineIndex)) continue;
    if (event.assSource.lineIndex < 0 || event.assSource.lineIndex >= lines.length) continue;
    if (!Array.isArray(event.lines) || event.lines.length === 0) continue;
    const rawText = typeof event.rawText === 'string'
      ? event.rawText
      : (lines[event.assSource.lineIndex] ?? '');
    const newText = rebuildAssText(rawText, event.assSegments, event.lines);
    lines[event.assSource.lineIndex] = `${event.assSource.lead}${event.assSource.prefix}${newText}`;
  }
  return lines.join('\n');
}

function legacySerialize(subtitle) {
  const header = buildHeader(subtitle.info ?? {});
  const body = (subtitle.events ?? [])
    .filter((event) => event.lines.length > 0)
    .map((event) => {
      const text = event.lines.map((line) => line.replace(/\s+/g, ' ')).join('\\N');
      return `Dialogue: 0,${formatTime(event.start, '.')},${formatTime(event.end, '.')},${event.style || 'Default'},,0,0,0,,${text}`;
    });
  return `${header}\n${body.join('\n')}\n`;
}

/**
 * ASS serialization. When the subtitle was parsed from an ASS source, preserve its
 * original header, styles, fonts/graphics attachments, comments, drawing/effect events
 * and formatting, replacing only the translated text. Formats converted from SRT/VTT
 * use the minimal ASS header.
 */
function serialize(subtitle) {
  if (subtitle && subtitle.source && Array.isArray(subtitle.source.lines)
    && subtitle.source.format === 'ass') {
    return serializePreserved(subtitle);
  }
  return legacySerialize(subtitle);
}

module.exports = {
  parse,
  serialize,
  STYLE_DEFAULT,
  isEffectStyle,
  isVectorDrawing,
  isTranslatableText,
};

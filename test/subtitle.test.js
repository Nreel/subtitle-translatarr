'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const subtitle = require('../src/core/subtitle');

const ASS = `[Script Info]
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment
Style: Default,Arial,18,&Hffffff,&H000000,&H000000,0,0,100,100,0,0,3,1.5,0,2

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:03.25,Default,,0,0,0,,{\\c&HFF0000&}Hello{\\c}, world
Dialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,<i>Romaji</i> text
Dialogue: 0,0:00:06.00,0:00:08.00,Default,,0,0,0,,First\\NSecond
Comment: 0,0:00:00.00,0:00:00.10,Default,,0,0,0,,hidden
`;

const SRT = `1
00:00:01,500 --> 00:00:03,250
Hello, world

2
00:00:04,000 --> 00:00:05,000
Two lines
here
`;

test('ASS parse drops override and HTML markup, keeps timing', () => {
  const parsed = subtitle.parse(ASS, 'ass');
  assert.equal(parsed.events.length, 3, 'comment events are skipped');
  assert.equal(parsed.events[0].start, 1_500_000);
  assert.equal(parsed.events[0].end, 3_250_000);
  assert.deepEqual(parsed.events[0].lines, ['Hello, world']);
  assert.deepEqual(parsed.events[1].lines, ['Romaji text']);
  assert.deepEqual(parsed.events[2].lines, ['First', 'Second'], '\\N becomes a line break');
  assert.equal(parsed.info.playresx, '1280');
});

test('ASS parse skips particle/effect styles and vector drawings', () => {
  const ass = `[Script Info]
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Real dialogue
Dialogue: 0,0:00:01.00,0:00:01.10,Glow,,0,0,0,fx,{\\an5}7
Dialogue: 0,0:00:01.00,0:00:01.10,Glow 2,,0,0,0,fx,9
Dialogue: 0,0:00:01.00,0:00:02.00,Signs,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}
Dialogue: 0,0:00:02.00,0:00:03.00,Signs,,0,0,0,,A readable sign
`;
  const parsed = subtitle.parse(ass, 'ass');
  assert.deepEqual(parsed.events.map((event) => event.lines), [['Real dialogue'], ['A readable sign']]);
});

test('ASS parse skips karaoke/OP/ED/lyric styles and karaoke-timed events', () => {
  const ass = `[Script Info]
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Real dialogue
Dialogue: 0,0:00:02.00,0:00:02.10,ED - R,,0,0,0,,{\\an5\\pos(778,96)}to
Dialogue: 0,0:00:02.10,0:00:02.20,ED - E,,0,0,0,,Standing in this frozen landscape
Dialogue: 0,0:00:02.20,0:00:02.30,OP 1,,0,0,0,,Opening song line
Dialogue: 0,0:00:02.30,0:00:02.40,Karaoke,,0,0,0,,ka
Dialogue: 0,0:00:02.40,0:00:02.50,Insert,,0,0,0,,Memories
Dialogue: 0,0:00:02.50,0:00:02.60,Default,,0,0,0,,{\\k20}to{\\k30}ki
Dialogue: 0,0:00:02.60,0:00:02.70,Default,,0,0,0,,Snow
Dialogue: 0,0:00:02.70,0:00:02.80,Signs,,0,0,0,,A readable sign
`;
  const parsed = subtitle.parse(ass, 'ass');
  assert.deepEqual(
    parsed.events.map((event) => event.lines),
    [['Real dialogue'], ['Snow'], ['A readable sign']],
    'karaoke/credit styles and \\k-timed events stay out while short dialogue and signs remain',
  );
  const rebuilt = subtitle.fromUnits(parsed, parsed.events.map((event) => event.lines.join(' ')));
  const out = subtitle.serialize(rebuilt, 'ass');
  assert.ok(out.includes('ED - R'));
  assert.ok(out.includes('{\\k20}to{\\k30}ki'));
  assert.ok(out.includes('Insert,,0,0,0,,Memories'));
});

test('ASS parse detects karaoke-like styles with opaque names by tiny-fragment volume', () => {
  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Real dialogue',
  ];
  const syllables = ['to', 'ki', 'ga', 'na', 'ru', 'ya'];
  for (let i = 0; i < 120; i += 1) {
    lines.push(`Dialogue: 0,0:00:03.00,0:00:03.10,WeirdK,,0,0,0,,${syllables[i % syllables.length]}`);
  }
  const parsed = subtitle.parse(lines.join('\n'), 'ass');
  assert.deepEqual(parsed.events.map((event) => event.lines), [['Real dialogue']]);
});

test('ASS parse skips ultra-short animation frames and clip-animated title styles', () => {
  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Readable dialogue',
    'Dialogue: 0,0:00:02.00,0:00:02.04,Default,,0,0,0,,Flash frame',
    'Dialogue: 0,0:00:03.00,0:00:05.00,Title Card,,0,0,0,,The Journey Begins',
  ];
  for (let i = 0; i < 40; i += 1) {
    lines.push(`Dialogue: 0,0:00:06.${String(i).padStart(2, '0')},0:00:06.${String(i + 10).padStart(2, '0')},Episode Title,,0,0,0,,{\\clip(m 0 0 l 10 10)\\pos(100,100)}"B8To!`);
  }
  const parsed = subtitle.parse(lines.join('\n'), 'ass');
  assert.deepEqual(
    parsed.events.map((event) => event.lines),
    [['Readable dialogue'], ['The Journey Begins']],
  );
});

test('SRT parse handles multi-line cues and index-free files', () => {
  const parsed = subtitle.parse(SRT, 'srt');
  assert.equal(parsed.events.length, 2);
  assert.deepEqual(parsed.events[1].lines, ['Two lines', 'here']);

  const noIndex = `00:00:01,000 --> 00:00:02,000\ntext\n`;
  const loose = subtitle.parse(noIndex, 'srt');
  assert.equal(loose.events.length, 1);
  assert.equal(loose.events[0].start, 1_000_000);
});

test('serialization preserves timing in both formats', () => {
  const parsed = subtitle.parse(SRT, 'srt');
  const asAss = subtitle.serialize(parsed, 'ass');
  assert.match(asAss, /PlayResX: 1280/);
  assert.match(asAss, /Dialogue: 0,00:00:01\.500,00:00:03\.250,Default/);

  const asSrt = subtitle.serialize(subtitle.parse(ASS, 'ass'), 'srt');
  assert.match(asSrt, /00:00:01,500 --> 00:00:03,250/);
  assert.match(asSrt, /First\nSecond/);
});

test('units translate line-by-line and rebuild events', () => {
  const parsed = subtitle.parse(ASS, 'ass');
  const units = subtitle.toUnits(parsed);
  assert.deepEqual(units.map((unit) => unit.text), ['Hello, world', 'Romaji text', 'First', 'Second']);

  const translated = units.map((unit) => `DE:${unit.text}`);
  const rebuilt = subtitle.fromUnits(parsed, translated);
  assert.equal(rebuilt.events.length, 3);
  assert.deepEqual(rebuilt.events[2].lines, ['DE:First', 'DE:Second'], 'two lines stay in one cue');
  assert.equal(rebuilt.events[0].start, 1_500_000);

  const dropped = subtitle.fromUnits(parsed, [...translated.slice(0, 2), '', '']);
  assert.equal(dropped.events.length, 2, 'cues that translate to nothing are dropped');
});

test('character estimate counts every line', () => {
  const parsed = subtitle.parse(SRT, 'srt');
  assert.equal(subtitle.estimateChars(parsed), 'Hello, world'.length + 'Two lineshere'.length);
});

test('WebVTT parses cues and serializes back', () => {
  const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nline A\n\nNOTE translator\n\n00:00:03.500 --> 00:00:04.000\nline B\n`;
  const parsed = subtitle.parse(vtt, 'vtt');
  assert.equal(parsed.events.length, 2);
  assert.match(subtitle.serialize(parsed, 'vtt'), /WEBVTT/);
  assert.match(subtitle.serialize(parsed, 'vtt'), /00:00:03\.500 --> 00:00:04\.000/);
});

test('empty tracks report zero events', () => {
  assert.equal(subtitle.parse('', 'srt').events.length, 0);
  assert.equal(subtitle.parse('[Script Info]\nPlayResX: 1280\n', 'ass').events.length, 0);
});

test('SRT cue without blank separator does not swallow the next index', () => {
  const parsed = subtitle.parse('1\n00:00:01,000 --> 00:00:02,000\nFirst\n2\n00:00:03,000 --> 00:00:04,000\nSecond\n', 'srt');
  assert.equal(parsed.events.length, 2);
  assert.deepEqual(parsed.events[0].lines, ['First']);
  assert.deepEqual(parsed.events[1].lines, ['Second']);
});

test('timestamps over 99 hours parse and round-trip', () => {
  const srt = '1\n100:00:00,000 --> 100:00:01,500\nLong\n';
  const parsedSrt = subtitle.parse(srt, 'srt');
  assert.equal(parsedSrt.events.length, 1);
  assert.equal(parsedSrt.events[0].start, 360000000000);
  assert.equal(parsedSrt.events[0].end, 360001500000);
  assert.match(subtitle.serialize(parsedSrt, 'srt'), /100:00:00,000 --> 100:00:01,500/);

  const vtt = 'WEBVTT\n\n100:00:00.000 --> 100:00:01.000\nLong\n';
  const parsedVtt = subtitle.parse(vtt, 'vtt');
  assert.equal(parsedVtt.events.length, 1);
  assert.equal(parsedVtt.events[0].start, 360000000000);
});

test('WebVTT NOTE, STYLE and REGION blocks are not parsed as cues', () => {
  const vtt = `WEBVTT\n\nSTYLE\n::cue { color: red; }\n00:00:00.500 --> 00:00:01.000\ncss text\n\nNOTE translator\n00:00:02.000 --> 00:00:03.000\nnote text\n\nREGION\nid:fred\n\ncue-id\n00:00:04.000 --> 00:00:05.000 align:start\nReal cue\n`;
  const parsed = subtitle.parse(vtt, 'vtt');
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].start, 4_000_000);
  assert.deepEqual(parsed.events[0].lines, ['Real cue']);
});

test('markup stripping keeps words separated and drops VTT timestamp tags', () => {
  const srt = subtitle.parse('1\n00:00:01,000 --> 00:00:02,000\nHello<br>world <i>now</i>\n', 'srt');
  assert.deepEqual(srt.events[0].lines, ['Hello world now']);
  const vtt = subtitle.parse('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello <00:00:01.500>world\n', 'vtt');
  assert.deepEqual(vtt.events[0].lines, ['Hello world']);
});

test('ASS styles use 8-digit colours correctly and fall back without double prefix', () => {
  const eight = subtitle.serialize({ info: { style: { primaryColour: '&H00112233' } }, events: [] }, 'ass');
  assert.match(eight, /Style: Default, Arial, 16, &H112233,/);
  const invalid = subtitle.serialize({ info: { style: { primaryColour: 'not-a-colour' } }, events: [] }, 'ass');
  assert.match(invalid, /Style: Default, Arial, 16, &HFFFFFF,/);
});

test('ASS field format resets between sections', () => {
  const ass = `[Script Info]
PlayResX: 1280

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment
Style: Default,Arial,18,&Hffffff,&H000000,&H000000,0,0,100,100,0,0,3,1.5,0,2

[Aegisub Events]
Dialogue: 0,0:00:01.50,0:00:03.25,Default,,0,0,0,,Hello, world
`;
  const parsed = subtitle.parse(ass, 'ass');
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].start, 1_500_000);
  assert.deepEqual(parsed.events[0].lines, ['Hello, world']);
});

test('SRT serialization skips empty events and renumbers cues', () => {
  const out = subtitle.serialize(
    { events: [{ start: 0, end: 1_000_000, lines: [] }, { start: 2_000_000, end: 3_000_000, lines: ['kept'] }] },
    'srt',
  );
  assert.equal(out, '1\n00:00:02,000 --> 00:00:03,000\nkept\n');
});

test('preview returns no lines for a non-positive limit', () => {
  const parsed = subtitle.parse(SRT, 'srt');
  assert.deepEqual(subtitle.preview(parsed, 0), []);
});

test('ASS parse skips symbol fonts, glyph garbage, drawings and music-only lines', () => {
  const ass = `[Script Info]
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment
Style: Default,Arial,20,&Hffffff,&H000000,&H000000,0,0,100,100,0,0,1,2,0,2
Style: Icons,Wingdings,20,&Hffffff,&H000000,&H000000,0,0,100,100,0,0,1,2,0,2
Style: Signs,Arial,20,&Hffffff,&H000000,&H000000,0,0,100,100,0,0,1,2,0,2

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Comment: 0,0:00:00.00,0:00:00.10,Default,,0,0,0,,Hidden note
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Real dialogue
Dialogue: 0,0:00:02.00,0:00:03.00,Icons,,0,0,0,,A readable-looking icon glyph
Dialogue: 0,0:00:03.00,0:00:04.00,Signs,,0,0,0,,1jβj?
Dialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,{\\an8\\p2}m 0 0 l 10 10{\\p0}
Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,♪ ♪
Dialogue: 0,0:00:06.00,0:00:07.00,Default,,0,0,0,,{\\fnWingdings}Icon text
Dialogue: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,visible text
`;
  const parsed = subtitle.parse(ass, 'ass');
  assert.deepEqual(parsed.events.map((event) => event.lines), [['Real dialogue'], ['visible text']]);
});

test('ASS round-trip preserves header, styles, non-dialogue events and formatting', () => {
  const ass = `[Script Info]
Title: Original
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment
Style: Default,Arial,20,&Hffffff,&H000000,&H000000,0,0,100,100,0,0,1,2,0,2
Style: Signs,Arial,20,&Hffffff,&H000000,&H000000,0,0,100,100,0,0,1,2,0,2

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Comment: 0,0:00:00.00,0:00:00.10,Default,,0,0,0,,keep this comment
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}<i>Hello there</i>
Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,First\\NSecond
Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,♪ Singing now ♪
Dialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,{\\pos(10,20)}Middle{\\i1} styled{\\i0} words
Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,Overboard{\\fad(200,200)}
Dialogue: 0,0:00:06.00,0:00:06.10,Signs,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}
Dialogue: 0,0:00:06.10,0:00:06.20,Signs,,0,0,0,,1jβj?
`;
  const parsed = subtitle.parse(ass, 'ass');
  assert.deepEqual(parsed.events.map((event) => event.lines), [
    ['Hello there'],
    ['First', 'Second'],
    ['Singing now'],
    ['Middle styled words'],
    ['Overboard'],
  ]);

  const units = subtitle.toUnits(parsed);
  const translated = ['Привет там', 'Первый', 'Второй', 'Поёт сейчас', 'Средние слова', 'За бортом'];
  assert.equal(units.length, translated.length);
  const rebuilt = subtitle.fromUnits(parsed, translated);
  const out = subtitle.serialize(rebuilt, 'ass');

  // Script metadata/styles/events that were not translated stay byte-for-byte intact.
  assert.ok(out.includes('Title: Original'));
  assert.ok(out.includes('PlayResX: 1920'));
  assert.ok(out.includes('Style: Signs,Arial,20'));
  assert.ok(out.includes('Comment: 0,0:00:00.00,0:00:00.10,Default,,0,0,0,,keep this comment'));
  assert.ok(out.includes('Dialogue: 0,0:00:06.00,0:00:06.10,Signs,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}'));
  assert.ok(out.includes('Dialogue: 0,0:00:06.10,0:00:06.20,Signs,,0,0,0,,1jβj?'));

  // Translate only the text while keeping timing, wrappers, tags and line breaks.
  assert.ok(out.includes('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}<i>Привет там</i>'));
  assert.ok(out.includes('Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,Первый\\NВторой'));
  assert.ok(out.includes('Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,♪ Поёт сейчас ♪'));
  assert.ok(out.includes('Dialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,{\\pos(10,20)}Средние слова'));
  assert.ok(out.includes('Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,За бортом{\\fad(200,200)}'));

  // Serializing an unmodified parse reproduces the source edit-for-edit.
  assert.equal(subtitle.serialize(parsed, 'ass'), ass);
});

test('actor fields and per-line VTT voices remain separate from dialogue', () => {
  const ass = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,Aya,0,0,0,,I was ready.';
  const parsed = subtitle.parse(ass, 'ass');
  assert.equal(subtitle.toUnits(parsed)[0].speaker, 'Aya');
  assert.match(subtitle.serialize(subtitle.fromUnits(parsed, ['Я была готова.']), 'ass'), /,Aya,0,0,0,,Я была готова/);
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Aya>Hello</v>\n<v Ken>Hi</v>\n<v Aya>Yes</v><v Ken>No</v>';
  assert.deepEqual(subtitle.toUnits(subtitle.parse(vtt, 'vtt')).map((unit) => unit.speaker), ['Aya', 'Ken', undefined]);
});

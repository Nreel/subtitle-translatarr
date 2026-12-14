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

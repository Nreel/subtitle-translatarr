'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { resolveTools, probeSubtitles, extractStream } = require('../src/core/ffmpeg');
const { ScanService } = require('../src/core/scan');
const { runTranslation, writeSidecar: writeSidecarOutput, embedIntoVideo } = require('../src/core/pipeline');
const { fromTag } = require('../src/core/lang');
const subtitle = require('../src/core/subtitle');
const { formatTime } = require('../src/core/subtitle/time');
const { ASS_EN, makeVideoFixtures, writeSidecar, streamMd5 } = require('./helpers/fixtures');

const tools = resolveTools();

/** Cue times as the container stores them; ffmpeg builds may offset them. */
async function cueTimes(scan, track, separator = ',') {
  const loaded = await scan.loadTrack(track, {});
  return loaded.subtitle.events.map((event) => `${formatTime(event.start, separator)} --> ${formatTime(event.end, separator)}`);
}

function fakeClient({ script = [], translateDelayMs = 0, translate = (text) => `DE:${text}` } = {}) {
  const requests = [];
  let scriptIndex = 0;
  return {
    client: {
      label: 'Fake LLM',
      engine: 'llm',
      contextMode: 'system',
      sequential: false,
      async translate(request) {
        if (translateDelayMs > 0) {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(resolve, translateDelayMs);
            if (request.signal?.aborted) {
              clearTimeout(timer);
              reject(new Error('cancelled'));
              return;
            }
            request.signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(new Error('cancelled'));
            }, { once: true });
          });
        }
        requests.push({ ...request, texts: request.texts.slice() });
        const scripted = script[scriptIndex];
        scriptIndex += 1;
        if (scripted) throw new Error(scripted.message || 'translate failed');
        return { texts: request.texts.map(translate), billed: 0, tokens: 1 };
      },
    },
    mock: { requests, close: async () => {} },
  };
}

async function setup(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-run-'));
  const { video } = await makeVideoFixtures(dir);
  writeSidecar(dir, 'video.it.srt');

  const scan = new ScanService({ tools, cacheDir: path.join(dir, '.cache') });
  const { files } = await scan.scan({ folder: dir });
  const tracks = files[0].tracks;
  const { client, mock } = fakeClient(options);

  return { dir, video, tracks, scan, client, mock, events: [] };
}

function jobs(tracks, overrides = {}) {
  return tracks.map((track) => ({ id: track.id, track, sourceLang: overrides[track.id] ?? track.language?.code ?? null }));
}

test('sidecar output uses mpv naming, keeps timing, translates every line', async () => {
  const ctx = await setup();
  const result = await runTranslation({
    jobs: jobs(ctx.tracks),
    targetLang: 'DE',
    context: 'student council anime',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client: ctx.client,
    tools,
    emit: (event) => ctx.events.push(event),
  });

  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.results.length, 3);

  const names = result.results.map((entry) => path.basename(entry.target));
  assert.deepEqual(names.sort(), ['video.de.2.srt', 'video.de.3.srt', 'video.de.srt']);

  const translated = fs.readFileSync(result.results[0].target, 'utf8');
  assert.match(translated, /DE:Hello, world/);
  const expected = await cueTimes(ctx.scan, ctx.tracks[0]);
  for (const cue of expected) assert.ok(translated.includes(cue), `timing preserved: ${cue}`);
  assert.ok(!translated.includes('{\\c'), 'ASS colour tags are gone');

  // Two lines of one cue stay together.
  assert.match(translated, /DE:Line one\nDE:Line two/);

  assert.ok(ctx.mock.requests.length > 0);
  assert.ok(ctx.mock.requests.every((request) => request.context === 'student council anime'));

  assert.ok(ctx.events.some((event) => event.type === 'translate' && event.done > 0));
  assert.ok(ctx.events.some((event) => event.type === 'step' && event.step === 'output' && event.done === 3));
  await ctx.mock.close();
});

test('ASS output carries styles and translated text', async () => {
  const ctx = await setup();
  const result = await runTranslation({
    jobs: jobs(ctx.tracks),
    targetLang: 'DE',
    outputMode: 'folder',
    outputFolder: path.join(ctx.dir, 'out'),
    format: 'ass',
    scan: ctx.scan,
    client: ctx.client,
    tools: tools,
  });

  assert.equal(result.errors.length, 0);
  const written = fs.readdirSync(path.join(ctx.dir, 'out')).sort();
  assert.deepEqual(written, ['video.de.2.ass', 'video.de.3.ass', 'video.de.ass']);

  const ass = fs.readFileSync(path.join(ctx.dir, 'out', 'video.de.ass'), 'utf8');
  assert.match(ass, /Title: fixture/, 'original ASS header stays');
  assert.match(ass, /\[V4\+ Styles\]/);
  assert.match(ass, /Style: Default,Arial,18/, 'original styles stay');
  assert.match(ass, /PlayResX: 1280/);
  const loaded = await ctx.scan.loadTrack(ctx.tracks[0], {});
  const sourceEvent = loaded.subtitle.events[0];
  const translatedEvent = subtitle.parse(ass, 'ass').events
    .find((event) => event.lines.includes('DE:Hello, world'));
  assert.ok(translatedEvent, 'translated event exists');
  assert.equal(translatedEvent.start, sourceEvent.start, 'cue start timing preserved');
  assert.equal(translatedEvent.end, sourceEvent.end, 'cue end timing preserved');
  assert.match(ass, /Default,,0,0,0,,{\\c&HFF0000&}DE:Hello, world/, 'original formatting/tags preserved');
  assert.match(ass, /<i>DE:The meeting starts now<\/i>/, 'whole-line HTML wrappers stay around translated text');
  assert.match(ass, /DE:Line one\\NDE:Line two/, 'ASS line breaks stay \\N');
  await ctx.mock.close();
});

test('embedding muxes subtitles without re-rendering video or audio', async () => {
  const ctx = await setup();
  const beforeVideo = await streamMd5(ctx.video, '0:v');
  const beforeAudio = await streamMd5(ctx.video, '0:a');

  const embedded = ctx.tracks.filter((track) => track.source === 'embedded');
  const result = await runTranslation({
    jobs: jobs(embedded),
    targetLang: 'DE',
    outputMode: 'embed',
    format: 'ass',
    scan: ctx.scan,
    client: ctx.client,
    tools: tools,
  });

  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.results.length, 2);

  const afterVideo = await streamMd5(ctx.video, '0:v');
  const afterAudio = await streamMd5(ctx.video, '0:a');
  assert.equal(afterVideo, beforeVideo, 'video stream is byte-identical');
  assert.equal(afterAudio, beforeAudio, 'audio stream is byte-identical');

  const streams = await probeSubtitles(ctx.video, tools);
  assert.equal(streams.length, 4, 'two original tracks plus two translated ones');
  // ffmpeg normalises Matroska language tags, so check the resolved language code.
  const translated = streams.filter((stream) => fromTag(stream.languageTag)?.code === 'DE');
  assert.equal(translated.length, 2);
  assert.deepEqual(translated.map((stream) => stream.codec), ['subrip', 'subrip'], 'muxed tracks are subrip, which keeps cue times exact');

  // The embedded track shows at the same times the original track did, even when
  // the ffmpeg build shifts subtitle blocks while muxing.
  const originalCues = await cueTimes(ctx.scan, embedded[0], '.');
  const checkPath = path.join(ctx.dir, 'check-embedded.srt');
  const embeddedText = await extractStream(ctx.video, { ordinal: translated[0].ordinal, format: 'srt' }, checkPath, tools);
  const embeddedEvents = subtitle.parse(embeddedText, 'srt').events;
  assert.deepEqual(
    embeddedEvents.map((event) => `${formatTime(event.start, '.')},${formatTime(event.end, '.')}`),
    originalCues.map((cue) => cue.replace(' --> ', ',')),
    'embedded cue times match the original track',
  );
  fs.rmSync(checkPath, { force: true });

  // No temp leftovers from the mux step.
  const leftovers = fs.readdirSync(ctx.dir).filter((name) => name.includes('subtitle-translator-'));
  assert.deepEqual(leftovers, []);
  await ctx.mock.close();
});

test('mp4 embedding gets mov_text and reports the .srt fallback', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-mp4-'));
  const { execFile } = require('../src/core/ffmpeg');
  fs.writeFileSync(path.join(dir, 'subs.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHello there\n', 'utf8');
  const mp4 = path.join(dir, 'clip.mp4');
  await execFile(tools.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=128x96:d=10',
    '-i',
    path.join(dir, 'subs.srt'),
    '-map',
    '0:v',
    '-map',
    '1',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:s',
    'mov_text',
    '-metadata:s:s:0',
    'language=eng',
    mp4,
  ]);

  const scan = new ScanService({ tools, cacheDir: path.join(dir, '.cache') });
  const { files } = await scan.scan({ folder: dir });
  assert.equal(files[0].tracks[0].format, 'srt');
  assert.equal(files[0].tracks[0].language.code, 'EN');

  const beforeVideo = await streamMd5(mp4, '0:v');
  const { client, mock } = fakeClient();
  const result = await runTranslation({
    jobs: jobs(files[0].tracks),
    targetLang: 'DE',
    outputMode: 'embed',
    format: 'ass',
    scan,
    client,
    tools,
  });
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.match(result.results[0].note ?? '', /mov_text/);

  assert.equal(await streamMd5(mp4, '0:v'), beforeVideo, 'video stream is byte-identical');
  const streams = await probeSubtitles(mp4, tools);
  assert.equal(streams.length, 2);
  assert.equal(streams[1].codec, 'mov_text');
  assert.equal(fromTag(streams[1].languageTag)?.code, 'DE', 'muxed track is tagged German');
  await mock.close();
});

test('containers that cannot carry subtitles report a clear error', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-avi-'));
  const { execFile } = require('../src/core/ffmpeg');
  await execFile(tools.ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=128x96:d=2',
    path.join(dir, 'old.avi'),
  ]);
  fs.writeFileSync(path.join(dir, 'old.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHello\n', 'utf8');

  const scan = new ScanService({ tools, cacheDir: path.join(dir, '.cache') });
  const { files } = await scan.scan({ folder: dir });
  assert.equal(files[0].tracks.length, 1, 'the sidecar is the only subtitle source');

  const { client, mock } = fakeClient();
  const result = await runTranslation({
    jobs: jobs(files[0].tracks),
    targetLang: 'DE',
    outputMode: 'embed',
    format: 'srt',
    scan,
    client,
    tools,
  });

  assert.equal(result.results.length, 0);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0].message, /Embedding subtitles is not supported/);
  await mock.close();
});

test('a failing batch aborts in-flight sibling batches but still reports the real error', async () => {
  const ctx = await setup();
  let siblingSignal = null;
  let siblingAborted = false;
  const client = {
    label: 'Fake concurrent',
    async translate({ texts, signal }) {
      if (texts[0].includes('Ciao')) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        throw new Error('quota exceeded');
      }
      siblingSignal = signal;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 80);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          siblingAborted = true;
          reject(new Error('cancelled'));
        }, { once: true });
      });
      return { texts: texts.map((text) => `X:${text}`), billed: 0, tokens: 0 };
    },
  };
  const track = ctx.tracks.find((item) => item.source === 'sidecar');
  const result = await runTranslation({
    jobs: jobs([track]),
    targetLang: 'DE',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    batchLines: 1,
    concurrency: 2,
    emit: (event) => ctx.events.push(event),
  });

  assert.ok(siblingSignal instanceof AbortSignal, 'the worker received the mapLimit abort signal');
  assert.equal(siblingAborted, true, 'the in-flight sibling was cancelled when its peer failed');
  assert.equal(result.results.length, 0);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].phase, 'translate');
  assert.equal(result.errors[0].message, 'quota exceeded', 'the sibling failure is not misreported as a cancellation');
  assert.ok(ctx.events.some((event) => event.type === 'track:error' && event.message === 'quota exceeded'));
  await ctx.mock.close();
});

test('one technical failure does not sink the rest of the batch', async () => {
  const ctx = await setup({ script: [{ message: 'service quota exceeded' }] });
  const result = await runTranslation({
    jobs: jobs(ctx.tracks),
    targetLang: 'DE',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client: ctx.client,
    tools: tools,
  });

  assert.equal(result.results.length, 2);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0].message, /quota exceeded/);
  assert.equal(result.errors[0].phase, 'translate');
  await ctx.mock.close();
});

test('a cancelled run stops cleanly', async () => {
  const ctx = await setup({ translateDelayMs: 400 });
  const controller = new AbortController();
  const run = runTranslation({
    jobs: jobs(ctx.tracks),
    targetLang: 'DE',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client: ctx.client,
    tools: tools,
    signal: controller.signal,
    emit: (event) => ctx.events.push(event),
  });
  setTimeout(() => controller.abort(), 120);

  const result = await run;
  assert.equal(result.cancelled, true);
  assert.equal(result.results.length, 0);
  assert.equal(result.errors.length, 0, 'cancellation is not a per-track error');
  assert.ok(!ctx.events.some((event) => event.type === 'track:error'), 'no error event for cancellation');
  assert.ok(ctx.events.some((event) => event.type === 'state' && event.state === 'stopped'));
  await ctx.mock.close();
});

test('cancelling during track extraction stops cleanly without a track error', async () => {
  const ctx = await setup();
  const controller = new AbortController();
  const scan = {
    loadTrack: (_track, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    }),
  };
  const run = runTranslation({
    jobs: jobs(ctx.tracks.slice(0, 1)),
    targetLang: 'DE',
    outputMode: 'sidecar',
    format: 'srt',
    scan,
    client: ctx.client,
    tools,
    signal: controller.signal,
    emit: (event) => ctx.events.push(event),
  });
  setTimeout(() => controller.abort(), 20);

  const result = await run;
  assert.equal(result.cancelled, true);
  assert.equal(result.results.length, 0);
  assert.equal(result.errors.length, 0);
  assert.ok(!ctx.events.some((event) => event.type === 'track:error'));
  assert.ok(ctx.events.some((event) => event.type === 'state' && event.state === 'stopped'));
  await ctx.mock.close();
});

test('cancelled sidecar write leaves no target or temp file and stale temps are removed', async () => {
  const ctx = await setup();
  const track = ctx.tracks.find((entry) => entry.source === 'sidecar');
  const staleTemp = path.join(ctx.dir, 'video.de.srt.subtitle-translator-12-abcdef12.tmp');
  fs.writeFileSync(staleTemp, 'partial', 'utf8');
  const controller = new AbortController();
  controller.abort();
  assert.throws(
    () => writeSidecarOutput(track, '1\n00:00:01,000 --> 00:00:02,000\nDE:Hi\n', 'sidecar', null, 'srt', new Set(), 'DE', { signal: controller.signal }),
    /cancelled/,
  );
  assert.equal(fs.existsSync(staleTemp), false, 'stale temp removed before writing');
  assert.equal(fs.existsSync(path.join(ctx.dir, 'video.de.srt')), false, 'no output written on cancel');
  assert.deepEqual(fs.readdirSync(ctx.dir).filter((name) => name.includes('subtitle-translator-')), []);
  await ctx.mock.close();
});

test('translate progress counts source characters rather than billed characters', async () => {
  const ctx = await setup();
  const client = {
    label: 'Fake billed',
    async translate(request) {
      return { texts: request.texts.map((text) => `X:${text}`), billed: 999_999, tokens: 0 };
    },
  };
  const result = await runTranslation({
    jobs: jobs(ctx.tracks.slice(0, 1)),
    targetLang: 'DE',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    emit: (event) => ctx.events.push(event),
  });
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  const progress = ctx.events.filter((event) => event.type === 'translate');
  assert.ok(progress.length > 0);
  assert.ok(progress.every((event) => event.done <= event.total));
  assert.equal(progress.at(-1).done, progress.at(-1).total, 'progress ends at 100% of source characters');
  await ctx.mock.close();
});

test('zero continuity history window never forwards previous batches', async () => {
  const ctx = await setup();
  const histories = [];
  const client = {
    label: 'Fake window',
    contextMode: 'window',
    sequential: true,
    async translate(request) {
      histories.push(request.history);
      return { texts: request.texts.map((text) => `X:${text}`), billed: 0, tokens: 0 };
    },
  };
  const result = await runTranslation({
    jobs: jobs(ctx.tracks.slice(0, 1)),
    targetLang: 'DE',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    batchLines: 1,
    historyLines: 0,
  });
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.ok(histories.length > 1, 'the track was split across batches');
  assert.ok(histories.every((history) => Array.isArray(history) && history.length === 0), 'no history is sent when the window is zero');
  await ctx.mock.close();
});

test('non-positive concurrency still translates every track', async () => {
  const ctx = await setup();
  const result = await runTranslation({
    jobs: jobs(ctx.tracks.slice(0, 1)),
    targetLang: 'DE',
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client: ctx.client,
    tools,
    concurrency: 0,
  });
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.results.length, 1);
  assert.match(fs.readFileSync(result.results[0].target, 'utf8'), /DE:Hello, world/);
  await ctx.mock.close();
});

test('embed keeps a verified muxed file with a clear message and no temp leftovers when replacement fails', async () => {
  const ctx = await setup();
  const before = await streamMd5(ctx.video, '0:v');
  const originalRename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === ctx.video) throw new Error('EPERM: file is locked');
    return originalRename(from, to);
  };
  try {
    await assert.rejects(
      embedIntoVideo({ videoPath: ctx.video, ordinal: 0 }, '1\n00:00:01,000 --> 00:00:02,000\nHallo\n', 'DE', tools),
      /EPERM: file is locked - muxed file kept as video\.translated\.mkv/,
    );
  } finally {
    fs.renameSync = originalRename;
  }

  assert.equal(await streamMd5(ctx.video, '0:v'), before, 'original video is untouched');
  assert.ok(fs.existsSync(path.join(ctx.dir, 'video.translated.mkv')), 'verified muxed output was kept');
  const leftovers = fs.readdirSync(ctx.dir).filter((name) => name.includes('subtitle-translator-'));
  assert.deepEqual(leftovers, []);
  await ctx.mock.close();
});

test('empty tracks are reported instead of producing empty output files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-emptytrack-'));
  fs.writeFileSync(path.join(dir, 'blank.srt'), '\n\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'blank.mkv'), 'not a video', 'utf8');

  const scan = new ScanService({ tools, cacheDir: path.join(dir, '.cache') });
  const { client, mock } = fakeClient();
  const result = await runTranslation({
    jobs: [{ id: 'unused', track: { id: 'blank::fblank.srt', source: 'sidecar', fileName: 'blank.srt', path: path.join(dir, 'blank.srt'), format: 'srt', videoPath: path.join(dir, 'blank.mkv'), translatable: true } }],
    targetLang: 'DE',
    outputMode: 'sidecar',
    format: 'srt',
    scan,
    client,
    tools,
  });

  assert.equal(result.results.length, 0);
  assert.match(result.errors[0].message, /no readable subtitle lines/);
  await mock.close();
});

test('run refuses to start without target language or output folder', async () => {
  const ctx = await setup();
  await assert.rejects(
    runTranslation({ jobs: jobs(ctx.tracks), targetLang: '', outputMode: 'sidecar', format: 'srt', scan: ctx.scan, client: ctx.client, tools }),
    /no target language/,
  );
  await assert.rejects(
    runTranslation({ jobs: jobs(ctx.tracks), targetLang: 'DE', outputMode: 'folder', outputFolder: null, format: 'srt', scan: ctx.scan, client: ctx.client, tools }),
    /output folder not set/,
  );
  await assert.rejects(
    runTranslation({ jobs: [], targetLang: 'DE', outputMode: 'sidecar', format: 'srt', scan: ctx.scan, client: ctx.client, tools }),
    /no subtitle tracks selected/,
  );
  await ctx.mock.close();
});

/* ---------- structured context profiles ---------- */

const PROFILE_SRT = `1
00:00:01,000 --> 00:00:02,000
Yume arrives

2
00:00:02,500 --> 00:00:03,500
Beta two

3
00:00:10,000 --> 00:00:11,000
Gamma three

4
00:00:11,500 --> 00:00:12,500
Delta four
`;

const ONE_LINE_SRT = `1
00:00:01,000 --> 00:00:02,000
Yume arrives
`;

function makeSyntheticTrack(srtText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-profile-'));
  const videoPath = path.join(dir, 'video.mkv');
  const sourcePath = path.join(dir, 'video.srt');
  fs.writeFileSync(sourcePath, srtText, 'utf8');
  const parsed = subtitle.parse(srtText, 'srt');
  const track = {
    id: 'track-1',
    kind: 'sidecar',
    source: 'sidecar',
    fileName: 'video.srt',
    path: sourcePath,
    videoPath,
    translatable: true,
    language: null,
  };
  const loaded = { empty: false, subtitle: parsed, chars: subtitle.estimateChars(parsed) };
  const scan = { loadTrack: async () => loaded };
  return { dir, videoPath, track, scan };
}

test('system-context LLM batches pack lines across scene gaps instead of splitting every scene', async () => {
  const ctx = makeSyntheticTrack(PROFILE_SRT);
  const requests = [];
  const events = [];
  const client = {
    engine: 'llm',
    label: 'Fake LLM',
    contextMode: 'system',
    async translate(request) {
      requests.push(request);
      return { texts: request.texts.map((text) => text.replace(/Yume/g, 'Yūme')), billed: null, tokens: 4 };
    },
  };
  const profile = {
    synopsis: 'Club story',
    genre: 'comedy',
    characters: [{ source: 'Yume', target: 'Yūme' }],
    glossary: [{ source: 'Yume', target: 'Yūme' }],
    style: { formality: 'formal' },
    window: { previousLines: 1, followingLines: 1, sceneGapSeconds: 3, maxChars: 4000 },
  };
  const result = await runTranslation({
    jobs: [{ id: ctx.track.id, track: ctx.track, sourceLang: 'EN' }],
    targetLang: 'DE',
    contextProfile: profile,
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    batchLines: 12,
    emit: (event) => events.push(event),
  });

  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.warnings.length, 0);
  assert.equal(requests.length, 1, 'a scene gap must not create a tiny request when no continuity reset is needed');
  assert.deepEqual(requests[0].texts, ['Yume arrives', 'Beta two', 'Gamma three', 'Delta four']);
  assert.match(requests[0].context, /Translation brief:\nSynopsis: Club story/);
  assert.match(requests[0].context, /Characters:\n- Yume => Yūme/);
  assert.match(requests[0].context, /Glossary:\n- Yume => Yūme/);
  assert.match(requests[0].context, /Style:\n- Formality: formal/);

  const starts = events.filter((event) => event.type === 'line:start');
  const done = events.filter((event) => event.type === 'lines:done');
  assert.equal(starts.length, 1);
  assert.equal(starts[0].from, 1);
  assert.equal(starts[0].to, 4);
  assert.equal(starts[0].totalLines, 4);
  assert.equal(starts[0].source, 'Yume arrives');
  assert.deepEqual(starts[0].lines.map((row) => row.source), requests[0].texts);
  assert.deepEqual(starts[0].lines.map((row) => row.line), [1, 2, 3, 4]);
  assert.equal(done.length, 1);
  assert.deepEqual(done[0].results.map((entry) => entry.line), [1, 2, 3, 4]);
  assert.equal(done[0].results[0].source, 'Yume arrives');
  assert.equal(done[0].results[0].target, 'Yūme arrives');

  const written = fs.readFileSync(result.results[0].target, 'utf8');
  assert.match(written, /Yūme arrives/);
});

test('continuity window resets at scene breaks by default and can carry across scenes', async () => {
  const runWindow = async (resetContinuityAtScene) => {
    const ctx = makeSyntheticTrack(PROFILE_SRT);
    const histories = [];
    const client = {
      engine: 'llm',
      label: 'Fake LLM',
      contextMode: 'window',
      sequential: true,
      async translate(request) {
        histories.push((request.history ?? []).map((pair) => ({ ...pair })));
        return { texts: request.texts.map((text) => `RU:${text}`), billed: null, tokens: 1 };
      },
    };
    const result = await runTranslation({
      jobs: [{ id: ctx.track.id, track: ctx.track, sourceLang: 'EN' }],
      targetLang: 'RU',
      contextProfile: {
        window: { previousLines: 1, followingLines: 1, maxChars: 4000, sceneGapSeconds: 3, resetContinuityAtScene },
      },
      outputMode: 'sidecar',
      format: 'srt',
      scan: ctx.scan,
      client,
      tools,
      batchLines: 2,
      historyLines: 12,
    });
    assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
    return histories;
  };

  const reset = await runWindow(undefined);
  assert.equal(reset.length, 2, 'two scene-gap batches');
  assert.deepEqual(reset[0], []);
  assert.deepEqual(reset[1], [], 'scene boundary clears the prior scene history');

  const carry = await runWindow(false);
  assert.equal(carry.length, 2);
  assert.deepEqual(carry[0], []);
  assert.deepEqual(carry[1], [
    { source: 'Yume arrives', target: 'RU:Yume arrives' },
    { source: 'Beta two', target: 'RU:Beta two' },
  ], 'explicitly disabling scene reset carries history across scenes');
});

test('ignore-context mode skips glossary validation and retry warnings', async () => {
  const ctx = makeSyntheticTrack(ONE_LINE_SRT);
  const requests = [];
  const client = {
    engine: 'llm',
    label: 'Fake LLM',
    contextMode: 'none',
    async translate(request) {
      requests.push(request);
      return { texts: ['Wrong name arrives'], billed: null, tokens: 1 };
    },
  };
  const result = await runTranslation({
    jobs: [{ id: ctx.track.id, track: ctx.track, sourceLang: 'EN' }],
    targetLang: 'RU',
    contextProfile: { glossary: [{ source: 'Yume', target: 'Юмэ' }] },
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
  });
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(requests.length, 1, 'no correction retry when context is ignored');
  assert.deepEqual(result.warnings, [], 'no glossary warning when context/glossary is not sent');
});

test('file context profile overrides the folder profile in the LLM brief', async () => {
  const ctx = makeSyntheticTrack(ONE_LINE_SRT);
  const requests = [];
  const client = {
    engine: 'llm',
    label: 'Fake LLM',
    async translate(request) {
      requests.push(request);
      return { texts: request.texts.map((text) => text.replace(/Yume/g, 'Yūme')), billed: null, tokens: 1 };
    },
  };
  await runTranslation({
    jobs: [{ id: ctx.track.id, track: ctx.track, sourceLang: 'EN' }],
    targetLang: 'DE',
    contextProfile: {
      synopsis: 'Folder synopsis',
      style: { formality: 'informal' },
      glossary: [{ source: 'Yume', target: 'FolderTarget' }],
    },
    fileContextProfiles: {
      [ctx.videoPath]: {
        synopsis: 'File synopsis',
        style: { formality: 'formal' },
        glossary: [{ source: 'Yume', target: 'Yūme' }],
      },
    },
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
  });
  assert.equal(requests.length, 1);
  assert.match(requests[0].context, /Synopsis: File synopsis/);
  assert.doesNotMatch(requests[0].context, /Folder synopsis/);
  assert.match(requests[0].context, /Glossary:\n- Yume => Yūme/);
  assert.match(requests[0].context, /Formality: formal/);
});

test('LLM batches get the structured brief, style, glossary and neighbor lines', async () => {
  const ctx = makeSyntheticTrack(PROFILE_SRT);
  const requests = [];
  const client = {
    engine: 'llm',
    label: 'Fake LLM',
    async translate(request) {
      requests.push(request);
      return { texts: request.texts.map((text) => text.replace(/Yume/g, 'Yūme')), billed: null, tokens: 4 };
    },
  };
  const profile = {
    synopsis: 'Club story',
    genre: 'comedy',
    characters: [{ source: 'Yume', target: 'Yūme' }],
    glossary: [{ source: 'Student council', target: 'Schülerrat' }],
    noTranslate: ['SOS Brigade'],
    style: { formality: 'informal', register: 'casual', profanity: 'soften', maxLineChars: 42 },
    window: { previousLines: 1, followingLines: 1, sceneGapSeconds: 30, maxChars: 4000 },
  };
  const result = await runTranslation({
    jobs: [{ id: ctx.track.id, track: ctx.track, sourceLang: 'EN' }],
    targetLang: 'DE',
    contextProfile: profile,
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    batchLines: 2,
  });

  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.warnings.length, 0);
  assert.equal(requests.length, 2);
  assert.equal(result.tokensUsed, 8);
  assert.equal(requests[0].glossary, undefined, 'glossary instructions travel in the LLM prompt');
  const first = requests[0].context;
  assert.match(first, /Translation brief:/);
  assert.match(first, /Synopsis: Club story/);
  assert.match(first, /Characters:\n- Yume => Yūme/);
  assert.match(first, /Glossary:\n- Student council => Schülerrat/);
  assert.match(first, /Do not translate:\n- SOS Brigade/);
  assert.match(first, /Style:\n- Formality: informal\n- Register: casual\n- Profanity: soften\n- Max line length: 42 characters/);
  assert.match(first, /Source lines after this batch \(context only, do not translate yet\):\n1\. Gamma three/);
  assert.match(requests[1].context, /Source lines before this batch \(context only, already translated\):\n1\. Beta two/);
});

test('covered noTranslate Subaru does not retry or warn when character translation is present', async () => {
  const srt = `1
00:00:01,000 --> 00:00:02,000
Subaru Natsuki arrives
`;
  const ctx = makeSyntheticTrack(srt);
  const requests = [];
  const client = {
    engine: 'llm',
    label: 'Fake LLM',
    async translate(request) {
      requests.push({ ...request, texts: request.texts.slice() });
      return { texts: ['Субару Нацуки приходит'], billed: null, tokens: 2 };
    },
  };
  const result = await runTranslation({
    jobs: [{ id: ctx.track.id, track: ctx.track, sourceLang: 'EN' }],
    targetLang: 'RU',
    contextProfile: {
      characters: [{ source: 'Subaru Natsuki', target: 'Субару Нацуки' }],
      noTranslate: ['Subaru'],
    },
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
  });

  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(requests.length, 1, 'no retry for covered no-translate term');
  assert.match(requests[0].context, /Characters:\n- Subaru Natsuki => Субару Нацуки/);
  assert.ok(!requests[0].context.includes('Do not translate:'));
  assert.deepEqual(result.warnings, []);
});

test('unresolved terminology retries once, warns, and reports warnings in done and the result', async () => {
  const ctx = makeSyntheticTrack(ONE_LINE_SRT);
  const events = [];
  const requests = [];
  const client = {
    engine: 'llm',
    label: 'Fake LLM',
    async translate(request) {
      requests.push(request);
      return { texts: ['Girl arrives'], billed: null, tokens: 2 };
    },
  };
  const result = await runTranslation({
    jobs: [{ id: ctx.track.id, track: ctx.track, sourceLang: 'EN' }],
    targetLang: 'DE',
    contextProfile: { glossary: [{ source: 'Yume', target: 'Yūme' }] },
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    emit: (event) => events.push(event),
  });

  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(requests.length, 2, 'one glossary correction retry is attempted');
  assert.equal(requests[1].hints[0].termCorrection.draft, 'Girl arrives');
  assert.equal(result.warnings.length, 1);
  const [warning] = result.warnings;
  assert.equal(warning.id, ctx.track.id);
  assert.equal(warning.label, 'video.srt');
  assert.equal(warning.phase, 'terms');
  assert.match(warning.message, /Yume/);
  assert.match(warning.message, /Yūme/);
  assert.ok(events.some((event) => event.type === 'track:warning' && event.phase === 'terms'));
  const done = events.find((event) => event.type === 'done');
  assert.deepEqual(done.warnings, result.warnings);
  assert.equal(result.results.length, 1);
});

test('sourceLangMode chooses between track tag and app-detected language', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-source-mode-'));
  const sourcePath = path.join(dir, 'video.ass');
  fs.writeFileSync(sourcePath, ASS_EN, 'utf8');
  const parsed = subtitle.parse(ASS_EN, 'ass');
  const track = {
    id: 'track-1',
    kind: 'sidecar',
    source: 'sidecar',
    fileName: 'video.ass',
    path: sourcePath,
    videoPath: path.join(dir, 'video.mkv'),
    translatable: true,
    language: { code: 'JA', name: 'Japanese' },
  };
  const loaded = {
    empty: false,
    subtitle: parsed,
    chars: subtitle.estimateChars(parsed),
    guess: { code: 'EN', name: 'English', confidence: 'high' },
  };
  const scan = { loadTrack: async () => loaded };

  async function run(mode) {
    const { client, mock } = fakeClient();
    const result = await runTranslation({
      jobs: [{ id: track.id, track, sourceLang: 'JA' }],
      targetLang: 'DE',
      sourceLangMode: mode,
      outputMode: 'sidecar',
      format: 'srt',
      scan,
      client,
      tools,
    });
    assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
    assert.ok(mock.requests.length > 0);
    const request = mock.requests[0];
    await mock.close();
    return { request, result };
  }

  const tagRun = await run('tag');
  assert.equal(tagRun.request.sourceLang, 'JA');
  assert.equal(tagRun.request.sourceName, 'Japanese');
  const tagMeta = tagRun.result.results[0].sourceLanguage;
  assert.equal(tagMeta.mode, 'tag');
  assert.equal(tagMeta.detectionEnabled, false);
  assert.equal(tagMeta.detected, null, 'tag mode does not report content detection');
  assert.equal(tagMeta.sent.code, 'JA');
  assert.equal(tagMeta.sent.by, 'track-tag');
  assert.equal(tagMeta.trackLanguage.code, 'JA');
  assert.match(tagMeta.trackLabel, /JA — video\.ass/);

  const guessRun = await run('guess');
  assert.equal(guessRun.request.sourceLang, 'EN');
  assert.equal(guessRun.request.sourceName, 'English');
  const guessMeta = guessRun.result.results[0].sourceLanguage;
  assert.equal(guessMeta.mode, 'guess');
  assert.equal(guessMeta.detectionEnabled, true);
  assert.equal(guessMeta.detected.code, 'EN');
  assert.equal(guessMeta.detected.by, 'app');
  assert.equal(guessMeta.sent.code, 'EN');
  assert.equal(guessMeta.sent.by, 'app');
});

test('sourceLangLlmConfirm asks the LLM right before translation and falls back to the app guess', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subtitle-translator-llm-lang-'));
  const sourcePath = path.join(dir, 'video.ass');
  fs.writeFileSync(sourcePath, ASS_EN, 'utf8');
  const parsed = subtitle.parse(ASS_EN, 'ass');
  const track = {
    id: 'track-1',
    kind: 'sidecar',
    source: 'sidecar',
    fileName: 'video.ass',
    path: sourcePath,
    videoPath: path.join(dir, 'video.mkv'),
    translatable: true,
    language: { code: 'JA', name: 'Japanese', tag: 'jpn' },
  };
  const loaded = {
    empty: false,
    subtitle: parsed,
    chars: subtitle.estimateChars(parsed),
    guess: { code: 'EN', name: 'English', confidence: 'high' },
  };
  const scan = { loadTrack: async () => loaded };

  const detectCalls = [];
  const translateRequests = [];
  const order = [];
  const events = [];
  const client = {
    label: 'Fake LLM',
    contextMode: 'system',
    sequential: true,
    async detectLanguage(options) {
      detectCalls.push({ ...options, texts: options.texts.slice() });
      order.push('detect');
      return { code: 'DE', name: 'German', tokens: 9 };
    },
    async translate(options) {
      translateRequests.push({ ...options, texts: options.texts.slice() });
      order.push('translate');
      return { texts: options.texts.map((text) => `DE:${text}`), billed: 0, tokens: 2 };
    },
  };

  const result = await runTranslation({
    jobs: [{ id: track.id, track, sourceLang: 'JA' }],
    targetLang: 'RU',
    sourceLangMode: 'guess',
    sourceLangLlmConfirm: true,
    sourceLangLlmPrompt: 'CUSTOM {{tag}}',
    outputMode: 'folder',
    outputFolder: path.join(dir, 'out'),
    format: 'srt',
    scan,
    client,
    tools,
    emit: (event) => events.push(event),
  });
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(detectCalls.length, 1);
  assert.equal(detectCalls[0].prompt, 'CUSTOM {{tag}}');
  assert.equal(detectCalls[0].tag, 'jpn');
  assert.ok(detectCalls[0].texts.length > 0 && detectCalls[0].texts.length <= 10);
  assert.equal(order[0], 'detect', 'language confirmation runs before any translation request');
  assert.equal(order[1], 'translate');
  assert.equal(translateRequests[0].sourceLang, 'DE');
  assert.equal(translateRequests[0].sourceName, 'German');
  assert.equal(result.tokensUsed, 9 + translateRequests.length * 2, 'confirmation tokens count toward job usage');
  const startEvent = events.find((event) => event.type === 'language:start');
  const doneEvent = events.find((event) => event.type === 'language:done');
  assert.ok(startEvent, 'language confirmation start is emitted');
  assert.equal(startEvent.tag, 'jpn');
  assert.ok(doneEvent, 'language confirmation success is emitted');
  assert.equal(doneEvent.tag, 'jpn');
  assert.equal(doneEvent.code, 'DE');
  assert.equal(doneEvent.name, 'German');
  const llmMeta = result.results[0].sourceLanguage;
  assert.equal(llmMeta.detectionEnabled, true);
  assert.equal(llmMeta.trackLanguage.code, 'JA');
  assert.equal(llmMeta.trackLanguage.tag, 'jpn');
  assert.equal(llmMeta.appDetected.code, 'EN');
  assert.equal(llmMeta.llmAttempted, true);
  assert.equal(llmMeta.llmDetected.code, 'DE');
  assert.equal(llmMeta.detected.code, 'DE');
  assert.equal(llmMeta.detected.by, 'llm');
  assert.equal(llmMeta.sent.code, 'DE');
  assert.equal(llmMeta.sent.by, 'llm');
  assert.equal(llmMeta.llmFailed, false);

  async function runQuietly(options) {
    const calls = [];
    const requests = [];
    const localEvents = [];
    const localClient = {
      label: 'Fake LLM',
      contextMode: 'system',
      sequential: true,
      async detectLanguage(detectOptions) {
        calls.push(detectOptions);
        if (options.detectError) throw options.detectError;
        return options.detected ?? null;
      },
      async translate(request) {
        requests.push({ ...request, texts: request.texts.slice() });
        return { texts: request.texts.map((text) => `X:${text}`), billed: 0, tokens: 0 };
      },
    };
    const runResult = await runTranslation({
      jobs: [{ id: track.id, track, sourceLang: 'JA' }],
      targetLang: 'RU',
      sourceLangMode: options.mode ?? 'guess',
      sourceLangLlmConfirm: options.confirm ?? false,
      outputMode: 'folder',
      outputFolder: path.join(dir, options.out),
      format: 'srt',
      scan,
      client: localClient,
      tools,
      emit: (event) => localEvents.push(event),
    });
    assert.equal(runResult.errors.length, 0, JSON.stringify(runResult.errors));
    return { calls, requests, events: localEvents, result: runResult };
  }

  const off = await runQuietly({ out: 'off', confirm: false, detected: { code: 'DE', name: 'German' } });
  assert.equal(off.calls.length, 0, 'off by default; no extra LLM call');
  assert.equal(off.requests[0].sourceLang, 'EN', 'app language guess is still used');
  assert.equal(off.events.some((event) => String(event.type).startsWith('language:')), false);
  assert.equal(off.result.results[0].sourceLanguage.detected.by, 'app');
  assert.equal(off.result.results[0].sourceLanguage.sent.by, 'app');

  const tagOnly = await runQuietly({ out: 'tag', mode: 'tag', confirm: true, detected: { code: 'DE', name: 'German' } });
  assert.equal(tagOnly.calls.length, 0, 'confirmation only applies to guessed source language mode');
  assert.equal(tagOnly.requests[0].sourceLang, 'JA', 'tag mode still uses the track tag');
  assert.equal(tagOnly.result.results[0].sourceLanguage.detected, null);
  assert.equal(tagOnly.result.results[0].sourceLanguage.sent.by, 'track-tag');

  const fallback = await runQuietly({ out: 'fallback', confirm: true, detected: null });
  assert.equal(fallback.calls.length, 1);
  assert.equal(fallback.requests[0].sourceLang, 'EN', 'unusable LLM reply falls back to the app guess');
  assert.ok(fallback.events.some((event) => event.type === 'language:start'));
  const fallbackEvent = fallback.events.find((event) => event.type === 'language:fallback');
  assert.ok(fallbackEvent, 'unusable LLM reply emits a fallback event');
  assert.equal(fallbackEvent.code, 'EN');
  assert.equal(fallbackEvent.name, 'English');
  const fallbackMeta = fallback.result.results[0].sourceLanguage;
  assert.equal(fallbackMeta.llmAttempted, true);
  assert.equal(fallbackMeta.llmFailed, true);
  assert.equal(fallbackMeta.detected.by, 'app');
  assert.equal(fallbackMeta.sent.by, 'app');

  const errorEvents = [];
  const backendError = new Error('backend exploded');
  backendError.retryable = true;
  await assert.rejects(
    () => runTranslation({
      jobs: [{ id: track.id, track, sourceLang: 'JA' }],
      targetLang: 'RU',
      sourceLangMode: 'guess',
      sourceLangLlmConfirm: true,
      outputMode: 'folder',
      outputFolder: path.join(dir, 'error'),
      format: 'srt',
      scan,
      client: {
        label: 'Fake LLM',
        contextMode: 'system',
        sequential: true,
        async detectLanguage() { throw backendError; },
        async translate() { throw new Error('should not translate'); },
      },
      tools,
      emit: (event) => errorEvents.push(event),
    }),
    (error) => /Source language confirmation failed: backend exploded/.test(error.message) && error.retryableBackend === true,
  );
  assert.ok(errorEvents.some((event) => event.type === 'language:start'));
  const errorEvent = errorEvents.find((event) => event.type === 'language:error');
  assert.ok(errorEvent, 'failed confirmation request emits an error event');
  assert.equal(errorEvent.message, 'backend exploded');
});

test('terminology retry warnings use post-retry violations and episode-global line numbers', async () => {
  const srt = `1
00:00:01,000 --> 00:00:02,000
Yume meets Alpha

2
00:00:02,500 --> 00:00:03,500
Setup line

3
00:00:10,000 --> 00:00:11,000
Yume calls Alpha
`;
  const ctx = makeSyntheticTrack(srt);
  const requests = [];
  const events = [];
  const client = {
    engine: 'llm',
    label: 'Fake LLM',
    async translate(request) {
      requests.push({ ...request, texts: request.texts.slice() });
      const isSecondBatch = request.texts.includes('Yume calls Alpha');
      if (!isSecondBatch) {
        return {
          texts: request.texts.map((text) => (text === 'Yume meets Alpha' ? 'Yūme trifft Альфа' : 'Zeile zwei')),
          billed: null,
          tokens: 1,
        };
      }
      if (request.hints[0].termCorrection) {
        return { texts: ['Yūme ruft Mädchen'], billed: null, tokens: 1 };
      }
      return { texts: ['Mädchen ruft Mädchen'], billed: null, tokens: 1 };
    },
  };
  const result = await runTranslation({
    jobs: [{ id: ctx.track.id, track: ctx.track, sourceLang: 'EN' }],
    targetLang: 'DE',
    contextProfile: {
      glossary: [
        { source: 'Yume', target: 'Yūme' },
        { source: 'Alpha', target: 'Альфа' },
      ],
    },
    outputMode: 'sidecar',
    format: 'srt',
    scan: ctx.scan,
    client,
    tools,
    batchLines: 2,
    emit: (event) => events.push(event),
  });

  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(requests.length, 3, 'only the second batch is retried');
  assert.equal(requests[2].context, requests[1].context);
  assert.deepEqual(requests[2].hints[0].termCorrection, {
    draft: 'Mädchen ruft Mädchen',
    terms: [
      { source: 'Yume', expected: 'Yūme', preserve: false },
      { source: 'Alpha', expected: 'Альфа', preserve: false },
    ],
  });
  assert.equal(result.warnings.length, 1);
  const [warning] = result.warnings;
  assert.equal(warning.phase, 'terms');
  assert.match(warning.message, /line 3/);
  assert.match(warning.message, /'Alpha' -> 'Альфа'/);
  assert.ok(!warning.message.includes('Yume'), 'resolved term from the first attempt is not reported');
  assert.ok(!warning.message.includes('line 1'), 'warning uses the global line, not the batch-relative line');
  assert.ok(events.some((event) => event.type === 'track:warning' && event.message === warning.message));
});


test('term retries keep clean lines, reject regressions and share only accepted wording with later batches', async t => {
  const lines = ['First sentence.', 'Find the key.', 'Bring the key to HQ.', 'Last sentence.', 'Another sentence.'];
  const ctx = makeSyntheticTrack(lines.map((line, i) =>
    (i + 1) + '\n00:00:0' + i + ',000 --> 00:00:0' + (i + 1) + ',000\n' + line + '\n').join('\n'));
  t.after(() => fs.rmSync(ctx.dir, { recursive: true, force: true }));
  for (const [targetLang, term] of [['DE', 'Schlüssel'], ['JA', '鍵'], ['RU', 'ключ']]) {
    for (const batchLines of [1, 2, 4]) {
      const draft = ['Original one.', 'Missing.', 'Missing HQ.', 'Original four.', 'End.'];
      const improved = 'Found ' + term + '.';
      const retry = ['Rewrite one.', improved, 'Lost ' + term + '.', 'Rewrite four.'];
      const expected = [draft[0], improved, ...draft.slice(2)];
      const requests = [], events = [];
      const client = { engine: 'llm', sequential: true, contextMode: 'window', async translate(req) {
        requests.push(req);
        const answers = req.glossaryDraft ? retry : draft;
        return { texts: req.texts.map(text => answers[lines.indexOf(text)]) };
      } };
      const result = await runTranslation({
        jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang, client, tools, scan: ctx.scan,
        batchLines, historyLines: 8, outputMode: 'sidecar', format: 'srt', emit: e => events.push(e),
        contextProfile: { glossary: [{ source: 'key', target: term, caseSensitive: true }], noTranslate: ['HQ'] },
      });
      assert.deepEqual(result.errors, []);
      assert.equal(result.warnings.length, 1);
      assert.match(result.warnings[0].message, /line 3: 'key'/);
      assert.doesNotMatch(result.warnings[0].message, /HQ/);
      assert.deepEqual(events.filter(e => e.type === 'lines:done').flatMap(e => e.results.map(r => r.target)), expected);
      const last = requests.at(-1);
      assert.deepEqual(last.history.map(h => h.target), expected.slice(0, lines.indexOf(last.texts[0])));
      assert.ok(last.history.every(h => !h.hint?.termCorrection));
      const output = subtitle.parse(fs.readFileSync(result.results[0].target, 'utf8'), 'srt');
      assert.deepEqual(subtitle.toUnits(output).map(u => u.text), expected);
    }
  }
});

test('a glossary edit cannot erase a neighboring term rendered across a display break', async t => {
  const ctx = makeSyntheticTrack(ONE_LINE_SRT.replace('Yume arrives', 'The door\nhas a lock.'));
  t.after(() => fs.rmSync(ctx.dir, { recursive: true, force: true }));
  const { subtitle: sub } = await ctx.scan.loadTrack(ctx.track);
  sub.events[0].speaker = 'A';
  const client = { engine: 'llm', contextMode: 'system', async translate(req) {
    return { texts: req.glossaryDraft ? ['Die Tür', 'hat ein Schloss.'] : ['Hier', 'ist die Tür.'] };
  } };
  const result = await runTranslation({
    jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang: 'DE', client, tools, scan: ctx.scan,
    batchLines: 8, outputMode: 'sidecar', format: 'srt',
    contextProfile: { glossary: [{ source: 'door', target: 'Tür' }, { source: 'lock', target: 'Schloss' }] },
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0].message, /line 2: 'lock'/);
  assert.ok(fs.readFileSync(result.results[0].target, 'utf8').includes('Hier\nist die Tür.'));
});

test('Russian gender correction retries only the affected line before preview and serialization', async () => {
  for (const mode of ['correct', 'wrong', 'invalid', 'none', 'other-language']) {
    const ctx = makeSyntheticTrack(ONE_LINE_SRT.replace('Yume arrives', 'I want to be alone...\nShe was alone.'));
    const loaded = await ctx.scan.loadTrack(ctx.track);
    loaded.subtitle.events[0].speaker = 'Jinshi';
    const requests = [];
    const events = [];
    const client = {
      engine: 'llm', contextMode: mode === 'none' ? 'none' : 'window',
      async translate(request) {
        requests.push(request);
        if (requests.length === 1) return { texts: ['Я хочу побыть одна...', 'Она была одна.'] };
        if (mode === 'invalid') throw new Error('Malformed reply');
        return { texts: [mode === 'correct' ? 'Я хочу побыть один…' : 'Я хочу быть с ней.'] };
      },
    };
    const result = await runTranslation({
      jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang: mode === 'other-language' ? 'DE' : 'RU',
      contextProfile: { characters: [{ source: 'Jinshi', gender: 'Мужской' }] },
      outputMode: 'sidecar', format: 'srt', scan: ctx.scan, client, tools, emit: (event) => events.push(event),
    });
    assert.deepEqual(result.errors, []);
    const checked = mode !== 'none' && mode !== 'other-language';
    assert.equal(requests.length, checked ? 2 : 1);
    if (checked) {
      assert.deepEqual(requests[1].texts, ['I want to be alone...']);
      assert.equal(requests[1].hints[0].genderCorrection.with, 'один');
      const retry = events.find((event) => event.type === 'line:start' && event.stage === 'agreement');
      assert.deepEqual(retry.lines, [{ line: 1, source: 'I want to be alone...', speaker: 'Jinshi', gender: 'Мужской' }]);
      assert.equal(requests[1].history, null);
      assert.ok(events.some((e) => e.type === 'agreement:started'));
      assert.ok(events.some((e) => e.type === (mode === 'correct' ? 'agreement:done' : 'agreement:fallback')));
    }
    const expected = mode === 'correct' ? 'Я хочу побыть один...' : 'Я хочу побыть одна...';
    assert.equal(events.find((e) => e.type === 'lines:done').results[0].target, expected);
    assert.equal(result.warnings.length, checked && mode !== 'correct' ? 1 : 0);
    assert.ok(fs.readFileSync(result.results[0].target, 'utf8').includes(expected + '\nОна была одна.'));
  }
});

test('a listener retry isolates the changed turn and accepts only the verified inflections', async t => {
  const { speakerKey } = require('../src/core/speakers');
  const { normalizeContextProfile } = require('../src/core/context');
  const source = "Don't think you won by helping me at Delta.";
  const draft = 'Не думай, что победила только потому, что помогла мне в Delta.';
  const fixed = 'Не думай, что победил только потому, что помог мне в Delta.';
  for (const mode of ['ok', 'partial', 'paraphrase', 'register', 'group', 'quote', 'thought',
    'missing', 'formal', 'none', 'foreign', 'protected', 'tentative']) {
    const ctx = makeSyntheticTrack(ONE_LINE_SRT.replace('Yume arrives', 'You lost.') +
      '\n2\n00:00:02,100 --> 00:00:04,000\n' + source + '\n');
    t.after(() => fs.rmSync(ctx.dir, { recursive: true, force: true }));
    const { events } = (await ctx.scan.loadTrack(ctx.track)).subtitle;
    if (mode === 'thought') events[1].style = 'Internal';
    if (mode === 'quote') events[1].lines = ['"' + source + '"'];
    const profile = normalizeContextProfile({
      characters: [{ source: 'Ada', gender: 'female' }, { source: 'Bo', gender: 'male' }],
      addressRules: [{ speaker: 'Ada', listener: 'Bo', form: mode === 'formal' ? 'вы' : 'ты', relationship: 'Peer' }],
      noTranslate: ['Delta'],
      glossary: mode === 'protected' ? [{ source: 'won', target: 'победила', caseSensitive: true }] : [],
    });
    const loaded = await ctx.scan.loadTrack(ctx.track);
    const characters = profile.characters.map((person, i) =>
      mode === 'tentative' && i === 1 ? { ...person, provisional: true } : person);
    const speakerMap = {
      characters, key: speakerKey(ctx.track.id, subtitle.toUnits(loaded.subtitle), characters, events),
      rows: { 0: { speaker: 'C2', to: 'C1' }, 1: { speaker: 'C1', to: mode === 'missing' ? null : 'C2',
        addressException: mode === 'group' ? 'group' : undefined } },
    };
    const requests = [];
    const client = {
      engine: 'llm', sequential: true, contextMode: mode === 'none' ? 'none' : 'window',
      async translate(req) {
        requests.push(req);
        if (req.texts.length === 2) return { texts: ['Ты проиграла.', draft] };
        const edits = { partial: fixed.replace('помог', 'помогла'), paraphrase: 'Ты помог Delta.',
          register: fixed.replace('думай', 'думайте') };
        return { texts: [edits[mode] || fixed] };
      },
    };
    const progress = [];
    const result = await runTranslation({
      jobs: [{ track: ctx.track, sourceLang: mode === 'foreign' ? 'DE' : 'EN' }], targetLang: 'RU',
      speakerMap, contextProfile: profile, batchLines: 8, outputMode: 'sidecar', format: 'srt',
      scan: ctx.scan, client, tools, emit: e => progress.push(e),
    });
    assert.deepEqual(result.errors, []);
    const retry = ['ok', 'partial', 'paraphrase', 'register', 'protected'].includes(mode);
    assert.equal(requests.length, retry ? 2 : 1, mode);
    if (retry) {
      const req = requests[1];
      assert.deepEqual(req.texts, [source]);
      assert.equal(req.history, null);
      assert.equal(req.hints[0].genderCorrection.subject, 'listener');
      assert.equal(req.hints[0].relationship, 'Peer');
      assert.equal(req.cast.C2.gender, 'male');
      assert.match(req.context, /Delta/);
      assert.match(req.context, /Verify the subject/);
      assert.ok(req.context.endsWith(JSON.stringify(fixed)));
      assert.doesNotMatch(requests[0].context, /Verify the subject/);
      assert.equal(progress.find(e => e.stage === 'agreement').from, 2);
    }
    assert.equal(result.warnings.length, (retry && mode !== 'ok') || mode === 'tentative' ? 1 : 0, mode);
    if (mode === 'tentative') {
      assert.match(result.warnings[0].message, /listener is a tentative match/);
      assert.ok(progress.some(e => e.type === 'agreement:fallback'));
    }
    const final = mode === 'ok' ? fixed : draft;
    assert.equal(progress.find(e => e.type === 'lines:done').results[1].target, final);
    assert.ok(fs.readFileSync(result.results[0].target, 'utf8').includes(final));
  }
});

test('address retries suggest only an unambiguous dative and still reject a rewrite', async t => {
  const { speakerKey } = require('../src/core/speakers');
  const { normalizeContextProfile } = require('../src/core/context');
  const profile = normalizeContextProfile({
    characters: [{ source: 'Jo' }, { source: 'Alex' }],
    addressRules: [{ speaker: 'Jo', listener: 'Alex', form: 'вы' }],
  });
  for (const [source, draft, answer, propose, accept] of [
    ["I'll help you tomorrow.", 'Завтра я помогу тебе.', 'Завтра я помогу вам.', true, true],
    ["I'll help you tomorrow.", 'Завтра я помогу тебе.', 'Я вам помогу.', true, false],
    ["I'm thinking of you.", 'Я думаю о тебе.', 'Я думаю о вас.', false, true],
    ["I'll help you if you ask.", 'Я помогу тебе, если ты попросишь.', 'Я помогу вам.', false, false],
    ["I'll help you if you want.", 'Я помогу тебе, если хочешь.', 'Я помогу вам.', false, false],
  ]) {
    const ctx = makeSyntheticTrack(ONE_LINE_SRT.replace('Yume arrives', source));
    t.after(() => fs.rmSync(ctx.dir, { recursive: true, force: true }));
    const { subtitle: sub } = await ctx.scan.loadTrack(ctx.track);
    const speakerMap = { key: speakerKey(ctx.track.id, subtitle.toUnits(sub), profile.characters, sub.events),
      rows: { 0: { speaker: 'C1', to: 'C2' } } };
    const requests = [];
    const client = { engine: 'llm', sequential: true, contextMode: 'system', async translate(req) {
      requests.push(req);
      return { texts: [requests.length === 1 ? draft : answer] };
    } };
    const result = await runTranslation({ jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang: 'RU',
      speakerMap, contextProfile: profile, batchLines: 8, outputMode: 'sidecar', format: 'srt',
      scan: ctx.scan, client, tools });
    assert.deepEqual(result.errors, []);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].context.includes('Proposed correction:'), propose);
    if (propose) assert.ok(requests[1].context.endsWith(JSON.stringify('Завтра я помогу вам.')));
    assert.ok(fs.readFileSync(result.results[0].target, 'utf8').includes(accept ? answer : draft));
    assert.equal(result.warnings.length, accept ? 0 : 1);
  }
});

test('Russian address rules survive batch boundaries, reject rewrites and respect disabled context', async () => {
  const { speakerKey } = require('../src/core/speakers');
  const { normalizeContextProfile } = require('../src/core/context');
  for (const mode of ['correct', 'rewrite', 'none', 'other', 'unknown', 'exception']) {
    const ctx = makeSyntheticTrack(ONE_LINE_SRT.replace('Yume arrives', 'You overestimate me.\nThank you.'));
    const loaded = await ctx.scan.loadTrack(ctx.track);
    const profile = normalizeContextProfile({
      characters: [{ source: 'Jinshi' }, { source: 'Basen' }],
      addressRules: [
        { speaker: 'Jinshi', listener: 'Basen', form: 'ты', relationship: 'Trusted aide' },
        { speaker: 'Basen', listener: 'Jinshi', form: 'вы' },
      ],
    });
    const rows = {
      0: { speaker: 'C1', to: mode === 'unknown' ? null : 'C2', addressException: mode === 'exception' ? 'register' : null },
      1: { speaker: 'C2', to: 'C1' },
    };
    const speakerMap = { rows, key: speakerKey(ctx.track.id, subtitle.toUnits(loaded.subtitle),
      profile.characters, loaded.subtitle.events) };
    const requests = [];
    const events = [];
    const client = {
      engine: 'llm', sequential: true, contextMode: mode === 'none' ? 'none' : 'system',
      async translate(req) {
        requests.push(req);
        if (req.hints?.[0].addressCorrection) return { texts: [mode === 'rewrite' ? 'Ты слишком добр.' : 'Ты меня переоцениваешь.'] };
        return { texts: req.texts.map((s) => s.startsWith('You') ? 'Вы меня переоцениваете.' : 'Благодарю вас.') };
      },
    };
    const result = await runTranslation({
      jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang: mode === 'other' ? 'DE' : 'RU',
      speakerMap, contextProfile: profile, batchLines: 1, outputMode: 'sidecar', format: 'srt',
      scan: ctx.scan, client, tools, emit: (e) => events.push(e),
    });
    assert.deepEqual(result.errors, []);
    const checked = ['correct', 'rewrite'].includes(mode);
    assert.equal(requests.length, checked ? 3 : 2);
    assert.equal(requests[0].hints?.[0].addressForm, checked ? 'ты' : undefined);
    if (checked) {
      assert.equal(requests[0].hints[0].listenerName, 'Basen');
      assert.equal(requests[0].hints[0].relationship, 'Trusted aide');
      assert.equal(requests[1].hints[0].addressCorrection.conflict, 'вы');
      assert.equal(requests[2].hints[0].addressForm, 'вы');
      assert.ok(events.some((e) => e.type === (mode === 'correct' ? 'address:done' : 'address:fallback')));
    }
    const expected = mode === 'correct' ? 'Ты меня переоцениваешь.' : 'Вы меня переоцениваете.';
    assert.equal(events.find((e) => e.type === 'lines:done').results[0].target, expected);
    assert.ok(fs.readFileSync(result.results[0].target, 'utf8').includes(expected));
    assert.equal(result.warnings.length, mode === 'rewrite' ? 1 : 0);
  }
});

test('a tentative speaker cannot trigger an automatic past tense change even with a matching label', async t => {
  const { speakerKey } = require('../src/core/speakers');
  const ctx = makeSyntheticTrack(ONE_LINE_SRT.replace('Yume arrives', 'I heard the stories.'));
  t.after(() => fs.rmSync(ctx.dir, { recursive: true, force: true }));
  const { subtitle: sub } = await ctx.scan.loadTrack(ctx.track);
  sub.events[0].speaker = 'Kai';
  const characters = [{ source: 'Kai', gender: 'male', provisional: true }];
  const draft = 'Я слышала рассказы.';
  const result = await runTranslation({
    jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang: 'RU',
    speakerMap: { characters, rows: {}, key: speakerKey(ctx.track.id, subtitle.toUnits(sub), characters, sub.events) },
    contextProfile: { characters }, outputMode: 'sidecar', format: 'srt', scan: ctx.scan, tools,
    client: { sequential: true, contextMode: 'system', translate: async () => ({ texts: [draft] }) },
  });
  assert.deepEqual(result.errors, []);
  assert.match(result.warnings[0].message, /speaker is a tentative match/);
  assert.ok(fs.readFileSync(result.results[0].target, 'utf8').includes(draft));
});

test('labelled English first-person past actions correct only the Russian verb before history', async t => {
  for (const [gender, draft, expected] of [
    ['male', 'Я слышала рассказы,', 'Я слышал рассказы,'],
    ['female', 'Я уже слышал рассказы,', 'Я уже слышала рассказы,'],
  ]) {
    const ctx = makeSyntheticTrack(ONE_LINE_SRT.replace('Yume arrives', 'I heard the stories,\nbut I had doubts.'));
    t.after(() => fs.rmSync(ctx.dir, { recursive: true, force: true }));
    const loaded = await ctx.scan.loadTrack(ctx.track);
    loaded.subtitle.events[0].speaker = 'Kai';
    const requests = [], events = [];
    const client = {
      sequential: true, contextMode: 'window',
      async translate(req) {
        requests.push(req);
        return { texts: [requests.length === 1 ? draft : 'но были сомнения.'] };
      },
    };
    const result = await runTranslation({
      jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang: 'RU', batchLines: 1,
      contextProfile: { characters: [{ source: 'Kai', gender }] },
      outputMode: 'sidecar', format: 'srt', scan: ctx.scan, client, tools, emit: e => events.push(e),
    });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].history[0].target, expected);
    assert.ok(events.some(e => e.type === 'agreement:done'));
    assert.equal(events.find(e => e.type === 'lines:done').results[0].target, expected);
    assert.ok(fs.readFileSync(result.results[0].target, 'utf8').includes(expected));
  }
});

test('short recurring terms use only matching recent translations inside a scene', async t => {
  for (const mode of ['system', 'window', 'none']) {
    const lines = ['Secret passage?', 'A tunnel.', 'Um, secret passage...', 'Are you ready?', 'Are you ready?',
      'Secret passages?', 'Secret passage?'];
    const ctx = makeSyntheticTrack(lines.map((line, i) => {
      const second = i === 6 ? 30 : i;
      const stamp = n => String(n).padStart(2, '0');
      return (i + 1) + '\n00:00:' + stamp(second) + ',000 --> 00:00:' + stamp(second + 1) + ',000\n' + line;
    }).join('\n\n'));
    t.after(() => fs.rmSync(ctx.dir, { recursive: true, force: true }));
    const requests = [];
    const client = {
      sequential: true, contextMode: mode,
      async translate(req) {
        requests.push(req);
        return { texts: req.texts.map(text => text === 'Secret passage?' ? 'Тайный ход?' : 'Ответ.') };
      },
    };
    const result = await runTranslation({
      jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang: 'RU', batchLines: 2,
      outputMode: 'sidecar', format: 'srt', scan: ctx.scan, client, tools,
    });
    assert.deepEqual(result.errors, []);
    const hints = requests.flatMap(req => req.texts.map((_, i) => req.hints?.[i]?.previousWording));
    assert.equal(hints.length, 7);
    assert.deepEqual(hints.filter(Boolean), mode === 'none' ? [] : [{ source: 'Secret passage', translation: 'Тайный ход' }]);
    if (mode !== 'none') assert.equal(hints[2].translation, 'Тайный ход');
    if (mode === 'system') assert.ok(requests.every(r => !r.history));
  }
});

test('an anonymous Russian exchange can carry register but never guesses from one cue or across scenes', async t => {
  for (const mode of ['system', 'window', 'none', 'mixed', 'gap', 'quoted', 'group', 'labelled']) {
    const source = ['This is for you.', 'Your turn.', mode === 'group' ? 'Are you both ready?' : 'Are you ready?', 'Good.'];
    const script = source.map((text, i) => {
      const sec = i + (mode === 'gap' && i >= 2 ? 5 : 0);
      return (i + 1) + '\n00:00:0' + sec + ',000 --> 00:00:0' + (sec + 1) + ',000\n' + text;
    }).join('\n\n');
    const ctx = makeSyntheticTrack(script);
    t.after(() => fs.rmSync(ctx.dir, { recursive: true, force: true }));
    const { subtitle } = await ctx.scan.loadTrack(ctx.track);
    if (mode === 'labelled') subtitle.events[2].speaker = 'Other';
    const requests = [];
    const client = {
      contextMode: mode === 'none' || mode === 'window' ? mode : 'system', sequential: true,
      async translate(req) {
        requests.push(req);
        return { texts: ['Это для вас.', mode === 'mixed' ? 'Твоя очередь.' : mode === 'quoted' ? '«Ваша очередь»' : 'Ваша очередь.'] };
      },
    };
    const result = await runTranslation({
      jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang: 'RU', batchLines: 2,
      outputMode: 'sidecar', format: 'srt', scan: ctx.scan, client, tools,
    });
    assert.deepEqual(result.errors, []);
    assert.equal(requests.length, 2);
    assert.equal(/consistently used вы/.test(requests[1].context), ['system','window'].includes(mode), mode);
  }
});

test('a lowercase continuation stays with its preceding cue within the line limit', async t => {
  const ctx = makeSyntheticTrack(['Look.', 'There.', 'I see a flame', 'that burns.', 'Run.'].map((line, i) =>
    (i+1) + '\n00:00:0' + i + ',000 --> 00:00:0' + (i+1) + ',000\n' + line).join('\n\n'));
  t.after(() => fs.rmSync(ctx.dir, { recursive: true, force: true }));
  const batches = [];
  const client = { contextMode: 'system', sequential: true, async translate({ texts }) {
    batches.push(texts);
    return { texts };
  } };
  const result = await runTranslation({
    jobs: [{ track: ctx.track, sourceLang: 'EN' }], targetLang: 'RU', batchLines: 3,
    outputMode: 'sidecar', format: 'srt', scan: ctx.scan, client, tools,
  });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(batches, [['Look.', 'There.'], ['I see a flame','that burns.', 'Run.']]);
});

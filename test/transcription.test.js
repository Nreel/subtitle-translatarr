'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { AudioCache } = require('../src/core/audio-cache');
const { transcribe, REVISION } = require('../src/core/transcription');

test('Japanese transcription validates results and caches only complete matching inputs', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asr-'));
  t.after(() => fs.rm(dir, { recursive:true, force:true }));
  const video = path.join(dir, 'test.flac');
  const ff = spawnSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=duration=1',video]);
  if (ff.error?.code === 'ENOENT') return t.skip('Needs FFmpeg');
  assert.equal(ff.status, 0);
  let id, uploads = 0, deletes = 0, mode;
  const controller = new AbortController();
  const server = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer private');
    const reply = body => res.end(JSON.stringify(body));
    if (req.url === '/v1/capabilities') {
      return reply({ operations:['transcribe'], speechGroups: mode === 'alternate',
        speech: mode === 'alternate' ? { model: 'alternate', language: 'ja', revision: 'v2', vocabulary: false }
          : { language:'ja', languages: mode === 'en' ? ['ja','en'] : undefined, revision:REVISION } });
    }
    if (req.method === 'POST') {
      uploads++;
      if (mode === 'alternate') {
        assert.equal(req.headers['x-asr-model'], 'alternate');
        assert.equal(req.headers['x-speech-group'], 'batch');
        assert.equal(req.headers['x-episode'], 'S03E12');
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const size = Number(req.headers['x-options-bytes']);
      const opts = JSON.parse(bytes.subarray(0, size));
      if (mode === 'alternate') assert.deepEqual(opts.vocabulary, []);
      assert.equal(opts.language, mode === 'en' ? 'en' : 'ja');
      if (mode === 'en') assert.deepEqual(opts.windows, [[0, 1000]]);
      assert.equal(bytes.subarray(size, size + 4).toString(), 'fLaC');
      id = req.headers['x-task-id'];
      return reply({ id });
    }
    if (req.method === 'DELETE' && req.url === '/v1/groups/batch') return reply({ released: mode !== 'unconfirmed' });
    if (req.method === 'DELETE') { deletes++; return reply({}); }
    const result = { id, operation:'transcribe', state:'finished' };
    if (mode === 'abort') return reply({ ...result, state:'running' });
    if (mode === 'changed') await fs.appendFile(video, 'changed');
    const row = { start:0, end:mode === 'en' ? 1000 : 900, text:'日本語', private:'excluded' };
    reply({ ...result, segments:mode === 'partial' ? [] : [row] });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const cache = new AudioCache(path.join(dir,'cache'));
  const options = { cache, video, index:0, url:'http://127.0.0.1:' + server.address().port,
    signal:controller.signal, token:'private', tools:{ffmpeg:'ffmpeg'}, windows:[[0,900]], vocabulary:['用語'] };
  mode = 'partial';
  await assert.rejects(transcribe(options), /Incomplete/);
  mode = 'ok';
  const rows = await transcribe(options);
  assert.deepEqual(rows, [{start:0,end:900,text:'日本語'}]);
  assert.deepEqual(await transcribe({...options,cache:new AudioCache(cache.dir)}), rows);
  assert.equal(uploads, 2);
  assert.equal(await cache.read(await cache.key(video,0,options.url)).catch(() => null), null);
  const name = (await fs.readdir(cache.dir))[0];
  const file = path.join(cache.dir,name);
  assert.doesNotMatch(await fs.readFile(file,'utf8'), /private|excluded|用語/);
  await fs.writeFile(file,'corrupt');
  await transcribe(options);
  await transcribe({...options,vocabulary:[]});
  assert.equal(uploads, 4);
  await assert.rejects(transcribe({...options,revision:'different'}), /changed/);
  await assert.rejects(transcribe({...options,windows:[[1,900]]}), /Invalid/);
  assert.equal(await cache.clear(video), 2);
  mode = 'alternate';
  const group = { id: 'batch' };
  const alternate = { ...options, model: 'alternate', revision: 'v2', episode: { seasonNumber: 3, episodeNumber: 12 }, group };
  await assert.rejects(transcribe({ ...alternate, model: 'wrong' }), /changed/);
  await transcribe(alternate);
  assert.deepEqual(await group.release(), { released: true });
  await assert.rejects(transcribe(options), /changed/);
  mode = 'unconfirmed';
  await assert.rejects(group.release(), /unconfirmed/);
  mode = 'alternate';
  const offline = { ...alternate, cache: new AudioCache(cache.dir), group: {} };
  await new Promise(resolve => server.close(resolve));
  assert.deepEqual(await transcribe(offline), rows);
  await assert.rejects(transcribe({ ...offline, refresh: true }), /fetch failed/);
  assert.deepEqual(await transcribe(offline), rows);
  assert.equal(offline.group.release, undefined);
  for (const change of [{ model:'other' }, { revision:'v3' }, { vocabulary:[] }, { windows:[[1,900]] }]) {
    await assert.rejects(transcribe({ ...offline, ...change }), /fetch failed/);
  }
  await new Promise(resolve => server.listen(Number(new URL(options.url).port), '127.0.0.1', resolve));
  await cache.clear(video);
  mode = 'ok';
  const late = { ...options, language: 'en', windows: [[0, 1032], [1100, 1400]], vocabulary: [] };
  await assert.rejects(transcribe(late), /does not support en/);
  mode = 'en';
  const bounded = await transcribe(late);
  assert.deepEqual(bounded, [{ start: 0, end: 1032, text: '日本語' }, { start: 1100, end: 1400, text: '' }]);
  mode = 'ok';
  assert.deepEqual(await transcribe(late), bounded);
  await assert.rejects(transcribe({ ...late, language: 'ja' }), /Invalid/);
  await cache.clear(video);
  mode = 'changed';
  await assert.rejects(transcribe(options), /Media changed/);
  mode = 'abort';
  await assert.rejects(transcribe({...options,progress:stage => {
    if (stage === 'Transcribing JA speech') controller.abort();
  }}), /abort/i);
  assert.equal(deletes, 1);
  assert.equal(await cache.clear(video), 0);
});

test('speech windows exclude overlapping dialogue, signs, songs and mixed voices without reordering the script', () => {
  const { speechPlan, vocabularyFor } = require('../src/core/transcription');
  const cue = (start, end, style = 'Default', lines = ['Hello']) =>
    ({ start: start * 1000000, end: end * 1000000, style, lines });
  assert.deepEqual(speechPlan([
    cue(10, 12), cue(1, 2), cue(1, 8, 'Signs'), cue(2, 6), cue(3, 4), cue(5, 7),
    cue(7, 8, 'Song'), cue(8, 9, 'Default', ['♪ la']), cue(9, 10, 'Default', ['- A', '- B']),
    cue(12, 44), { ...cue(44, 45), rawText: '{\\pos(210,50)}shop' },
    cue(45, 46, 'Default', ['[door opens]']),
  ]), { indices: [1, 0], windows: [[1000, 2000], [10000, 12000]] });
  assert.deepEqual(vocabularyFor({ characters: [{ source: 'Ken' }, { source: '花' }],
    glossary: [{ source: '花' }, { source: 'カナ', target: 'Secret' }, { source: 'あ\nい' }] }), ['花', 'カナ']);
});

test('speech survives context-off requests without exposing character information', async () => {
  const { OpenAIClient } = require('../src/core/openai');
  const client = new OpenAIClient({ baseUrl: 'http://localhost', model: 'test', contextMode: 'none' });
  let messages;
  client.chat = async input => { messages = input; return { content: '{"1":"Hello"}' }; };
  await client.translate({ texts: ['Hi'], sourceLang: 'EN', targetLang: 'DE',
    hints: [{ japanese: 'こんにちは', speakerName: 'Private' }], context: 'Private' });
  assert.match(JSON.stringify(messages), /こんにちは/);
  assert.doesNotMatch(JSON.stringify(messages), /Private/);
});

test('missing or unsupported audio uses subtitles even under the wait policy', async () => {
  const { Worker } = require('../src/core/worker');
  for (const audioStreams of [[], [{ code: 'BG', index: 1 }], [{ code: null, index: 2 }]]) {
    const stages = [];
    const job = { titleId: 't', trackId: 's', filePath: '/example' };
    const file = { path: job.filePath, tracks: [{ id: 's', audioStreams }] };
    const worker = {
      state: { titles: { t: { files: { f: file } } } }, speech: new WeakMap(),
      settings: { getLanguageProfile: () => ({ audioOffline: 'wait' }), getAudioConnection: () => ({}) },
      speakerProgress: (_, stage) => stages.push(stage),
    };
    await Worker.prototype.prepareSpeech.call(worker, job, new AbortController().signal);
    assert.deepEqual(stages, ['speech-started', 'speech-skipped']);
    assert.deepEqual(worker.speech.get(job), { trackId: 's' });
    assert.equal(job.audioRetryAt, undefined);
  }
});

test('Whisper Tiny skips unsupported tracks for recognition and suppresses vocabulary hints', () => {
  const { speechStream } = require('../src/core/tracks');
  const { vocabularyFor } = require('../src/core/transcription');
  const track = { audioStreams: [{ index: 0, code: 'YUE' }, { index: 1, code: 'EN' }] };
  assert.equal(speechStream(track, {}).index, 0);
  assert.equal(speechStream(track, { speechModel: 'whisper-tiny' }).index, 1);
  assert.deepEqual(vocabularyFor({ characters: [{ source: '名前' }] }, 'whisper-tiny'), []);
});

test('speech pairing follows allowed dialogue languages and never forces a match when disabled', () => {
  const { selectSourceTrack, speechStream } = require('../src/core/tracks');
  const audioStreams = [{ code: 'JA', index: 1 }, { code: 'EN-US', index: 2 }];
  const tracks = ['FR', 'EN'].map(code => ({ id: code, language: { code }, dialogue: true, audioStreams }));
  const profile = { targetLang: 'DE', sourceLanguages: ['FR', 'EN'], japaneseSpeech: true, audioMismatch: 'skip' };
  const pick = () => selectSourceTrack(tracks, profile).track;
  assert.equal(pick().id, 'FR');
  assert.equal(speechStream(pick(), profile).index, 1);
  profile.preferMatchingAudio = true;
  assert.equal(pick().id, 'EN');
  assert.equal(speechStream(pick(), profile).index, 2);
  profile.sourceLanguages = ['FR'];
  assert.equal(pick().id, 'FR');
  assert.equal(speechStream(pick(), profile).index, 1);
  profile.audioSpeakers = true;
  assert.equal(pick(), null);
  profile.audioMismatch = 'text';
  assert.equal(speechStream(pick(), profile), undefined);
});

test('non-Japanese speech retains its language on wrapped dialogue without leaking cast information', async () => {
  const { OpenAIClient } = require('../src/core/openai');
  const client = new OpenAIClient({ baseUrl: 'http://localhost', model: 'test', contextMode: 'none' });
  let messages;
  client.chat = async input => { messages = input; return { content: '{"1":"Hello","2":"there"}' }; };
  const speechCue = { count: 2 };
  await client.translate({ texts: ['Hi', 'there'], sourceLang: 'EN', targetLang: 'DE',
    hints: [1, 2].map(() => ({ transcript: 'Wait here', speechLanguage: 'en', speechCue, speakerName: 'Private' })) });
  assert.doesNotMatch(JSON.stringify(messages), /Private|japanese/i);
  assert.deepEqual(JSON.parse(messages.at(-1).content).cues, [{ lines: [1, 2], transcript: 'Wait here', speechLanguage: 'en' }]);
});

test('voice grouping requires authenticated capability, caches first and registers recovery before upload', async t => {
  const { analyzeAudio } = require('../src/core/audio-speakers');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'voice-group-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const videoPath = path.join(dir, 'sample.flac');
  const ff = spawnSync('ffmpeg', ['-v','error','-f','lavfi','-i','sine=duration=1',videoPath]);
  if (ff.error?.code === 'ENOENT') return t.skip('Needs FFmpeg');
  assert.equal(ff.status, 0);
  let mode = 'group', id, uploads = 0;
  const group = { id: 'group' };
  const turns = [{ speaker: 'SPEAKER_00', start: 0, end: 1 }];
  const server = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer private');
    const reply = value => res.end(JSON.stringify(value));
    if (req.url === '/health') {
      if (mode !== 'legacy') res.setHeader('X-Audio-Groups', '1');
      return res.end('ready');
    }
    if (req.method === 'DELETE') return reply({ released: true });
    if (req.method === 'POST') {
      uploads++;
      for await (const chunk of req) assert.ok(chunk.length);
      if (mode === 'legacy') {
        assert.equal(req.url, '/diarize');
        assert.equal(req.headers['x-speech-group'], undefined);
        return reply({ turns });
      }
      assert.equal(req.headers['x-speech-group'], 'group');
      assert.equal(typeof group.release, 'function');
      if (mode === 'lost') return res.destroy();
      id = req.headers['x-task-id'];
      return reply({ id });
    }
    return reply({ id, operation: 'diarize', state: 'finished', turns });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const opts = { group, cache: new AudioCache(path.join(dir,'cache')), track: { videoPath },
    stream: { index: 0 }, tools: { ffmpeg: 'ffmpeg' }, signal: AbortSignal.timeout(30000),
    progress() {}, events: [{ start: 0, end: 1000000, lines: ['x'] }],
    token: 'private', url: 'http://127.0.0.1:' + server.address().port };
  assert.deepEqual(await analyzeAudio(opts), { 0: 'SPEAKER_00' });
  await group.release();
  delete group.release;
  await analyzeAudio(opts);
  assert.equal(uploads, 1);
  assert.equal(group.release, undefined);
  mode = 'legacy';
  await analyzeAudio({ ...opts, refresh: true });
  assert.equal(group.release, undefined);
  mode = 'lost';
  await assert.rejects(analyzeAudio({ ...opts, refresh: true }), { audioOffline: true });
  await group.release();
  assert.equal(uploads, 3);
});

test('a local model without its own revision cannot retry forever in wait mode', async () => {
  await assert.rejects(transcribe({ model: 'whisper-tiny' }), { permanent: true });
});

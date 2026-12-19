'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { AudioCache } = require('../src/core/audio-cache');
const { analyzeAudio } = require('../src/core/audio-speakers');

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'voice-cache-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const video = path.join(dir, 'episode.mkv');
  await fs.writeFile(video, 'original');
  const cache = new AudioCache(path.join(dir, 'voices'));
  const key = await cache.key(video, 2, '');
  const controller = new AbortController();
  const turns = [{ start: 1, end: 3, speaker: 'SPEAKER_01', extra: 'discard' }];
  const options = { cache, track: { videoPath: video }, stream: { index: 2 }, url: '',
    signal: controller.signal, progress() {}, events: [{ start: 1e6, end: 2e6, lines: ['edit'] }] };
  return { cache, video, key, controller, turns, options };
}

test('saved turns realign to edited cues offline and ignore service extras', async (t) => {
  const { cache, key, turns, options } = await setup(t);
  await cache.write(key, turns, options.signal);
  assert.equal((await cache.read(key))[0].extra, undefined);
  assert.deepEqual(await analyzeAudio(options), { 0: 'SPEAKER_01' });
  options.events.unshift({ start: 0, end: 900000, lines: ['new'] });
  assert.deepEqual(await analyzeAudio(options), { 1: 'SPEAKER_01' });
});

test('stream, service, revision and same-path replacement invalidate timing records', async (t) => {
  const { cache, video, key, turns, options } = await setup(t);
  await cache.write(key, turns, options.signal);
  assert.notEqual(await cache.key(video, 3, ''), key);
  assert.notEqual(await cache.key(video, 2, 'http://example.test'), key);
  assert.notEqual(await new AudioCache(cache.dir, 'new').key(video, 2, ''), key);
  await fs.writeFile(video, 'replacement');
  await assert.rejects(analyzeAudio(options), { audioOffline: true });
  assert.equal(await cache.clear(video + '.other'), 0);
  assert.equal(await cache.clear(video), 1);
});

test('corrupt, expired and invalid timelines fall back to normal offline policy', async (t) => {
  const { cache, key, turns, options } = await setup(t);
  const file = path.join(cache.dir, key);
  await cache.write(key, [{ start: -1, end: 3, speaker: 'SPEAKER_01' }], options.signal);
  await assert.rejects(analyzeAudio(options), { audioOffline: true });
  await fs.writeFile(file, '{');
  await assert.rejects(analyzeAudio(options), { audioOffline: true });
  await fs.writeFile(file, '{"turns":[],"checksum":"bad"}');
  await assert.rejects(analyzeAudio(options), { audioOffline: true });
  await cache.write(key, turns, options.signal);
  await fs.utimes(file, 1, 1);
  await assert.rejects(analyzeAudio(options), { audioOffline: true });
  await cache.prune();
  assert.deepEqual(await fs.readdir(cache.dir), []);
});

test('storage cap and cancellation leave no partial record', async (t) => {
  const { cache, key, controller, turns, options } = await setup(t);
  cache.budget = 1;
  await cache.write(key, turns, options.signal);
  assert.deepEqual(await fs.readdir(cache.dir), []);
  controller.abort();
  await assert.rejects(cache.write(key, turns, options.signal), { name: 'AbortError' });
  await assert.rejects(analyzeAudio(options), { name: 'AbortError' });
  assert.deepEqual(await fs.readdir(cache.dir), []);
});

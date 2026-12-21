'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: tick } = require('node:timers/promises');
const { Worker } = require('../src/core/worker');
const { Queue } = require('../src/core/queue');
const { StateStore, emptyState } = require('../src/core/state');

function setup(t, state = emptyState()) {
  const profile = { audioSpeakers: true, japaneseSpeech: true, audioOffline: 'wait', targetLang: 'RU' };
  const queue = new Queue({ state, nextId: () => String(state.seq++) });
  const worker = new Worker({
    queue, state, settings: { getLanguageProfile: () => profile, getQueueSettings: () => ({ backendCheckSeconds: 60 }) },
    pool: { resolve: async () => ({ ok: true, backend: {}, client: {} }) },
  });
  t.after(() => worker.stopAll());
  const add = id => queue.enqueueTranslate({ titleId: id, filePath: '/' + id, trackId: 'en' }).job;
  const log = [];
  let active = 0, peak = 0;
  const stage = (name, fn) => async job => {
    log.push(name + job.titleId);
    peak = Math.max(peak, ++active);
    worker.kick();
    try {
      await tick();
      return await fn(job);
    } finally { active--; }
  };
  worker.prepareSpeakers = stage('v', job => {
    job.preparedTrack = job.trackId;
    job.audioMap = { trackId: job.trackId };
    return { nextStep: 'speech' };
  });
  worker.prepareSpeech = stage('s', job => {
    worker.speech.set(job, { trackId: job.trackId });
    return { nextStep: 'translation' };
  });
  worker.runTranslateJob = stage('t', () => ({}));
  worker.runContextJob = stage('c', () => ({}));
  worker.runVerifyJob = stage('check', () => ({}));
  async function drain() {
    await worker.pump();
    for (let n = 0; n < 500 && (state.queue.length || worker.runningJobs.size); n++) await tick();
    assert.equal(state.queue.length, 0, log.join(' '));
    assert.equal(peak, 1);
    return log.join(' ');
  }
  return { profile, state, worker, queue, add, drain, log };
}

test('one episode starts immediately, two run in passes, text-only preserves FIFO', async t => {
  const { add, drain, profile } = setup(t);
  add('A');
  assert.equal(await drain(), 'vA sA tA');
  add('B'); add('C');
  assert.equal(await drain(), 'vA sA tA vB vC sB sC tB tC');
  profile.audioSpeakers = profile.japaneseSpeech = false;
  add('D'); add('E');
  assert.match(await drain(), /tC tD tE$/);
});

test('managed group releases the GPU before the first translation', async t => {
  const { add, worker, drain, log } = setup(t);
  add('A'); add('B');
  const prep = worker.prepareSpeech;
  worker.settings.getAudioConnection = () => ({ url: 'test' });
  worker.prepareSpeech = async job => {
    worker.speechGroup ??= { members: new Set(worker.audioGroup), owner: job, url: 'test',
      release: async () => log.push('restore') };
    return prep(job);
  };
  assert.equal(await drain(), 'vA vB sA sB restore tA tB');
});

for (const recovery of ['retry', 'changed', 'expired']) {
  test('lost speech release response: ' + recovery, async t => {
    const { worker, add, drain, log } = setup(t);
    const owner = add('A');
    let url = 'original';
    worker.settings.getAudioConnection = () => ({ url });
    const group = worker.speechGroup = { owner, url, members: new Set(), release: async () => {
      log.push('release');
      if (!group.failed) throw new Error('Disconnected');
    } };
    await worker.pump();
    assert.deepEqual(log, ['release']);
    assert.ok(worker.retryTimer);
    if (recovery === 'changed') url = 'replacement';
    if (recovery === 'expired') group.deadline = Date.now() - 1;
    assert.equal(await drain(), recovery === 'retry' ? 'release release vA sA tA' : 'release vA sA tA');
    assert.equal(worker.speechGroup, null);
  });
}

test('bounded membership ignores arrivals, preserves FIFO and honors context blockers', async t => {
  const { add, drain, worker, queue } = setup(t);
  for (const id of 'ABCDE') add(id);
  queue.enqueueContext({ titleId: 'B' });
  queue.enqueueVerify({ titleId: 'X', filePath: '/X' });
  const voices = worker.prepareSpeakers;
  worker.prepareSpeakers = async job => {
    if (job.titleId === 'A') add('F');
    return voices(job);
  };
  assert.equal(await drain(), 'vA vB vC vD sA sB sC sD tA tC tD cB tB vE vF sE sF tE checkX tF');
});

test('a late arrival cannot extend even a partly filled group', async t => {
  const { add, worker, drain } = setup(t);
  add('A');
  const speech = worker.prepareSpeech;
  worker.prepareSpeech = async job => {
    if (job.titleId === 'A') add('B');
    return speech(job);
  };
  assert.equal(await drain(), 'vA sA tA vB sB tB');
});

test('prune, track change and failed speech stay local to their jobs', async t => {
  const { add, worker, drain, queue, state } = setup(t);
  add('A'); add('B'); add('C'); add('D');
  const speech = worker.prepareSpeech;
  worker.prepareSpeech = async job => {
    const result = await speech(job);
    if (job.titleId === 'A') {
      queue.removeForFile('/B', { reason: 'Target arrived' });
      queue.enqueueTranslate({ titleId: 'C', filePath: '/C', trackId: 'ja', manual: true });
      throw new Error('Invalid input');
    }
    return result;
  };
  assert.equal(await drain(), 'vA vB vC vD sA vC sC sD tC tD');
  assert.equal(state.history.find(j => j.titleId === 'A').state, 'failed');
  assert.equal(state.history.find(j => j.titleId === 'C').trackId, 'ja');
});

test('slow retries cannot monopolize a group or starve verification', async t => {
  const { add, worker, drain, queue } = setup(t);
  for (const id of 'ABCD') add(id);
  queue.enqueueVerify({ titleId: 'X', filePath: '/X' });
  add('E');
  const voices = worker.prepareSpeakers;
  const tried = new Set();
  worker.prepareSpeakers = async job => {
    if (job.titleId !== 'E' && !tried.has(job)) {
      tried.add(job);
      job.audioRetryAt = Date.now() - 1;
      return { nextStep: 'Retry' };
    }
    return voices(job);
  };
  assert.equal(await drain(), 'checkX vE vA vB vC sE sA sB sC tE tA tB tC vD sD tD');
});

test('restart recovers an interrupted member once and regroups with partially prepared work', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'group-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new StateStore({ path: path.join(dir, 'state.json') });
  const first = setup(t, store.state);
  const a = first.add('A');
  const b = first.add('B');
  a.preparedTrack = a.trackId;
  a.audioMap = { trackId: a.trackId };
  b.refreshAudio = true;
  first.queue.start(b);
  store.save();
  const { worker, drain, state } = setup(t, store.load());
  assert.ok(state.queue[1].recovery);
  assert.equal(state.queue[1].refreshAudio, true);
  let checks = 0;
  worker.recoverInterruptedJob = async job => {
    if (job.recovery) checks++;
    return false;
  };
  assert.equal(await drain(), 'vB sA sB tA tB');
  assert.equal(checks, 1);
});

test('removing a member during backend selection prevents dispatch', async t => {
  const { add, worker, queue, drain } = setup(t);
  const a = add('A');
  add('B');
  const resolve = worker.pool.resolve;
  worker.pool.resolve = async () => {
    queue.cancel(a.id);
    return resolve();
  };
  assert.equal(await drain(), 'vA vB sA sB tB');
  assert.equal(a.state, 'cancelled');
});

test('replaced media invalidates voice-only preparation before translation', async t => {
  const { add, state, worker, profile } = setup(t);
  profile.japaneseSpeech = false;
  const job = add('A');
  job.audioMap = { trackId: job.trackId, mediaKey: 'original', index: 2 };
  job.speakerMap = { rows: {} };
  state.titles.A = { kind: 'movie', files: { a: { path: job.filePath, exists: true,
    tracks: [{ id: job.trackId, translatable: true }] } } };
  worker.recheckFileOutput = async () => ({ present: false });
  worker.settings.getOutputSettings = () => ({});
  worker.settings.getAudioConnection = () => ({ url: 'http://example.invalid' });
  worker.audioCache = { key: async () => 'replacement' };
  const result = await Worker.prototype.runTranslateJob.call(worker, job,
    { backend: {}, client: {} }, new AbortController());
  assert.match(result.nextStep, /Audio changed/);
  assert.equal(job.audioMap, undefined);
  assert.equal(job.speakerMap, undefined);
});

test('one lease spans voice and speech misses, even for one episode or a cached final stage', async t => {
  for (const count of [1, 2]) {
    for (const misses of ['v', 's', 'vs', '']) {
      const { worker, add, drain, log } = setup(t);
      worker.settings.getAudioConnection = () => ({ url: 'service' });
      const ids = new Set();
      for (const [stage, method] of [['v', 'prepareSpeakers'], ['s', 'prepareSpeech']]) {
        const original = worker[method];
        worker[method] = async job => {
          const group = worker.groupFor(job, 'service');
          ids.add(group.id);
          if (misses.includes(stage)) group.release = async () => log.push('release');
          return original(job);
        };
      }
      add('A');
      if (count === 2) add('B');
      await drain();
      assert.equal(ids.size, 1);
      assert.equal(log.filter(x => x === 'release').length, misses ? 1 : 0);
      if (misses) assert.equal(log.indexOf('release'), log.indexOf('tA') - 1);
    }
  }
});

test('an explicit recovery response blocks translation even after the lost-reply deadline', async t => {
  const { worker, add, drain, log } = setup(t);
  const owner = add('A');
  worker.settings.getAudioConnection = () => ({ url: 'service' });
  let pending = true;
  const group = worker.speechGroup = { owner, url: 'service', members: new Set(), release: async () => {
    log.push('release');
    if (pending) throw Object.assign(new Error('restore pending'), { pending });
  } };
  await worker.pump();
  group.deadline = 0;
  await worker.pump();
  assert.deepEqual(log, ['release', 'release']);
  pending = false;
  assert.equal(await drain(), 'release release release vA sA tA');
});

test('restart releases an interrupted audio lease before text even with no remaining members', async t => {
  const http = require('node:http');
  const { joinGroup } = require('../src/core/audio-service');
  const original = setup(t);
  const owner = original.add('A');
  original.worker.audioGroup.add(owner);
  const calls = [];
  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer current');
    calls.push(req.method + ' ' + req.url);
    res.end(JSON.stringify({ released: true }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const group = original.worker.groupFor(owner, url);
  joinGroup(group, {}, { Authorization: 'Bearer old' }, url);
  const saved = JSON.stringify(original.state.audioReservation);
  assert.doesNotMatch(saved, /Bearer|old|127\.0\.0/);
  const restarted = setup(t, structuredClone(original.state));
  restarted.worker.settings.getAudioConnection = () => ({ url, token: 'current' });
  restarted.profile.japaneseSpeech = restarted.profile.audioSpeakers = false;
  assert.equal(await restarted.drain(), 'tA');
  assert.deepEqual(calls, ['DELETE /v1/groups/' + group.id]);
  assert.equal(restarted.state.audioReservation, undefined);
});

test('restart never mistakes the original mismatched subtitle for a completed repair', async t => {
  const { state, worker, add } = setup(t);
  const job = add('A');
  Object.assign(job, { replaceMismatch: true, recovery: {}, refreshAudio: true });
  state.titles.A = { files: { a: { path: job.filePath, exists: true } } };
  worker.recheckFileOutput = async () => ({ present: true });
  assert.equal(await worker.recoverInterruptedJob(job), false);
  assert.equal(job.refreshAudio, true);
  assert.equal(state.queue.length, 1);
});

test('switching tracks drops the previous language override and conflicting replacement modes cannot merge', t => {
  const { queue, add } = setup(t);
  const job = add('A');
  Object.assign(job, { sourceLangOverride: 'EN', replaceMismatch: true });
  const params = { titleId: 'A', filePath: '/A', trackId: 'other' };
  assert.throws(() => queue.enqueueTranslate({ ...params, replaceTarget: true }), { statusCode: 409 });
  queue.enqueueTranslate({ ...params, replaceMismatch: true });
  assert.equal(job.sourceLangOverride, null);
});

test('edited subtitle cues invalidate prepared voice matches, speech and character hints', async t => {
  const { state, worker, add } = setup(t);
  const job = add('A');
  const track = { id: job.trackId, translatable: true, audioStreams: [{ index: 0, code: 'EN' }] };
  state.titles.A = { kind: 'movie', files: { a: { path: job.filePath, exists: true, tracks: [track] } } };
  worker.recheckFileOutput = async () => ({ present: false });
  worker.settings.getOutputSettings = () => ({});
  worker.loader = { loadTrack: async () => ({ subtitle: { events: [{ start: 0, end: 500000, lines: ['Edited'] }] } }) };
  job.audioMap = { trackId: track.id, index: 0, key: 'old' };
  job.speakerMap = { rows: {} };
  worker.speech.set(job, { ...job.audioMap });
  const result = await Worker.prototype.runTranslateJob.call(worker, job, { backend: {}, client: {} }, new AbortController());
  assert.match(result.nextStep, /Checking analysis/);
  assert.equal(job.audioMap, undefined);
  assert.equal(job.speakerMap, undefined);
  assert.equal(worker.speech.has(job), false);
});

test('cancelling or pruning prepared jobs releases voice maps and live subtitle text', t => {
  const { queue, add, state } = setup(t);
  const jobs = [add('A'), add('B')];
  for (const job of jobs) {
    job.audioMap = job.speakerMap = { rows: {} };
    job.progress.live = { active: { lines: ['temporary'] } };
  }
  queue.cancel(jobs[0].id);
  queue.removeForFile(jobs[1].filePath);
  assert.equal(state.history.length, 2);
  for (const job of state.history) {
    assert.equal(job.audioMap, undefined);
    assert.equal(job.speakerMap, undefined);
    assert.equal(job.progress.live, null);
  }
});

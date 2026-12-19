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
      return reply({ operations:['transcribe'], speech:{ language:'ja', revision:REVISION } });
    }
    if (req.method === 'POST') {
      uploads++;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const size = Number(req.headers['x-options-bytes']);
      assert.equal(JSON.parse(bytes.subarray(0, size)).language, 'ja');
      assert.equal(bytes.subarray(size, size + 4).toString(), 'fLaC');
      id = req.headers['x-task-id'];
      return reply({ id });
    }
    if (req.method === 'DELETE') { deletes++; return reply({}); }
    const result = { id, operation:'transcribe', state:'finished' };
    if (mode === 'abort') return reply({ ...result, state:'running' });
    if (mode === 'changed') await fs.appendFile(video, 'changed');
    const row = { start:0, end:900, text:'日本語', private:'excluded' };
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
  mode = 'changed';
  await assert.rejects(transcribe(options), /Media changed/);
  mode = 'abort';
  await assert.rejects(transcribe({...options,progress:stage => {
    if (stage === 'Transcribing Japanese') controller.abort();
  }}), /abort/i);
  assert.equal(deletes, 1);
  assert.equal(await cache.clear(video), 0);
});

'use strict';

const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

async function request(endpoint, headers, signal, init = {}) {
  const response = await fetch(endpoint, { redirect: 'error', headers, signal, ...init });
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 5000000) throw new Error('Speech response too large');
    chunks.push(chunk);
  }
  if (!response.ok) throw Object.assign(new Error('Speech service HTTP ' + response.status),
    { pending: [409, 503].includes(response.status) });
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw new Error('Invalid speech service response'); }
}

// Register cleanup before uploading. The task can start even if its reply is lost.
function joinGroup(group, headers, auth, url) {
  headers['X-Speech-Group'] = group.id;
  group.register?.();
  group.release = () => releaseGroup(group.id, auth, url);
}

async function releaseGroup(id, auth, url) {
  const reply = await request(new URL('/v1/groups/' + id, url), auth,
    AbortSignal.timeout(140000), { method: 'DELETE' });
  if (reply?.released !== true) throw new Error('Speech group release unconfirmed');
  return reply;
}

async function groupedVoices({ group, url, headers, body, signal, progress }) {
  const id = randomUUID();
  const auth = { Authorization: headers.Authorization };
  const endpoint = new URL('/v1/tasks/' + id, url);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(7200000)]);
  const stages = new Set(['Checking PolyStrata and freeing GPU memory', 'Loading voice model',
    'Detecting speech', 'Counting speakers', 'Comparing voices', 'Finalizing timeline',
    'Releasing audio and restoring PolyStrata']);
  headers['X-Task-Id'] = id;
  joinGroup(group, headers, auth, url);
  try {
    const reply = await request(new URL('/v1/tasks', url), headers, deadline, { method: 'POST', body });
    if (reply.id !== id) throw new Error('Unexpected voice task');
    for (;;) {
      const row = await request(endpoint, auth, AbortSignal.any([deadline, AbortSignal.timeout(30000)]));
      if (row.id !== id || row.operation !== 'diarize') throw new Error('Unexpected voice result');
      if (row.state === 'finished') return row.turns;
      if (row.state !== 'running') {
        throw Object.assign(new Error(row.error === 'insufficient_memory' ? 'Insufficient voice model memory'
          : row.error === 'polystrata_busy' ? 'PolyStrata is busy' : 'Voice analysis failed'),
        { permanent: row.error === 'invalid_audio' });
      }
      if (stages.has(row.stage)) progress(row.stage, row.percent);
      await delay(1000, undefined, { signal: deadline });
    }
  } catch (error) {
    await request(endpoint, auth, AbortSignal.timeout(5000), { method: 'DELETE' }).catch(() => {});
    error.audioOffline = !error.permanent;
    throw error;
  }
}

module.exports = { request, joinGroup, groupedVoices, releaseGroup };

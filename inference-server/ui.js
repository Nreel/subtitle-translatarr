'use strict';
const el = id => document.getElementById(id);
const put = (id, text) => { el(id).textContent = text; };
const show = (id, visible) => { el(id).hidden = !visible; };
let csrf, active, timer, generation = 0;
const advice = {
  polystrata_busy: 'PolyStrata is busy. Retry when other requests finish.',
  polystrata_unavailable: 'Check the local PolyStrata port and model name.',
  restore_pending: 'Check PolyStrata and restart the companion to retry recovery.',
  unsupported_speech_model: 'Use Qwen3-ASR or multilingual Whisper Tiny. Check the model directory and restart.',
  missing_model: 'Install Community-1 in the model folder and restart.',
  missing_runtime: 'Install the Python audio packages and restart.',
  model_load_failed: 'Check the model files and Python versions, then restart.',
  device_unavailable: 'Check GPU support or restart in CPU mode.',
  insufficient_memory: 'Free memory or restart in CPU mode, then retry.',
  invalid_audio: 'Check the input. Use mono FLAC at 16 kHz.',
  analysis_failed: 'Check the model installation and retry.',
};
function navigate() {
  const tab = [...document.querySelectorAll('nav a')].find(a => a.hash === location.hash)
    || document.querySelector('nav a');
  for (const link of document.querySelectorAll('nav a')) {
    if (link === tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
    show(link.hash.slice(1), link === tab);
  }
}
window.onhashchange = navigate;
navigate();

function activity(id, rows) {
  const list = el(id);
  list.replaceChildren();
  if (!rows.length) list.textContent = 'No requests yet.';
  for (const row of rows) {
    const item = document.createElement('div');
    item.className = 'row ' + row.state;
    const time = document.createElement('time');
    time.textContent = new Date(row.at * 1000).toLocaleTimeString();
    const stage = document.createElement('b');
    stage.textContent = row.error ? (advice[row.error] || 'Analysis failed. Retry in subtitle-translatarr.') : row.stage;
    const label = document.createElement('span');
    label.textContent = row.label;
    item.append(time, stage, label);
    list.append(item);
  }
}

function render(data) {
  const {service:s, history} = data;
  put('speech-details', s.speech && !s.speech.error
    ? 'Revision ' + s.speech.revision + ' · ' + s.speech.languages.join(', ') +
      (s.speech.vocabulary ? ' · Vocabulary hints supported' : ' · No vocabulary hints') : '');
  put('speech-model', s.speech?.model || 'Speech recognition');
  put('speech', !s.speech ? 'Not configured'
    : s.speech.error === 'missing_model' && !s.error ? 'Check the speech model folder and restart.'
    : s.speech.error ? advice[s.speech.error] || 'Unavailable'
    : s.speech.loaded ? 'Loaded' : 'Ready to load on request');
  put('switching', s.switching || 'Automatic switching off');
  const modes = { saving: 'Memory saving', performance: 'Performance', automatic: 'Automatic', external: 'External' };
  const locked = !s.modeEditable || !!data.active || s.reserved || s.recoveryPending;
  if (el('mode').dataset.saved !== s.memoryMode) {
    el('mode').value = s.memoryMode;
    el('mode').dataset.saved = s.memoryMode;
  }
  el('mode').disabled = el('save-mode').disabled = locked;
  const decision = modes[s.memoryMode] + ' · ' + modes[s.effectiveMode] + ' in use. ' + s.modeReason;
  put('decision', decision + ' ' + (s.switching || 'Translator control off.'));
  put('mode-status', 'Saved mode: ' + modes[s.memoryMode] + '. ' + (s.switching || 'Translator control off.'));
  put('mode-hint', !s.modeEditable ? 'Set at startup. Remove the launch override to edit here.'
    : locked ? 'Wait for analysis and recovery to finish before changing modes.'
    : 'Saving releases idle audio models. They reload on demand.');
  csrf = data.csrf;
  active = data.active;
  put('online', s.recoveryPending ? 'Recovery pending' : !s.error ? '● Online' : 'Model unavailable');
  put('loaded', s.error ? 'Needs attention' : s.loaded ? 'Loaded' : 'Ready to load');
  put('device', s.device === 'cuda' ? 'GPU · CUDA' : 'CPU');
  const gib = bytes => (bytes / 2 ** 30).toFixed(1);
  put('memory', s.memory ? gib(s.memory.free) + ' of ' + gib(s.memory.total) + ' GiB free'
    : s.device === 'cpu' ? 'Uses system memory' : 'GPU memory unavailable');
  put('elapsed', active ? Math.floor(active.elapsed / 60) + ':' + String(active.elapsed % 60).padStart(2,'0') : '—');
  put('label', active?.label || 'SPEAKER IDENTIFICATION');
  put('stage', active?.stage || (s.recoveryPending ? 'Waiting for PolyStrata recovery' : s.error ? 'Check model setup' : s.reserved ? 'Waiting for the next audio request' : 'Ready for audio'));
  const bar = document.querySelector('progress');
  bar.hidden = !active;
  if (active?.percent == null) bar.removeAttribute('value');
  else bar.value = active.percent;
  put('detail', active ? (active.percent == null ? 'Waiting for the next update…' : active.percent + '% of this stage')
    : advice[s.error] || 'Listening for requests from subtitle-translatarr.');
  show('cancel', active?.state === 'running');
  el('cancel').disabled = false;
  put('version', s.engine ? 'pyannote.audio ' + s.engine : 'Engine unavailable');
  put('help', advice[s.error] || (s.loaded ? 'Loaded and available for requests.' : 'Ready to load on request.'));
  put('limits', 'Up to ' + s.uploadBytes / 2 ** 20 + ' MiB or four hours per upload. One analysis at a time. The API keeps the last '
    + s.maxResults + ' task results for up to ' + s.retentionSeconds / 60 + ' minutes.');
  activity('recent', history.slice(0,3));
  activity('events', history);
}

function signedIn(ok) {
  show('console', ok);
  show('logout', ok);
  show('login', !ok);
  if (!ok) {
    csrf = active = null;
    put('online', 'Private console');
  }
}

async function request(path = 'status', method = 'GET', body) {
  const current = ++generation;
  clearTimeout(timer);
  show('notice', false);
  try {
    const res = await fetch('/admin/' + path, { method, body, signal: AbortSignal.timeout(8000),
      headers: {'X-Inference-UI':'1', 'X-CSRF': csrf || ''} });
    if (current !== generation) return;
    if (res.status === 401 || (res.ok && path === 'logout')) {
      signedIn(false);
      if (path === 'login') throw Error('Check your dashboard password.');
      return;
    }
    if (!res.ok) throw Error(res.status === 429 ? 'Wait one minute and try again.' : 'Request failed. Refresh and try again.');
    if (path !== 'status') return request();
    const data = await res.json();
    if (current !== generation) return;
    render(data);
    signedIn(true);
  } catch (error) {
    if (current !== generation) return;
    const offline = error instanceof TypeError || error.name === 'TimeoutError';
    put('notice', offline ? 'Connection lost. Reconnecting…' : error.message);
    show('notice', true);
    if (offline) put('online', 'Offline');
    el('cancel').disabled = true;
    if (path === 'login' && !offline) return;
  }
  timer = setTimeout(() => request(), Number(el('interval').value) * 1000);
}
el('login').onsubmit = event => {
  event.preventDefault();
  request('login','POST',el('password').value);
  el('password').value = '';
};
el('save-mode').onclick = () => request('memory', 'POST', el('mode').value);
el('logout').onclick = () => request('logout','POST');
el('cancel').onclick = () => {
  if (active && confirm('Stop this analysis? The subtitle app may continue without voice timings.')) {
    el('cancel').disabled = true;
    request('tasks/' + active.id, 'DELETE');
  }
};
el('interval').value = localStorage.getItem('interval') || '2';
el('interval').onchange = () => {
  localStorage.setItem('interval', el('interval').value);
  request();
};
request();

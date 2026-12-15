// Application bootstrap: login/logout, header, banners, hash routing, polling.

import { state } from './store.js';
import { api, setUnauthorizedHandler } from './api.js';
import { h, clear, formatDate, toast } from './dom.js';
import { renderTitlesView } from './views/titles.js';
import { renderTitleDetailView, refreshDetail } from './views/title.js';
import { renderQueueView } from './views/queue.js';
import { renderSettingsView, resetSettingsState } from './views/settings.js';

const headerEl = document.getElementById('app-header');
const bannersEl = document.getElementById('banners');
const viewEl = document.getElementById('view');
const backendStatusEl = document.getElementById('backend-status');
let backendStatusMeta = null;
let backendStatusLabelEl = null;
let backendStatusTooltipBase = '';
const currentUserEl = document.getElementById('current-user');
const logoutBtn = document.getElementById('logout-btn');
const queueBadgeEl = document.getElementById('nav-queue-badge');
const navLinks = Array.from(document.querySelectorAll('.main-nav a[data-route]'));
const statusbarEl = document.getElementById('statusbar');
const statusbarRowsEl = document.getElementById('statusbar-rows');
let statusbarRowRefs = new Map();
let statusbarRowsSig = null;

// -----------------------------------------------------------------------------
// Login, logout, session
// -----------------------------------------------------------------------------

function clearSessionState() {
  state.authenticated = false;
  state.overview = null;
  state.overviewInFlight = null;
  state.activeView = null;
  state.lastHeaderSig = null;
  state.lastBannerSig = null;
  backendStatusMeta = null;
  backendStatusLabelEl = null;
  backendStatusTooltipBase = '';
  resetSettingsState();
  headerEl.hidden = true;
  clear(bannersEl);
  bannersEl.hidden = true;
  if (statusbarEl) {
    statusbarEl.hidden = true;
    statusbarEl.title = '';
  }
  if (statusbarRowsEl) clear(statusbarRowsEl);
  document.documentElement.style.removeProperty('--statusbar-height');
  statusbarRowRefs = new Map();
  statusbarRowsSig = null;
}

function showLogin(message) {
  clearSessionState();
  document.title = 'Sign in · Subtitle Translator';
  clear(viewEl);

  const errorEl = h('p', { class: 'form-error login-error', role: 'alert', hidden: !message }, message || '');
  const usernameInput = h('input', {
    type: 'text', id: 'login-username', name: 'username', class: 'input',
    autocomplete: 'username', required: true, autofocus: true,
  });
  const passwordInput = h('input', {
    type: 'password', id: 'login-password', name: 'password', class: 'input',
    autocomplete: 'current-password', required: true,
  });
  const submitBtn = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Sign in');

  const form = h('form', {
    class: 'form-section',
    onsubmit: async (event) => {
      event.preventDefault();
      const username = usernameInput.value.trim();
      const password = passwordInput.value;
      if (!username || !password) {
        errorEl.textContent = 'Enter your username and password.';
        errorEl.hidden = false;
        return;
      }
      errorEl.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in…';
      try {
        const result = await api('/api/login', {
          method: 'POST', body: { username, password }, ignore401: true,
        });
        onLoginSuccess(result && result.username ? result.username : username);
      } catch (err) {
        errorEl.textContent = err.status === 429
          ? (err.message || 'Too many login attempts. Please try again later.')
          : (err.message || 'Invalid username or password.');
        errorEl.hidden = false;
        passwordInput.value = '';
        passwordInput.focus();
        submitBtn.disabled = false;
        submitBtn.textContent = 'Sign in';
      }
    },
  },
  h('div', { class: 'field' }, h('label', { for: 'login-username' }, 'Username'), usernameInput),
  h('div', { class: 'field' }, h('label', { for: 'login-password' }, 'Password'), passwordInput),
  errorEl,
  submitBtn);

  viewEl.appendChild(h('div', { class: 'login-page' },
    h('section', { class: 'login-card', 'aria-label': 'Sign in' },
      h('div', { class: 'login-brand' },
        h('h1', null, 'Subtitle Translator'),
        h('p', null, 'Sign in to manage subtitle translation.')),
      form)));
  window.setTimeout(() => usernameInput.focus(), 0);
}

function updateUserLabel() {
  currentUserEl.textContent = state.username || '';
}

function onLoginSuccess(username) {
  state.authenticated = true;
  state.username = username || '';
  state.overview = null;
  state.activeView = null;
  state.lastHeaderSig = null;
  state.lastBannerSig = null;
  backendStatusMeta = null;
  backendStatusLabelEl = null;
  backendStatusTooltipBase = '';
  resetSettingsState();
  headerEl.hidden = false;
  updateUserLabel();
  if (location.hash !== '#/titles') location.hash = '#/titles';
  else renderRoute();
  refreshOverview();
}

async function handleLogout() {
  logoutBtn.disabled = true;
  try {
    await api('/api/logout', { method: 'POST', ignore401: true });
  } catch (err) {
    // The local session is cleared regardless of the network result.
  } finally {
    logoutBtn.disabled = false;
  }
  state.username = '';
  showLogin();
}

setUnauthorizedHandler(() => {
  if (state.authenticated) showLogin('Your session has expired. Please sign in again.');
});

// -----------------------------------------------------------------------------
// Header, banners, polling
// -----------------------------------------------------------------------------

function setNavActive(routeName) {
  for (const link of navLinks) {
    const route = link.getAttribute('data-route');
    const active = route === routeName || (route === 'titles' && routeName === 'title');
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

function updateQueueBadge(overview) {
  const active = (overview && overview.activeJobs) || [];
  const scanning = Boolean(overview && overview.libraryScan && overview.libraryScan.running);
  const count = active.filter((job) => job.state === 'queued' || job.state === 'running').length + (scanning ? 1 : 0);
  queueBadgeEl.textContent = String(count);
  queueBadgeEl.hidden = count === 0;
}

function formatRetryCountdown(targetMs, now = Date.now()) {
  const seconds = Math.max(0, Math.ceil((targetMs - now) / 1000));
  if (seconds <= 0) return 'now';
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
}

function backendSnapshot(overview) {
  const backends = (overview && overview.backends) || [];
  const enabled = backends.filter((b) => b.enabled !== false);
  return {
    enabled,
    healthy: enabled.some((b) => b.health && b.health.ok === true),
    failed: enabled.some((b) => b.health && b.health.ok === false),
    running: Boolean(overview && overview.worker && overview.worker.running),
    waiting: Boolean(overview && overview.worker && overview.worker.waitingForBackend),
    workerNextAt: Date.parse(overview?.worker?.nextRetryAt || ''),
    healthNextAt: Date.parse(overview?.backendHealthCheck?.nextCheckAt || ''),
  };
}

function waitingBackendSubtask(overview, now = Date.now()) {
  const target = Date.parse(overview?.worker?.nextRetryAt || '');
  if (Number.isFinite(target)) {
    const countdown = formatRetryCountdown(target, now);
    if (countdown === 'now') return 'No backend available — rechecking backend availability now…';
    return `No backend available — rechecking backend availability in ${countdown}`;
  }
  return 'No backend available — rechecking backend availability…';
}

function idleBackendStateText(overview, now = Date.now()) {
  const snap = backendSnapshot(overview);
  if (snap.enabled.length === 0) return 'No backend configured';
  const target = snap.healthNextAt;
  if (Number.isFinite(target)) {
    const countdown = formatRetryCountdown(target, now);
    if (countdown === 'now') return 'Scanning for backend now…';
    return `Scanning for backend in ${countdown}`;
  }
  return 'Scanning for backend…';
}

function idleBackendSubtask(overview, now = Date.now()) {
  const snap = backendSnapshot(overview);
  if (snap.enabled.length === 0) {
    return 'No translation backend configured. Add one in Settings → Backends.';
  }
  const target = snap.healthNextAt;
  let countdown = '';
  if (Number.isFinite(target)) countdown = formatRetryCountdown(target, now);
  if (snap.failed) {
    if (countdown === 'now') return 'No backend available — rechecking backend availability now…';
    if (countdown) return `No backend available — rechecking backend availability in ${countdown}`;
    return 'No backend available — rechecking backend availability…';
  }
  if (countdown === 'now') return 'Checking backend availability now…';
  if (countdown) return `Checking backend availability in ${countdown}…`;
  return 'Checking backend availability…';
}

function recheckLabel(targetMs, now = Date.now()) {
  if (!Number.isFinite(targetMs)) return { label: null, line: '' };
  const countdown = formatRetryCountdown(targetMs, now);
  if (countdown === 'now') {
    return { label: 'rechecking now…', line: 'Rechecking backend availability now…' };
  }
  return {
    label: `rechecking in ${countdown}`,
    line: `Rechecking backend availability in ${countdown}`,
  };
}

function refreshHeaderBackendStatusText() {
  if (!backendStatusMeta || !backendStatusLabelEl) return;
  const { mode, nextRetryAt, nextHealthAt } = backendStatusMeta;
  let label;
  let dynamicLine = '';
  if (mode === 'online') {
    label = 'Backend online';
  } else if (mode === 'none') {
    label = 'No enabled backends';
    dynamicLine = 'Add an OpenAI-compatible backend in Settings → Backends.';
  } else if (mode === 'waiting') {
    const recheck = recheckLabel(nextRetryAt);
    if (recheck.label) {
      label = `No backend — ${recheck.label}`;
      dynamicLine = recheck.line;
    } else {
      label = 'No backend — rechecking availability…';
      dynamicLine = 'Rechecking backend availability…';
    }
  } else if (mode === 'unavailable') {
    const recheck = recheckLabel(nextHealthAt);
    if (recheck.label) {
      label = `No backend — ${recheck.label}`;
      dynamicLine = recheck.line;
    } else {
      label = 'No backend available';
      dynamicLine = 'No backend is available; background checks will recheck automatically.';
    }
  } else {
    const recheck = recheckLabel(nextHealthAt);
    if (recheck.label) {
      label = `Checking backend — next check ${recheck.label.replace('rechecking ', '')}`;
      dynamicLine = recheck.line;
    } else {
      label = 'Checking backend…';
      dynamicLine = 'Checking backend availability…';
    }
  }
  backendStatusLabelEl.textContent = label;
  const warning = mode !== 'online';
  backendStatusEl.classList.toggle('is-warning', warning);
  const tooltip = [backendStatusTooltipBase, dynamicLine].filter(Boolean).join('\n') || label;
  backendStatusEl.title = tooltip;
  backendStatusEl.setAttribute('aria-label', `Backend status: ${label}${dynamicLine ? `. ${dynamicLine}.` : ''}`);
}

function updateHeaderStatus(overview) {
  const backends = (overview && overview.backends) || [];
  const waiting = Boolean(overview && overview.worker && overview.worker.waitingForBackend);
  const running = Boolean(overview && overview.worker && overview.worker.running);
  const enabled = backends.filter((b) => b.enabled);
  const snap = backendSnapshot(overview);

  let mode;
  if (enabled.length === 0) mode = 'none';
  else if (snap.healthy || running) mode = 'online';
  else if (waiting) mode = 'waiting';
  else if (snap.failed) mode = 'unavailable';
  else mode = 'checking';

  backendStatusMeta = {
    mode,
    waiting,
    nextRetryAt: Number.isFinite(snap.workerNextAt) ? snap.workerNextAt : null,
    nextHealthAt: Number.isFinite(snap.healthNextAt) ? snap.healthNextAt : null,
  };

  const sig = JSON.stringify({
    mode,
    waiting,
    backends: enabled.map((b) => ({
      id: b.id, name: b.name, ok: b.health ? b.health.ok : null,
      error: b.health ? b.health.error : null,
      cooldownUntil: b.health ? b.health.cooldownUntil : null,
    })),
  });
  if (sig === state.lastHeaderSig) {
    refreshHeaderBackendStatusText();
    return;
  }
  state.lastHeaderSig = sig;

  clear(backendStatusEl);
  const tooltipParts = [];
  if (enabled.length === 0) {
    backendStatusEl.appendChild(h('span', { class: 'status-dot unknown', 'aria-hidden': 'true' }));
  } else {
    for (const b of enabled) {
      const ok = b.health ? b.health.ok : null;
      let cls = 'unknown';
      let statusText = 'not checked yet';
      if (ok === true) { cls = 'ok'; statusText = 'healthy'; }
      else if (ok === false) {
        cls = waiting ? 'warn' : 'bad';
        statusText = b.health && b.health.error ? `unreachable (${b.health.error})` : 'unreachable';
      }
      if (b.health && b.health.cooldownUntil) statusText += `, cooling down until ${formatDate(b.health.cooldownUntil)}`;
      const name = b.name || b.id || 'Backend';
      tooltipParts.push(`${name}: ${statusText}`);
      backendStatusEl.appendChild(h('span', {
        class: `status-dot ${cls}`, title: `${name}: ${statusText}`,
        'aria-label': `${name}: ${statusText}`, role: 'img',
      }));
    }
  }
  backendStatusLabelEl = h('span', { class: 'backend-status-label' });
  backendStatusEl.appendChild(backendStatusLabelEl);
  backendStatusTooltipBase = tooltipParts.join('\n');
  refreshHeaderBackendStatusText();
}

function updateBanners(overview) {
  const items = [];
  if (overview && overview.worker && overview.worker.waitingForBackend) {
    const active = overview.activeJobs || [];
    const queued = active.filter((job) => job.state === 'queued').length;
    const nextCheck = overview.worker.nextRetryAt
      ? ` Next backend check: ${formatDate(overview.worker.nextRetryAt)}.`
      : '';
    items.push({
      type: 'warning',
      text: `No translation backend is available. ${queued} queued job(s) will start automatically when a backend comes online.${nextCheck}`,
    });
  }
  if (overview && overview.tools && overview.tools.ffmpeg === false) {
    items.push({
      type: 'warning',
      text: 'ffmpeg was not found. Subtitle extraction and media checks will fail until ffmpeg is installed in the container.',
    });
  }
  const sig = JSON.stringify(items);
  if (sig === state.lastBannerSig) return;
  state.lastBannerSig = sig;
  clear(bannersEl);
  if (items.length === 0) {
    bannersEl.hidden = true;
    return;
  }
  bannersEl.hidden = false;
  for (const item of items) {
    bannersEl.appendChild(h('div', { class: `banner banner-${item.type}`, role: 'status' }, item.text));
  }
}

function formatElapsed(startedAt) {
  if (!startedAt) return '';
  const started = new Date(startedAt).getTime();
  if (!Number.isFinite(started)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours > 0) return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function pickStatusBackend(overview, backendName) {
  const backends = (overview.backends || []).filter((b) => b.enabled !== false);
  if (backendName) {
    const named = backends.find((b) => b.name === backendName || b.id === backendName);
    if (named) return named;
  }
  return backends.find((b) => b.health && b.health.ok === true)
    || backends.find((b) => b.health && b.health.ok === false)
    || backends[0]
    || null;
}

function statusSubtaskText(progress) {
  const pmsg = String(progress.message || '').trim();
  const pphase = String(progress.phase || '').trim();
  if (pphase && pmsg && pmsg.toLowerCase() !== pphase.toLowerCase()) return `${pphase} · ${pmsg}`;
  return pmsg || pphase;
}

function buildStatusTasks(overview) {
  const active = overview.activeJobs || [];
  const runningJobs = active.filter((job) => job.state === 'running');
  const queued = active.filter((job) => job.state === 'queued').length;
  const scan = overview.libraryScan || { running: false, cancelling: false, done: 0, total: 0 };
  const scanRunning = Boolean(scan.running);
  const tasks = [];

  for (const job of runningJobs) {
    const progress = job.progress || {};
    const backend = pickStatusBackend(overview, progress.backendName);
    let percent = null;
    if (typeof progress.percent === 'number' && Number.isFinite(progress.percent)) {
      percent = Math.max(0, Math.min(100, progress.percent));
    }
    const metaBits = [];
    if (percent !== null) metaBits.push(`${Math.round(percent)}%`);
    const elapsed = formatElapsed(job.startedAt);
    if (elapsed) metaBits.push(elapsed);
    tasks.push({
      key: `job:${job.id}`,
      kind: 'running',
      dotClass: 'ok',
      stateText: job.type === 'context' ? 'Context' : 'Translation',
      stateRunning: true,
      taskText: `${job.titleName || 'Untitled'}${job.episodeLabel ? ` — ${job.episodeLabel}` : ''}`,
      modelText: backend ? `model ${backend.model || backend.name || 'auto'}` : '',
      subtaskText: statusSubtaskText(progress),
      meta: metaBits.join(' · '),
      showProgress: true,
      percent,
      indeterminate: percent === null,
      cancelJobId: job.id,
      title: [progress.message, job.trackLabel].filter(Boolean).join('\n'),
    });
  }

  if (scanRunning) {
    const scanTotal = Number.isFinite(scan.total) ? scan.total : 0;
    const scanDone = Number.isFinite(scan.done) ? scan.done : 0;
    const percent = scanTotal > 0 ? Math.floor((scanDone / scanTotal) * 100) : null;
    const cancelling = Boolean(scan.cancelling);
    tasks.push({
      key: 'scan',
      kind: 'scan',
      dotClass: 'warn',
      stateText: cancelling ? 'Cancelling' : 'Scanning',
      stateRunning: true,
      taskText: scanTotal > 0 ? `files ${scanDone}/${scanTotal}` : 'preparing scan',
      modelText: '',
      subtaskText: cancelling
        ? 'Stopping scan — finished files are saved; unfinished files stay unscanned'
        : 'Probing subtitle tracks and sidecar files',
      meta: percent !== null ? `${percent}%` : '',
      showProgress: true,
      percent,
      indeterminate: percent === null,
      cancelJobId: null,
      cancelScan: true,
      cancelling,
      title: '',
    });
  }

  if (overview.worker && overview.worker.waitingForBackend && runningJobs.length === 0) {
    const backend = pickStatusBackend(overview, null);
    tasks.push({
      key: 'waiting',
      kind: 'waiting',
      warning: true,
      dotClass: 'warn',
      stateText: 'Waiting for backend',
      stateRunning: false,
      taskText: `${queued} queued job${queued === 1 ? '' : 's'}`,
      modelText: backend ? `model ${backend.model || backend.name || 'auto'}` : '',
      subtaskText: waitingBackendSubtask(overview),
      meta: '',
      showProgress: false,
      percent: null,
      indeterminate: false,
      cancelJobId: null,
      title: overview.worker.lastError || '',
    });
  } else if (queued > 0 && runningJobs.length === 0 && !scanRunning) {
    const backend = pickStatusBackend(overview, null);
    tasks.push({
      key: 'queued',
      kind: 'queued',
      dotClass: 'unknown',
      stateText: 'Queued',
      stateRunning: false,
      taskText: `${queued} job${queued === 1 ? '' : 's'}`,
      modelText: backend ? `model ${backend.model || backend.name || 'auto'}` : '',
      subtaskText: 'Waiting for the worker (single LLM request at a time)',
      meta: '',
      showProgress: false,
      percent: null,
      indeterminate: false,
      cancelJobId: null,
      title: '',
    });
  }

  if (tasks.length === 0) {
    const titles = overview.titles || [];
    const totalFiles = titles.reduce((sum, title) => sum + (title.fileCount || 0), 0);
    const missing = titles.reduce((sum, title) => sum + (title.missingTargetCount || 0), 0);
    const backend = pickStatusBackend(overview, null);
    const snap = backendSnapshot(overview);
    const noBackend = snap.enabled.length === 0;
    const unavailable = !noBackend && !snap.healthy;
    let dotClass = 'ok';
    let stateText = 'idle';
    let subtaskText = '';
    if (noBackend || unavailable) {
      dotClass = 'warn';
      stateText = idleBackendStateText(overview);
      subtaskText = idleBackendSubtask(overview);
    }
    tasks.push({
      key: 'idle',
      kind: 'idle',
      warning: noBackend || unavailable,
      dotClass,
      stateText,
      stateRunning: false,
      taskText: `${titles.length} title${titles.length === 1 ? '' : 's'} · ${totalFiles} file${totalFiles === 1 ? '' : 's'}`
        + (missing > 0 ? ` · ${missing} need translation` : ''),
      modelText: backend ? `model ${backend.model || backend.name || 'auto'}` : '',
      subtaskText,
      meta: '',
      showProgress: false,
      percent: null,
      indeterminate: false,
      cancelJobId: null,
      title: snap.failed && backend && backend.health && backend.health.error
        ? `Last backend error: ${backend.health.error}`
        : '',
    });
  }

  if (queued > 0 && runningJobs.length > 0 && tasks[0]) {
    tasks[0].meta = [tasks[0].meta, `${queued} queued`].filter(Boolean).join(' · ');
  }
  return { tasks, queued };
}

function createStatusRow(task) {
  const dot = h('span', { class: `status-dot ${task.dotClass}`, 'aria-hidden': 'true' });
  const state = h('span', {
    class: `statusbar-state${task.stateRunning ? ' running' : ''}`,
  }, task.stateText);
  const taskTextEl = h('span', { class: 'statusbar-task' }, task.taskText);
  const modelEl = h('span', { class: 'statusbar-model' }, task.modelText);
  const subtaskEl = h('div', { class: 'statusbar-subtask' }, task.subtaskText);
  subtaskEl.hidden = !task.subtaskText;
  const progressWrap = h('div', { class: 'statusbar-progress' });
  const progressBar = h('div', { class: 'statusbar-progress-bar' });
  progressWrap.appendChild(progressBar);
  progressWrap.hidden = !task.showProgress;
  const metaEl = h('span', { class: 'statusbar-meta' }, task.meta);
  let cancelBtn = null;
  if (task.cancelJobId || task.cancelScan) {
    cancelBtn = h('button', {
      type: 'button',
      class: 'btn btn-sm btn-danger',
      disabled: Boolean(task.cancelling),
    }, task.cancelling ? 'Cancelling…' : 'Cancel');
    cancelBtn.addEventListener('click', async () => {
      if (cancelBtn.disabled) return;
      if (task.cancelScan) {
        await cancelScan(cancelBtn);
        return;
      }
      if (!task.cancelJobId) return;
      const parentJobId = task.cancelJobId;
      cancelBtn.disabled = true;
      cancelBtn.textContent = 'Cancelling…';
      await cancelJob(parentJobId, cancelBtn);
      if (cancelBtn.isConnected) {
        cancelBtn.disabled = false;
        cancelBtn.textContent = 'Cancel';
      }
    });
  }
  const row = h('div', { class: 'statusbar-row' },
    dot,
    h('div', { class: 'statusbar-main' },
      h('div', { class: 'statusbar-line' }, state, taskTextEl, modelEl),
      subtaskEl,
      progressWrap),
    metaEl,
    cancelBtn);
  return {
    row, dot, state, taskTextEl, modelEl, subtaskEl, progressWrap, progressBar, metaEl, cancelBtn,
  };
}

function updateStatusBarRow(refs, task) {
  refs.row.classList.toggle('is-warning', Boolean(task.warning));
  refs.dot.className = `status-dot ${task.dotClass}`;
  refs.state.textContent = task.stateText;
  refs.state.classList.toggle('running', Boolean(task.stateRunning));
  refs.taskTextEl.textContent = task.taskText;
  refs.taskTextEl.title = task.taskText;
  refs.modelEl.textContent = task.modelText;
  refs.modelEl.title = task.modelText;
  refs.subtaskEl.textContent = task.subtaskText;
  refs.subtaskEl.title = task.subtaskText;
  refs.subtaskEl.hidden = !task.subtaskText;
  refs.metaEl.textContent = task.meta;
  refs.progressWrap.hidden = !task.showProgress;
  refs.progressWrap.classList.toggle('indeterminate', Boolean(task.indeterminate));
  refs.progressBar.style.width = task.indeterminate ? '' : `${task.percent ?? 0}%`;
  if (refs.cancelBtn && task.cancelScan) {
    refs.cancelBtn.disabled = Boolean(task.cancelling);
    refs.cancelBtn.textContent = task.cancelling ? 'Cancelling…' : 'Cancel';
  }
  refs.row.title = task.title || '';
}

function updateStatusBar(overview) {
  if (!statusbarEl || !statusbarRowsEl) return;
  statusbarEl.hidden = false;
  const { tasks } = buildStatusTasks(overview);
  statusbarEl.classList.toggle('is-warning', tasks.some((task) => task.warning));
  const maxRows = 4;
  const visible = tasks.length > maxRows ? tasks.slice(0, maxRows - 1) : tasks;
  const overflow = tasks.length - visible.length;
  const sig = JSON.stringify(visible.map((task) => task.key)) + `|${overflow}`;
  if (sig !== statusbarRowsSig) {
    statusbarRowsSig = sig;
    clear(statusbarRowsEl);
    statusbarRowRefs = new Map();
    for (const task of visible) {
      const refs = createStatusRow(task);
      statusbarRowRefs.set(task.key, refs);
      statusbarRowsEl.appendChild(refs.row);
    }
    if (overflow > 0) {
      statusbarRowsEl.appendChild(h('div', { class: 'statusbar-more' }, `+${overflow} more running task${overflow === 1 ? '' : 's'}`));
    }
  }
  for (const task of visible) {
    const refs = statusbarRowRefs.get(task.key);
    if (refs) updateStatusBarRow(refs, task);
  }
  const height = Math.ceil(statusbarEl.getBoundingClientRect().height || 0);
  if (height > 0) {
    document.documentElement.style.setProperty('--statusbar-height', `${height}px`);
  }
}

function applyOverview() {
  const overview = state.overview;
  if (!overview) return;
  updateHeaderStatus(overview);
  updateBanners(overview);
  updateQueueBadge(overview);
  updateStatusBar(overview);
}

function updateLiveCountdowns() {
  if (!state.authenticated || !state.overview) return;
  refreshHeaderBackendStatusText();
  const overview = state.overview;
  if (overview.worker && overview.worker.waitingForBackend) {
    const refs = statusbarRowRefs.get('waiting');
    if (refs) {
      const text = waitingBackendSubtask(overview);
      refs.subtaskEl.textContent = text;
      refs.subtaskEl.title = overview.worker.lastError || text;
      refs.subtaskEl.hidden = !text;
    }
  }
  const idleRefs = statusbarRowRefs.get('idle');
  if (idleRefs) {
    const snap = backendSnapshot(overview);
    if (snap.enabled.length === 0 || !snap.healthy) {
      idleRefs.state.textContent = idleBackendStateText(overview);
      const text = idleBackendSubtask(overview);
      idleRefs.subtaskEl.textContent = text;
      idleRefs.subtaskEl.title = idleRefs.row.title || text;
      idleRefs.subtaskEl.hidden = !text;
    }
  }
}

async function refreshOverview() {
  if (!state.authenticated) return;
  if (state.overviewInFlight) return state.overviewInFlight;
  const inFlight = (async () => {
    try {
      const data = await api('/api/overview');
      if (!state.authenticated) return;
      state.overview = data;
      applyOverview();
      if (state.activeView && typeof state.activeView.onOverview === 'function') {
        state.activeView.onOverview(data);
      }
    } catch (err) {
      // Polling failures are transient; the next tick retries (401 is handled by api.js).
    } finally {
      if (state.overviewInFlight === inFlight) state.overviewInFlight = null;
    }
  })();
  state.overviewInFlight = inFlight;
  return inFlight;
}

function pollTick() {
  if (!state.authenticated || document.hidden) return;
  refreshOverview();
  if (state.activeView && state.activeView.type === 'title') refreshDetail();
}

function onVisibilityChange() {
  if (document.hidden || !state.authenticated) return;
  refreshOverview();
  if (state.activeView && state.activeView.type === 'title') refreshDetail();
}

// -----------------------------------------------------------------------------
// Routing
// -----------------------------------------------------------------------------

function parseRoute() {
  let raw = location.hash.replace(/^#\/?/, '');
  const queryIndex = raw.indexOf('?');
  if (queryIndex >= 0) raw = raw.slice(0, queryIndex);
  const parts = raw.split('/').filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch (err) { return part; }
  });
  if (parts.length === 0) return { name: 'titles' };
  if (parts[0] === 'titles') return parts[1] ? { name: 'title', id: parts[1] } : { name: 'titles' };
  if (parts[0] === 'queue') return { name: 'queue' };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'titles' };
}

function renderRoute() {
  if (!state.authenticated) return;
  const route = parseRoute();
  state.route = route;
  state.activeView = null;
  setNavActive(route.name);
  if (route.name === 'title') renderTitleDetailView(ctx, route.id);
  else if (route.name === 'queue') renderQueueView(ctx);
  else if (route.name === 'settings') renderSettingsView();
  else renderTitlesView(ctx);
}

async function cancelJob(jobId, button) {
  if (!jobId) return;
  if (button) { button.disabled = true; button.textContent = 'Cancelling…'; }
  try {
    await api(`/api/queue/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
    toast('Job cancelled', 'success');
    await Promise.allSettled([refreshOverview(), refreshDetail(true)]);
  } catch (err) {
    toast(err.message, 'error');
    if (button) { button.disabled = false; button.textContent = 'Cancel'; }
  }
}

async function cancelScan(button) {
  if (button) { button.disabled = true; button.textContent = 'Cancelling…'; }
  try {
    const result = await api('/api/library/scan/cancel', { method: 'POST', body: {} });
    if (result && result.cancelling) {
      toast(result.started ? 'Scan cancelled — unfinished files stay unscanned' : 'Scan is already cancelling', result.started ? 'success' : 'info');
    } else {
      toast('Scan is not running', 'info');
    }
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'error');
    if (button && button.isConnected) { button.disabled = false; button.textContent = 'Cancel'; }
  }
}

const ctx = {
  refreshOverview,
  refreshDetail: (force) => refreshDetail(force),
  cancelJob,
  cancelScan,
};

// -----------------------------------------------------------------------------
// Boot
// -----------------------------------------------------------------------------

logoutBtn.addEventListener('click', handleLogout);
window.addEventListener('hashchange', () => {
  if (state.authenticated) renderRoute();
});
document.addEventListener('visibilitychange', onVisibilityChange);
window.setInterval(pollTick, 1500);
window.setInterval(updateLiveCountdowns, 1000);

async function boot() {
  try {
    const me = await api('/api/me', { ignore401: true });
    state.authenticated = true;
    state.username = me && me.username ? me.username : '';
    headerEl.hidden = false;
    updateUserLabel();
    if (!location.hash || location.hash === '#' || location.hash === '#/') {
      history.replaceState(null, '', '#/titles');
    }
    renderRoute();
    refreshOverview();
  } catch (err) {
    showLogin();
  }
}

boot();

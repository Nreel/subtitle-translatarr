// Application bootstrap: login/logout, header, banners, hash routing, polling.

import { audioStatus, audioRetry } from './audio-status.js';
import { state } from './store.js';
import { api, setUnauthorizedHandler } from './api.js';
import { h, clear, formatDate, toast } from './dom.js';
import { renderTitlesView } from './views/titles.js';
import { renderTitleDetailView, refreshDetail } from './views/title.js';
import { renderQueueView } from './views/queue.js';
import { renderSettingsView, resetSettingsState } from './views/settings.js';
import { onNotice, showQueueNotice } from './notifications.js';

const headerEl = document.getElementById('app-header');
const bannersEl = document.getElementById('banners');
const viewEl = document.getElementById('view');
const audioStatusEl = document.getElementById('audio-status');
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
// Wrapping can change either bar's height between overview polls.
const barSizes = new ResizeObserver(entries => {
  for (const { target } of entries) {
    const name = target === headerEl ? '--app-header-height' : '--statusbar-height';
    document.documentElement.style.setProperty(name, target.offsetHeight + 'px');
  }
});
barSizes.observe(headerEl);
barSizes.observe(statusbarEl);
let statusbarRowRefs = new Map();
let statusbarRowsSig = null;
const DEFAULT_NOTIFICATION_SECONDS = 10;
const MAX_ACTIVITY_NOTICES = 3;
const ARR_EVENT_SOURCES = new Set(['sonarr', 'radarr', 'bazarr']);
const KNOWN_EVENT_KINDS = new Set(['webhook', 'integration', 'scan', 'notification', 'notice', 'queue']);
let activityNotices = [];
let pendingActivityNotices = [];
let seenEventIds = new Set();
let eventsInitialized = false;
let localNoticeSequence = 0;
let lastOverviewError = null;

function resetActivityNotices() {
  activityNotices = [];
  pendingActivityNotices = [];
  seenEventIds = new Set();
  eventsInitialized = false;
  lastOverviewError = null;
}

function notificationDurationMs() {
  const raw = Number(state.overview && state.overview.statusBar
    && state.overview.statusBar.notificationSeconds);
  const seconds = Number.isFinite(raw) && raw > 0
    ? Math.max(1, Math.min(300, Math.round(raw)))
    : DEFAULT_NOTIFICATION_SECONDS;
  return seconds * 1000;
}

function promoteActivityNotices(now = Date.now()) {
  let changed = false;
  const active = activityNotices.filter((notice) => notice.expiresAt > now);
  if (active.length !== activityNotices.length) {
    activityNotices = active;
    changed = true;
  }
  while (pendingActivityNotices.length > 0 && activityNotices.length < MAX_ACTIVITY_NOTICES) {
    const next = pendingActivityNotices.shift();
    next.durationMs = notificationDurationMs();
    next.startedAt = now;
    next.expiresAt = now + next.durationMs;
    activityNotices.push(next);
    changed = true;
  }
  return changed;
}

function enqueueActivityNotices(notices) {
  if (!Array.isArray(notices) || notices.length === 0) return false;
  let added = false;
  // Overview events are newest first. Keep the latest success per job, but
  // always show errors even when a fallback succeeds in the same poll.
  const updatedJobs = new Set();
  for (const raw of notices) {
    if (!raw || typeof raw !== 'object') continue;
    const id = raw.id || `notice:local:${++localNoticeSequence}`;
    if (activityNotices.some((notice) => notice.id === id)
      || pendingActivityNotices.some((notice) => notice.id === id)) continue;
    if (eventKind(raw) === 'queue') {
      if (!showQueueNotice(raw)) continue;
      if (raw.jobId && raw.ok !== false && !raw.error) {
        if (updatedJobs.has(raw.jobId)) continue;
        updatedJobs.add(raw.jobId);
        const keep = (notice) => notice.jobId !== raw.jobId || notice.ok === false || notice.error;
        activityNotices = activityNotices.filter(keep);
        pendingActivityNotices = pendingActivityNotices.filter(keep);
      }
    }
    pendingActivityNotices.push({
      ...raw,
      id,
      durationMs: notificationDurationMs(),
      startedAt: null,
      expiresAt: null,
    });
    added = true;
  }
  if (added) promoteActivityNotices();
  return added;
}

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
  audioStatusEl.hidden = true;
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
  resetActivityNotices();
}

function showLogin(message) {
  clearSessionState();
  document.title = 'Sign in · subtitle-translatarr';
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
        h('h1', null, 'subtitle-translatarr'),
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
  resetActivityNotices();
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
  const scan = (overview && overview.libraryScan) || {};
  const scanning = Boolean(scan.running);
  const titleScans = Array.isArray(scan.titleScans)
    ? scan.titleScans
    : (Array.isArray(overview && overview.titleScans) ? overview.titleScans : []);
  const count = active.filter((job) => job.state === 'queued' || job.state === 'running').length
    + (scanning ? 1 : 0) + titleScans.length;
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

function refreshHeaderBackendStatusText() {
  if (!backendStatusMeta || !backendStatusLabelEl) return;
  const { mode } = backendStatusMeta;
  const label = mode === 'online' ? 'Backend online' : 'No backend currently available';
  let dynamicLine = '';
  if (mode === 'none') {
    dynamicLine = 'No translation backend configured. Add one in Settings → Backends.';
  } else if (mode !== 'online') {
    dynamicLine = 'No backend is available; background availability checks recheck automatically.';
  }
  backendStatusLabelEl.textContent = label;
  backendStatusEl.classList.remove('is-warning');
  const tooltip = [backendStatusTooltipBase, dynamicLine].filter(Boolean).join('\n') || label;
  backendStatusEl.title = tooltip;
  backendStatusEl.setAttribute('aria-label', `Backend status: ${label}${dynamicLine ? `. ${dynamicLine}.` : ''}`);
}

function updateAudioStatus(overview) {
  const status = audioStatus(overview);
  audioStatusEl.hidden = !status;
  if (!status) return;
  const health = overview.audioHealth;
  const details = [status.detail];
  if (health?.checkedAt) details.push('Last check: ' + formatDate(health.checkedAt));
  if (overview.audioHealthCheck?.automatic && health?.nextCheckAt) {
    details.push('Next check due: ' + formatDate(health.nextCheckAt));
  }
  audioStatusEl.title = details.join('\n');
  audioStatusEl.setAttribute('aria-label', [status.label, ...details].join(' '));
  audioStatusEl.firstElementChild.className = 'status-dot ' + status.dot;
  audioStatusEl.lastElementChild.textContent = status.label;
}

function updateHeaderStatus(overview) {
  updateAudioStatus(overview);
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

  backendStatusMeta = { mode };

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
        cls = mode === 'online' ? 'bad' : 'unknown';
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

function ingestOverviewEvents(overview) {
  const events = Array.isArray(overview.events) ? overview.events : [];
  if (!eventsInitialized) {
    const now = Date.now();
    const durationMs = notificationDurationMs();
    const recent = [];
    for (const event of events) {
      if (!event || !event.id) continue;
      seenEventIds.add(event.id);
      const at = Date.parse(event.at || '');
      if (Number.isFinite(at) && at <= now && now - at <= durationMs) recent.push(event);
    }
    eventsInitialized = true;
    if (recent.length > 0) enqueueActivityNotices(recent);
    return;
  }
  const fresh = [];
  for (const event of events) {
    if (!event || !event.id || seenEventIds.has(event.id)) continue;
    seenEventIds.add(event.id);
    fresh.push(event);
  }
  if (fresh.length > 0) enqueueActivityNotices(fresh);
  if (seenEventIds.size > 400) {
    const keep = new Set(events.map((event) => event && event.id).filter(Boolean));
    for (const id of Array.from(seenEventIds)) {
      if (!keep.has(id)) seenEventIds.delete(id);
    }
  }
}

function formatEventTime(value) {
  const ms = Date.parse(value || '');
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function statusBarShow(overview) {
  const source = overview && overview.statusBar && overview.statusBar.show;
  const show = source && typeof source === 'object' ? source : {};
  const flag = (key) => (show[key] === false ? false : true);
  return {
    jobs: flag('jobs'),
    scans: flag('scans'),
    status: flag('status'),
    webhooks: flag('webhooks'),
    integrations: flag('integrations'),
    queue: flag('queue'),
    notifications: flag('notifications'),
  };
}

function isArrEventSource(source) {
  return ARR_EVENT_SOURCES.has(source);
}

function eventKind(event) {
  const kind = typeof event.kind === 'string' ? event.kind.trim() : '';
  if (kind && KNOWN_EVENT_KINDS.has(kind)) return kind;
  if (isArrEventSource(event.source)) return 'webhook';
  if (!kind) return event.source === 'app' || event.source === 'library' ? 'notification' : 'queue';
  return 'queue';
}

function eventStatusCategory(kind, source) {
  if (kind === 'webhook') return 'webhooks';
  if (kind === 'integration') return 'integrations';
  if (kind === 'scan') return 'scans';
  if (kind === 'notification' || kind === 'notice') return 'notifications';
  if (isArrEventSource(source)) return 'webhooks';
  return 'queue';
}

function buildEventStatusTask(event) {
  const ok = event.ok !== false;
  const kind = eventKind(event);
  const isWebhook = kind === 'webhook';
  const isIntegration = kind === 'integration';
  const isNotification = kind === 'notification' || kind === 'notice';
  const isScan = kind === 'scan';
  const category = eventStatusCategory(kind, event.source);
  const sourceLabel = {
    sonarr: 'Sonarr', radarr: 'Radarr', bazarr: 'Bazarr', queue: 'Queue', app: 'App', library: 'Library',
  }[event.source] || event.source || 'Event';
  const countdown = Number.isFinite(event.expiresAt) && Number.isFinite(event.durationMs)
    ? { expiresAt: event.expiresAt, durationMs: event.durationMs }
    : null;
  const remainingSeconds = countdown
    ? Math.max(0, Math.ceil((countdown.expiresAt - Date.now()) / 1000))
    : null;
  const meta = [formatEventTime(event.at), remainingSeconds !== null ? `${remainingSeconds}s` : null]
    .filter(Boolean)
    .join(' · ');
  const timing = {
    meta,
    showProgress: Boolean(countdown),
    percent: null,
    indeterminate: false,
    countdown,
  };
  const href = event.target && event.target.href ? event.target.href : null;
  if (isNotification) {
    const variant = event.variant || (ok ? 'success' : 'error');
    const isError = !ok || variant === 'error';
    const stateText = isError ? 'Error' : (variant === 'success' ? 'Success' : 'Notice');
    return {
      key: `event:${event.id}`,
      kind: 'notification',
      category,
      dotClass: isError ? 'bad' : 'ok',
      warning: isError,
      stateText,
      stateRunning: false,
      taskText: event.summary || 'Notification',
      modelText: '',
      subtaskText: '',
      ...timing,
      cancelJobId: null,
      href,
      title: event.summary || '',
    };
  }
  if (isScan) {
    return {
      key: `event:${event.id}`,
      kind: 'scan',
      category,
      dotClass: ok ? 'ok' : 'bad',
      warning: !ok,
      stateText: 'Disk scan',
      stateRunning: false,
      taskText: `${sourceLabel} · ${event.eventType || 'Scan'}`,
      modelText: '',
      subtaskText: event.summary || '',
      ...timing,
      cancelJobId: null,
      href,
      title: event.summary || '',
    };
  }
  if (isWebhook || isIntegration) {
    return {
      key: `event:${event.id}`,
      kind: 'event',
      category,
      dotClass: ok ? 'ok' : 'bad',
      warning: !ok,
      stateText: isIntegration ? 'Integration' : 'Webhook',
      stateRunning: false,
      taskText: `${sourceLabel} · ${event.eventType || 'Event'}`,
      modelText: '',
      subtaskText: `${event.summary || (isIntegration ? 'Integration event' : 'Webhook received')}${!ok && event.error ? ` — ${event.error}` : ''}`,
      ...timing,
      cancelJobId: null,
      href,
      title: event.summary || '',
    };
  }
  const type = String(event.eventType || '').trim();
  const speakers = type.startsWith('speakers-') || type.startsWith('agreement-') || type.startsWith('address-');
  const languageConfirm = type.startsWith('language-confirm-');
  const languageCheck = type.startsWith('verify-');
  return {
    key: `event:${event.id}`,
    kind: 'event',
    category,
    dotClass: !ok
      ? 'bad'
      : speakers ? 'ok' : (languageCheck
        ? (type === 'verify-verified' ? 'ok' : 'warn')
        : (['done', 'queued', 'started', 'updated', 'requeued', 'language-confirm-started', 'language-confirm-done'].includes(type) ? 'ok' : 'warn')),
    warning: !ok,
    stateText: speakers ? 'Speakers' : languageCheck ? 'Language check' : (languageConfirm ? 'Language' : 'Queue'),
    stateRunning: false,
    taskText: event.summary || `Queue ${type || 'changed'}`,
    modelText: '',
    subtaskText: event.jobId ? `Event: ${type || 'changed'} · job ${event.jobId}` : `Event: ${type || 'changed'}`,
    ...timing,
    cancelJobId: null,
    href,
    title: event.error || event.summary || '',
  };
}

function buildStatusTasks(overview) {
  const active = overview.activeJobs || [];
  const runningJobs = active.filter((job) => job.state === 'running');
  const retry = audioRetry(overview);
  const queued = active.filter((job) => job.state === 'queued').length - (retry?.count || 0);
  const scan = overview.libraryScan || { running: false, cancelling: false, done: 0, total: 0 };
  const scanRunning = Boolean(scan.running);
  const recovery = overview.worker && overview.worker.recovery ? overview.worker.recovery : null;
  const recoveryPending = Number(overview.worker && overview.worker.recoveryPending) || 0;
  const recoveryJobRunning = Boolean(recovery && recovery.stage === 'redoing'
    && runningJobs.some((job) => job.id === recovery.jobId));
  const tasks = [];

  for (const job of runningJobs) {
    const progress = job.progress || {};
    const backend = pickStatusBackend(overview, progress.backendName);
    const redoingRecovery = Boolean(recovery && recovery.stage === 'redoing' && recovery.jobId === job.id);
    let percent = null;
    if (typeof progress.percent === 'number' && Number.isFinite(progress.percent)) {
      percent = Math.max(0, Math.min(100, progress.percent));
    }
    const metaBits = [];
    if (percent !== null) metaBits.push(`${Math.round(percent)}%`);
    const elapsed = formatElapsed(job.startedAt);
    if (elapsed) metaBits.push(elapsed);
    const progressText = statusSubtaskText(progress);
    tasks.push({
      key: `job:${job.id}`,
      kind: 'running',
      category: 'jobs',
      dotClass: redoingRecovery ? 'warn' : 'ok',
      warning: redoingRecovery,
      stateText: redoingRecovery
        ? 'Redoing'
        : (job.type === 'context' ? 'Context' : (job.type === 'verify' ? 'Language check' : 'Translation')),
      stateRunning: true,
      taskText: `${job.titleName || 'Untitled'}${job.episodeLabel ? ` — ${job.episodeLabel}` : ''}`,
      modelText: backend ? `model ${backend.model || backend.name || 'auto'}` : '',
      subtaskText: redoingRecovery
        ? `App restarted — rechecking last step and redoing interrupted job${progressText ? ` · ${progressText}` : ''}`
        : progressText,
      meta: metaBits.join(' · '),
      showProgress: true,
      percent,
      indeterminate: percent === null,
      cancelJobId: job.id,
      href: job.target && job.target.href ? job.target.href : null,
      title: [progress.message, job.trackLabel].filter(Boolean).join('\n'),
    });
  }

  let recoveryRowShown = false;
  if (!recoveryJobRunning && (recovery || recoveryPending > 0)) {
    const scope = recovery || {
      jobId: null, stage: 'checking', jobType: 'translate',
      titleName: '', episodeLabel: null,
      message: 'App restarted — rechecking the last completed step',
    };
    const label = [scope.titleName, scope.episodeLabel].filter(Boolean).join(' — ')
      || (scope.jobType === 'context' ? 'Context job' : (scope.jobType === 'verify' ? 'Language check job' : 'Translation job'));
    if (scope.stage === 'recovered') {
      tasks.push({
        key: 'recovery',
        kind: 'recovery',
        category: 'jobs',
        dotClass: 'ok',
        stateText: 'Recovered',
        stateRunning: false,
        taskText: label,
        modelText: '',
        subtaskText: scope.message || 'App restarted — last completed step verified',
        meta: '',
        showProgress: false,
        percent: null,
        indeterminate: false,
        cancelJobId: null,
        title: '',
      });
      recoveryRowShown = true;
    } else {
      const checking = scope.stage === 'checking';
      const waiting = Boolean(overview.worker && overview.worker.waitingForBackend);
      tasks.push({
        key: 'recovery',
        kind: 'recovery',
        category: 'jobs',
        warning: true,
        dotClass: 'warn',
        stateText: checking ? 'Recovering' : 'Redoing',
        stateRunning: true,
        taskText: label,
        modelText: '',
        subtaskText: scope.message || (checking
          ? 'App restarted — rechecking the last completed step'
          : 'App restarted — last step incomplete; redoing the job'),
        meta: waiting ? 'waiting for backend' : '',
        showProgress: checking,
        percent: null,
        indeterminate: true,
        cancelJobId: scope.jobId || null,
        title: '',
      });
      recoveryRowShown = true;
    }
  }

  if (scanRunning) {
    const scanTotal = Number.isFinite(scan.total) ? scan.total : 0;
    const scanDone = Number.isFinite(scan.done) ? scan.done : 0;
    const percent = scanTotal > 0 ? Math.floor((scanDone / scanTotal) * 100) : null;
    const cancelling = Boolean(scan.cancelling);
    const force = Boolean(scan.force);
    tasks.push({
      key: 'scan',
      kind: 'scan',
      category: 'scans',
      dotClass: 'warn',
      stateText: cancelling ? 'Cancelling' : (force ? 'Rescanning' : 'Scanning'),
      stateRunning: true,
      taskText: scanTotal > 0 ? `files ${scanDone}/${scanTotal}` : 'preparing scan',
      modelText: '',
      subtaskText: cancelling
        ? 'Stopping scan — finished files are saved; unfinished files stay unscanned'
        : (force
          ? 'Force rescan — probing subtitle tracks and sidecar files for all media files'
          : 'Probing subtitle tracks and sidecar files'),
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

  const titleScans = Array.isArray(scan.titleScans)
    ? scan.titleScans
    : (Array.isArray(overview.titleScans) ? overview.titleScans : []);
  for (const titleScan of titleScans) {
    if (!titleScan || titleScan.titleId == null) continue;
    const titleId = String(titleScan.titleId);
    const titleName = titleScan.titleName || 'Rescanning title';
    tasks.push({
      key: `title-scan:${titleId}`,
      kind: 'scan',
      category: 'scans',
      dotClass: 'warn',
      stateText: 'Scanning',
      stateRunning: true,
      taskText: titleName,
      modelText: '',
      subtaskText: 'Rescanning title files and probing subtitle tracks',
      meta: '',
      showProgress: true,
      percent: null,
      indeterminate: true,
      cancelJobId: null,
      href: `#/titles/${encodeURIComponent(titleId)}`,
      title: `Rescanning title files: ${titleName}`,
    });
  }

  if (retry) {
    const delay = formatRetryCountdown(retry.at);
    tasks.push({
      key: 'audio-waiting', kind: 'waiting', category: 'status', warning: true,
      dotClass: 'warn', stateText: 'Waiting for audio', stateRunning: false,
      taskText: retry.count + (retry.count === 1 ? ' queued job' : ' queued jobs'),
      subtaskText: delay === 'now' ? 'Audio retry due' : 'Retrying audio in ' + delay,
      modelText: '', meta: '', indeterminate: false, cancelJobId: null,
      showProgress: false, title: overview.audioHealth?.error || '',
    });
  }
  if ((!retry || queued > 0) && overview.worker && overview.worker.waitingForBackend && runningJobs.length === 0 && !recoveryRowShown) {
    const backend = pickStatusBackend(overview, null);
    tasks.push({
      key: 'waiting',
      kind: 'waiting',
      category: 'status',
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
  } else if (queued > 0 && runningJobs.length === 0 && !scanRunning && !recoveryRowShown) {
    const backend = pickStatusBackend(overview, null);
    tasks.push({
      key: 'queued',
      kind: 'queued',
      category: 'status',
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

  const now = Date.now();
  promoteActivityNotices(now);
  for (const event of activityNotices) {
    tasks.push(buildEventStatusTask(event));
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
    const audio = audioStatus(overview);
    if (audio && audio.dot !== 'ok') {
      dotClass = 'warn';
      const due = Date.parse(overview.audioHealth?.nextCheckAt || '');
      const countdown = audio.dot === 'bad' && Number.isFinite(due) ? formatRetryCountdown(due, now) : null;
      const detail = countdown ? (countdown === 'now' ? 'Audio check due' : 'Checking audio in ' + countdown) : audio.detail;
      if (noBackend || unavailable) subtaskText += ' ' + audio.label + '. ' + detail;
      else {
        stateText = audio.label;
        subtaskText = detail;
      }
    }
    tasks.push({
      key: 'idle',
      kind: 'idle',
      category: 'status',
      warning: dotClass === 'warn',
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
  const show = statusBarShow(overview);
  const visibleTasks = tasks.filter((task) => show[task.category] !== false);
  return { tasks: visibleTasks, queued };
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
  if (task.countdown) {
    progressWrap.classList.add('countdown');
    const remaining = Math.max(0, task.countdown.expiresAt - Date.now());
    const elapsed = Math.max(0, Math.min(task.countdown.durationMs, task.countdown.durationMs - remaining));
    progressBar.style.animationDuration = `${Math.max(1, Math.round(task.countdown.durationMs))}ms`;
    progressBar.style.animationDelay = `-${Math.round(elapsed)}ms`;
  }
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
  row.dataset.href = task.href || '';
  row.addEventListener('click', (event) => {
    const href = row.dataset.href;
    if (!href) return;
    if (event.target && typeof event.target.closest === 'function'
      && event.target.closest('button, a, input, select, textarea, label')) return;
    window.location.hash = href.startsWith('#') ? href : `#${href}`;
  });
  row.addEventListener('keydown', (event) => {
    if (event.target !== row) return;
    const href = row.dataset.href;
    if (!href) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    window.location.hash = href.startsWith('#') ? href : `#${href}`;
  });
  return {
    row, dot, state, taskTextEl, modelEl, subtaskEl, progressWrap, progressBar, metaEl, cancelBtn,
  };
}

function updateStatusBarRow(refs, task) {
  refs.row.classList.toggle('is-warning', Boolean(task.warning));
  refs.row.dataset.href = task.href || '';
  refs.row.classList.toggle('statusbar-link', Boolean(task.href));
  refs.row.tabIndex = task.href ? 0 : -1;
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
  if (task.countdown) {
    refs.progressWrap.classList.add('countdown');
    refs.progressWrap.classList.remove('indeterminate');
  } else {
    refs.progressWrap.classList.remove('countdown');
    refs.progressWrap.classList.toggle('indeterminate', Boolean(task.indeterminate));
    refs.progressBar.style.animationDuration = '';
    refs.progressBar.style.animationDelay = '';
    refs.progressBar.style.width = task.indeterminate ? '' : `${task.percent ?? 0}%`;
  }
  if (refs.cancelBtn && task.cancelScan) {
    refs.cancelBtn.disabled = Boolean(task.cancelling);
    refs.cancelBtn.textContent = task.cancelling ? 'Cancelling…' : 'Cancel';
  }
  refs.row.title = task.title || '';
}

function updateStatusBar(overview) {
  if (!statusbarEl || !statusbarRowsEl) return;
  const { tasks } = buildStatusTasks(overview);
  const visible = tasks;
  if (visible.length === 0) {
    statusbarEl.hidden = true;
    statusbarEl.classList.remove('is-warning');
    if (statusbarRowsSig !== null || statusbarRowRefs.size > 0) {
      statusbarRowsSig = null;
      clear(statusbarRowsEl);
      statusbarRowRefs = new Map();
    }
    document.documentElement.style.removeProperty('--statusbar-height');
    return;
  }
  statusbarEl.hidden = false;
  statusbarEl.classList.toggle('is-warning', visible.some((task) => task.warning));
  const sig = JSON.stringify(visible.map((task) => task.key));
  if (sig !== statusbarRowsSig) {
    statusbarRowsSig = sig;
    clear(statusbarRowsEl);
    statusbarRowRefs = new Map();
    for (const task of visible) {
      const refs = createStatusRow(task);
      statusbarRowRefs.set(task.key, refs);
      statusbarRowsEl.appendChild(refs.row);
    }
  }
  for (const task of visible) {
    const refs = statusbarRowRefs.get(task.key);
    if (refs) updateStatusBarRow(refs, task);
  }
}

function applyOverview() {
  const overview = state.overview;
  if (!overview) return;
  ingestOverviewEvents(overview);
  updateHeaderStatus(overview);
  updateBanners(overview);
  updateQueueBadge(overview);
  updateStatusBar(overview);
}

function updateLiveCountdowns() {
  if (!state.authenticated || !state.overview) return;
  // Rebuild/update rows so notification countdowns tick down, expire promptly,
  // promote queued notices, and backend retry/idle countdowns stay live.
  updateStatusBar(state.overview);
}

async function refreshOverview() {
  if (!state.authenticated) return;
  if (state.overviewInFlight) return state.overviewInFlight;
  const inFlight = (async () => {
    try {
      const data = await api('/api/overview');
      if (!state.authenticated) return;
      lastOverviewError = null;
      state.overview = data;
      applyOverview();
      if (state.activeView && typeof state.activeView.onOverview === 'function') {
        state.activeView.onOverview(data);
      }
    } catch (err) {
      // Polling failures are transient; the next tick retries (401 is handled by api.js).
      if (state.authenticated) {
        const message = (err && err.message) ? err.message : 'Could not reach the server.';
        if (message !== lastOverviewError) {
          lastOverviewError = message;
          enqueueActivityNotices([{
            id: `notice:poll:${++localNoticeSequence}`,
            at: new Date().toISOString(),
            kind: 'notification',
            source: 'app',
            eventType: 'Error',
            summary: `Could not refresh status — ${message}`,
            ok: false,
            error: message,
            variant: 'error',
          }]);
          if (state.overview) updateStatusBar(state.overview);
        }
      }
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
  let queryText = '';
  const queryIndex = raw.indexOf('?');
  if (queryIndex >= 0) {
    queryText = raw.slice(queryIndex + 1);
    raw = raw.slice(0, queryIndex);
  }
  const query = {};
  if (queryText) {
    try {
      for (const [key, value] of new URLSearchParams(queryText)) query[key] = value;
    } catch {
      // ignore malformed query strings
    }
  }
  const parts = raw.split('/').filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch (err) { return part; }
  });
  if (parts.length === 0) return { name: 'titles', query };
  if (parts[0] === 'titles') return parts[1] ? { name: 'title', id: parts[1], query } : { name: 'titles', query };
  if (parts[0] === 'queue') return { name: 'queue', query };
  if (parts[0] === 'settings') return { name: 'settings', query };
  return { name: 'titles', query };
}

function renderRoute() {
  if (!state.authenticated) return;
  const route = parseRoute();
  state.route = route;
  state.activeView = null;
  setNavActive(route.name);
  if (route.name === 'title') renderTitleDetailView(ctx, route.id, route);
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
onNotice((notice) => {
  if (!state.authenticated) return;
  enqueueActivityNotices([notice]);
  if (state.overview) updateStatusBar(state.overview);
});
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

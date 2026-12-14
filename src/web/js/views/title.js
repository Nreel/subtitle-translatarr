// Title detail page: header, context jobs, file jobs, and polling coordination.

import {
  h, clear, deepClone, parseOptionalNumber, parseOptionalInt, badge,
  typeLabel, typeBadgeClass, stateLabel, stateBadgeClass, kindLabel,
  buildProgress, toast, queueMissingSummary,
} from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import {
  emptyProfileClient, buildContextPanel, buildContextForm,
  parseCharacters, parseGlossary, parseLines,
} from './title-context.js';
import { renderFilesSection, chosenTrackFor } from './title-files.js';

let refs = null;
let detail = null;
let detailSelections = {};
let detailFileSelection = new Set();
let detailEditing = false;
let detailForm = null;
let detailInFlight = null;
let titleError = null;
let ctxRef = null;

export function renderTitleDetailView(ctx, titleId) {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  clear(viewEl);
  ctxRef = ctx;
  refs = null;
  detail = null;
  detailSelections = {};
  detailFileSelection = new Set();
  detailEditing = false;
  detailForm = null;
  detailInFlight = null;
  titleError = null;

  const headerHost = h('div', { class: 'detail-header-host' },
    h('div', { class: 'card loading-card' }, 'Loading title…'));
  const contextProgressHost = h('div', { class: 'detail-context-progress' });
  const contextHost = h('div', { class: 'detail-context-host' });
  const filesHost = h('div', { class: 'detail-files-host' });

  viewEl.appendChild(h('div', { class: 'page title-detail' },
    h('a', { class: 'back-link', href: '#/titles' }, '← Back to titles'),
    headerHost, contextProgressHost, contextHost, filesHost));

  refs = {
    headerHost, contextProgressHost, contextHost, filesHost,
    generateBtn: null, rescanBtn: null,
    headerSig: null, contextSig: null, contextProgressSig: null, filesSig: null,
    fileJobHosts: new Map(),
  };
  state.activeView = { type: 'title', id: titleId, onOverview: updateDetailFileJobs };
  document.title = 'Title · Subtitle Translator';
  window.scrollTo(0, 0);
  refreshDetail();
}

export async function refreshDetail(force) {
  if (!state.activeView || state.activeView.type !== 'title') return;
  const viewId = state.activeView.id;
  if (detailInFlight) {
    try { await detailInFlight; } catch (err) { /* handled by owner */ }
    if (!force) return;
    if (!state.activeView || state.activeView.type !== 'title' || state.activeView.id !== viewId) return;
  }
  const request = (async () => {
    try {
      const data = await api(`/api/titles/${encodeURIComponent(viewId)}`);
      if (!state.activeView || state.activeView.type !== 'title' || state.activeView.id !== viewId) return;
      detail = data.title;
      titleError = null;
      renderDetail();
    } catch (err) {
      if (err.status === 401) return;
      if (!state.activeView || state.activeView.type !== 'title' || state.activeView.id !== viewId) return;
      if (titleError === err.message && detail) return;
      titleError = err.message;
      renderDetailLoadError(err.message);
    }
  })();
  detailInFlight = request;
  try {
    await request;
  } finally {
    if (detailInFlight === request) detailInFlight = null;
  }
}

function renderDetailLoadError(message) {
  if (!refs) return;
  if (!detail) {
    refs.headerSig = null;
    clear(refs.headerHost);
    refs.headerHost.appendChild(h('div', { class: 'card empty-state' },
      h('h2', null, 'Could not load title'),
      h('p', { class: 'form-error' }, String(message || 'Unknown error')),
      h('button', {
        class: 'btn', type: 'button',
        onclick: () => {
          clear(refs.headerHost);
          refs.headerHost.appendChild(h('div', { class: 'card loading-card' }, 'Loading title…'));
          refreshDetail(true);
        },
      }, 'Retry')));
  } else {
    toast(`Refresh failed: ${message}`, 'error');
  }
}

function renderDetail() {
  if (!detail || !refs || !state.activeView || state.activeView.type !== 'title') return;
  if (state.activeView.id !== detail.id) return;
  document.title = `${detail.title || 'Title'} · Subtitle Translator`;
  renderDetailHeader(detail);
  updateGenerateButton(detail);
  renderContextProgress(detail);
  renderContextPanel(detail);
  renderFiles(detail);
  updateDetailFileJobs();
}

function renderDetailHeader(d) {
  const title = d.title || {};
  const sig = JSON.stringify({
    id: d.id, name: d.title, year: d.year, kind: d.kind, source: d.source, path: d.path, poster: d.poster || null,
  });
  if (sig === refs.headerSig) return;
  refs.headerSig = sig;
  clear(refs.headerHost);

  const rescanBtn = h('button', {
    type: 'button', class: 'btn', id: 'rescan-title-btn', onclick: handleRescanTitle,
  }, 'Rescan title');
  const generateBtn = h('button', {
    type: 'button', class: 'btn btn-primary', id: 'generate-context-btn', onclick: handleGenerateContext,
  }, 'Generate context');
  refs.rescanBtn = rescanBtn;
  refs.generateBtn = generateBtn;

  const poster = d.poster
    ? h('img', {
        class: 'detail-poster', src: d.poster, alt: '', loading: 'lazy',
        decoding: 'async', referrerpolicy: 'no-referrer',
      })
    : null;

  refs.headerHost.appendChild(h('section', { class: 'card detail-header' },
    h('div', { class: 'detail-title-row' },
      h('div', { class: 'detail-title-main' },
        poster,
        h('div', { class: 'detail-title-block' },
          h('div', { class: 'badge-row' },
            badge(kindLabel(d.kind), d.kind === 'movie' ? 'badge-context' : 'badge-info'),
            d.source ? badge(d.source, 'badge-muted') : null),
          h('h1', null, d.title || 'Untitled',
            d.year ? h('span', { class: 'year' }, `(${d.year})`) : null),
          d.path ? h('p', { class: 'path-line' }, d.path) : null)),
      h('div', { class: 'actions' }, rescanBtn, generateBtn))));
}

function updateGenerateButton(d) {
  if (!refs || !refs.generateBtn) return;
  const job = d ? d.contextJob : null;
  const active = job && (job.state === 'queued' || job.state === 'running');
  refs.generateBtn.disabled = Boolean(active);
  if (active) refs.generateBtn.textContent = job.state === 'queued' ? 'Context queued…' : 'Generating context…';
  else refs.generateBtn.textContent = 'Generate context';
}

async function handleRescanTitle() {
  if (!detail || !refs || !state.activeView || state.activeView.type !== 'title') return;
  const titleId = state.activeView.id;
  const btn = refs.rescanBtn;
  if (btn) { btn.disabled = true; btn.textContent = 'Rescanning…'; }
  try {
    const result = await api(`/api/titles/${encodeURIComponent(titleId)}/rescan`, { method: 'POST' });
    toast(`Rescanned title (${result && result.files != null ? result.files : 0} files)`, 'success');
    await Promise.allSettled([refreshDetail(true), ctxRef.refreshOverview()]);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = 'Rescan title'; }
  }
}

async function handleGenerateContext() {
  if (!detail || !state.activeView || state.activeView.type !== 'title') return;
  const titleId = state.activeView.id;
  const btn = refs && refs.generateBtn;
  if (btn) btn.disabled = true;
  try {
    const result = await api(`/api/titles/${encodeURIComponent(titleId)}/context/generate`, { method: 'POST' });
    if (result && result.queued) toast('Context generation queued', 'success');
    else toast((result && result.reason) || 'Context generation request accepted', 'info');
    await Promise.allSettled([refreshDetail(true), ctxRef.refreshOverview()]);
  } catch (err) {
    toast(err.message, 'error');
    updateGenerateButton(detail);
  }
}

function renderContextProgress(d) {
  if (!refs) return;
  const job = d ? d.contextJob : null;
  const relevant = job && (job.state === 'queued' || job.state === 'running' || job.state === 'failed');
  const sig = relevant ? JSON.stringify({
    id: job.id, state: job.state, progress: job.progress, error: job.error, reason: job.reason,
  }) : '';
  if (sig === refs.contextProgressSig) return;
  refs.contextProgressSig = sig;
  clear(refs.contextProgressHost);
  if (!relevant) return;

  const card = h('section', { class: 'card context-job-card' },
    h('div', { class: 'context-job-head' },
      badge('Context', typeBadgeClass('context')),
      badge(stateLabel(job.state), stateBadgeClass(job.state)),
      h('span', { class: 'small muted' }, job.episodeLabel || job.titleName || '')));
  if (job.state === 'queued' || job.state === 'running') card.appendChild(buildProgress(job));
  else if (job.state === 'failed') card.appendChild(h('p', { class: 'form-error' }, job.error || job.reason || 'Context generation failed.'));
  refs.contextProgressHost.appendChild(card);
}

function renderContextPanel(d) {
  if (!refs || detailEditing) return;
  const context = d.context || {};
  const sig = JSON.stringify({
    profile: context.profile || null,
    updatedAt: context.updatedAt || null,
    generatedAt: context.generatedAt || null,
    metadata: context.metadata || null,
  });
  if (sig === refs.contextSig) return;
  refs.contextSig = sig;
  const activeEl = document.activeElement;
  const activeId = activeEl && refs.contextHost.contains(activeEl) ? activeEl.id : null;
  clear(refs.contextHost);
  refs.contextHost.appendChild(buildContextPanel(d, startEditContext));
  if (activeId) {
    const restore = document.getElementById(activeId);
    if (restore && refs.contextHost.contains(restore)) restore.focus({ preventScroll: true });
  }
}

function startEditContext() {
  if (!detail || !refs) return;
  const profile = deepClone((detail.context && detail.context.profile) || emptyProfileClient());
  const empty = emptyProfileClient();
  profile.style = Object.assign({}, empty.style, profile.style || {});
  profile.window = Object.assign({}, empty.window, profile.window || {});
  profile.characters = Array.isArray(profile.characters) ? profile.characters : [];
  profile.glossary = Array.isArray(profile.glossary) ? profile.glossary : [];
  profile.noTranslate = Array.isArray(profile.noTranslate) ? profile.noTranslate : [];
  detailEditing = true;
  renderContextForm(profile);
}

function cancelEditContext() {
  detailEditing = false;
  detailForm = null;
  if (!refs) return;
  refs.contextSig = null;
  renderContextPanel(detail);
  const btn = document.getElementById('edit-context-btn');
  if (btn) btn.focus();
}

function renderContextForm(profile) {
  if (!refs) return;
  clear(refs.contextHost);
  const fields = buildContextForm(profile, { onSubmit: saveContextForm, onCancel: cancelEditContext });
  detailForm = fields;
  refs.contextHost.appendChild(fields.form);
  window.setTimeout(() => {
    if (detailForm === fields && detailEditing) fields.synopsis.focus();
  }, 0);
}

async function saveContextForm() {
  const fields = detailForm;
  if (!fields || !detail || !refs || !state.activeView || state.activeView.type !== 'title') return;
  const titleId = state.activeView.id;
  const profile = {
    synopsis: fields.synopsis.value,
    genre: fields.genre.value,
    tone: fields.tone.value,
    setting: fields.setting.value,
    notes: fields.notes.value,
    characters: parseCharacters(fields.characters.value),
    glossary: parseGlossary(fields.glossary.value),
    noTranslate: parseLines(fields.noTranslate.value),
    style: {
      formality: fields.formality.value,
      register: fields.register.value,
      profanity: fields.profanity.value,
      keepLineBreaks: fields.keepLineBreaks.checked,
      maxLineChars: parseOptionalInt(fields.maxLineChars.value),
    },
    window: {
      previousLines: parseOptionalInt(fields.previousLines.value),
      followingLines: parseOptionalInt(fields.followingLines.value),
      maxChars: parseOptionalInt(fields.maxChars.value),
      sceneGapSeconds: parseOptionalNumber(fields.sceneGapSeconds.value),
      resetContinuityAtScene: fields.resetContinuityAtScene.checked,
    },
    targetLang: (detail.context && detail.context.profile && detail.context.profile.targetLang) || null,
    updatedAt: (detail.context && detail.context.profile && detail.context.profile.updatedAt) || null,
  };
  // Fill server defaults for cleared window numbers.
  if (profile.window.previousLines === null) profile.window.previousLines = 12;
  if (profile.window.followingLines === null) profile.window.followingLines = 3;
  if (profile.window.maxChars === null) profile.window.maxChars = 4000;
  if (profile.window.sceneGapSeconds === null) profile.window.sceneGapSeconds = 3;

  const saveBtn = document.getElementById('save-context-btn');
  const cancelBtn = document.getElementById('cancel-context-btn');
  fields.formError.hidden = true;
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }
  if (cancelBtn) cancelBtn.disabled = true;
  try {
    const result = await api(`/api/titles/${encodeURIComponent(titleId)}/context`, {
      method: 'PUT', body: { profile },
    });
    toast('Context saved', 'success');
    detailEditing = false;
    detailForm = null;
    refs.contextSig = null;
    if (result && result.title) {
      if (state.activeView && state.activeView.type === 'title' && state.activeView.id === result.title.id) {
        detail = result.title;
        renderDetail();
      }
    } else {
      await refreshDetail(true);
    }
  } catch (err) {
    if (fields.formError) {
      fields.formError.textContent = err.message || 'Could not save context.';
      fields.formError.hidden = false;
    }
    toast(err.message, 'error');
    if (saveBtn && saveBtn.isConnected) { saveBtn.disabled = false; saveBtn.textContent = 'Save context'; }
    if (cancelBtn && cancelBtn.isConnected) cancelBtn.disabled = false;
  }
}

function renderFiles(d) {
  if (!refs) return;
  const files = Array.isArray(d.files) ? d.files : [];
  const sig = JSON.stringify(files);
  if (sig === refs.filesSig) return;

  const activeEl = document.activeElement;
  const activeInFiles = activeEl && refs.filesHost.contains(activeEl);
  const activeId = activeInFiles ? activeEl.id : null;

  refs.filesSig = sig;
  clear(refs.filesHost);
  const built = renderFilesSection(d, detailSelections, {
    onQueue: queueTranslation,
    onQueueSelected: queueSelectedFiles,
  }, detailFileSelection);
  refs.fileJobHosts = built.jobHosts;
  refs.filesHost.appendChild(built.section);

  if (activeId) {
    const restore = document.getElementById(activeId);
    if (restore && refs.filesHost.contains(restore)) restore.focus({ preventScroll: true });
  }
}

async function queueTranslation(file, button) {
  const track = chosenTrackFor(file, detailSelections);
  if (!track || !state.activeView || state.activeView.type !== 'title') return;
  const titleId = state.activeView.id;
  if (button) { button.disabled = true; button.textContent = 'Queueing…'; }
  try {
    await api(`/api/titles/${encodeURIComponent(titleId)}/files/${encodeURIComponent(file.id)}/translate`, {
      method: 'POST', body: { trackId: track.id },
    });
    detailSelections[file.id] = track.id;
    toast('Translation queued', 'success');
    await Promise.allSettled([refreshDetail(true), ctxRef.refreshOverview()]);
  } catch (err) {
    toast(err.message, 'error');
    if (button && button.isConnected) {
      button.disabled = false;
      button.textContent = 'Queue translation';
    }
  }
}

async function queueSelectedFiles(selected, button) {
  if (!Array.isArray(selected) || selected.length === 0 || !state.activeView || state.activeView.type !== 'title') return;
  const titleId = state.activeView.id;
  if (button) { button.disabled = true; button.textContent = 'Queueing…'; }
  try {
    const files = selected.map(({ file, track }) => ({
      fileId: file.id,
      ...(track ? { trackId: track.id } : {}),
    }));
    const result = await api(`/api/titles/${encodeURIComponent(titleId)}/queue`, {
      method: 'POST', body: { files },
    });
    const summary = queueMissingSummary(result);
    toast(summary.text, summary.variant);
    detailFileSelection.clear();
    await Promise.allSettled([refreshDetail(true), ctxRef.refreshOverview()]);
  } catch (err) {
    toast(err.message, 'error');
    if (button && button.isConnected) {
      button.disabled = false;
      button.textContent = `Queue selected (${selected.length})`;
    }
  }
}

function renderInlineJob(job, host) {
  const active = job.state === 'queued' || job.state === 'running';
  const key = `${job.id}|${job.state}`;
  if (host.dataset.key === key) {
    const slot = host.querySelector('.inline-job-progress');
    if (slot) {
      clear(slot);
      if (active) slot.appendChild(buildProgress(job));
    }
    const errorSlot = host.querySelector('.job-error');
    if (errorSlot) errorSlot.textContent = job.error || job.reason || '';
    return;
  }
  host.dataset.key = key;
  clear(host);

  const head = h('div', { class: 'inline-job-head' },
    badge(typeLabel(job.type), typeBadgeClass(job.type)),
    badge(stateLabel(job.state), stateBadgeClass(job.state)),
    h('span', { class: 'small muted' }, job.trackLabel || ''));
  if (active) {
    const cancelBtn = h('button', {
      type: 'button', class: 'btn btn-sm btn-danger', id: `inline-cancel-${job.id}`,
      onclick: () => ctxRef.cancelJob(job.id, cancelBtn),
    }, 'Cancel');
    head.appendChild(h('span', { class: 'spacer' }));
    head.appendChild(cancelBtn);
  }
  const card = h('div', { class: 'inline-job' }, head);
  host.appendChild(card);
  if (active) {
    card.appendChild(h('div', { class: 'inline-job-progress' }, buildProgress(job)));
  } else if (job.state === 'failed') {
    card.appendChild(h('p', { class: 'job-error' }, job.error || job.reason || 'Job failed.'));
    card.appendChild(h('div', { class: 'inline-job-progress' }));
  } else {
    card.appendChild(h('p', { class: 'small muted' }, job.state === 'done' ? 'Job completed.' : (job.reason || stateLabel(job.state))));
    card.appendChild(h('div', { class: 'inline-job-progress' }));
  }
}

function updateDetailFileJobs() {
  if (!state.activeView || state.activeView.type !== 'title' || !refs || !refs.fileJobHosts) return;
  const overview = state.overview;
  if (!overview) return;
  const activeById = new Map((overview.activeJobs || []).map((job) => [job.id, job]));
  const files = (detail && detail.files) || [];
  for (const [fileId, ref] of refs.fileJobHosts.entries()) {
    const host = ref.host;
    if (!host || !host.isConnected) continue;
    const currentFile = files.find((f) => f.id === fileId) || ref.file;
    const jobId = currentFile ? currentFile.activeJobId : null;
    if (!jobId) {
      if (host.dataset.key || host.firstChild) {
        delete host.dataset.key;
        clear(host);
      }
      continue;
    }
    const job = activeById.get(jobId);
    if (!job) {
      if (host.dataset.key || host.firstChild) {
        delete host.dataset.key;
        clear(host);
      }
      continue;
    }
    renderInlineJob(job, host);
  }
}

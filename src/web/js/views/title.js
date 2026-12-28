// Title detail page: header, context jobs, file jobs, and polling coordination.

import {
  h, clear, deepClone, parseOptionalNumber, parseOptionalInt, badge,
  typeLabel, typeBadgeClass, stateLabel, stateBadgeClass, kindLabel,
  buildProgress, toast, queueMissingSummary, queueMismatchSummary,
} from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import {
  emptyProfileClient, emptyContextRecord, buildContextPanel, buildContextForm,
  parseLines, seasonKeyOf, seasonLabelOf,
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
let contextSeasonNumber = null;
let contextSeasonChosen = false;
let pendingFocus = null;

export function renderTitleDetailView(ctx, titleId, route = null) {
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
  contextSeasonNumber = null;
  contextSeasonChosen = false;
  pendingFocus = null;
  const query = route && route.query ? route.query : {};
  const focus = typeof query.focus === 'string' ? query.focus : '';
  if (focus === 'file') {
    pendingFocus = {
      type: 'file',
      fileId: typeof query.file === 'string' ? query.file : null,
      filePath: typeof query.filePath === 'string' ? query.filePath : null,
    };
  } else if (focus === 'context') {
    pendingFocus = { type: 'context' };
  }
  const requestedSeason = query.season;
  if (requestedSeason !== undefined && requestedSeason !== null && requestedSeason !== '') {
    if (requestedSeason === 'default') {
      contextSeasonNumber = null;
      contextSeasonChosen = true;
    } else if (Number.isFinite(Number(requestedSeason)) && Number(requestedSeason) >= 0) {
      contextSeasonNumber = Math.trunc(Number(requestedSeason));
      contextSeasonChosen = true;
    }
  }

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
  document.title = 'Title · subtitle-translatarr';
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
  document.title = `${detail.title || 'Title'} · subtitle-translatarr`;
  renderDetailHeader(detail);
  updateGenerateButton(detail);
  renderContextProgress(detail);
  renderContextPanel(detail);
  renderFiles(detail);
  updateDetailFileJobs();
  applyPendingFocus(detail);
}

function applyPendingFocus(d) {
  if (!pendingFocus || !refs) return;
  const focus = pendingFocus;
  let target = null;
  if (focus.type === 'file') {
    const files = Array.isArray(d?.files) ? d.files : [];
    const file = (focus.fileId && files.find((entry) => entry.id === focus.fileId))
      || (focus.filePath && files.find((entry) => entry.path === focus.filePath))
      || null;
    if (file) target = document.getElementById(`file-card-${file.id}`);
    if (!target) target = refs.filesHost || null;
  } else if (focus.type === 'context') {
    target = document.getElementById('context-glossary')
      || document.getElementById('context-season-panel')
      || refs.contextHost
      || null;
  }
  if (!target) return;
  pendingFocus = null;
  window.setTimeout(() => {
    if (!target.isConnected) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    target.classList.remove('focus-flash');
    void target.offsetWidth;
    target.classList.add('focus-flash');
    window.setTimeout(() => {
      if (target.isConnected) target.classList.remove('focus-flash');
    }, 2600);
  }, 0);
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

function detailSeasons(d) {
  const seasons = Array.isArray(d?.seasons) ? d.seasons : [];
  if (seasons.length > 0) return seasons;
  const keys = new Map();
  for (const file of Array.isArray(d?.files) ? d.files : []) {
    const number = file.seasonNumber;
    keys.set(seasonKeyOf(number), number ?? null);
  }
  if (keys.size === 0) keys.set('default', null);
  return [...keys.entries()]
    .map(([key, seasonNumber]) => ({
      key,
      seasonNumber,
      label: seasonLabelOf(seasonNumber, d?.kind),
    }))
    .sort((a, b) => {
      if (a.seasonNumber === null && b.seasonNumber === null) return 0;
      if (a.seasonNumber === null) return 1;
      if (b.seasonNumber === null) return -1;
      return a.seasonNumber - b.seasonNumber;
    });
}

function selectedContextSeason(d) {
  const seasons = detailSeasons(d);
  const fallback = seasons[0] || { key: 'default', seasonNumber: null, label: seasonLabelOf(null, d?.kind) };
  if (!contextSeasonChosen) return fallback;
  const key = seasonKeyOf(contextSeasonNumber);
  return seasons.find((season) => season.key === key) || fallback;
}

function contextRecordFor(d, season) {
  const record = d?.contexts?.[season.key];
  if (record && typeof record === 'object') return record;
  if (d?.context && typeof d.context === 'object' && season.key === 'default') return d.context;
  return emptyContextRecord();
}

function activeContextJobsFor(d) {
  if (Array.isArray(d?.contextJobs)) return d.contextJobs;
  return d?.contextJob ? [d.contextJob] : [];
}

function updateGenerateButton(d) {
  if (!refs || !refs.generateBtn) return;
  const seasons = detailSeasons(d);
  const season = selectedContextSeason(d);
  const context = contextRecordFor(d, season);
  const hasProfile = Boolean(context.profile);
  const job = activeContextJobsFor(d)
    .find((entry) => entry && seasonKeyOf(entry.seasonNumber) === season.key) || null;
  const active = job && (job.state === 'queued' || job.state === 'running');
  const suffix = seasons.length > 1 ? `${season.label} ` : '';
  const mismatch = hasProfile && Boolean(d.targetLang) && season.contextMatchesTarget === false;
  refs.generateBtn.disabled = Boolean(active);
  if (active) {
    refs.generateBtn.title = `Context job ${job.state} for ${season.label}`;
    refs.generateBtn.textContent = job.state === 'queued' ? 'Context queued…' : 'Generating context…';
  } else if (hasProfile) {
    refs.generateBtn.title = mismatch
      ? `Regenerate context for ${season.label} in ${d.targetLang}`
      : `Regenerate context for ${season.label}`;
    refs.generateBtn.textContent = mismatch && d.targetLang
      ? `Regenerate ${suffix}for ${d.targetLang}`
      : `Regenerate ${suffix}context`;
  } else {
    refs.generateBtn.title = `Generate context for ${season.label}`;
    refs.generateBtn.textContent = `Generate ${suffix}context`;
  }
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
  const season = selectedContextSeason(detail);
  if (btn) btn.disabled = true;
  try {
    const result = await api(`/api/titles/${encodeURIComponent(titleId)}/context/generate`, {
      method: 'POST', body: { season: season.seasonNumber },
    });
    if (result && result.queued) toast(`${season.label} context generation queued`, 'success');
    else toast((result && result.reason) || 'Context generation request accepted', 'info');
    await Promise.allSettled([refreshDetail(true), ctxRef.refreshOverview()]);
  } catch (err) {
    toast(err.message, 'error');
    updateGenerateButton(detail);
  }
}

function renderContextProgress(d) {
  if (!refs) return;
  const jobs = activeContextJobsFor(d)
    .filter((job) => job && (job.state === 'queued' || job.state === 'running' || job.state === 'failed'));
  const sig = jobs.length > 0 ? JSON.stringify(jobs.map((job) => ({
    id: job.id,
    state: job.state,
    seasonNumber: job.seasonNumber ?? null,
    progress: job.progress,
    error: job.error,
    reason: job.reason,
  }))) : '';
  if (sig === refs.contextProgressSig) return;
  refs.contextProgressSig = sig;
  clear(refs.contextProgressHost);
  if (jobs.length === 0) return;

  for (const job of jobs) {
    const seasonLabel = job.seasonLabel || seasonLabelOf(job.seasonNumber, d.kind);
    const card = h('section', { class: 'card context-job-card' },
      h('div', { class: 'context-job-head' },
        badge('Context', typeBadgeClass('context')),
        badge(seasonLabel, 'badge-muted'),
        badge(stateLabel(job.state), stateBadgeClass(job.state)),
        h('span', { class: 'small muted' }, job.episodeLabel || job.titleName || '')));
    if (job.state === 'queued' || job.state === 'running') card.appendChild(buildProgress(job));
    else if (job.state === 'failed') card.appendChild(h('p', { class: 'form-error' }, job.error || job.reason || 'Context generation failed.'));
    refs.contextProgressHost.appendChild(card);
  }
}

function renderContextPanel(d) {
  if (!refs || detailEditing) return;
  const seasons = detailSeasons(d);
  const season = selectedContextSeason(d);
  const context = contextRecordFor(d, season);
  const jobs = activeContextJobsFor(d);
  const sig = JSON.stringify({
    season: season.key,
    seasons,
    targetLang: d.targetLang || null,
    profile: context.profile || null,
    updatedAt: context.updatedAt || null,
    generatedAt: context.generatedAt || null,
    metadata: context.metadata || null,
    jobs: jobs.map((job) => ({
      id: job.id,
      state: job.state,
      seasonNumber: job.seasonNumber ?? null,
    })),
  });
  if (sig === refs.contextSig) return;
  refs.contextSig = sig;
  const activeEl = document.activeElement;
  const activeId = activeEl && refs.contextHost.contains(activeEl) ? activeEl.id : null;
  clear(refs.contextHost);
  refs.contextHost.appendChild(buildContextPanel(d, startEditContext, {
    seasons,
    seasonNumber: season.seasonNumber,
    seasonLabel: season.label,
    context,
    targetLang: d.targetLang || null,
    contextMatchesTarget: season.contextMatchesTarget,
    contextJobs: jobs,
    onSeasonChange: (nextSeasonNumber) => {
      contextSeasonNumber = nextSeasonNumber;
      contextSeasonChosen = true;
      if (!refs) return;
      refs.contextSig = null;
      renderContextPanel(detail);
      updateGenerateButton(detail);
    },
  }));
  if (activeId) {
    const restoreId = activeId.startsWith('context-season-tab-')
      ? `context-season-tab-${season.key}`
      : activeId;
    const restore = document.getElementById(restoreId);
    if (restore && refs.contextHost.contains(restore)) restore.focus({ preventScroll: true });
  }
}

function startEditContext() {
  if (!detail || !refs) return;
  const season = selectedContextSeason(detail);
  const context = contextRecordFor(detail, season);
  const profile = deepClone((context && context.profile) || emptyProfileClient());
  const empty = emptyProfileClient();
  profile.style = Object.assign({}, empty.style, profile.style || {});
  profile.window = Object.assign({}, empty.window, profile.window || {});
  profile.characters = Array.isArray(profile.characters) ? profile.characters : [];
  profile.glossary = Array.isArray(profile.glossary) ? profile.glossary : [];
  profile.noTranslate = Array.isArray(profile.noTranslate) ? profile.noTranslate : [];
  detailEditing = true;
  renderContextForm(profile, season);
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

function renderContextForm(profile, season) {
  if (!refs) return;
  clear(refs.contextHost);
  const fields = buildContextForm(profile, { onSubmit: saveContextForm, onCancel: cancelEditContext }, {
    seasonLabel: season?.label ?? '',
    targetLang: detail.targetLang,
  });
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
  const season = selectedContextSeason(detail);
  let addressRules;
  try {
    addressRules = fields.addressRules?.read() ?? [];
  } catch (error) {
    fields.formError.hidden = false;
    fields.formError.textContent = error.message;
    fields.formError.scrollIntoView({ block: 'nearest' });
    return;
  }
  const profile = {
    addressRules,
    synopsis: fields.synopsis.value,
    genre: fields.genre.value,
    tone: fields.tone.value,
    setting: fields.setting.value,
    notes: fields.notes.value,
    characters: fields.characters.read(),
    glossary: fields.glossary.read(),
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
      method: 'PUT', body: { profile, season: season.seasonNumber },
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
  const audio = state.overview?.languageProfile?.audioSpeakers || state.overview?.languageProfile?.japaneseSpeech;
  const sig = JSON.stringify([audio, files]);
  if (sig === refs.filesSig) return;

  const activeEl = document.activeElement;
  const activeInFiles = activeEl && refs.filesHost.contains(activeEl);
  const activeId = activeInFiles ? activeEl.id : null;

  refs.filesSig = sig;
  clear(refs.filesHost);
  const built = renderFilesSection(d, detailSelections, {
    onQueue: queueTranslation,
    onInspect: inspectFile,
    onClearAudio: audio ? clearAudio : null,
    onQueueSelected: queueSelectedFiles,
    onQueueMismatch: queueMismatchTranslation,
  }, detailFileSelection);
  refs.fileJobHosts = built.jobHosts;
  refs.filesHost.appendChild(built.section);

  if (activeId) {
    const restore = document.getElementById(activeId);
    if (restore && refs.filesHost.contains(restore)) restore.focus({ preventScroll: true });
  }
}

async function clearAudio(file, button) {
  if (state.activeView?.type !== 'title') return;
  if (!window.confirm('Clear saved voice timings and transcripts for this file? The next translation will check the audio again. Your subtitles and character rules will stay unchanged.')) return;
  button.disabled = true;
  try {
    const result = await api(`/api/titles/${encodeURIComponent(state.activeView.id)}/files/${encodeURIComponent(file.id)}/audio-cache`, {
      method: 'DELETE',
    });
    toast(result.removed ? 'Saved audio analysis cleared' : 'No saved audio analysis for this file', 'info');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    button.disabled = false;
  }
}

function fileDialog(title, file) {
  const content = h('div', { class: 'inspection-body' });
  const dialog = h('dialog', { class: 'file-dialog', 'aria-label': title },
    h('div', { class: 'file-actions' }, h('h2', null, title),
      h('button', { type: 'button', class: 'btn small', onclick: () => dialog.close() }, 'Close')),
    h('p', { class: 'muted' }, file.episodeLabel || file.path?.split('/').pop()), content);
  document.body.appendChild(dialog);
  const dismiss = () => dialog.close();
  window.addEventListener('hashchange', dismiss);
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', dismiss);
    dialog.remove();
  }, { once: true });
  dialog.showModal();
  return { dialog, content };
}

async function inspectFile(file, mode) {
  const track = chosenTrackFor(file, detailSelections);
  if (!track || state.activeView?.type !== 'title') return;
  const request = mode === 'request';
  const { dialog, content } = fileDialog(request ? 'First translation request' : 'Saved audio analysis', file);
  content.textContent = 'Reading selected subtitles…';
  try {
    const path = [state.activeView.id, file.id, track.id].map(encodeURIComponent);
    const data = await api('/api/titles/' + path[0] + '/files/' + path[1] + '/tracks/' + path[2] + '/' + mode);
    if (!dialog.open) return;
    clear(content);
    if (request) {
      const { messages, ...settings } = data.request;
      content.append(h('strong', null, data.backend + ' · first enabled backend'),
        h('p', { class: 'muted' }, 'Uses saved settings and matching transcripts. No request sent. Backend availability, language checks and new speaker or audio results can change the final request. Credentials and custom parameters are omitted.'));
      for (const { role, content: text } of messages) {
        let value = text;
        try { value = JSON.stringify(JSON.parse(text), null, 2); } catch { /* plain text */ }
        content.append(h('h3', null, role), h('pre', null, value));
      }
      content.append(h('h3', null, 'Request settings'), h('pre', null, JSON.stringify(settings, null, 2)));
      return;
    }
    if (!data.rows.length) {
      content.textContent = 'No matching saved results for this subtitle track and current audio settings. Analysis runs during translation when enabled.';
      return;
    }
    const time = ms => new Date(ms).toISOString().slice(11, 23);
    const list = h('div', { class: 'analysis-cues' });
    const filter = h('input', { type: 'search', placeholder: 'Search subtitles, voices or speech', 'aria-label': 'Search audio analysis' });
    const render = () => {
      const term = filter.value.trim().toLowerCase();
      const rows = data.rows.filter(row => [row.source, row.voice, row.transcript].join(' ').toLowerCase().includes(term));
      clear(list);
      let start = 0;
      function more() {
        for (const row of rows.slice(start, start + 100)) {
          list.append(h('article', null,
            h('strong', null, '#' + row.cue + ' · ' + time(row.start) + ' – ' + time(row.end)),
            row.voice && badge(row.voice, 'badge-info'),
            h('div', null, row.source),
            row.transcript && h('div', { class: 'muted' }, data.language.toUpperCase() + ' · ' + row.transcript)));
        }
        start += 100;
        if (start < rows.length) list.append(h('button', { class: 'btn', onclick: e => { e.currentTarget.remove(); more(); } }, 'Show more cues'));
      }
      if (rows.length) more();
      else list.textContent = 'No matching cues.';
    };
    filter.addEventListener('input', render);
    content.append(h('strong', null, data.total + ' cues · ' + data.voices + ' voice matches (' + (data.voiceLanguage || 'untagged') +
      ') · ' + data.transcripts + ' transcripts (' + data.model + ')'),
      h('p', { class: 'muted' }, 'Only cues with saved results appear here. Voice numbers identify voices within this file. They are not character names.'), filter, list);
    render();
  } catch (err) { content.textContent = err.message; }
}

function chooseAnalysis(file) {
  const { dialog, content } = fileDialog('Re-translate', file);
  content.append(h('p', null, 'Reuse saved results for a faster translation. Missing results will be generated. Fresh analysis runs the enabled audio steps again for this file.'),
    h('p', { class: 'muted' }, 'The current sidecar will be backed up when the translation succeeds.'),
    h('div', { class: 'file-actions' },
      h('button', { class: 'btn btn-primary', onclick: () => dialog.close('reuse') }, 'Reuse saved analysis'),
      h('button', { class: 'btn', onclick: () => dialog.close('fresh') }, 'Run fresh analysis'),
      h('button', { class: 'btn', onclick: () => dialog.close() }, 'Cancel')));
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
}

async function queueTranslation(file, button) {
  const track = chosenTrackFor(file, detailSelections);
  if (!track || !state.activeView || state.activeView.type !== 'title') return;
  const titleId = state.activeView.id;
  const profile = state.overview?.languageProfile;
  const choice = file.hasTargetSub && (profile?.audioSpeakers || profile?.japaneseSpeech)
    ? await chooseAnalysis(file) : 'reuse';
  if (!choice || state.activeView?.id !== titleId) return;
  if (button) { button.disabled = true; button.textContent = 'Queueing…'; }
  try {
    await api(`/api/titles/${encodeURIComponent(titleId)}/files/${encodeURIComponent(file.id)}/translate`, {
      method: 'POST',
      body: { trackId: track.id, ...(file.hasTargetSub ? { replaceTarget: true, refreshAudio: choice === 'fresh' } : {}) },
    });
    detailSelections[file.id] = track.id;
    toast(file.hasTargetSub ? 'Re-translation queued' : 'Translation queued', 'success');
    await Promise.allSettled([refreshDetail(true), ctxRef.refreshOverview()]);
  } catch (err) {
    toast(err.message, 'error');
    if (button && button.isConnected) {
      button.disabled = false;
      button.textContent = file.hasTargetSub ? 'Re-translate' : 'Queue translation';
    }
  }
}

async function queueMismatchTranslation(file, button) {
  if (!file || !state.activeView || state.activeView.type !== 'title') return;
  const titleId = state.activeView.id;
  if (button) { button.disabled = true; button.textContent = 'Queueing…'; }
  try {
    const result = await api('/api/queue/mismatches', {
      method: 'POST',
      body: { titleId, fileId: file.id },
    });
    const summary = queueMismatchSummary(result);
    toast(summary.text, summary.variant);
    await Promise.allSettled([refreshDetail(true), ctxRef.refreshOverview()]);
  } catch (err) {
    toast(err.message, 'error');
    if (button && button.isConnected) {
      button.disabled = false;
      button.textContent = 'Queue mismatch translation';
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

// Queue page: active jobs (in-place progress updates) and history table.

import {
  h, clear, badge, formatDate, buildProgress, queueMissingSummary, queueMismatchSummary, toast, copyText,
  typeLabel, typeBadgeClass, stateLabel, stateBadgeClass, kindLabel,
} from '../dom.js';
import { api } from '../api.js';
import {
  sourceLanguageSummary, verificationBadgeMeta, verificationSummaryText,
} from '../language-display.js';
import { state } from '../store.js';

let refs = null;

const HISTORY_CATEGORIES = [
  ['all', 'All history'],
  ['events', 'All events'],
  ['arr', 'Arr events'],
  ['webhook', 'Webhooks'],
  ['integration', 'Integrations'],
  ['queue', 'Queue events'],
  ['scan', 'Disk scans'],
  ['notification', 'Notifications'],
  ['errors', 'Errors'],
  ['translate', 'Translation jobs'],
  ['context', 'Context jobs'],
  ['verify', 'Language check jobs'],
];

function isJobCategory(category) {
  return category === 'translate' || category === 'context' || category === 'verify';
}

function jobTargetHref(job) {
  return job && job.target && typeof job.target.href === 'string' && job.target.href
    ? job.target.href
    : null;
}

function isInteractiveEvent(event) {
  const target = event && event.target;
  return Boolean(target && typeof target.closest === 'function'
    && target.closest('a, button, input, select, textarea, label, summary, [data-no-nav]'));
}

function makeNavigable(element, href, className) {
  if (!element || !href) return element;
  element.classList.add(className || 'is-navigable');
  element.setAttribute('role', 'link');
  element.tabIndex = 0;
  if (!element.title) element.title = 'Open in title card';
  const go = () => {
    window.location.hash = href.startsWith('#') ? href : `#${href}`;
  };
  element.addEventListener('click', (event) => {
    if (isInteractiveEvent(event)) return;
    const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (selection && !selection.isCollapsed && String(selection).trim()) return;
    go();
  });
  element.addEventListener('keydown', (event) => {
    if (event.target !== element) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    go();
  });
  return element;
}

function syncHistoryFilters(types) {
  const typeOptions = types.map(([value, count]) => {
    const label = value === '__failed_jobs__' ? 'Failed jobs' : value === '__none__' ? '(none)'
      : isJobCategory(refs.historyCategory) ? stateLabel(value) : value;
    return [value, label + ' (' + count + ')'];
  }).sort((a, b) => a[1].localeCompare(b[1]));
  if (refs.historyType !== 'all' && !typeOptions.some(([value]) => value === refs.historyType)) {
    typeOptions.push([refs.historyType, refs.historyTypeSelect.selectedOptions[0]?.textContent.replace(/\d+\)$/, '0)') || refs.historyType]);
  }
  const filtersSig = JSON.stringify({ category: refs.historyCategory, typeOptions });
  if (filtersSig !== refs.historyFiltersSig) {
    refs.historyFiltersSig = filtersSig;
    clear(refs.historyTypeSelect);
    const jobCategory = isJobCategory(refs.historyCategory);
    const allLabel = refs.historyCategory === 'errors'
      ? 'All errors'
      : (jobCategory ? 'All statuses' : 'All event types');
    refs.historyTypeSelect.appendChild(h('option', { value: 'all' }, allLabel));
    for (const [value, label] of typeOptions) {
      refs.historyTypeSelect.appendChild(h('option', { value }, label));
    }
    refs.historyCategorySelect.value = refs.historyCategory;
  }
  const jobCategory = isJobCategory(refs.historyCategory);
  refs.historyTypeLabel.textContent = jobCategory
    ? 'Status'
    : (refs.historyCategory === 'errors' ? 'Error type' : 'Event type');
  refs.historyTypeSelect.disabled = refs.historyCategory === 'all';
  refs.historyTypeSelect.value = refs.historyType;
}

export function renderQueueView(ctx) {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  clear(viewEl);
  refs = null;

  const queueMissingBtn = h('button', {
    type: 'button', class: 'btn btn-primary', id: 'queue-missing-btn',
    title: 'Queue translations for all scanned files missing a target-language subtitle (unscanned files are skipped)',
  }, 'Queue missing translations');
  queueMissingBtn.addEventListener('click', async () => {
    if (queueMissingBtn.disabled) return;
    queueMissingBtn.disabled = true;
    queueMissingBtn.textContent = 'Queueing…';
    try {
      const result = await api('/api/queue/missing', { method: 'POST', body: {} });
      const summary = queueMissingSummary(result);
      toast(summary.text, summary.variant);
      await ctx.refreshOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (queueMissingBtn.isConnected) {
        queueMissingBtn.disabled = false;
        queueMissingBtn.textContent = 'Queue missing translations';
      }
    }
  });
  const queueMismatchBtn = h('button', {
    type: 'button', class: 'btn', id: 'queue-mismatch-btn',
    title: 'Queue translations for files whose verified target subtitle is actually in another language (replaces the mismatched sidecar safely)',
  }, 'Queue language mismatches');
  queueMismatchBtn.addEventListener('click', async () => {
    if (queueMismatchBtn.disabled) return;
    queueMismatchBtn.disabled = true;
    queueMismatchBtn.textContent = 'Queueing…';
    try {
      const result = await api('/api/queue/mismatches', { method: 'POST', body: {} });
      const summary = queueMismatchSummary(result);
      toast(summary.text, summary.variant);
      await ctx.refreshOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (queueMismatchBtn.isConnected) {
        queueMismatchBtn.disabled = false;
        queueMismatchBtn.textContent = 'Queue language mismatches';
      }
    }
  });
  let clearConfirmArmed = false;
  let clearConfirmTimer = null;
  let clearHistoryConfirmArmed = false;
  let clearHistoryConfirmTimer = null;
  const clearBtn = h('button', {
    type: 'button', class: 'btn btn-danger', id: 'queue-clear-btn',
    title: 'Cancel and remove all active queued and running jobs',
  }, 'Clear queue');
  const clearHistoryBtn = h('button', {
    type: 'button', class: 'btn btn-danger', id: 'queue-clear-history-btn',
    title: 'Clear completed job history and event history (active queue is not affected)',
  }, 'Clear history');
  const resetClearHistoryConfirm = () => {
    clearHistoryConfirmArmed = false;
    clearTimeout(clearHistoryConfirmTimer);
    clearHistoryConfirmTimer = null;
    if (clearHistoryBtn.isConnected && !clearHistoryBtn.disabled) clearHistoryBtn.textContent = 'Clear history';
  };
  clearHistoryBtn.addEventListener('click', async () => {
    if (clearHistoryBtn.disabled) return;
    if (!clearHistoryConfirmArmed) {
      resetClearConfirm();
      clearHistoryConfirmArmed = true;
      clearHistoryBtn.textContent = 'Confirm clear history';
      clearTimeout(clearHistoryConfirmTimer);
      clearHistoryConfirmTimer = setTimeout(() => {
        resetClearHistoryConfirm();
      }, 5000);
      return;
    }
    clearTimeout(clearHistoryConfirmTimer);
    clearHistoryConfirmTimer = null;
    clearHistoryConfirmArmed = false;
    clearHistoryBtn.disabled = true;
    clearHistoryBtn.textContent = 'Clearing…';
    try {
      const result = await api('/api/queue/history/clear', { method: 'POST', body: {} });
      const removedJobs = Number(result?.removedJobs || 0);
      const removedEvents = Number(result?.removedEvents || 0);
      const total = removedJobs + removedEvents;
      if (total > 0) {
        toast(
          `Cleared ${total} history item${total === 1 ? '' : 's'} (${removedJobs} job${removedJobs === 1 ? '' : 's'}, ${removedEvents} event${removedEvents === 1 ? '' : 's'})`,
          'success',
        );
      } else {
        toast('History is already empty', 'info');
      }
      if (refs) {
        refs.historySearch.value = '';
        refs.historyCategory = 'all';
        refs.historyType = 'all';
        refs.historyFiltersSig = null;
        refs.historyRequest = null;
      }
      await ctx.refreshOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (clearHistoryBtn.isConnected) {
        clearHistoryBtn.disabled = false;
        clearHistoryBtn.textContent = 'Clear history';
      }
    }
  });
  const resetClearConfirm = () => {
    clearConfirmArmed = false;
    clearTimeout(clearConfirmTimer);
    clearConfirmTimer = null;
    if (clearBtn.isConnected && !clearBtn.disabled) clearBtn.textContent = 'Clear queue';
  };
  clearBtn.addEventListener('click', async () => {
    if (clearBtn.disabled) return;
    if (!clearConfirmArmed) {
      resetClearHistoryConfirm();
      clearConfirmArmed = true;
      clearBtn.textContent = 'Confirm clear queue';
      clearTimeout(clearConfirmTimer);
      clearConfirmTimer = setTimeout(() => {
        resetClearConfirm();
      }, 5000);
      return;
    }
    clearTimeout(clearConfirmTimer);
    clearConfirmTimer = null;
    clearConfirmArmed = false;
    clearBtn.disabled = true;
    clearBtn.textContent = 'Clearing…';
    try {
      const result = await api('/api/queue/clear', { method: 'POST', body: {} });
      const cleared = Number(result?.cleared || 0);
      toast(`Cleared ${cleared} active job${cleared === 1 ? '' : 's'}`, cleared > 0 ? 'success' : 'info');
      await ctx.refreshOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (clearBtn.isConnected) {
        clearBtn.disabled = false;
        clearBtn.textContent = 'Clear queue';
      }
    }
  });

  const requeueBtn = h('button', {
    type: 'button', class: 'btn', id: 'queue-requeue-btn',
    title: 'Requeue items according to the library monitor mode setting and current language profile — clears active jobs and queues missing translations for monitored library items',
    'aria-label': 'Requeue items according to the library monitor mode setting and current language profile',
  }, 'Requeue items (monitor mode & profile)');
  requeueBtn.addEventListener('click', async () => {
    if (requeueBtn.disabled) return;
    requeueBtn.disabled = true;
    requeueBtn.textContent = 'Requeueing…';
    try {
      const result = await api('/api/queue/requeue', { method: 'POST', body: {} });
      const summary = queueMissingSummary(result);
      const cleared = Number(result?.cleared || 0);
      const parts = [`Cleared ${cleared} active job${cleared === 1 ? '' : 's'}`, summary.text];
      toast(parts.join(' · '), summary.variant);
      await ctx.refreshOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (requeueBtn.isConnected) {
        requeueBtn.disabled = false;
        requeueBtn.textContent = 'Requeue items (monitor mode & profile)';
      }
    }
  });

  const refreshBtn = h('button', {
    type: 'button', class: 'btn', id: 'queue-refresh-btn',
    onclick: async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = 'Refreshing…';
      try { await ctx.refreshOverview(); } finally {
        if (refreshBtn.isConnected) { refreshBtn.disabled = false; refreshBtn.textContent = 'Refresh'; }
      }
    },
  }, 'Refresh');
  const scanHost = h('div', { class: 'scan-task-host', id: 'scan-task' });
  const activeHost = h('div', { class: 'jobs-list', id: 'active-jobs' });
  const historySearch = h('input', {
    type: 'search', class: 'input', maxlength: 512, placeholder: 'Title, episode, message…',
    oninput: () => updateQueueView(),
  });
  const historyFiltersHost = h('div', { class: 'history-filters', id: 'history-filters' });
  const historyCategorySelect = h('select', {
    id: 'history-filter-category', class: 'input history-filter-select',
    'aria-label': 'Filter history category',
    onchange: () => {
      if (!refs) return;
      refs.historyCategory = historyCategorySelect.value;
      refs.historyType = 'all';
      updateQueueView();
    },
  });
  for (const [value, label] of HISTORY_CATEGORIES) {
    historyCategorySelect.appendChild(h('option', { value }, label));
  }
  const historyTypeLabel = h('span', null, 'Event type');
  const historyTypeSelect = h('select', {
    id: 'history-filter-type', class: 'input history-filter-select',
    'aria-label': 'Filter history by event type or status',
    onchange: () => {
      if (!refs) return;
      refs.historyType = historyTypeSelect.value;
      updateQueueView();
    },
  });
  historyFiltersHost.append(
    h('label', { class: 'history-filter-field' },
      h('span', null, 'Show'), historyCategorySelect),
    h('label', { class: 'history-filter-field' },
      historyTypeLabel, historyTypeSelect),
    h('label', { class: 'history-filter-field history-search' },
      h('span', null, 'Search all saved history'), historySearch));
  const historyHost = h('div', { class: 'history-host', id: 'job-history' });
  const backToTop = h('button', {
    type: 'button', class: 'btn history-top', hidden: true,
    onclick: () => {
      window.scrollTo(0, 0);
      viewEl.querySelector('h1').focus({ preventScroll: true });
    },
  }, '↑ Back to top');

  viewEl.appendChild(h('div', { class: 'page queue-page' },
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { tabindex: -1 }, 'Queue'),
        h('p', { class: 'subtitle' }, 'Active translation, context, and file scan tasks, plus recent history.')),
      h('div', { class: 'actions' }, queueMissingBtn, queueMismatchBtn, requeueBtn, clearBtn, clearHistoryBtn, refreshBtn)),
    h('section', { class: 'form-section' }, h('h2', null, 'Active jobs'), scanHost, activeHost),
    h('section', { class: 'form-section' }, h('h2', null, 'History'),
      historyFiltersHost, historyHost, backToTop)));

  refs = {
    ctx,
    scanHost,
    scanSig: null,
    activeHost,
    historyFiltersHost, historySearch,
    historyCategorySelect,
    historyTypeLabel,
    historyTypeSelect,
    historyFiltersSig: null,
    historyCategory: 'all',
    historyType: 'all',
    historyHost,
    backToTop,
    activeSig: null,
    jobRefs: new Map(),
  };
  state.activeView = { type: 'queue', onOverview: updateQueueView };
  document.title = 'Queue · subtitle-translatarr';
  updateQueueView();
  window.scrollTo(0, 0);
}

function buildScanTaskCard(scan) {
  const percent = scan.total > 0 ? Math.max(0, Math.min(100, Math.floor((scan.done / scan.total) * 100))) : null;
  const cancelling = Boolean(scan.cancelling);
  const barWrap = h('div', {
    class: `progress${percent === null ? ' indeterminate' : ''}`,
    role: 'progressbar',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'aria-label': 'File scan progress',
  });
  if (percent !== null) barWrap.setAttribute('aria-valuenow', String(percent));
  const bar = h('div', { class: 'progress-bar' });
  if (percent !== null) bar.style.width = `${percent}%`;
  barWrap.appendChild(bar);
  const metaBits = [];
  if (percent !== null) metaBits.push(`${percent}%`);
  if (scan.total > 0) metaBits.push(`${scan.done}/${scan.total} files`);
  metaBits.push(cancelling
    ? 'stopping scan — finished files are saved; unfinished files stay unscanned'
    : 'probing subtitle tracks and sidecar files');
  const cancelBtn = h('button', {
    type: 'button', class: 'btn btn-sm btn-danger', id: 'cancel-scan-btn',
    disabled: cancelling,
    onclick: () => {
      if (cancelBtn.disabled) return;
      refs?.ctx?.cancelScan?.(cancelBtn);
    },
  }, cancelling ? 'Cancelling…' : 'Cancel');
  return h('article', { class: 'card job-card scan-card', dataset: { jobId: 'library-scan' } },
    h('div', { class: 'job-head' },
      h('div', { class: 'job-head-main' },
        h('div', { class: 'job-title' },
          badge('File scan', 'badge-info'),
          h('span', null, 'Library files')),
        h('div', { class: 'badge-row' }, badge(cancelling ? 'Cancelling' : 'Running', 'badge-running')),
        h('div', { class: 'job-details' },
          h('span', null, scan.force
            ? 'Force rescan — ffprobe + sidecar scan for all media files'
            : 'Fast ffprobe + sidecar scan for all unscanned media files'))),
      h('div', { class: 'actions' }, cancelBtn)),
    h('div', { class: 'job-card-progress' },
      h('div', { class: 'job-progress' },
        barWrap,
        h('div', { class: 'progress-meta' }, metaBits.join(' · ')))));
}

function buildTitleScanCard(titleScan) {
  const titleId = titleScan && titleScan.titleId != null ? String(titleScan.titleId) : '';
  const titleName = (titleScan && titleScan.titleName) || 'Rescanning title';
  const barWrap = h('div', {
    class: 'progress indeterminate',
    role: 'progressbar',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'aria-label': `Title rescan progress: ${titleName}`,
  }, h('div', { class: 'progress-bar' }));
  const card = h('article', {
    class: 'card job-card scan-card title-scan-card',
    dataset: { jobId: `title-scan:${titleId}` },
  },
  h('div', { class: 'job-head' },
    h('div', { class: 'job-head-main' },
      h('div', { class: 'job-title' },
        badge('Title rescan', 'badge-info'),
        h('span', null, titleName)),
      h('div', { class: 'badge-row' }, badge('Scanning', 'badge-running')),
      h('div', { class: 'job-details' },
        h('span', null, 'Rescanning title files and probing subtitle tracks')))),
  h('div', { class: 'job-card-progress' },
    h('div', { class: 'job-progress' },
      barWrap,
      h('div', { class: 'progress-meta' }, 'Rescanning title files and probing subtitle tracks'))));
  if (titleId) makeNavigable(card, `#/titles/${encodeURIComponent(titleId)}`, 'job-card-link');
  return card;
}

function usedContextText(job) {
  const ctx = job && job.usedContext;
  if (!ctx) return '';
  const title = ctx.titleName || job.titleName || 'Untitled';
  const label = ctx.seasonLabel ? `${title} — ${ctx.seasonLabel}` : title;
  return ctx.hasProfile ? `Used context: ${label}` : `Used context: none (${label})`;
}

function buildUsedContextLink(job) {
  const ctx = job && job.usedContext;
  if (!ctx || !ctx.link) return null;
  const season = ctx.seasonLabel || 'season';
  return h('a', {
    class: 'queue-context-link',
    href: ctx.link,
    title: ctx.hasProfile
      ? `Open ${season} context in the title card`
      : `Open ${season} in the title card to add context`,
  }, usedContextText(job));
}

function buildActiveJobCard(job) {
  const active = job.state === 'queued' || job.state === 'running';
  const cancelBtn = active ? h('button', {
    type: 'button', class: 'btn btn-sm btn-danger', id: `cancel-${job.id}`,
    onclick: () => refs.ctx.cancelJob(job.id, cancelBtn),
  }, 'Cancel') : null;
  const contextLink = buildUsedContextLink(job);
  const targetHref = jobTargetHref(job);
  const titleText = `${job.titleName || 'Untitled'}${job.episodeLabel ? ` — ${job.episodeLabel}` : ''}`;

  const progressHost = h('div', { class: 'job-card-progress' }, buildProgress(job));
  const card = h('article', { class: 'card job-card', dataset: { jobId: job.id } },
    h('div', { class: 'job-head' },
      h('div', { class: 'job-head-main' },
        h('div', { class: 'job-title' },
          badge(typeLabel(job.type), typeBadgeClass(job.type)),
          job.manual ? badge('manual', 'badge-accent') : null,
          targetHref
            ? h('a', { class: 'job-title-link', href: targetHref }, titleText)
            : h('span', null, titleText)),
        h('div', { class: 'badge-row' },
          badge(stateLabel(job.state), stateBadgeClass(job.state)),
          job.kind ? badge(kindLabel(job.kind), 'badge-muted') : null),
        contextLink ? h('div', { class: 'job-details queue-context-row' }, contextLink) : null,
        h('div', { class: 'job-details' },
          job.trackLabel ? h('span', null, job.trackLabel) : null,
          job.sourceLanguage ? h('span', null, sourceLanguageSummary(job.sourceLanguage)) : null,
          job.filePath ? h('span', { class: 'mono' }, job.filePath) : null),
        h('div', { class: 'job-details' },
          job.createdAt ? h('span', null, `Created ${formatDate(job.createdAt)}`) : null,
          job.startedAt ? h('span', null, `Started ${formatDate(job.startedAt)}`) : null)),
      cancelBtn ? h('div', { class: 'actions' }, cancelBtn) : null),
    progressHost,
    job.error ? h('p', { class: 'job-error' }, job.error) : null,
    job.reason && job.state !== 'running' ? h('p', { class: 'small muted' }, job.reason) : null);
  makeNavigable(card, targetHref, 'job-card-link');
  return { card, progressHost };
}

const HISTORY_PAGE = 10;

function checkHistoryPosition() {
  if (!refs?.historyHost.isConnected) return;
  const section = refs.sections?.limit;
  refs.backToTop.hidden = !section || window.scrollY < 320;
  if (section) section.loadNext();
}

window.addEventListener('scroll', checkHistoryPosition, { passive: true });
window.addEventListener('resize', checkHistoryPosition);
const appHeader = document.getElementById('app-header');

function historySection(label, key, count, items, columns, renderRow) {
  const owner = refs;
  let section = owner.sections[key];
  if (!items.length) {
    section?.root.remove();
    delete owner.sections[key];
    return;
  }
  if (!section) {
    const counter = h('span', { class: 'history-count', 'aria-live': 'polite' });
    const body = h('tbody');
    const table = h('table', { class: 'table history-table events-table' },
      h('thead', null, h('tr', null, columns.map((name) => h('th', { scope: 'col' }, name)))), body);
    const viewport = h('div', {
      class: 'table-wrap history-list', role: 'region', 'aria-label': label,
    }, table);
    const root = h('section', { class: 'history-section' },
      h('h3', { class: 'history-subhead' }, label, counter), viewport);
    owner.historyHost.append(root);
    section = owner.sections[key] = { root, counter, viewport, body, rows: [] };
    const loadNext = () => {
      if (refs !== owner || !viewport.isConnected || !viewport.clientHeight) return;
      if (section.rows.length >= section.count || owner[key] > section.rows.length) return;
      if (viewport.getBoundingClientRect().bottom > window.innerHeight + 240) return;
      owner[key] = section.rows.length + HISTORY_PAGE;
      counter.textContent = 'Loading older entries...';
      requestHistory(state.overview);
    };
    section.loadNext = loadNext;
  }

  // Preserve scroll position, keyboard focus and selected text when appending a page.
  const { body } = section;
  const rows = items.map((item) => JSON.stringify(item));
  const append = section.rows.every((row, i) => row === rows[i]);
  if (append) {
    body.append(...items.slice(section.rows.length).map(renderRow));
  } else {
    const top = appHeader.offsetHeight + body.parentElement.tHead.offsetHeight;
    const anchor = body.getBoundingClientRect().top < top
      ? [...body.rows].find((row) => row.getBoundingClientRect().bottom > top) : null;
    const anchorId = anchor?.dataset.id;
    const offset = anchor?.getBoundingClientRect().top;
    body.replaceChildren(...items.map(renderRow));
    if (anchorId) {
      const index = items.findIndex((item) => item.id === anchorId);
      if (index >= 0) window.scrollBy(0, body.rows[index].getBoundingClientRect().top - offset);
    }
  }
  items.forEach((item, index) => { body.rows[index].dataset.id = item.id; });
  section.rows = rows;
  section.count = count;
  section.counter.textContent = items.length + ' of ' + count;
  requestAnimationFrame(checkHistoryPosition);
}

function updateQueueView() {
  if (!state.activeView || state.activeView.type !== 'queue' || !refs) return;
  const overview = state.overview;
  if (!overview) {
    if (refs.activeSig !== '__loading__') {
      refs.activeSig = '__loading__';
      clear(refs.activeHost);
      refs.activeHost.appendChild(h('div', { class: 'card loading-card' }, 'Loading queue…'));
    }
    return;
  }

  const activeJobs = Array.isArray(overview.activeJobs) ? overview.activeJobs : [];
  const scan = overview.libraryScan || { running: false, cancelling: false, done: 0, total: 0 };
  const scanRunning = Boolean(scan.running);
  const titleScans = Array.isArray(scan.titleScans) ? scan.titleScans : [];
  const scanSig = JSON.stringify({
    running: scanRunning,
    cancelling: Boolean(scan.cancelling),
    done: scan.done,
    total: scan.total,
    force: Boolean(scan.force),
    titleScans: titleScans.map((entry) => ({
      titleId: entry && entry.titleId != null ? String(entry.titleId) : '',
      titleName: entry && entry.titleName ? entry.titleName : '',
    })),
  });
  if (scanSig !== refs.scanSig) {
    refs.scanSig = scanSig;
    clear(refs.scanHost);
    if (scanRunning) refs.scanHost.appendChild(buildScanTaskCard(scan));
    for (const titleScan of titleScans) {
      refs.scanHost.appendChild(buildTitleScanCard(titleScan));
    }
  }

  // Active jobs: rebuild only when structure changes; update progress in place.
  const activeSig = JSON.stringify({
    scanRunning,
    titleScans: titleScans.map((entry) => (entry && entry.titleId != null ? String(entry.titleId) : '')),
    jobs: activeJobs.map((job) => ({
    id: job.id, type: job.type, state: job.state, titleId: job.titleId, titleName: job.titleName,
    kind: job.kind, episodeLabel: job.episodeLabel, seasonNumber: job.seasonNumber, seasonLabel: job.seasonLabel,
    filePath: job.filePath, trackLabel: job.trackLabel, sourceLanguage: job.sourceLanguage || null,
    replaceMismatch: job.replaceMismatch || false,
    manual: job.manual, createdAt: job.createdAt, startedAt: job.startedAt, error: job.error, reason: job.reason,
    usedContext: job.usedContext || null,
    targetHref: jobTargetHref(job),
  })) });
  if (activeSig !== refs.activeSig) {
    const activeEl = document.activeElement;
    const activeInList = activeEl && refs.activeHost.contains(activeEl);
    const activeId = activeInList ? activeEl.id : null;
    refs.activeSig = activeSig;
    clear(refs.activeHost);
    refs.jobRefs = new Map();
    if (activeJobs.length === 0) {
      if (!scanRunning && titleScans.length === 0) {
        refs.activeHost.appendChild(h('div', { class: 'card empty-state' }, h('p', null, 'No active jobs.')));
      }
    } else {
      for (const job of activeJobs) {
        const built = buildActiveJobCard(job);
        refs.jobRefs.set(job.id, built);
        refs.activeHost.appendChild(built.card);
      }
    }
    if (activeId) {
      const restore = document.getElementById(activeId);
      if (restore && refs.activeHost.contains(restore)) restore.focus({ preventScroll: true });
    }
  } else {
    for (const job of activeJobs) {
      const ref = refs.jobRefs.get(job.id);
      if (!ref) continue;
      clear(ref.progressHost);
      ref.progressHost.appendChild(buildProgress(job));
    }
  }

  requestHistory(overview);
}

function requestHistory(overview) {
  const owner = refs;
  const category = owner.historyCategory;
  const type = owner.historyType;
  const q = owner.historySearch.value.trim();
  const filters = JSON.stringify([category, type, q]);
  const changed = filters !== owner.historyQuery;
  if (changed) {
    owner.historyQuery = filters;
    owner.limit = HISTORY_PAGE;
    owner.sections = {};
  }
  const params = new URLSearchParams({ category, type, q, eventLimit: owner.limit, jobLimit: owner.limit });
  // Active progress polls do not change history. Refresh only on new or cleared records.
  const signature = JSON.stringify([params.toString(), overview.events?.[0]?.id,
    overview.events?.length, overview.history?.[0]?.id, overview.history?.length]);
  if (owner.historyRequest?.signature === signature) return;
  clearTimeout(owner.historyTimer);
  const request = { signature };
  owner.historyRequest = request;
  const current = () => owner === refs && owner.historyRequest === request && owner.historyHost.isConnected;
  if (changed) {
    owner.historyHost.textContent = q ? 'Searching all saved history...' : 'Loading history...';
  }
  owner.historyHost.setAttribute('aria-busy', 'true');
  owner.historyTimer = setTimeout(async () => {
    if (!current()) return;
    try {
      const result = await api('/api/queue/history?' + params);
      if (!current()) return;
      syncHistoryFilters(result.types);
      renderHistory(result, category, q);
    } catch (error) {
      if (!current()) return;
      owner.sections = {};
      owner.historyHost.replaceChildren(h('p', { class: 'form-error' }, 'Could not load history. ' + error.message),
        h('button', { class: 'btn btn-sm', onclick: () => {
          owner.historyRequest = null;
          updateQueueView();
        } }, 'Retry'));
    } finally {
      if (current()) owner.historyHost.removeAttribute('aria-busy');
    }
  }, changed && q ? 250 : 0);
}

function renderHistory({ events: eventPage, history: jobPage, eventCount, jobCount }, category, query) {
  if (!refs.sections.limit) clear(refs.historyHost);
  const sourceLabel = (source) => ({
    sonarr: 'Sonarr', radarr: 'Radarr', bazarr: 'Bazarr', queue: 'Queue',
    library: 'Library', app: 'App',
  }[source] || source || '—');
  // The first N records from each source contain the first N of their union.
  const entries = [
    ...eventPage.map(event => ({ id: 'event:' + event.id, at: event.at, event })),
    ...jobPage.map(job => ({ id: 'job:' + job.id, at: job.finishedAt || job.createdAt, job })),
  ].sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)).slice(0, refs.limit);
  historySection('Activity', 'limit', eventCount + jobCount, entries,
    ['Time', 'Source', 'Event', 'What happened', 'Result'], ({ event, job }) => {
      if (job) return renderCompletedJob(job);
      const ok = event.ok !== false;
      const notification = event.kind === 'notification' || event.kind === 'notice';
      const variant = event.variant || (ok ? 'success' : 'error');
      const isError = !ok || variant === 'error' || Boolean(event.error);
      const warning = !isError && ['warning', 'warn'].includes(variant);
      const resultLabel = notification
        ? (isError ? 'Error' : (variant === 'success' ? 'Success' : 'Notice'))
        : (isError ? 'Error' : 'OK');
      const result = h('td', { class: 'history-result-cell' });
      result.appendChild(badge(warning ? 'Warning' : resultLabel, isError ? 'badge-danger' : warning ? 'badge-warning' : 'badge-success'));
      if (event.error) result.appendChild(h('div', { class: 'small form-error' }, event.error));
      const href = event.target && event.target.href ? event.target.href : null;
      const summaryText = event.summary || '—';
      const copyBtn = event.summary
        ? h('button', {
            type: 'button', class: 'btn btn-sm copy-message-btn', 'data-no-nav': 'true',
            title: 'Copy message', 'aria-label': 'Copy what happened message',
            onclick: (clickEvent) => {
              clickEvent.stopPropagation();
              copyText(summaryText);
            },
          }, 'Copy')
        : null;
      const summaryCell = h('td', { class: 'details history-message-cell', 'data-no-nav': 'true' },
        h('div', { class: 'history-message-row' },
          h('span', { class: 'history-message' }, summaryText),
          copyBtn));
      const row = h('tr', null,
        h('td', { class: 'nowrap' }, formatDate(event.at)),
        h('td', { class: 'nowrap' }, badge(sourceLabel(event.source), event.kind === 'queue' ? 'badge-muted' : 'badge-info')),
        h('td', { class: 'nowrap' }, event.eventType || '—'),
        summaryCell,
        result);
      return makeNavigable(row, href, 'history-row-link');
    });
  if (!eventPage.length && !jobPage.length) {
    let message = 'No history matches these filters.';
    if (query) message = 'No matching history. Try another search or change the filters.';
    else if (category === 'all') message = 'No history yet.';
    else if (category === 'errors') message = 'No errors match this filter.';
    refs.historyHost.appendChild(h('div', { class: 'card empty-state' }, h('p', null, message)));
  }
}

function renderCompletedJob(job) {
  const details = h('td', { class: 'details' });
  if (job.error) details.appendChild(h('span', { class: 'detail-line form-error' }, job.error));
  if (job.reason) details.appendChild(h('span', { class: 'detail-line muted' }, job.reason));
  if (job.outputPath) details.appendChild(h('span', { class: 'detail-line mono' }, job.outputPath));
  const warnings = Array.isArray(job.warnings) ? job.warnings : [];
  for (const warning of warnings) {
    details.appendChild(h('span', { class: 'detail-line detail-warning' }, `Warning: ${warning}`));
  }
  const sourceLine = job.sourceLanguage ? sourceLanguageSummary(job.sourceLanguage) : '';
  if (sourceLine) details.appendChild(h('span', { class: 'detail-line source-language-line' }, sourceLine));
  if (job.verification) {
    const meta = verificationBadgeMeta(job.verification);
    const summaryText = verificationSummaryText(job.verification);
    details.appendChild(h('span', { class: 'detail-line verification-detail' },
      badge(meta.label, meta.variant),
      summaryText ? h('span', { class: 'small' }, summaryText) : null));
  }
  if (!job.error && !job.reason && !job.outputPath && warnings.length === 0 && !sourceLine && !job.verification) {
    details.appendChild(h('span', { class: 'muted' }, '—'));
  }
  const contextLink = buildUsedContextLink(job);
  const targetHref = jobTargetHref(job);
  const titleText = job.titleName || 'Untitled';
  details.prepend(h('div', { class: 'cell-stack' },
    targetHref
      ? h('a', { class: 'track-title job-title-link', href: targetHref }, titleText)
      : h('span', { class: 'track-title' }, titleText),
    h('span', { class: 'sub' }, job.episodeLabel || ''),
    contextLink ? h('span', { class: 'sub' }, contextLink) : null,
    job.trackLabel ? h('span', { class: 'sub' }, job.trackLabel) : null,
    job.filePath ? h('span', { class: 'sub mono' }, job.filePath) : null));
  const row = h('tr', null,
    h('td', { class: 'nowrap' }, formatDate(job.finishedAt || job.createdAt)),
    h('td', null, badge('Job', 'badge-muted')),
    h('td', null, badge(typeLabel(job.type), typeBadgeClass(job.type)),
      job.manual ? badge('manual', 'badge-accent') : null),
    details,
    h('td', null, badge(stateLabel(job.state), stateBadgeClass(job.state)),
      warnings.length ? badge('Warning', 'badge-warning') : null));
  return makeNavigable(row, targetHref, 'history-row-link');
}

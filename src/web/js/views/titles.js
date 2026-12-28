// Titles page: client-side search/kind filter, sorting, posters and arr pull.

import { h, clear, badge, formatDate, kindLabel, toast, queueMissingSummary } from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';

let gridHost = null;
let gridSig = null;
let gridRefs = new Map();
let filterButtons = {};
let ctxRef = null;

const SORT_OPTIONS = [
  ['name-asc', 'Name A–Z'],
  ['name-desc', 'Name Z–A'],
  ['year-desc', 'Newest first'],
  ['year-asc', 'Oldest first'],
  ['updated-desc', 'Recently updated'],
];

export function renderTitlesView(ctx) {
  const viewEl = document.getElementById('view');
  if (!viewEl) return;
  clear(viewEl);
  ctxRef = ctx || null;
  gridHost = null;
  gridSig = null;
  gridRefs = new Map();
  filterButtons = {};

  const searchInput = h('input', {
    type: 'search', id: 'title-search', class: 'input search-input',
    placeholder: 'Filter titles…', 'aria-label': 'Filter titles by name', autocomplete: 'off',
    oninput: () => {
      if (!state.activeView || state.activeView.type !== 'titles') return;
      state.activeView.search = searchInput.value;
      updateTitlesGrid();
    },
  });
  const filterDefs = [['all', 'All'], ['series', 'Series'], ['movie', 'Movies']];
  const filterTabs = h('div', { class: 'filter-tabs', role: 'group', 'aria-label': 'Filter by kind' });
  for (const [value, label] of filterDefs) {
    const btn = h('button', {
      type: 'button', class: `filter-tab${value === 'all' ? ' active' : ''}`,
      'aria-pressed': value === 'all' ? 'true' : 'false',
      onclick: () => {
        if (!state.activeView || state.activeView.type !== 'titles') return;
        state.activeView.filter = value;
        updateTitleFilterTabs();
        updateTitlesGrid();
      },
    }, label);
    filterButtons[value] = btn;
    filterTabs.appendChild(btn);
  }

  const sortSelect = h('select', {
    id: 'title-sort', class: 'input sort-select', 'aria-label': 'Sort titles',
    onchange: () => {
      if (!state.activeView || state.activeView.type !== 'titles') return;
      state.activeView.sort = sortSelect.value;
      updateTitlesGrid();
    },
  });
  for (const [value, label] of SORT_OPTIONS) {
    const option = h('option', { value }, label);
    if (value === 'name-asc') option.selected = true;
    sortSelect.appendChild(option);
  }

  const scanAllBtn = h('button', {
    type: 'button', class: 'btn', id: 'scan-all-btn',
    title: 'Probe all unscanned media files for subtitle tracks in the background',
  }, 'Scan all files');
  scanAllBtn.addEventListener('click', async () => {
    if (scanAllBtn.disabled) return;
    scanAllBtn.disabled = true;
    scanAllBtn.textContent = 'Starting…';
    try {
      const result = await api('/api/library/scan', { method: 'POST', body: {} });
      if (result && result.started) {
        toast(`Scanning ${result.files} file${result.files === 1 ? '' : 's'} in background…`, 'success');
      } else {
        toast('All files are already scanned.', 'info');
      }
      await ctxRef?.refreshOverview?.();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (scanAllBtn.isConnected) {
        scanAllBtn.disabled = false;
        scanAllBtn.textContent = 'Scan all files';
      }
    }
  });

  const rescanAllBtn = h('button', {
    type: 'button', class: 'btn', id: 'rescan-all-btn',
    title: 'Probe all media files again for subtitle tracks in the background (force rescan, including already scanned files)',
  }, 'Rescan all files');
  rescanAllBtn.addEventListener('click', async () => {
    if (rescanAllBtn.disabled) return;
    rescanAllBtn.disabled = true;
    rescanAllBtn.textContent = 'Starting…';
    try {
      const result = await api('/api/library/scan', { method: 'POST', body: { force: true } });
      const files = Number(result?.files || 0);
      if (result && result.started && files > 0) {
        toast(`Rescanning ${files} file${files === 1 ? '' : 's'} in background…`, 'success');
      } else {
        toast('No media files to rescan.', 'info');
      }
      await ctxRef?.refreshOverview?.();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (rescanAllBtn.isConnected) {
        rescanAllBtn.disabled = false;
        rescanAllBtn.textContent = 'Rescan all files';
      }
    }
  });

  const pullBtn = h('button', {
    type: 'button', class: 'btn btn-primary', id: 'pull-arr-btn',
    title: 'Fetch all series and movies from the configured Sonarr/Radarr API connections',
  }, 'Pull from Sonarr/Radarr');
  pullBtn.addEventListener('click', async () => {
    if (pullBtn.disabled) return;
    pullBtn.disabled = true;
    pullBtn.textContent = 'Pulling…';
    try {
      const result = await api('/api/arr/sync', { method: 'POST', body: {} });
      const parts = [];
      for (const key of ['sonarr', 'radarr']) {
        const entry = result && result[key];
        if (!entry) continue;
        const label = key === 'sonarr' ? 'Sonarr' : 'Radarr';
        if (entry.error) parts.push(`${label}: ${entry.error}`);
        else if (entry.configured) parts.push(`${label}: ${entry.count} titles, ${entry.files ?? 0} files`);
      }
      if (result && result.ok) {
        toast(`Titles pulled${parts.length ? ` (${parts.join(', ')})` : ''}`, 'success');
      } else {
        toast(parts.join('; ') || 'Title pull completed with errors.', 'error');
      }
      await ctxRef?.refreshOverview?.();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (pullBtn.isConnected) {
        pullBtn.disabled = false;
        pullBtn.textContent = 'Pull from Sonarr/Radarr';
      }
    }
  });

  gridHost = h('div', { class: 'titles-host', id: 'titles-host' });
  viewEl.appendChild(h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', null, 'Titles'),
        h('p', { class: 'subtitle' }, 'Series and movies from Sonarr, Radarr, and Bazarr webhooks.')),
      h('div', { class: 'actions' }, scanAllBtn, rescanAllBtn, pullBtn)),
    h('div', { class: 'toolbar' },
      searchInput,
      h('div', { class: 'toolbar-controls' }, filterTabs, sortSelect)),
    gridHost));

  state.activeView = { type: 'titles', search: '', filter: 'all', sort: 'name-asc', onOverview: updateTitlesGrid };
  document.title = 'Titles · subtitle-translatarr';
  updateTitlesGrid();
  window.scrollTo(0, 0);
}

function updateTitleFilterTabs() {
  if (!state.activeView || state.activeView.type !== 'titles') return;
  for (const [value, btn] of Object.entries(filterButtons)) {
    const active = value === state.activeView.filter;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function compareNames(a, b) {
  return String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' });
}

function sortTitles(list, sort) {
  const copy = list.slice();
  switch (sort) {
    case 'name-desc':
      copy.sort((a, b) => compareNames(b, a));
      break;
    case 'year-desc':
      copy.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0) || compareNames(a, b));
      break;
    case 'year-asc':
      copy.sort((a, b) => (Number(a.year) || 0) - (Number(b.year) || 0) || compareNames(a, b));
      break;
    case 'updated-desc':
      copy.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || compareNames(a, b));
      break;
    default:
      copy.sort(compareNames);
  }
  return copy;
}

function buildPoster(title) {
  const initial = String(title.title || '?').trim().charAt(0).toUpperCase() || '?';
  const fallback = h('span', { class: 'title-card-poster-fallback', 'aria-hidden': 'true' }, initial);
  const wrap = h('div', { class: 'title-card-poster' }, fallback);
  if (title.poster) {
    const img = h('img', {
      class: 'title-card-poster-img', src: title.poster, alt: '', loading: 'lazy',
      decoding: 'async', referrerpolicy: 'no-referrer',
    });
    img.addEventListener('error', () => {
      if (img.parentNode) img.parentNode.removeChild(img);
    });
    wrap.appendChild(img);
  }
  return wrap;
}

function updateTitlesGrid() {
  if (!state.activeView || state.activeView.type !== 'titles' || !gridHost) return;
  const overview = state.overview;
  if (!overview) {
    if (gridSig !== '__loading__') {
      gridSig = '__loading__';
      clear(gridHost);
      gridHost.appendChild(h('div', { class: 'card loading-card' }, 'Loading titles…'));
    }
    return;
  }

  const allTitles = overview.titles || [];
  const query = state.activeView.search.trim().toLowerCase();
  const filter = state.activeView.filter;
  const sort = state.activeView.sort || 'name-asc';
  const filtered = sortTitles(allTitles.filter((title) => {
    if (filter !== 'all' && title.kind !== filter) return false;
    if (query && !String(title.title || '').toLowerCase().includes(query)) return false;
    return true;
  }), sort);
  const sig = JSON.stringify({ query, filter, sort, all: allTitles });
  if (sig === gridSig) return;
  gridSig = sig;

  const active = document.activeElement;
  const activeCard = active && gridHost.contains(active) && active.closest ? active.closest('[data-title-id]') : null;
  const activeTitleId = activeCard ? activeCard.getAttribute('data-title-id') : null;

  clear(gridHost);
  gridRefs = new Map();
  if (allTitles.length === 0) {
    gridHost.appendChild(h('div', { class: 'card empty-state' },
      h('h2', null, 'No titles yet'),
      h('p', null, 'Configure Sonarr/Radarr API connections in Settings → Connections and press "Pull from Sonarr/Radarr", or add webhook connections so new titles arrive automatically.'),
      h('a', { class: 'btn btn-primary', href: '#/settings' }, 'Open Settings')));
    return;
  }
  if (filtered.length === 0) {
    gridHost.appendChild(h('div', { class: 'card empty-state' },
      h('h2', null, 'No matching titles'),
      h('p', null, 'Try a different search or filter.')));
    return;
  }

  const grid = h('div', { class: 'titles-grid' });
  for (const title of filtered) {
    const badges = h('div', { class: 'badge-row' },
      badge(`${title.fileCount ?? 0} ${title.fileCount === 1 ? 'file' : 'files'}`, 'badge-muted'));
    if (title.missingTargetCount > 0) {
      badges.appendChild(badge(`${title.missingTargetCount} need translation`, 'badge-warning'));
    }
    if (title.targetPresentCount > 0) badges.appendChild(badge('target subs present', 'badge-success'));
    if (title.unscannedCount > 0) badges.appendChild(badge(`${title.unscannedCount} unscanned`, 'badge-muted'));
    const readyLabels = Array.isArray(title.contextReadyLabels) ? title.contextReadyLabels : [];
    const staleLabels = Array.isArray(title.contextStaleLabels) ? title.contextStaleLabels : [];
    if (readyLabels.length > 0) {
      const readyBadge = badge(`Context ready: ${readyLabels.join(', ')}`, 'badge-info');
      readyBadge.classList.add('title-card-context-badge');
      readyBadge.title = `Context/glossary ready for ${readyLabels.join(', ')}`;
      badges.appendChild(readyBadge);
    } else if (title.hasContext && staleLabels.length === 0) {
      const readyBadge = badge('Context ready', 'badge-info');
      readyBadge.classList.add('title-card-context-badge');
      badges.appendChild(readyBadge);
    }
    if (staleLabels.length > 0) {
      const staleBadge = badge(`Context stale: ${staleLabels.join(', ')}`, 'badge-warning');
      staleBadge.classList.add('title-card-context-badge');
      staleBadge.title = `Context exists for ${staleLabels.join(', ')} but targets another language; regenerate for the current target`;
      badges.appendChild(staleBadge);
    }
    if (title.queuedCount > 0) badges.appendChild(badge(`${title.queuedCount} queued`, 'badge-info'));
    if (title.runningCount > 0) badges.appendChild(badge(`${title.runningCount} running`, 'badge-running'));

    const queueable = Number(title.queueableMissingCount ?? 0);
    const unscanned = Number(title.unscannedCount ?? 0);
    const queueBtn = h('button', {
      type: 'button', class: 'btn btn-sm title-card-queue-btn',
      id: `queue-title-${title.id}`,
      disabled: queueable === 0,
      title: queueable > 0
        ? `Queue ${queueable} file${queueable === 1 ? '' : 's'} missing a target-language subtitle for this title`
        : (unscanned > 0 && title.missingTargetCount > 0
          ? `${unscanned} unscanned file(s) — run "Scan all files" first`
          : (title.missingTargetCount > 0
            ? 'Missing files have no matching source-language track'
            : 'No missing target-language subtitles')),
    }, queueable > 0 ? `Queue missing (${queueable})` : 'Queue missing');
    queueBtn.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (queueBtn.disabled) return;
      queueBtn.disabled = true;
      queueBtn.textContent = 'Queueing…';
      try {
        const result = await api('/api/queue/missing', { method: 'POST', body: { titleId: title.id } });
        const summary = queueMissingSummary(result);
        toast(summary.text, summary.variant);
        await ctxRef?.refreshOverview?.();
      } catch (err) {
        toast(err.message, 'error');
        if (queueBtn.isConnected) {
          queueBtn.disabled = false;
          queueBtn.textContent = `Queue missing (${queueable})`;
        }
      }
    });

    const link = h('a', {
      class: 'title-card-link', href: `#/titles/${encodeURIComponent(title.id)}`,
    },
    buildPoster(title),
    h('div', { class: 'title-card-top' },
      badge(kindLabel(title.kind), title.kind === 'movie' ? 'badge-context' : 'badge-info'),
      badge(title.source || 'unknown', 'badge-muted'),
      h('span', { class: 'title-card-year' }, title.year ? String(title.year) : 'Year unknown')),
    h('h3', null, title.title || 'Untitled'),
    badges,
    title.lastEventAt ? h('div', { class: 'title-card-foot' }, `Last event: ${formatDate(title.lastEventAt)}`) : null);
    const card = h('article', {
      class: 'title-card',
      dataset: { titleId: title.id },
    }, link, h('div', { class: 'title-card-actions' }, queueBtn));
    gridRefs.set(title.id, card);
    grid.appendChild(card);
  }
  gridHost.appendChild(grid);

  if (activeTitleId && gridRefs.has(activeTitleId)) {
    gridRefs.get(activeTitleId).focus({ preventScroll: true });
  }
}

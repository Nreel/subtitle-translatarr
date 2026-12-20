// DOM construction, formatting, badges, progress bars, toasts, clipboard.

import { notify } from './notifications.js';

export function appendChildren(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

export function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === 'checked' || key === 'disabled' || key === 'selected' ||
                 key === 'hidden' || key === 'readOnly' || key === 'required' || key === 'multiple') {
        node[key] = Boolean(value);
      } else if (key === 'value') {
        node.value = value;
      } else {
        node.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

export function clear(node) {
  while (node && node.firstChild) node.removeChild(node.firstChild);
}

export function makeSelect(options, value, attrs) {
  const select = h('select', attrs);
  for (const opt of options || []) {
    const option = h('option', { value: opt.value }, opt.label);
    if (String(opt.value) === String(value ?? '')) option.selected = true;
    select.appendChild(option);
  }
  if (select.selectedIndex === -1 && select.options.length > 0) select.selectedIndex = 0;
  return select;
}

export function deepClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

export function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

export function parseOptionalNumber(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export function parseOptionalInt(value) {
  const number = parseOptionalNumber(value);
  return number === null ? null : Math.round(number);
}

export function parseBool(value) {
  const text = String(value ?? '').trim().toLowerCase();
  return text === 'true' || text === 'yes' || text === '1' || text === 'y' || text === 'on';
}

export function clampPercent(value) {
  return Math.max(0, Math.min(100, value));
}

export function progressPercent(job) {
  const progress = job && job.progress ? job.progress : {};
  if (typeof progress.percent === 'number' && Number.isFinite(progress.percent)) {
    return clampPercent(progress.percent);
  }
  if (typeof progress.done === 'number' && typeof progress.total === 'number' && progress.total > 0) {
    return clampPercent((progress.done / progress.total) * 100);
  }
  return null;
}

export function badge(text, variant) {
  return h('span', { class: `badge ${variant || ''}`.trim() }, text);
}

export function typeLabel(type) {
  if (type === 'context') return 'Context';
  if (type === 'verify') return 'Language check';
  return 'Translation';
}

export function typeBadgeClass(type) {
  if (type === 'context') return 'badge-context';
  if (type === 'verify') return 'badge-verify';
  return 'badge-translate';
}

export function stateLabel(jobState) {
  switch (jobState) {
    case 'queued': return 'Queued';
    case 'running': return 'Running';
    case 'done': return 'Done';
    case 'failed': return 'Failed';
    case 'cancelled': return 'Cancelled';
    case 'skipped': return 'Skipped';
    default: return String(jobState || 'Unknown');
  }
}

export function stateBadgeClass(jobState) {
  switch (jobState) {
    case 'queued': return 'badge-info';
    case 'running': return 'badge-running';
    case 'done': return 'badge-success';
    case 'failed': return 'badge-danger';
    default: return 'badge-muted';
  }
}

export function kindLabel(kind) {
  return kind === 'movie' ? 'Movie' : 'Series';
}

export function baseName(filePath) {
  if (!filePath) return '';
  const parts = String(filePath).split(/[\\/]/);
  return parts[parts.length - 1] || String(filePath);
}

function speechEvidence(entry) {
  if (typeof entry.transcript === 'string') {
    return h('div', { class: 'live-speaker' }, entry.transcript
      ? entry.speechLanguage.toUpperCase() + ' · ' + entry.transcript : 'Subtitles only');
  }
  if (typeof entry.japanese !== 'string') return null;
  return h('div', { class: 'live-speaker' }, entry.japanese ? 'JA · ' + entry.japanese : 'Subtitles only');
}

function buildLivePreview(live) {
  if (!live || typeof live !== 'object') return null;
  const active = live.active && typeof live.active === 'object' ? live.active : null;
  const results = Array.isArray(live.results) ? live.results : [];
  if (!active && results.length === 0) return null;
  const box = h('div', { class: 'live-translation', 'aria-label': 'Live translation preview' });
  if (active) {
    const from = Number.isFinite(active.from) ? active.from : null;
    const to = Number.isFinite(active.to) ? active.to : from;
    const total = Number.isFinite(active.total) ? active.total : null;
    let label = 'Translating';
    if (from !== null) {
      const range = to !== null && to > from ? `Lines ${from}–${to}` : `Line ${from}`;
      label = total !== null ? `${range} of ${total}` : range;
    }
    const action = {
      glossary: 'Retrying terminology', agreement: 'Checking gender', address: 'Checking form of address', retry: 'Retrying translation',
    }[active.stage] || 'Translating';
    const lines = active.lines?.length ? active.lines : [{ line: from, source: active.source }];
    const group = h('section', { class: 'live-group live-active' },
      h('div', { class: 'live-heading' }, action, h('span', null, label)));
    for (const entry of lines) {
      group.appendChild(h('div', { class: 'live-row' },
        h('span', { class: 'live-tag' }, entry.line ?? '–'),
        h('span', { class: 'live-text live-source' },
          entry.speaker || entry.listener ? h('span', { class: 'live-speaker' },
            [entry.speaker || 'Unknown', entry.gender].filter(Boolean).join(' · ') + (entry.listener ? ' → ' + entry.listener : '') + ' ') : null,
          entry.source || '…', speechEvidence(entry))));
    }
    box.appendChild(group);
  }
  if (results.length) {
    const group = h('section', { class: 'live-group live-completed' },
      h('div', { class: 'live-heading' }, 'Last completed batch',
        h('span', null, results.length === 1 ? '1 line' : results.length + ' lines')));
    for (const entry of results) {
      group.appendChild(h('div', { class: 'live-row live-result' },
        h('span', { class: 'live-tag' }, entry.line ?? '–'),
        h('span', { class: 'live-text live-source' }, entry.source, speechEvidence(entry)),
        h('span', { class: 'live-text live-target' }, entry.target || '…')));
    }
    box.appendChild(group);
  }
  return box;
}

export function buildProgress(job) {
  const progress = (job && job.progress) || {};
  const percent = progressPercent(job);
  const wrap = h('div', { class: 'job-progress' });
  const barWrap = h('div', {
    class: `progress${percent === null ? ' indeterminate' : ''}`,
    role: 'progressbar',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'aria-label': `${typeLabel(job.type)} progress`,
  });
  if (percent !== null) barWrap.setAttribute('aria-valuenow', String(Math.round(percent)));
  const bar = h('div', { class: 'progress-bar' });
  if (percent !== null) bar.style.width = `${percent}%`;
  barWrap.appendChild(bar);
  wrap.appendChild(barWrap);

  const bits = [];
  const step = progress.step || ({
    translating: 'Translation', speakers: 'Speakers and listeners', waiting: 'Waiting',
    language: 'Source language', working: 'Processing', address: 'Form of address',
    agreement: 'Gender agreement', queued: 'Queued',
  })[progress.phase] || progress.phase;
  if (step) bits.push(String(step));
  if (percent !== null) bits.push(`${Math.round(percent)}%`);
  else if (typeof progress.done === 'number' && typeof progress.total === 'number') {
    bits.push(`${progress.done}/${progress.total}`);
  } else if (progress.done > 0) bits.push(`${progress.done}`);
  if (progress.message) bits.push(String(progress.message));
  if (progress.backendName) bits.push(String(progress.backendName));
  if (bits.length === 0) bits.push(job.state === 'queued' ? 'Queued' : 'Working…');
  wrap.appendChild(h('div', { class: 'progress-meta' }, bits.join(' · ')));
  const liveBox = buildLivePreview(progress.live);
  if (liveBox) wrap.appendChild(liveBox);
  return wrap;
}

export function queueMissingSummary(result) {
  const queued = Number(result?.queued || 0) + Number(result?.updated || 0);
  const parts = [];
  parts.push(queued > 0 ? `Queued ${queued} translation${queued === 1 ? '' : 's'}` : 'Nothing new to queue');
  if (result?.alreadyQueued) parts.push(`${result.alreadyQueued} already queued`);
  if (result?.alreadyTarget) parts.push(`${result.alreadyTarget} already have target subs`);
  if (result?.unscanned) parts.push(`${result.unscanned} unscanned skipped`);
  if (result?.unmonitored) parts.push(`${result.unmonitored} unmonitored skipped`);
  if (result?.noSourceTrack) parts.push(`${result.noSourceTrack} without source track skipped`);
  if (result?.missing) parts.push(`${result.missing} missing file${result.missing === 1 ? '' : 's'} skipped`);
  return { text: parts.join(' · '), variant: queued > 0 ? 'success' : 'info' };
}

export function queueMismatchSummary(result) {
  const queued = Number(result?.queued || 0) + Number(result?.updated || 0);
  const parts = [];
  parts.push(queued > 0 ? `Queued ${queued} mismatch translation${queued === 1 ? '' : 's'}` : 'Nothing new to queue');
  if (result?.mismatches) parts.push(`${result.mismatches} mismatched target${result.mismatches === 1 ? '' : 's'}`);
  if (result?.alreadyQueued) parts.push(`${result.alreadyQueued} already queued`);
  if (result?.unscanned) parts.push(`${result.unscanned} unscanned skipped`);
  if (result?.unmonitored) parts.push(`${result.unmonitored} unmonitored skipped`);
  if (result?.noSourceTrack) parts.push(`${result.noSourceTrack} without source track skipped`);
  if (result?.missing) parts.push(`${result.missing} missing file${result.missing === 1 ? '' : 's'} skipped`);
  return { text: parts.join(' · '), variant: queued > 0 ? 'success' : 'info' };
}

export function toast(message, variant) {
  if (!message) return;
  const container = document.getElementById('toasts');
  if (!container) return;
  const node = h('div', { class: `toast ${variant || ''}`.trim(), role: 'status' }, String(message));
  container.appendChild(node);
  notify(message, variant);
  window.setTimeout(() => {
    if (node.parentNode) node.parentNode.removeChild(node);
  }, 4200);
}

export async function copyText(text) {
  if (!text) return;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      toast('Copied to clipboard', 'success');
      return;
    }
    throw new Error('Clipboard API unavailable');
  } catch (err) {
    try {
      const helper = h('textarea', { value: text, readOnly: true });
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(helper);
      if (!ok) throw new Error('Copy failed');
      toast('Copied to clipboard', 'success');
    } catch (fallbackErr) {
      toast('Could not copy automatically — select the URL and copy it manually.', 'error');
    }
  }
}

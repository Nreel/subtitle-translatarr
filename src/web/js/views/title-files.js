// Files and subtitle-track cards for the title detail view.

import { h, badge, formatDate, baseName } from '../dom.js';
import { api } from '../api.js';

// Inline track previews survive polling re-renders of the files section.
const previewRows = new Map();

export function chosenTrackFor(file, selections) {
  const chosen = selections[file.id];
  if (!chosen) return null;
  const tracks = Array.isArray(file.tracks) ? file.tracks : [];
  return tracks.find((t) => t.id === chosen && t.translatable) || null;
}

export function renderFilesSection(detail, selections, handlers) {
  const files = Array.isArray(detail.files) ? detail.files : [];
  const section = h('section', { class: 'files-section' }, h('h2', null, `Files (${files.length})`));
  const jobHosts = new Map();

  if (files.length === 0) {
    section.appendChild(h('div', { class: 'card empty-state' },
      h('p', null, 'No subtitle-bearing video files were found for this title. Try "Rescan title".')));
    return { section, jobHosts };
  }

  for (const file of files) {
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    const targetTracks = Array.isArray(file.targetTracks) ? file.targetTracks : [];

    let chosen = selections[file.id];
    const chosenValid = chosen && tracks.some((t) => t.id === chosen && t.translatable);
    if (!chosenValid) {
      const selected = file.selectedTrackId && tracks.find((t) => t.id === file.selectedTrackId);
      chosen = selected ? selected.id : null;
    }
    selections[file.id] = chosen;

    const scanned = file.scanned !== false;
    const fileBadges = h('div', { class: 'badge-row' });
    if (!file.exists) fileBadges.appendChild(badge('Missing file', 'badge-danger'));
    else if (!scanned) fileBadges.appendChild(badge('Not scanned yet', 'badge-muted'));
    if (scanned && file.hasTargetSub) fileBadges.appendChild(badge('Target subtitle present', 'badge-success'));
    if (scanned && file.exists && !file.hasTargetSub) fileBadges.appendChild(badge('Needs translation', 'badge-warning'));

    const queueBtn = h('button', {
      type: 'button', class: 'btn btn-primary', id: `queue-${file.id}`,
    }, 'Queue translation');
    const setQueueButtonState = () => {
      const selectedTrack = chosenTrackFor(file, selections);
      queueBtn.disabled = !file.exists || !scanned || file.hasTargetSub || !selectedTrack;
      if (!file.exists) queueBtn.title = 'File is missing';
      else if (!scanned) queueBtn.title = 'Use Rescan title to inspect subtitle tracks first';
      else if (file.hasTargetSub) queueBtn.title = 'Target-language subtitle already exists';
      else if (!selectedTrack) queueBtn.title = 'Select a translatable track first';
      else queueBtn.title = '';
    };
    setQueueButtonState();
    queueBtn.addEventListener('click', () => handlers.onQueue(file, queueBtn));

    const fileCard = h('article', { class: 'card file-card', id: `file-card-${file.id}` });

    const targetRow = h('div', { class: 'file-targets' }, h('span', { class: 'muted' }, 'Target subtitles:'));
    if (!scanned) {
      targetRow.appendChild(h('span', { class: 'muted' }, 'Not scanned yet — use Rescan title to inspect tracks and subtitles.'));
    } else if (file.hasTargetSub) {
      targetRow.appendChild(h('span', { class: 'muted' }, 'Present'));
    } else {
      targetRow.appendChild(h('span', { class: 'muted' }, 'None detected'));
    }
    for (const target of targetTracks) {
      targetRow.appendChild(badge(
        `${target.languageCode || '?'} · ${target.source || 'track'} · ${target.fileName || ''}`.trim(),
        'badge-success'));
    }
    if (file.selectedSource) {
      targetRow.appendChild(badge(
        file.selectedSource === 'auto' ? 'auto-selected' : 'manual selection',
        file.selectedSource === 'auto' ? 'badge-info' : 'badge-accent'));
    }
    if (file.selectionReason && scanned) targetRow.appendChild(h('span', { class: 'small muted' }, file.selectionReason));

    fileCard.appendChild(h('div', { class: 'file-head' },
      h('div', { class: 'file-title' },
        h('h3', null, file.episodeLabel || file.relativePath || baseName(file.path) || 'Subtitle file'),
        h('p', { class: 'path-line' }, file.path || file.relativePath || '')),
      fileBadges));
    fileCard.appendChild(targetRow);

    if (!scanned) {
      fileCard.appendChild(h('p', { class: 'muted small' },
        'Subtitle tracks have not been scanned for this file yet. Press "Rescan title" to probe it and its sibling subtitle files.'));
    } else if (tracks.length === 0) {
      fileCard.appendChild(h('p', { class: 'muted small' }, 'No subtitle tracks found in this file.'));
    } else {
      const tbody = h('tbody', null);
      tracks.forEach((track, trackIndex) => {
        const isSelected = track.id === chosen;
        let selectCell;
        if (track.translatable) {
          const radio = h('input', {
            type: 'radio', name: `track-${file.id}`, value: track.id,
            id: `track-${file.id}-${track.id}`, checked: isSelected,
            'aria-label': `Select track ${track.languageCode || track.id}`,
            onchange: () => {
              if (!radio.checked) return;
              selections[file.id] = track.id;
              const rows = tbody.querySelectorAll('tr[data-track-id]');
              for (const row of rows) row.classList.toggle('selected', row.getAttribute('data-track-id') === track.id);
              setQueueButtonState();
            },
          });
          selectCell = h('td', { class: 'nowrap' }, radio);
        } else {
          selectCell = h('td', { class: 'nowrap muted' }, '—');
        }

        let dialogueBadge;
        if (track.dialogue === true) dialogueBadge = badge('DIALOGUE', 'badge-success');
        else if (track.dialogue === false) dialogueBadge = badge('NOT DIALOGUE', 'badge-muted');
        else dialogueBadge = badge('dialogue unknown', 'badge-warning');

        const trackCell = h('td', null,
          h('div', { class: 'cell-stack' },
            h('span', { class: 'track-title' }, track.fileName || track.title || '—'),
            track.fileName && track.title ? h('span', { class: 'sub' }, track.title) : null,
            track.reason ? h('span', { class: 'sub' }, track.reason) : null));

        const rowKey = `${file.id}-${track.order ?? track.ordinal ?? trackIndex}`;
        const savedPreview = previewRows.get(rowKey);
        const previewRow = h('tr', { class: 'track-preview-row', id: `preview-row-${rowKey}` },
          h('td', { colspan: '8' },
            h('pre', {
              class: 'track-preview', tabindex: '0', 'aria-label': 'Subtitle track preview',
            }, savedPreview?.text
              || (savedPreview?.loading ? 'Loading preview…' : savedPreview?.error ? `Preview failed: ${savedPreview.error}` : ''))));
        previewRow.hidden = !(savedPreview && savedPreview.open);
        const previewBtn = h('button', {
          type: 'button', class: 'btn btn-sm btn-ghost track-preview-btn',
          id: `preview-${rowKey}`,
          disabled: !track.translatable,
        }, savedPreview && savedPreview.open ? 'Hide' : 'Preview');
        previewBtn.addEventListener('click', async () => {
          const state = previewRows.get(rowKey) || { open: false, loading: false, text: '', error: '' };
          if (state.open) {
            state.open = false;
            previewRows.set(rowKey, state);
            previewRow.hidden = true;
            previewBtn.textContent = 'Preview';
            return;
          }
          state.open = true;
          previewRows.set(rowKey, state);
          previewRow.hidden = false;
          previewBtn.textContent = 'Hide';
          const pre = previewRow.querySelector('.track-preview');
          if (state.text) {
            pre.textContent = state.text;
            return;
          }
          if (state.loading) {
            pre.textContent = 'Loading preview…';
            return;
          }
          // A previous transient failure (for example a server restart) must
          // not poison the cached row: retry when the user opens it again.
          state.error = '';
          state.loading = true;
          previewRows.set(rowKey, state);
          pre.textContent = 'Loading preview…';
          try {
            const url = `/api/titles/${encodeURIComponent(detail.id)}/files/${encodeURIComponent(file.id)}/tracks/${encodeURIComponent(track.id)}/preview`;
            const result = await api(url);
            const lines = Array.isArray(result && result.preview) ? result.preview : [];
            const metaBits = [];
            if (lines.length > 0) metaBits.push(`${lines.length} line${lines.length === 1 ? '' : 's'}`);
            if (result && Number.isFinite(result.chars)) metaBits.push(`${result.chars} chars`);
            if (result && result.partial) metaBits.push(result.timedOut ? 'early preview (timed out)' : 'early preview');
            if (result && result.guess && result.guess.name) metaBits.push(`guess: ${result.guess.name}`);
            state.text = lines.length
              ? `${lines.join('\n')}${metaBits.length ? `\n\n${metaBits.join(' · ')}` : ''}`
              : 'No readable subtitle lines in this track.';
            state.error = '';
          } catch (err) {
            state.text = '';
            state.error = err.message;
          } finally {
            state.loading = false;
            previewRows.set(rowKey, state);
            const liveRow = document.getElementById(`preview-row-${rowKey}`);
            if (liveRow) {
              const livePre = liveRow.querySelector('.track-preview');
              if (livePre) {
                livePre.textContent = state.text
                  || (state.error ? `Preview failed: ${state.error}` : '');
              }
              liveRow.hidden = !state.open;
            }
            const liveBtn = document.getElementById(`preview-${rowKey}`);
            if (liveBtn) liveBtn.textContent = state.open ? 'Hide' : 'Preview';
          }
        });

        tbody.appendChild(h('tr', { class: isSelected ? 'selected' : '', dataset: { trackId: track.id } },
          selectCell,
          h('td', null, h('div', { class: 'cell-stack' },
            h('span', null, track.languageCode || '—'),
            track.languageRawTag && track.languageRawTag !== track.languageCode
              ? h('span', { class: 'sub mono' }, track.languageRawTag) : null)),
          h('td', { class: 'nowrap' }, badge(track.kind || 'track',
            track.kind === 'embedded' ? 'badge-info' : (track.kind === 'sidecar' ? 'badge-muted' : 'badge-warning'))),
          h('td', { class: 'nowrap' }, track.format || '—'),
          h('td', { class: 'nowrap' }, dialogueBadge),
          trackCell,
          h('td', { class: 'nowrap' }, previewBtn),
          h('td', { class: 'nowrap' }, h('code', null, track.id))));
        tbody.appendChild(previewRow);
      });
      const table = h('table', { class: 'table' },
        h('thead', null, h('tr', null,
          ['Select', 'Language', 'Kind', 'Format', 'Dialogue', 'Title / file', 'Preview', 'ID'].map((label) => h('th', { scope: 'col' }, label)))),
        tbody);
      fileCard.appendChild(h('div', { class: 'table-wrap' }, table));
    }

    fileCard.appendChild(h('div', { class: 'file-actions' },
      queueBtn,
      !scanned
        ? h('span', { class: 'small muted' }, 'Not scanned yet — press "Rescan title" to probe subtitle tracks.')
        : (file.hasTargetSub
          ? h('span', { class: 'small muted' }, 'Target-language subtitle already exists.')
          : null),
      file.lastScannedAt ? h('span', { class: 'small muted' }, `Scanned ${formatDate(file.lastScannedAt)}`) : null));

    const jobHost = h('div', { class: 'file-job-host', dataset: { fileId: file.id } });
    jobHosts.set(file.id, { host: jobHost, file });
    fileCard.appendChild(jobHost);
    section.appendChild(fileCard);
  }

  return { section, jobHosts };
}

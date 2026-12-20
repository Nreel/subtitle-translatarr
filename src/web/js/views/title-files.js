// Files and subtitle-track cards for the title detail view.

import { h, badge, formatDate, baseName } from '../dom.js';
import { api } from '../api.js';
import { truncatedText } from '../text-popup.js';
import {
  verificationBadgeMeta, verificationSummaryText,
} from '../language-display.js';

// Inline track previews survive polling re-renders of the files section.
const previewRows = new Map();

const SELECTION_REASON_LABELS = {
  'target-subtitle-present': 'Target-language subtitle present',
  'no-audio-match': 'No allowed subtitle language matches the audio',
  'no-source-track': 'No source-language subtitle track available',
  'no-target-language': 'No target language configured',
  'not-scanned': 'Not scanned yet',
  'file-missing': 'Media file missing on disk',
};

export function chosenTrackFor(file, selections) {
  const chosen = selections[file.id];
  if (!chosen) return null;
  const tracks = Array.isArray(file.tracks) ? file.tracks : [];
  return tracks.find((t) => t.id === chosen && t.translatable) || null;
}

export function renderFilesSection(detail, selections, handlers, selectedFileIds = new Set()) {
  const files = Array.isArray(detail.files) ? detail.files : [];
  const section = h('section', { class: 'files-section' }, h('h2', null, `Files (${files.length})`));
  const jobHosts = new Map();

  if (files.length === 0) {
    section.appendChild(h('div', { class: 'card empty-state' },
      h('p', null, 'No subtitle-bearing video files were found for this title. Try "Rescan title".')));
    return { section, jobHosts };
  }

  const chosenByFile = new Map();
  const eligibleIds = new Set();
  for (const file of files) {
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    let chosen = selections[file.id];
    const chosenValid = chosen && tracks.some((track) => track.id === chosen && track.translatable);
    if (!chosenValid) {
      const selected = file.selectedTrackId && tracks.find((track) => track.id === file.selectedTrackId && track.translatable);
      const replacement = !selected && file.replacementTrackId
        && tracks.find((track) => track.id === file.replacementTrackId && track.translatable);
      chosen = selected ? selected.id : (replacement ? replacement.id : null);
    }
    selections[file.id] = chosen;
    chosenByFile.set(file.id, chosen);
    const scanned = file.scanned !== false;
    if (file.exists && scanned && !file.hasTargetSub && chosen) eligibleIds.add(file.id);
  }
  for (const id of [...selectedFileIds]) {
    if (!eligibleIds.has(id)) selectedFileIds.delete(id);
  }

  const fileChecks = new Map();
  const selectAllBox = h('input', { type: 'checkbox', id: 'select-all-files' });
  const queueSelectedBtn = h('button', {
    type: 'button', class: 'btn btn-primary', id: 'queue-selected-files', disabled: true,
  }, 'Queue selected');
  const selectionHint = h('span', { class: 'small muted files-selection-hint' });
  const toolbar = h('div', { class: 'files-toolbar' },
    h('label', { class: 'checkbox files-select-all', for: 'select-all-files' },
      selectAllBox, h('span', null, 'Select all missing')),
    queueSelectedBtn,
    selectionHint);

  const updateSelectionUi = () => {
    const eligible = [...eligibleIds];
    const selectedCount = eligible.filter((id) => selectedFileIds.has(id)).length;
    selectAllBox.disabled = eligible.length === 0;
    selectAllBox.checked = eligible.length > 0 && selectedCount === eligible.length;
    selectAllBox.indeterminate = selectedCount > 0 && selectedCount < eligible.length;
    queueSelectedBtn.disabled = selectedCount === 0;
    queueSelectedBtn.textContent = selectedCount > 0 ? `Queue selected (${selectedCount})` : 'Queue selected';
    selectionHint.textContent = eligible.length === 0
      ? 'No scanned files need translation / have a source track.'
      : `${selectedCount} of ${eligible.length} missing file${eligible.length === 1 ? '' : 's'} selected`;
    for (const [id, box] of fileChecks) {
      box.checked = eligibleIds.has(id) && selectedFileIds.has(id);
    }
  };

  selectAllBox.addEventListener('change', () => {
    for (const id of eligibleIds) {
      if (selectAllBox.checked) selectedFileIds.add(id);
      else selectedFileIds.delete(id);
    }
    updateSelectionUi();
  });
  queueSelectedBtn.addEventListener('click', () => {
    const selected = files
      .filter((file) => eligibleIds.has(file.id) && selectedFileIds.has(file.id))
      .map((file) => ({ file, track: chosenTrackFor(file, selections) }));
    if (selected.length > 0) handlers.onQueueSelected?.(selected, queueSelectedBtn);
  });
  section.appendChild(toolbar);

  for (const file of files) {
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    const targetTracks = Array.isArray(file.targetTracks) ? file.targetTracks : [];
    const chosen = chosenByFile.get(file.id) || null;

    const scanned = file.scanned !== false;
    const fileBadges = h('div', { class: 'badge-row' });
    if (!file.exists) fileBadges.appendChild(badge('Missing file', 'badge-danger'));
    else if (!scanned) fileBadges.appendChild(badge('Not scanned yet', 'badge-muted'));
    if (scanned && file.hasTargetSub) fileBadges.appendChild(badge('Target subtitle present', 'badge-success'));
    if (scanned && file.exists && !file.hasTargetSub) fileBadges.appendChild(badge('Needs translation', 'badge-warning'));

    const queueLabel = file.hasTargetSub ? 'Re-translate' : 'Queue translation';
    const queueBtn = h('button', {
      type: 'button', class: 'btn btn-primary', id: `queue-${file.id}`, title: '',
    }, queueLabel);
    const verification = file.targetVerification || null;
    const mismatchBtn = verification && verification.status === 'mismatch'
      ? h('button', {
        type: 'button', class: 'btn', id: `queue-mismatch-${file.id}`,
        disabled: Boolean(file.activeJobId),
        title: file.activeJobId
          ? 'A job is already active for this file'
          : 'Queue translation to replace the target subtitle whose actual language does not match the target language',
      }, 'Queue mismatch translation')
      : null;
    if (mismatchBtn) {
      mismatchBtn.addEventListener('click', () => handlers.onQueueMismatch?.(file, mismatchBtn));
    }
    const inspectButton = (mode, label) => h('button', {
      type: 'button', class: 'btn small', onclick: () => handlers.onInspect(file, mode),
    }, label);
    const analysis = inspectButton('analysis', 'View audio analysis');
    const request = inspectButton('request', 'Preview translation request');
    const setQueueButtonState = () => {
      const selectedTrack = chosenTrackFor(file, selections);
      request.disabled = analysis.disabled = !file.exists || !scanned || !selectedTrack;
      queueBtn.disabled = request.disabled || Boolean(file.activeJobId);
      queueBtn.textContent = queueLabel;
      if (file.activeJobId) queueBtn.title = 'Wait for the current job to finish';
      else if (!file.exists) queueBtn.title = 'File is missing';
      else if (!scanned) queueBtn.title = 'Use Rescan title to inspect subtitle tracks first';
      else if (!selectedTrack) {
        queueBtn.title = file.hasTargetSub
          ? 'Select a source track first to re-translate'
          : 'Select a translatable track first';
      } else if (file.hasTargetSub) {
        queueBtn.title = 'Replaces the existing target subtitle. The old subtitle is kept as a .bak backup.';
      } else queueBtn.title = '';
    };
    setQueueButtonState();
    queueBtn.addEventListener('click', () => handlers.onQueue(file, queueBtn));

    let selectTitle = 'Select for Queue selected';
    if (!file.exists) selectTitle = 'File is missing';
    else if (!scanned) selectTitle = 'Scan this file first';
    else if (file.hasTargetSub) selectTitle = 'Target-language subtitle already exists';
    else if (!chosenTrackFor(file, selections)) selectTitle = 'Select a translatable source track first';
    const selectBox = h('input', {
      type: 'checkbox',
      id: `select-file-${file.id}`,
      disabled: !eligibleIds.has(file.id),
      checked: eligibleIds.has(file.id) && selectedFileIds.has(file.id),
      title: selectTitle,
      'aria-label': `Select ${file.episodeLabel || baseName(file.path) || 'file'} for translation`,
    });
    const selectLabel = h('label', {
      class: 'checkbox file-select-check', for: `select-file-${file.id}`, title: selectTitle,
    }, selectBox, h('span', null, 'Select'));
    fileChecks.set(file.id, selectBox);
    selectBox.addEventListener('change', () => {
      if (selectBox.checked) selectedFileIds.add(file.id);
      else selectedFileIds.delete(file.id);
      updateSelectionUi();
    });
    fileBadges.appendChild(selectLabel);

    const refreshFileSelectionState = () => {
      const selectedTrack = chosenTrackFor(file, selections);
      if (file.exists && scanned && !file.hasTargetSub && selectedTrack) eligibleIds.add(file.id);
      else eligibleIds.delete(file.id);
      selectBox.disabled = !eligibleIds.has(file.id);
      if (selectBox.disabled) selectedFileIds.delete(file.id);
      setQueueButtonState();
      updateSelectionUi();
    };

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
        `${target.languageCode || '?'}${target.languageGuessed ? ' (guessed)' : ''} · ${target.source || 'track'} · ${target.fileName || ''}`.trim(),
        'badge-success'));
    }
    if (file.selectedSource) {
      targetRow.appendChild(badge(
        file.selectedSource === 'auto' ? 'auto-selected' : 'manual selection',
        file.selectedSource === 'auto' ? 'badge-info' : 'badge-accent'));
    }
    if (file.selectionReason && scanned) {
      targetRow.appendChild(h('span', { class: 'small muted' },
        SELECTION_REASON_LABELS[file.selectionReason] || file.selectionReason));
    }

    fileCard.appendChild(h('div', { class: 'file-head' },
      h('div', { class: 'file-title' },
        h('h3', null, file.episodeLabel || file.relativePath || baseName(file.path) || 'Subtitle file'),
        h('p', { class: 'path-line' }, file.path || file.relativePath || '')),
      fileBadges));
    fileCard.appendChild(targetRow);
    if (verification) {
      const meta = verificationBadgeMeta(verification);
      const summary = verificationSummaryText(verification);
      fileCard.appendChild(h('div', { class: `file-verification verification-${verification.status || 'unknown'}` },
        badge(meta.label, meta.variant),
        summary ? h('span', { class: 'small muted' }, summary) : null));
    }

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
              refreshFileSelectionState();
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

        const trackFlags = [];
        if (track.forced) trackFlags.push(badge('FORCED', 'badge-warning'));
        if (track.sdh) trackFlags.push(badge('SDH/HI', 'badge-warning'));
        if (track.commentary) trackFlags.push(badge('COMMENTARY', 'badge-muted'));
        const trackCell = h('td', { class: 'track-file-cell' },
          h('div', { class: 'cell-stack' },
            trackFlags.length > 0 ? h('div', { class: 'badge-row' }, trackFlags) : null,
            truncatedText(track.fileName || track.title || '—', {
              className: 'track-title',
              label: 'Track filename',
            }),
            track.fileName && track.title
              ? truncatedText(track.title, { className: 'sub cell-sub', label: 'Track title' })
              : null,
            track.reason
              ? truncatedText(track.reason, { className: 'sub cell-sub', label: 'Track note' })
              : null));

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
            track.languageGuessed
              ? h('span', { class: 'sub' }, 'guessed')
              : (track.languageRawTag && track.languageRawTag !== track.languageCode
                ? h('span', { class: 'sub mono' }, track.languageRawTag) : null))),
          h('td', { class: 'nowrap' }, badge(track.kind || 'track',
            track.kind === 'embedded' ? 'badge-info' : (track.kind === 'sidecar' ? 'badge-muted' : 'badge-warning'))),
          h('td', { class: 'nowrap' }, track.format || '—'),
          h('td', { class: 'nowrap' }, dialogueBadge),
          trackCell,
          h('td', { class: 'nowrap' }, previewBtn),
          h('td', { class: 'track-id-cell' },
            truncatedText(track.id, { className: 'track-id-text mono', label: 'Track ID' }))));
        tbody.appendChild(previewRow);
      });
      const table = h('table', { class: 'table track-table' },
        h('thead', null, h('tr', null,
          ['Select', 'Language', 'Kind', 'Format', 'Dialogue', 'Title / file', 'Preview', 'ID'].map((label) => h('th', { scope: 'col' }, label)))),
        tbody);
      fileCard.appendChild(h('div', { class: 'table-wrap' }, table));
    }

    const clearAudio = handlers.onClearAudio && scanned ? h('button', {
      type: 'button', class: 'btn small',
      title: 'Translations reuse saved voice timings. Clear them to analyze this file again on the next translation.',
    }, 'Clear audio analysis') : null;
    clearAudio?.addEventListener('click', () => handlers.onClearAudio(file, clearAudio));
    fileCard.appendChild(h('div', { class: 'file-actions' },
      queueBtn,
      scanned && request,
      scanned && handlers.onClearAudio && analysis,
      clearAudio,
      mismatchBtn,
      !scanned
        ? h('span', { class: 'small muted' }, 'Not scanned yet — press "Rescan title" to probe subtitle tracks.')
        : (file.hasTargetSub
          ? h('span', { class: 'small muted' }, 'Re-translating replaces the target subtitle. The old subtitle is kept as a .bak backup.')
          : null),
      file.lastScannedAt ? h('span', { class: 'small muted' }, `Scanned ${formatDate(file.lastScannedAt)}`) : null));

    const jobHost = h('div', { class: 'file-job-host', dataset: { fileId: file.id } });
    jobHosts.set(file.id, { host: jobHost, file });
    fileCard.appendChild(jobHost);
    section.appendChild(fileCard);
  }

  updateSelectionUi();
  return { section, jobHosts };
}

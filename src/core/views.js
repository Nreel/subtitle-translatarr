'use strict';

const { episodeLabel, trackLanguageCode, selectSourceTrack } = require('./tracks');
const { languageProfileKey } = require('./language-profile');
const { normalizePath } = require('./util');
const {
  normalizeSeasonNumber,
  seasonKeyFor,
  seasonNumberForKey,
  seasonLabelFor,
  parseSeasonEpisode,
  contextMatchesTargetLang,
} = require('./context');

function emptyContextView() {
  return { profile: null, updatedAt: null, generatedAt: null, metadata: null };
}

function contextRecordView(record) {
  if (!record || typeof record !== 'object' || !record.profile) return emptyContextView();
  return {
    profile: record.profile,
    updatedAt: record.updatedAt ?? null,
    generatedAt: record.generatedAt ?? null,
    metadata: record.metadata ?? null,
  };
}

function fileSeasonNumber(title, file) {
  if (title.kind === 'movie') return null;
  const direct = normalizeSeasonNumber(file?.seasonNumber);
  if (direct !== null) return direct;
  return parseSeasonEpisode(file?.relativePath, file?.path).seasonNumber;
}

function titleSeasons(title) {
  const seasons = new Map();
  for (const file of Object.values(title.files || {})) {
    if (!file || typeof file !== 'object') continue;
    const seasonNumber = fileSeasonNumber(title, file);
    seasons.set(seasonKeyFor(seasonNumber), seasonNumber);
  }
  for (const key of Object.keys(title.contexts || {})) {
    if (!seasons.has(key)) seasons.set(key, seasonNumberForKey(key));
  }
  if (seasons.size === 0) seasons.set('default', null);
  return [...seasons.entries()]
    .map(([key, seasonNumber]) => ({
      key,
      seasonNumber,
      label: seasonLabelFor(seasonNumber, title.kind),
    }))
    .sort((a, b) => {
      if (a.seasonNumber === null && b.seasonNumber === null) return 0;
      if (a.seasonNumber === null) return 1;
      if (b.seasonNumber === null) return -1;
      return a.seasonNumber - b.seasonNumber;
    });
}

function pickPoster(images) {
  if (!Array.isArray(images)) return null;
  const usable = images.filter((image) => image && typeof image === 'object');
  const preferred = usable.find((image) => image.coverType === 'poster') ?? usable[0];
  if (!preferred) return null;
  for (const key of ['remoteUrl', 'url']) {
    const value = preferred[key];
    if (typeof value === 'string' && /^https?:\/\//i.test(value)) return value;
  }
  return null;
}

function buildToolsView(tools) {
  return {
    ffmpeg: Boolean(tools?.ffmpeg),
    ffprobe: Boolean(tools?.ffprobe),
    version: tools?.version ?? null,
    error: tools?.error ?? null,
  };
}

function buildHealth(tools) {
  return {
    ok: true,
    ffmpeg: Boolean(tools?.ffmpeg),
    ffprobe: Boolean(tools?.ffprobe),
    version: tools?.version ?? null,
  };
}

function buildSettingsView(settings, tools) {
  return { ...settings.snapshot(), tools: buildToolsView(tools) };
}

function buildTitleSummary(title, queue, targetLang = null) {
  const files = Object.values(title.files || {});
  const scannedFiles = files.filter((file) => file.exists && file.scanned !== false);
  const jobs = queue.jobs();
  const queueableMissingCount = scannedFiles.filter((file) => {
    if (file.hasTargetSub || !file.selectedTrackId) return false;
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    return tracks.some((track) => track.id === file.selectedTrackId && track.translatable);
  }).length;
  const contextSeasons = titleSeasons(title).map((season) => {
    const record = title.contexts?.[season.key];
    const profile = record && typeof record === 'object' && record.profile && typeof record.profile === 'object'
      ? record.profile
      : null;
    return {
      ...season,
      hasContext: Boolean(profile),
      contextTargetLang: profile?.targetLang ?? null,
      contextMatchesTarget: Boolean(profile && contextMatchesTargetLang(profile, targetLang)),
    };
  });
  const readySeasons = contextSeasons.filter((season) => (
    season.hasContext && (!targetLang || season.contextMatchesTarget)
  ));
  const staleSeasons = contextSeasons.filter((season) => (
    season.hasContext && Boolean(targetLang) && !season.contextMatchesTarget
  ));
  return {
    id: title.id,
    source: title.source,
    kind: title.kind,
    title: title.title,
    year: title.year ?? null,
    fileCount: files.length,
    missingTargetCount: scannedFiles.filter((file) => !file.hasTargetSub).length,
    queueableMissingCount,
    targetPresentCount: scannedFiles.filter((file) => file.hasTargetSub).length,
    unscannedCount: files.filter((file) => file.exists && file.scanned === false).length,
    hasContext: contextSeasons.some((season) => season.hasContext),
    contextSeasons,
    contextReadyLabels: readySeasons.map((season) => season.label),
    contextStaleLabels: staleSeasons.map((season) => season.label),
    poster: pickPoster(title.images),
    queuedCount: jobs.filter((job) => job.titleId === title.id && job.state === 'queued').length,
    runningCount: jobs.filter((job) => job.titleId === title.id && job.state === 'running').length,
    lastEventAt: title.lastEventAt ?? null,
    updatedAt: title.updatedAt ?? null,
  };
}

function trackView(track) {
  const guessCode = track.guess && (track.guess.code || track.guess.lmCode)
    ? String(track.guess.code || track.guess.lmCode).toUpperCase()
    : null;
  const languageGuessed = !track.language?.code && Boolean(guessCode);
  return {
    id: track.id,
    kind: track.kind,
    source: track.source,
    fileName: track.fileName
      ?? (track.videoPath ? normalizePath(track.videoPath).split('/').pop() : null),
    ordinal: track.ordinal ?? null,
    languageCode: track.language?.code ?? guessCode,
    languageGuessed,
    languageRawTag: track.languageTag ?? track.language?.tag ?? null,
    title: track.title ?? null,
    format: track.format ?? null,
    translatable: Boolean(track.translatable),
    dialogue: track.dialogue === true ? true : track.dialogue === false ? false : null,
    forced: Boolean(track.forced),
    sdh: Boolean(track.sdh),
    commentary: Boolean(track.commentary),
    default: Boolean(track.default),
    reason: track.reason ?? null,
  };
}

function buildTitleView({ state, settings, queue, titleId }) {
  const title = state.titles[titleId];
  if (!title) return null;
  const profile = settings.getLanguageProfile();
  const targetLang = profile.targetLang ?? null;
  const rawSeasons = titleSeasons(title);
  const contexts = {};
  for (const season of rawSeasons) {
    contexts[season.key] = contextRecordView(title.contexts?.[season.key] ?? null);
  }
  const seasons = rawSeasons.map((season) => {
    const record = contexts[season.key];
    return {
      ...season,
      hasContext: Boolean(record.profile),
      contextTargetLang: record.profile?.targetLang ?? null,
      contextMatchesTarget: Boolean(record.profile && contextMatchesTargetLang(record.profile, targetLang)),
    };
  });
  const firstSeasonKey = seasons[0]?.key ?? 'default';
  const activeContextJobs = queue.findActiveContexts(titleId).map((job) => queue.toView(job));
  const contextJob = activeContextJobs.find((job) => seasonKeyFor(job.seasonNumber) === firstSeasonKey)
    ?? activeContextJobs[0]
    ?? null;
  const files = Object.values(title.files || {}).map((file) => {
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    const activeJob = typeof queue.findActiveJobForFile === 'function'
      ? queue.findActiveJobForFile(file.path)
      : queue.findActiveForFile(file.path);
    const replacementTrack = file.hasTargetSub
      ? (file.manualTrackId
        ? tracks.find((track) => track.id === file.manualTrackId && track.translatable)
        : null) ?? selectSourceTrack(tracks, profile, { ignoreTargetSubtitle: true }).track
      : null;
    const targetTracks = tracks
      .map((track) => ({
        track,
        code: trackLanguageCode(track, profile.sourceLangMode, {
          untaggedSubtitleMode: profile.untaggedSubtitleMode,
        }),
      }))
      .filter(({ code }) => code && profile.targetLang
        && languageProfileKey(code) === languageProfileKey(profile.targetLang))
      .map(({ track, code }) => ({
        languageCode: code,
        languageGuessed: !track.language?.code && Boolean(track.guess),
        source: track.source,
        fileName: track.fileName ?? null,
      }));
    return {
      id: file.id,
      path: file.path,
      relativePath: file.relativePath ?? null,
      seasonNumber: fileSeasonNumber(title, file),
      episodeNumber: file.episodeNumber ?? null,
      episodeTitle: file.episodeTitle ?? null,
      episodeLabel: file.episodeLabel || episodeLabel(file.seasonNumber, file.episodeNumber, file.episodeTitle) || null,
      exists: Boolean(file.exists),
      scanned: file.scanned !== false,
      hasTargetSub: Boolean(file.hasTargetSub),
      replacementTrackId: replacementTrack?.id ?? null,
      targetTracks,
      selectedTrackId: file.selectedTrackId ?? null,
      selectedSource: file.selectedSource ?? null,
      selectionReason: file.selectionReason ?? null,
      targetVerification: profile.verifyTargetSubtitles && file.targetVerification
        ? file.targetVerification
        : null,
      tracks: tracks.map((track) => trackView(track)),
      activeJobId: activeJob?.id ?? null,
      lastScannedAt: file.lastScannedAt ?? null,
      error: file.error ?? null,
    };
  }).sort((a, b) => String(a.episodeLabel || a.path).localeCompare(String(b.episodeLabel || b.path)));

  const context = contexts[firstSeasonKey] ?? emptyContextView();

  return {
    id: title.id,
    source: title.source,
    kind: title.kind,
    title: title.title,
    year: title.year ?? null,
    tvdbId: title.tvdbId ?? null,
    tmdbId: title.tmdbId ?? null,
    imdbId: title.imdbId ?? null,
    path: title.path ?? null,
    overview: title.overview ?? null,
    genres: Array.isArray(title.genres) ? title.genres : [],
    images: Array.isArray(title.images) ? title.images : [],
    poster: pickPoster(title.images),
    targetLang,
    context,
    contexts,
    seasons,
    files,
    contextJob,
    contextJobs: activeContextJobs,
    filesNeedingTranslation: files.filter((file) => file.exists && file.scanned !== false && !file.hasTargetSub && file.selectedTrackId).length,
  };
}

function jobSeasonNumber(title, job) {
  if (title?.kind === 'movie') return null;
  const direct = normalizeSeasonNumber(job?.seasonNumber);
  if (direct !== null) return direct;
  const file = Object.values(title?.files || {}).find((entry) => entry && entry.path === job?.filePath);
  return file ? fileSeasonNumber(title, file) : null;
}

function jobTargetFor(job, state) {
  if (!job || !job.titleId) return null;
  if (job.type !== 'translate' && job.type !== 'context' && job.type !== 'verify') return null;
  const title = state.titles?.[job.titleId] ?? null;
  if (!title) return null;
  const seasonNumber = jobSeasonNumber(title, job);
  const seasonKey = seasonKeyFor(seasonNumber);
  const file = job.type === 'translate' || job.type === 'verify'
    ? Object.values(title.files || {}).find((entry) => entry && entry.path === job.filePath)
    : null;
  const params = [`season=${encodeURIComponent(seasonKey)}`];
  if (job.type === 'translate' || job.type === 'verify') {
    params.push('focus=file');
    if (file?.id) params.push(`file=${encodeURIComponent(file.id)}`);
    else if (job.filePath) params.push(`filePath=${encodeURIComponent(job.filePath)}`);
  } else {
    params.push('focus=context');
  }
  return {
    titleId: job.titleId,
    type: job.type,
    seasonKey,
    fileId: file?.id ?? null,
    filePath: job.filePath ?? null,
    href: `#/titles/${encodeURIComponent(job.titleId)}?${params.join('&')}`,
  };
}

function enrichJobView(job, state, settings) {
  if (!job || !job.titleId) return job;
  const title = state.titles?.[job.titleId] ?? null;
  const target = jobTargetFor(job, state);
  if (job.type !== 'translate' && job.type !== 'verify') return { ...job, target };
  const seasonNumber = jobSeasonNumber(title, job);
  const seasonKey = seasonKeyFor(seasonNumber);
  const seasonLabel = job.seasonLabel || seasonLabelFor(seasonNumber, title?.kind || job.kind);
  const record = title?.contexts?.[seasonKey];
  const profile = record && typeof record === 'object' && record.profile && typeof record.profile === 'object'
    ? record.profile
    : null;
  const targetLang = settings.getLanguageProfile().targetLang ?? null;
  if (job.type === 'verify') {
    return {
      ...job,
      seasonNumber,
      seasonLabel,
      fileId: target?.fileId ?? null,
      target,
    };
  }
  return {
    ...job,
    seasonNumber,
    seasonLabel,
    fileId: target?.fileId ?? null,
    target,
    usedContext: {
      titleId: job.titleId,
      titleName: title?.title || job.titleName || '',
      seasonNumber,
      seasonKey,
      seasonLabel,
      hasProfile: Boolean(profile),
      profileTargetLang: profile?.targetLang ?? null,
      matchesTarget: Boolean(profile && contextMatchesTargetLang(profile, targetLang)),
      link: `#/titles/${encodeURIComponent(job.titleId)}?season=${encodeURIComponent(seasonKey)}`,
    },
  };
}

function historyEvents(state) {
  const jobsById = new Map();
  for (const job of [...(state.queue || []), ...(state.history || [])]) {
    if (job && job.id) jobsById.set(job.id, job);
  }
  // Older versions persisted a successful event for every dialogue batch.
  return state.events.filter((event) => !(
    event.eventType === 'speakers-progress' && event.ok && !event.error
    && /^Checking dialogue \d+ \/ \d+/.test(event.summary)
  )).slice(0, 100).map((event) => {
    const job = event.jobId ? jobsById.get(event.jobId) : null;
    const storedTarget = event.target
      && typeof event.target === 'object'
      && typeof event.target.href === 'string'
      ? event.target
      : null;
    return {
      id: event.id,
      at: event.at,
      kind: event.kind || (['sonarr', 'radarr', 'bazarr'].includes(event.source) ? 'webhook' : 'queue'),
      source: event.source,
      eventType: event.eventType,
      summary: event.summary,
      ok: event.ok !== false,
      error: event.error ?? null,
      ...(typeof event.variant === 'string' && event.variant ? { variant: event.variant } : {}),
      jobId: event.jobId ?? null,
      target: job ? jobTargetFor(job, state) : storedTarget,
    };
  });
}

function isArrEvent(event) {
  return Boolean(event && (event.source === 'sonarr' || event.source === 'radarr' || event.source === 'bazarr'));
}

function eventKind(event) {
  if (!event) return 'webhook';
  if (event.kind === 'queue') return 'queue';
  if (event.kind === 'integration') return 'integration';
  if (event.kind === 'scan') return 'scan';
  if (event.kind === 'notification' || event.kind === 'notice') return 'notification';
  if (event.source === 'library') return 'scan';
  if (event.source === 'app') return 'notification';
  return 'webhook';
}

function eventTypeValue(event) {
  return event.eventType || '__none__';
}


function buildHistory({ state, queue, settings }, params = {}) {
  const { MAX_HISTORY, MAX_EVENTS } = require('./state');
  const limit = (value, max) => Math.min(max, Math.max(1, Math.floor(Number(value)) || 10));
  const category = params.category || 'all';
  const type = params.type || 'all';
  const query = String(params.q || '').trim().toLowerCase();
  const matches = (...parts) => !query || parts.join(' ').toLowerCase().includes(query);
  const counts = new Map();
  function include(value) {
    counts.set(value, (counts.get(value) || 0) + 1);
    return type === 'all' || type === value;
  }

  const events = historyEvents(state).filter((event) => {
    if (category === 'errors') {
      if (event.ok && !event.error && event.variant !== 'error') return false;
    } else if (category === 'arr') {
      if (!isArrEvent(event)) return false;
    } else if (category !== 'all' && category !== 'events' && category !== eventKind(event)) {
      return false;
    }
    return include(eventTypeValue(event)) && matches(event.source, event.eventType, event.summary,
      event.error, event.jobId, event.target?.filePath, event.at);
  });
  const jobs = state.history.filter((job) => {
    if (category === 'errors') {
      if (job.state !== 'failed' || !include('__failed_jobs__')) return false;
    } else if (category !== 'all' && category !== job.type) {
      return false;
    } else if (!include(job.state || 'unknown')) return false;
    return matches(job.id, job.titleName, state.titles[job.titleId]?.title, job.episodeLabel,
      job.seasonLabel, job.trackLabel, job.filePath, job.type, job.state, job.error,
      job.reason, job.outputPath, job.warnings, job.finishedAt || job.createdAt);
  });
  return {
    events: events.slice(0, limit(params.eventLimit, MAX_EVENTS)),
    history: jobs.slice(0, limit(params.jobLimit, MAX_HISTORY))
      .map((job) => enrichJobView(queue.toView(job), state, settings)),
    eventCount: events.length,
    jobCount: jobs.length,
    types: category === 'all' ? [] : [...counts],
  };
}

function buildOverview({ state, settings, queue, pool, tools, worker, libraryScan = null }) {
  if (typeof worker.syncRecoveryState === 'function') worker.syncRecoveryState();
  const runningIds = [...worker.runningJobs.keys()];
  return {
    libraryScan: {
      running: Boolean(libraryScan?.running),
      cancelling: Boolean(libraryScan?.cancelling),
      cancelled: Boolean(libraryScan?.cancelled),
      done: libraryScan?.done ?? 0,
      total: libraryScan?.total ?? 0,
      force: Boolean(libraryScan?.force),
      titleScans: Array.isArray(libraryScan?.titleScans) ? libraryScan.titleScans : [],
    },
    worker: {
      running: runningIds.length > 0,
      waitingForBackend: Boolean(worker.workerState.waitingForBackend),
      lastError: worker.workerState.lastError ?? null,
      currentJobId: runningIds[0] ?? worker.workerState.currentJobId ?? null,
      nextRetryAt: worker.retryAt ? new Date(worker.retryAt).toISOString() : null,
      recovery: worker.workerState.recovery ? { ...worker.workerState.recovery } : null,
      recoveryPending: queue.jobs().filter((job) => job.recovery && !job.cancelRequested).length,
    },
    backends: pool.describe(),
    tools: buildToolsView(tools),
    languageProfile: settings.getLanguageProfile(),
    statusBar: settings.getStatusBarSettings(),
    activeJobs: queue.activeViews().map((job) => enrichJobView(job, state, settings)),
    history: queue.historyViews(50).map((job) => enrichJobView(job, state, settings)),
    titles: Object.values(state.titles)
      .map((title) => buildTitleSummary(title, queue, settings.getLanguageProfile().targetLang ?? null))
      .sort((a, b) => String(a.title).localeCompare(String(b.title))),
    events: historyEvents(state),
  };
}

module.exports = {
  buildToolsView,
  buildHealth,
  buildSettingsView,
  buildTitleSummary,
  buildOverview,
  buildHistory,
  buildTitleView,
  trackView,
};

'use strict';

const { episodeLabel } = require('./tracks');
const { languageProfileKey } = require('./language-profile');
const { normalizePath } = require('./util');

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

function buildTitleSummary(title, queue) {
  const files = Object.values(title.files || {});
  const scannedFiles = files.filter((file) => file.exists && file.scanned !== false);
  const jobs = queue.jobs();
  const queueableMissingCount = scannedFiles.filter((file) => {
    if (file.hasTargetSub || !file.selectedTrackId) return false;
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    return tracks.some((track) => track.id === file.selectedTrackId && track.translatable);
  }).length;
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
    hasContext: Boolean(title.context?.profile),
    poster: pickPoster(title.images),
    queuedCount: jobs.filter((job) => job.titleId === title.id && job.state === 'queued').length,
    runningCount: jobs.filter((job) => job.titleId === title.id && job.state === 'running').length,
    lastEventAt: title.lastEventAt ?? null,
    updatedAt: title.updatedAt ?? null,
  };
}

function trackView(track) {
  return {
    id: track.id,
    kind: track.kind,
    source: track.source,
    fileName: track.fileName
      ?? (track.videoPath ? normalizePath(track.videoPath).split('/').pop() : null),
    ordinal: track.ordinal ?? null,
    languageCode: track.language?.code ?? null,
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
  const activeContextJob = queue.findActiveContext(titleId);
  const files = Object.values(title.files || {}).map((file) => {
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    const activeJob = queue.findActiveForFile(file.path);
    const targetTracks = tracks
      .filter((track) => track.language?.code && profile.targetLang
        && languageProfileKey(track.language.code) === languageProfileKey(profile.targetLang))
      .map((track) => ({
        languageCode: track.language.code,
        source: track.source,
        fileName: track.fileName ?? null,
      }));
    return {
      id: file.id,
      path: file.path,
      relativePath: file.relativePath ?? null,
      seasonNumber: file.seasonNumber ?? null,
      episodeNumber: file.episodeNumber ?? null,
      episodeTitle: file.episodeTitle ?? null,
      episodeLabel: file.episodeLabel || episodeLabel(file.seasonNumber, file.episodeNumber, file.episodeTitle) || null,
      exists: Boolean(file.exists),
      scanned: file.scanned !== false,
      hasTargetSub: Boolean(file.hasTargetSub),
      targetTracks,
      selectedTrackId: file.selectedTrackId ?? null,
      selectedSource: file.selectedSource ?? null,
      selectionReason: file.selectionReason ?? null,
      tracks: tracks.map((track) => trackView(track)),
      activeJobId: activeJob?.id ?? null,
      lastScannedAt: file.lastScannedAt ?? null,
      error: file.error ?? null,
    };
  }).sort((a, b) => String(a.episodeLabel || a.path).localeCompare(String(b.episodeLabel || b.path)));

  const context = title.context?.profile
    ? {
        profile: title.context.profile,
        updatedAt: title.context.updatedAt ?? null,
        generatedAt: title.context.generatedAt ?? null,
        metadata: title.context.metadata ?? null,
      }
    : { profile: null, updatedAt: null, generatedAt: null, metadata: null };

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
    context,
    files,
    contextJob: activeContextJob ? queue.toView(activeContextJob) : null,
    filesNeedingTranslation: files.filter((file) => file.exists && file.scanned !== false && !file.hasTargetSub && file.selectedTrackId).length,
  };
}

function buildOverview({ state, settings, queue, pool, tools, worker, libraryScan = null }) {
  const runningIds = [...worker.runningJobs.keys()];
  return {
    libraryScan: {
      running: Boolean(libraryScan?.running),
      cancelling: Boolean(libraryScan?.cancelling),
      cancelled: Boolean(libraryScan?.cancelled),
      done: libraryScan?.done ?? 0,
      total: libraryScan?.total ?? 0,
    },
    worker: {
      running: runningIds.length > 0,
      waitingForBackend: Boolean(worker.workerState.waitingForBackend),
      lastError: worker.workerState.lastError ?? null,
      currentJobId: runningIds[0] ?? worker.workerState.currentJobId ?? null,
      nextRetryAt: worker.retryAt ? new Date(worker.retryAt).toISOString() : null,
    },
    backends: pool.describe(),
    tools: buildToolsView(tools),
    languageProfile: settings.getLanguageProfile(),
    activeJobs: queue.activeViews(),
    history: queue.historyViews(50),
    titles: Object.values(state.titles)
      .map((title) => buildTitleSummary(title, queue))
      .sort((a, b) => String(a.title).localeCompare(String(b.title))),
    events: state.events.slice(0, 50).map((event) => ({
      id: event.id,
      at: event.at,
      source: event.source,
      eventType: event.eventType,
      summary: event.summary,
      ok: event.ok !== false,
      error: event.error ?? null,
    })),
  };
}

module.exports = {
  buildToolsView,
  buildHealth,
  buildSettingsView,
  buildTitleSummary,
  buildOverview,
  buildTitleView,
  trackView,
};

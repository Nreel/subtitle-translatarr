'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { mapArrPath } = require('./arr');
const {
  normalizeContextProfile,
  normalizeSeasonNumber,
  seasonKeyFor,
  seasonLabelFor,
  parseSeasonEpisode: parseSeasonEpisodeText,
  contextMatchesTargetLang,
} = require('./context');
const {
  probeVideoFile,
  selectSourceTrack,
  hasTargetSubtitle,
  trackLanguageCode,
  episodeLabel,
  findVideoFiles,
} = require('./tracks');
const { fromTag, languageName } = require('./lang');
const { VERIFICATION_DETECTOR_VERSION } = require('./language-check');
const { languageProfileKey } = require('./language-profile');
const { isSidecarOf, sidecarLanguageToken } = require('./naming');
const {
  httpError,
  normalizePath,
  fileIdFor,
  errorText,
  createCancelledError,
  isCancelledError,
  trackLabel,
  baseName,
} = require('./util');

const SUBTITLE_EXTENSIONS = new Set(['srt', 'ass', 'ssa', 'vtt']);
const VIDEO_EXTENSIONS = new Set([
  'mkv', 'mp4', 'm4v', 'mov', 'avi', 'webm', 'ts', 'm2ts',
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function titleSeasonNumbers(title) {
  const seasons = new Set();
  for (const file of Object.values(title?.files || {})) {
    if (!isPlainObject(file)) continue;
    const season = normalizeSeasonNumber(file.seasonNumber);
    if (season !== null) seasons.add(season);
  }
  return [...seasons].sort((a, b) => a - b);
}

function defaultSeasonNumberForTitle(title) {
  const seasons = titleSeasonNumbers(title);
  return seasons.length > 0 ? seasons[0] : null;
}

/** Omitted season means the title's default season; explicit null means movie/title-wide. */
function resolveSeasonNumber(title, seasonNumber) {
  if (title?.kind === 'movie') return null;
  if (seasonNumber === undefined) return defaultSeasonNumberForTitle(title);
  return normalizeSeasonNumber(seasonNumber);
}

/**
 * Library state: titles, media files, track selection, target-subtitle
 * detection and queue adaptation based on the language profile.
 */
class Library {
  constructor({
    settings,
    state,
    queue,
    tools,
    logger = console,
    persistNow = () => {},
    kick = () => {},
    recordEvent = () => {},
    cacheDir = null,
    invalidateMedia = async () => {},
  }) {
    this.settings = settings;
    this.state = state;
    this.queue = queue;
    this.tools = tools;
    this.logger = logger;
    this.persistNow = persistNow;
    this.kick = kick;
    this.recordEvent = recordEvent;
    this.cacheDir = cacheDir;
    this.invalidateMedia = invalidateMedia;
  }

  guessUntaggedLanguage() {
    return this.settings.getLanguageProfile().untaggedSubtitleMode !== 'skip';
  }

  /** Sonarr/Radarr monitored flags (missing flags count as monitored). */
  isFileMonitoredInArr(title, file) {
    return title?.monitored !== false && file?.monitored !== false;
  }

  /** Whether the verification scope includes this file (monitored flags vs all episodes). */
  isFileEligibleForVerification(title, file, profile = this.settings.getLanguageProfile()) {
    if (profile?.verifyTargetScope === 'all') return true;
    return this.isFileMonitoredInArr(title, file);
  }

  /** Tracks that currently count as the configured target language. */
  targetTracksForFile(file, profile = this.settings.getLanguageProfile()) {
    if (!file || !profile?.targetLang) return [];
    const targetKey = languageProfileKey(profile.targetLang);
    if (!targetKey) return [];
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    return tracks.filter((track) => {
      const code = trackLanguageCode(track, profile.sourceLangMode, {
        untaggedSubtitleMode: profile.untaggedSubtitleMode,
      });
      return Boolean(code) && languageProfileKey(code) === targetKey;
    });
  }

  /**
   * Inputs that determine whether an existing target verification result is
   * still current: target language, identification mode, media fingerprint,
   * and the target track list (including sidecar mtimes).
   */
  targetVerificationSignature(file, profile = this.settings.getLanguageProfile()) {
    if (!file || !profile?.targetLang) return '';
    const targetLang = String(profile.targetLang).trim().toUpperCase();
    const mode = profile.sourceLangLlmConfirm === true ? 'llm' : 'app';
    const tracks = this.targetTracksForFile(file, profile).map((track) => {
      let sidecarMtime = null;
      let sidecarSize = null;
      if (track.source === 'sidecar' && track.path) {
        try {
          const stat = fs.statSync(track.path);
          sidecarMtime = stat.mtimeMs;
          sidecarSize = stat.size;
        } catch {
          sidecarMtime = null;
          sidecarSize = null;
        }
      }
      return [
        track.id,
        track.language?.code ?? null,
        track.language?.tag ?? track.languageTag ?? null,
        sidecarMtime,
        sidecarSize,
      ];
    });
    return JSON.stringify({
      targetLang,
      mode,
      mtimeMs: file.mtimeMs ?? null,
      size: file.size ?? null,
      tracks,
    });
  }

  /**
   * Queue a target-language verification job for a file when the feature is
   * enabled and the current target tracks have not been checked for the
   * current profile/media fingerprint yet.
   */
  scheduleTargetVerification(title, file, {
    kick = false,
    persist = true,
    notify = true,
    onChange = null,
    activeVerifyJobs = null,
  } = {}) {
    if (!title || !file || !file.path) return null;
    const profile = this.settings.getLanguageProfile();
    const removed = (reason) => {
      if (activeVerifyJobs && !activeVerifyJobs.has(file.path)) return 0;
      const count = this.queue.removeVerifyForFile(file.path, { reason, persist, notify });
      if (count > 0) {
        if (activeVerifyJobs) activeVerifyJobs.delete(file.path);
        if (typeof onChange === 'function') onChange();
      }
      return count;
    };
    if (!profile.verifyTargetSubtitles) {
      removed('Target subtitle verification is disabled');
      return null;
    }
    if (!profile.targetLang || !file.exists || file.scanned === false) {
      removed('Target subtitle is not available for verification');
      return null;
    }
    if (!this.isFileEligibleForVerification(title, file, profile)) {
      removed('File is outside the target verification scope');
      return null;
    }
    const targetTracks = this.targetTracksForFile(file, profile);
    if (targetTracks.length === 0) {
      removed('No target-language subtitle track to verify');
      return null;
    }
    const signature = this.targetVerificationSignature(file, profile);
    if (file.targetVerification
      && file.targetVerification.signature === signature
      && (file.targetVerification.status === 'verified'
        || file.targetVerification.detectorVersion === VERIFICATION_DETECTOR_VERSION)) {
      return null;
    }
    const existing = activeVerifyJobs
      ? (activeVerifyJobs.get(file.path) || null)
      : this.queue.findActiveVerifyForFile(file.path);
    if (existing) return existing;
    const result = this.queue.enqueueVerify({
      titleId: title.id,
      titleName: title.title,
      kind: title.kind,
      filePath: file.path,
      episodeLabel: file.episodeLabel || null,
      seasonNumber: this.seasonNumberForFile(title, file),
      persist,
      notify,
      skipExistingCheck: Boolean(activeVerifyJobs),
    });
    if (result.created && activeVerifyJobs) activeVerifyJobs.set(file.path, result.job);
    if (result.created && typeof onChange === 'function') onChange();
    if (kick) this.kick();
    return result.job;
  }

  reportNoSourceTrack(title, file) {
    if (!title || !file || file.exists === false || file.scanned === false) return;
    if (file.hasTargetSub || file.selectedTrackId || file.selectionReason !== 'no-source-track') return;
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    const episode = file.episodeLabel || baseName(file.path || '') || file.id;
    const label = `${title.title || title.id} — ${episode}`;
    try {
      if (tracks.length === 0) {
        this.recordEvent({
          kind: 'notification',
          source: 'library',
          eventType: 'no-subtitle-tracks',
          summary: `No subtitle tracks found to translate from — ${label}`,
          ok: true,
          variant: 'info',
          target: { href: `#/titles/${encodeURIComponent(title.id)}` },
        });
        return;
      }
      const count = tracks.length;
      this.recordEvent({
        kind: 'notification',
        source: 'library',
        eventType: 'no-matching-source-track',
        summary: `App detected ${count} subtitle track${count === 1 ? '' : 's'} but none match the current language profile — ${label}`,
        ok: true,
        variant: 'info',
        target: { href: `#/titles/${encodeURIComponent(title.id)}` },
      });
    } catch {
      // Event history is diagnostic; never fail a scan over it.
    }
  }

  // ---------------------------------------------------------------------------
  // Titles
  // ---------------------------------------------------------------------------

  upsertTitle(input) {
    if (!input || typeof input !== 'object' || typeof input.sourceId !== 'string' || !input.sourceId) return null;
    const existing = this.state.titles[input.sourceId] ?? null;
    const mappings = this.settings.getPathMappings();
    const arrPath = typeof input.path === 'string' && input.path ? input.path : existing?.arrPath ?? null;
    const mappedPath = arrPath ? normalizePath(mapArrPath(arrPath, mappings)) : existing?.path ?? null;
    const now = new Date().toISOString();
    const title = {
      id: input.sourceId,
      source: input.source ?? existing?.source ?? 'sonarr',
      arrId: input.arrId ?? existing?.arrId ?? null,
      kind: input.kind ?? existing?.kind ?? (input.source === 'radarr' ? 'movie' : 'series'),
      title: input.title || existing?.title || input.sourceId,
      year: input.year ?? existing?.year ?? null,
      tvdbId: input.tvdbId ?? existing?.tvdbId ?? null,
      tmdbId: input.tmdbId ?? existing?.tmdbId ?? null,
      imdbId: input.imdbId ?? existing?.imdbId ?? null,
      path: mappedPath,
      arrPath,
      overview: input.overview ?? existing?.overview ?? null,
      genres: Array.isArray(input.genres) ? input.genres : existing?.genres ?? [],
      images: Array.isArray(input.images) ? input.images : existing?.images ?? [],
      originalLanguage: input.originalLanguage ?? existing?.originalLanguage ?? null,
      monitored: typeof input.monitored === 'boolean'
        ? input.monitored
        : (typeof existing?.monitored === 'boolean' ? existing.monitored : null),
      contexts: isPlainObject(existing?.contexts) ? existing.contexts : {},
      files: existing?.files ?? {},
      addedAt: existing?.addedAt ?? now,
      updatedAt: now,
      lastEventAt: now,
    };
    this.state.titles[title.id] = title;
    return title;
  }

  parseSeasonEpisode(...texts) {
    return parseSeasonEpisodeText(...texts);
  }

  /**
   * Resolve the season a title file belongs to. Movies always use the
   * title-wide default; series files fall back to parsing relativePath/path
   * when older metadata lacked seasonNumber.
   */
  seasonNumberForFile(title, file) {
    if (!file) return null;
    if (title?.kind === 'movie') return null;
    const direct = normalizeSeasonNumber(file.seasonNumber);
    if (direct !== null) return direct;
    const parsed = parseSeasonEpisodeText(file.relativePath, file.path);
    if (parsed.seasonNumber !== null) {
      file.seasonNumber = parsed.seasonNumber;
      if ((file.episodeNumber === null || file.episodeNumber === undefined)
        && parsed.episodeNumber !== null) {
        file.episodeNumber = parsed.episodeNumber;
      }
      return parsed.seasonNumber;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Files
  // ---------------------------------------------------------------------------

  /**
   * Register a file reported by the Sonarr/Radarr API without probing it.
   * The file appears in the title immediately (scanned: false); tracks and
   * selection are filled in by Rescan title / webhook events, which avoids
   * probing every file in a large library during a title sync.
   */
  async upsertFileMetadata(title, meta) {
    if (!title || !meta || typeof meta !== 'object') return null;
    const rawPath = typeof meta.path === 'string' ? meta.path : '';
    const mappings = this.settings.getPathMappings();
    const mappedPath = rawPath ? normalizePath(mapArrPath(rawPath, mappings)) : '';
    if (!mappedPath) return null;
    const existing = Object.values(title.files || {}).find((file) => file.path === mappedPath) ?? null;
    const now = new Date().toISOString();
    const parsed = this.parseSeasonEpisode(meta.relativePath, mappedPath);
    const seasonNumber = meta.seasonNumber ?? parsed.seasonNumber ?? existing?.seasonNumber ?? null;
    const episodeNumber = meta.episodeNumber ?? parsed.episodeNumber ?? existing?.episodeNumber ?? null;
    const episodeTitle = meta.episodeTitle ?? existing?.episodeTitle ?? null;
    let stat = null;
    try {
      const candidate = fs.statSync(mappedPath);
      if (candidate.isFile()) stat = candidate;
    } catch {
      stat = null;
    }
    // Don't overwrite the old Arr ID before the replacement check. A sync
    // can arrive before the Download webhook, or be the only notification.
    if (existing?.arrFileId != null && meta.arrFileId != null && String(existing.arrFileId) !== String(meta.arrFileId)) {
      if (stat) return this.upsertFileFromMeta(title, meta, { inspectDialogue: false });
      return existing;
    }
    const exists = Boolean(stat);
    const fileId = existing?.id ?? fileIdFor(mappedPath);
    const wasScanned = Boolean(existing && (
      existing.scanned === true
      || existing.lastScannedAt
      || (Array.isArray(existing.tracks) && existing.tracks.length > 0)
    ));
    if (existing && existing.scanned === false && wasScanned) existing.scanned = true;
    const file = {
      id: fileId,
      path: mappedPath,
      arrPath: rawPath || existing?.arrPath || mappedPath,
      relativePath: meta.relativePath ? normalizePath(meta.relativePath) : (existing?.relativePath ?? null),
      arrFileId: meta.arrFileId ?? existing?.arrFileId ?? null,
      monitored: typeof meta.monitored === 'boolean'
        ? meta.monitored
        : (typeof existing?.monitored === 'boolean' ? existing.monitored : null),
      seasonNumber,
      episodeNumber,
      episodeTitle,
      episodeLabel: episodeLabel(seasonNumber, episodeNumber, episodeTitle) || existing?.episodeLabel || '',
      exists,
      scanned: wasScanned,
      tracks: Array.isArray(existing?.tracks) ? existing.tracks : [],
      hasTargetSub: existing?.hasTargetSub ?? false,
      manualTrackId: existing?.manualTrackId ?? null,
      selectedTrackId: existing?.selectedTrackId ?? null,
      selectedSource: existing?.selectedSource ?? null,
      selectionReason: existing?.selectionReason ?? (exists ? 'not-scanned' : 'file-missing'),
      error: exists ? (existing?.error ?? null) : 'File not found on disk (check media mounts and path mappings)',
      lastScannedAt: existing?.lastScannedAt ?? null,
      targetVerification: existing?.targetVerification ?? null,
      mtimeMs: existing?.mtimeMs ?? stat?.mtimeMs ?? null,
      size: existing?.size ?? stat?.size ?? (Number.isFinite(meta.size) ? meta.size : null),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (existing && existing.id !== file.id) delete title.files[existing.id];
    title.files[file.id] = file;
    title.updatedAt = now;
    return file;
  }

  async upsertFileFromMeta(title, meta, { mapped = false, inspectDialogue = true } = {}) {
    if (!title || !meta || typeof meta !== 'object') return null;
    const rawPath = typeof meta.path === 'string' ? meta.path : '';
    const mappings = this.settings.getPathMappings();
    const mappedPath = rawPath
      ? normalizePath(mapped ? rawPath : mapArrPath(rawPath, mappings))
      : '';
    if (!mappedPath) return null;

    const existing = Object.values(title.files || {}).find(file => file.path === mappedPath) ?? null;

    let stat = null;
    let statError = null;
    try {
      const candidate = fs.statSync(mappedPath);
      if (!candidate.isFile()) throw new Error('not a regular file');
      stat = candidate;
    } catch (error) {
      statError = error;
    }

    const incomingArrFileId = meta.arrFileId ?? null;
    const mediaChanged = Boolean(existing && stat && (
      (incomingArrFileId != null
        && existing.arrFileId != null
        && String(incomingArrFileId) !== String(existing.arrFileId))
      || (existing.mtimeMs != null && Math.abs(stat.mtimeMs - existing.mtimeMs) > 0.5)
      || (existing.size != null && stat.size !== existing.size)
    ));
    if (mediaChanged) {
      const profile = this.settings.getLanguageProfile();
      const moved = this.backupStaleTargetSidecars(mappedPath, profile.targetLang);
      this.queue.removeForFile(mappedPath, { reason: 'Media file was updated' });
      await this.invalidateMedia(existing);
      try {
        this.recordEvent({
          kind: 'notification',
          source: 'library',
          eventType: 'file-updated',
          summary: moved.length > 0
            ? `Media file updated: ${baseName(mappedPath)} — previous target subtitle moved aside`
            : `Media file updated: ${baseName(mappedPath)}`,
          ok: true,
          variant: 'info',
          target: { href: `#/titles/${encodeURIComponent(title.id)}` },
        });
      } catch {
        // Event history is diagnostic; never fail a media update over it.
      }
    }

    const now = new Date().toISOString();
    const parsed = this.parseSeasonEpisode(meta.relativePath, mappedPath);
    const seasonNumber = Number.isFinite(meta.seasonNumber)
      ? meta.seasonNumber
      : (parsed.seasonNumber ?? existing?.seasonNumber ?? null);
    const episodeNumber = Number.isFinite(meta.episodeNumber)
      ? meta.episodeNumber
      : (parsed.episodeNumber ?? existing?.episodeNumber ?? null);
    const episodeTitle = meta.episodeTitle ?? existing?.episodeTitle ?? null;
    const fileId = existing?.id ?? fileIdFor(mappedPath);
    const file = {
      id: fileId,
      path: mappedPath,
      arrPath: rawPath || existing?.arrPath || mappedPath,
      relativePath: meta.relativePath ? normalizePath(meta.relativePath) : (existing?.relativePath ?? null),
      arrFileId: meta.arrFileId ?? existing?.arrFileId ?? null,
      monitored: typeof meta.monitored === 'boolean'
        ? meta.monitored
        : (typeof existing?.monitored === 'boolean' ? existing.monitored : null),
      seasonNumber,
      episodeNumber,
      episodeTitle,
      episodeLabel: episodeLabel(seasonNumber, episodeNumber, episodeTitle) || existing?.episodeLabel || '',
      exists: false,
      scanned: false,
      tracks: [],
      hasTargetSub: false,
      manualTrackId: existing?.manualTrackId ?? null,
      selectedTrackId: existing?.selectedTrackId ?? null,
      selectedSource: existing?.selectedSource ?? null,
      selectionReason: existing?.selectionReason ?? null,
      error: null,
      lastScannedAt: null,
      targetVerification: mediaChanged ? null : (existing?.targetVerification ?? null),
      mtimeMs: null,
      size: null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (existing && existing.id !== file.id) delete title.files[existing.id];

    if (stat) {
      file.exists = true;
      file.mtimeMs = stat.mtimeMs;
      file.size = stat.size;
    } else {
      file.exists = false;
      file.error = statError?.code === 'ENOENT'
        ? 'File not found on disk (check media mounts and path mappings)'
        : (statError?.message || 'File not found on disk (check media mounts and path mappings)');
    }

    if (file.exists) {
      try {
        const probed = await probeVideoFile(mappedPath, this.tools, {
          inspectDialogue,
          guessUntaggedLanguage: this.guessUntaggedLanguage(),
          cacheDir: this.cacheDir,
        });
        file.tracks = probed.tracks;
        file.mtimeMs = probed.mtimeMs;
        file.size = probed.size;
        file.error = null;
      } catch (error) {
        const previousTracks = Array.isArray(existing?.tracks) ? existing.tracks : [];
        file.tracks = !mediaChanged && previousTracks.length > 0 ? previousTracks : [];
        file.error = errorText(error);
      }
    }
    file.scanned = file.exists === true;
    file.lastScannedAt = now;
    file.updatedAt = now;
    title.files[file.id] = file;
    title.updatedAt = now;
    return file;
  }

  /**
   * Fast bulk scan for metadata-imported files: ffprobe + sibling sidecars
   * without extracting ASS streams for dialogue heuristics. Fills tracks and
   * target/subtitle selection for display and manual queuing, but does not
   * enqueue automatic backlog translation jobs.
   */
  async scanFileFast(title, file, { force = false, signal = null } = {}) {
    if (!title || !file || !file.path) return file;
    if (signal?.aborted) throw createCancelledError();
    if (!force && file.scanned !== false) return file;
    const now = new Date().toISOString();
    // Probe into a local snapshot first. Cancellation (or any abort race)
    // must leave the stored file untouched so it stays unscanned and can be
    // retried, and a cancelled force-rescan keeps its previous good tracks.
    let snapshot;
    try {
      const stat = fs.statSync(file.path);
      if (!stat.isFile()) throw new Error('not a regular file');
      const probed = await probeVideoFile(file.path, this.tools, {
        inspectDialogue: false,
        guessUntaggedLanguage: this.guessUntaggedLanguage(),
        signal,
        cacheDir: this.cacheDir,
      });
      snapshot = {
        exists: true,
        tracks: probed.tracks,
        mtimeMs: probed.mtimeMs,
        size: probed.size,
        error: null,
      };
    } catch (error) {
      if (isCancelledError(error, signal)) throw createCancelledError();
      snapshot = {
        exists: error.code !== 'ENOENT' && fs.existsSync(file.path),
        tracks: [],
        mtimeMs: file.mtimeMs ?? null,
        size: file.size ?? null,
        error: error.code === 'ENOENT'
          ? 'File not found on disk (check media mounts and path mappings)'
          : errorText(error),
      };
    }
    if (signal?.aborted) throw createCancelledError();

    file.exists = snapshot.exists;
    file.tracks = snapshot.tracks;
    file.mtimeMs = snapshot.mtimeMs;
    file.size = snapshot.size;
    file.error = snapshot.error;
    const profile = this.settings.getLanguageProfile();
    const tracks = Array.isArray(file.tracks) ? file.tracks : [];
    file.hasTargetSub = hasTargetSubtitle(tracks, profile.targetLang, {
      sourceLangMode: profile.sourceLangMode,
      untaggedSubtitleMode: profile.untaggedSubtitleMode,
    });
    if (file.hasTargetSub) {
      file.selectedTrackId = null;
      file.selectedSource = null;
      file.selectionReason = 'target-subtitle-present';
    } else {
      const manual = file.manualTrackId
        ? tracks.find((track) => track.id === file.manualTrackId && track.translatable)
        : null;
      if (!manual && file.manualTrackId) file.manualTrackId = null;
      let selected = manual;
      let source = manual ? 'manual' : null;
      let reason = null;
      if (!selected) {
        const choice = selectSourceTrack(tracks, profile);
        if (choice.action === 'translate') {
          selected = choice.track;
          source = 'auto';
        } else {
          reason = choice.reason || 'no-source-track';
        }
      }
      file.selectedTrackId = selected?.id ?? null;
      file.selectedSource = source;
      file.selectionReason = reason;
    }
    file.scanned = true;
    file.lastScannedAt = now;
    file.updatedAt = now;
    title.updatedAt = now;
    return file;
  }

  async reprobeFile(file) {
    if (!file) return file;
    try {
      const stat = fs.statSync(file.path);
      if (!stat.isFile()) throw new Error('not a regular file');
      file.exists = true;
      const probed = await probeVideoFile(file.path, this.tools, {
        guessUntaggedLanguage: this.guessUntaggedLanguage(),
        cacheDir: this.cacheDir,
      });
      file.tracks = probed.tracks;
      file.mtimeMs = probed.mtimeMs;
      file.size = probed.size;
      file.error = null;
    } catch (error) {
      file.tracks = [];
      file.exists = error.code !== 'ENOENT' && fs.existsSync(file.path);
      file.error = error.code === 'ENOENT'
        ? 'File not found on disk (check media mounts and path mappings)'
        : errorText(error);
    }
    file.lastScannedAt = new Date().toISOString();
    return file;
  }

  relativeTo(folder, filePath) {
    const rel = path.relative(normalizePath(folder), normalizePath(filePath));
    return normalizePath(rel);
  }

  async scanTitleFolder(title, { folder = title.path, inspectDialogue = true } = {}) {
    if (!title || !title.path || !folder) return 0;
    const root = normalizePath(folder);
    let stat;
    try {
      stat = fs.statSync(root);
    } catch {
      return 0;
    }
    let videos = [];
    if (stat.isFile()) {
      videos = [root];
    } else if (stat.isDirectory()) {
      videos = findVideoFiles(root).map((entry) => normalizePath(entry));
    }
    const foundPaths = new Set();
    for (const videoPath of videos) {
      const relativePath = this.relativeTo(root, videoPath);
      const parsed = this.parseSeasonEpisode(relativePath, videoPath);
      const existing = Object.values(title.files || {}).find((file) => file.path === videoPath);
      const meta = {
        arrFileId: existing?.arrFileId ?? null,
        monitored: typeof existing?.monitored === 'boolean' ? existing.monitored : null,
        path: videoPath,
        relativePath: existing?.relativePath ?? relativePath,
        seasonNumber: parsed.seasonNumber ?? existing?.seasonNumber ?? null,
        episodeNumber: parsed.episodeNumber ?? existing?.episodeNumber ?? null,
        episodeTitle: existing?.episodeTitle ?? null,
      };
      const file = await this.upsertFileFromMeta(title, meta, { mapped: true, inspectDialogue });
      if (file) foundPaths.add(file.path);
    }
    const rootPrefix = root.endsWith('/') ? root : `${root}/`;
    for (const file of Object.values(title.files || {})) {
      const inScope = file.path === root || file.path.startsWith(rootPrefix);
      if (inScope && !foundPaths.has(file.path)) {
        delete title.files[file.id];
        this.queue.removeForFile(file.path, { reason: 'Media file is no longer on disk' });
        await this.invalidateMedia(file);
      }
    }
    title.updatedAt = new Date().toISOString();
    return foundPaths.size;
  }

  async refreshTitle(id) {
    const title = this.state.titles[id];
    if (!title) throw httpError(404, 'Title not found');
    if (!title.path) throw httpError(400, 'Title has no folder path');
    let stat;
    try {
      stat = fs.statSync(title.path);
    } catch {
      throw httpError(400, `Title folder is not accessible: ${title.path}`);
    }
    if (stat.isFile()) {
      await this.upsertFileFromMeta(title, {
        path: title.path,
        relativePath: path.basename(title.path),
        seasonNumber: null,
        episodeNumber: null,
      }, { mapped: true });
    } else {
      await this.scanTitleFolder(title, { folder: title.path });
    }
    this.evaluateTitle(title, { autoQueue: true, reportSourceIssues: true });
    this.persistNow();
    this.kick();
    return Object.keys(title.files || {}).length;
  }

  findTitleForFile(filePath) {
    let best = null;
    for (const title of Object.values(this.state.titles)) {
      for (const file of Object.values(title.files || {})) {
        if (file.path === filePath) return { title, file };
      }
      if (title.path) {
        const titlePath = normalizePath(title.path);
        const prefix = titlePath.endsWith('/') ? titlePath : `${titlePath}/`;
        if ((filePath === titlePath || filePath.startsWith(prefix))
          && (!best || titlePath.length > normalizePath(best.title.path).length)) {
          best = { title, file: null };
        }
      }
    }
    return best;
  }

  async rescanMappedPath(rawPath, { warnings = [] } = {}) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) return 0;
    const mappings = this.settings.getPathMappings();
    let target = normalizePath(mapArrPath(rawPath, mappings));
    if (!target) return 0;

    const ext = path.extname(target).slice(1).toLowerCase();
    if (SUBTITLE_EXTENSIONS.has(ext)) {
      // Bazarr may report the subtitle path instead of the video path.
      const dir = path.posix.dirname(target);
      const subName = path.posix.basename(target);
      let resolved = null;
      try {
        for (const name of fs.readdirSync(dir)) {
          const candidateExt = path.extname(name).slice(1).toLowerCase();
          if (!VIDEO_EXTENSIONS.has(candidateExt)) continue;
          const base = path.posix.basename(name, path.extname(name));
          if (isSidecarOf(subName, base)) {
            resolved = path.posix.join(dir, name);
            break;
          }
        }
      } catch {
        resolved = null;
      }
      if (!resolved) {
        warnings.push(`no video file found for subtitle ${path.posix.basename(target)}`);
        return 0;
      }
      target = resolved;
    }

    let stat = null;
    try {
      stat = fs.statSync(target);
    } catch {
      stat = null;
    }

    let touched = 0;
    if (stat && stat.isDirectory()) {
      const matching = Object.values(this.state.titles).filter((title) => {
        if (!title.path) return false;
        const titlePath = normalizePath(title.path);
        return titlePath === target
          || titlePath.startsWith(`${target}/`)
          || target.startsWith(`${titlePath}/`);
      });
      if (matching.length > 0) {
        for (const title of matching) {
          const titlePath = normalizePath(title.path);
          const folder = target.startsWith(`${titlePath}/`) ? target : titlePath;
          // Bazarr only needs track/sidecar detection; full ASS dialogue
          // extraction here can block the webhook queue for minutes on a
          // large series folder.
          await this.scanTitleFolder(title, { folder, inspectDialogue: false });
          this.evaluateTitle(title, { reportSourceIssues: true });
          touched += 1;
        }
        return touched;
      }
      // No direct title match: probe any known video files inside the folder.
      for (const videoPath of findVideoFiles(target).map((entry) => normalizePath(entry))) {
        const info = this.findTitleForFile(videoPath);
        if (!info) continue;
        const relativePath = this.relativeTo(info.title.path || target, videoPath);
        const parsed = this.parseSeasonEpisode(relativePath, videoPath);
        await this.upsertFileFromMeta(info.title, {
          path: videoPath,
          relativePath,
          seasonNumber: parsed.seasonNumber,
          episodeNumber: parsed.episodeNumber,
        }, { mapped: true, inspectDialogue: false });
        this.evaluateTitle(info.title, { reportSourceIssues: true });
        touched += 1;
      }
      if (touched === 0) warnings.push(`no known title matches ${path.posix.basename(target)}`);
      return touched;
    }

    if (!stat) {
      warnings.push(`path not found: ${path.posix.basename(target)}`);
      return 0;
    }

    const info = this.findTitleForFile(target);
    if (!info) {
      warnings.push(`no known title matches ${path.posix.basename(target)}`);
      return 0;
    }
    const existing = info.file;
    const relativePath = existing?.relativePath
      || this.relativeTo(info.title.path || path.posix.dirname(target), target);
    const parsed = this.parseSeasonEpisode(relativePath, target);
    await this.upsertFileFromMeta(info.title, {
      arrFileId: existing?.arrFileId ?? null,
      path: target,
      relativePath,
      seasonNumber: existing?.seasonNumber ?? parsed.seasonNumber,
      episodeNumber: existing?.episodeNumber ?? parsed.episodeNumber,
      episodeTitle: existing?.episodeTitle ?? null,
    }, { mapped: true, inspectDialogue: false });
    this.evaluateTitle(info.title, { reportSourceIssues: true });
    return 1;
  }

  findTargetSidecarsOnDisk(videoPath, targetLang) {
    const targetKey = languageProfileKey(String(targetLang ?? '').trim());
    if (!targetKey) return [];
    const dir = path.dirname(videoPath);
    const base = path.basename(videoPath, path.extname(videoPath));
    let siblings = [];
    try {
      siblings = fs.readdirSync(dir);
    } catch {
      return [];
    }
    const matches = [];
    for (const name of siblings) {
      if (!isSidecarOf(name, base)) continue;
      const ext = path.extname(name).slice(1).toLowerCase();
      if (!SUBTITLE_EXTENSIONS.has(ext)) continue;
      const token = sidecarLanguageToken(name, base);
      const mapped = fromTag(token, { extended: true });
      if (mapped?.code && languageProfileKey(mapped.code) === targetKey) {
        matches.push(path.join(dir, name));
      }
    }
    return matches;
  }

  hasTargetSidecarOnDisk(videoPath, targetLang) {
    return this.findTargetSidecarsOnDisk(videoPath, targetLang).length > 0;
  }

  /**
   * Move existing target-language sidecars aside after the media file itself
   * changed so they are no longer treated as valid target subtitles. Backup
   * names end in `.bak` so sidecar discovery ignores them, and nothing is
   * deleted.
   */
  backupStaleTargetSidecars(videoPath, targetLang) {
    const sidecars = this.findTargetSidecarsOnDisk(videoPath, targetLang);
    const moved = [];
    for (const sidecarPath of sidecars) {
      const timestamp = Date.now();
      let destination = null;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const suffix = attempt === 0 ? '' : `-${attempt}`;
        const candidate = `${sidecarPath}.stale-${timestamp}${suffix}.bak`;
        if (!fs.existsSync(candidate)) {
          destination = candidate;
          break;
        }
      }
      if (!destination) {
        this.logger.warn?.(`Could not move stale subtitle ${baseName(sidecarPath)}: no available backup filename`);
        continue;
      }
      try {
        fs.renameSync(sidecarPath, destination);
        moved.push(destination);
      } catch (error) {
        this.logger.warn?.(`Could not move stale subtitle ${baseName(sidecarPath)}: ${errorText(error)}`);
      }
    }
    return moved;
  }

  monitorMode() {
    const mode = this.settings.getLibrarySettings?.()?.monitorMode;
    return mode === 'all' || mode === 'none' ? mode : 'monitored';
  }

  isTitleMonitored(title) {
    const mode = this.monitorMode();
    if (mode === 'all') return true;
    if (mode === 'none') return false;
    return title?.monitored !== false;
  }

  isFileMonitored(title, file) {
    const mode = this.monitorMode();
    if (mode === 'all') return true;
    if (mode === 'none') return false;
    if (title?.monitored === false || file?.monitored === false) return false;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Evaluation and queue adaptation
  // ---------------------------------------------------------------------------

  /**
   * Recompute per-file target detection and track selection, adapt the queue,
   * and (when enabled) queue context + translation for missing target subs.
   */
  evaluateTitle(title, {
    kick = true,
    autoQueue = false,
    autoQueuePaths = null,
    autoContextQueue = false,
    reportSourceIssues = false,
    reportSourceIssuePaths = null,
  } = {}) {
    if (!title) return;
    const profile = this.settings.getLanguageProfile();
    const queueSettings = this.settings.getQueueSettings();
    const now = new Date().toISOString();
    const verifyEnabledForTitle = profile.verifyTargetSubtitles === true;
    let verifyChanged = false;
    const markVerifyChanged = () => { verifyChanged = true; };
    const markVerifyRemoved = (count) => { if (count > 0) verifyChanged = true; };
    let activeVerifyJobs = null;
    if (!verifyEnabledForTitle) {
      markVerifyRemoved(this.queue.removeMatching(
        (job) => job.type === 'verify' && job.titleId === title.id && !job.cancelRequested,
        { reason: 'Target subtitle verification is disabled', persist: false, notify: false },
      ));
    } else {
      if (profile.verifyTargetScope !== 'all') {
        const eligiblePaths = new Set(
          Object.values(title.files || {})
            .filter((entry) => entry && entry.path && this.isFileEligibleForVerification(title, entry, profile))
            .map((entry) => entry.path),
        );
        markVerifyRemoved(this.queue.removeMatching(
          (job) => job.type === 'verify'
            && job.titleId === title.id
            && !job.cancelRequested
            && !eligiblePaths.has(job.filePath),
          {
            reason: 'File is outside the target verification scope',
            persist: false,
            notify: false,
          },
        ));
      }
      activeVerifyJobs = new Map(
        this.queue.state.queue
          .filter((job) => job.type === 'verify' && !job.cancelRequested)
          .map((job) => [job.filePath, job]),
      );
    }
    const allowAutoQueue = (file) => autoQueue
      && (!autoQueuePaths || autoQueuePaths.has(file.path))
      && this.isFileMonitored(title, file);
    const shouldReportSourceIssue = (file) => reportSourceIssues
      && (!reportSourceIssuePaths || reportSourceIssuePaths.has(file.path));
    const seasonActivity = new Map();
    const activityFor = (seasonNumber) => {
      const normalizedSeason = normalizeSeasonNumber(seasonNumber);
      const key = seasonKeyFor(normalizedSeason);
      let activity = seasonActivity.get(key);
      if (!activity) {
        activity = {
          seasonNumber: normalizedSeason,
          needs: false,
          unscanned: false,
          unmonitored: false,
          targetPresent: false,
          noSource: false,
          noTarget: false,
          missing: false,
        };
        seasonActivity.set(key, activity);
      }
      return activity;
    };
    const seasonHasCurrentContext = (seasonNumber) => {
      const record = this.contextForSeason(title, seasonNumber);
      return Boolean(record && contextMatchesTargetLang(record.profile, profile.targetLang));
    };
    for (const file of Object.values(title.files || {})) {
      if (!file || !file.path) continue;
      const fileSeasonNumber = this.seasonNumberForFile(title, file);
      const activity = activityFor(fileSeasonNumber);
      if (file.scanned === false) {
        if (this.isFileMonitored(title, file)) {
          activity.unscanned = true;
        } else {
          activity.unmonitored = true;
          this.queue.removeForFile(file.path, {
            reason: 'File is not monitored',
            keepManual: true,
            includeVerify: false,
          });
        }
        file.hasTargetSub = false;
        file.selectedTrackId = null;
        file.selectedSource = null;
        file.selectionReason = file.exists ? 'not-scanned' : 'file-missing';
        delete file.targetVerification;
        if (verifyEnabledForTitle) {
          markVerifyRemoved(this.queue.removeVerifyForFile(file.path, {
            reason: 'File has not been scanned yet',
            persist: false,
            notify: false,
          }));
        }
        continue;
      }
      if (!file.exists) {
        activity.missing = true;
        file.hasTargetSub = false;
        file.selectedTrackId = null;
        file.selectedSource = null;
        file.selectionReason = 'file-missing';
        delete file.targetVerification;
        this.queue.removeForFile(file.path, {
          reason: 'Media file is missing on disk',
          includeVerify: false,
        });
        if (verifyEnabledForTitle) {
          markVerifyRemoved(this.queue.removeVerifyForFile(file.path, {
            reason: 'Media file is missing on disk',
            persist: false,
            notify: false,
          }));
        }
        continue;
      }
      const tracks = Array.isArray(file.tracks) ? file.tracks : [];
      const hasTarget = hasTargetSubtitle(tracks, profile.targetLang, {
        sourceLangMode: profile.sourceLangMode,
        untaggedSubtitleMode: profile.untaggedSubtitleMode,
      });
      file.hasTargetSub = hasTarget;
      if (hasTarget) {
        activity.targetPresent = true;
        file.selectedTrackId = null;
        file.selectedSource = null;
        file.selectionReason = 'target-subtitle-present';
        const activeTranslate = this.queue.findActiveForFile(file.path);
        const verificationMatchesProfile = Boolean(file.targetVerification
          && profile.targetLang
          && languageProfileKey(file.targetVerification.targetLang) === languageProfileKey(profile.targetLang));
        const preserveMismatchRepair = Boolean(
          activeTranslate
          && activeTranslate.replaceMismatch
          && file.targetVerification
          && file.targetVerification.status === 'mismatch'
          && verificationMatchesProfile,
        );
        const preserveReplacement = Boolean(
          activeTranslate
          && activeTranslate.replaceTarget
          && (activeTranslate.manual || activeTranslate.userQueued),
        );
        const preserveActiveTranslate = preserveMismatchRepair || preserveReplacement;
        if (!preserveActiveTranslate) {
          this.queue.removeForFile(file.path, {
            reason: 'Target-language subtitle is already present',
            includeVerify: false,
          });
        }
        if (verifyEnabledForTitle) {
          if (preserveActiveTranslate) {
            markVerifyRemoved(this.queue.removeVerifyForFile(file.path, {
              reason: preserveMismatchRepair ? 'Mismatch translation is queued' : 'Replacement translation is queued',
              persist: false,
              notify: false,
            }));
            if (activeVerifyJobs) activeVerifyJobs.delete(file.path);
          } else {
            this.scheduleTargetVerification(title, file, {
              persist: false,
              notify: false,
              onChange: markVerifyChanged,
              activeVerifyJobs,
            });
          }
        }
        continue;
      }
      delete file.targetVerification;
      if (verifyEnabledForTitle) {
        markVerifyRemoved(this.queue.removeVerifyForFile(file.path, {
          reason: 'Target-language subtitle is no longer present',
          persist: false,
          notify: false,
        }));
      }

      const manualTrack = file.manualTrackId
        ? tracks.find((track) => track.id === file.manualTrackId && track.translatable)
        : null;
      if (!manualTrack && file.manualTrackId) file.manualTrackId = null;

      let selected = manualTrack;
      let source = manualTrack ? 'manual' : null;
      let reason = null;
      if (!selected) {
        const choice = selectSourceTrack(tracks, profile);
        if (choice.action === 'translate') {
          selected = choice.track;
          source = 'auto';
        } else {
          reason = choice.reason || 'no-source-track';
        }
      }
      file.selectedTrackId = selected?.id ?? null;
      file.selectedSource = source;
      file.selectionReason = reason;

      if (!selected) {
        if (reason === 'no-target-language') activity.noTarget = true;
        else activity.noSource = true;
        if (shouldReportSourceIssue(file)) this.reportNoSourceTrack(title, file);
        const removalReason = reason === 'no-source-track'
          ? 'No source-language subtitle track available'
          : (reason === 'no-target-language' ? 'No target language configured' : 'No subtitle track to translate');
        this.queue.removeForFile(file.path, { reason: removalReason, includeVerify: false });
        continue;
      }

      if (!this.isFileMonitored(title, file)) {
        activity.unmonitored = true;
        this.queue.removeForFile(file.path, {
          reason: 'File is not monitored',
          keepManual: true,
          includeVerify: false,
        });
        continue;
      }

      activity.needs = true;
      const active = this.queue.findActiveForFile(file.path);
      if (active && !active.cancelRequested) {
        if (active.trackId !== selected.id) {
          if (active.state === 'queued') {
            if (!active.manual) {
              active.trackId = selected.id;
              active.trackLabel = trackLabel(selected);
              active.progress = { ...active.progress, message: 'Queued' };
              this.queue.save();
            }
          } else if (active.state === 'running' && !active.manual && !active.userQueued) {
            this.queue.removeForFile(file.path, {
              reason: 'Track selection changed',
              includeVerify: false,
            });
            if (allowAutoQueue(file)) {
              this.queue.enqueueTranslate({
                titleId: title.id,
                titleName: title.title,
                kind: title.kind,
                filePath: file.path,
                episodeLabel: file.episodeLabel || null,
                seasonNumber: fileSeasonNumber,
                trackId: selected.id,
                trackLabel: trackLabel(selected),
                manual: Boolean(file.manualTrackId && selected.id === file.manualTrackId),
              });
            }
          }
        }
      } else if (allowAutoQueue(file)) {
        this.queue.enqueueTranslate({
          titleId: title.id,
          titleName: title.title,
          kind: title.kind,
          filePath: file.path,
          episodeLabel: file.episodeLabel || null,
          seasonNumber: fileSeasonNumber,
          trackId: selected.id,
          trackLabel: trackLabel(selected),
          manual: Boolean(file.manualTrackId && selected.id === file.manualTrackId),
        });
      }
    }

    for (const activeContext of this.queue.findActiveContexts(title.id)) {
      if (activeContext.manual) continue;
      const key = seasonKeyFor(activeContext.seasonNumber ?? null);
      const activity = seasonActivity.get(key) || {
        needs: false,
        unscanned: false,
        unmonitored: false,
        targetPresent: false,
        noSource: false,
        noTarget: false,
        missing: false,
      };
      if (!activity.needs && !activity.unscanned) {
        let reason = 'No files need translation';
        if (activity.unmonitored) reason = 'File is not monitored';
        else if (activity.targetPresent) reason = 'Target-language subtitle is already present';
        else if (activity.noTarget) reason = 'No target language configured';
        else if (activity.noSource) reason = 'No source-language subtitle track available';
        else if (activity.missing) reason = 'Media file is missing on disk';
        this.queue.removeContextForTitle(title.id, {
          seasonNumber: activeContext.seasonNumber ?? null,
          reason,
        });
      }
    }

    if ((autoQueue || autoContextQueue) && queueSettings.autoContext && profile.targetLang) {
      for (const activity of seasonActivity.values()) {
        if (!activity.needs) continue;
        if (seasonHasCurrentContext(activity.seasonNumber)) continue;
        if (this.queue.findActiveContext(title.id, activity.seasonNumber)) continue;
        this.queue.enqueueContext({
          titleId: title.id,
          titleName: title.title,
          kind: title.kind,
          seasonNumber: activity.seasonNumber,
          seasonLabel: seasonLabelFor(activity.seasonNumber, title.kind),
        });
      }
    }

    if (verifyChanged) this.queue.save();
    title.updatedAt = now;
    if (kick) this.kick();
  }

  /** Stored context record for one season (null key = movie/title-wide). */
  contextForSeason(title, seasonNumber) {
    const contexts = isPlainObject(title?.contexts) ? title.contexts : null;
    if (!contexts) return null;
    const record = contexts[seasonKeyFor(seasonNumber)];
    return isPlainObject(record) && isPlainObject(record.profile) ? record : null;
  }

  /** Subtitle tracks in one season to sample for context generation. */
  sampleTracksForSeason(title, profile, seasonNumber = null) {
    const wantedKey = seasonKeyFor(seasonNumber);
    const tracks = [];
    const seen = new Set();
    for (const file of Object.values(title.files || {})) {
      if (!file.exists) continue;
      if (seasonKeyFor(this.seasonNumberForFile(title, file)) !== wantedKey) continue;
      const fileTracks = Array.isArray(file.tracks) ? file.tracks : [];
      let chosen = file.selectedTrackId
        ? fileTracks.find((track) => track.id === file.selectedTrackId && track.translatable)
        : null;
      if (!chosen) {
        const choice = selectSourceTrack(fileTracks, profile);
        if (choice.action === 'translate') chosen = choice.track;
      }
      if (!chosen && (profile.audioSpeakers || (profile.japaneseSpeech && profile.preferMatchingAudio))) {
        chosen = selectSourceTrack(fileTracks, profile, { ignoreTargetSubtitle: true }).track;
        if (!chosen && profile.audioSpeakers && profile.audioMismatch === 'skip') continue;
      }
      if (!chosen) chosen = fileTracks.find((track) => track.translatable) ?? null;
      if (chosen && !seen.has(chosen.id)) {
        seen.add(chosen.id);
        tracks.push(chosen);
      }
    }
    return tracks;
  }

  // ---------------------------------------------------------------------------
  // User queue actions
  // ---------------------------------------------------------------------------

  queueTranslation(titleId, fileId, trackId, { replaceTarget = false, identifySpeakers = false, refreshAudio = false } = {}) {
    const title = this.state.titles[titleId];
    if (!title) throw httpError(404, 'Title not found');
    const file = title.files?.[fileId] ?? Object.values(title.files || {}).find((entry) => entry.id === fileId);
    if (!file) throw httpError(404, 'File not found');
    if (!file.exists) throw httpError(400, 'Media file does not exist on disk');
    if (file.scanned === false) throw httpError(400, 'File has not been scanned yet. Use Rescan title first.');
    if (typeof trackId !== 'string' || !trackId) throw httpError(400, 'trackId is required');
    const track = (file.tracks || []).find((entry) => entry.id === trackId);
    if (!track) throw httpError(404, 'Track not found');
    if (!track.translatable) throw httpError(400, track.reason || 'Track cannot be translated');
    const profile = this.settings.getLanguageProfile();
    const targetLang = profile.targetLang;
    const targetPresent = Boolean(file.hasTargetSub || hasTargetSubtitle(file.tracks, targetLang, {
      sourceLangMode: profile.sourceLangMode,
      untaggedSubtitleMode: profile.untaggedSubtitleMode,
    }));
    if (targetPresent && !replaceTarget) {
      throw httpError(400, 'Target-language subtitle already exists for this file');
    }
    if (replaceTarget) {
      const targetKey = languageProfileKey(String(targetLang ?? '').trim());
      const trackCode = trackLanguageCode(track, profile.sourceLangMode, {
        untaggedSubtitleMode: profile.untaggedSubtitleMode,
      });
      if (targetKey && trackCode && languageProfileKey(trackCode) === targetKey) {
        throw httpError(400, 'Choose a source-language track to re-translate from');
      }
    }

    if (this.queue.findActiveForFile(file.path)?.replaceMismatch) {
      throw httpError(409, 'Finish or cancel the active mismatch repair first.');
    }
    if (refreshAudio && (!replaceTarget || this.queue.findActiveForFile(file.path))) {
      throw httpError(409, 'Start fresh analysis with Re-translate when this file has no active job.');
    }
    file.manualTrackId = track.id;
    if (!targetPresent) {
      file.selectedTrackId = track.id;
      file.selectedSource = 'manual';
      file.selectionReason = null;
    }
    title.updatedAt = new Date().toISOString();

    const result = this.queue.enqueueTranslate({
      titleId: title.id,
      titleName: title.title,
      kind: title.kind,
      filePath: file.path,
      episodeLabel: file.episodeLabel || null,
      seasonNumber: this.seasonNumberForFile(title, file),
      trackId: track.id,
      trackLabel: trackLabel(track),
      replaceTarget: Boolean(replaceTarget),
      manual: true,
      userQueued: true,
    });
    result.job.manual = true;
    result.job.userQueued = true;
    if (replaceTarget) result.job.replaceTarget = true;
    if (identifySpeakers) result.job.identifySpeakers = true;
    if (refreshAudio) result.job.refreshAudio = true;
    if (result.job.trackId !== track.id) {
      result.job.trackId = track.id;
      result.job.trackLabel = trackLabel(track);
    } else if (replaceTarget) {
      result.job.trackLabel = trackLabel(track);
    }
    this.persistNow();
    this.kick();
    return { jobId: result.job.id, created: result.created };
  }

  /**
   * Queue translations for all eligible scanned files missing a target-language
   * subtitle (optionally limited to one title). Unscanned files, files already
   * having target subtitles, and files without a source track are counted and
   * skipped; existing queued jobs are deduped/updated by enqueueTranslate.
   */
  queueMissingTranslations({ titleId = null, monitoredOnly = false } = {}) {
    const titles = titleId
      ? [this.state.titles[titleId]]
      : Object.values(this.state.titles || {});
    if (titleId && !titles[0]) throw httpError(404, 'Title not found');
    const profile = this.settings.getLanguageProfile();
    const summary = {
      ok: true,
      titles: 0,
      files: 0,
      queued: 0,
      updated: 0,
      alreadyQueued: 0,
      alreadyTarget: 0,
      unscanned: 0,
      noSourceTrack: 0,
      missing: 0,
      unmonitored: 0,
    };
    let changed = false;

    for (const title of titles) {
      if (!title) continue;
      // Refresh target detection/track selection and prune obsolete work without
      // auto-enqueueing context or duplicating evaluateTitle's auto queue.
      this.evaluateTitle(title, { kick: false, autoQueue: false });
      let queuedForTitle = 0;

      for (const file of Object.values(title.files || {})) {
        if (!file || !file.path) continue;
        if (monitoredOnly && !this.isFileMonitored(title, file)) {
          summary.unmonitored += 1;
          continue;
        }
        if (!file.exists) {
          summary.missing += 1;
          continue;
        }
        if (file.scanned === false) {
          summary.unscanned += 1;
          continue;
        }
        if (file.hasTargetSub) {
          summary.alreadyTarget += 1;
          continue;
        }
        const tracks = Array.isArray(file.tracks) ? file.tracks : [];
        let track = file.selectedTrackId
          ? tracks.find((entry) => entry.id === file.selectedTrackId && entry.translatable)
          : null;
        if (!track) {
          const choice = selectSourceTrack(tracks, profile);
          if (choice.action === 'translate') track = choice.track;
        }
        if (!track) {
          summary.noSourceTrack += 1;
          continue;
        }
        file.selectedTrackId = track.id;
        if (!file.selectedSource) file.selectedSource = file.manualTrackId === track.id ? 'manual' : 'auto';
        if (file.selectionReason === 'no-source-track') file.selectionReason = null;
        summary.files += 1;

        const result = this.queue.enqueueTranslate({
          titleId: title.id,
          titleName: title.title,
          kind: title.kind,
          filePath: file.path,
          episodeLabel: file.episodeLabel || null,
          seasonNumber: this.seasonNumberForFile(title, file),
          trackId: track.id,
          trackLabel: trackLabel(track),
          manual: Boolean(file.manualTrackId && track.id === file.manualTrackId),
          userQueued: true,
        });
        if (result.created) {
          summary.queued += 1;
          queuedForTitle += 1;
          changed = true;
        } else if (result.updated) {
          summary.updated += 1;
          queuedForTitle += 1;
          changed = true;
        } else {
          summary.alreadyQueued += 1;
        }
      }

      if (queuedForTitle > 0) {
        summary.titles += 1;
        title.updatedAt = new Date().toISOString();
      }
    }

    if (changed) this.persistNow();
    this.kick();
    return summary;
  }

  /**
   * Queue explicitly selected files/tracks for one title (title detail page
   * "Queue selected"). `items` is [{ fileId, trackId? }]; missing trackId uses
   * the file's current auto/profile-selected track. Uses the same eligibility
   * rules and summary counters as queueMissingTranslations.
   */
  queueSelectedTranslations(titleId, items) {
    const title = this.state.titles[titleId];
    if (!title) throw httpError(404, 'Title not found');
    if (!Array.isArray(items)) throw httpError(400, 'files must be an array');
    this.evaluateTitle(title, { kick: false, autoQueue: false });
    const profile = this.settings.getLanguageProfile();
    const summary = {
      ok: true,
      titles: 0,
      files: 0,
      queued: 0,
      updated: 0,
      alreadyQueued: 0,
      alreadyTarget: 0,
      unscanned: 0,
      noSourceTrack: 0,
      missing: 0,
      unmonitored: 0,
    };
    let changed = false;
    const seen = new Set();

    for (const item of items) {
      if (!item || typeof item !== 'object' || typeof item.fileId !== 'string' || !item.fileId) {
        throw httpError(400, 'files entries must include fileId');
      }
      if (seen.has(item.fileId)) continue;
      seen.add(item.fileId);
      const file = title.files?.[item.fileId]
        ?? Object.values(title.files || {}).find((entry) => entry.id === item.fileId);
      if (!file) throw httpError(404, 'File not found');
      if (!file.exists) {
        summary.missing += 1;
        continue;
      }
      if (file.scanned === false) {
        summary.unscanned += 1;
        continue;
      }
      if (file.hasTargetSub) {
        summary.alreadyTarget += 1;
        continue;
      }
      const tracks = Array.isArray(file.tracks) ? file.tracks : [];
      const explicitTrackId = typeof item.trackId === 'string' && item.trackId ? item.trackId : null;
      const explicitTrack = explicitTrackId
        ? tracks.find((entry) => entry.id === explicitTrackId && entry.translatable)
        : null;
      if (explicitTrack && explicitTrack.id !== file.selectedTrackId) {
        // Respect a manually chosen radio track in the title page UI.
        file.manualTrackId = explicitTrack.id;
        file.selectedTrackId = explicitTrack.id;
        file.selectedSource = 'manual';
        file.selectionReason = null;
        title.updatedAt = new Date().toISOString();
        changed = true;
      }
      let track = explicitTrack
        || (file.selectedTrackId
          ? tracks.find((entry) => entry.id === file.selectedTrackId && entry.translatable)
          : null);
      if (!track) {
        const choice = selectSourceTrack(tracks, profile);
        if (choice.action === 'translate') track = choice.track;
      }
      if (!track) {
        summary.noSourceTrack += 1;
        continue;
      }
      file.selectedTrackId = track.id;
      if (!file.selectedSource) file.selectedSource = file.manualTrackId === track.id ? 'manual' : 'auto';
      if (file.selectionReason === 'no-source-track') file.selectionReason = null;
      summary.files += 1;

      const result = this.queue.enqueueTranslate({
        titleId: title.id,
        titleName: title.title,
        kind: title.kind,
        filePath: file.path,
        episodeLabel: file.episodeLabel || null,
        seasonNumber: this.seasonNumberForFile(title, file),
        trackId: track.id,
        trackLabel: trackLabel(track),
        manual: Boolean(file.manualTrackId && track.id === file.manualTrackId),
        userQueued: true,
      });
      if (result.created) {
        summary.queued += 1;
        changed = true;
      } else if (result.updated) {
        summary.updated += 1;
        changed = true;
      } else {
        summary.alreadyQueued += 1;
      }
    }

    if (summary.queued + summary.updated > 0) summary.titles = 1;
    if (changed) this.persistNow();
    this.kick();
    return summary;
  }

  /**
   * Queue translations for files whose verified target subtitle is actually in
   * another language. Each mismatched target track is treated as its detected
   * source language when selecting a translatable track; the existing mismatched
   * sidecar is moved aside after a successful translation (never overwritten).
   */
  queueMismatchedTranslations({ titleId = null, monitoredOnly = false, fileId = null } = {}) {
    const titles = titleId
      ? [this.state.titles[titleId]]
      : Object.values(this.state.titles || {});
    if (titleId && !titles[0]) throw httpError(404, 'Title not found');
    const profile = this.settings.getLanguageProfile();
    const summary = {
      ok: true,
      titles: 0,
      files: 0,
      queued: 0,
      updated: 0,
      alreadyQueued: 0,
      mismatches: 0,
      unscanned: 0,
      noSourceTrack: 0,
      missing: 0,
      unmonitored: 0,
    };
    let changed = false;
    let fileFound = false;

    for (const title of titles) {
      if (!title) continue;
      let queuedForTitle = 0;
      for (const file of Object.values(title.files || {})) {
        if (!file || !file.path) continue;
        if (fileId && file.id !== fileId) continue;
        fileFound = true;
        if (monitoredOnly && !this.isFileMonitored(title, file)) {
          summary.unmonitored += 1;
          continue;
        }
        if (!file.exists) {
          summary.missing += 1;
          continue;
        }
        if (file.scanned === false) {
          summary.unscanned += 1;
          continue;
        }
        const verification = file.targetVerification;
        if (!verification || verification.status !== 'mismatch') continue;
        if (!profile.targetLang
          || languageProfileKey(verification.targetLang) !== languageProfileKey(profile.targetLang)) {
          continue;
        }
        if (this.queue.findActiveForFile(file.path)?.replaceTarget) continue;
        summary.mismatches += 1;
        const tracks = Array.isArray(file.tracks) ? file.tracks : [];
        const mismatchedByTrack = new Map();
        for (const entry of Array.isArray(verification.tracks) ? verification.tracks : []) {
          if (entry && entry.status === 'mismatch' && entry.trackId) {
            mismatchedByTrack.set(entry.trackId, entry);
          }
        }
        const adjustedTracks = tracks.map((track) => {
          const mismatched = mismatchedByTrack.get(track.id);
          if (!mismatched || !mismatched.detected?.code) return track;
          const code = String(mismatched.detected.code).trim().toUpperCase();
          return {
            ...track,
            language: {
              ...(track.language || {}),
              code,
              name: mismatched.detected.name || languageName(code),
            },
          };
        });
        const choice = selectSourceTrack(adjustedTracks, profile, { ignoreTargetSubtitle: true });
        if (choice.action !== 'translate' || !choice.track) {
          summary.noSourceTrack += 1;
          continue;
        }
        const originalTrack = tracks.find((track) => track.id === choice.track.id) || choice.track;
        const effectiveTrack = adjustedTracks.find((track) => track.id === choice.track.id) || choice.track;
        const mismatched = mismatchedByTrack.get(originalTrack.id) || null;
        const sourceLangOverride = mismatched
          ? (mismatched.detected?.code || choice.sourceLang || null)
          : null;
        summary.files += 1;
        const result = this.queue.enqueueTranslate({
          titleId: title.id,
          titleName: title.title,
          kind: title.kind,
          filePath: file.path,
          episodeLabel: file.episodeLabel || null,
          seasonNumber: this.seasonNumberForFile(title, file),
          trackId: originalTrack.id,
          trackLabel: trackLabel(effectiveTrack),
          sourceLangOverride,
          replaceMismatch: true,
          manual: false,
          userQueued: true,
        });
        if (result.created) {
          summary.queued += 1;
          queuedForTitle += 1;
          changed = true;
        } else if (result.updated) {
          summary.updated += 1;
          queuedForTitle += 1;
          changed = true;
        } else {
          summary.alreadyQueued += 1;
        }
      }
      if (queuedForTitle > 0) {
        summary.titles += 1;
        title.updatedAt = new Date().toISOString();
      }
    }
    if (fileId && !fileFound) throw httpError(404, 'File not found');
    if (changed) this.persistNow();
    this.kick();
    return summary;
  }

  queueContext(titleId, seasonNumber) {
    const title = this.state.titles[titleId];
    if (!title) throw httpError(404, 'Title not found');
    const season = resolveSeasonNumber(title, seasonNumber);
    const seasonLabel = seasonLabelFor(season, title.kind);
    const result = this.queue.enqueueContext({
      titleId: title.id,
      titleName: title.title,
      kind: title.kind,
      seasonNumber: season,
      seasonLabel,
      manual: true,
    });
    this.persistNow();
    this.kick();
    return {
      jobId: result.job.id,
      queued: result.created,
      reason: result.created ? null : 'already-queued',
      seasonNumber: season,
      seasonLabel,
    };
  }

  saveContext(titleId, profile, seasonNumber) {
    const title = this.state.titles[titleId];
    if (!title) throw httpError(404, 'Title not found');
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
      throw httpError(400, 'invalid context profile');
    }
    const season = resolveSeasonNumber(title, seasonNumber);
    const key = seasonKeyFor(season);
    const existing = this.contextForSeason(title, season);
    const now = new Date().toISOString();
    const targetLang = this.settings.getLanguageProfile().targetLang;
    const normalized = normalizeContextProfile({
      ...profile,
      targetLang: targetLang || profile.targetLang || null,
      updatedAt: now,
    });
    this.queue.removeContextForTitle(titleId, {
      reason: 'Context was edited manually',
      seasonNumber: season,
    });
    if (!isPlainObject(title.contexts)) title.contexts = {};
    title.contexts[key] = {
      profile: normalized,
      updatedAt: now,
      generatedAt: existing?.generatedAt ?? null,
      metadata: existing?.metadata ?? null,
      ...(existing?.castIndex ? { castIndex: existing.castIndex } : {}),
    };
    title.updatedAt = now;
    this.persistNow();
    return titleId;
  }
}

module.exports = { Library, SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS };

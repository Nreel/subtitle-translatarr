'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Sidecar/embed temps live beside media:
//   movie.ru.ass.subtitle-translator-<pid>-<hex>.tmp
//   movie.subtitle-translator-<ts>-<ordinal>.srt
//   movie.subtitle-translator-<ts>-<ordinal>.tmp.mkv
//   movie.subtitle-translator-<ts>-<ordinal>.tmp.mkv.probe.srt
const MEDIA_TEMP = /\.subtitle-translator-(?:(?:\d+-\d+)(?:\.(?:srt|ass|ssa|vtt)|\.tmp\.[a-z0-9]+(?:\.probe\.(?:srt|ass|ssa|vtt))?)|\d+-[a-f0-9]+\.tmp)$/i;
const DATA_TEMP = /^\.subtitle-translator-(?:state|settings)-.*\.tmp$/i;
const CACHE_TEMP = /^(?:extract|dialogue)-[a-f0-9]+\.(?:srt|ass|ssa|vtt)$/i;

/** True for internal sidecar/embed/mux temp names that must never be treated as subtitles or videos. */
function isInternalTempFile(name) {
  return MEDIA_TEMP.test(String(name || ''));
}

function isDataTempFile(name) {
  return DATA_TEMP.test(String(name || ''));
}

function isCacheTempFile(name) {
  return CACHE_TEMP.test(String(name || ''));
}

function cleanupTempFiles(dir, predicate) {
  if (!dir) return 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !predicate(entry.name)) continue;
    try {
      fs.rmSync(path.join(dir, entry.name), { force: true });
      removed += 1;
    } catch {
      // best-effort cleanup
    }
  }
  return removed;
}

function cleanupMediaTempFiles(dir) {
  return cleanupTempFiles(dir, isInternalTempFile);
}

function cleanupDataTempFiles(dir) {
  return cleanupTempFiles(dir, isDataTempFile);
}

function cleanupCacheTempFiles(dir) {
  return cleanupTempFiles(dir, isCacheTempFile);
}

module.exports = {
  MEDIA_TEMP,
  DATA_TEMP,
  CACHE_TEMP,
  isInternalTempFile,
  isDataTempFile,
  isCacheTempFile,
  cleanupMediaTempFiles,
  cleanupDataTempFiles,
  cleanupCacheTempFiles,
};

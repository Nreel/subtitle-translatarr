'use strict';

/**
 * Language profile rules shared by the settings store and the renderer:
 * ordered source languages (priority list) and automatic per-file track
 * selection. Pure functions, no DOM or Node globals assumed.
 */
(function registerLanguageProfile(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LanguageProfile = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createLanguageProfile() {
  const MAX_SOURCE_LANGUAGES = 20;
  const TRACK_PREFERENCES = ['standard', 'sdh', 'dialogue', 'first'];
  const LLM_SOURCE_LANG_MODES = ['tag', 'guess'];

  function normalizeCode(value) {
    return typeof value === 'string' ? value.trim().toUpperCase() : '';
  }

  /** Source language passed to the LLM: track tag first ('tag') or app guess first ('guess'). */
  function normalizeSourceLangMode(value) {
    return value === 'guess' ? 'guess' : 'tag';
  }

  /**
   * Auto selection preference when several tracks share a source language:
   * - standard: prefer normal dialogue (avoid SDH/HI when a standard track exists)
   * - sdh: prefer hearing-impaired/SDH dialogue
   * - dialogue: prefer any dialogue, SDH treated equally
   * - first: first matching track in file order, ignore type
   * Legacy `preferDialogue:false` maps to `first`.
   */
  function normalizeTrackPreference(value, preferDialogue = true) {
    if (TRACK_PREFERENCES.includes(value)) return value;
    return preferDialogue === false ? 'first' : 'standard';
  }

  /**
   * Comparison key for a language code: regional and script variants map to
   * their base language so a profile entry EN matches tracks tagged EN-US/EN-GB,
   * and JA matches JA. Unknown/empty input yields ''.
   */
  function languageProfileKey(code) {
    const upper = normalizeCode(code);
    if (!upper) return '';
    if (upper === 'EN-US' || upper === 'EN-GB') return 'EN';
    if (upper === 'PT-BR' || upper === 'PT-PT') return 'PT';
    if (upper === 'ZH-HANS' || upper === 'ZH-HANT') return 'ZH';
    return upper;
  }

  // Written scripts affect subtitle priority, but share spoken audio and
  // base-language target detection. Plain ZH remains a wildcard.
  function sourceKey(code) {
    const value = normalizeCode(code);
    return /^ZH-HAN[ST]$/.test(value) ? value : languageProfileKey(value);
  }

  function matchesSource(wanted, code) {
    return Boolean(code) && (sourceKey(wanted) === sourceKey(code)
      || (normalizeCode(wanted) === 'ZH' && languageProfileKey(code) === 'ZH'));
  }

  /** Ordered, unique, uppercase source language codes (priority preserved). */
  function normalizeSourceLanguages(value) {
    const out = [];
    const seen = new Set();
    if (!Array.isArray(value)) return out;
    for (const item of value) {
      const code = normalizeCode(item);
      const key = sourceKey(code);
      if (!code || !key || seen.has(key)) continue;
      seen.add(key);
      out.push(code);
      if (out.length >= MAX_SOURCE_LANGUAGES) break;
    }
    return out;
  }

  /**
   * Pick tracks for a language profile. For each file, only tracks in the
   * highest-priority source language present in that file are selected; lower
   * priorities act as fallbacks for files lacking the higher-priority language.
   *
   * @param {Array<{tracks?: Array<{id?: string, translatable?: boolean, language?: {code?: string|null}}>}>} files
   * @param {string[]} sourceLanguages ordered priority list
   * @param {(track: object) => string|null} [languageCodeOf] resolved track language
   * @returns {{selected: Set<string>, priority: string[], matchedFiles: number, active: boolean}}
   */
  function selectProfileTracks(files, sourceLanguages, languageCodeOf) {
    const priority = normalizeSourceLanguages(sourceLanguages);
    const selected = new Set();
    let matchedFiles = 0;
    if (priority.length === 0 || !Array.isArray(files)) {
      return { selected, priority, matchedFiles, active: priority.length > 0 };
    }
    for (const file of files) {
      if (!file || !Array.isArray(file.tracks)) continue;
      const tracks = file.tracks.filter((track) => track && track.translatable !== false);
      for (const wanted of priority) {
        const matches = tracks.filter((track) => {
          const code = typeof languageCodeOf === 'function'
            ? languageCodeOf(track)
            : (track.language?.code ?? null);
          return matchesSource(wanted, code);
        });
        if (matches.length === 0) continue;
        for (const track of matches) {
          if (typeof track.id === 'string' && track.id) selected.add(track.id);
        }
        matchedFiles += 1;
        break;
      }
    }
    return { selected, priority, matchedFiles, active: true };
  }

  return {
    MAX_SOURCE_LANGUAGES,
    TRACK_PREFERENCES,
    LLM_SOURCE_LANG_MODES,
    normalizeSourceLangMode,
    normalizeTrackPreference,
    normalizeSourceLanguages,
    languageProfileKey,
    matchesSource,
    selectProfileTracks,
  };
});

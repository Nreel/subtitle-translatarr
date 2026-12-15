'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { sidecarPath, isSidecarOf, sidecarLanguageToken } = require('../src/core/naming');

test('sidecar naming follows the mpv convention', () => {
  assert.equal(sidecarPath('/movies/movie.mkv', 'DE', 'srt'), path.join('/movies', 'movie.de.srt'));
  assert.equal(sidecarPath('/movies/movie.mkv', 'EN-US', 'ass'), path.join('/movies', 'movie.en.ass'));
  assert.equal(sidecarPath('/movies/movie.mkv', 'ZH-HANS', 'ass'), path.join('/movies', 'movie.zh.ass'));
});

test('second track of the same language gets a numeric suffix', () => {
  const taken = new Set();
  const first = sidecarPath('/movies/movie.mkv', 'DE', 'srt', taken);
  const second = sidecarPath('/movies/movie.mkv', 'DE', 'srt', taken);
  const third = sidecarPath('/movies/movie.mkv', 'DE', 'srt', taken);
  assert.equal(path.basename(first), 'movie.de.srt');
  assert.equal(path.basename(second), 'movie.de.2.srt');
  assert.equal(path.basename(third), 'movie.de.3.srt');
});

test('taken set is case-insensitive like Windows filesystems', () => {
  const taken = new Set(['movie.DE.SRT']);
  const target = sidecarPath('/movies/movie.mkv', 'DE', 'srt', taken);
  assert.equal(path.basename(target), 'movie.de.2.srt');
});

test('sidecar detection matches mpv-style names only', () => {
  assert.equal(isSidecarOf('movie.srt', 'movie'), true);
  assert.equal(isSidecarOf('movie.pt-br.srt', 'movie'), true);
  assert.equal(isSidecarOf('movie.mkv', 'movie'), false);
  assert.equal(isSidecarOf('other.srt', 'movie'), false);
  assert.equal(isSidecarOf('movie.srt.bak', 'movie'), false);
  assert.equal(isSidecarOf('movie.subtitle-translator-1-0.srt', 'movie'), false, 'embed subtitle temp is not a sidecar');
  assert.equal(isSidecarOf('movie.subtitle-translator-1-0.tmp.mkv.probe.srt', 'movie'), false, 'mux probe temp is not a sidecar');
  assert.equal(isSidecarOf('movie.translated.srt', 'movie'), true, 'intentional translated sidecar remains valid');
});

test('language token comes from the filename suffix', () => {
  assert.equal(sidecarLanguageToken('movie.pt-br.srt'), 'pt-br');
  assert.equal(sidecarLanguageToken('movie.eng.sd.srt'), 'eng');
  assert.equal(sidecarLanguageToken('movie.srt'), null);
});

test('language token ignores dots in the video basename', () => {
  assert.equal(sidecarLanguageToken('S01E01.1080p.en.srt', 'S01E01.1080p'), 'en');
  assert.equal(sidecarLanguageToken('S01E01.1080p.en.srt', 'S01E01.1080p.mkv'), 'en');
  assert.equal(sidecarLanguageToken('S01E01.1080p.srt', 'S01E01.1080p.mkv'), null);
  assert.equal(sidecarLanguageToken('S01E01.1080p.en.forced.srt', 'S01E01.1080p.mkv'), 'en');
});

test('taken sidecar names are scoped to their directory', () => {
  const taken = new Set();
  const first = sidecarPath('/movies/a/movie.mkv', 'DE', 'srt', taken);
  const second = sidecarPath('/movies/b/movie.mkv', 'DE', 'srt', taken);
  assert.equal(first, path.join('/movies/a', 'movie.de.srt'));
  assert.equal(second, path.join('/movies/b', 'movie.de.srt'));
});

test('target language cannot inject path segments or illegal filename characters', () => {
  const traversal = sidecarPath('/movies/movie.mkv', '../../evil', 'srt');
  assert.equal(traversal, path.join('/movies', 'movie.und.srt'));
  const illegal = sidecarPath('/movies/movie.mkv', 'EN:US', 'srt');
  assert.equal(illegal, path.join('/movies', 'movie.und.srt'));
});

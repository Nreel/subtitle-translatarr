'use strict';

/**
 * Subtitle timing model shared by all formats.
 * Times are integers: microseconds.
 * Event text uses '\n' for line breaks; formatting markup is stripped.
 */

function parseTime(value) {
  // "00:01:23.456", "00:01:23,456", "1:23.45", or a bare millisecond number.
  const text = String(value).trim();
  const parts = text.split(':');
  if (parts.length < 2) {
    const plain = Number(text.replace(',', '.'));
    return Number.isFinite(plain) ? Math.round(plain * 1000) : 0;
  }

  let seconds = 0;
  parts.forEach((part, index) => {
    const number = Number(part.replace(',', '.'));
    if (!Number.isFinite(number)) return;
    const fromEnd = parts.length - 1 - index;
    const scale = fromEnd === 2 ? 3600 : fromEnd === 1 ? 60 : 1;
    seconds += number * scale;
  });
  return Math.round(seconds * 1e6);
}

function formatTime(microseconds, separator = ',') {
  const ms = Math.max(0, Math.round(microseconds / 1000));
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = ms % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}${separator}${String(millis).padStart(3, '0')}`;
}

/** Count characters as Unicode code points. */
function countChars(text) {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** Remove ASS override blocks ({\...}, {\rt1.4\fnsomething}) and HTML-style tags. */
function stripMarkup(text) {
  return text
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\d+:\d{2}(?::\d{2})?(?:\.\d{1,3})?>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = { parseTime, formatTime, countChars, stripMarkup };

// Truncated single-line text with a selectable hover/focus popup.
// Native title tooltips cannot be selected/copied, so this uses a real DOM
// popup that stays open while the pointer/focus moves into it.

import { h } from './dom.js';

let popup = null;
let activeTrigger = null;
let hideTimer = null;
let sticky = false;

function ensurePopup() {
  if (popup) return popup;
  popup = h('div', {
    class: 'text-popup',
    id: 'full-text-popup',
    role: 'tooltip',
    'aria-label': 'Full text — select to copy',
    tabindex: '0',
    hidden: true,
  });
  popup.addEventListener('mouseenter', () => clearTimeout(hideTimer));
  popup.addEventListener('mouseleave', () => {
    if (!sticky) scheduleHide(220);
  });
  popup.addEventListener('pointerdown', () => {
    sticky = true;
    clearTimeout(hideTimer);
  });
  popup.addEventListener('focusin', () => {
    sticky = true;
    clearTimeout(hideTimer);
  });
  popup.addEventListener('focusout', (event) => {
    if (!popup.contains(event.relatedTarget)) {
      sticky = false;
      scheduleHide(120);
    }
  });
  document.body.appendChild(popup);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hidePopup();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!popup) return;
    if (popup.contains(event.target)) return;
    if (activeTrigger && activeTrigger.contains(event.target)) return;
    hidePopup();
  });
  window.addEventListener('scroll', () => {
    if (popup && !popup.hidden && activeTrigger && activeTrigger.isConnected) positionPopup(activeTrigger);
  }, true);
  window.addEventListener('resize', () => {
    if (popup && !popup.hidden && activeTrigger && activeTrigger.isConnected) positionPopup(activeTrigger);
  });
  return popup;
}

function clearHide() {
  if (hideTimer) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

function hidePopup() {
  clearHide();
  sticky = false;
  activeTrigger = null;
  if (popup) popup.hidden = true;
}

function scheduleHide(delay = 180) {
  clearHide();
  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (sticky) return;
    if (popup && popup.matches(':hover')) return;
    if (popup && popup.contains(document.activeElement)) return;
    if (activeTrigger && !activeTrigger.isConnected) {
      hidePopup();
      return;
    }
    hidePopup();
  }, delay);
}

function positionPopup(trigger) {
  if (!popup || !trigger) return;
  const margin = 8;
  const rect = trigger.getBoundingClientRect();
  popup.style.maxWidth = `${Math.min(720, window.innerWidth - margin * 2)}px`;
  popup.style.left = '0px';
  popup.style.top = '0px';
  const box = popup.getBoundingClientRect();
  const left = Math.min(
    Math.max(margin, rect.left),
    Math.max(margin, window.innerWidth - box.width - margin),
  );
  let top = rect.bottom + 8;
  if (top + box.height > window.innerHeight - margin) {
    const above = rect.top - box.height - 8;
    top = above >= margin ? above : Math.max(margin, window.innerHeight - box.height - margin);
  }
  popup.style.left = `${Math.round(left)}px`;
  popup.style.top = `${Math.round(top)}px`;
}

function showPopup(trigger) {
  const node = ensurePopup();
  const fullText = trigger.dataset.fullText ?? trigger.textContent ?? '';
  clearHide();
  if (activeTrigger && activeTrigger !== trigger) sticky = false;
  activeTrigger = trigger;
  node.style.left = '0px';
  node.style.top = '0px';
  node.replaceChildren(
    h('div', { class: 'text-popup-hint' }, 'Select to copy'),
    h('div', { class: 'text-popup-text' }, fullText),
  );
  node.hidden = false;
  positionPopup(trigger);
}

/**
 * Render text as a single-line ellipsized span. Hover/focus/click opens a
 * real selectable popup containing the full value.
 */
export function truncatedText(value, { className = '', label = '' } = {}) {
  const text = value == null ? '' : String(value);
  const trigger = h('span', {
    class: `cell-truncate ${className}`.trim(),
    tabindex: '0',
    'data-full-text': text,
    'aria-label': label ? `${label}: ${text}` : text,
    'aria-controls': 'full-text-popup',
  }, text);
  trigger.addEventListener('mouseenter', () => showPopup(trigger));
  trigger.addEventListener('mouseleave', () => scheduleHide(180));
  trigger.addEventListener('focus', () => showPopup(trigger));
  trigger.addEventListener('blur', () => scheduleHide(180));
  trigger.addEventListener('click', () => showPopup(trigger));
  trigger.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    showPopup(trigger);
    const node = ensurePopup();
    const textNode = node.querySelector('.text-popup-text');
    node.focus();
    if (textNode && window.getSelection) {
      const range = document.createRange();
      range.selectNodeContents(textNode);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  });
  return trigger;
}

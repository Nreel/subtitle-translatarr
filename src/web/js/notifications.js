// Client-side notification bus: UI toasts also surface as transient status-bar notices.

const listeners = new Set();
let noticeSequence = 0;

export function onNotice(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notify(message, variant) {
  const summary = String(message ?? '').trim();
  if (!summary) return null;
  const tone = variant === 'error' ? 'error' : (variant === 'success' ? 'success' : 'info');
  const notice = {
    id: `notice:${++noticeSequence}`,
    at: new Date().toISOString(),
    kind: 'notification',
    source: 'app',
    eventType: tone === 'error' ? 'Error' : (tone === 'success' ? 'Success' : 'Notice'),
    summary,
    ok: tone !== 'error',
    error: tone === 'error' ? summary : null,
    variant: tone,
  };
  for (const listener of listeners) {
    try {
      listener(notice);
    } catch {
      // Status-bar mirrors are diagnostic; never break the action notification.
    }
  }
  return notice;
}

// The active row already reports these transitions. Keep every event in History.
const routineSteps = new Set([
  'queued', 'started', 'updated', 'stage-ready', 'speakers-preparing',
  'speakers-prepared', 'speakers-speech-started', 'speakers-progress', 'speakers-audio-started', 'speakers-audio-done', 'language-confirm-started',
  'language-confirm-done', 'verify-verified', 'agreement-started', 'agreement-done', 'address-started', 'address-done',
]);

export function showQueueNotice(event) {
  return event.ok === false || Boolean(event.error) || !routineSteps.has(event.eventType);
}

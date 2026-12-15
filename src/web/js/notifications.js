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

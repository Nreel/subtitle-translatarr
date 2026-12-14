// Shared rendering for metadata/Arr availability health entries.

import { h, clear, formatDate } from './dom.js';

export function availabilityBadge(entry, okLabel = 'Available') {
  if (!entry) {
    return h('span', { class: 'badge badge-muted availability-badge' }, 'Not checked');
  }
  const label = entry.ok ? okLabel : 'Unavailable';
  const variant = entry.ok ? 'badge-success' : 'badge-danger';
  const tip = [
    entry.checkedAt ? `Checked ${formatDate(entry.checkedAt)}` : '',
    Number.isFinite(entry.latencyMs) ? `${entry.latencyMs} ms` : '',
    entry.error || '',
  ].filter(Boolean).join(' · ');
  return h('span', {
    class: `badge ${variant} availability-badge`,
    title: tip || null,
    'data-ok': entry.ok ? 'true' : 'false',
  }, label);
}

export function availabilityStatus(entry, okLabel = 'Available') {
  if (!entry) return 'Not checked yet. Use Test to probe now; background checks follow the interval setting.';
  const parts = [];
  if (entry.checkedAt) parts.push(`Checked ${formatDate(entry.checkedAt)}`);
  if (Number.isFinite(entry.latencyMs)) parts.push(`${entry.latencyMs} ms`);
  if (!entry.ok && entry.error) parts.push(`Error: ${entry.error}`);
  if (entry.nextCheckAt) parts.push(`Next check ${formatDate(entry.nextCheckAt)}`);
  else if (entry.ok) parts.push(okLabel);
  return parts.join(' · ');
}

export function applyAvailabilitySlot(slot, entry, okLabel = 'Available') {
  if (!slot) return;
  if (slot.badgeHost) {
    clear(slot.badgeHost);
    slot.badgeHost.appendChild(availabilityBadge(entry, okLabel));
  }
  if (slot.statusEl) {
    slot.statusEl.textContent = availabilityStatus(entry, okLabel);
  }
}

export function probeFeedback(result, okLabel = 'Available') {
  if (!result) return { ok: false, throttled: false, text: 'No response' };
  if (result.throttled) {
    const seconds = Math.max(1, Math.ceil((Number(result.retryAfterMs) || 0) / 1000));
    return { ok: false, throttled: true, text: `Rate-limited — try again in ${seconds}s` };
  }
  if (result.ok) {
    const latency = Number.isFinite(result.latencyMs) ? ` · ${result.latencyMs} ms` : '';
    return { ok: true, throttled: false, text: `${okLabel}${latency}` };
  }
  return { ok: false, throttled: false, text: result.error || 'Unavailable' };
}

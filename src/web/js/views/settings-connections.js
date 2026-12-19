// Settings → Connections (webhook URLs, setup guidance, path mappings, recent events).

import { h, clear, badge, formatDate, copyText, toast } from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import { fieldWrap, sectionHead, saveButton, ensureDraftShape } from '../settings-shared.js';
import { availabilityBadge, availabilityStatus, applyAvailabilitySlot, probeFeedback } from '../availability-ui.js';

export function renderConnectionsSettings(host, sctx) {
  const refs = state.settingsRefs;
  const draft = ensureDraftShape();
  refs.section = 'connections';
  const webhooks = draft.arr.webhooks || {};
  const webhookFullUrl = (key) => {
    const webhookPath = webhooks[key] || '';
    return webhookPath ? `${location.origin}${webhookPath}` : '';
  };

  const webhookToken = (key) => {
    const pathPart = String(webhooks[key] || '').split('?')[0].replace(/\/+$/, '');
    const segment = pathPart.split('/').filter(Boolean).pop() || '';
    try { return decodeURIComponent(segment); } catch (err) { return segment; }
  };
  const webhookList = h('div', { class: 'webhook-list' });
  for (const [key, label] of [['sonarr', 'Sonarr'], ['radarr', 'Radarr'], ['bazarr', 'Bazarr']]) {
    const url = webhookFullUrl(key);
    const token = webhookToken(key);
    const urlInput = h('input', {
      type: 'text', class: 'input', id: `webhook-url-${key}`, readOnly: true, value: url,
      'aria-label': `${label} webhook URL`,
    });
    const copyBtn = h('button', {
      type: 'button', class: 'btn btn-sm', id: `copy-webhook-${key}`, disabled: !url,
      onclick: () => copyText(url),
    }, 'Copy');
    const tokenInput = h('input', {
      type: 'text', class: 'input', id: `webhook-token-${key}`, readOnly: true, value: token,
      autocomplete: 'off', spellcheck: 'false', 'aria-label': `${label} webhook token`,
    });
    const copyTokenBtn = h('button', {
      type: 'button', class: 'btn btn-sm', id: `copy-webhook-token-${key}`, disabled: !token,
      onclick: () => copyText(token),
    }, 'Copy token');
    let confirmArmed = false;
    let confirmTimer = null;
    const regenBtn = h('button', {
      type: 'button', class: 'btn btn-sm', id: `regenerate-webhook-${key}`,
    }, 'Regenerate');
    const resetRegenerate = () => {
      confirmArmed = false;
      clearTimeout(confirmTimer);
      if (regenBtn.isConnected && !regenBtn.disabled) {
        regenBtn.textContent = 'Regenerate';
        regenBtn.classList.remove('btn-danger');
      }
    };
    const regenerate = async () => {
      regenBtn.disabled = true;
      regenBtn.textContent = 'Regenerating…';
      try {
        collectConnections();
        const result = await api('/api/arr/tokens/regenerate', {
          method: 'POST', body: { source: key },
        });
        const nextWebhooks = result?.settings?.arr?.webhooks;
        if (nextWebhooks) {
          draft.arr.webhooks = nextWebhooks;
          if (state.settingsServer?.arr) state.settingsServer.arr.webhooks = nextWebhooks;
        }
        toast(`${label} webhook token regenerated — update the ${label} webhook URL.`, 'success');
        sctx.renderSettingsTab?.();
      } catch (err) {
        toast(err.message || `Could not regenerate ${label} webhook token.`, 'error');
        regenBtn.disabled = false;
        regenBtn.textContent = 'Regenerate';
        regenBtn.classList.remove('btn-danger');
        confirmArmed = false;
      }
    };
    regenBtn.addEventListener('click', () => {
      if (regenBtn.disabled) return;
      if (!confirmArmed) {
        confirmArmed = true;
        regenBtn.textContent = 'Confirm regenerate';
        regenBtn.classList.add('btn-danger');
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => {
          if (regenBtn.isConnected && !regenBtn.disabled) resetRegenerate();
        }, 5000);
        return;
      }
      clearTimeout(confirmTimer);
      regenerate();
    });
    webhookList.appendChild(h('div', { class: 'webhook-row' },
      h('label', { class: 'webhook-label', for: `webhook-url-${key}` }, `${label} webhook URL`),
      h('div', { class: 'webhook-input-row' }, urlInput, copyBtn),
      h('div', { class: 'webhook-input-row' },
        h('label', { class: 'small muted', for: `webhook-token-${key}` }, 'Webhook token'),
        tokenInput, copyTokenBtn, regenBtn),
      h('span', { class: 'hint' }, `This private token is only for the ${label} webhook link above. It is not your ${label} API key. If you regenerate it, the old webhook URL stops working right away.`)));
  }

  // Sonarr/Radarr API connections power "Pull from Sonarr/Radarr" and the
  // startup library title sync.
  const apiConnectionsHost = h('div', { class: 'arr-api-connections' });
  const arrHealth = draft.arr.health || {};
  const healthSlots = new Map();
  const arrCheckInput = h('input', {
    type: 'number', class: 'input', id: 'arr-check-interval',
    min: '0', max: '86400', step: '60',
    value: String(draft.arr.checkIntervalSeconds ?? 120),
  });
  const saveIntervalBtn = h('button', {
    type: 'button', class: 'btn btn-sm', id: 'arr-check-interval-save',
  }, 'Save sync interval');
  saveIntervalBtn.addEventListener('click', async () => {
    if (saveIntervalBtn.disabled) return;
    const raw = arrCheckInput.value.trim();
    saveIntervalBtn.disabled = true;
    saveIntervalBtn.textContent = 'Saving…';
    try {
      await sctx.saveSettingsPayload({
        arr: { checkIntervalSeconds: raw === '' ? 120 : Number(raw) },
      }, 'Arr sync & availability interval saved');
    } catch (err) {
      toast(err.message || 'Could not save sync interval.', 'error');
      if (saveIntervalBtn.isConnected) { saveIntervalBtn.disabled = false; saveIntervalBtn.textContent = 'Save sync interval'; }
    }
  });
  const arrIntervalBox = h('div', { class: 'arr-health-settings' },
    fieldWrap('Arr sync & availability check interval (seconds)', arrCheckInput, {
      hint: 'How often the app checks that your saved Sonarr, Radarr, and Bazarr connections still respond, and (when a Sonarr or Radarr URL and API key are saved) how often it refreshes your library. A refresh picks up new titles, monitored/unmonitored changes (including Season Pass changes), episode/movie file updates, path changes, and deletions, and adds or removes files from automatic translation. Sonarr/Radarr do not send webhook notices when only the monitored setting changes, so this refresh is how those changes are noticed without a manual Pull. Default 120 seconds (2 minutes). 0 turns off both checks and refreshes. Values below 60 are raised to 60, and values above 86400 are lowered to 86400. Manual Test can be used once every 5 seconds per app.',
    }),
    h('div', { class: 'form-actions' }, saveIntervalBtn));

  for (const [key, label, placeholder] of [
    ['sonarr', 'Sonarr', 'http://192.168.1.212:8989'],
    ['radarr', 'Radarr', 'http://192.168.1.212:7878'],
  ]) {
    const connection = draft.arr[key] || { url: null, hasApiKey: false };
    const urlInput = h('input', {
      type: 'text', class: 'input', id: `arr-${key}-url`, value: connection.url || '',
      placeholder, autocomplete: 'off', spellcheck: 'false',
    });
    const keyInput = h('input', {
      type: 'password', class: 'input', id: `arr-${key}-api-key`, value: '',
      autocomplete: 'new-password',
      placeholder: connection.hasApiKey ? 'Saved — leave blank to keep' : 'API key',
    });
    const syncState = h('span', { class: 'test-result', role: 'status' });
    const initialHealth = arrHealth[key] || null;
    const badgeHost = h('span', { class: 'availability-slot' });
    badgeHost.appendChild(availabilityBadge(initialHealth, 'Alive'));
    const statusEl = h('span', { class: 'hint availability-status', role: 'status' },
      availabilityStatus(initialHealth, 'Alive'));
    const slot = { badgeHost, statusEl };
    healthSlots.set(key, slot);
    const probeState = h('span', { class: 'test-result', role: 'status' });
    const testBtn = h('button', {
      type: 'button', class: 'btn btn-sm', id: `arr-${key}-test`,
    }, 'Test');
    testBtn.addEventListener('click', async () => {
      if (testBtn.disabled) return;
      testBtn.disabled = true;
      testBtn.textContent = 'Testing…';
      probeState.className = 'test-result pending';
      probeState.textContent = 'Testing…';
      try {
        const result = await api('/api/arr/test', {
          method: 'POST',
          body: { source: key, url: urlInput.value.trim(), apiKey: keyInput.value.trim() },
        });
        const feedback = probeFeedback(result, 'Alive');
        probeState.className = `test-result ${feedback.ok ? 'ok' : (feedback.throttled ? 'pending' : 'error')}`;
        probeState.textContent = feedback.text;
        if (!result.throttled) {
          draft.arr.health = draft.arr.health || {};
          draft.arr.health[key] = result;
          applyAvailabilitySlot(slot, result, 'Alive');
        }
        toast(`${label}: ${feedback.text}`, result.ok ? 'success' : (result.throttled ? 'info' : 'error'));
      } catch (err) {
        probeState.className = 'test-result error';
        probeState.textContent = err.message || 'Test failed';
        toast(`${label}: ${err.message || 'Test failed'}`, 'error');
      } finally {
        if (testBtn.isConnected) { testBtn.disabled = false; testBtn.textContent = 'Test'; }
      }
    });
    const saveBtn = h('button', {
      type: 'button', class: 'btn btn-sm btn-primary', id: `arr-${key}-save`,
    }, 'Save & pull titles');
    saveBtn.addEventListener('click', async () => {
      const url = urlInput.value.trim();
      const apiKey = keyInput.value.trim();
      if (!url) {
        toast(`${label} URL is required.`, 'error');
        urlInput.focus();
        return;
      }
      const payload = { url };
      if (apiKey) payload.apiKey = apiKey;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      syncState.className = 'test-result pending';
      syncState.textContent = 'Saving…';
      try {
        await sctx.saveSettingsPayload({ arr: { [key]: payload } }, `${label} connection saved`);
        syncState.className = 'test-result pending';
        syncState.textContent = 'Pulling titles…';
        const result = await api('/api/arr/sync', { method: 'POST', body: { source: key } });
        const entry = result && result[key];
        if (entry && entry.error) {
          syncState.className = 'test-result error';
          syncState.textContent = entry.error;
          toast(`${label}: ${entry.error}`, 'error');
        } else {
          const count = entry && Number.isFinite(entry.count) ? entry.count : 0;
          syncState.className = 'test-result ok';
          syncState.textContent = `Pulled ${count} title${count === 1 ? '' : 's'}`;
          toast(`${label}: pulled ${count} title${count === 1 ? '' : 's'}`, 'success');
        }
        await sctx.refreshOverview?.();
      } catch (err) {
        syncState.className = 'test-result error';
        syncState.textContent = err.message;
        toast(err.message, 'error');
      } finally {
        if (saveBtn.isConnected) { saveBtn.disabled = false; saveBtn.textContent = 'Save & pull titles'; }
      }
    });
    apiConnectionsHost.appendChild(h('div', { class: 'arr-api-card' },
      h('div', { class: 'arr-api-head' },
        h('strong', null, `${label} API connection`),
        connection.hasApiKey ? badge('API key saved', 'badge-success') : badge('Not configured', 'badge-muted'),
        badgeHost),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' },
          h('label', { for: `arr-${key}-url` }, `${label} URL`),
          urlInput),
        h('div', { class: 'field' },
          h('label', { for: `arr-${key}-api-key` }, `${label} API key`),
          keyInput,
          h('span', { class: 'hint' }, `In ${label}, open Settings → General → Security → API Key. The app uses this key to import your ${label} titles.`))),
      h('div', { class: 'backend-test-row' }, testBtn, probeState, saveBtn, syncState),
      statusEl));
  }

  // Bazarr API connection (separate from the Bazarr webhook token above):
  // used to trigger Bazarr scan-disk right after we write a subtitle sidecar.
  {
    const connection = draft.arr.bazarr || { url: null, hasApiKey: false };
    const urlInput = h('input', {
      type: 'text', class: 'input', id: 'arr-bazarr-url', value: connection.url || '',
      placeholder: 'http://192.168.1.212:6767', autocomplete: 'off', spellcheck: 'false',
    });
    const keyInput = h('input', {
      type: 'password', class: 'input', id: 'arr-bazarr-api-key', value: '',
      autocomplete: 'new-password',
      placeholder: connection.hasApiKey ? 'Saved — leave blank to keep' : 'Bazarr API key',
    });
    const testState = h('span', { class: 'test-result', role: 'status' });
    const initialHealth = arrHealth.bazarr || null;
    const badgeHost = h('span', { class: 'availability-slot' });
    badgeHost.appendChild(availabilityBadge(initialHealth, 'Alive'));
    const statusEl = h('span', { class: 'hint availability-status', role: 'status' },
      availabilityStatus(initialHealth, 'Alive'));
    const slot = { badgeHost, statusEl };
    healthSlots.set('bazarr', slot);
    const testBtn = h('button', {
      type: 'button', class: 'btn btn-sm', id: 'arr-bazarr-test',
    }, 'Test');
    testBtn.addEventListener('click', async () => {
      if (testBtn.disabled) return;
      testBtn.disabled = true;
      testBtn.textContent = 'Testing…';
      testState.className = 'test-result pending';
      testState.textContent = 'Testing…';
      try {
        const result = await api('/api/arr/test', {
          method: 'POST',
          body: { source: 'bazarr', url: urlInput.value.trim(), apiKey: keyInput.value.trim() },
        });
        const feedback = probeFeedback(result, 'Alive');
        testState.className = `test-result ${feedback.ok ? 'ok' : (feedback.throttled ? 'pending' : 'error')}`;
        testState.textContent = feedback.text;
        if (!result.throttled) {
          draft.arr.health = draft.arr.health || {};
          draft.arr.health.bazarr = result;
          applyAvailabilitySlot(slot, result, 'Alive');
        }
        toast(`Bazarr: ${feedback.text}`, result.ok ? 'success' : (result.throttled ? 'info' : 'error'));
      } catch (err) {
        testState.className = 'test-result error';
        testState.textContent = err.message || 'Test failed';
        toast(`Bazarr: ${err.message || 'Test failed'}`, 'error');
      } finally {
        if (testBtn.isConnected) { testBtn.disabled = false; testBtn.textContent = 'Test'; }
      }
    });
    const saveBtn = h('button', {
      type: 'button', class: 'btn btn-sm btn-primary', id: 'arr-bazarr-save',
    }, 'Save & test');
    saveBtn.addEventListener('click', async () => {
      const url = urlInput.value.trim();
      const apiKey = keyInput.value.trim();
      if (!url) {
        toast('Bazarr URL is required.', 'error');
        urlInput.focus();
        return;
      }
      if (!apiKey && !connection.hasApiKey) {
        toast('Bazarr API key is required.', 'error');
        keyInput.focus();
        return;
      }
      const payload = { url };
      if (apiKey) payload.apiKey = apiKey;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      testState.className = 'test-result pending';
      testState.textContent = 'Saving…';
      try {
        await sctx.saveSettingsPayload({ arr: { bazarr: payload } }, 'Bazarr API connection saved');
        const result = await api('/api/arr/test', { method: 'POST', body: { source: 'bazarr' } });
        if (!result.throttled) {
          draft.arr.health = draft.arr.health || {};
          draft.arr.health.bazarr = result;
          applyAvailabilitySlot(slot, result, 'Alive');
        }
        const total = result?.detail && Number.isFinite(result.detail.total) ? result.detail.total : null;
        if (result && result.ok) {
          testState.className = 'test-result ok';
          testState.textContent = `Alive · ${total !== null ? `${total} series` : `${result.latencyMs} ms`}`;
          toast(`Bazarr API connected${total !== null ? ` (${total} series)` : ''}`, 'success');
        } else {
          testState.className = 'test-result error';
          testState.textContent = result?.error || 'unavailable';
          toast(`Bazarr API test failed: ${result?.error || 'unknown error'}`, 'error');
        }
      } catch (err) {
        toast(err.message, 'error');
        if (saveBtn.isConnected) { saveBtn.disabled = false; saveBtn.textContent = 'Save & test'; }
      }
    });
    apiConnectionsHost.appendChild(h('div', { class: 'arr-api-card' },
      h('div', { class: 'arr-api-head' },
        h('strong', null, 'Bazarr API connection'),
        connection.hasApiKey ? badge('API key saved', 'badge-success') : badge('Not configured', 'badge-muted'),
        badgeHost),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' },
          h('label', { for: 'arr-bazarr-url' }, 'Bazarr URL'),
          urlInput),
        h('div', { class: 'field' },
          h('label', { for: 'arr-bazarr-api-key' }, 'Bazarr API key'),
          keyInput,
          h('span', { class: 'hint' }, 'In Bazarr, open Settings → General → Security → API Key. This is different from the Bazarr webhook token above. The app uses it to ask Bazarr to scan for new subtitles right after a translation is saved.'))),
      h('div', { class: 'backend-test-row' }, testBtn, testState, saveBtn),
      statusEl));
  }

  const list = (items) => h('ul', null, items.map((item) => h('li', null, item)));

  const sonarrGuidance = h('details', { class: 'guidance', open: true },
    h('summary', null, 'Sonarr webhook setup'),
    h('div', { class: 'guidance-body' },
      h('div', null, 'In Sonarr: Settings → Connect → Add → Webhook. Paste the Sonarr webhook URL shown above into the URL field.'),
      h('div', null, h('strong', null, 'Method: '), 'POST', ' · ', h('strong', null, 'Payload: '), 'JSON'),
      h('div', null, h('strong', null, 'Trigger on: ')),
      list(['On Import', 'On Import Complete', 'On Upgrade', 'On Rename', 'On Series Add', 'On Series Delete', 'On Episode File Delete'])));

  const radarrGuidance = h('details', { class: 'guidance', open: true },
    h('summary', null, 'Radarr webhook setup'),
    h('div', { class: 'guidance-body' },
      h('div', null, 'In Radarr: Settings → Connect → Add → Webhook. Paste the Radarr webhook URL shown above into the URL field.'),
      h('div', null, h('strong', null, 'Method: '), 'POST', ' · ', h('strong', null, 'Payload: '), 'JSON'),
      h('div', null, h('strong', null, 'Trigger on: ')),
      list(['On Import', 'On File Upgrade', 'On Rename', 'On Movie Added', 'On Movie Delete', 'On Movie File Delete'])));

  const bazarrPath = webhooks.bazarr || '';
  const bazarrToken = webhookToken('bazarr') || '<bazarr-token>';
  const appriseScheme = location.protocol === 'https:' ? 'jsons' : 'json';
  const appriseUrl = bazarrPath
    ? `${appriseScheme}://${location.host}${bazarrPath}?:episodePath={bazarr_episode_path}&:seriesPath={bazarr_series_path}&:moviePath={bazarr_movie_path}`
    : '';
  const bazarrSnippet = `POST /hooks/bazarr/${bazarrToken}\nContent-Type: application/json\n\n{ "path": "<episode, series, or movie path>" }`;

  const bazarrGuidance = h('details', { class: 'guidance', open: true },
    h('summary', null, 'Bazarr communication setup (two-way)'),
    h('div', { class: 'guidance-body' },
      h('p', null, 'Bazarr is optional, but setting up both directions avoids waiting for scheduled scans.'),
      h('ul', null,
        h('li', null, 'App → Bazarr: save the Bazarr API connection above. After each translation, the app asks Bazarr to scan that series or movie right away, so the new subtitle file is picked up without waiting for a scheduled disk scan.'),
        h('li', null, 'Bazarr → App: in Bazarr, open Settings → Notifications → Apprise, add the JSON notification URL below, and turn on subtitle downloaded/upgraded notifications. Bazarr fills in the {bazarr_*} media paths, and the app rescans the file immediately (removing or skipping queued work when a target subtitle appears). Bazarr 1.5.7 or newer is required for these media path variables.')),
      h('p', null, 'Apprise JSON notification URL:'),
      h('pre', null, appriseUrl),
      h('p', null, 'Or POST JSON to the Bazarr webhook URL with a media path:'),
      h('pre', null, bazarrSnippet)));

  const mappingHost = h('div', { class: 'mapping-list', id: 'path-mappings' });
  refs.connections = { mappingHost, eventsHost: null, healthSlots, arrCheckInput };

  function renderMappingRows() {
    clear(mappingHost);
    const mappings = draft.arr.pathMappings;
    if (!mappings || mappings.length === 0) {
      mappingHost.appendChild(h('p', { class: 'muted small' }, 'No path mappings yet. Paths sent by webhooks are used unchanged.'));
      return;
    }
    mappings.forEach((mapping, index) => {
      const fromInput = h('input', {
        type: 'text', class: 'input', 'data-field': 'from', value: mapping.from || '',
        placeholder: '/remote/path', 'aria-label': `Path mapping ${index + 1} from`,
      });
      const toInput = h('input', {
        type: 'text', class: 'input', 'data-field': 'to', value: mapping.to || '',
        placeholder: '/local/path', 'aria-label': `Path mapping ${index + 1} to`,
      });
      const removeBtn = h('button', {
        type: 'button', class: 'btn btn-sm btn-danger mapping-remove', 'aria-label': `Remove path mapping ${index + 1}`,
        onclick: () => {
          collectConnections();
          draft.arr.pathMappings.splice(index, 1);
          renderMappingRows();
        },
      }, 'Remove');
      mappingHost.appendChild(h('div', { class: 'mapping-row' },
        fromInput, h('span', { class: 'mapping-arrow', 'aria-hidden': 'true' }, '→'), toInput, removeBtn));
    });
  }

  const addMappingBtn = h('button', { type: 'button', class: 'btn', id: 'add-mapping-btn' }, 'Add mapping');
  addMappingBtn.addEventListener('click', () => {
    collectConnections();
    draft.arr.pathMappings.push({ from: '', to: '' });
    renderMappingRows();
    const rows = mappingHost.querySelectorAll('.mapping-row');
    const last = rows[rows.length - 1];
    const input = last ? last.querySelector('[data-field="from"]') : null;
    if (input) input.focus();
  });

  const eventsHost = h('div', { class: 'history-host', id: 'connection-events' });
  refs.connections.eventsHost = eventsHost;

  const monitorSelect = h('select', { id: 'arr-monitor-mode', class: 'input' },
    h('option', { value: 'monitored' }, 'Only items monitored in Sonarr/Radarr (default)'),
    h('option', { value: 'all' }, 'All items in Sonarr/Radarr'),
    h('option', { value: 'none' }, 'None — manual queueing only'));
  monitorSelect.value = ['monitored', 'all', 'none'].includes(draft.library?.monitorMode)
    ? draft.library.monitorMode : 'monitored';
  refs.connections.monitorSelect = monitorSelect;
  const monitorSaveBtn = h('button', {
    type: 'button', class: 'btn btn-primary', id: 'arr-monitor-mode-save',
  }, 'Save monitor mode');
  monitorSaveBtn.addEventListener('click', async () => {
    if (monitorSaveBtn.disabled) return;
    collectConnections();
    const monitorMode = ['monitored', 'all', 'none'].includes(draft.library.monitorMode)
      ? draft.library.monitorMode : 'monitored';
    monitorSaveBtn.disabled = true;
    monitorSaveBtn.textContent = 'Saving…';
    try {
      await sctx.saveSettingsPayload({ library: { monitorMode } }, 'Library monitor mode saved');
    } catch (err) {
      toast(err.message || 'Could not save library monitor mode.', 'error');
      if (monitorSaveBtn.isConnected) {
        monitorSaveBtn.disabled = false;
        monitorSaveBtn.textContent = 'Save monitor mode';
      }
    }
  });

  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Connections', 'Webhook links are addresses Sonarr, Radarr, and Bazarr call to tell the app when something changes. Each link has its own private token, and you can reset any of them separately. API connections use each app\'s own API key — never the webhook token.'),
    h('div', { class: 'card settings-panel' }, webhookList),
    h('div', { class: 'card settings-panel' },
      h('h3', null, 'Sonarr / Radarr / Bazarr API connections'),
      h('p', { class: 'muted small' }, 'Adding a Sonarr or Radarr API connection lets the app talk to that app directly. It is needed for "Pull from Sonarr/Radarr", the title list, the sync at startup, and the regular library refresh (new titles, monitored/unmonitored changes, and file updates or deletions). Sonarr/Radarr do not send webhook notices when only the monitored setting changes — for example when you toggle monitored or run a Season Pass — so add the API connection if you want those changes picked up automatically. The Bazarr API connection lets the app ask Bazarr to scan for new subtitles right after translations. These API keys are different from the webhook tokens above. Test checks the URL and API key you typed above without saving (or the saved connection if left blank) and shows whether the app responds.'),
      arrIntervalBox,
      apiConnectionsHost),
    h('div', { class: 'card settings-panel' },
      h('h3', null, 'Library monitoring'),
      h('p', { class: 'muted small' }, 'Chooses which Sonarr/Radarr items are included in automatic translation. Sonarr/Radarr do not send webhook notices when only the monitored setting changes; if an API connection is set up, the regular refresh above picks those changes up.'),
      fieldWrap('Library monitor mode', monitorSelect, {
        hint: 'Only items monitored in Sonarr/Radarr (default): only items marked monitored in Sonarr/Radarr are queued automatically; unmonitored items are ignored and their automatic jobs are removed. All items in Sonarr/Radarr: ignores the monitored setting and includes everything. None — manual queueing only: nothing is queued automatically; webhooks still update and clean up your library, and manual queue actions still work, but Requeue does nothing in this mode.',
      }),
      h('div', { class: 'settings-save-row' }, monitorSaveBtn)),
    h('div', { class: 'card settings-panel' }, sonarrGuidance, radarrGuidance, bazarrGuidance),
    h('div', { class: 'card settings-panel' },
      h('h3', null, 'Path mappings'),
      h('p', { class: 'muted small' }, 'Fix paths that Sonarr/Radarr send (for example, paths inside Docker containers) so they match paths this app can open.'),
      mappingHost,
      h('div', { class: 'form-actions' }, addMappingBtn),
      h('div', { class: 'settings-save-row' }, saveButton('Save path mappings', () => saveConnections(sctx)))),
    h('div', { class: 'card settings-panel' },
      h('h3', null, 'Recent events'),
      eventsHost)));

  renderMappingRows();
  updateConnectionsEvents();
}

export function collectConnections() {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'connections' || !refs.connections || !state.settingsDraft) return;
  const draft = ensureDraftShape();
  const rows = refs.connections.mappingHost.querySelectorAll('.mapping-row');
  draft.arr.pathMappings = Array.from(rows).map((row) => ({
    from: row.querySelector('[data-field="from"]').value,
    to: row.querySelector('[data-field="to"]').value,
  }));
  if (refs.connections.arrCheckInput) {
    const raw = refs.connections.arrCheckInput.value.trim();
    draft.arr.checkIntervalSeconds = raw === '' ? 120 : Number(raw);
  }
  if (refs.connections.monitorSelect) {
    const value = refs.connections.monitorSelect.value;
    draft.library.monitorMode = ['monitored', 'all', 'none'].includes(value) ? value : 'monitored';
  }
}

async function saveConnections(sctx) {
  collectConnections();
  const draft = ensureDraftShape();
  const mappings = draft.arr.pathMappings
    .map((row) => ({ from: String(row.from || '').trim(), to: String(row.to || '').trim() }))
    .filter((row) => row.from && row.to);
  await sctx.saveSettingsPayload({ arr: { pathMappings: mappings } }, 'Path mappings saved');
}

export function updateConnectionsEvents() {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'connections' || !refs.connections || !refs.connections.eventsHost) return;
  const host = refs.connections.eventsHost;
  const events = ((state.overview && state.overview.events) || [])
    .filter((event) => ['sonarr', 'radarr', 'bazarr'].includes(event.source));
  const sig = JSON.stringify(events);
  if (host.dataset.sig === sig) return;
  host.dataset.sig = sig;
  clear(host);
  if (events.length === 0) {
    host.appendChild(h('p', { class: 'muted small' }, 'No webhook or integration events received yet.'));
    return;
  }
  const tbody = h('tbody', null, events.map((event) => {
    const result = h('td', { class: 'nowrap' });
    if (event.ok) result.appendChild(badge('OK', 'badge-success'));
    else result.appendChild(badge('Error', 'badge-danger'));
    if (event.error) result.appendChild(h('div', { class: 'small form-error' }, event.error));
    return h('tr', null,
      h('td', { class: 'nowrap' }, formatDate(event.at)),
      h('td', { class: 'nowrap' }, event.source || '—'),
      h('td', { class: 'nowrap' }, event.eventType || '—'),
      h('td', null, event.summary || '—'),
      result);
  }));
  const table = h('table', { class: 'table' },
    h('thead', null, h('tr', null,
      ['Time', 'Source', 'Event', 'Summary', 'Result'].map((label) => h('th', { scope: 'col' }, label)))),
    tbody);
  host.appendChild(h('div', { class: 'table-wrap' }, table));
}

export function updateConnectionsHealth(health) {
  const refs = state.settingsRefs;
  if (!refs || refs.section !== 'connections' || !refs.connections || !refs.connections.healthSlots) return;
  if (!health || typeof health !== 'object') return;
  for (const [source, slot] of refs.connections.healthSlots.entries()) {
    applyAvailabilitySlot(slot, health[source] || null, 'Alive');
  }
}

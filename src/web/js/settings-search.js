// Global settings search: indexes every setting across tabs and renders the search UI.

import { h, clear } from './dom.js';
import { state } from './store.js';

const SECTION_LABELS = {
  language: 'Language profile',
  backends: 'Backends',
  queue: 'Queue',
  metadata: 'Metadata',
  connections: 'Connections',
  statusbar: 'Status bar',
  account: 'Account',
};

const BACKEND_FIELDS = [
  {
    field: 'enabled',
    label: 'Enabled',
    description: 'Disabled backends are skipped by the priority pool.',
    keywords: ['enable', 'disable', 'active', 'backend'],
  },
  {
    field: 'name',
    label: 'Name',
    description: 'Display name for this backend.',
    keywords: ['backend', 'label', 'title'],
  },
  {
    field: 'baseUrl',
    label: 'Base URL',
    description: 'OpenAI-compatible API root, for example http://localhost:1234/v1.',
    keywords: ['url', 'endpoint', 'host', 'address', 'api'],
  },
  {
    field: 'apiKey',
    label: 'API key',
    description: 'Optional bearer token for the backend. Leave blank to keep a saved key.',
    keywords: ['token', 'credential', 'secret', 'password', 'authentication'],
  },
  {
    field: 'clearKey',
    label: 'Clear stored key',
    description: 'Remove the saved API key for this backend.',
    keywords: ['api key', 'remove', 'delete', 'credential', 'secret'],
  },
  {
    field: 'model',
    label: 'Model',
    description: 'Model identifier. Blank uses the first chat model reported by the backend.',
    keywords: ['model id', 'llm', 'chat model'],
  },
  {
    field: 'contextMode',
    label: 'Context mode',
    description: 'Choose what the LLM sees: Every prompt (system), Conversation (window), or No context (none).',
    keywords: ['system', 'window', 'none', 'every prompt', 'conversation', 'history', 'brief', 'glossary'],
  },
  {
    field: 'historyLines',
    label: 'History lines',
    description: 'Recent source/translated line pairs kept for continuity in Conversation mode.',
    keywords: ['context', 'history', 'window', 'lines', 'conversation'],
  },
  {
    field: 'maxLines',
    label: 'Max lines per request',
    description: 'Maximum subtitle lines sent in one translation request.',
    keywords: ['batch', 'batch size', 'lines', 'request'],
  },
  {
    field: 'contextTokens',
    label: 'Context budget',
    description: "App-side loaded context cap; Model's default uses the model-reported context window.",
    keywords: ['context window', 'tokens', 'budget', 'limit', 'context length'],
  },
];

const BACKEND_MODEL_FIELDS = [
  {
    field: 'temperature',
    label: 'Temperature',
    description: "Model's default lets the provider use its own preset; 0–1 overrides it per request.",
    keywords: ['sampling', 'random', 'creativity', 'variation'],
  },
  {
    field: 'reasoning',
    label: 'Thinking',
    description: 'Thinking roughly doubles tokens per batch and does not fix dropped lines.',
    keywords: ['reasoning', 'thinking', 'deliberation', 'off', 'low', 'default'],
  },
  {
    field: 'topP',
    label: 'Top P',
    description: 'Nucleus sampling probability threshold.',
    keywords: ['topp', 'sampling', 'top_p'],
  },
  {
    field: 'topK',
    label: 'Top K',
    description: 'Provider extension; dropped automatically if a server rejects it.',
    keywords: ['topk', 'sampling', 'top_k'],
  },
  {
    field: 'presencePenalty',
    label: 'Presence penalty',
    description: 'Penalize tokens that already appeared in the prompt.',
    keywords: ['presencepenalty', 'sampling', 'presence_penalty'],
  },
  {
    field: 'frequencyPenalty',
    label: 'Frequency penalty',
    description: 'Penalize tokens by how often they appear.',
    keywords: ['frequencypenalty', 'sampling', 'frequency_penalty'],
  },
  {
    field: 'seed',
    label: 'Seed',
    description: 'Deterministic sampling seed; blank uses the model default.',
    keywords: ['sampling', 'random', 'deterministic'],
  },
  {
    field: 'extraJson',
    label: 'Extra JSON',
    description: 'Extra request-body fields merged into chat completions requests for provider-specific options.',
    keywords: ['json', 'extra', 'min_p', 'repetition_penalty', 'custom', 'parameters'],
  },
  {
    field: 'systemPrompt',
    label: 'System prompt',
    description: 'Editable translation system-prompt template with {{source}}, {{target}} and {{context}} placeholders.',
    keywords: ['prompt', 'system', 'instruction', 'template', 'context', 'placeholder', 'translate', 'customize', 'message'],
    tab: 'translation',
  },
  {
    field: 'contextSystemPrompt',
    label: 'Context / glossary generation prompt',
    description: 'Editable template for the context & glossary generation system prompt with {{source}}, {{target}} and {{metadata}} placeholders.',
    keywords: ['context', 'glossary', 'prompt', 'system', 'instruction', 'template', 'metadata', 'placeholder', 'customize', 'generate'],
    tab: 'context',
  },
];

function normalizeText(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function idSelector(id) {
  const text = String(id);
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return `#${CSS.escape(text)}`;
  return `#${text.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`)}`;
}

function makeEntry({
  id, section, group = '', label, description = '', keywords = [],
  selector, modelTab = null, backendUid = null,
}) {
  const keywordList = (Array.isArray(keywords) ? keywords : [keywords])
    .map((keyword) => String(keyword || '').trim())
    .filter(Boolean);
  const searchText = normalizeText([
    label,
    group,
    SECTION_LABELS[section] || section,
    description,
    ...keywordList,
  ].join(' '));
  return {
    id,
    section,
    sectionLabel: SECTION_LABELS[section] || section,
    group,
    label,
    description,
    keywords: keywordList.join(' '),
    searchText,
    searchWords: Array.from(new Set(searchText.split(/\s+/).filter(Boolean))),
    selector,
    modelTab,
    backendUid,
  };
}

function buildLanguageEntries(entries) {
  entries.push(
    makeEntry({
      id: 'language.targetLang',
      section: 'language',
      label: 'Target language',
      description: 'Language subtitles are translated into.',
      keywords: ['target', 'language', 'translation', 'output language'],
      selector: idSelector('lp-target'),
    }),
    makeEntry({
      id: 'language.outputFormat',
      section: 'language',
      label: 'Output format',
      description: 'Always written next to the video; .ass or .srt subtitle format.',
      keywords: ['subtitle', 'format', 'ass', 'srt', 'advanced substation alpha', 'subrip', 'output'],
      selector: idSelector('lp-format'),
    }),
    makeEntry({
      id: 'language.previewLines',
      section: 'language',
      label: 'Track preview lines',
      description: 'How many lines subtitle track previews show (0 = all lines).',
      keywords: ['preview', 'track', 'lines', 'subtitles'],
      selector: idSelector('lp-preview-lines'),
    }),
    makeEntry({
      id: 'language.sourceLanguages',
      section: 'language',
      label: 'Source languages (priority order)',
      description: 'Ordered priority list used to auto-select a source subtitle track per file.',
      keywords: ['source', 'languages', 'priority', 'library', 'detection', 'fallback'],
      selector: idSelector('lp-add-select'),
    }),
    makeEntry({
      id: 'language.trackPreference',
      section: 'language',
      label: 'Subtitle track preference',
      description: 'Decides among multiple tracks sharing the same source language: standard, SDH/HI, any dialogue, or first matching track.',
      keywords: ['track', 'preference', 'standard', 'sdh', 'hi', 'hearing impaired', 'dialogue', 'first', 'forced', 'commentary', 'sidecar', 'embedded'],
      selector: idSelector('lp-track-preference'),
    }),
    makeEntry({
      id: 'language.sourceLangMode',
      section: 'language',
      label: 'How the app sends source language to LLM',
      description: 'Choose language tag (track metadata/sidecar filename, no LLM language guessing) or guess from subtitle text; guessing unlocks Use LLM for language checks for source confirmation and target verification. The other source is used as fallback when the chosen one is unavailable.',
      keywords: ['source', 'source language', 'how', 'sends', 'language', 'llm', 'tag', 'guess', 'guessed', 'detection', 'detect', 'prompt', 'fallback', 'metadata', 'sidecar', 'unlock', 'verify'],
      selector: idSelector('lp-source-lang-mode'),
    }),
    makeEntry({
      id: 'language.untaggedSubtitleMode',
      section: 'language',
      label: "What action should be performed when a track's subtitle language is not tagged (undefined)",
      description: 'When a subtitle track has no usable language tag: guess using app detection only (no LLM language checks when source language is sent by tag) or skip as no source-language subtitle track. Use LLM for language checks is unlocked when source language is guessed from subtitle text.',
      keywords: ['untagged', 'undefined', 'und', 'unknown', 'not tagged', 'language', 'not detected', 'detect', 'guess', 'guess using llm', 'skip', 'fallback', 'source track', 'sidecar', 'embedded'],
      selector: idSelector('lp-untagged-subtitle-mode'),
    }),
    makeEntry({
      id: 'language.verifyTargetSubtitles',
      section: 'language',
      label: 'Check existing target-language subtitles',
      description: 'Off by default. Runs language-check jobs for target subtitles already present (sidecars and embedded tracks) to verify the text is actually in the target language. Uses app-level detection by default, or the LLM when Use LLM for language checks is enabled; app detection cross-checks LLM answers. Results appear in Queue history, the status bar, and episode cards; mismatched targets can be queued for translation.',
      keywords: ['verify', 'verification', 'target', 'target language', 'check', 'language check', 'subtitle', 'existing', 'mismatch', 'wrong language', 'detection', 'llm', 'queue mismatches', 'replace'],
      selector: idSelector('lp-verify-target-subtitles'),
    }),
    makeEntry({
      id: 'language.verifyTargetScope',
      section: 'language',
      label: 'Target verification scope',
      description: 'Choose whether language-check jobs verify only episodes monitored in Sonarr/Radarr (default; missing flags count as monitored) or all episodes including unmonitored ones.',
      keywords: ['verify', 'verification', 'scope', 'target', 'monitored', 'unmonitored', 'all episodes', 'sonarr', 'radarr', 'check', 'language check'],
      selector: idSelector('lp-verify-target-scope'),
    }),
  );
  const profile = state.settingsDraft && state.settingsDraft.languageProfile;
  if (profile && profile.sourceLangMode === 'guess') {
    entries.push(
      makeEntry({
        id: 'language.sourceLangLlmConfirm',
        section: 'language',
        label: 'Use LLM for language checks — confirm source language before translation and verify target subtitles',
        description: 'Unlocked when How the app sends source language to LLM is guess. Off by default. Uses the LLM to confirm the source language before translation and to identify existing target subtitles when target verification is enabled; app detection cross-checks verification answers. Falls back to the app guess when a source confirmation reply is unusable.',
        keywords: ['llm', 'guess using llm', 'language', 'guess', 'confirm', 'detect', 'detection', 'source language', 'target verification', 'verify', 'target subtitles', 'subtitle', 'track', 'before translation', 'fallback'],
        selector: idSelector('lp-source-lang-llm-confirm'),
      }),
      makeEntry({
        id: 'language.sourceLangLlmPrompt',
        section: 'language',
        label: 'Language confirmation prompt',
        description: 'Editable system-prompt template for LLM source-language confirmation with {{tag}} and {{languages}} placeholders.',
        keywords: ['language', 'confirmation', 'prompt', 'template', 'system', 'instruction', 'llm', 'guess', 'detect', 'tag', 'languages', 'customize'],
        selector: idSelector('lp-source-lang-llm-prompt'),
      }),
    );
  }
}

function buildQueueEntries(entries) {
  entries.push(
    makeEntry({
      id: 'queue.autoContext',
      section: 'queue',
      label: 'Automatically generate context/glossary for titles that need translation',
      description: 'Automatically queue context/glossary generation for titles/seasons that need translation and lack a profile; also respects monitored items.',
      keywords: ['auto context', 'glossary', 'context', 'automatic', 'generate', 'monitored'],
      selector: idSelector('q-auto-context'),
    }),
    makeEntry({
      id: 'queue.concurrency',
      section: 'queue',
      label: 'Concurrency',
      description: 'Fixed at 1 — LLM requests are processed one at a time.',
      keywords: ['parallel', 'workers', 'simultaneous', 'requests', 'serialized'],
      selector: idSelector('q-concurrency'),
    }),
  );
}

function buildMetadataEntries(entries) {
  const draft = state.settingsDraft;
  if (!draft) return;
  entries.push(makeEntry({
    id: 'metadata.checkIntervalSeconds',
    section: 'metadata',
    label: 'Check interval (seconds)',
    description: 'How often selected metadata sources are pinged in the background. 0 disables background checks.',
    keywords: ['availability', 'health', 'ping', 'interval', 'check', 'source', 'provider', 'seconds'],
    selector: idSelector('meta-check-interval'),
  }));
  const providers = Array.isArray(draft.metadata?.availableProviders) ? draft.metadata.availableProviders : [];
  for (const provider of providers) {
    if (!provider || typeof provider !== 'object') continue;
    const name = provider.name || provider.id;
    const specialties = Array.isArray(provider.specialties) ? provider.specialties : [];
    entries.push(makeEntry({
      id: `metadata.provider.${provider.id}`,
      section: 'metadata',
      group: 'Metadata sources',
      label: `${name} provider`,
      description: provider.description || `Metadata source ${name}.`,
      keywords: ['metadata', 'provider', 'source', 'enable', 'select', provider.id, name, ...specialties],
      selector: idSelector(`meta-provider-${provider.id}`),
    }));
    const fields = Array.isArray(provider.credentialFields) ? provider.credentialFields : [];
    for (const fieldDef of fields) {
      if (!fieldDef || typeof fieldDef !== 'object') continue;
      const key = fieldDef.key;
      entries.push(makeEntry({
        id: `metadata.credential.${provider.id}.${key}`,
        section: 'metadata',
        group: `${name} credentials`,
        label: fieldDef.label || key,
        description: fieldDef.required ? 'Required credential for this metadata provider.' : `Credential for ${name}.`,
        keywords: ['metadata', 'credential', 'api key', 'token', 'secret', 'password', 'provider', name, provider.id, key, fieldDef.type === 'password' ? 'password' : ''],
        selector: idSelector(`meta-cred-${provider.id}-${key}`),
      }));
    }
  }
}

function buildConnectionsEntries(entries) {
  const sources = [
    ['sonarr', 'Sonarr'],
    ['radarr', 'Radarr'],
    ['bazarr', 'Bazarr'],
  ];
  for (const [key, label] of sources) {
    entries.push(
      makeEntry({
        id: `connections.webhook.${key}.url`,
        section: 'connections',
        group: `${label} webhook`,
        label: `${label} webhook URL`,
        description: `Incoming webhook URL used by ${label}.`,
        keywords: ['webhook', 'hook', 'url', 'endpoint', key, label, 'notification'],
        selector: idSelector(`webhook-url-${key}`),
      }),
      makeEntry({
        id: `connections.webhook.${key}.token`,
        section: 'connections',
        group: `${label} webhook`,
        label: `${label} webhook token`,
        description: `Secret token for this ${label} webhook URL only (not a ${label} API key).`,
        keywords: ['webhook', 'hook', 'token', 'secret', 'key', key, label, 'regenerate'],
        selector: idSelector(`webhook-token-${key}`),
      }),
    );
  }
  entries.push(makeEntry({
    id: 'connections.arrCheckInterval',
    section: 'connections',
    label: 'Arr sync & availability check interval (seconds)',
    description: 'How often configured Sonarr/Radarr/Bazarr API connections are pinged for availability and, for Sonarr/Radarr, how often the full library is pulled to pick up newly added titles, monitored/unmonitored changes, file updates and removals, and queue newly eligible items. 0 disables both.',
    keywords: ['arr', 'sonarr', 'radarr', 'bazarr', 'availability', 'health', 'ping', 'interval', 'check', 'seconds', 'sync', 'pull', 'monitor', 'monitored', 'unmonitored', 'library', 'series', 'episodes', 'season'],
    selector: idSelector('arr-check-interval'),
  }));
  const apiConnections = [
    {
      key: 'sonarr', label: 'Sonarr',
      urlDescription: 'URL for the Sonarr API connection used to pull titles.',
      keyDescription: 'Settings → General → Security → API Key. Used to list all Sonarr titles.',
    },
    {
      key: 'radarr', label: 'Radarr',
      urlDescription: 'URL for the Radarr API connection used to pull titles.',
      keyDescription: 'Settings → General → Security → API Key. Used to list all Radarr titles.',
    },
    {
      key: 'bazarr', label: 'Bazarr',
      urlDescription: 'URL for the Bazarr API connection used to trigger scan-disk after translations.',
      keyDescription: 'Bazarr → Settings → General → Security → API Key. Used to trigger Bazarr scan-disk immediately after translations are written.',
    },
  ];
  for (const connection of apiConnections) {
    const { key, label } = connection;
    entries.push(
      makeEntry({
        id: `connections.arr.${key}.url`,
        section: 'connections',
        group: `${label} API connection`,
        label: `${label} URL`,
        description: connection.urlDescription,
        keywords: ['api', 'arr', 'connection', 'url', 'endpoint', 'host', key, label],
        selector: idSelector(`arr-${key}-url`),
      }),
      makeEntry({
        id: `connections.arr.${key}.apiKey`,
        section: 'connections',
        group: `${label} API connection`,
        label: `${label} API key`,
        description: connection.keyDescription,
        keywords: ['api key', 'api', 'token', 'secret', 'credential', 'arr', 'connection', key, label],
        selector: idSelector(`arr-${key}-api-key`),
      }),
    );
  }
  entries.push(makeEntry({
    id: 'connections.library.monitorMode',
    section: 'connections',
    group: 'Library monitoring',
    label: 'Library monitor mode',
    description: 'Choose whether automatic library work follows Sonarr/Radarr monitored flags, monitors all items, or is manual only.',
    keywords: ['monitor', 'monitored', 'unmonitored', 'library', 'sonarr', 'radarr', 'queue', 'manual', 'automation', 'mode', 'arr', 'monitoring'],
    selector: idSelector('arr-monitor-mode'),
  }));
  entries.push(makeEntry({
    id: 'connections.pathMappings',
    section: 'connections',
    label: 'Path mappings',
    description: 'Map paths reported by Sonarr/Radarr/Bazarr to paths visible to this app.',
    keywords: ['path', 'mapping', 'mappings', 'remote', 'local', 'folders', 'directories', 'container'],
    selector: idSelector('path-mappings'),
  }));
}

function buildStatusBarEntries(entries) {
  entries.push(makeEntry({
    id: 'statusbar.notificationSeconds',
    section: 'statusbar',
    label: 'Notification display duration (seconds)',
    description: 'How long recent webhook, integration, queue, warning, and action notifications stay in the status bar (1–300 s; default 10 s).',
    keywords: ['status bar', 'statusbar', 'notification', 'notifications', 'duration', 'seconds', 'countdown', 'event', 'webhook', 'toast', 'banner'],
    selector: idSelector('sb-notification-seconds'),
  }));
  const showFields = [
    {
      key: 'jobs', label: 'Active job & recovery progress',
      description: 'Show active translation job and recovery progress rows in the status bar.',
      keywords: ['jobs', 'job', 'active', 'recovery', 'progress', 'translation', 'show', 'visibility', 'status bar', 'statusbar', 'notifications'],
    },
    {
      key: 'scans', label: 'Disk scans',
      description: 'Show disk scan progress and events in the status bar.',
      keywords: ['scans', 'scan', 'disk scan', 'scanning', 'rescan', 'show', 'visibility', 'status bar', 'statusbar', 'notifications'],
    },
    {
      key: 'status', label: 'Waiting / queued / idle status',
      description: 'Show waiting, queued, and idle backend status rows in the status bar.',
      keywords: ['status', 'waiting', 'queued', 'idle', 'backend', 'show', 'visibility', 'status bar', 'statusbar'],
    },
    {
      key: 'webhooks', label: 'Webhook events',
      description: 'Show Sonarr/Radarr/Bazarr webhook event notifications in the status bar.',
      keywords: ['webhooks', 'webhook', 'sonarr', 'radarr', 'bazarr', 'events', 'show', 'visibility', 'status bar', 'statusbar', 'notifications'],
    },
    {
      key: 'integrations', label: 'Integration events',
      description: 'Show integration event notifications in the status bar.',
      keywords: ['integrations', 'integration', 'events', 'show', 'visibility', 'status bar', 'statusbar', 'notifications'],
    },
    {
      key: 'queue', label: 'Queue events',
      description: 'Show queue event notifications in the status bar.',
      keywords: ['queue', 'events', 'show', 'visibility', 'status bar', 'statusbar', 'notifications'],
    },
    {
      key: 'notifications', label: 'App notifications',
      description: 'Show general app notifications in the status bar.',
      keywords: ['notifications', 'notification', 'app notifications', 'show', 'visibility', 'status bar', 'statusbar'],
    },
  ];
  for (const field of showFields) {
    entries.push(makeEntry({
      id: `statusbar.show.${field.key}`,
      section: 'statusbar',
      group: 'Status bar notifications',
      label: `Show ${field.label} in status bar`,
      description: field.description,
      keywords: field.keywords,
      selector: idSelector(`sb-show-${field.key}`),
    }));
  }
}

function buildAccountEntries(entries) {
  entries.push(
    makeEntry({
      id: 'account.currentPassword',
      section: 'account',
      label: 'Current password (required)',
      description: 'Current sign-in password required to change your username or password.',
      keywords: ['account', 'password', 'current', 'security', 'authentication', 'sign in', 'login'],
      selector: idSelector('acct-current'),
    }),
    makeEntry({
      id: 'account.username',
      section: 'account',
      label: 'New username (optional)',
      description: 'New sign-in username for your account.',
      keywords: ['account', 'username', 'user', 'name', 'login', 'sign in'],
      selector: idSelector('acct-username'),
    }),
    makeEntry({
      id: 'account.password',
      section: 'account',
      label: 'New password (optional)',
      description: 'New sign-in password for your account.',
      keywords: ['account', 'password', 'new', 'security', 'authentication', 'login'],
      selector: idSelector('acct-password'),
    }),
  );
}

function buildBackendEntries(entries) {
  entries.push(makeEntry({
    id: 'backends.backendCheckSeconds',
    section: 'backends',
    label: 'Backend online check interval (seconds)',
    description: 'How often backends are re-tested while queued jobs wait for one to come online and for idle availability probes (5–300 s; default 300 s).',
    keywords: ['backend', 'online', 'check', 'interval', 'retry', 'retry delay', 'waiting', 'availability', 'health', 'seconds', '300'],
    selector: idSelector('backends-backend-check'),
  }));
  const backends = Array.isArray(state.backendUi) ? state.backendUi : [];
  backends.forEach((ui, index) => {
    if (!ui || typeof ui !== 'object') return;
    const backend = ui.backend && typeof ui.backend === 'object' ? ui.backend : {};
    const uid = ui.uid;
    const configuredName = typeof backend.name === 'string' ? backend.name.trim() : '';
    const fallbackName = `Backend ${index + 1}`;
    const displayName = configuredName || fallbackName;
    const cardSelector = `.backend-card[data-uid="${uid}"]`;
    const baseKeywords = ['backend', 'endpoint', displayName, configuredName, fallbackName];

    for (const fieldDef of BACKEND_FIELDS) {
      const fieldKeywords = [...baseKeywords, fieldDef.field, ...(fieldDef.keywords || [])];
      entries.push(makeEntry({
        id: `backend.${uid}.${fieldDef.field}`,
        section: 'backends',
        group: displayName,
        label: fieldDef.label,
        description: fieldDef.description,
        keywords: fieldKeywords,
        selector: `${cardSelector} [data-field="${fieldDef.field}"]`,
        backendUid: uid,
      }));
    }

    for (const [tabId, tabLabel] of [
      ['translation', 'Translation'],
      ['context', 'Context / glossary'],
    ]) {
      const group = `${displayName} · ${tabLabel}`;
      const panelSelector = `${cardSelector} [data-model-panel="${tabId}"]`;
      for (const fieldDef of BACKEND_MODEL_FIELDS) {
        if (fieldDef.tab && fieldDef.tab !== tabId) continue;
        entries.push(makeEntry({
          id: `backend.${uid}.${tabId}.${fieldDef.field}`,
          section: 'backends',
          group,
          label: fieldDef.label,
          description: fieldDef.description,
          keywords: [
            ...baseKeywords,
            fieldDef.field,
            ...(fieldDef.keywords || []),
          ],
          selector: `${panelSelector} [data-field="${fieldDef.field}"]`,
          modelTab: tabId,
          backendUid: uid,
        }));
      }
    }
  });
}

export function buildSettingsSearchIndex() {
  if (!state.settingsDraft) return [];
  const entries = [];
  buildLanguageEntries(entries);
  buildBackendEntries(entries);
  buildQueueEntries(entries);
  buildMetadataEntries(entries);
  buildConnectionsEntries(entries);
  buildStatusBarEntries(entries);
  buildAccountEntries(entries);
  return entries;
}

export function searchSettingsEntries(entries, query) {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return [];
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const matches = [];
  for (const entry of entries) {
    if (!tokens.every((token) => entry.searchWords.some((word) => word.startsWith(token)))) continue;
    let score = 0;
    const label = normalizeText(entry.label);
    const group = normalizeText(entry.group);
    const section = normalizeText(entry.sectionLabel);
    const description = normalizeText(entry.description);
    const keywords = normalizeText(entry.keywords);
    if (label === normalizedQuery) score += 120;
    else if (label.startsWith(normalizedQuery)) score += 80;
    else if (label.includes(normalizedQuery)) score += 50;
    if (group === normalizedQuery) score += 30;
    else if (group.includes(normalizedQuery)) score += 15;
    for (const token of tokens) {
      if (label.includes(token)) score += 14;
      else if (keywords.includes(token)) score += 7;
      else if (group.includes(token)) score += 5;
      else if (description.includes(token)) score += 3;
      if (section.includes(token)) score += 1;
    }
    matches.push({ entry, score });
  }
  matches.sort((a, b) => (b.score - a.score) || a.entry.label.localeCompare(b.entry.label));
  if (matches.length === 0) return [];
  const cutoff = matches[0].score * 0.3;
  return matches.filter((match) => match.score >= cutoff).map((match) => match.entry);
}

export function createSettingsSearch({ onNavigate, prepare } = {}) {
  const input = h('input', {
    type: 'search',
    id: 'settings-search',
    class: 'input settings-search-input',
    placeholder: 'Search settings…',
    'aria-label': 'Search all settings',
    autocomplete: 'off',
    spellcheck: 'false',
    role: 'combobox',
    'aria-expanded': 'false',
    'aria-controls': 'settings-search-results',
    'aria-autocomplete': 'list',
  });
  const results = h('div', {
    id: 'settings-search-results',
    class: 'settings-search-results',
    role: 'listbox',
    'aria-label': 'Matching settings',
    hidden: true,
  });
  const wrap = h('div', { class: 'settings-search' }, input, results);

  let matches = [];
  let activeIndex = 0;

  const closeResults = () => {
    results.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    matches = [];
    activeIndex = 0;
  };

  const scrollActiveIntoView = () => {
    const active = results.querySelector('[aria-selected="true"]');
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
  };

  const renderResults = () => {
    clear(results);
    if (matches.length === 0) {
      results.appendChild(h('div', { class: 'settings-search-empty' }, 'No settings match your search.'));
    } else {
      matches.forEach((entry, index) => {
        const active = index === activeIndex;
        const button = h('button', {
          type: 'button',
          class: 'settings-search-result',
          role: 'option',
          id: `settings-search-result-${index}`,
          'aria-selected': active ? 'true' : 'false',
          onclick: () => choose(entry),
        },
        h('span', { class: 'settings-search-result-label' }, entry.label),
        h('span', { class: 'settings-search-result-context' },
          [entry.sectionLabel, entry.group].filter(Boolean).join(' · ')),
        entry.description
          ? h('span', { class: 'settings-search-result-desc' }, entry.description)
          : null);
        results.appendChild(button);
      });
    }
    results.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (matches.length > 0) {
      input.setAttribute('aria-activedescendant', `settings-search-result-${activeIndex}`);
      scrollActiveIntoView();
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  };

  const runSearch = () => {
    const query = input.value.trim();
    if (!query) {
      closeResults();
      return;
    }
    if (typeof prepare === 'function') prepare();
    matches = searchSettingsEntries(buildSettingsSearchIndex(), query);
    activeIndex = 0;
    renderResults();
  };

  function choose(entry) {
    input.value = '';
    closeResults();
    if (typeof onNavigate === 'function') onNavigate(entry);
  }

  input.addEventListener('input', runSearch);
  input.addEventListener('focus', () => {
    if (input.value.trim()) runSearch();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (input.value) {
        event.preventDefault();
        input.value = '';
        closeResults();
      }
      return;
    }
    if (results.hidden || matches.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      activeIndex = (activeIndex + delta + matches.length) % matches.length;
      renderResults();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(matches[activeIndex]);
    }
  });
  results.addEventListener('mousedown', (event) => event.preventDefault());
  wrap.addEventListener('focusout', (event) => {
    if (!wrap.contains(event.relatedTarget)) closeResults();
  });

  return { node: wrap, input, refresh: runSearch };
}

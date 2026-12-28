// Global settings search: indexes every setting across tabs and renders the search UI.

import { h, clear } from './dom.js';
import { state } from './store.js';

const SECTION_LABELS = {
  language: 'Language profile',
  backends: 'Backends',
  audio: 'Audio analysis',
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
    description: 'Turn this backend on or off. Disabled backends are skipped when the app picks where to send translations.',
    keywords: ['enable', 'disable', 'active', 'backend', 'turn on', 'turn off', 'skip'],
  },
  {
    field: 'name',
    label: 'Name',
    description: 'The name shown for this backend in the app.',
    keywords: ['backend', 'label', 'title', 'display name'],
  },
  {
    field: 'baseUrl',
    label: 'Base URL',
    description: 'Address of the AI service. It must work with OpenAI-style APIs, for example http://localhost:1234/v1.',
    keywords: ['url', 'endpoint', 'host', 'address', 'api'],
  },
  {
    field: 'apiKey',
    label: 'API key',
    description: 'Optional key that lets the app sign in to this backend. Leave blank to keep the key already saved.',
    keywords: ['token', 'credential', 'secret', 'password', 'authentication', 'bearer'],
  },
  {
    field: 'clearKey',
    label: 'Clear stored key',
    description: 'Delete the API key saved for this backend.',
    keywords: ['api key', 'remove', 'delete', 'credential', 'secret'],
  },
  {
    field: 'model',
    label: 'Model',
    description: 'Click Test to list models or type the model ID. New Gemma 4 connections use the recommended translation preset on first save if Advanced sampling is blank.',
    keywords: ['model id', 'llm', 'chat model', 'gemma', 'preset'],
  },
  {
    field: 'contextMode',
    label: 'Context mode',
    description: "Choose what background the AI (LLM) sees with each request: 'Every prompt' sends the system prompt and glossary, 'Conversation' sends recent subtitle lines, and 'No context' sends neither.",
    keywords: ['system', 'window', 'none', 'every prompt', 'conversation', 'history', 'brief', 'glossary'],
  },
  {
    field: 'historyLines',
    label: 'History lines',
    description: 'How many recent source/translated line pairs are kept as context in Conversation mode.',
    keywords: ['context', 'history', 'window', 'lines', 'conversation'],
  },
  {
    field: 'maxLines',
    label: 'Max lines per request',
    description: 'Send up to 8 subtitle lines at a time by default (1–50). Smaller groups can help the model keep track of speakers. The app may send fewer lines to fit the model’s memory.',
    keywords: ['batch', 'batch size', 'lines', 'request'],
  },
  {
    field: 'contextTokens',
    label: 'Context budget',
    description: 'Limits how much context the app loads for a request. "Model\'s default" uses the model\'s own context window (the maximum text it can take in).',
    keywords: ['context window', 'tokens', 'budget', 'limit', 'context length'],
  },
];

const BACKEND_MODEL_FIELDS = [
  {
    field: 'temperature',
    label: 'Temperature',
    description: 'Controls how random the AI\'s word choices are. "Model\'s default" uses the provider\'s own setting; 0–1 overrides it for each request.',
    keywords: ['sampling', 'random', 'creativity', 'variation'],
  },
  {
    field: 'reasoning',
    label: 'Thinking',
    description: 'Turns on the model\'s extra thinking step. It roughly doubles how much text is processed per request and does not fix dropped lines.',
    keywords: ['reasoning', 'thinking', 'deliberation', 'off', 'low', 'default'],
  },
  {
    field: 'topP',
    label: 'Top P',
    description: 'Limits the AI to its most likely word choices. Most people can leave this at the default.',
    keywords: ['topp', 'sampling', 'top_p'],
  },
  {
    field: 'topK',
    label: 'Top K',
    description: 'An optional setting that only some servers support. It is removed automatically if the server rejects it.',
    keywords: ['topk', 'sampling', 'top_k'],
  },
  {
    field: 'presencePenalty',
    label: 'Presence penalty',
    description: 'Makes the AI less likely to repeat words or phrases that already appeared in the prompt.',
    keywords: ['presencepenalty', 'sampling', 'presence_penalty'],
  },
  {
    field: 'frequencyPenalty',
    label: 'Frequency penalty',
    description: 'Makes the AI less likely to repeat the same words too often.',
    keywords: ['frequencypenalty', 'sampling', 'frequency_penalty'],
  },
  {
    field: 'seed',
    label: 'Seed',
    description: 'A number that makes results repeatable. Leave blank to use the model\'s default behavior.',
    keywords: ['sampling', 'random', 'deterministic', 'repeatable'],
  },
  {
    field: 'extraJson',
    label: 'Extra JSON',
    description: 'Advanced: extra options sent with each request as JSON. Only use this if your provider\'s documentation says so.',
    keywords: ['json', 'extra', 'min_p', 'repetition_penalty', 'custom', 'parameters'],
  },
  {
    field: 'systemPrompt',
    label: 'System prompt',
    description: 'The instruction text sent to the AI to translate subtitles. You can edit it; {{source}}, {{target}} and {{context}} are filled in automatically. Keep {{context}} to include the season brief, characters and glossary with strict rules for character gender, relations, role and speech, and glossary/no-translate terms.',
    keywords: ['prompt', 'system', 'instruction', 'template', 'context', 'placeholder', 'translate', 'customize', 'message'],
    tab: 'translation',
  },
  {
    field: 'contextSystemPrompt',
    label: 'Context / glossary generation prompt',
    description: 'The instruction text sent to the AI to generate context and glossary. You can edit it; {{source}}, {{target}} and {{metadata}} are filled in automatically.',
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
      description: 'The language your subtitles are translated into.',
      keywords: ['target', 'language', 'translation', 'output language'],
      selector: idSelector('lp-target'),
    }),
    makeEntry({
      id: 'language.outputFormat',
      section: 'language',
      label: 'Output format',
      description: 'The subtitle file format to write next to the video: .ass or .srt.',
      keywords: ['subtitle', 'format', 'ass', 'srt', 'advanced substation alpha', 'subrip', 'output'],
      selector: idSelector('lp-format'),
    }),
    makeEntry({
      id: 'language.previewLines',
      section: 'language',
      label: 'Track preview lines',
      description: 'How many lines each subtitle track preview shows (0 = show all lines).',
      keywords: ['preview', 'track', 'lines', 'subtitles'],
      selector: idSelector('lp-preview-lines'),
    }),
    makeEntry({
      id: 'language.identifySpeakers',
      section: 'language',
      label: 'Identify speakers and listeners before translation',
      description: 'Read subtitle labels offline. When the model connects, check dialogue against saved characters for gender and forms of address. Adds a queue step when context is enabled. Off by default. Known speakers get a Russian gender check even with this off. See Queue history for unresolved lines.',
      keywords: ['speaker', 'listener', 'relationships', 'gender', 'dialogue', 'characters'],
      selector: idSelector('lp-identify-speakers'),
    }),
    ...[
      ['url', 'Service URL', 'Address of your pyannote service. Test connection checks availability and shows CPU or GPU mode.'],
      ['token', 'Authentication token', 'Use the token from service.token. Leave blank to keep it for the same address.'],
      ['interval', 'Check interval (seconds)', 'Check whether pyannote is online every 300 seconds by default. The header shows audio status when either audio option is on. Speech recognition is checked separately during a job. Use 0 to disable or 60 to 86400 seconds.'],
      ['environment', 'Use Docker settings', 'Restore the service address and token supplied by Docker.'],
    ].map(([id, label, description]) => makeEntry({
      id: 'audio.' + id, section: 'audio', label, description,
      keywords: ['audio', 'pyannote', 'connection', 'service', 'availability', 'gpu', 'cpu'],
      selector: idSelector('audio-' + id),
    })),
    makeEntry({
      id: 'audio.preferMatchingAudio', section: 'audio', label: 'Prefer matching audio and subtitle languages',
      description: 'Off by default. For speech recognition, prefer a supported audio track with subtitles allowed by your source languages. Checks the default audio first. Otherwise keeps your usual subtitles. Manual subtitle selections stay in effect.',
      keywords: ['match', 'pair', 'speech', 'language'], selector: idSelector('lp-match-audio'),
    }),
    makeEntry({
      id: 'audio.japaneseSpeech', section: 'audio', label: 'Use speech for translation',
      description: 'Off by default. Uses the first supported tagged audio track for meaning. Subtitles supply timing and fallback text. Requires a compatible Inference Server. Active jobs shows both sources. Clear audio analysis removes saved transcripts. The expected speech model must match the Inference Server (Qwen3-ASR or Whisper Tiny).',
      keywords: ['transcription', 'qwen', 'speech recognition', 'audio', 'Japanese', 'ASR'],
      selector: idSelector('lp-japanese-speech'),
    }),
    makeEntry({
      id: 'audio.audioSpeakers', section: 'audio', label: 'Use audio to identify speakers',
      description: 'Off by default. Sends audio to your pyannote service. Reuses cached voice timings for up to 90 days. Choose Clear audio analysis on a file to start fresh. Include the spoken language in Source languages. Matching subtitles come first. Includes text speaker checks with saved characters and context.',
      keywords: ['voice', 'diarization', 'pyannote', 'audio', 'speaker', 'gender', 'listener'],
      selector: idSelector('lp-audio-speakers'),
    }),
    makeEntry({
      id: 'audio.audioMismatch', section: 'audio', label: 'If no subtitle matches the audio language',
      description: 'By default check voices and translate the usual subtitles. You can also use text only or skip this file.',
      keywords: ['audio', 'language', 'match', 'fallback', 'skip'],
      selector: idSelector('lp-audio-mismatch'),
    }),
    makeEntry({
      id: 'audio.audioOffline', section: 'audio', label: 'If the audio service is offline',
      description: 'Fall back to subtitles by default, or retry the failed audio step at the backend check interval, including speech model errors.',
      keywords: ['offline', 'audio', 'wait', 'pyannote', 'fallback'],
      selector: idSelector('lp-audio-offline'),
    }),
    makeEntry({
      id: 'language.sourceLanguages',
      section: 'language',
      label: 'Source languages (priority order)',
      description: 'Rank Simplified and Traditional Chinese separately. Include the spoken language for audio identification. Matching tracks override the usual priority order. Speech recognition can also prefer matching tracks. Used to choose which source subtitle track to translate for each file.',
      keywords: ['source', 'languages', 'priority', 'library', 'detection', 'fallback'],
      selector: idSelector('lp-add-select'),
    }),
    makeEntry({
      id: 'language.trackPreference',
      section: 'language',
      label: 'Subtitle track preference',
      description: 'Which track to pick when a file has several in the same source language: standard, SDH/HI (subtitles for deaf or hard-of-hearing viewers), any dialogue, or the first matching track.',
      keywords: ['track', 'preference', 'standard', 'sdh', 'hi', 'hearing impaired', 'dialogue', 'first', 'forced', 'commentary', 'sidecar', 'embedded'],
      selector: idSelector('lp-track-preference'),
    }),
    makeEntry({
      id: 'language.sourceLangMode',
      section: 'language',
      label: 'How the app sends source language to LLM',
      description: "Choose how the app learns a subtitle's source language: 'Language tag' reads the language stored in the track or in the subtitle file name and does no AI language guessing; 'Guess from subtitle text' works the language out from the subtitle text instead. Guessing unlocks 'Use LLM for language checks' for confirming the source and verifying target subtitles. If the chosen method gives no result, the other one is used.",
      keywords: ['source', 'source language', 'how', 'sends', 'language', 'llm', 'tag', 'guess', 'guessed', 'detection', 'detect', 'prompt', 'fallback', 'metadata', 'sidecar', 'unlock', 'verify', 'subtitle text'],
      selector: idSelector('lp-source-lang-mode'),
    }),
    makeEntry({
      id: 'language.untaggedSubtitleMode',
      section: 'language',
      label: "What action should be performed when a track's subtitle language is not tagged (undefined)",
      description: "What to do when a subtitle track has no usable language tag: guess with the app's own detection only (no AI language checks, since the source language is sent by tag), or skip it as having no source-language track. 'Use LLM for language checks' only unlocks when the source language is guessed from subtitle text.",
      keywords: ['untagged', 'undefined', 'und', 'unknown', 'not tagged', 'language', 'not detected', 'detect', 'guess', 'guess using llm', 'skip', 'fallback', 'source track', 'sidecar', 'embedded'],
      selector: idSelector('lp-untagged-subtitle-mode'),
    }),
    makeEntry({
      id: 'language.verifyTargetSubtitles',
      section: 'language',
      label: 'Check existing target-language subtitles',
      description: 'Off by default. Checks existing target-language subtitles (subtitle files next to the video and tracks embedded in the video) by reading their text to confirm they are really in the target language. Runs automatically when you turn it on or change its scope, when the app starts, when webhooks or scans find files (manual or background title scans, Bazarr rescans, Sonarr/Radarr sync), when a translation finishes or an existing target subtitle is found, and when the target language, "Use LLM for language checks", video file, or target subtitle changes. Built-in detection is used by default; with "Use LLM for language checks" on, the AI checks too and built-in detection double-checks it. Results show in Queue history, the status bar, and episode cards; mismatches can be queued for translation from Queue or the episode card.',
      keywords: ['verify', 'verification', 'target', 'target language', 'check', 'language check', 'subtitle', 'existing', 'mismatch', 'wrong language', 'detection', 'llm', 'queue mismatches', 'replace', 'startup', 'app start', 'scan', 'rescan', 'webhook', 'sync', 'translation finished', 'language change', 'media change'],
      selector: idSelector('lp-verify-target-subtitles'),
    }),
    makeEntry({
      id: 'language.verifyTargetScope',
      section: 'language',
      label: 'Target verification scope',
      description: 'Which episodes get checked: only titles monitored in Sonarr/Radarr (default; titles with no monitored flag count as monitored), or all episodes, including unmonitored ones.',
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
        description: "Available when 'How the app sends source language to LLM' is set to guess. Off by default. Uses the AI (LLM) to confirm the source language before translating and to check existing target subtitles when target verification is on; built-in detection cross-checks the target checks. If the AI's confirmation reply cannot be used, the app's own guess is used instead.",
        keywords: ['llm', 'guess using llm', 'language', 'guess', 'confirm', 'detect', 'detection', 'source language', 'target verification', 'verify', 'target subtitles', 'subtitle', 'track', 'before translation', 'fallback'],
        selector: idSelector('lp-source-lang-llm-confirm'),
      }),
      makeEntry({
        id: 'language.sourceLangLlmPrompt',
        section: 'language',
        label: 'Language confirmation prompt',
        description: 'The instruction text sent to the AI to confirm the source language. You can edit it; {{tag}} and {{languages}} are filled in automatically.',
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
      description: "Automatically queues context and glossary generation for titles and seasons that need translation but don't have a language profile yet. Only applies to monitored items.",
      keywords: ['auto context', 'glossary', 'context', 'automatic', 'generate', 'monitored'],
      selector: idSelector('q-auto-context'),
    }),
    makeEntry({
      id: 'queue.concurrency',
      section: 'queue',
      label: 'Concurrency',
      description: 'Fixed at 1: the AI handles one translation request at a time.',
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
    description: 'How often the app checks in the background that your selected metadata sources are reachable. 0 turns background checks off.',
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
        description: fieldDef.required ? 'Required sign-in detail for this metadata source.' : `Sign-in detail (such as an API key) for ${name}.`,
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
        description: `Address that ${label} uses to send notifications to this app.`,
        keywords: ['webhook', 'hook', 'url', 'endpoint', key, label, 'notification'],
        selector: idSelector(`webhook-url-${key}`),
      }),
      makeEntry({
        id: `connections.webhook.${key}.token`,
        section: 'connections',
        group: `${label} webhook`,
        label: `${label} webhook token`,
        description: `Secret token that protects this ${label} webhook URL. It is not the ${label} API key.`,
        keywords: ['webhook', 'hook', 'token', 'secret', 'key', key, label, 'regenerate'],
        selector: idSelector(`webhook-token-${key}`),
      }),
    );
  }
  entries.push(makeEntry({
    id: 'connections.arrCheckInterval',
    section: 'connections',
    label: 'Arr sync & availability check interval (seconds)',
    description: 'How often the app checks that your Sonarr, Radarr, and Bazarr connections are reachable. For Sonarr and Radarr, it also pulls the full library on this schedule to pick up new, updated, or removed titles and files, monitored/unmonitored changes, and newly eligible queue items. The default is 120 seconds. Use 0 to turn both off.',
    keywords: ['arr', 'sonarr', 'radarr', 'bazarr', 'availability', 'health', 'ping', 'interval', 'check', 'seconds', 'sync', 'pull', 'monitor', 'monitored', 'unmonitored', 'library', 'series', 'episodes', 'season'],
    selector: idSelector('arr-check-interval'),
  }));
  const apiConnections = [
    {
      key: 'sonarr', label: 'Sonarr',
      urlDescription: 'Address of your Sonarr connection, used to pull the list of titles.',
      keyDescription: 'Found in Sonarr under Settings → General → Security → API Key. Used to list all Sonarr titles.',
    },
    {
      key: 'radarr', label: 'Radarr',
      urlDescription: 'Address of your Radarr connection, used to pull the list of titles.',
      keyDescription: 'Found in Radarr under Settings → General → Security → API Key. Used to list all Radarr titles.',
    },
    {
      key: 'bazarr', label: 'Bazarr',
      urlDescription: 'Address of your Bazarr connection, used to tell Bazarr to scan for files after translations.',
      keyDescription: "Found in Bazarr under Settings → General → Security → API Key. Used to tell Bazarr to scan for files right after a translation is written.",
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
    description: 'Choose which titles the app works on automatically: only items marked monitored in Sonarr/Radarr, all items, or none (manual only).',
    keywords: ['monitor', 'monitored', 'unmonitored', 'library', 'sonarr', 'radarr', 'queue', 'manual', 'automation', 'mode', 'arr', 'monitoring'],
    selector: idSelector('arr-monitor-mode'),
  }));
  entries.push(makeEntry({
    id: 'connections.pathMappings',
    section: 'connections',
    label: 'Path mappings',
    description: 'Match folder paths reported by Sonarr, Radarr, or Bazarr (for example inside Docker) to paths this app can open.',
    keywords: ['path', 'mapping', 'mappings', 'remote', 'local', 'folders', 'directories', 'container'],
    selector: idSelector('path-mappings'),
  }));
}

function buildStatusBarEntries(entries) {
  entries.push(makeEntry({
    id: 'statusbar.notificationSeconds',
    section: 'statusbar',
    label: 'Notification display duration (seconds)',
    description: 'How long notifications (webhooks, integrations, queue events, warnings, and actions) stay visible in the status bar. 1–300 seconds; default 10.',
    keywords: ['status bar', 'statusbar', 'notification', 'notifications', 'duration', 'seconds', 'countdown', 'event', 'webhook', 'toast', 'banner'],
    selector: idSelector('sb-notification-seconds'),
  }));
  const showFields = [
    {
      key: 'jobs', label: 'Active job & recovery progress',
      description: 'Show progress for active translation jobs and recovery in the status bar.',
      keywords: ['jobs', 'job', 'active', 'recovery', 'progress', 'translation', 'show', 'visibility', 'status bar', 'statusbar', 'notifications'],
    },
    {
      key: 'scans', label: 'Disk scans',
      description: 'Show disk scan progress and events in the status bar.',
      keywords: ['scans', 'scan', 'disk scan', 'scanning', 'rescan', 'show', 'visibility', 'status bar', 'statusbar', 'notifications'],
    },
    {
      key: 'status', label: 'Waiting / queued / idle status',
      description: 'Show the backend\'s waiting, queued, and idle status in the status bar.',
      keywords: ['status', 'waiting', 'queued', 'idle', 'backend', 'show', 'visibility', 'status bar', 'statusbar'],
    },
    {
      key: 'webhooks', label: 'Webhook events',
      description: 'Show notifications from Sonarr, Radarr, and Bazarr webhooks in the status bar.',
      keywords: ['webhooks', 'webhook', 'sonarr', 'radarr', 'bazarr', 'events', 'show', 'visibility', 'status bar', 'statusbar', 'notifications'],
    },
    {
      key: 'integrations', label: 'Integration events',
      description: 'Show notifications from integrations in the status bar.',
      keywords: ['integrations', 'integration', 'events', 'show', 'visibility', 'status bar', 'statusbar', 'notifications'],
    },
    {
      key: 'queue', label: 'Queue events',
      description: 'Show the latest job results and separate errors in the status bar. See Queue → History for every step.',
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
      description: 'Your current sign-in password. Required to change your username or password.',
      keywords: ['account', 'password', 'current', 'security', 'authentication', 'sign in', 'login'],
      selector: idSelector('acct-current'),
    }),
    makeEntry({
      id: 'account.username',
      section: 'account',
      label: 'New username (optional)',
      description: 'A new sign-in username for your account.',
      keywords: ['account', 'username', 'user', 'name', 'login', 'sign in'],
      selector: idSelector('acct-username'),
    }),
    makeEntry({
      id: 'account.password',
      section: 'account',
      label: 'New password (optional)',
      description: 'A new sign-in password for your account.',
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
    description: 'How often the app checks whether backends are online: while queued jobs wait for a backend to come up, and for routine availability checks when idle. 5–300 seconds, default 60.',
    keywords: ['backend', 'online', 'check', 'interval', 'retry', 'retry delay', 'waiting', 'availability', 'health', 'seconds', '60', '300'],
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

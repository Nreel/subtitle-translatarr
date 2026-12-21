# HTTP API reference

The optional [companion API](inference-server.md#companion-http-api) runs on its own port and has separate authentication.

The server listens on `HOST:PORT` (default `0.0.0.0:5760`). JSON bodies are limited to
2 MiB; errors return JSON `{ "error": "..." }` with appropriate HTTP status (400, 401, 404,
413, 429, 500). Responses include `Cache-Control: no-store` on API/webhook JSON and
security headers (CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).

## Authentication

Except for `/api/health`, `/api/login`, `/api/logout`, and webhook `/hooks/*` routes, all
API routes require a valid `st_session` cookie.

| Method | Path | Auth | Body | Response |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | none | — | `{ ok, ffmpeg, ffprobe, version }` |
| POST | `/api/login` | none (rate-limited) | `{ username, password }` | `{ ok: true, username }` + `Set-Cookie: st_session=...` |
| POST | `/api/logout` | none | — | `{ ok: true }` + clears cookie |
| GET | `/api/me` | session | — | `{ username }` |
| POST | `/api/account` | session | `{ currentPassword, username?, password? }` | `{ ok: true, username }` + new cookie |

Login rate limit: 10 attempts per 5 minutes per remote address (429 after limit).
Session cookie: `HttpOnly; SameSite=Lax; Path=/; Max-Age=30 days`; `Secure` when
`COOKIE_SECURE=1` or TLS socket.

## API routes

### Overview & settings

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/api/overview` | — | Overview object (worker, backends, tools, language profile, statusBar, activeJobs, history, titles, events (up to 100, excluding successful dialogue counters), libraryScan, metadataHealth, arrHealth, backendHealthCheck). Job and queue-event entries include `target` (`titleId`, `type`, `seasonKey`, `fileId`, `filePath`, `href`) for direct navigation to the episode file card or season glossary. Events with a stored `target` (e.g. scan/notification links) expose `{ href }` when no job target applies. |
| GET | `/api/settings` | — | Settings snapshot (`languageProfile`, `output`, `preview`, `library`, `queue`, `context`, `promptDefaults`, `modelPresets`, `backends`, `metadata`, `arr`, `languages`, `tools`). Secrets redacted. |
| POST | `/api/audio/test` | `{ audio?: { url?, token?, useEnvironment? } }` | Tests the current or proposed service without saving or sending audio. Returns availability, latency, and device detail (`cpu`, `cuda` or `legacy`). |
| PUT | `/api/settings` | Partial settings patch | `{ ok: true, settings }`. Saves, invalidates pool/reconciles titles, kicks worker. |
| POST | `/api/backends/test` | `{ backend: { baseUrl, apiKey?, model?, ... } }` | `{ ok, model, models: [{id,loaded,contextLength}], error, latencyMs }`. |
| POST | `/api/arr/tokens/regenerate` | `{ source: "sonarr"\|"radarr"\|"bazarr" }` | `{ ok: true, settings }` with new webhook URL/token. |
| POST | `/api/metadata/test` | `{ providerId, credentials? }` | Availability probe result `{ ok, providerId, name, latencyMs, checkedAt, error, failures, nextCheckAt, detail? }`. Typed credential overrides are not saved. `400` missing providerId, `404` unknown provider. Manual tests are rate-limited per provider to once per 5 s; within the cooldown returns `{ ok, ..., throttled: true, retryAfterMs }`. |
| POST | `/api/arr/test` | `{ source: "sonarr"\|"radarr"\|"bazarr", url?, apiKey? }` | Availability probe result `{ ok, latencyMs, checkedAt, error, failures, nextCheckAt, detail? }` (Bazarr also has `detail.total`). Typed URL/API key overrides are not saved. Manual tests are rate-limited per source to once per 5 s. |

`GET /api/settings` snapshot notes:

- `backends[].apiKey` is never returned; `hasApiKey` indicates presence. Each backend
  includes `contextSettings`, `systemPrompt` (translation prompt template) and
  `contextSystemPrompt` (context/glossary generation prompt template, max 12,000 chars;
  empty/whitespace means built-in default).
- `promptDefaults` exposes the built-in prompt templates: `{ sourceLangLlmPrompt, systemPrompt,
  contextSystemPrompt }`. Use these for **Reset to default** in the UI.
- Settings search indexes both per-backend prompt fields (the context prompt under
  Backends → Context / glossary) and the language-profile confirmation prompt under
  Language profile when **How the app sends source language to LLM** is set to Guess
  from subtitle text (which unlocks **Use LLM for language checks — confirm source
  language before translation and verify target subtitles**). `languageProfile.verifyTargetSubtitles`
  defaults to `false` (only `true` enables target-subtitle verification jobs).
- `arr.sonarr/radarr/bazarr` expose `{ url, hasApiKey }`; `arr.webhooks[source]` exposes
  the full `/hooks/<source>/<token>` URL to the authenticated UI.
- `metadata.availableProviders` describes known providers/credential fields and
  configured flags; credentials are not returned.
- `metadata.checkIntervalSeconds` and `arr.checkIntervalSeconds` are the background
  availability check intervals (defaults `300` and `120` seconds respectively, `0` disables, `60–86400`).
  `arr.checkIntervalSeconds` (UI: **Arr sync & availability check interval (seconds)**)
  also drives the periodic full Sonarr/Radarr library sync when a Sonarr/Radarr URL +
  API key is configured. That sync pulls newly added titles, monitored/unmonitored
  changes (including Season Pass, which Arr webhooks do not emit), file metadata
  updates/deletions, and prunes/queues eligible work. `0` disables both health probes
  and periodic sync; the sync timer runs at the exact interval, single-flight, without
  the availability probes' jitter/backoff.
- `metadata.health[providerId]` and `arr.health[source]` expose last probe health:
  `{ ok, error, latencyMs, checkedAt, failures, nextCheckAt, detail }` or `null` if never
  checked. Health contains no secrets.
- `modelPresets` serializes server-side model presets (regex source/flags, sampling values,
  note).
- `library` is `{ monitorMode }` with `monitored` (default), `all`, or `none`; unknown
  values normalize to `monitored`. Automatic translation queueing follows this setting
  (there is no `queue.autoTranslate` setting); `queue.autoContext` remains a separate
  setting and also respects monitor eligibility.
- `statusBar` is `{ notificationSeconds, show }`; `show` contains boolean categories
  `jobs`, `scans`, `status`, `webhooks`, `integrations`, `queue`, and `notifications`
  (all default `true`; missing/invalid loads as `true`).

`PUT /api/settings` patch examples:

```json
{ "queue": { "backendCheckSeconds": 15 } }
```

```json
{ "library": { "monitorMode": "monitored" } }
```

Saving a changed language profile (`languageProfile.targetLang`, `sourceLanguages`,
`preferDialogue`, `trackPreference`, `sourceLangMode`, `untaggedSubtitleMode`,
`sourceLangLlmConfirm`, `sourceLangLlmPrompt`, `verifyTargetSubtitles`,
`verifyTargetScope`) persists it, reconciles titles (including scheduling/removing
target-subtitle verification jobs according to `verifyTargetScope`: `monitored` default
uses Sonarr/Radarr monitored flags with missing counted as monitored; `all` checks every
scanned file), records a
`language-profile-changed` notification event, and keeps existing auto-context behavior
(target-language change or auto context enabled). Saving `library.monitorMode` reconciles
all titles, pruning automatic translation jobs for now-ineligible files while preserving
manual and `userQueued` bulk jobs, and recalculating auto context for eligible files.

```json
{
  "backends": [
    {
      "id": "local-pc",
      "name": "Translation server",
      "baseUrl": "http://192.168.1.50:8080/v1",
      "model": "gemma-4-26b-a4b-qat-ud-q4_k_xl",
      "enabled": true,
      "contextMode": "system",
      "maxLines": 8,
      "backendCheckSeconds": 60,
      "temperature": 1,
      "topP": 0.95,
      "topK": 64,
      "systemPrompt": "",
      "contextSystemPrompt": "",
      "contextSettings": {
        "temperature": 0.2,
        "topP": 0.95,
        "reasoning": "off"
      }
    }
  ]
}
```

Omitting `apiKey` on an existing backend preserves the stored key; sending `apiKey: ""`
clears it. Omitting or sending an empty/whitespace-only `systemPrompt` or
`contextSystemPrompt` uses the built-in default; non-empty templates are trimmed, have CRLF
normalized to LF, and are capped at 12,000 characters. Backend fields are
normalized/clamped; unknown fields are ignored. Use `POST /api/backends/test` to probe
connectivity/model list before saving.

### Library, Arr & Bazarr

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/api/library/scan` | `{ force?: boolean }` | `{ ok, started, force, files, total, unscanned }` — starts background fast scan of unscanned files (or all files with `force: true`, used by the Titles page **Rescan all files** button). Start/completion/cancellation are recorded as `kind: "scan"` events. |
| POST | `/api/library/scan/cancel` | — | Scan cancellation state object. |
| POST | `/api/arr/sync` | `{ source?: "sonarr"\|"radarr" }` (optional) | Sync summary: `{ ok, sonarr:{...}, radarr:{...}, added, updated, removed, total }`. Pulls title/file metadata and `monitored` flags, prunes automatic work for items that became unmonitored, auto-queues translations (and auto context when `queue.autoContext` is enabled) for newly eligible scanned files, and records a `monitor-sync` integration event per source when monitored state changed. Returns `400` when no Sonarr/Radarr API connection is configured. |
| POST | `/api/bazarr/test` | — | `{ ok, total, error }` for configured Bazarr API connection. |

### Titles, context, files & queue

The language profile also accepts `audioSpeakers`, `japaneseSpeech` (legacy name for multilingual speech) and `preferMatchingAudio` (booleans, all default false),
`audioMismatch` (`analyze` by default, `text` or `skip`) and `audioOffline`
(`text` by default or `wait`). Configure the [service connection](audio-analysis.md) with the
`audio` patch (`url`, write-only `token`, `checkIntervalSeconds`, `useEnvironment`).
An omitted token is preserved only at the same origin. Settings expose `hasToken`,
`fromEnvironment`, `environmentUrl` and `health`. Overview exposes `audioHealth` and `audioHealthCheck` (configured, automatic and checking flags for the saved service). Queued jobs waiting for audio include `audioRetryAt` in Unix milliseconds.
With speech enabled, active translation lines and last batch results include
`transcript` and `speechLanguage` for new languages. Japanese retains
`japanese` for compatibility. An empty transcript means subtitles only.

An optional `identifySpeakers: true` on a manual file translation enables a dialogue
pass for that job only. The global switch is `languageProfile.identifySpeakers` (default
false). The pass needs a season character profile and a backend with context enabled.

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/api/titles/:id` | — | `{ title }` full title view (metadata, context, files/tracks/selection, active jobs). |
| POST | `/api/titles/:id/rescan` | — | `{ ok: true, files }` full track scan for title; records `title-scan-started` / `title-scan-completed` / `title-scan-failed` scan events and appears in `overview.libraryScan.titleScans` while running. |
| PUT | `/api/titles/:id/context` | `{ profile, season? }` | `{ ok: true, title }`; saves normalized profile for that season (omitted `season` = title's default/first season, `null` = movie/title-wide) and cancels queued context jobs for that season only. |
| POST | `/api/titles/:id/context/generate` | `{ season? }` | `{ ok: true, jobId, queued, seasonNumber, seasonLabel, reason? }` (queues manual context job for that season; same-season jobs dedupe). |
| POST | `/api/titles/:id/queue` | `{ files: [{ fileId, trackId? }] }` | Queue selected files for one title using explicit/selected/profile tracks; returns the same summary counters as `/api/queue/missing`. |
| POST | `/api/titles/:id/files/:fileId/translate` | `{ trackId, replaceTarget?, identifySpeakers?, refreshAudio? }` | `{ ok: true, jobId }`; validates file/scanned/track, marks manual track, queues job. Use `refreshAudio: true` with `replaceTarget: true` to bypass saved audio for this job. Returns 409 without replacement or with an active translation. Files that already have a target subtitle are normally rejected (`400`); `replaceTarget: true` queues a user-requested replacement (job persisted with `replaceTarget: true`). When the job runs, old target sidecars are moved to `.replaced-<timestamp>[-n].bak` backups (never overwritten) and the new translation becomes the canonical sidecar; embedded target tracks are untouched (a sidecar is written alongside). |
| GET | `/api/titles/:id/files/:fileId/tracks/:trackId/analysis` | — | Compatible cached results with counts, model and language. Matched rows contain cue number, start and end in ms, source, optional voice and transcript. |
| GET | `/api/titles/:id/files/:fileId/tracks/:trackId/request` | — | Offline first-batch preview with backend name, messages and standard parameters. No credentials, custom parameters, model calls or output writes. |
| DELETE | `/api/titles/:id/files/:fileId/audio-cache` | — | `{ ok: true, removed }` counts saved timelines and transcripts removed for this file. Requires login. Returns 404 for unknown files and 409 while a translation is queued or running. Does not queue work. |
| GET | `/api/titles/:id/files/:fileId/tracks/:trackId/preview` | — | `{ ok: true, ...preview }`; preview lines/cache for a translatable track. |
| POST | `/api/queue/missing` | optional `{ titleId }` | Queue translations for all scanned files missing target subtitles (global or one title). Returns `{ ok, titles, files, queued, updated, alreadyQueued, alreadyTarget, unscanned, noSourceTrack, missing, unmonitored }`. Manual queueing ignores the library monitor mode (including in `none` mode) and marks jobs `userQueued` so they survive monitor-mode pruning until cancelled, a target subtitle appears, or the file/title is deleted; `unmonitored` is `0` unless a monitored-only pass is requested. |
| POST | `/api/queue/mismatches` | optional `{ titleId, fileId }` | Queue translations for files whose current-target `targetVerification.status` is `mismatch` (verified target subtitle actually in another language). Returns `{ ok, titles, files, queued, updated, alreadyQueued, mismatches, unscanned, noSourceTrack, missing, unmonitored }`. Sets `replaceMismatch: true` and `userQueued: true`; uses verified detected language as source override for mislabeled target tracks; mismatched target sidecars are moved aside to `.mismatch-*.bak` after successful replacement. |
| POST | `/api/queue/clear` | — | `{ ok: true, cleared }`; removes all active jobs via `Queue.clearAll` (queued jobs become history `cancelled` with reason `Queue cleared by user`; running jobs are cancelled). |
| GET | `/api/queue/history` | Optional query parameters `q`, `category`, `type`, `eventLimit`, `jobLimit` | Searches all retained history before limiting results. Returns `events`, `history`, matching totals `eventCount` and `jobCount`, and category-wide `types` pairs of value and count. Limits default to 10 each, capped at 100 events and 200 jobs. Increase either limit to expand the newest-first result list. |
| POST | `/api/queue/history/clear` | — (no body required) | `{ ok: true, removedJobs, removedEvents }`; clears completed/failed/cancelled/skipped job history (`state.history`) and the event feed (`state.events`, including webhook/integration/queue/scan/notification events). The active queue, titles, contexts, and active jobs are untouched; persisted immediately. |
| POST | `/api/queue/requeue` | — (no body required) | `{ ok: true, cleared, titles, files, queued, updated, alreadyQueued, alreadyTarget, unscanned, noSourceTrack, missing, unmonitored }`; clears all active jobs (`skipped`, reason `Requeued for the current library monitor mode and language profile`), queues monitored missing translations for the current monitor mode/profile, evaluates all titles for auto context when `queue.autoContext` is enabled, persists, and kicks the worker. |
| POST | `/api/queue/:jobId/cancel` | — | `{ ok: true }`; cancels queued/running job. |

Title IDs and file IDs are URL-encoded path segments (title IDs like `sonarr:101`,
`radarr:303`; file IDs are path-derived). Invalid/unknown IDs return 404; validation
errors return 400.

### Webhooks (token auth, not cookie)

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/hooks/sonarr/:token` | Sonarr webhook payload (`eventType`, `series`, `episodeFile(s)`, `renamedEpisodeFiles`, `deletedFiles`, etc.). |
| POST | `/hooks/radarr/:token` | Radarr webhook payload (`eventType`, `movie`, `movieFile`, `renamedMovieFiles`, `deletedFiles`, etc.). |
| POST | `/hooks/bazarr/:token` | Bazarr JSON payload/query with path fields. |
| POST | `/` | Bazarr Apprise JSON post to service root; token read from body/query/header. |

Token can be path segment, `token` query/body field, or `X-Webhook-Token` header. Response
is `{ ok: true, accepted: true, eventType }`; invalid token → 401, malformed payload → 400.
Processing continues asynchronously and is recorded in `state.events`.

## Read models

### Overview (`GET /api/overview`)

```json
{
  "libraryScan": {
    "running": false,
    "cancelling": false,
    "cancelled": false,
    "done": 0,
    "total": 0,
    "force": false,
    "titleScans": []
  },
  "statusBar": {
    "notificationSeconds": 10,
    "show": {
      "jobs": true,
      "scans": true,
      "status": true,
      "webhooks": true,
      "integrations": true,
      "queue": true,
      "notifications": true
    }
  },
  "worker": {
    "running": false,
    "waitingForBackend": false,
    "lastError": null,
    "currentJobId": null,
    "nextRetryAt": null
  },
  "backends": [
    { "id": "local-pc", "name": "Translation server", "enabled": true, "baseUrl": "...", "model": "...",
      "health": { "ok": true, "error": null, "checkedAt": "...", "cooldownUntil": null, "lastUsedAt": null } }
  ],
  "tools": { "ffmpeg": true, "ffprobe": true, "version": "..." },
  "languageProfile": { "targetLang": "<target-code>", "sourceLanguages": ["EN", "JA"], "preferDialogue": true, "trackPreference": "standard", "sourceLangMode": "tag", "untaggedSubtitleMode": "guess", "sourceLangLlmConfirm": false, "sourceLangLlmPrompt": "", "verifyTargetSubtitles": false, "verifyTargetScope": "monitored" },
  "activeJobs": [ /* job views */ ],
  "history": [ /* latest 50 job views */ ],
  "titles": [ /* title summaries with counts/poster */ ],
  "events": [ /* all retained webhook/activity events, newest first (up to 100) */ ]
}
```

`libraryScan.titleScans` lists active per-title rescans as
`[{ titleId, titleName, startedAt }]` and is always an array; `force` indicates whether
the background scan is a forced rescan of all files. `statusBar` mirrors the status bar
settings: `notificationSeconds` and `show` toggles (`jobs`, `scans`, `status`,
`webhooks`, `integrations`, `queue`, `notifications`) that let the UI hide those
categories in the bottom-right status bar.

Event objects (overview `events`, `state.events`) include `kind` (`webhook`,
`integration`, `queue`, `scan`, `notification`), `source`, `eventType`,
`summary`, `ok`, `error`, and optional `jobId`. Events may also include a string `variant`
(e.g. `info`) and a stored `target` object; the overview serialization exposes `variant`
when present and `target`: the resolved job target when `jobId` resolves, otherwise the
stored `event.target` when it has a string `href`. Overview `events` returns all retained
events (up to 100) so older events stay available in Queue History. Queue → History has an
`Arr events` category that groups every event whose `source` is `sonarr`, `radarr`, or
`bazarr` across all `kind`s (`webhook`, `integration`, `scan`, `notification`), with event
type options and counts derived from those Arr events.

Examples:

- `kind: "scan"`, `source: "library"`: `scan-started`, `scan-completed`,
  `scan-cancelled`, `title-scan-started`, `title-scan-completed`, `title-scan-failed`.
- `kind: "integration"`, `source: "sonarr"|"radarr"`: `monitor-sync` (summary
  `<Sonarr|Radarr> monitor sync — N newly monitored, M unmonitored, queued X translation(s)`),
  recorded once per sync when monitored flags changed or titles/files appeared; Bazarr
  `scan-disk` results also use integration events.
- `kind: "queue"`: in addition to job lifecycle events (`queued`, `started`, `done`,
  `failed`, `cancelled`, `skipped`, `requeued`, etc.), target verification emits
  `verify-verified`, `verify-mismatch`, `verify-ambiguous`, and `verify-unknown`
  (`summary` is the verification summary + job description; mismatch/ambiguous/unknown use
  `ok: false` with `error`; `jobId` + resolved target link to the episode file;
  `job.verification` carries per-track results).
- `kind: "notification"`: `file-updated` (summary `Media file updated: <basename>`, plus
  ` — previous target subtitle moved aside` when a target sidecar was moved;
  `target.href: "#/titles/<encoded id>"`), `no-subtitle-tracks` (summary
  `No subtitle tracks found to translate from — <title> — <episode>`;
  `variant: "info"`, `target.href: "#/titles/<encoded id>"`), `no-matching-source-track`
  (summary `App detected N subtitle track(s) but none match the current language profile
  — <title> — <episode>`; `variant: "info"`, `target.href: "#/titles/<encoded id>"`),
  and `language-profile-changed` after a changed profile save (summary `Language profile
  changed — use "Requeue items" on the Queue page to requeue work for the current library
  monitor mode and language profile.`; `variant: "info"`, `target.href: "#/queue"`).

Job view (`progress` plus metadata):

```json
{
  "id": "tr_48_abc123",
  "type": "translate",
  "state": "running",
  "titleId": "sonarr:305089",
  "titleName": "Re: ZERO, Starting Life in Another World",
  "kind": "series",
  "episodeLabel": "S03E04 - ...",
  "filePath": "/media/...mkv",
  "trackLabel": "English (embedded)",
  "manual": false,
  "progress": {
    "phase": "translating",
    "percent": 41,
    "done": 22621,
    "total": 55003,
    "message": "Translating 22621/55003 characters",
    "backendName": "Translation server gemma-4-26b",
    "updatedAt": "2026-12-14T23:00:00.000Z",
    "live": {
      "active": { "from": 142, "to": 142, "total": 1800, "count": 1, "source": "...", "stage": "translate", "lines": [{ "line": 142, "source": "...", "speaker": "Jinshi", "gender": "male" }] },
      "results": [{ "line": 141, "source": "...", "target": "..." }]
    }
  },
  "error": null,
  "reason": null,
  "sourceLanguage": {
    "trackId": "...", "trackLabel": "EN — embedded #2 .ass",
    "trackLanguage": { "code": "EN", "name": "English", "tag": "eng" },
    "mode": "guess", "detectionEnabled": true,
    "appDetected": { "code": "EN", "name": "English" },
    "llmAttempted": true, "llmDetected": { "code": "DE", "name": "German" }, "llmFailed": false,
    "detected": { "code": "DE", "name": "German", "by": "llm" },
    "sent": { "code": "DE", "name": "German", "by": "llm" }
  },
  "verification": null,
  "replaceMismatch": false,
  "replaceTarget": false,
  "createdAt": "...", "startedAt": "...", "finishedAt": null, "outputPath": null
}
```

For `type: "verify"` jobs, `verification` is an object with `status`
(`verified`/`mismatch`/`ambiguous`/`unknown`), `mode` (`app`/`llm`), `targetLang`,
`targetName`, `summary`, `checkedAt`, `signature`, `tracks` (each with `trackId`,
`trackLabel`, `source`, `fileName`, `statedLanguage`, `expected`, `appDetected`,
`llmAttempted`, `llmDetected`, `llmFailed`, `detected`, `detectedBy`, `disagreement`,
`status`, `error`), and `tokensUsed` when LLM mode ran. `sourceLanguage` appears on
completed/active translation jobs and drives the **Source track:** history line.
Optional `progress.step` distinguishes subtitle labels, voice matching, recognition and speaker checks. Active lines can include a named `listener`.

`progress.live` is `null` when no active line preview exists; `active.lines` lists the current request in order and `results` contains the entire last completed batch.

### Settings & title views

- Full title view includes `targetLang`, `seasons: [{ key, seasonNumber, label,
  hasContext, contextTargetLang, contextMatchesTarget }]`, per-season
  `contexts: { [seasonKey]: { profile, updatedAt, generatedAt, metadata } }`, and a
  compatibility `context` pointing at the first/default season record. `PUT /api/titles/:id/context`
  stamps the saved profile with the current `languageProfile.targetLang` when one is
  configured. Files include
  `path`, `relativePath`, `seasonNumber`, `episodeNumber`, `episodeLabel`, `exists`,
  `scanned`, `hasTargetSub`, `replacementTrackId` (source track suggested for explicit re-translation when `hasTargetSub` is true, otherwise `null`), `targetTracks`, selection fields, `targetVerification`
  (latest verification result when `verifyTargetSubtitles` is enabled, otherwise `null`),
  `tracks[]` (language/codec/title/dialogue/translatable/reason), `activeJobId` (active
  translation or verification job); `contextJobs` lists
  active context jobs (now carrying `seasonNumber`/`seasonLabel`) plus a compatibility
  `contextJob` and `filesNeedingTranslation` summary.
- Overview `activeJobs` and `history` translation job views include `seasonNumber`,
  `seasonLabel`, and `usedContext: { titleId, titleName, seasonNumber, seasonKey,
  seasonLabel, hasProfile, profileTargetLang, matchesTarget, link }` where `link` is the
  title-card URL with `?season=<seasonKey>` selecting that context tab. The queue page
  renders this as a **Used context:** link.
- Overview title summaries include `contextSeasons` (per-season `{ key, seasonNumber,
  label, hasContext, contextTargetLang, contextMatchesTarget }`), `contextReadyLabels`
  and `contextStaleLabels`; title cards render `Context ready: <seasons>` (and a warning
  for stale-target seasons) so readiness is shown per season.
- Settings snapshot includes all configurable values except secrets, with
  `metadata.availableProviders`, `arr.webhooks`, `languages` (full target list).

## Static files

`GET /` serves `src/web/index.html`; static `.html/.js/.css/.svg/.png/.ico/.woff2` files are
served from `src/web` with path traversal protection. There is no SSE/WebSocket endpoint;
the UI polls `/api/overview` every 1.5s while visible.

### Context address rules

The season profile accepts `addressRules` as an array of up to 200 entries, e.g.
`{"speaker":"Jinshi","listener":"Basen","form":"<supported-form>","relationship":"Trusted aide"}`.
Use unique original character names. Each direction is independent. Replace `<supported-form>` with the exact value saved by the editor for a supported target. Unknown names, self-references and contradictory choices for
the same direction are discarded. The optional relationship is limited to 200 characters.

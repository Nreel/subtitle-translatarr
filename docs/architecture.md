# Architecture

## Runtime overview

The app is one Node.js process. It runs an HTTP server that serves the static browser UI,
the JSON API, webhook endpoints, and static assets. Domain state is persisted in JSON files
inside `DATA_DIR` (default `/data` in Docker). ffmpeg/ffprobe are installed in the image for
subtitle stream probing/extraction and container muxing (though output is always sidecar).

```mermaid
flowchart LR
  Arr[Sonarr / Radarr / Bazarr] -->|webhooks| HTTP[HTTP server]
  App -->|API sync: startup / pull / periodic interval| Arr
  Browser[Browser UI] -->|JSON API / polling| HTTP
  HTTP --> App[App composition root]
  App --> Webhooks[WebhookService]
  App --> Library[Library]
  App --> Queue[Queue]
  App --> Pool[BackendPool]
  App --> Worker[Worker]
  Webhooks --> Library
  Webhooks --> Queue
  Library --> Queue
  Worker --> Queue
  Worker --> Pool
  Worker --> Loader[TrackLoader / ffmpeg]
  Worker --> Pipeline[Translation pipeline]
  Pipeline --> Client[OpenAIClient]
  Client --> Models[OpenAI-compatible backends]
  Queue --> State[(state.json)]
  App -. settings .-> Settings[(settings.json)]
```

## Composition and lifecycle

`src/core/app.js` (`App`) is the composition root. It also owns queue maintenance
(`clearQueue`, `requeueQueue`), scan orchestration/events (`scanUnscannedFiles`,
`refreshTitle` with active `titleScans`), settings-change reconciliation, and passes a
`recordEvent` hook into `Library` for `file-updated` notifications. It constructs:

- `SettingsStore` (`settings.json`): normalized settings (including `library.monitorMode`
  and `queue.autoContext`), secrets, auth credentials, backend list, Arr connections,
  metadata credentials.
- `StateStore` (`state.json`): titles, files (including persisted `monitored` flags),
  tracks, context profiles, durable queue, history (max 200), event feed (max 100), id
  sequence.
- `BackendPool`: ordered OpenAI-compatible backends, model discovery/health cache/failover.
- `Queue`: durable work queue for translation and context generation.
- `Worker`: single-concurrency job runner; resolves a healthy backend and calls the worker
  or one backend request at a time.
- `Library`: title/file metadata, track probing, target detection, track selection, queue
  creation/adaptation, context saving.
- `WebhookService`: validates and serially applies Sonarr/Radarr/Bazarr webhook actions.

Startup:

1. Load settings/state; seed first-run credentials, session secret, and per-source webhook
   tokens if missing.
2. Resolve ffmpeg/ffprobe (`FFMPEG_PATH` or PATH).
3. Clean up stale temp files left by a killed process (sidecar/embed/mux-probe temps,
   `DATA_DIR/cache` extraction temps, and settings/state atomic temp files).
4. Evaluate every known title against the current language profile (recompute target-sub
   detection, track selection, and queue adaptation).
5. Kick the worker.
6. If Sonarr/Radarr API connections are configured, run a startup library sync and start
   the periodic full-library sync timer on `arr.checkIntervalSeconds` (same interval as
   Arr availability probes; `0` disables both; sync runs single-flight, availability
   probes have jitter/backoff); otherwise schedule a background fast scan of unscanned
   files. The periodic sync is required for monitored-state-only changes and Season Pass
   because Sonarr/Radarr emit no webhook for them; it also pulls newly added titles/files
   and upstream deletions.

Shutdown (`SIGINT`/`SIGTERM`): aborts the active job and file scan, waits up to ~2 seconds
for already-accepted webhook events to finish, and persists state. Running jobs are left
as `running` in the state file; on next load `StateStore` converts them back to `queued`
with recovery metadata so the worker rechecks the last completed step before resuming or
redoing it. In-flight media writes are atomic (temp file + rename), so interruption cannot
leave a truncated output; unexplainable/empty target sidecars are quarantined and redone.

## Core modules

| Module | Responsibility |
| --- | --- |
| `src/core/config.js` | `SettingsStore`, defaults/normalization/migrations, `library.monitorMode` normalization (`normalizeLibrarySettings`), public settings snapshot, settings patches. |
| `src/core/state.js` | `StateStore`, default state, atomic persistence, restart requeue/cancel settling. |
| `src/core/auth.js` | scrypt password hashing/verification, HMAC session tokens, cookie parsing/serialization. |
| `src/core/queue.js` | Job model, enqueue/dedupe/replace, waiting/start/requeue/cancel/remove/finish, `clearAll`, progress and live preview view. |
| `src/core/backends.js` | OpenAI-compatible backend schema (`normalizeBackends`, per-backend context settings), probing, health cache/cooldown, priority failover, `buildClient`. |
| `src/core/openai-compatible.js` | OpenAI-compatible chat client core: request/retry/streaming-off chat, editable system-prompt templates, number-keyed JSON translation protocol, guards, context modes, batching limits, context generation, sampling/thinking/extra JSON. |
| `src/core/openai.js` | Base URL normalization and `OpenAIClient` specialization over `OpenAICompatibleClient` (direct base path, Bearer key, sequential requests). |
| `src/core/model-presets.js` | Model-specific sampling presets (Gemma 4) and task defaults; public serialized preset list for the browser. |
| `src/core/worker.js` | Single-job execution loop, [bounded audio groups](queue-and-backends.md#automatic-audio-groups), backend failover/requeue, context/translation job execution, live progress relay, Bazarr scan trigger. |
| `src/core/audio-speakers.js`, `src/core/audio-service.js` and [`inference-server/`](inference-server.md) | Extract one audio stream, group voices on an optional external pyannote host, and align turns to cues. No Python dependency in the Node image. |
| `src/core/transcription.js` | Select safe cue windows, submit speech tasks and validate and cache timed transcripts independently of voice matching. |
| `src/core/speakers.js` | Match explicit speaker labels, validate model assignments and key a job's map to its track, dialogue and cast. |
| Language-specific agreement module | Detect common first-person gender mismatches for a targeted correction before serialization. |
| `src/core/inspection.js` | Authenticated track inspection, validated cached cue evidence and offline first request capture using shared translation limits. |
| `src/core/pipeline.js` | Track translation pipeline: batching, context assembly, client calls, glossary validation/retry, live line events, output writing/muxing. |
| `src/core/batch.js` | Generic `chunkUnits`, `mapLimit` concurrency helper, byte length (shared pipeline utilities). |
| `src/core/library.js` | Title/file upsert, monitored eligibility helpers (`isTitleMonitored`, `isFileMonitored`), fast probing/scanning, sidecar detection, track selection, `evaluateTitle` queue adaptation (automatic translation eligibility follows monitor mode; unmonitored automatic jobs pruned while `manual`/`userQueued` jobs are protected; same-path media update stale-sidecar backup), manual queue actions (`queueMissingTranslations` marking `userQueued`), context saving. |
| `src/core/tracks.js` | ffprobe/subtitle track probing, sidecar discovery, ASS dialogue detection, subtitle extraction/preview. |
| `src/core/ffmpeg.js` | ffmpeg/ffprobe discovery/execution, subtitle probe/extract/mux helpers, stream probes. |
| `src/core/subtitle/*` | Neutral subtitle model: parsers/serializers for SRT/ASS/VTT, time formatting/parsing, character counting. |
| `src/core/lang.js` | Language tag/code mapping (core + extended target list), language detection heuristics, ISO-3 tags, filename codes, display names. |
| `src/core/language-profile.js` | Target/source priority normalization and key comparison. |
| `src/core/context.js` | Context profile schema/limits, normalization, prompt formatting, context window neighbor lines, scene grouping, glossary validation/correction notes, profile stats. |
| `src/core/metadata.js` | Metadata provider registry (AniList, Jikan, TMDB, TVmaze, OMDb), search/fetch/merge, favorites/character normalization, lightweight availability probes (`probeMetadataProvider`). |
| `src/core/arr.js` | Webhook normalization for Sonarr/Radarr/Bazarr, path mappings (`mapArrPath`), event-to-action conversion. |
| `src/core/arr-sync.js` | Sonarr/Radarr v3 API client: title/file metadata fetch with per-series episode/file calls, lightweight `testArrConnection` (`/api/v3/system/status`). |
| `src/core/availability.js` | Shared background availability monitor for metadata providers and Arr connections: single-flight, sequential probes, interval clamp, jitter, failure backoff, manual Test cooldown. |
| `src/core/webhooks.js` | Webhook token verification, serialized action application, event recording. |
| `src/core/bazarr.js` | Bazarr API connection test and `scan-disk` request after writing a subtitle. |
| `src/core/scan.js` | Scan service/loadTrack interface for subtitle preview/track loading cache. |
| `src/core/naming.js` | Sidecar naming detection and output sidecar path generation. |
| `src/core/views.js` | Read-model builders for settings view, overview (worker/backends/queue/titles/events), title detail. |
| `src/core/util.js` | Shared helpers: path normalization, error text, cancellation, metadata compaction, backend-unavailable error detection, logger helpers. |

## Server and browser UI

`src/server/index.js` creates the HTTP server, enforces security headers (CSP,
`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`), parses JSON bodies up to
2 MiB, handles login rate limiting, session-cookie authentication, API routes, webhook
routes, and static file serving from `src/web`.

The web UI (`src/web/`) is plain HTML/CSS/ES modules with no bundler:

- `js/main.js` — bootstrap, login/logout, hash router, header/banner/status-bar updates,
  1.5s overview polling, title-detail polling.
- `js/store.js` — shared mutable client state (auth, overview, active view, settings draft).
- `js/api.js` — fetch wrapper with JSON/error handling and 401 handler.
- `js/dom.js` — DOM helpers, progress bar/live preview builder, badges, toasts, clipboard.
- `js/views/` — page renderers: titles list, title detail/files/context, queue, settings
  sections (language profile, backends, queue, metadata, connections, account).
- `css/` — base tokens/layout/forms/badges, titles, title detail, queue, settings,
  responsive breakpoints.

The browser polls `GET /api/overview` every 1.5 seconds while visible; no WebSocket/SSE
channel is used. Active job cards update in place from the overview data (including live
translation previews). The client reports request indices after splitting. The pipeline
maps them to source line numbers. The worker keeps one active request and the last
completed batch, so a request can finish between polls without building a preview backlog.

## Persistence model

### `settings.json`

Contains normalized settings (see [Configuration](configuration.md)), including
`library: { monitorMode }` (`monitored` default, `all`, `none`), stored backend API keys,
Arr API keys, metadata provider credentials, scrypt password hash/salt, and the random
session signing secret. Secrets are never included in the public settings snapshot; only
`hasApiKey` flags and separate webhook URLs/tokens are returned to the UI.

`SettingsStore.write()` writes to a temp file, best-effort `chmod 0600`, and atomically
renames over `settings.json`.

### `state.json`

Top-level shape:

```json
{
  "version": 1,
  "seq": 1,
  "titles": {},
  "queue": [],
  "history": [],
  "events": []
}
```

- Titles are keyed by `sourceId` (`sonarr:<tvdbId|id>`, `radarr:<tmdbId|id>`) and contain
  metadata, `monitored` (`boolean | null`), per-season `contexts: { [seasonKey]: { profile,
  updatedAt, generatedAt, metadata } }` (`"1"`, `"2"`, `"0"` for specials, `"default"`
  for movies/unseasoned files; legacy `context` migrates on load; profile `targetLang`
  records the language it was written for), and `files` keyed by a path-derived id.
  Series files missing `seasonNumber` infer it from `relativePath`/`path` on load and
  import. Each file has `path`, `arrPath`, `relativePath`, `monitored`, `exists`,
  `scanned`, `tracks`, `hasTargetSub`, selection fields, timestamps/error; boolean
  `monitored` updates from metadata and is preserved when omitted.
- Tracks contain kind (`embedded`/`sidecar`/`image`/`unsupported`), source, codec/format,
  language `{ code, tag, origin }`, title, dialogue hint, translatable flag/reason.
- `queue` holds active jobs (`queued`/`running` with cancel flags, `progress`, and
  `manual`/`userQueued` provenance flags); history holds completed/cancelled/skipped/failed
  jobs up to 200. Automatic translation queueing follows `library.monitorMode` (there is
  no `queue.autoTranslate`); `queue.autoContext` remains a separate setting respecting
  monitor eligibility.
- `events` records recent webhook, integration, queue-change, scan, and notification
  summaries (up to 100): kind (`webhook`, `integration`, `queue`, `scan`, `notification`),
  source, event type, summary/outcome, ok/error, optional job id, and optional `variant`
  (string) and `target` (plain object, e.g. `{ href }`) fields. Overview serialization
  includes `variant` when present and exposes `target` from the resolved job or stored
  event target with a string href.
- Writes are atomic temp + rename.

## Security model

- Single-user credentials are created on first load from `AUTH_USERNAME`/`AUTH_PASSWORD`
  (default `admin`/`admin`); later env changes do not overwrite stored credentials.
- Passwords are hashed with `crypto.scrypt` (random 16-byte salt, 64-byte key); comparison
  uses timing-safe equality.
- Session cookies (`st_session`) contain a base64url JSON payload and HMAC-SHA256 signature
  using a random per-install secret (`sessionSecret`), valid for 30 days. Cookies are
  `HttpOnly; SameSite=Lax`; `COOKIE_SECURE=1` (or TLS socket) adds `Secure`.
- Login attempts are rate-limited per remote address (10 attempts / 5 minutes).
- Webhook endpoints are token-authenticated with timing-safe comparison; tokens are
  generated per source and can be regenerated in Settings → Connections.
- API keys/session secret/webhook tokens are stored in `settings.json`; protect the data
  directory and never bake secrets into images/compose files committed to git.
- All API routes except `/api/health`, `/api/login`, `/api/logout` require a session
  cookie. Webhooks use their own per-source token instead of the cookie.
- The UI's CSP only allows same-origin scripts/styles/connections; images allow
  self/data/HTTP(S) (for posters).

## Error and recovery behavior

- Unreachable/unavailable backends cause `Worker` to mark the job waiting in the queue,
  persist state, and schedule a retry timer; jobs are not failed.
- Backend failures during a job (`markFailure`) put the backend into cooldown and requeue
  the job for another backend/next check.
- Job-level translation failures (other than backend unavailability/cancellation) finish
  the job as `failed` with an error message in queue/history. Content/response errors
  from a reachable backend (for example an unusable or empty context draft, or guard
  failures) are job failures; they do not mark the backend unavailable or requeue the job
  as a backend outage.
- History/status and logs report warnings (e.g. glossary terms not preserved, Bazarr
  scan-disk failures); Bazarr scan-disk failures never fail translation jobs.
- Stale temp files are removed at startup; interrupted jobs are requeued on load.

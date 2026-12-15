# Queue and backends

## Job model

A job (`src/core/queue.js`) is one of two types:

- `translate` — translates one file's selected source track to a target-language sidecar.
- `context` — generates the per-season context/glossary profile from metadata + subtitle
  samples from that season's files (movies/unseasoned titles use `seasonNumber: null` /
  `seasonLabel: "Movie"` or `"Title"`, keyed as `default`). Series files without an
  explicit `seasonNumber` are matched by `relativePath`/`path`. Automatic context jobs
  are queued only for seasons that need translation and lack a profile for the current
  target language; enabling auto context or changing the target language sweeps all
  titles/seasons, and startup reconciles them as well.

Fields include `id`, `type`, `titleId`, `titleName`, `kind`, `filePath` (translate),
`episodeLabel`, `seasonNumber`/`seasonLabel` (both context and translation jobs; translation
jobs use the resolved file season so the queue can link to that season's context),
`trackId`/`trackLabel`, `manual`, `state`, `progress`, `error`, `reason`, `outputPath`,
cancel flags, and timestamps.

States:

- `queued` — waiting for worker/backend; progress phase may be `queued` or `waiting`.
- `running` — a backend is executing the job (only one LLM job at a time).
- `done`, `failed`, `cancelled`, `skipped` — terminal; moved into history (max 200).

Scheduling rules:

- LLM work is strictly serialized: `Worker.pump()` concurrency limit = 1; `client.sequential`
  true; one model request at a time (settings concurrency is fixed at 1).
- A queued `context` job blocks translation jobs for the same title (`pickNext` checks
  active context via `hasActiveContext`), so context is generated before translation.
- Only one active translate job per file path; manual selection can supersede a running
  auto job (old job canceled/skipped and replacement queued); duplicate enqueues dedupe.
- At most one active context job per title and season (different seasons queue separately).

### When settings changes take effect

- A **currently running job** finishes with the backend/client and settings it started
  with; settings are not hot-swapped mid-request.
- The **next job picked from the queue** — including jobs that were already queued or
  waiting while a backend was offline, not only newly added jobs — resolves the current
  settings when it starts. Saving backend/context settings invalidates the backend health
  cache and immediately kicks the worker so queued work can pick up the new configuration.
- Translation output format, sampling/context mode, max lines, backend order/model/presets,
  and per-backend context sampling all take effect on that next job start.

### Durable state and restarts

- Active queue, history, titles, and events are persisted in `state.json` with atomic
  temp-file writes.
- On load, a job left `running` is converted back to `queued` (`Queued after server
  restart`) and re-run by the worker; cancel-requested jobs interrupted before settling are
  moved to history as `cancelled`/`skipped` instead of requeuing.
- Before redoing an interrupted job, the worker rechecks the last completed step: stale
  media/extraction temp files are removed, changed media is reprobed, a valid committed
  sidecar or context finishes the job as `done`, and an empty/unreadable target sidecar is
  quarantined as `*.suspect-*.bak` so the translation is redone cleanly. Status bar rows
  show `Recovering` / `Redoing` / `Recovered` recovery states after an unexpected restart.
- Extraction temps live under `DATA_DIR/cache`; stale sidecar, embed, mux-probe, cache, and
  atomic state/settings temp files are cleaned at startup and before output writes.
- Webhook, integration, and queue-change events (`state.events`, up to 100) are listed in
  Queue → History with time, source, event type, what happened, and result; new events also
  appear as transient status-bar notifications. Notifications are queued when more than
  three are active and shown with a shrinking countdown bar and remaining seconds for
  `statusBar.notificationSeconds` (Settings → Status bar, 1–300 s, default 10 s). Bursts do
  not drop notifications, recent events on initial load within that window are shown, and
  UI action/error notifications mirror into the status bar too; persistent progress rows
  (job, scan, recovery, waiting/queued/idle) remain until their state changes. Queue changes
  cover queued, started, requeued, updated, cancelling, done, failed, cancelled, skipped, and
  warning entries (translation warnings, quarantined suspicious sidecars, recovery failures).
  Done events and completed job details include translation warnings, and outbound Bazarr
  `scan-disk` results appear as `kind: "integration"` events. History filters narrow the
  view by category (`All history`, `All events`, `Webhooks`, `Integrations`, `Queue events`,
  `Errors`, `Translation jobs`, `Context jobs`) and by the selected category's event type
  or job status; `Errors` shows failed/error events and failed jobs, and options include
  counts.
- Active job cards, completed/failed job rows, queue event rows tied to a job, and status
  bar rows with a job target are clickable (or Enter/Space when focused). They open the
  title card at the job target: translation jobs (including failed/active ones) scroll to
  and highlight the specific episode file card; context/glossary jobs (including failed/
  active ones) select the job's season and scroll to its glossary/context panel. Overview
  jobs and events expose this as `target: { titleId, type, seasonKey, fileId, filePath,
  href }`; deleted titles have no target.
- `progress.live` is cleared when a job finishes; active progress is persisted with
  debounced writes (700ms).

## Waiting for backends

`BackendPool` (`src/core/backends.js`) resolves the first healthy enabled backend in
priority order:

- Probes `GET <baseUrl>/models` with an 8s timeout; selects the configured model or first
  chat model.
- Health cache TTL default **10 s**; failed backend cooldown default **15 s**; any backend
  config change changes its fingerprint and invalidates cached state.
- Runtime failures (`markFailure`) start cooldown and requeue the current job; the worker
  then tries other backends/returns to waiting.
- When no backend is available, `Worker` marks queued jobs waiting (not failed), records
  `workerState.lastError`, persists state, and schedules `scheduleRetry()`.

### Backend online check interval

Setting: **Settings → Queue → Backend online check interval (seconds)**,
`queue.backendCheckSeconds`:

- Default **10 seconds**, allowed 5–300 seconds; legacy `queue.retrySeconds` migrates on
  load.
- While jobs are waiting, the timer invalidates pool health and re-runs resolution at this
  interval. New jobs trigger an immediate attempt when queued.
- While idle, enabled backends are also probed sequentially on this interval (single-flight
  per backend, 8 s timeout) so the header backend pill and bottom status bar reflect live
  availability even with no queued work. Disabled backends are skipped and config changes
  reset cached health and reschedule checks.
- `overview.worker.nextRetryAt` exposes the next check timestamp; the UI waiting banner
  displays it, and waiting job messages include `checking again every Ns`. While waiting,
  the header backend pill and bottom status bar switch to an orange warning state and
  show a per-second recheck countdown (for example `No backend — rechecking in 8s`, or
  bottom bar `Scanning for backend in 8s`). This applies both when queued jobs wait and
  while idle when no enabled backend is healthy.

## Backend configuration and model settings

See [Configuration](configuration.md#backends) for full field reference. Key behavior:

- Translation jobs use the backend's top-level sampling fields
  (`temperature`, `topP`, `topK`, `presencePenalty`, `frequencyPenalty`, `seed`,
  `extraJson`, `reasoning`, `maxLines`, `contextTokens`, `contextMode`, `historyLines`).
- Context/glossary jobs use per-backend `contextSettings` when present, otherwise the
  global settings `context` object; other fields (model, context mode, context tokens,
  max lines, base URL) still come from the backend.
- Backends are tried in list order; **Test** probes reachability/model list and fills the
  model datalist. Backend API keys are redacted from snapshots (`hasApiKey`).
- Model presets (Gemma 4) and task presets are exposed in the Translation and Context /
  glossary tabs; presets update sampling fields and clear penalties/seed/extra JSON;
  thinking selection is preserved.

## Progress and live monitoring

Job progress (`job.progress`) fields:

- `phase` (`queued`, `waiting`, `starting`, `preparing`, `metadata`, `model`, `working`,
  `translating`, `writing subtitle files`, `cancelling`, `done`, `failed`, `skipped`,
  `cancelled`, etc.)
- `percent` 0–100 where known, `done`/`total` (source characters for translation context),
  `message`, `backendName`, `updatedAt`
- `live` — for active translations:

```json
{
  "active": {
    "from": 142,
    "to": 153,
    "total": 1800,
    "count": 12,
    "source": "You promised you would take back the government office!"
  },
  "results": [
    { "line": 141, "source": "We finally made it here.", "target": "Мы наконец-то добрались сюда." }
  ]
}
```

- `active` is the in-flight batch range and its first source line; `results` keeps the last
  4 line results in state (the overview view returns the latest 3; UI renders the latest 2
  plus current batch). Strings are truncated to 400 chars.
- Queue page and title progress cards render current batch range/source and recent
  source → translated results via `buildProgress` (`src/web/js/dom.js`).
- Translation queue items show **Used context: `<title>` — `<season>`** (or
  `Used context: none` when that season has no profile yet) as a link to
  `#/titles/<titleId>?season=<seasonKey>`, which opens the title card with that season's
  Context & glossary tab selected.
- Context jobs have progress/phase messages but no live line translation preview.

Overview (`GET /api/overview`) polling every 1.5s drives:
- active job cards with in-place progress/live updates;
- queue badge, header backend status, waiting banner with next check time;
- activity bar (bottom-right) up to 4 rows: active jobs/scan, state, subtask/phase, model,
  progress, elapsed time, cancel controls;
- title detail active job progress and context job progress.

## Bulk queueing all missing translations

- **Queue page → Queue missing translations** queues translations for every scanned file
  across all titles that is missing a target-language subtitle and has a usable source
  track.
- **Each title card → Queue missing (N)** queues the same for that title only (button
  disabled when no scanned file is queueable; tooltip explains unscanned/no-source cases).
- **Title detail → Files / episodes list**: each eligible file has a **Select** checkbox;
  the files toolbar has **Select all missing** and **Queue selected (N)**. Selected files
  are queued using their currently chosen track (the language-profile auto-selected track
  unless a radio track was manually chosen), via `POST /api/titles/:id/queue`.
- Both call `POST /api/queue/missing` (optionally `{ "titleId": "sonarr:101" }`). Response
  summary:
  `{ ok, titles, files, queued, updated, alreadyQueued, alreadyTarget, unscanned,
  noSourceTrack, missing }`.
- Unscanned files are skipped (run **Scan all files** / **Rescan title** first); existing
  jobs are deduped or updated; manual queue/selection is respected. Toasts report queued,
  already-queued, already-target, unscanned, no-source and missing counts.
- Bulk queueing only creates translation jobs; automatic context generation still follows
  your queue settings (use **Generate context** or enable auto context on events/titles).

## Dynamic queue management

Arr/Bazarr updates actively trim/adapt the queue:

- Bazarr target-subtitle arrival → prune waiting translation job for that file; cancel
  running translation (abort; no output); prune automatic context job if no files need
  translation.
- Sonarr/Radarr title delete → remove all title jobs (translation + context); file delete
  → remove file jobs; rename → remove old-path jobs and queue/retain based on new path.
- Arr API sync deletion → remove titles missing upstream and their queued jobs.
- Track selection changes/file missing/manual context edit → adapt/remove affected jobs.
- Worker also double-checks target sidecars before starting and after writing; target
  subtitles appearing mid-run cause the job to be skipped rather than duplicate output.

See [Arr integrations](integrations.md#dynamic-queue-reconciliation) for the event table.

## Failure handling summary

| Situation | Result |
| --- | --- |
| Backend unreachable at resolve | Job stays queued/waiting; retry timer; no history failure. |
| Backend fails mid-job (retryable/unavailable) | Backend cooldown; job requeued with reason; worker tries again/waits. |
| Job-level translation/context error | Job finishes `failed` with message; history preserves error. |
| User cancel | Queued job removed to history `cancelled`; running job aborted and settled. |
| Pruned by Arr/Bazarr | Job moved to history `skipped` with reason; running aborted. |
| Restart during running job | Persisted; next load requeues as `queued`, rechecks committed output/context and temp/sidecar integrity, then finishes or redoes the job; status bar shows the recovery state. |
| Cancelled during extraction/write | Temp files are cleaned; a committed output/context is verified and finished properly, otherwise the job settles `cancelled` with no partial target. |
| Bazarr scan-disk request fails | Recorded as a failed `bazarr` `scan-disk` integration event and logged; translation still succeeds. |

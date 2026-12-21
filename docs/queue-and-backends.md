# Queue and backends

## Job model

A job (`src/core/queue.js`) is one of three types:

- `translate` — translates one file's selected source track to a target-language sidecar.
  Completed translation jobs store `sourceLanguage` provenance (picked track/label, track
  language/tag, app detection, LLM detection/fallback, and final `sent` language + `by`:
  `app`, `llm`, or `track-tag`) shown as a **Source track:** line in history. A mismatch
  repair job sets `replaceMismatch: true` and optional `sourceLangOverride` so the
  detected language of a mislabeled target track can be used as the translation source.
- `context` — generates the per-season context/glossary profile from metadata + subtitle
  samples from that season's files (movies/unseasoned titles use `seasonNumber: null` /
  `seasonLabel: "Movie"` or `"Title"`, keyed as `default`). Series files without an
  explicit `seasonNumber` are matched by `relativePath`/`path`. Automatic context jobs
  are queued only for seasons that need translation, have eligible files under the
  library monitor mode, and lack a profile for the current target language; enabling auto
  context or changing the target language sweeps all titles/seasons, and startup
  reconciles them as well.
- `verify` — language-check job for existing target-language subtitle tracks of one file
  (see [Target subtitle language verification](translation-pipeline.md#13-target-subtitle-language-verification)).
  Off by default (`languageProfile.verifyTargetSubtitles`); eligible files follow
  `languageProfile.verifyTargetScope` (`monitored` default: Sonarr/Radarr monitored
  flags, missing counts as monitored; `all`: every scanned file including unmonitored).
  App-level detection runs
  without a backend; when `sourceLangLlmConfirm` is enabled the job resolves a backend,
  sends one language request per target track, and cross-checks against app detection.
  Results are stored on the file as `targetVerification` and on the job as `verification`
  (`status` verified/mismatch/ambiguous/unknown, `mode`, `targetLang`, `summary`, per-track
  `appDetected`/`llmDetected`/`detectedBy`). At most one active verify job exists per
  file; it is queued when verification is enabled during scans, webhooks, Bazarr target
  arrival/rescans, Arr sync, startup reconciliation, translation completion/recovery, and
  target/profile/media/track changes, and pruned when disabled or no target subtitle
  remains.

Fields include `id`, `type`, `titleId`, `titleName`, `kind`, `filePath` (translate/verify),
`episodeLabel`, `seasonNumber`/`seasonLabel` (both context and translation jobs; translation
jobs use the resolved file season so the queue can link to that season's context),
`trackId`/`trackLabel`, `manual`, `userQueued` (manual bulk queueing from **Queue missing
translations** / **Queue missing** / **Queue selected**), `replaceTarget` (explicit
per-file **Re-translate** of a file that already has a target subtitle), `state`,
`progress`, `error`, `reason`, `outputPath`, cancel flags, and timestamps.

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
- Automatic translation queueing has no separate setting; it follows
  `library.monitorMode` (`monitored`/`all` queue eligible items, `none` is manual-only).
  **Auto context** (`queue.autoContext`) remains its own toggle and still respects
  monitor-mode eligibility. Manual bulk jobs are marked `userQueued` and are protected
  from monitor-mode pruning until cancelled, a target subtitle appears, or the
  file/title is deleted.

### Automatic audio groups

Enabling either audio option activates grouping. A single episode starts
without waiting for another download. At the start of a group the worker
takes up to four eligible translations in queue order. All use the app's one
audio connection and current language profile. The cap bounds both the wait
before translation and the number of transcripts held for later use.

For episodes A and B with both options enabled, the usual order is
voice matching A, voice matching B, transcription A,
transcription B, translation A, translation B. Each audio step checks its
own cache before contacting Inference Server. Cached episodes count toward the four
places, but only missing results need model requests. Calls are sequential.
Season context can still run before translation, and a blocked episode can
yield to another ready member. Verification retains its place in queue order.

New arrivals wait for the next group. That includes arrivals while the
current group waits for a translation backend. A removed or failed job
leaves the group. An audio job waiting to retry moves behind existing work
and becomes eligible again after its delay. Text fallback stays in the group.
The worker checks the selected track between passes and checks saved media
fingerprints before using the results. After a restart it rebuilds groups from
the saved jobs, checks for completed output and reuses valid cached audio.
Follow each episode in **Queue → Active jobs**. With [managed standby](inference-server.md#speech-groups)
the worker can reserve one group for voices and speech even for a single
episode. Each stage checks its own cache before contacting the service. The
worker records the group ID, job ID and service address hash before upload.
After restart it requests cleanup using current credentials at the same
address. Release runs before unrelated work, including when the last stage
is cached or the episode disappears. Watch recovery on the dashboard.
Explicit busy and recovery replies keep translation waiting. The worker
retries at the backend check interval. After 150 seconds without confirmation
from an unreachable service, or on a changed address after failure, it logs
the uncertainty and resumes on the next check.
Confirm that the old service recovered before using its GPU for other work.

### When settings changes take effect

- Running requests keep their original backend. Changing the target language
  stops running work and withdraws queued replacement and mismatch repair requests.
  Review the new language and queue again. A previous request to back up a subtitle
  cannot authorize replacing a different language. Track selection and monitoring
  changes can also stop work that is no longer eligible.
- The **next job picked from the queue** — including jobs that were already queued or
  waiting while a backend was offline, not only newly added jobs — resolves the current
  settings when it starts. Saving backend/context settings invalidates the backend health
  cache and immediately kicks the worker so queued work can pick up the new configuration.
- Translation output format, sampling/context mode, max lines, backend order/model/presets,
  and per-backend context sampling all take effect on that next job start.

### Durable state and restarts

A target that was already on disk cannot prove an interrupted re-translation
or mismatch repair succeeded. Both operations bypass normal completed-output
recovery. Repairs recheck the saved verification signature. A changed signature
stops the repair and requests another check when verification is enabled.
An edit during verification can trigger one retry. Repeated edits stop that
check. Cancelled and pruned jobs discard live lines and temporary speaker and
voice maps when moved into history, including after restart.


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
- Webhook, integration, and queue-change events (`state.events`, up to 100 retained) are
  listed in Queue → History with time, source, event type, what happened, and result;
  `overview.events` returns all retained events (up to 100), so older Arr events remain
  visible in history. New events also appear as transient status-bar notifications.
  Notifications are queued when more than
  three are active and shown with a shrinking countdown bar and remaining seconds for
  `statusBar.notificationSeconds` (Settings → Status bar, 1–300 s, default 10 s). Bursts do
  not drop notifications, recent events on initial load within that window are shown, and
  UI action/error notifications mirror into the status bar too; persistent progress rows
  (job, scan, recovery, waiting/queued/idle) remain until their state changes. Queue changes
  cover queued, started, requeued, updated, cancelling, done, failed, cancelled, skipped, and
  warning entries (translation warnings, quarantined suspicious sidecars, recovery failures).
  Optional LLM source-language confirmation also reports its lifecycle through queue events:
  `language-confirm-started`, `language-confirm-done` (confirmed language + track tag), and
  `language-confirm-failed` (`ok: false` with `error`; either fallback to the app guess or a
  failed request). While running, the active job progress shows phase `language` and the
  confirmation message; successful events appear green/`Language` in the status bar, failed
  events appear red/`Language` and are included in History → Errors. Target-subtitle
  verification jobs report `verify-verified`, `verify-mismatch`, `verify-ambiguous`, and
  `verify-unknown` queue events (non-verified events use `ok: false`/`error` and appear in
  History → Errors and red in the status bar as a `Language check` row; verified is green).
  While running, progress uses phase `verifying` with target track and detection mode.
  Done events and completed job details include translation warnings and the verification
  badge/summary; an unusable LLM confirmation adds a fallback warning to the completed
  job, and outbound Bazarr `scan-disk` results appear as `kind: "integration"` events.
  Library scan events use `kind: "scan"` and notifications (such as `file-updated` and
  `language-profile-changed`) use `kind: "notification"`; events may carry optional
  `variant` and `target: { href }` fields for clickable status-bar/event links. History
  filters narrow the view by category (`All history`, `All events`, `Arr events`,
  `Webhooks`, `Integrations`, `Queue events`, `Disk scans`, `Notifications`, `Errors`,
  `Translation jobs`, `Context jobs`, `Language check jobs`) and by the selected category's
  event type or job status; `Errors` shows failed/error events and failed jobs, and options
  include counts.
  `Arr events` groups every event whose `source` is `sonarr`, `radarr`, or `bazarr`
  regardless of `kind` (`webhook`, `integration` such as `monitor-sync` / `scan-disk`,
  `scan`, `notification`) and its event type options/counts cover those Arr events;
  queue, library, and app events are excluded. The **What happened** cell in event rows is
  selectable text with its own **Copy** button; clicking or dragging inside that cell
  never follows the row link, so messages can be copied without being redirected (clicking
  other parts of a linked row still opens the title card).
- Active job cards, completed/failed job rows, queue event rows tied to a job, and status
  bar rows with a job target are clickable (or Enter/Space when focused). They open the
  title card at the job target: translation and verification jobs (including failed/active
  ones) scroll to and highlight the specific episode file card; context/glossary jobs
  (including failed/active ones) select the job's season and scroll to its glossary/context
  panel. Overview jobs and events expose this as `target: { titleId, type, seasonKey, fileId,
  filePath, href }`; deleted titles have no target.
- `progress.live` is cleared when a job finishes; active progress is persisted with
  debounced writes (700ms).

### Status bar visibility

Settings → Status bar provides category checkboxes (`statusBar.show`, all `true` by
default) that hide matching rows in the bottom-right status bar without changing
underlying jobs/events:

| Key | Checkbox | Hides |
| --- | --- | --- |
| `jobs` | Active job & recovery progress | Active/running job rows and recovery rows. |
| `scans` | Disk scans | Background scan and per-title rescan progress rows. |
| `status` | Waiting / queued / idle status | Persistent waiting/queued/idle and backend-retry status rows. |
| `webhooks` | Webhook events | Transient webhook acceptance/processing notifications (including Arr events with missing/`unknown` kind, which fall back to `webhooks`). |
| `integrations` | Integration events | Transient integration notifications (e.g. Sonarr/Radarr `monitor-sync`, Bazarr `scan-disk`). |
| `queue` | Queue events | Transient queue-change notifications (`queued`, `done`, pruned, etc.). |
| `notifications` | App notifications | App/library notifications (`file-updated`, `language-profile-changed`, UI action/error). |

Missing or invalid toggle values load as `true`; existing settings files migrate with all
categories enabled. `statusBar.notificationSeconds` still controls how long transient
rows remain visible when their category is enabled. Overview exposes the same settings in
`overview.statusBar`.

Sonarr, Radarr, and Bazarr events all appear as transient status-bar rows with their
source label and event type (`Source · eventType`), subject to the category toggles above:
`webhook` maps to `webhooks`, `integration` to `integrations`, `scan` to `scans`,
`notification` to `notifications`, and missing/`unknown` kind on an Arr source falls back
to `webhooks` rather than `queue`. Bursts are queued (up to three active rows, the rest
pending) without dropping Arr events.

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

Setting: **Settings → Backends → Backend online check interval (seconds)**,
`queue.backendCheckSeconds` (the settings key remains under `queue`):

- Default **60 seconds**, allowed 5–300 seconds; legacy `queue.retrySeconds` migrates on
  load (clamped 5–300, fallback 60).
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
    "to": 142,
    "total": 1800,
    "count": 1,
    "stage": "translate",
    "lines": [{ "line": 142, "source": "You promised you would take back the government office!", "speaker": "", "gender": "" }],
    "source": "You promised you would take back the government office!"
  },
  "results": [
    { "line": 141, "source": "We finally made it here.", "target": "<translated text>" }
  ]
}
```

- `active.lines` contains every source line in the current model request with its original number and available speaker and gender hints. `source` retains the first line for older clients. `stage` distinguishes translation, retry, glossary and agreement requests.
- Queue and title cards show the full request in order and all source/target pairs in the last completed batch. A new completed batch replaces the previous results. The default maximum is eight lines.
- Translation queue items show **Used context: `<title>` — `<season>`** (or
  `Used context: none` when that season has no profile yet) as a link to
  `#/titles/<titleId>?season=<seasonKey>`, which opens the title card with that season's
  Context & glossary tab selected.
- Context jobs have progress/phase messages but no live line translation preview.

Overview (`GET /api/overview`) polling every 1.5s drives:
- active job cards with in-place progress/live updates;
- queue badge, header backend status, waiting banner with next check time;
- activity bar (bottom-right) up to 4 rows: active jobs/scan, state, subtask/phase, model,
  progress, elapsed time, cancel controls, filtered by the `statusBar.show` category
  toggles;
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
  noSourceTrack, missing, unmonitored }`.
- Unscanned files are skipped (run **Scan all files** / **Rescan title** first); existing
  jobs are deduped or updated; manual queue/selection is respected. These manual bulk
  actions ignore the library monitor mode (including in `none` mode) and mark their jobs
  `userQueued`, so they are protected from monitor-mode pruning until cancelled, a target
  subtitle appears, or the file/title is deleted. They report `unmonitored: 0`;
  monitored-only passes (used by **Requeue items**) skip ineligible files and count them
  under `unmonitored`. Toasts report queued, already-queued, already-target, unscanned,
  no-source and missing counts.
- Bulk queueing only creates translation jobs; automatic context generation still follows
  the **Auto context** setting (use **Generate context** or enable Auto context on
  events/titles), limited to files eligible under the monitor mode.

### Re-translating a file with a target subtitle

- An episode card whose file already has a target subtitle shows **Re-translate** instead
  of **Queue translation**. A usable source track is preselected (the file's
  `replacementTrackId` when no explicit selection exists).
- Clicking it posts `{ trackId, replaceTarget: true }` to
  `POST /api/titles/:id/files/:fileId/translate`; the job is persisted with
  `replaceTarget: true` and is kept alive while queued/running (target-present
  reconciliation does not prune it). When it runs, old target sidecars are moved to
  `.replaced-<timestamp>[-n].bak` backups (never overwritten), the new sidecar is canonical,
  and embedded target tracks are untouched.
- Bulk queueing (**Select all missing** / **Queue selected**) still skips target-present
  files; only the explicit per-file action replaces an existing target subtitle.

### Queueing target-language mismatches

- **Queue page → Queue language mismatches** queues translations for scanned files whose
  current-target verification result is `mismatch`; an episode card with a mismatched
  target also has **Queue mismatch translation** (`POST /api/queue/mismatches` with
  `{ titleId, fileId }`). The route accepts optional `titleId`/`fileId` and returns
  `{ ok, titles, files, queued, updated, alreadyQueued, mismatches, unscanned,
  noSourceTrack, missing, unmonitored }`.
- Mismatched target tracks are treated as their detected language during source
  selection. If the misleading target track itself is the only usable source (for example
  a track tagged with the target code whose text is English and `sourceLanguages` includes `EN`), the
  translation job records `sourceLangOverride` and sends that detected language as
  `{{source}}`.
- Queued repair jobs set `replaceMismatch: true` and `userQueued: true`; they are kept
  alive while the file's target verification remains `mismatch` and are not pruned by
  monitor reconciliation until they complete/fail/cancel. Existing mismatched target
  sidecars are moved aside to `.mismatch-<timestamp>[-n].bak` after a successful atomic
  replacement (never overwritten); embedded tracks are never modified and a correct
  sidecar is written alongside. The file is reprobed and a fresh verification job is
  scheduled when verification is enabled.

## Queue actions

The Queue page provides maintenance actions in addition to **Queue missing
translations**:

- **Clear queue** (`POST /api/queue/clear`) — removes all active jobs (queued and
  running, including manual and `userQueued` jobs). Queued jobs move to history with
  state `cancelled` and reason `Queue cleared by user`; running jobs are cancelled via the
  abort/cancel mechanism and settle in history. Returns `{ ok: true, cleared }`.
- **Clear history** (`POST /api/queue/history/clear`) — clears the History sections:
  completed/failed/cancelled/skipped job history (`state.history`) and the event feed
  (`state.events`, including webhook, integration, queue, scan, and notification events).
  The active queue, active/running jobs, titles, contexts, and saved settings are
  untouched. No request body is required; persists immediately and returns
  `{ ok: true, removedJobs, removedEvents }`.
- **Requeue items** (`POST /api/queue/requeue`) — clears all active jobs with state
  `skipped` and reason `Requeued for the current library monitor mode and language
  profile`, then:
  1. runs a monitored-only missing-translation pass honoring the current
     `library.monitorMode` (ineligible files are counted under `unmonitored`), and
  2. evaluates every title so auto context queues missing/stale context for eligible
     seasons when the **Auto context** setting (`queue.autoContext`) is enabled.
  
  It persists state, kicks the worker, and returns `{ ok: true, cleared, titles, files,
  queued, updated, alreadyQueued, alreadyTarget, unscanned, noSourceTrack, missing,
  unmonitored }`. The Queue page toast reports the cleared count together with the
  missing-translation summary (including `unmonitored`).

Requeue is the recommended action after changing the language profile or the library
monitor mode; changing the language profile records a `language-profile-changed`
notification event and shows an inline requeue prompt in Settings → Language profile.
**Queue missing translations** / per-title **Queue missing** remain manual and ignore the
monitor mode; **Requeue items** honors it.

## Disk scan events and status

- **Scan all files** on the Titles page scans only unscanned files; **Rescan all files**
  sends `POST /api/library/scan` with `{ "force": true }` to re-probe every file.
- After each successfully scanned file, the background scan evaluates its title for that
  file path so newly monitored (or newly scanned) eligible files are auto-queued for
  translation according to `library.monitorMode`, and auto context is queued for their
  season when `queue.autoContext` is enabled. Aborted/cancelled probes are not evaluated;
  the worker is kicked when the scan loop completes. This also handles files imported by
  Arr sync that start unscanned.
- Background scans record `kind: "scan"`, `source: "library"` events: `scan-started`
  (`File scan started — N file(s)`, with ` (force rescan)` for forced scans) when work
  starts, then `scan-completed` (`File scan completed — done/total files`) or
  `scan-cancelled` (`File scan cancelled — done/total files`, `ok: true`). No scan events
  are recorded when there are no files to scan.
- Per-title **Rescan title** records `title-scan-started`
  (`Rescanning title files: <title>`), then `title-scan-completed`
  (`Rescanned <title> — N file(s)`) or `title-scan-failed` with the error, with a
  `target.href` to the title card.
- `overview.libraryScan` includes `{ running, cancelling, cancelled, done, total, force,
  titleScans }`, where `titleScans` lists active per-title rescans
  (`[{ titleId, titleName, startedAt }]`). The bottom-right status bar and Queue tab show
  scan/progress rows and notifications for scan start/completion/cancellation/failure
  alongside job progress, not only a completion toast.

## Dynamic queue management

Arr/Bazarr updates actively trim/adapt the queue:

- Bazarr target-subtitle arrival → prune waiting translation job for that file; cancel
  running translation (abort; no output); prune automatic context job if no files need
  translation.
- Sonarr/Radarr title delete → remove all title jobs (translation + context); file delete
  → remove file jobs; rename → remove old-path jobs and queue/retain based on new path.
- Arr API sync/delete → remove titles missing upstream and their queued jobs; the
  periodic full Sonarr/Radarr library sync (on `arr.checkIntervalSeconds`, UI **Arr sync
  & availability check interval (seconds)**, alongside startup sync and manual **Pull
  from Sonarr/Radarr**) pulls newly added titles, monitored/unmonitored changes
  (including Season Pass, which Arr webhooks do not emit), and file updates/deletions,
  then reacts to monitored-state changes just like webhooks.
- Monitored flag changes or library monitor mode changes → automatic translation/auto
  context skip unmonitored files; active automatic translation jobs for unmonitored
  files are removed (`File is not monitored`) while manual jobs and `userQueued` bulk jobs
  stay protected until cancelled, a target subtitle arrives, or the file/title is
  deleted. Newly eligible scanned files found during Arr sync are auto-queued (plus auto
  context when enabled); newly eligible unscanned files are background-scanned first and
  then queued. Each source sync that changed monitored state records one
  `kind: "integration"` `monitor-sync` event (no event on unchanged polls).
- Same-path media update/upgrade/redownload → old target-language sidecars are moved
  aside to `.stale-<timestamp>[-n].bak`, active jobs for the path are removed (reason
  `Media file was updated`; running job aborted), a `file-updated` notification is
  recorded, the new media is probed, and a replacement is queued if eligible.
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
| Pruned by Arr/Bazarr, unmonitored automatic job, or media update | Job moved to history `skipped` with reason; running aborted. Manual and `userQueued` bulk jobs are not pruned by monitor reconciliation. |
| Restart during running job | Persisted; next load requeues as `queued`, rechecks committed output/context and temp/sidecar integrity, then finishes or redoes the job; status bar shows the recovery state. |
| Cancelled during extraction/write | Temp files are cleaned; a committed output/context is verified and finished properly, otherwise the job settles `cancelled` with no partial target. |
| Bazarr scan-disk request fails | Recorded as a failed `bazarr` `scan-disk` integration event and logged; translation still succeeds. |

## Browsing history

Queue → History defaults to **All history**. One timeline combines completed
jobs and events, including warnings and errors, newest first. Scroll down the
page to load 10 more records at a time. On desktop, column headings stay in
view. On smaller screens each entry wraps to fit. Use **↑ Back to top** to
return to active jobs without losing the entries you loaded. **Search all saved history**
asks the server to check up to 100 events and 200 completed jobs, including jobs
outside the dashboard's 50 most recent results. Search matches text regardless of
capitalization, including titles, episode labels, paths, warnings and errors.
Category and type filters narrow the results. Changing the search or filters resets
the timeline to the first 10 matches. Cleared and expired records are unavailable.

## Speaker identification

When enabled, one translation entry progresses through separate serialized steps.
[Audio analysis](audio-analysis.md) can run with local preparation. The job reports
`speakers-audio-started`, `speakers-progress` and completion, skip, fallback or waiting.
Valid [saved voice timings](audio-analysis.md#saved-voice-timings) bypass the
audio service wait. The queue reports reuse in History.
Waiting on audio leaves other eligible work runnable. Audio fallback uses dialogue
identification. The job discards the voice map on completion.
The separate [speech option](audio-analysis.md#speech-for-translation)
runs after any voice preparation. `speakers-speech-started` leads to
`speakers-speech-done`, `-skipped`, `-fallback` or `-waiting`. Model progress
updates the active card. Wait retries the speech operation without rerunning
completed voice matching. A restart checks the transcript cache again.
On a cache miss the worker starts a fresh task. Neither job completion
nor History retains the live batch. Active progress may appear in state backups.
Local subtitle preparation can run before the backend or season context is ready.
The model pass waits for context and a healthy backend. The same job then returns to the
queue for translation. Completed mappings are stored on the active job, keyed by track,
dialogue and character profiles. A changed input invalidates the map. An interrupted
mapping restarts. A malformed batch gets one split retry. Remaining gaps
fall back to available labels and voice matches while good batches survive. Queue events
prefixed `speakers-` report milestones and errors with the job ID. The active job
shows the current step, checked lines and provisional character matches.
Percentages refer to the current stage. The translation panel shows actual
requested lines, known speakers and listeners, speech evidence, retries and
the most recent completed batch. Output appears at batch boundaries.
The final step checks the written file and handles any requested backup. History shows the start and result
of this pass and hides older successful per-batch counters. Cancellation and
pruning apply to the entire entry.

Language-specific agreement corrections run serially inside translation. The live job shows
the line being checked. Queue History records `agreement-started`, `agreement-done`,
`agreement-fallback` and `agreement-error`. Only failures and unresolved lines
produce extra notices.

Where supported, forms of address are checked before gender agreement for lines with a
matched rule. Queue history records `address-started`, `address-done`,
`address-fallback` or `address-error`. The live preview shows the specific line on retry.

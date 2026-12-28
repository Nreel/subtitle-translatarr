# Arr integrations

## First connection

[Translate one file manually](../README.md#translate-one-file) before enabling
automatic work. The two directions use different credentials.

| Goal | Where to enter the details | How to check |
| --- | --- | --- |
| List series or movies | subtitle-translatarr → Settings → Connections. Enter the Sonarr or Radarr address and that app's API key. | Click **Test**, then **Save & pull titles**. Open **Titles**. |
| Receive immediate updates | Sonarr or Radarr → Settings → Connect → Add → Webhook. Copy the matching private URL from subtitle-translatarr. | Choose POST and JSON. Test, save and check **Queue → History**. |
| Keep monitoring changes in sync | subtitle-translatarr → Settings → Connections. Leave the sync interval above zero. | After changing monitoring in Sonarr or Radarr, wait for the next refresh or click **Pull from Sonarr/Radarr** under **Titles**. |
| Pick up subtitle downloads | [Configure Bazarr](#bazarr-events) if you use it. | Check the file after a download. |

If the address starts with `localhost`, check which machine or container
will make the request. For example, if you opened the app at
`http://localhost:5760` but Sonarr runs elsewhere, change the webhook host
to the app's reachable address. Keep its port, full path and private token.
If titles appear but the app cannot open files, [check the paths](#path-mappings).

## How updates work

The app integrates with Sonarr, Radarr, and Bazarr through two complementary paths:

1. **Inbound webhooks** — push immediate updates for additions, downloads/imports,
   upgrades, renames, deletions, and Bazarr subtitle downloads. Sonarr/Radarr do not emit
   webhooks for monitored/unmonitored-only changes or Season Pass.
2. **Outbound API connections** — configure Sonarr/Radarr URL + API key for full library
   title/file sync (startup, manual Pull, and periodic sync on `arr.checkIntervalSeconds`)
   and Bazarr URL + API key for post-translation `scan-disk`. Periodic sync is how
   monitored-state-only changes, new monitored titles/seasons/episodes, file updates, and
   upstream deletions are picked up automatically; no other polling channel exists.

Webhook processing is asynchronous: the HTTP endpoint validates the token/payload, records
acceptance, returns `200`, and chains processing serially in arrival order. Webhook file
upserts and folder scans use the fast probe (`inspectDialogue: false`): ffprobe plus sibling
sidecar discovery without full ASS dialogue extraction, matching rescans and API scans
(manual title rescan can still perform full dialogue inspection). Each webhook event records
the webhook arrival/receipt timestamp, so delayed processing does not shift event times.
Each webhook is recorded in `state.events` (up to 100) with source, event type, summary of
what it changed (synced/deleted titles and files, queued/updated/stopped/removed jobs),
warnings, and success/error. Queue transitions (`queued`, `started`, `done`, `failed`, `cancelled`,
`skipped`, `requeued`, `warning`, etc.) are recorded in the same event feed, including
translation warnings (terminology not preserved), quarantined suspicious sidecars, and
recovery/crash failures. Library notifications and scan events are recorded there too:
`kind: "notification"` (for example `file-updated` when an upgraded media file moves its
old target sidecar aside, `language-profile-changed` after a changed profile save,
`no-subtitle-tracks` when a scan finds an episode with no subtitle tracks to translate
from, and `no-matching-source-track` when a scan detects subtitle tracks but none match
the current language profile) and
`kind: "scan"` (background scan and per-title rescan start/completed/cancelled/failed).
When `languageProfile.verifyTargetSubtitles` is enabled, webhook scans/upserts, rescan
paths (including Bazarr target-subtitle arrival), Arr sync/evaluation, background scans,
translation completion/recovery, and profile changes queue a `verify` language-check job
for eligible scanned files with target subtitle tracks. Eligibility defaults to
`languageProfile.verifyTargetScope: "monitored"` (only titles/files monitored in
Sonarr/Radarr, missing flags count as monitored); set it to `all` to check unmonitored
episodes too. Monitor-state syncs prune queued verification for files that become
unmonitored under `monitored` scope and schedule newly monitored files. Its `verify-verified` / `verify-mismatch` /
`verify-ambiguous` / `verify-unknown` queue events link to the job/episode and report in
Queue history and the status bar; the file view carries the latest `targetVerification`.
Events may carry an optional `variant` (e.g. `info`) and `target: { href }` link. Outbound integration notifications such as Bazarr `scan-disk`
requests are recorded too, with `kind: "integration"`, `source: "bazarr"`, event type
`scan-disk`, and success/error outcome. Sonarr/Radarr library syncs record
`kind: "integration"`, `source: "sonarr"|"radarr"`, event type `monitor-sync` with summary
`<Sonarr|Radarr> monitor sync — N newly monitored, M unmonitored, queued X translation(s)`
whenever monitored flags changed or titles/files appeared in that sync (unchanged polls
record nothing). Webhook and integration events appear in
**Settings → Connections → Recent events** and in the **Queue → History** event table
alongside queue changes (Queue → History can filter by category and specific event type or
job status). Every event (and UI action notification) also appears as a transient status-bar
notification with source, time, outcome, a shrinking countdown bar, and remaining seconds;
its display duration is configured by **Settings → Status bar** (`statusBar.notificationSeconds`,
1–300 s, default 10 s), while progress-based rows stay persistent. Settings → Status bar
also has per-category visibility checkboxes (`statusBar.show`: `jobs`, `scans`, `status`,
`webhooks`, `integrations`, `queue`, `notifications`; all enabled by default) that hide a
category in the bottom-right status bar without affecting the underlying events/jobs.

## Webhook endpoints and tokens

Each source has its own 48-character token shown in **Settings → Connections**:

```text
Sonarr:  http://<host>:5760/hooks/sonarr/<token>
Radarr:  http://<host>:5760/hooks/radarr/<token>
Bazarr:  http://<host>:5760/hooks/bazarr/<token>
```

The token may be supplied as the path segment, query `?token=`, JSON body `token`, or
`X-Webhook-Token` header (path preferred). Tokens are independent from API keys; regenerating
a token invalidates old URLs immediately for that source only.

Bazarr Apprise can also POST JSON to the service root (`POST /`) when the payload contains
the Bazarr token; the server detects this content type route.

### Sonarr events

| Event | Actions |
| --- | --- |
| `SeriesAdd` | Upsert series title (including `monitored`), scan title folder only when the title is eligible under the library monitor mode, then evaluate and auto-queue eligible files. Evaluation always runs so jobs for newly-unmonitored titles are pruned. |
| `SeriesDelete` | Remove title and all its waiting/running queue jobs (translation + context). |
| `Download` | Upsert series, upsert episode file(s) (carrying `episode.monitored` / `series.monitored`), delete files listed in `deletedFiles` (upgrades), detect same-path media changes, evaluate/queue affected path(s). |
| `Rename` | Upsert series, remove old-path queued jobs for renamed files, upsert new file path with preserved episode metadata, evaluate/queue new path if needed. |
| `EpisodeFileDelete` | Remove matching file from title and drop its queued jobs by file/arrFileId/relativePath. |
| `Test` | Record a test event; no state mutation. |

### Radarr events

| Event | Actions |
| --- | --- |
| `MovieAdded` | Upsert movie title (including `monitored`), scan folder only when the title is eligible under the library monitor mode, then evaluate and auto-queue eligible files. Evaluation always runs so jobs for newly-unmonitored titles are pruned. |
| `MovieDelete` | Remove title and all its queued jobs. |
| `Download` | Upsert movie, upsert `movieFile` (carrying `movie.monitored`), delete `deletedFiles` (upgrades), detect same-path media changes, evaluate/queue. |
| `Rename` | Remove old-path job, upsert new movie file path, evaluate/queue new path. |
| `MovieFileDelete` | Remove matching movie file and its queued jobs. |
| `Test` | Record a test event. |

Ignored by design: `Grab`, `Health`, `HealthRestored`, `ApplicationUpdate`,
`ManualInteractionRequired` (recorded as ignored). Unknown event types are ignored with a
reason.

### Library monitor mode and monitored flags

Sonarr/Radarr webhook payloads carry `monitored` on titles (`series.monitored` /
`movie.monitored`) and files (`episode.monitored` with fallback to `series.monitored` for
Sonarr; `movie.monitored` for Radarr; otherwise `null`). The setting
**Settings → Connections → Library monitor mode** (`library.monitorMode`) controls
automatic translation eligibility — it replaces the removed **Auto translate** toggle.
**Auto context** remains a separate setting and also respects this eligibility:
`monitored` (default — skip items explicitly marked unmonitored, treat unknown/missing
flags as monitored), `all` (every item), or `none` (manual queueing only). When a
monitored flag changes, title/file upserts still probe and evaluate so automatic active
jobs for now-ineligible files are pruned (`File is not monitored`) while manual jobs and
`userQueued` bulk jobs remain protected until cancelled, a target subtitle appears, or the
file/title is deleted; newly-monitored eligible items are auto-queued by webhooks, API
sync (startup, manual Pull, and the periodic `arr.checkIntervalSeconds` monitor refresh),
and the background fast scan. Saving a different mode reconciles every title.

### Bazarr events

Bazarr is optional. Configure either direction or both.

1. **Show new translations in Bazarr.** In Bazarr, copy the API key from
   **Settings → General → Security**. In subtitle-translatarr, open
   **Settings → Connections**, enter the Bazarr URL and API key and click
   **Save & test**. After a translation, look for a Bazarr scan in **Queue → History**.
2. **Tell subtitle-translatarr about Bazarr downloads.** With Bazarr 1.5.7
   or newer, expand **Bazarr communication setup (two-way)** in Connections.
   Copy the generated **Apprise JSON notification URL**. In Bazarr, open
   **Settings → Notifications → Apprise**, add that URL and enable subtitle
   download and upgrade notifications. Keep the placeholders intact.
3. After a real download, check the episode in **Titles**. When the requested
   subtitle arrives, automatic translation for that file should stop.
   If it does not, check the reported file path in **Queue → History**.

### Bazarr notification details

Payload path fields are
collected from body/query (`path`, `filePath`, `file_path`, `moviePath`, `movie_path`,
`episodePath`, `episode_path`, `seriesPath`, `series_path`) and nested `movie/series/episode`
`path` fields.

- When concrete media/subtitle file paths are present, bare directory hints are dropped to
  avoid rescanning an entire series folder for one episode.
- A reported subtitle filename (`.srt/.ass/...`) is resolved to its sibling video file.
- The media path is rescanned (fast probe, no full ASS dialogue extraction), tracks and
  target-subtitle state are updated, and `evaluateTitle` prunes obsolete queue work.

Example Apprise JSON URL (Bazarr 1.5.7-beta+ for media variables):

```text
json://<host>:5760/hooks/bazarr/<token>?:episodePath={bazarr_episode_path}&:seriesPath={bazarr_series_path}&:moviePath={bazarr_movie_path}
```

For a simple JSON payload to `/hooks/bazarr/<token>`, replace `<target-code>` with the language code of the subtitle that arrived.

```json
{ "path": "/path/to/media.mkv", "language": "<target-code>" }
```

If Bazarr sends literal placeholders such as `{bazarr_series_path}` rather than actual
paths, the app logs `path not found` and cannot prune queue jobs. Ensure Bazarr's
notification template uses real path variables/fields.

## Arr API connections and sync

Configure Sonarr/Radarr in **Settings → Connections** (URL + API key). On startup, if any
of those are configured, the app runs a silent library sync; **Pull from Sonarr/Radarr**
triggers the same via `POST /api/arr/sync` (optionally `{ "source": "sonarr" | "radarr" }`).
The app also runs a silent periodic full-library sync on `arr.checkIntervalSeconds`
(default 120 s, `0` disables, minimum 60 s, clamped 60–86400) whenever a Sonarr/Radarr
URL + API key is configured. Startup sync, manual Pull, and periodic sync all react
identically; periodic runs are single-flight and never overlap an in-flight sync.

**Why periodic sync is required:** Sonarr/Radarr webhooks only fire for lifecycle events
(see the tables above — `SeriesAdd`, `Download`, `Rename`, `SeriesDelete`,
`EpisodeFileDelete`, etc.). Neither app emits a webhook when you only toggle
monitored/unmonitored on a series, season, or episode, or when you run a Season Pass.
The app does not poll Sonarr/Radarr for this through any other channel; the API library
sync is how those changes are noticed. It fetches all series/movies (plus Sonarr episode
and episode-file resources) and persists the `monitored` flags reported by the API.
Without a configured API connection, monitored-state-only changes are not picked up
automatically until a lifecycle webhook for that title happens to carry the new flags
or you configure the connection. The interval setting is shown in the UI as
**Settings → Connections → Arr sync & availability check interval (seconds)**
(`arr.checkIntervalSeconds`); it drives both the full-library Arr library sync and the
lightweight Arr availability probes. `0` disables both. Sync runs at the exact interval
(no jitter), single-flight; availability probes add jitter/failure backoff separately.

Sync behavior:

- Fetches all series/movies via Sonarr/Radarr v3 APIs, pulling newly added titles/files
  into the title list even if an add webhook was missed and picking up upstream deletions.
- For Sonarr, also fetches `episodefile?seriesId=...` and `episode?seriesId=...` per series;
  Radarr movie resources include `movieFile`. These resources carry the monitored flags
  for seasons/episodes/movies that webhooks cannot report on a monitoring-only change.
- Upserts title metadata and file metadata (paths mapped via path mappings), persisting
  the `monitored` flags reported by Sonarr/Radarr on both titles and files. Newly
  monitored series/seasons/episodes become eligible for automatic translation according
  to `library.monitorMode`; newly unmonitored items have automatic queued work pruned.
  Imported files start as **unscanned** until a fast background scan or rescan/webhook
  probes tracks.
- After each title/files upsert, sync evaluates the title so queued automatic work for
  items that became unmonitored is pruned according to the current monitor mode; manual
  and `userQueued` bulk jobs are preserved.
- When an existing title transitions from unmonitored to monitored/eligible during a
  sync or webhook, its folder is rescanned from disk with the fast probe before queueing
  so files/tracks are refreshed and target-language sidecars already on disk are detected
  (those files are skipped, not translated). This also picks up untagged subtitle tracks
  and guesses their language from subtitle text when `untaggedSubtitleMode` is `guess`
  (default); `skip` leaves them unselected and reports no source-language subtitle track.
- For files that became newly eligible under the current monitor mode during the sync,
  scanned existing files missing a target subtitle are auto-queued for translation (and
  auto context for their season when `queue.autoContext` is enabled). Newly eligible
  unscanned files are queued by the scheduled background fast scan after probes commit.
  Translator queueing is solely controlled by `library.monitorMode`; the worker is kicked
  when sync enqueues work, and state is persisted.
- When a source changed monitored flags or gained titles/files (or removed titles during
  this sync), sync records one `kind: "integration"`, `eventType: "monitor-sync"` event
  with counts and queued translations. Unchanged polls record no event.
- Existing files/context are preserved on sync (monitored flags update from the API).
  Metadata imports normally avoid probing. If a known Arr file ID changes at
  the same path, sync probes the replacement, backs up stale target sidecars,
  clears saved voice timings, transcripts and subtitle caches, then evaluates
  eligible work as for a Download. A deletion in that same Download cannot
  remove a replacement imported at the same mapped path.
  Folder scans preserve existing file `monitored` flags unless metadata carries a boolean.
- **A successful full sync for a source is authoritative for that source**: titles whose
  source matches (`sonarr`/`radarr`) and that are no longer present in the API response are
  deleted from state, and `queue.removeForTitle` skips their queued translation/context
  work. The response includes `summary.removed`.
- A failed API call does not prune titles for that source (`summary.ok=false`, error per
  source).

All three API connections (Sonarr, Radarr, Bazarr) have a **Test** button in
Settings → Connections that probes the typed or saved connection (`POST /api/arr/test`)
and reports **Alive** or **Unavailable** with latency/error. Sonarr/Radarr use
`GET /api/v3/system/status`; Bazarr uses `GET /api/series?start=0&length=1`. The same
lightweight probes run in the background every `arr.checkIntervalSeconds` (default 120 s;
`0` disables; minimum 60 s; failure backoff up to 24 h; manual Test limited to once per
5 s per source) so the UI shows whether each app is alive and available. The UI label
**Arr sync & availability check interval (seconds)** reflects that this single setting
schedules both these availability probes and the full Sonarr/Radarr library sync above;
changing it restarts both timers, and `0` disables both.

The optional Bazarr API connection (Settings → Connections; also validated by
`POST /api/bazarr/test` with `{ ok, total, error }`) is used after a translation writes a
sidecar: the app calls Bazarr `PATCH /api/series?seriesid=<arrId>&action=scan-disk` or
`PATCH /api/movies?radarrid=<arrId>&action=scan-disk`. Every request outcome (requested,
skipped, or failed) is logged and recorded in `state.events` as an integration event;
failures never fail the translation job. Rapid requests for the same title are coalesced.

## Speaker preparation for imported files

The language profile's optional speaker check uses the selected subtitle track.
Local extraction can run while the backend is offline. Model requests wait for season
context and an available backend. Preparation, mapping and translation share one queue
entry, so cancellation, file removal and Bazarr target arrivals apply across all stages.
See [speaker identification](queue-and-backends.md#speaker-identification).

## Dynamic queue reconciliation

A successful title list is authoritative. An invalid title entry blocks
pruning for that response. If the connection, mappings or same-source webhook
activity change during a pull, sync stops applying the old snapshot at its
next check. Already applied changes remain. Retry the pull or wait for the
next scheduled sync.

For a missed file deletion, sync removes the library record and jobs only
when the old file has an Arr ID, the source returned a complete inventory
without warnings, the file is absent locally and its parent directory is
still visible. This does not delete media. Numeric and string forms of the
same file ID compare equally. A delayed rename with a conflicting old ID
cannot remove a newer import. A Sonarr file shared by multiple episodes is
monitored if any linked episode is monitored, subject to the series setting.
Failure to fetch episode details preserves previously saved episode flags.

The queue is durable and dynamically adapted whenever Arr/Bazarr state changes:

| External event | Queue behavior |
| --- | --- |
| Backend unavailable | Jobs stay queued with progress phase `waiting`; worker re-checks every `queue.backendCheckSeconds` (default 60s); banners show next check. |
| Bazarr target subtitle arrives | Waiting translation job for that file is removed (`skipped`, reason `Target-language subtitle is already present`), except explicit manual `replaceTarget` jobs, which are preserved while queued/running; a running translation is cancelled via abort and writes no output; a season's automatic context job is removed if no files in that season still need translation or scanning (manual context jobs remain). |
| Sonarr `SeriesDelete` / Radarr `MovieDelete` | `title-delete`: title removed; all queued translation and context jobs for that title are skipped/cancelled (running job aborted). |
| Sonarr `EpisodeFileDelete` / Radarr `MovieFileDelete` | Matching file removed; queue jobs for that file removed by arrFileId, path, or relative path. |
| Rename event | Old file path queued jobs removed; new file path imported; if target subtitle moved alongside, no new translation job is queued. |
| Periodic Sonarr/Radarr library sync (`arr.checkIntervalSeconds`) | Pulls newly added titles, monitored/unmonitored changes (including Season Pass), and file updates/deletions; removes work for newly unmonitored or upstream-deleted items, auto-queues newly eligible scanned files, and fast-scans newly eligible unscanned files first. |
| Track selection changes | Queued auto job track updated; running auto job canceled and requeued if new track selected; manual jobs not silently replaced. |
| Manual context edit | Waiting/running auto or manual context job for that title and season removed; context profile saved for that season. |
| File becomes missing on disk | File marked missing and its queued jobs removed. |
| Monitored flag changes / monitor mode changes | Automatic translation queueing and auto context skip ineligible files; active automatic translation jobs for unmonitored files are removed (`File is not monitored`); manual and `userQueued` bulk jobs remain protected until cancelled, a target subtitle arrives, or the file/title is deleted. Saving a mode reconciles all titles (manual bulk queue actions still work in `none` mode). |
| Same-path media update, upgrade, or redownload | Existing target-language sidecars are moved aside to `.stale-<timestamp>[-n].bak`, active jobs for the path are removed (`Media file was updated`; running aborted), a `file-updated` notification event is recorded, the new media is probed, and a replacement is queued when eligible. A manual track selection is preserved. |
| Full/periodic API sync | Titles deleted upstream removed with their queued jobs; new/updated titles/files imported (monitored flags persisted); automatic work for now-unmonitored items pruned while manual/`userQueued` jobs stay protected; newly eligible scanned files auto-queued for translation (plus auto context when enabled); newly eligible unscanned files background-scanned then queued; changed syncs record a `monitor-sync` integration event. |

Target-subtitle detection is consistent across webhook rescans, manual translation checks,
worker start checks, and Bazarr path rescans: an existing target subtitle in tracks or
sidecar files prevents duplicate translation.

## Path mappings

Use **Settings → Connections → Path mappings** when paths reported by Sonarr/Radarr/Bazarr
differ from paths visible inside the subtitle-translatarr container:

```json
{ "from": "/srv/media/shows", "to": "/media" }
```

Rules:

- Paths are normalized to forward slashes; trailing slashes stripped (except `/`).
- Longest matching `from` prefix wins, matched on a path boundary.
- Applied to webhook paths, Arr API sync paths, and Bazarr reported paths.
- Media files and subtitles must be readable/writable at the mapped container path by UID
  1000 (`node`).

## Docker networking example

Put `subtitle-translator` and the Arr containers on the same Docker network so they can
reach each other by service name:

```yaml
services:
  subtitle-translator:
    image: ghcr.io/nreel/subtitle-translatarr:latest
    ports: ["5760:5760"]
    volumes:
      - ./data:/data
      - /mnt/media/tv:/media
      - /mnt/media/movies:/movies
    networks: [arr-stack]

  sonarr:
    # ...
    networks: [arr-stack]

networks:
  arr-stack:
    external: true
```

Then use `http://subtitle-translator:5760/hooks/sonarr/<token>` in Sonarr (and similarly
for Radarr/Bazarr). From the host use the host/IP and published port.

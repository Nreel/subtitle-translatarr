# Arr integrations

The app integrates with Sonarr, Radarr, and Bazarr through two complementary paths:

1. **Inbound webhooks** — push immediate updates for additions, downloads/imports,
   upgrades, renames, deletions, and Bazarr subtitle downloads.
2. **Outbound API connections** — configure Sonarr/Radarr URL + API key for full library
   title/file sync and Bazarr URL + API key for post-translation `scan-disk`.

Webhook processing is asynchronous: the HTTP endpoint validates the token/payload, records
acceptance, returns `200`, and chains processing serially in arrival order. Each webhook is
recorded in `state.events` (up to 100) with source, event type, summary of what it changed
(synced/deleted titles and files, queued/updated/stopped/removed jobs), warnings, and
success/error. Queue transitions (`queued`, `started`, `done`, `failed`, `cancelled`,
`skipped`, `requeued`, `warning`, etc.) are recorded in the same event feed, including
translation warnings (terminology not preserved), quarantined suspicious sidecars, and
recovery/crash failures. Outbound integration notifications such as Bazarr `scan-disk`
requests are recorded too, with `kind: "integration"`, `source: "bazarr"`, event type
`scan-disk`, and success/error outcome. Webhook and integration events appear in
**Settings → Connections → Recent events** and in the **Queue → History** event table
alongside queue changes (Queue → History can filter by category and specific event type or
job status). Every event (and UI action notification) also appears as a transient status-bar
notification with source, time, outcome, a shrinking countdown bar, and remaining seconds;
its display duration is configured by **Settings → Status bar** (`statusBar.notificationSeconds`,
1–300 s, default 10 s), while progress-based rows stay persistent.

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
| `SeriesAdd` | Upsert series title, scan title folder, evaluate/queue if auto settings allow. |
| `SeriesDelete` | Remove title and all its waiting/running queue jobs (translation + context). |
| `Download` | Upsert series, upsert episode file(s), delete files listed in `deletedFiles` (upgrades), evaluate/queue affected path(s). |
| `Rename` | Upsert series, remove old-path queued jobs for renamed files, upsert new file path with preserved episode metadata, evaluate/queue new path if needed. |
| `EpisodeFileDelete` | Remove matching file from title and drop its queued jobs by file/arrFileId/relativePath. |
| `Test` | Record a test event; no state mutation. |

### Radarr events

| Event | Actions |
| --- | --- |
| `MovieAdded` | Upsert movie title, scan folder, evaluate/queue if auto settings allow. |
| `MovieDelete` | Remove title and all its queued jobs. |
| `Download` | Upsert movie, upsert `movieFile`, delete `deletedFiles` (upgrades), evaluate/queue. |
| `Rename` | Remove old-path job, upsert new movie file path, evaluate/queue new path. |
| `MovieFileDelete` | Remove matching movie file and its queued jobs. |
| `Test` | Record a test event. |

Ignored by design: `Grab`, `Health`, `HealthRestored`, `ApplicationUpdate`,
`ManualInteractionRequired` (recorded as ignored). Unknown event types are ignored with a
reason.

### Bazarr events

Bazarr notifications are optional; their purpose is to tell the app that a media path
changed (especially that a target-language subtitle arrived). Payload path fields are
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

Simple JSON payload accepted at `/hooks/bazarr/<token>`:

```json
{ "path": "/path/to/media.mkv", "language": "ru" }
```

If Bazarr sends literal placeholders such as `{bazarr_series_path}` rather than actual
paths, the app logs `path not found` and cannot prune queue jobs. Ensure Bazarr's
notification template uses real path variables/fields.

## Arr API connections and sync

Configure Sonarr/Radarr in **Settings → Connections** (URL + API key). On startup, if any
of those are configured, the app runs a silent library sync; **Pull from Sonarr/Radarr**
triggers the same via `POST /api/arr/sync` (optionally `{ "source": "sonarr" | "radarr" }`).

Sync behavior:

- Fetches all series/movies via Sonarr/Radarr v3 APIs.
- For Sonarr, also fetches `episodefile?seriesId=...` and `episode?seriesId=...` per series;
  Radarr movie resources include `movieFile`.
- Upserts title metadata and file metadata (paths mapped via path mappings). Imported files
  start as **unscanned** until a fast background scan or rescan/webhook probes tracks.
- Existing files/context are preserved on sync.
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
lightweight probes run in the background every `arr.checkIntervalSeconds` (default 300 s;
`0` disables; minimum 60 s; failure backoff up to 24 h; manual Test limited to once per
5 s per source) so the UI shows whether each app is alive and available.

The optional Bazarr API connection (Settings → Connections; also validated by
`POST /api/bazarr/test` with `{ ok, total, error }`) is used after a translation writes a
sidecar: the app calls Bazarr `PATCH /api/series?seriesid=<arrId>&action=scan-disk` or
`PATCH /api/movies?radarrid=<arrId>&action=scan-disk`. Every request outcome (requested,
skipped, or failed) is logged and recorded in `state.events` as an integration event;
failures never fail the translation job. Rapid requests for the same title are coalesced.

## Dynamic queue reconciliation

The queue is durable and dynamically adapted whenever Arr/Bazarr state changes:

| External event | Queue behavior |
| --- | --- |
| Backend unavailable | Jobs stay queued with progress phase `waiting`; worker re-checks every `queue.backendCheckSeconds` (default 10s); banners show next check. |
| Bazarr target subtitle arrives | Waiting translation job for that file is removed (`skipped`, reason `Target-language subtitle is already present`); a running translation is cancelled via abort and writes no output; a season's automatic context job is removed if no files in that season still need translation or scanning (manual context jobs remain). |
| Sonarr `SeriesDelete` / Radarr `MovieDelete` | `title-delete`: title removed; all queued translation and context jobs for that title are skipped/cancelled (running job aborted). |
| Sonarr `EpisodeFileDelete` / Radarr `MovieFileDelete` | Matching file removed; queue jobs for that file removed by arrFileId, path, or relative path. |
| Rename event | Old file path queued jobs removed; new file path imported; if target subtitle moved alongside, no new translation job is queued. |
| Track selection changes | Queued auto job track updated; running auto job canceled and requeued if new track selected; manual jobs not silently replaced. |
| Manual context edit | Waiting/running auto or manual context job for that title and season removed; context profile saved for that season. |
| File becomes missing on disk | File marked missing and its queued jobs removed. |
| Full API sync | Titles deleted upstream removed with their queued jobs; new/updated titles/files imported. |

Target-subtitle detection is consistent across webhook rescans, manual translation checks,
worker start checks, and Bazarr path rescans: an existing target subtitle in tracks or
sidecar files prevents duplicate translation.

## Path mappings

Use **Settings → Connections → Path mappings** when paths reported by Sonarr/Radarr/Bazarr
differ from paths visible inside the Subtitle Translator container:

```json
{ "from": "/mnt/seagate/Media/Shows", "to": "/media" }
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

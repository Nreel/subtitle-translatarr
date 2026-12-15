# HTTP API reference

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
| GET | `/api/overview` | — | Overview object (worker, backends, tools, language profile, statusBar, activeJobs, history, titles, events, libraryScan, metadataHealth, arrHealth, backendHealthCheck). Job and queue-event entries include `target` (`titleId`, `type`, `seasonKey`, `fileId`, `filePath`, `href`) for direct navigation to the episode file card or season glossary. |
| GET | `/api/settings` | — | Settings snapshot (`languageProfile`, `output`, `preview`, `queue`, `context`, `modelPresets`, `backends`, `metadata`, `arr`, `languages`, `tools`). Secrets redacted. |
| PUT | `/api/settings` | Partial settings patch | `{ ok: true, settings }`. Saves, invalidates pool/reconciles titles, kicks worker. |
| POST | `/api/backends/test` | `{ backend: { baseUrl, apiKey?, model?, ... } }` | `{ ok, model, models: [{id,loaded,contextLength}], error, latencyMs }`. |
| POST | `/api/arr/tokens/regenerate` | `{ source: "sonarr"\|"radarr"\|"bazarr" }` | `{ ok: true, settings }` with new webhook URL/token. |
| POST | `/api/metadata/test` | `{ providerId, credentials? }` | Availability probe result `{ ok, providerId, name, latencyMs, checkedAt, error, failures, nextCheckAt, detail? }`. Typed credential overrides are not saved. `400` missing providerId, `404` unknown provider. Manual tests are rate-limited per provider to once per 5 s; within the cooldown returns `{ ok, ..., throttled: true, retryAfterMs }`. |
| POST | `/api/arr/test` | `{ source: "sonarr"\|"radarr"\|"bazarr", url?, apiKey? }` | Availability probe result `{ ok, latencyMs, checkedAt, error, failures, nextCheckAt, detail? }` (Bazarr also has `detail.total`). Typed URL/API key overrides are not saved. Manual tests are rate-limited per source to once per 5 s. |

`GET /api/settings` snapshot notes:

- `backends[].apiKey` is never returned; `hasApiKey` indicates presence. `contextSettings`
  is included per backend.
- `arr.sonarr/radarr/bazarr` expose `{ url, hasApiKey }`; `arr.webhooks[source]` exposes
  the full `/hooks/<source>/<token>` URL to the authenticated UI.
- `metadata.availableProviders` describes known providers/credential fields and
  configured flags; credentials are not returned.
- `metadata.checkIntervalSeconds` and `arr.checkIntervalSeconds` are the background
  availability check intervals (default `300`, `0` disables, `60–86400`).
- `metadata.health[providerId]` and `arr.health[source]` expose last probe health:
  `{ ok, error, latencyMs, checkedAt, failures, nextCheckAt, detail }` or `null` if never
  checked. Health contains no secrets.
- `modelPresets` serializes server-side model presets (regex source/flags, sampling values,
  note).

`PUT /api/settings` patch examples:

```json
{ "queue": { "backendCheckSeconds": 15 } }
```

```json
{
  "backends": [
    {
      "id": "local-pc",
      "name": "Local PC",
      "baseUrl": "http://192.168.1.149:8080/v1",
      "model": "gemma-4-26b-a4b-qat-ud-q4_k_xl",
      "enabled": true,
      "contextMode": "system",
      "maxLines": 12,
      "backendCheckSeconds": 10,
      "temperature": 1,
      "topP": 0.95,
      "topK": 64,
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
clears it. Backend fields are normalized/clamped; unknown fields are ignored. Use
`POST /api/backends/test` to probe connectivity/model list before saving.

### Library, Arr & Bazarr

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/api/library/scan` | `{ force?: boolean }` | `{ ok, started, force, files, total, unscanned }` — starts background fast scan of unscanned files (or all with force). |
| POST | `/api/library/scan/cancel` | — | Scan cancellation state object. |
| POST | `/api/arr/sync` | `{ source?: "sonarr"\|"radarr" }` (optional) | Sync summary: `{ ok, sonarr:{...}, radarr:{...}, added, updated, removed, total }`. |
| POST | `/api/bazarr/test` | — | `{ ok, total, error }` for configured Bazarr API connection. |

### Titles, context, files & queue

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/api/titles/:id` | — | `{ title }` full title view (metadata, context, files/tracks/selection, active jobs). |
| POST | `/api/titles/:id/rescan` | — | `{ ok: true, files }` full track scan for title. |
| PUT | `/api/titles/:id/context` | `{ profile, season? }` | `{ ok: true, title }`; saves normalized profile for that season (omitted `season` = title's default/first season, `null` = movie/title-wide) and cancels queued context jobs for that season only. |
| POST | `/api/titles/:id/context/generate` | `{ season? }` | `{ ok: true, jobId, queued, seasonNumber, seasonLabel, reason? }` (queues manual context job for that season; same-season jobs dedupe). |
| POST | `/api/titles/:id/queue` | `{ files: [{ fileId, trackId? }] }` | Queue selected files for one title using explicit/selected/profile tracks; returns the same summary counters as `/api/queue/missing`. |
| POST | `/api/titles/:id/files/:fileId/translate` | `{ trackId }` | `{ ok: true, jobId }`; validates file/scanned/track/target-not-present, marks manual track, queues job. |
| GET | `/api/titles/:id/files/:fileId/tracks/:trackId/preview` | — | `{ ok: true, ...preview }`; preview lines/cache for a translatable track. |
| POST | `/api/queue/missing` | optional `{ titleId }` | Queue translations for all scanned files missing target subtitles (global or one title). Returns `{ ok, titles, files, queued, updated, alreadyQueued, alreadyTarget, unscanned, noSourceTrack, missing }`. |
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
  "libraryScan": { "running": false, "cancelling": false, "cancelled": false, "done": 0, "total": 0 },
  "worker": {
    "running": false,
    "waitingForBackend": false,
    "lastError": null,
    "currentJobId": null,
    "nextRetryAt": null
  },
  "backends": [
    { "id": "local-pc", "name": "Local PC", "enabled": true, "baseUrl": "...", "model": "...",
      "health": { "ok": true, "error": null, "checkedAt": "...", "cooldownUntil": null, "lastUsedAt": null } }
  ],
  "tools": { "ffmpeg": true, "ffprobe": true, "version": "..." },
  "languageProfile": { "targetLang": "RU", "sourceLanguages": ["EN", "JA"], "preferDialogue": true },
  "activeJobs": [ /* job views */ ],
  "history": [ /* latest 50 job views */ ],
  "titles": [ /* title summaries with counts/poster */ ],
  "events": [ /* latest 50 webhook/activity events */ ]
}
```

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
    "backendName": "Local PC gemma-4-26b",
    "updatedAt": "2026-12-14T23:00:00.000Z",
    "live": {
      "active": { "from": 142, "to": 153, "total": 1800, "count": 12, "source": "..." },
      "results": [{ "line": 141, "source": "...", "target": "..." }]
    }
  },
  "error": null,
  "reason": null,
  "createdAt": "...", "startedAt": "...", "finishedAt": null, "outputPath": null
}
```

`progress.live` is `null` when no active line preview exists; active results are limited
to latest 3 in `toView`.

### Settings & title views

- Full title view includes `targetLang`, `seasons: [{ key, seasonNumber, label,
  hasContext, contextTargetLang, contextMatchesTarget }]`, per-season
  `contexts: { [seasonKey]: { profile, updatedAt, generatedAt, metadata } }`, and a
  compatibility `context` pointing at the first/default season record. `PUT /api/titles/:id/context`
  stamps the saved profile with the current `languageProfile.targetLang` when one is
  configured. Files include
  `path`, `relativePath`, `seasonNumber`, `episodeNumber`, `episodeLabel`, `exists`,
  `scanned`, `hasTargetSub`, `targetTracks`, selection fields, `tracks[]`
  (language/codec/title/dialogue/translatable/reason), `activeJobId`; `contextJobs` lists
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

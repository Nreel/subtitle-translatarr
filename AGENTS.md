# AGENTS.md

Guidance for coding agents working in this repository. Read the linked docs for detail
instead of re-deriving architecture from source.

## Project

Subtitle Translator is a self-hosted Docker web app that reacts to Sonarr/Radarr/Bazarr
webhooks, probes media for embedded/sidecar subtitles, generates per-season context/glossary,
translates through an ordered list of OpenAI-compatible backends, and writes translated
sidecar subtitles next to the video. Node 24 (CommonJS core/server) + static browser ES
modules; no runtime npm dependencies, no frontend build step. ffmpeg/ffprobe are required
at runtime.

Start here for details:
- [`docs/README.md`](docs/README.md) — documentation index and quick start.
- [`docs/architecture.md`](docs/architecture.md) — modules, data flow, persistence, auth.
- [`docs/configuration.md`](docs/configuration.md) — env vars, settings JSON, backend and
  context model settings/presets.
- [`docs/integrations.md`](docs/integrations.md) — Arr webhook events, API sync, Bazarr,
  path mappings, dynamic queue pruning.
- [`docs/translation-pipeline.md`](docs/translation-pipeline.md) — probing, batching,
  context modes, backend protocol, retries, output, live progress, performance tuning.
- [`docs/queue-and-backends.md`](docs/queue-and-backends.md) — durable queue, waiting for
  backends, live monitor, backend pool, failure handling.
- [`docs/api-reference.md`](docs/api-reference.md) — HTTP API and webhook endpoints.
- [`docs/deployment.md`](docs/deployment.md) — GHCR image, Docker Compose, deploy.sh, backups,
  release workflow, troubleshooting.
- [`docs/development.md`](docs/development.md) — layout, conventions, recipes, testing.
- For the optional Python companion, read [setup, API and tests](docs/inference-server.md). Keep its dependencies outside the Node image.
- For planned audio translation work, read [design](docs/inference-service.md) and [progress](docs/implementation-plan.md). Update the handoff after each milestone.

## Commands

From repository root:

```bash
npm test                                  # full suite (~15s; needs ffmpeg/ffprobe for some tests)
node --test test/config.test.js           # focused file
node --test --test-name-pattern="syncArr" test/app.test.js
npm start                                 # local server (default port 5760, DATA_DIR=./data)
DATA_DIR=./data PORT=5760 npm start
```

Frontend files are browser ESM (no bundler). Check syntax with:

```bash
node --input-type=module --check < src/web/js/views/settings-backends.js
```

When changing UI surfaces, verify in a real browser (settings/queue/title views); local
server + `admin`/`admin` login is enough, using a temp `DATA_DIR`.

## Architecture boundaries and what not to break

- **No runtime dependencies / no bundler**: core and server use Node built-ins; never add
  npm dependencies or a frontend build step without explicit request.
- **Single engine model**: all model requests go through `BackendPool` →
  `buildClient()` → `OpenAIClient` over `OpenAICompatibleClient` (`src/core/backends.js`,
  `openai-compatible.js`, `openai.js`). DeepL support was deliberately removed; do not
  reintroduce a parallel engine/client path.
- **Serialized LLM work**: queue concurrency is fixed at 1, `Worker.pump` runs one job,
  and LLM clients are sequential by default. Context jobs block translation jobs for the
  same title; one active translate job per file path; one active context job per title and
  season (context stored in `title.contexts[seasonKey]`, legacy `title.context` migrates).
  Do not add parallelism without explicit design approval.
- **Queue durability and dynamic pruning**: state persists in `state.json` (atomic
  temp+rename). Running jobs interrupted by shutdown are requeued on load. Arr/Bazarr
  updates must prune/adapt work: title delete removes title jobs; file delete removes
  file jobs; Bazarr target subtitle arrival removes waiting or cancels running translation
  and removes automatic context jobs for seasons with no files needing translation; full Sonarr/Radarr
  sync removes titles deleted upstream (`summary.removed`). Keep `Library.evaluateTitle`,
  `Queue.remove*`, `WebhookService.applyAction`, and `App.syncArr` in sync.
- **Backend settings schema** (`BACKEND_FIELDS`, `normalizeBackend`, `fingerprintFor`,
  `publicBackend`, UI `settings-backends.js`): any new backend/model field must be added
  in all of these plus `backendDraftPayload`/`collectBackendCard` and tests. Per-backend
  context sampling lives in `backend.contextSettings` and overrides global `context` for
  context jobs. Translation prompt customisation is `backend.systemPrompt` (placeholders
  `{{source}}`, `{{target}}`, `{{context}}`; default exposed as `promptDefaults.systemPrompt`).
  Context/glossary prompt customisation is `backend.contextSystemPrompt` (placeholders
  `{{source}}`, `{{target}}`, `{{metadata}}`; 12,000-char cap, empty uses the built-in
  `DEFAULT_CONTEXT_SYSTEM_PROMPT` exposed as `promptDefaults.contextSystemPrompt`; does not
  affect `contextSettings`).
  Existing API keys are preserved when omitted; public snapshots only expose
  `hasApiKey`/redacted fields.
- **Settings migrations**: normalize/clamp/migrate in `src/core/config.js`
  (`SettingsStore`), not in UI. Example: legacy `queue.retrySeconds` migrates to
  `queue.backendCheckSeconds` (default 60s, 5–300s). Never drop existing stored credentials.
- **Track selection**: `languageProfile.trackPreference` (`standard` default, `sdh`,
  `dialogue`, `first`) governs automatic picks among same-language tracks; ties use file
  order (embedded ordinal then sidecar filename). Forced/commentary dispositions/tokens
  mark non-dialogue; SDH/HI flags come from disposition/title/sidecar suffix and UI badges.
  Manual `manualTrackId` always wins. Bulk queueing uses
  `Library.queueMissingTranslations` / `POST /api/queue/missing` and only queues scanned
  files with a selected source track, deduping existing jobs.
- **Batching and live progress**: `buildBatches` in `pipeline.js` splits at scene gaps only
  for `contextMode === 'window'` with `resetContinuityAtScene`; otherwise pack across scene
  gaps up to `maxLines`/byte caps (removing per-scene tiny requests is a key speed fix).
  `pipeline` emits `line:start`/`lines:done`; `Worker` maps them to
  `job.progress.live = { active, results }`. Keep every `active.lines` row after request
  splitting and the complete last batch in `results`. `Queue.toView` and `dom.js buildProgress`
  consume that shape. Keep event names/shapes compatible or update both ends and tests.
- **Subtitle/path safety**: outputs are sidecars next to the video, unique names, atomic
  write (temp+rename); never overwrite an existing target subtitle; embedded tracks are
  not replaced. Store normalized POSIX paths; Arr path mappings use longest prefix
  (`mapArrPath`). Image-based subtitle codecs are unsupported (no OCR). ASS comments,
  effect/animation styles, vector drawings (`\p1`..), symbol/icon-font glyph events,
  music-only/glyph-garbage/no-letter lines are filtered in `src/core/subtitle/ass.js` and
  must never become translation units; parsed ASS keeps raw source lines/segments so
  serialization preserves header, styles, comments, drawings and event formatting while
  replacing only translated text; dialogue classification weights text length in `tracks.js`.
- **Job/stage observability**: every new queued action or long-running LLM stage (for
  example LLM source-language confirmation) must work like any other app action — update
  the active job `progress` (phase/message/backend) shown in the queue card and status
  bar, emit structured queue events for start/progress/success/fallback/error so they
  appear as status-bar notices and in Queue → History, attach errors to the job/event
  (`ok:false`, `error`) so they appear in History → Errors, and include `jobId` so events
  link to the job target. Do not add a new silent stage; update both core (worker/queue)
  and UI/status-bar classification, docs, and tests.
- **Availability monitoring**: shared `AvailabilityMonitor` (`src/core/availability.js`)
  backs both metadata providers and Arr connections. Keep safety guards: single-flight
  per target, sequential probes with a gap, 8 s request timeout, `60–86400 s` interval
  clamp (`0` disables), jitter, failure backoff up to 24 h, manual Test cooldown 5 s per
  target, unref'd timers, no secrets in health. Settings keys:
  `metadata.checkIntervalSeconds`, `arr.checkIntervalSeconds` (defaults 300 and 120 respectively). Health views:
  `metadata.health`, `arr.health` (settings) and `metadataHealth`, `arrHealth` (overview).
  New metadata providers must define a lightweight `probe`; Sonarr/Radarr probe
  `/api/v3/system/status`, Bazarr `/api/series?start=0&length=1`.
- **Library monitor mode & queue actions**: `library.monitorMode` (`monitored` default,
  `all`, `none`) is the sole gate for automatic translation queueing in webhooks/API
  sync/evaluation via `isTitleMonitored`/`isFileMonitored` (there is no `queue.autoTranslate`);
  `queue.autoContext` stays separate and also respects monitor eligibility. Manual
  per-file queueing and bulk queueing mark jobs `manual`/`userQueued`, ignore monitor mode,
  and are protected from monitor pruning; requeue honors monitor mode. Keep monitored
  flags, unmonitored pruning, same-path media upgrade stale sidecar backup,
  `clearQueue`/`requeueQueue`, and scan/notification events in sync across Library, Queue,
  App, views, and server routes. See [docs/integrations.md](docs/integrations.md),
  [docs/queue-and-backends.md](docs/queue-and-backends.md), and
  [docs/api-reference.md](docs/api-reference.md).
- **Secrets**: never expose backend `apiKey`, `sessionSecret`, Arr API keys, metadata
  credentials, or webhook tokens in public settings snapshots, logs, docs, or commits.
  `.env` and `data/` are gitignored; webhook URLs are displayed to authenticated UI only.

## Validation / definition of done

- Scale checks to the change: focused test files while iterating; run the full `npm test`
  before finishing shared core/server or multi-module changes. Test behavior changes and
  every explicit edge case from the request; use existing mock helpers
  (`test/helpers/mock-openai-compatible.js`, fixtures) rather than real networks/backends.
- Backend/webhook/pipeline/queue changes need tests in the corresponding
  `test/*.test.js` (`backends`, `openai-compatible`, `pipeline`, `arr`, `app`, `server`,
  `config`).
  Integration tests depending on ffmpeg skip automatically when tools are missing.
- Frontend changes: syntax-check ESM files and verify the actual rendered surface in a
  browser (settings tabs/badges, queue live preview, banners/status bar).
- **User-facing descriptions**: settings labels, descriptions, hints, help badges, and
  search index entries (`src/web/js/settings-search.js`) must be written for an average
  user, not developers: plain everyday language, short sentences, say what the feature
  does, when it runs/is needed (triggers), and what the user will see. Avoid unexplained
  jargon, internal job/state names, and implementation details; keep defaults, ranges,
  setup steps, and placeholder names needed to configure things. Any new setting/feature
  must update its visible description and matching search entry together.
- Do not run production deploy or create/push release tags unless the user explicitly
  asks. A container restart requeues the active translation job from the beginning.
- **Write for first-time users** in READMEs and user guides under `docs/`.
  Explain what each feature does, what is required and what is optional. Give
  steps in the order a new user follows them, using exact UI labels. Say where
  to run commands, which example values to replace and how to check success
  or recover from common errors. Link prerequisites before platform-specific
  steps. Keep advanced options separate and verify examples and links against
  the current app. Never assume the reader shares the developer's setup.
- Update `docs/` (and `README.md` for quick-start/user-facing changes) when behavior,
  settings, API routes, deployment, or release process changes. Keep `AGENTS.md` concise
  and pointing to docs instead of duplicating them.

## Release and deployment workflow

- CI: `.github/workflows/build.yml` runs tests + Docker build on `main`/PR.
- Release: pushing a `v*` tag runs `.github/workflows/release.yml`: tests, multi-arch
  Buildx push to `ghcr.io/nreel/subtitle-translatarr` (`version`, `major.minor`, `major`,
  `latest`), then creates a GitHub release. Keep `package.json` and `package-lock.json` in sync with
  `CHANGELOG.md`.
- Live server deploy in this workspace uses `bash deploy.sh` (SSH + source build; config in
  gitignored `.env`). GHCR users deploy via Docker Compose (`docker compose pull && docker
  compose up -d`); see `docs/deployment.md`.

## Repo map (where to look)

- Domain: `src/core/` (see module table in `docs/architecture.md`).
- HTTP/auth/API/webhooks: `src/server/index.js`; webhook payload normalization in
  `src/core/arr.js`, application in `src/core/webhooks.js`, Arr API sync in
  `src/core/arr-sync.js` + `App.syncArr`.
- Model clients/batching: `src/core/backends.js`, `openai-compatible.js`, `openai.js`,
  `model-presets.js`, `pipeline.js`, `worker.js`.
- Queue/state/settings: `src/core/queue.js`, `state.js`, `config.js`, `app.js`.
- Library/tracks/context/metadata: `src/core/library.js`, `tracks.js`, `scan.js`,
  `context.js`, `metadata.js`, `subtitle/`, `lang.js`; availability `availability.js`.
- UI: `src/web/js/main.js`, `store.js`, `dom.js`, `views/`; CSS in `src/web/css/`.
- Tests: `test/`; fixtures/helpers in `test/helpers/`.

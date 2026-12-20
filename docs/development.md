# Development

## Requirements

For the separate Python companion, see [Linux image and checks](inference-server.md#linux-image-and-checks). Run its HTTP tests with `python -m unittest discover -s inference-server` and syntax-check `inference-server/ui.js` with Node.

- Node.js 24 recommended (CI uses Node 24; `package.json` requires >=20).
- ffmpeg and ffprobe on PATH for probing/extracting subtitles and integration tests.
- No runtime npm dependencies; all core/server code uses Node built-ins. The browser UI is
  static ES modules with no bundler/build step.

## Commands

```bash
npm test                         # full test suite (node --test)
node --test test/app.test.js     # one test file
node --test --test-name-pattern="syncArr" test/app.test.js
npm start                        # node src/server/index.js
DATA_DIR=./data PORT=5760 npm start
```

Set `DATA_DIR` to an isolated directory for local runs. Login defaults to `admin`/`admin`
unless env vars are set. Some tests use `ffmpeg`/`ffprobe` fixtures and are skipped when
ffmpeg is unavailable; `test/helpers/fixtures.js` builds video fixtures and
`test/helpers/mock-openai-compatible.js` provides an OpenAI-compatible mock server with
scripted failure/drop/echo/shift behaviors.

## Repository layout

```text
src/core/       Node CommonJS domain logic (config/state/auth/queue/backends/worker/
                library/arr/webhooks/pipeline/context/metadata/ffmpeg/tracks/subtitle/...)
src/server/     HTTP server, session auth, API/webhook routing, static serving
src/web/        static HTML/CSS/ES-module UI (no build); views in js/views/
test/           node:test suites for core modules, server, and end-to-end app scenarios
docs/           user/operator/architecture documentation (see docs/README.md)
deploy/         compose template used by deploy.sh
.github/        workflows: build.yml (main/PR tests+build), release.yml (v* tag -> GHCR)
deploy.sh       SSH Docker deploy script
```

## Frontend architecture

- `src/web/js/main.js` bootstraps login/session, hash routing, overview polling (1.5s),
  header status, banners, queue badge, and activity bar.
- `src/web/js/store.js` holds client state; `views/*.js` render pages into `#view` and
  register `onOverview` callbacks for in-place updates.
- Settings UI keeps a draft copy (`state.settingsDraft`) and backend UI entries
  (`state.backendUi`); saving sends patches via `PUT /api/settings`.
- `settings-backends.js` manages shared runtime fields and Translation / Context glossary
  tabs; context sampling is stored in `backend.contextSettings`.
- `dom.js` contains DOM helpers, progress + live preview rendering, badges, toasts.
- No secrets are placed in frontend code; backend API keys use password inputs +
  `hasApiKey` flags.

## Core conventions and invariants

- **Settings mutations** go through `SettingsStore.save()`/`normalize*` helpers; defaults,
  clamping, migrations, and redaction belong there, not in views. Adding fields requires
  updating defaults, normalize, snapshot/public redaction, fingerprint if backend-related,
  UI draft/save, and tests.
- **State mutations** go through `Queue`, `Library`, `StateStore` and are persisted via
  `persistNow`/`persistSoon`; state writes and sidecar writes are atomic (temp + rename).
- **Queue/worker**: LLM execution is serialized at 1 job/request (`Worker.pump`,
  `client.sequential`); context jobs block translation jobs for the same title; a file may
  have only one active translate job. Unavailable backend keeps jobs waiting and schedules
  a retry after `queue.backendCheckSeconds`.
- **Backends**: all model traffic goes through `BackendPool` → `buildClient()` →
  `OpenAIClient` (which extends `OpenAICompatibleClient`). DeepL was removed; do not
  reintroduce a parallel engine path. Per-backend context settings override global
  `context` sampling; `systemPrompt` is a per-backend translation template.
- **Model presets**: define once in `src/core/model-presets.js`; browser receives
  serialized `modelPresets` through settings snapshot. Task preset defaults live in
  `TASK_SAMPLING_PRESETS` and UI.
- **Translation pipeline**: `buildBatches` only splits at scene gaps for `window` mode
  with `resetContinuityAtScene`; otherwise lines pack across scenes up to caps. Live events
  (`line:start`, `lines:done`) feed `progress.live`. Map the client's request indices
  to track line numbers after splitting. Check that every active row and every result
  from the last completed batch survives the overview and browser rendering. Test
  short final batches, glossary retries and single-line agreement corrections with
  `test/pipeline.test.js`, `test/openai-compatible.test.js`, `test/speakers.test.js`
  and `test/app.test.js`.
- **Arr dynamic queue**: normalization is pure in `arr.js`; side effects live in
  `WebhookService.applyAction` / `Library.evaluateTitle` / `Queue.remove*`. New events
  should produce actions and tests, including queue cleanup semantics (title/file delete,
  rename, Bazarr target subtitle arrival, context auto-prune when no translation needed,
  and sync deletion).
- **Paths**: stored paths are normalized POSIX (`normalizePath`), mappings use longest
  prefix (`mapArrPath`), output sidecars go next to the video with deduplicated names.
- **Secrets**: never expose `apiKey`, `sessionSecret`, metadata credentials, or Arr keys
  in public snapshots/logs/docs; `.env` and `data/` are gitignored.

## Testing guidance

- Add or update tests for every behavior change, including edge cases named in the
  request. Unit tests for pure helpers; `app.test.js` for end-to-end app/queue/webhook/
  restart flows; `server.test.js` for HTTP/auth routes; `pipeline.test.js` and
  `openai-compatible.test.js` for translation/model behavior; `arr.test.js`/`arr-sync.test.js`
  for Arr payload/API mapping.
- Prefer focused test runs while iterating, then run the full suite before finishing a
  change. Use mock server helpers instead of real network/backends; integration fixtures
  use local ffmpeg and temp directories.
- Frontend modules are ESM; verify syntax with
  `node --input-type=module --check < src/web/js/<file>.js` and verify UI behavior in a
  real browser when touching settings/queue/title views.

## Adding features — checklists

### New backend setting

1. Add to `DEFAULTS`/normalizer in `config.js` (and `BACKEND_FIELDS` + `normalizeBackend`
   + `fingerprintFor` in `backends.js` if per backend).
2. Pass through `buildClient()` to `OpenAIClient`/`OpenAICompatibleClient` if it affects requests.
3. Add UI control to the correct tab in `settings-backends.js`, include in
   `backendDraftPayload` and `collectBackendCard`.
4. Update docs (`configuration.md`) and tests (normalization, fingerprint, request body,
   UI behavior where applicable).

### New Arr webhook event

1. Add pure normalization in `arr.js` (`normalizeSonarr`/`normalizeRadarr`/`normalizeBazarr`).
2. Handle action types in `webhooks.js` `applyAction`, updating library/queue as needed.
3. Add tests in `test/arr.test.js` and `test/app.test.js` (including queue pruning).

### New metadata provider

1. Add adapter (search/fetch) and descriptor in `metadata.js` (`PROVIDER_CONFIGS`), including a lightweight `probe` function for availability checks.
2. Ensure credentials fields work with generic settings metadata credentials handling and add probe tests in `test/metadata.test.js`.
3. Update docs and tests.

### New API route

1. Add handler in `src/server/index.js` (session check unless webhook/public).
2. Add client method/call in `src/web/js` if used by UI.
3. Document in `docs/api-reference.md`; add `test/server.test.js` coverage.

## Release/deploy process

- Keep `package.json`, `package-lock.json` and `CHANGELOG.md` on the same semver release.
- Pushing a `v*` tag triggers `.github/workflows/release.yml`: tests, multi-arch Docker
  build/push to `ghcr.io/nreel/subtitle-translatarr` (`version`, `major.minor`, `major`,
  `latest`), and GitHub release creation.
- `deploy.sh` is for SSH source builds; GHCR users pull the published image with Compose.
- Do not push tags/deploy without explicit intent; a container restart requeues any running
  job from the beginning.

## Documentation map

- User/operator docs: `docs/README.md`, `configuration.md`, `integrations.md`,
  `translation-pipeline.md`, `queue-and-backends.md`, `api-reference.md`,
  `deployment.md`.
- Agent instructions: `AGENTS.md` (root).
- Keep README concise and link into `docs/` for detail; update docs when user-visible
  behavior, settings, APIs, or deployment changes.

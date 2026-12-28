# subtitle-translatarr documentation

## First time here?

Start with **one file** from Sonarr or Radarr. After each step, check
the result before enabling the next feature.

| Step | What you should see |
| --- | --- |
| 1. [Install subtitle-translatarr](../README.md#install-the-app) | You can sign in on port 5760. |
| 2. [Connect a model and translate one file](../README.md#translate-one-file) | You can preview the original text and find a new subtitle beside the video. |
| 3. [Add character context](workflows.md#add-character-context) | The request preview includes the names and terms you saved. |
| 4. [Optional voice and speech setup](model-setup.md#2-install-the-companion-once) | **View audio analysis** shows voice groups or recognized speech. |
| 5. [Automate imports](workflows.md#automate-new-imports) | A new eligible import appears in **Queue → History**. |

[Workflows and troubleshooting](workflows.md) · [Screenshots](screenshots/README.md)

## Quick links

| I want to… | Read |
| --- | --- |
| Choose a translation backend and connect optional audio | [Model setup from scratch](model-setup.md) |
| Understand how the app is put together | [Architecture](architecture.md) |
| Configure languages, backends, models, queue, metadata, connections | [Configuration](configuration.md) |
| Connect Sonarr, Radarr, and Bazarr | [Arr integrations](integrations.md) |
| Install audio analysis | [Download models first](../inference-server/README.md#download-the-models-once) · [Linux Docker](../inference-server/README.md#linux-compose) · [Docker Desktop](../inference-server/README.md#docker-desktop-on-windows) · [Native Linux](../inference-server/README.md#linux-with-python) · [Windows](../inference-server/README.md#windows) |
| Choose audio options and check results | [Audio guide](audio-analysis.md) · [Shared GPU example](audio-analysis.md#tested-hardware-and-models) |
| Understand track selection, context, batching, translation, retries, output | [Translation pipeline](translation-pipeline.md) |
| Understand queued jobs, waiting for backends, live monitoring, dynamic pruning | [Queue & backends](queue-and-backends.md) |
| Call the HTTP API | [API reference](api-reference.md) |
| Deploy with Docker Compose, GHCR, SSH, backups, HTTPS | [Deployment](deployment.md) |
| Develop, test, and release changes | [Development](development.md) |
| Run the companion dashboard or integrate its API | [Inference Server](inference-server.md) |
| Package, install or roll back the companion separately | [Standalone ZIP](inference-server.md#standalone-package) · [Installation guide](../inference-server/README.md) |
| Try speech recognition with Qwen | [Queue setup, API and cache](inference-server.md#speech-recognition) |
| Choose settings from the translation tests | [Research summaries](../research/README.md) · [Tested Gemma settings](translation-results.md) |
| Compare context size, low thinking and speech | [Context windows up to 128K](../research/context-size.md) · [Thinking and audio](../research/thinking-and-audio.md) |
| Compare scene review and audio-only subtitles | [Local quality trial](scene-evaluation.md) |
| Compare Gemma settings and listener accuracy | [Dialogue benchmark](dialogue-benchmark.md) |
| Follow planned audio translation work | [Inference design](inference-service.md) · [Milestones and handoff](implementation-plan.md) |
| Work in this repo as a coding agent | [`../AGENTS.md`](../AGENTS.md) |

## Pull and run the published image

Start with the [quick start](../README.md#quick-start). Run these commands
in the folder with the app’s `docker-compose.yml` after setting private login
details and mounting your media. The companion has a separate Compose project.

```bash
mkdir -p data
docker compose pull
docker compose up -d
```

Images are published to `ghcr.io/nreel/subtitle-translatarr`:

- `latest` — current main release
- `2.16.0` pins this version. `2.16` and `2` follow later matching releases.

For the repository template, set `SUBTITLE_TRANSLATOR_TAG=2.16.0` in the environment or edit `docker-compose.yml` to
pin a version. The container runs as UID 1000 (`node`); `./data` must be writable by that
user.

Open `http://localhost:5760`. Sign in as `admin` with the password you set in `.env`. Existing accounts keep their stored credentials.

## Core capabilities

- **Arr webhooks** — Sonarr/Radarr import, upgrade, rename, add, and delete events create
  or remove titles/files and adapt the queue; optional Bazarr notifications prune work
  when target subtitles arrive. Sonarr/Radarr emit no webhook for monitored/unmonitored
  toggles or Season Pass.
- **Full library sync** — optional Sonarr/Radarr API connections pull all series/movies
  and file lists on startup, manual **Pull from Sonarr/Radarr**, and periodically on
  **Settings → Connections → Arr sync & availability check interval (seconds)**
  (`arr.checkIntervalSeconds`). Periodic sync picks up newly added titles,
  monitored/unmonitored changes (including Season Pass), file updates, and upstream
  deletions, pruning/queueing eligible work; a successful sync removes deleted titles
  together with their queued work. The same interval controls Arr availability probes;
  `0` disables both.
- **Subtitle probing** — ffprobe detects embedded text/image subtitle streams and sibling
  sidecar files; text subtitles are parsed as SRT/ASS/VTT and rebuilt with original cue
  timings. Tracks are classified as dialogue/non-dialogue, forced, SDH/HI and commentary;
  the language profile chooses a track preference (`standard`, `sdh`, `dialogue`, `first`).
- **Bulk queueing** — Queue page **Queue missing translations** and per-title card
  **Queue missing (N)** queue all scanned files missing target subtitles, even in manual
  (`none`) monitor mode, and mark those jobs `userQueued` so monitor reconciliation does
  not prune them. **Clear queue** and **Requeue items** maintain active work; requeue
  honors the library monitor mode and current language profile.
- **Library monitor mode** — Settings → Connections is the sole control for automatic
  translation queueing: automatic work follows Sonarr/Radarr monitored flags (default),
  covers all items, or is manual only; **Auto context** remains a separate setting that
  also respects monitor eligibility. Monitoring changes and same-path media upgrades (old
  target sidecars moved to `.stale-*.bak`) trigger queue pruning/requeueing.
- **Scans and notifications** — Titles page **Rescan all files** forces a full rescan
  alongside unscanned-only **Scan all files**; background and per-title scans show
  progress/events in the status bar and Queue tab, and language-profile changes show an
  inline prompt to requeue. Settings → Status bar configures notification duration and
  per-category visibility toggles (jobs, scans, status, webhooks, integrations, queue
  events, app notifications).
- **Availability monitoring** — Settings → Metadata and Settings → Connections test and
  periodically ping metadata sources and Sonarr/Radarr/Bazarr connections with safe
  intervals/backoff and show Available/Alive badges with latency and errors. The Arr
  interval (**Arr sync & availability check interval (seconds)**) also schedules the
  periodic Sonarr/Radarr library sync described above.
- **Context & glossary** — metadata providers (AniList, Jikan, TMDB, TVmaze, OMDb) plus
  sampled subtitle lines generate editable per-season context, characters, terminology and
  style rules.
- **[Audio analysis](audio-analysis.md)** — connect an optional pyannote service, choose matching subtitles and set offline behavior.
- **Speaker identification** — use embedded character labels, edit relationships
  in season profiles and optionally match speakers and listeners with a local model.
  See [speaker settings](configuration.md#speaker-identification) and
  [Language-specific agreement checks](translation-pipeline.md#speaker-and-listener-hints).
- **Backend priority queue** — ordered OpenAI-compatible backends (local servers or hosted
  APIs). Offline backends leave jobs queued/waiting; the queue re-checks them on the
  configured interval.
- **Per-backend translation and context/glossary model settings** — independent sampling,
  thinking, context budget, advanced sampling, Extra JSON, editable translation system
  prompt, and model/task presets.
- **Durable, serialized queue** — one LLM job/request at a time, jobs survive restarts,
  active cards show all lines in the current request and previous completed batch,
  new backends default to eight lines per translation request, and deletions/
  target subtitles prune obsolete work automatically.
- **Secure single-user web UI** — scrypt-hashed password, HMAC-signed session cookie,
  login rate limiting, CSP/security headers, redacted API keys in settings snapshots.

## Repository at a glance

```text
src/
  core/       domain logic: config, state, queue, library, backends, worker, pipeline,
              context, metadata, arr/webhooks, ffmpeg/subtitle probing
  server/     HTTP server, auth/session handling, static files, API and webhook routes
  web/        static browser UI (ES modules, CSS, no build step)
inference-server/  optional Python audio service, dashboard and Compose files
test/         node:test unit/integration tests and mock Arr/OpenAI-compatible helpers
deploy/       deploy.sh template compose file
.github/      build (main/PR) and release (v* tag -> GHCR + GitHub release) workflows
docs/         these documentation pages
```

For a detailed map see [Architecture](architecture.md) and
[Development](development.md).

# Subtitle Translator

A self-hosted Docker web app that automatically translates TV and movie subtitles when
Sonarr, Radarr, or Bazarr report new or changed media. It inspects video files for
embedded subtitle streams and sibling sidecar subtitle files, translates into your
target language through an OpenAI-compatible backend, and writes the result next to the
video file.

**Start here for local models:** [Install Gemma, Community-1 and speech recognition](docs/model-setup.md).
For everyday use see [Start and stop Inference Server](inference-server/README.md#already-installed-start-here).
The [Windows and Ubuntu example](docs/audio-analysis.md) covers hardware and tuning.
It includes a [tested PolyStrata configuration on a 16 GB RTX 5070 Ti](docs/audio-analysis.md#tested-hardware-and-models),
how to leave GPU memory for voice analysis, and results from subtitle tests.
The [Inference Server dashboard](docs/inference-server.md) shows live audio progress and lets you cancel an analysis.
Use the [standalone installation guide](inference-server/README.md) for native Windows or Linux Compose with CPU or NVIDIA GPU.
[Speech recognition](docs/inference-server.md#speech-recognition) is an optional queue step. Keep existing subtitle timings and see both sources in Active jobs. [Wrapped dialogue](docs/translation-pipeline.md#speaker-and-listener-hints) shares a single transcript across its lines when they fit in one request.
Repeat translations [reuse saved audio](docs/audio-analysis.md#saved-voice-timings), even when the audio service is offline. Choose fresh analysis for a single file when needed.
Select a subtitle track to [inspect saved cues and preview the first translation request](docs/audio-analysis.md#inspect-an-episode).
The companion supports [Qwen3-ASR and multilingual Whisper Tiny](docs/model-setup.md#change-the-speech-model).
With context enabled, [surrounding dialogue](docs/translation-pipeline.md#surrounding-dialogue) shows the translator which lines belong together and who speaks when known. Suspicious shifts between cues trigger a retry.
With speaker identification enabled, [episode cast matching](docs/translation-pipeline.md#episode-cast-matching) can recognize alternative names and fill gaps in generated casts without editing your season cards.
With audio enabled, [automatic grouping](docs/queue-and-backends.md#automatic-audio-groups) starts a single episode immediately and processes backlogs in groups of up to four.

## What it does

- **Webhook-driven processing** — Sonarr and Radarr lifecycle events (add/import/upgrade/rename/delete)
  trigger work without a manual folder scan. Sonarr/Radarr do not send webhooks for
  monitored/unmonitored-only changes or Season Pass; configure the optional API connection
  so periodic Arr sync picks those up. Bazarr notifications are optional.
- **Full library title + file list** — optional Sonarr/Radarr API connections list all
  series and movies with posters, search, kind filters and sorting, including each title's
  episode/movie file entries from the arr APIs. Startup sync, manual **Pull from
  Sonarr/Radarr**, and periodic sync on **Settings → Connections → Arr sync &
  availability check interval (seconds)** refresh titles, files, monitored flags, file
  updates/deletions, and newly monitored/eligible work. Sonarr/Radarr do not webhook
  monitored-state-only changes (monitored/unmonitored toggles or Season Pass), so the
  periodic API sync is what picks those up automatically. Imported files are listed
  immediately as **Not scanned yet**; subtitle tracks/sidecars are probed by **Rescan
  title** or by webhook events, which keeps large libraries from being probed or queued
  all at once.
- **Subtitle detection** — ffprobe reads embedded subtitle streams and sibling sidecar
  files. A target-language subtitle that already exists is left alone.
- **OpenAI-compatible backends** — configure an ordered priority list of OpenAI-compatible
  endpoints (local servers or hosted APIs). When a backend is offline, queued jobs wait
  instead of failing.
- **Durable queue** — jobs are persisted in the data directory with progress reporting,
  automatic retry, and manual cancellation. Queue state survives restarts.
- **Library monitor mode** — controls automatic translation queueing: choose whether
  automatic work follows Sonarr/Radarr monitored flags (default), covers all items, or is
  manual-only (Auto context stays a separate setting); queue pruning reacts to monitoring
  changes and same-path media upgrades/redownloads while manual bulk jobs stay protected.
- **Queue maintenance & scans** — Queue page **Clear queue** and **Requeue items**
  (honoring the current monitor mode and language profile), language-profile change
  requeue prompt, full **Rescan all files** on the Titles page, and scan status/events in
  the status bar and Queue tab.
- **Live translation** — Active jobs show every line in the current request with available speaker details and the complete previous batch alongside its translations. New backends default to eight lines per request.
- **[Search saved history](docs/queue-and-backends.md#browsing-history)** by title, episode, message or error across up to 200 completed jobs and 100 events.
- **Optional audio analysis** — [run pyannote on a separate PC](docs/audio-analysis.md) or [load models one at a time on a shared GPU](inference-server/README.md#model-memory). Enable **Use audio to identify speakers** in Settings → Audio analysis and add the spoken language to Language profile → Source languages. Matching subtitles take priority. When enabled, the header shows audio availability and CPU or GPU mode.
- **Forms of address** — where supported, choose formal or informal speech for each speaker and listener in Edit context. Add a separate rule for replies. Enable speaker identification or audio analysis to match both people. The app checks conflicting pronouns and flags uncertain fixes in Queue history.
- **Speaker identification** — under Settings → Language profile, enable **Identify speakers and listeners before translation** for an extra dialogue pass. The server reads subtitle labels offline and waits for your model to match dialogue to saved characters. Edit relationships and speech in the season’s character cards. With context enabled, supported targets get extra gender agreement checks for known speakers and listeners. [Dialogue checks](docs/translation-pipeline.md#speaker-and-listener-hints) can recover a named listener and reuse short repeated terms across batches.
- **Per-season context** — translation context, characters, and glossary are generated
  per season of a series (per title for movies) from metadata sources, auto-generated for
  every season missing the current target language, and can be reviewed/edited/generated
  via per-season tabs before or after translation.
- **Source availability monitoring** — Settings → Metadata and Settings → Connections can
  test metadata providers and Sonarr/Radarr/Bazarr API connections on demand or on a safe
  configurable interval (2 minutes for Arr, 5 minutes for metadata by default) and show Available/Alive badges,
  latency, last check and errors.
- **Single-user login** — password-protected web UI with credentials hashed using scrypt.

## Quick start

### Pull the published release image (recommended)

```bash
mkdir -p data
docker compose pull
docker compose up -d
```

This pulls `ghcr.io/nreel/subtitle-translatarr:latest`. Pin a release with
`SUBTITLE_TRANSLATOR_TAG=2.15.0 docker compose pull` (or edit the image tag in
`docker-compose.yml`).

### Build from source

```bash
mkdir -p data
docker compose up -d --build
```

Open `http://localhost:5760` and log in with the configured credentials. Full deployment
and configuration documentation is in [`docs/`](docs/README.md).

The container runs as the unprivileged `node` user (UID 1000). The bind-mounted `./data`
directory must be writable by that user:

```bash
mkdir -p data
sudo chown -R 1000:1000 data
```

If you change `AUTH_USERNAME`/`AUTH_PASSWORD`, set them in your shell or `.env` file
before starting Compose. The default password is `admin`; change it before exposing the
service.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `5760` | HTTP port the web server listens on. |
| `DATA_DIR` | `/data` (image), `./data` (local) | Directory holding `settings.json` and `state.json`. |
| `AUTH_USERNAME` | `admin` | Initial web UI username. |
| `AUTH_PASSWORD` | `admin` | Initial web UI password. Change this from the default. |
| `TZ` | system time | Optional timezone for logs and scheduling. |

The data directory contains `settings.json` (including hashed credentials and backend API
keys) and `state.json` (queue and per-title state). Back up and protect this directory.

ffmpeg and ffprobe are installed in the image and required at runtime.

## Media mounts and path mapping

Subtitle files are written next to their video files, so media directories must be mounted
into the container with read and write access for the container user (UID 1000).

Use the **same mount paths inside this container as inside Sonarr/Radarr**, for example:

```yaml
volumes:
  - ./data:/data
  - ./media/tv:/tv
  - ./media/movies:/movies
```

If your paths differ, configure the path mappings in **Settings → Connections** so incoming
webhook paths can be translated to the paths visible inside this container.

Make sure mounted media directories and files are readable and writable by UID 1000:

```bash
sudo chown -R 1000:1000 /path/to/media
```

## First login

1. Start the container with `AUTH_USERNAME` and `AUTH_PASSWORD` set (or the defaults).
2. Open `http://<host>:5760`.
3. Sign in with those credentials.
4. Change the password under **Settings → Account** if you are using the default.

## Settings guide

### Language profile

- **Target language** — the language subtitles are translated into.
- **Source language priority** — ordered list used to choose which existing subtitle
  track to translate when a file has several.
- **Subtitle track preference** — when several tracks share a source language: `standard`
  (prefer normal dialogue, avoid SDH/HI/forced/commentary), `sdh` (prefer SDH/HI), `dialogue`
  (any dialogue), or `first` (first matching track in file order). Ties pick embedded
  streams by stream order then sidecar files alphabetically; manual selection overrides.
  Forced and commentary tracks are treated as non-dialogue; SDH/HI is detected from
  embedded dispositions, titles, or sidecar filename suffixes and shown as badges.
- **How the app sends source language to LLM** — `Language tag` (track metadata/sidecar
  filename) or `Guess from subtitle text` (app language detection on the subtitle lines).
  Guess mode also unlocks **Use LLM for language checks — confirm source language before
  translation and verify target subtitles** (off by default). Translation history rows show
  the picked source track, any detected language and whether the app or LLM detected it,
  and the language sent to the LLM.
- **Check existing target-language subtitles** — off by default. When enabled, language-check
  jobs verify target subtitles already present (sidecars and embedded tracks) against their
  text. Default identification is app-level detection; when **Use LLM for language checks**
  is enabled, the LLM identifies the language and app detection cross-checks its answer.
  **Target verification scope** defaults to **Only monitored episodes** (titles/files
  monitored in Sonarr/Radarr; missing flags count as monitored) and can be changed to
  **All episodes** to include unmonitored titles/files. Results appear in Queue history,
  the status bar, and on the episode card; mismatch/ambiguous/unknown results are surfaced
  as errors/notices.
- **Output format** — `.ass` (default) or `.srt`. Output is always written as a sidecar
  file next to the video; existing target-language subtitles in any format are detected and
  skip automatic/bulk translation. Mismatched target sidecars replaced via **Queue language
  mismatches** are moved aside to `.mismatch-<timestamp>.bak` files (never overwritten). An
  existing target subtitle can be explicitly replaced with **Re-translate** on the episode
  card: the old sidecar is kept as a `.replaced-<timestamp>.bak` backup (never overwritten),
  the new translation becomes the sidecar, and embedded target tracks are left untouched.
- Saving a changed language profile records an in-app notification and shows an inline
  **Requeue items** prompt so existing work can be requeued for the new target language and
  profile.

### Backends

- Add one or more OpenAI-compatible endpoints with base URL, model, and optional API key.
- Backends are tried in priority order.
- Shared batching controls: **Context mode** (**Every prompt** = `system`, **Conversation** = `window`, **No context** = `none`), **History
  lines** (continuity pairs kept in `window` mode), **Max lines per request** (batch size
  cap), and **Context budget** (cap the model context window; blank uses auto).
- Per-backend **Translation** and **Context / glossary** tabs store independent model
  settings: sampling temperature, thinking effort, **Advanced sampling** (Top P, Top K,
  presence/frequency penalties, seed, Extra JSON), plus **Translation preset**,
  **Context/glossary preset**, **Apply model preset** and **Reset to model defaults**.
- The **Translation** tab also displays and edits that backend's **System prompt**
  template (`{{source}}`, `{{target}}`, `{{context}}` placeholders, Reset to default, and
  a "How to edit" explanation). Blank/unchanged uses the built-in prompt.
- The **Context / glossary** tab displays and edits the backend's context/glossary
  generation system prompt (`contextSystemPrompt`; same 12,000-char limit and
  blank-uses-default behavior). It supports `{{source}}`, `{{target}}` and `{{metadata}}`
  placeholders (the metadata instructions paragraph, adapting to whether title metadata is
  supplied) plus **Reset to default**, visible placeholder/JSON-contract help, and an
  expandable **What corresponds to what in this prompt** guide. Keep the JSON-only reply
  instruction when customising; metadata and subtitle lines are still sent in the separate
  user message JSON, and context sampling settings are unaffected.
- Both prompt fields are searchable from **Search settings…**.
- Small **?** badges next to Context mode, History lines, Max lines per request and Extra
  JSON explain each setting on hover or keyboard focus.
- **Backend online check interval (seconds)** — in **Settings → Backends**, how often to
  re-test backends while queued jobs wait for one to come online and for idle backend
  health checks (5–300 seconds; default **60 seconds**; setting key
  `queue.backendCheckSeconds`). New work is tried immediately when queued.
- When all backends are unreachable, jobs remain queued and are retried later rather than
  dropped.
- API keys are stored in `settings.json` in the data directory.

### Queue

Automatic translation queueing has no separate toggle: it follows the **Library monitor mode** below (`monitored`/`all` queue automatic work for eligible items; `none` is manual-only). **Auto context** remains its own setting and still respects monitor-mode eligibility.

- **Auto context** — automatically queue context/glossary generation for every title and season that needs translation and lacks a context profile for the current target language (including stale profiles from another target language); seasons with no eligible files under the monitor mode are skipped by auto context.
- **Clear queue** — removes all active jobs (queued jobs move to history as cancelled; running jobs are cancelled).
- **Requeue items** — clears active jobs and requeues missing translations for the current library monitor mode and current language profile, plus an auto-context sweep when Auto context is enabled. Use it after changing the monitor mode or language profile.
- **Library monitor mode** — configured in **Settings → Connections** (replaces the former Auto translate toggle):
  - **Only items monitored in Sonarr/Radarr (default)** — automatic work applies only to monitored titles/files (missing monitored flags are treated as monitored for backward compatibility).
  - **All items in Sonarr/Radarr** — automatic work applies everywhere regardless of monitored flags.
  - **None — manual queueing only** — nothing is auto-queued; automatic active jobs for unmonitored work are pruned, while manual queue/selection actions and user-queued bulk jobs still work and are protected from monitor pruning until cancelled, a target subtitle arrives, or the file/title is deleted.
  
  Webhooks and API sync carry the monitored flags; when a file becomes unmonitored, its automatic active jobs are removed while manual and user-queued bulk jobs remain. Same-path media updates/upgrades move old target-language sidecars aside to `.stale-<timestamp>[-n].bak`, replace active jobs, and queue a fresh translation when eligible, recording a `file-updated` notification.
- **Queue context links** — each translation queue item shows which title/season context it uses and links straight to that season's Context & glossary tab in the title card.
- **Concurrency** — fixed at 1: one LLM request runs at a time (context and translation never run in parallel).
- **Live line monitor** — active jobs show each numbered line sent to the model,
  including smaller retries, and the last full batch of source and translated text.
  The page refreshes every 1.5 seconds, so fast requests can finish between refreshes.
- **Bulk queue missing translations** — **Queue missing translations** on the Queue page
  queues every scanned file across all titles missing a target subtitle; each title card
  has a **Queue missing (N)** button for that title only. On a title page, the Files list
  has per-file **Select** checkboxes, **Select all missing**, and **Queue selected (N)**
  using each file's language-profile/auto-selected (or manually chosen) track. Unscanned/
  no-source files are skipped and reported. Manual bulk queueing works in any monitor
  mode (including `none`) and its jobs survive monitor-mode pruning until cancelled, a
  target subtitle arrives, or the file/title is deleted. Bulk queueing skips files that
  already have a target subtitle; use per-file **Re-translate** to replace one (keeps the
  old subtitle as a `.bak` backup; embedded tracks are untouched).
- **Queue language mismatches** — **Queue language mismatches** on the Queue page (and
  **Queue mismatch translation** on an episode card whose verification status is
  `mismatch`) queues translations for scanned files whose verified target subtitle is
  actually in another language. When the mismatched track was mislabeled as the target,
  its detected language is used as the translation source. Existing mismatched target
  sidecars are moved aside to `.mismatch-*.bak` after a successful replacement instead of
  being overwritten.
- **Dynamic queue management** — waiting/running jobs are pruned when Sonarr/Radarr
  delete titles or files, rename files, when monitored flags/monitor mode change, or when
  Bazarr reports a target-language subtitle arrived; a full Sonarr/Radarr sync also
  removes titles deleted upstream and their queued work. Manual and `userQueued` bulk
  jobs are not pruned by monitor reconciliation until cancelled, a target subtitle
  arrives, or the file/title is deleted.
- Pending and running jobs can be cancelled from the queue view; each item shows progress and
  status.

### Metadata sources

Choose the providers used to look up title information and generate context. Supported
providers include AniList, Jikan (MyAnimeList), TMDB, TVmaze, and OMDb. Some providers
require API keys.

### Connections

- Copy webhook URLs and tokens for Sonarr/Radarr (and optionally Bazarr).
- Optionally add Sonarr/Radarr **API connections** (URL + API key from Settings → General →
  Security) for the **Pull from Sonarr/Radarr** button, startup title sync, and periodic
  full-library sync on **Settings → Connections → Arr sync & availability check interval
  (seconds)**. Recommended if you want monitored/unmonitored toggles and Season Pass
  changes picked up automatically, because Arr webhooks do not emit events for those.
- Configure path mappings between what Sonarr/Radarr report and the paths mounted in this
  container.
- Choose the **Library monitor mode** (monitored-only default, all items, or manual-only)
  for automatic queueing and context work.
- Optional Bazarr notification setup details are below.

### Status bar

**Settings → Status bar** controls the bottom-right status bar:

- **Notification display duration** (`statusBar.notificationSeconds`) — how long transient
  notifications stay visible (1–300 seconds; default 10 seconds), with countdown bars and
  queued bursts.
- **Visibility toggles** (`statusBar.show`, all enabled by default) — **Active job &
  recovery progress** (`jobs`), **Disk scans** (`scans`), **Waiting / queued / idle
  status** (`status`), **Webhook events** (`webhooks`), **Integration events**
  (`integrations`), **Queue events** (`queue`), and **App notifications**
  (`notifications`). Turning a category off hides those rows in the status bar without
  disabling the underlying jobs or events; duration still applies to transient
  notifications.

### Account

Change the web UI username and password. Credentials are stored hashed with scrypt.

## Webhook setup

Webhook URLs use the form:

- Sonarr: `http://<host>:5760/hooks/sonarr/<token>`
- Radarr: `http://<host>:5760/hooks/radarr/<token>`
- Bazarr: `http://<host>:5760/hooks/bazarr/<token>`

Each source has its own webhook token (the 48-character value after the source name in the
URL), shown separately under **Settings → Connections**. These webhook tokens are secrets and
are **not** Sonarr/Radarr/Bazarr API keys. Use **Regenerate** next to a token to replace it on
demand; the old URL stops working immediately, so update that source's webhook URL afterward.
Sonarr/Radarr/Bazarr API keys are configured separately in the API connection cards.

**Webhooks vs API sync:** Sonarr and Radarr webhooks cover only the lifecycle events
listed below. They do **not** fire when you only toggle monitored/unmonitored on a series,
season, or episode, or when you run a Season Pass. Those changes are picked up by the
Sonarr/Radarr API library sync — startup, manual **Pull from Sonarr/Radarr**, and the
periodic full-library sync on **Settings → Connections → Arr sync & availability check
interval (seconds)** (`arr.checkIntervalSeconds`). That one interval also controls Arr
availability health probes; `0` disables both. Periodic sync refreshes newly added titles,
monitored/unmonitored flags, file updates/renames/deletions, prunes automatic work for
newly unmonitored items, and queues/fast-scans newly eligible ones. Without an API
connection, only lifecycle webhooks update monitored state.

### Sonarr

In Sonarr, open **Settings → Connect → Webhook** (or add a Webhook connection) and enter
the Sonarr webhook URL. Enable these events:

- On Import
- On Upgrade
- On Rename
- On Series Add
- On Series Delete
- On Episode File Delete

The built-in **Test** button is supported.

Do **not** also enable **On Import Complete**: Sonarr fires it for the same import alongside
**On Import**, sending a second `Download` webhook and recording duplicate events. The app
already handles multi-file imports from **On Import** payloads (and import-complete payloads
if they are sent).

### Radarr

In Radarr, open **Settings → Connect → Webhook** and enter the Radarr webhook URL. Enable
these events:

- On Import
- On Upgrade
- On Rename
- On Movie Added
- On Movie Delete
- On Movie File Delete

The built-in **Test** button is supported.

### Bazarr (optional)

Bazarr is not required: the app checks for a target-language subtitle before each
translation, so existing subtitles are respected even without a Bazarr connection.
Translated outputs use standard sidecar names (`<video>.<lang>.ass` / `.srt`) beside the
video; Bazarr can also index them via its disk scan.

For two-way communication without scan delays:

1. **App → Bazarr:** add a Bazarr API connection in **Settings → Connections** using
   Bazarr's URL (`http://<host>:6767`) and its API key from
   **Bazarr → Settings → General → Security → API Key**. This key is separate from the
   webhook token. After writing a translated sidecar the app immediately calls Bazarr's
   `PATCH /api/series` or `/api/movies` `scan-disk` action for that title, so Bazarr
   indexes the new subtitle right away instead of waiting for its scheduled disk scan.
2. **Bazarr → App:** in Bazarr open **Settings → Notifications → Apprise**, add a JSON
   notification URL below, and enable subtitle downloaded/upgraded notifications:

```text
json://<host>:5760/hooks/bazarr/<token>?:episodePath={bazarr_episode_path}&:seriesPath={bazarr_series_path}&:moviePath={bazarr_movie_path}
```

Bazarr must be version 1.5.7-beta or newer for media variables in custom notification
payloads. When Bazarr downloads a subtitle, the app rescans the reported media path
immediately, updates target-subtitle state and drops/skips queued work for that file.

The endpoint also accepts a JSON `POST` to `/hooks/bazarr/<token>` with the payload:

```json
{ "path": "/path/to/media" }
```

### Docker networking

If Sonarr/Radarr run in the same Docker stack, put them on a shared network and use the
service name in the webhook URL, for example
`http://subtitle-translator:5760/hooks/sonarr/<token>`. See the commented `networks`
section in `docker-compose.yml`.

## Queue behavior

- **Series/movie/file delete** webhooks remove matching pending jobs.
- If a target-language subtitle appears before translation starts, the pending job is
  cancelled or removed.
- **Monitored changes** prune automatic jobs for unmonitored files, while manual jobs and
  `userQueued` bulk jobs are protected until cancelled, a target subtitle arrives, or the
  file/title is deleted. Manual **Queue missing translations** actions still work in any
  monitor mode, including `none`; automatic translation queueing follows the monitor mode,
  and **Requeue items** honors the current monitor mode and language profile.
- **Media file updates/upgrades/redownloads** at the same path move the old target
  sidecars aside (`.stale-*.bak`), replace active jobs, record a `file-updated`
  notification, and queue a new translation when eligible.
- **Clear queue** cancels/removes all active jobs; **Requeue items** rebuilds work for the
  current settings (also prompted in Settings → Language profile after a profile change).
- If all backends are offline, jobs stay queued and wait for a backend to come back.
- Tracks can be selected and queued manually from the UI.
- Pending or running jobs can be cancelled manually.
- Queue and job state are stored in `DATA_DIR/state.json` and survive restarts.

## Context and glossary

For each season of a series (movies use a title-wide profile), the app generates a context
profile from the configured metadata sources: synopsis, characters,
glossary/terminology, style, and other translation guidance. Each season has its own
profile, so a new arc, cast, or setting can use different terminology. Context can be
reviewed, edited, generated or regenerated per season in the web UI using the season tabs
in the Context & glossary card; tabs show whether each season is ready, missing, stale for
the current target language, queued or generating. Season detection reads Arr metadata and
falls back to filename/path patterns. Glossary entries and character names are passed to
the translation backend for the file's season so names and terms stay consistent across
episodes and files of that season. Character details (gender, relations, role and
speaking style) and glossary/no-translate terms are sent with strict instructions to use
them, profiles whose target language differs from the current target are not sent, and the
translation system prompt can be edited per backend in Settings → Backends → Translation.

### Library scan, previews and activity bar

- **Scan all files** (Titles page) starts a background fast scan of all unscanned files
  (ffprobe + sidecar detection), in addition to the automatic scan run after a pull/sync.
  **Rescan all files** forces a background rescan of every file, even already-scanned ones.
  The running scan can be cancelled from the Queue tab or activity bar: completed files
  are saved, while the in-progress and remaining files stay unscanned and are picked up
  by the next scan.
- **Rescan title** probes tracks with full dialogue/style detection and queues missing
  translations per settings; per-track **Preview** shows subtitle lines in a scrollable
  panel. **Settings → Language profile → Track preview lines** controls how many lines
  are requested (0 = all lines); embedded tracks are streamed until enough cues arrive,
  the track ends, or the time/byte budget is reached.
- **Queue tab** shows translation, context and file-scan tasks with progress, including
  active per-title rescans; the **activity bar** (bottom-right) expands to up to four
  concurrent task rows with state, subtask/phase (e.g. extracting subtitles, translating,
  metadata), progress, elapsed time, queued count, model, and cancel buttons where
  applicable. Background and per-title scan start/completed/cancelled/failed events also
  appear as status-bar notifications (not only a completion toast). Rows shown in the
  bottom-right status bar can be hidden per category in **Settings → Status bar**
  (`statusBar.show`).
- Default HTTP port is **5760**.

## Output format

Subtitles are written next to the video file as a sidecar. The output format is `.ass` by
default, or `.srt` if selected in the language profile. Embedded subtitle streams are not
modified or replaced.

## Deploy to a server over SSH

`deploy.sh` builds and redeploys the stack on a remote Docker host using your existing
SSH configuration (`~/.ssh/config`, keys/agent). It syncs `package.json`, `Dockerfile`,
`.dockerignore` and `src/` to the remote stack directory, manages `compose.yaml`, optionally
resets the data directory, runs `docker compose up -d --build`, and checks `/api/health`.

1. Copy the example environment file:

   ```bash
   cp .env.example .env
   ```

   `.env.example` includes a full SSH setup guide (`~/.ssh/config` example, key file,
   and how to test `ssh <host> true`). Set `DEPLOY_SSH_HOST` to the SSH alias or
   `user@host`.

2. Configure the options in `.env`:

   | Variable | Default | Meaning |
   | --- | --- | --- |
   | `DEPLOY_SSH_HOST` | `ubuntu-server` | SSH config alias or `user@host` used by `ssh`/`tar`. |
   | `DEPLOY_REMOTE_COMPOSE` | `/opt/stacks/subtitle-translator/compose.yaml` | Absolute path to `compose.yaml` on the server; its directory is the remote build context. |
   | `DEPLOY_REMOTE_DATA_DIR` | `/home/nreel/docker-data/subtitle-translator` | Absolute path to persistent data (`/data` in the container). |
   | `DEPLOY_OVERWRITE_COMPOSE` | `false` | `true` renders `deploy/compose.yaml` over the remote compose (backup `.bak` kept); `false` keeps an existing remote compose and only installs the template if missing. |
   | `DEPLOY_ERASE_DATA` | `false` | `true` deletes the remote data directory before deploying (settings, keys, state, queue, account). |
   | `DEPLOY_PUBLIC_URL` | `http://192.168.1.212:5760` | URL used for Arcane metadata and the health check. |
   | `DEPLOY_AUTH_USERNAME` / `DEPLOY_AUTH_PASSWORD` | `admin` / `admin` | Initial credentials rendered into the compose template only (existing stored credentials are unchanged). |
   | `DEPLOY_TZ` | `Europe/Kyiv` | Timezone in the rendered compose. |
   | `DEPLOY_MEDIA_SHOWS_DIR` / `DEPLOY_MEDIA_MOVIES_DIR` | `/mnt/seagate/Media/Shows` / `/mnt/seagate/Media/Movies` | Media mounts rendered into compose (match Sonarr/Radarr paths so no path mappings are needed). |

3. Preview and deploy from Git Bash (or any shell with `ssh` and `tar`):

   ```bash
   bash deploy.sh --dry-run
   bash deploy.sh
   ```

`.env` is gitignored. `deploy/compose.yaml` is the server stack template and includes the
`x-arcane` link metadata.

## Development

Requires Node.js 24 and ffmpeg/ffprobe on your PATH.

```bash
npm test
npm start
```

Set `DATA_DIR` to a local directory when running outside Docker (the local default is
`./data`; the Docker image sets `/data`):

```bash
DATA_DIR=./data npm start
```

The app uses Node.js built-in modules only and has no runtime npm dependencies.

## Documentation

Full documentation is in [`docs/`](docs/README.md) (architecture, configuration,
Arr integrations, translation pipeline, queue/backends, API reference, deployment, and
development). Coding-agent guidance is in [`AGENTS.md`](AGENTS.md).

## Security notes

- The UI uses single-user authentication. Change the default password immediately.
- Run the app behind a reverse proxy with TLS if it is reachable outside your local
  network.
- Webhook endpoint tokens are secrets; treat webhook URLs as credentials.
- Backend API keys and credential hashes are stored in `DATA_DIR/settings.json`; protect
  and back up the data directory accordingly.
- Run the container as the unprivileged `node` user, and grant media write access only to
  directories that need translated subtitles.

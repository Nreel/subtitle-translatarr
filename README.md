# Subtitle Translator

Translate missing TV and movie subtitles automatically, or choose a single
track and translate it on demand. The app reads embedded text tracks and
subtitle files, keeps their timing, and writes an ASS or SRT file beside
the video. The original video stays intact.

[Quick start](#quick-start) · [Choose a workflow](#choose-a-workflow) ·
[Local model setup](docs/model-setup.md) · [Inference Server](inference-server/README.md) ·
[All guides](docs/README.md)

## What runs where

You need a translation backend that accepts OpenAI-compatible requests.
A text-only setup can run without an audio service or a GPU on the media server.
If your translation backend goes offline, the queue waits and checks again.

```mermaid
flowchart LR
  A["Sonarr / Radarr"] -->|Imports and library sync| T["Subtitle Translator"]
  B["Bazarr · optional"] -->|Subtitle arrivals| T
  T -->|Read tracks and audio| M[("Mounted media")]
  T -->|Write subtitle files| M
  T <-->|Subtitle text and enabled context| L["Translation backend"]
  T -.->|Optional audio analysis| I["Inference Server"]
  I -.->|Voice timings or speech| T
  T --> D[("Persistent /data")]
```

Only **Subtitle Translator** needs access to your media folders. It keeps the
library, queue and settings in `/data`. The translation backend and optional
audio service can run on the same computer or elsewhere on your network.

| What are you installing? | Start here |
| --- | --- |
| The web app and a translation backend | [Quick start](#quick-start) · [Connect a model](docs/model-setup.md) |
| Optional audio analysis in Docker | [Linux Compose](inference-server/README.md#linux-compose) · [Docker Desktop with WSL 2](inference-server/README.md#docker-desktop-on-windows) |
| Optional audio analysis without Docker | [Linux with Python](inference-server/README.md#linux-with-python) · [Windows with PowerShell](inference-server/README.md#windows) |

## Quick start

1. Install [Docker with Compose](https://docs.docker.com/compose/install/) for Linux containers.
   [Download the repository](https://github.com/Nreel/subtitle-translatarr) and open its directory.
   Edit [docker-compose.yml](docker-compose.yml) to mount your media. Use the
   same container paths as Sonarr and Radarr or set [path mappings](docs/integrations.md#path-mappings).
   The container user (UID 1000) needs write access to the data directory and
   the media folders where it saves subtitles.

   ```yaml
   volumes:
     - ./data:/data
     - /srv/media/shows:/tv
     - /srv/media/movies:/movies
   ```

2. Set `AUTH_USERNAME` and `AUTH_PASSWORD` in a private `.env` before first
   start. For a pinned image also set `SUBTITLE_TRANSLATOR_TAG=2.15.1`.
   From the repository directory run

   ```sh
   mkdir -p data
   docker compose pull
   docker compose up -d
   ```

   For a local checkout with unreleased changes use `docker compose up -d --build`.
   Open [the app](http://localhost:5760) on that computer or use its private network address and port 5760 from another device. If you used the initial
   `admin` / `admin` login, change it in **Settings → Account** immediately.

3. In **Settings → Backends**, add the server URL, model and key if needed.
   Test the connection. Inside Docker, `localhost` points to the container.
   Use a reachable host address or a shared Docker network.
4. In **Settings → Language profile**, choose the output language, add source
   languages in priority order and save. For a controlled first run choose
   manual-only library monitoring in [Connections](docs/configuration.md#connections)
   before connecting your library.
5. In **Settings → Connections**, enter your Arr URLs and API keys for library
   sync. Copy each private webhook URL into the corresponding application's
   Connect settings. [Sonarr events](docs/integrations.md#sonarr-events) ·
   [Radarr events](docs/integrations.md#radarr-events) · [Bazarr setup](docs/integrations.md#bazarr-events)
6. Pull the library, open a title and preview one source track. Queue it and
   follow **Queue → Active jobs**. Check the new subtitle beside the video.
   Enable automatic monitoring when ready.

## Choose a workflow

| Goal | Settings to use | What changes |
| --- | --- | --- |
| Translate text only | Leave audio options off. Set backend context to None and disable automatic context generation for a minimal run. | Sends timed subtitle text in batches. |
| Keep names and terminology consistent | Enable context on the backend. Generate or edit the season or movie context. | Adds the saved glossary, cast and style. Window mode also includes translated history. |
| Resolve who is speaking | Enable speaker identification and use context with a cast. | Uses dialogue and available speaker labels. Directional rules can guide how a character addresses a known listener. |
| Distinguish unlabeled voices | Enable **Use audio to identify speakers**. | Adds anonymous voice groups to help match the cast. A voice group alone cannot establish identity or gender. |
| Check meaning against the soundtrack | Enable **Use speech for translation**. Voice identification is independent. | The translator prioritizes usable recognized speech. Subtitles supply timing, line boundaries and fallback wording. |

### Which files get queued?

```mermaid
flowchart TD
  A["Import or library change"] --> B{"Eligible for automatic work?"}
  B -->|No| C["Manual queue available"]
  B -->|Yes| D["Scan embedded tracks and sidecars"]
  D --> E{"Target already present?"}
  E -->|Yes| F["Skip automatic translation"]
  F -.->|Optional| G["Verify language and flag mismatches"]
  E -->|No| H{"Readable source selected?"}
  H -->|Yes| I["Queue translation"]
  H -->|No| J["Check track tags, profile or missing text"]
```

**Monitored** follows Arr flags. **All** includes unmonitored items.
**None** leaves translation to you. Keep API sync enabled if you change
monitoring in Arr, since those changes may have no webhook.
A target arriving through Bazarr can stop ordinary pending work.
[How imports, replacements and deletions affect jobs](docs/integrations.md#dynamic-queue-reconciliation)

### Which subtitles win?

```mermaid
flowchart TD
  A{"Manual track selected?"} -->|Yes| M["Use the selected readable track"]
  A -->|No| P["Start with the source priority list"]
  P --> B{"Voice matching or preferred speech pairing?"}
  B -->|Yes| C["Try matching audio and subtitle languages first"]
  B -->|No| D["Apply track preference within each language"]
  C --> D
  D --> E{"Dialogue available?"}
  E -->|Yes| F["Use the best eligible track"]
  E -->|No| G["Try lower priorities and permitted fallbacks"]
```

- **Standard** prefers regular dialogue. **SDH** prefers hearing-impaired
  tracks. **Dialogue** treats them equally. **First** bypasses type ranking.
  Forced, commentary and signs-only tracks are normally last resorts.
- To prioritize a writing system, list Simplified and Traditional Chinese
  separately. Add generic Chinese last to cover unspecified scripts.
- A blank source list leaves selection to you. Image subtitles need OCR
  elsewhere. Audio analysis still requires a timed text subtitle.
- [Full selection and formatting rules](docs/translation-pipeline.md) ·
  [Language settings and untagged tracks](docs/configuration.md#language-profile)

### What happens with audio enabled?

Install [Inference Server](inference-server/README.md), enter its address and
service token under **Settings → Audio analysis**, then test and save.
Choose either feature or both. Enable **Prefer matching audio and subtitle
languages** to favor supported speech pairs. With voice matching enabled,
choose whether a missing match should use other audio, use text or skip.

```mermaid
flowchart TD
  A["Selected subtitle and timestamps"] --> B{"Voice matching enabled?"}
  B -->|Yes| V["Reuse or analyze voice timings"]
  B -->|No| C{"Speech recognition enabled?"}
  V --> C
  C -->|Yes| S["Reuse or transcribe timed speech"]
  C -->|No| D["Check enabled context and speaker hints"]
  S --> D
  D --> E["Translate and check numbered lines"]
  E --> F["Validate output and save sidecar"]
```

One episode can start immediately. For a backlog, the queue groups up to four
episodes and runs each enabled audio stage across the group. Requests run
sequentially. [Memory saving](inference-server/README.md#model-memory) can
put a managed local translator into standby during audio processing.

If the audio service is offline, matching saved results can still work.
Choose text fallback or wait for the service. The online badge checks the
service. An uncached transcription also checks the speech model and revision.
[Switch speech models](docs/model-setup.md#change-the-speech-model) ·
[Inspect saved audio and preview a request](docs/audio-analysis.md#inspect-an-episode)

## Review and retry

| What you see | What to do |
| --- | --- |
| Waiting for a backend | Start the configured model. Check the backend address and model name. The queue retries automatically. |
| No source track | Preview the file and check the profile, language tags and audio mismatch policy. Rescan after adding a text track. |
| Incorrect names or forms of address | Edit the season context and directional rules, then re-translate with saved analysis. Confirm the speaker and listener where possible. |
| Wrong audio analysis | Choose fresh analysis for that re-translation. Use **Clear audio analysis** to remove saved results for one file. |
| Target present but wrong | Check the subtitle preview or enable language verification. Review flagged mismatches before queueing a repair. |

**Re-translate** backs up previous target sidecars after successful translation.
Embedded tracks stay in the video. Check [queue history and recovery](docs/queue-and-backends.md)
for skipped jobs, warnings, fallback decisions and errors.

## Operations and development

Protect webhook URLs, service tokens, and the data directory containing settings,
API keys, queue history and cached analysis. Back it up before upgrades.
Use trusted networks and TLS for remote access. Enabled services receive the
text, metadata or audio needed for their step.

- [Configuration](docs/configuration.md) · [Deployment, backups and SSH](docs/deployment.md)
- [Architecture](docs/architecture.md) · [HTTP API](docs/api-reference.md) · [Documentation index](docs/README.md)
- [Development](docs/development.md) · [Agent guidance](AGENTS.md)

For local development use Node.js 24 with FFmpeg and FFprobe on the path.
Run `npm start` for the web app, `npm test` for the Node suite and
`python -m unittest discover -s inference-server` for companion checks.

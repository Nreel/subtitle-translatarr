# Subtitle Translator

Translate missing TV and movie subtitles automatically, or choose a single
track and translate it on demand. The app reads embedded text tracks and
subtitle files, keeps their timing, and writes an ASS or SRT file beside
the video. The original video stays intact.

[Quick start](#quick-start) · [Choose a workflow](#choose-a-workflow) ·
[Local model setup](docs/model-setup.md) · [Inference Server](inference-server/README.md) ·
[Translation research](research/README.md) · [Tested settings](docs/translation-results.md) · [Screenshots](#screenshots) · [All guides](docs/README.md)

## Screenshots

These examples use a fictional library. Select a screenshot to see it full size.

| Titles | Queue and history |
| --- | --- |
| [![Library cards showing which titles need subtitles](docs/screenshots/titles.png)](docs/screenshots/titles.png) | [![Translation progress and searchable activity history](docs/screenshots/queue.png)](docs/screenshots/queue.png) |
| **Language settings** | **Inference Server** |
| [![Language priority, output format and subtitle track selection](docs/screenshots/settings.png)](docs/screenshots/settings.png) | [![Optional audio dashboard showing speaker analysis and GPU memory](docs/screenshots/inference.png)](docs/screenshots/inference.png) |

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

## Quick start

For your first test, have one episode in **Sonarr** or one movie in
**Radarr** with readable subtitles and no subtitle in your desired output
language. You only need one of these library apps. Bazarr, a GPU and audio
analysis are optional. You can use a local or hosted translation service.

[Install the app](#install-the-app) → [Translate one file](#translate-one-file) →
[Add context](#add-character-context) → [Try audio](#try-audio-analysis) →
[Automate imports](#automate-new-imports)

### Install the app

1. Install [Docker with Compose](https://docs.docker.com/compose/install/)
   for Linux containers. Create a folder named `subtitle-translator` and
   open it. This setup uses the published image, so you can skip downloading
   the repository. The optional audio service has its own folder.
2. Save the complete example below as **docker-compose.yml** in that folder.
   If you already have the project's [Compose file](docker-compose.yml),
   edit its existing `volumes` list instead.

   ~~~yaml
   services:
     subtitle-translator:
       image: ghcr.io/nreel/subtitle-translatarr:${SUBTITLE_TRANSLATOR_TAG:-latest}
       container_name: subtitle-translator
       restart: unless-stopped
       ports:
         - "5760:5760"
       environment:
         PORT: 5760
         DATA_DIR: /data
         AUDIO_ANALYSIS_URL: ${AUDIO_ANALYSIS_URL:-}
         AUDIO_SPEECH_MODEL: ${AUDIO_SPEECH_MODEL:-}
         AUDIO_SPEECH_REVISION: ${AUDIO_SPEECH_REVISION:-}
         AUDIO_ANALYSIS_REVISION: ${AUDIO_ANALYSIS_REVISION:-community-1}
         AUDIO_ANALYSIS_TOKEN: ${AUDIO_ANALYSIS_TOKEN:-}
         AUTH_USERNAME: ${AUTH_USERNAME:-admin}
         AUTH_PASSWORD: ${AUTH_PASSWORD:?Set AUTH_PASSWORD in .env}
         TZ: ${TZ:-UTC}
       volumes:
         - ./data:/data
         - /srv/media/shows:/tv
         - /srv/media/movies:/movies
   ~~~

   Keep `./data:/data` for your settings and queue. Replace
   `/srv/media/shows` and `/srv/media/movies` with the real folders on the
   Docker host. To the right of each colon, use the path Sonarr or Radarr
   sees. Remove the line for any media folder you don't use.

   For example, if Sonarr sees `/tv/Example/Season 1`, the first media line
   makes the same episodes available under `/tv` in Subtitle Translator.
   On Docker Desktop a Windows folder could be mounted as `"D:/Shows:/tv"`.
   Create the `data` folder beside the Compose file. On Linux, give the
   container user (UID 1000) write access to it and to the folders where
   subtitles will be saved.
3. Create a private file named `.env` beside `docker-compose.yml`. Replace
   the example password with a unique one **before first startup**.
   You can leave the audio settings empty and configure them later in the app.

   ~~~dotenv
   AUTH_USERNAME=admin
   AUTH_PASSWORD=replace-this-with-your-own-password
   ~~~

4. Open a terminal in that folder and run

   ~~~sh
   docker compose config -q
   docker compose pull
   docker compose up -d
   docker compose ps
   ~~~

   Check that `subtitle-translator` is running. Open
   [http://localhost:5760](http://localhost:5760) on the Docker host or
   use its private address, such as `http://192.168.1.20:5760`, from another
   device. Sign in with the credentials you chose. For an existing install,
   change credentials under **Settings → Account**. If the page won't open,
   check `docker compose logs --tail 30 subtitle-translator`.

### Translate one file

1. **Settings → Connections** — select **None — manual queueing only**
   under Library monitor mode and click **Save monitor mode**. Do this
   before adding your library so you can test one file at a time.
2. **Settings → Backends** — [connect a translation model](docs/model-setup.md#1-get-text-translation-working).
   For example, if PolyStrata runs on another computer, enter its private
   address with `/v1`, click **Test**, choose the model and **Save backends**.
   In Docker, `localhost` points inside the container.
3. **Settings → Language profile** — choose the output language and add
   the languages of your existing subtitles in order of preference. Click
   **Save language profile**. Leave both audio options off for this test.
4. **Settings → Connections** — if Sonarr reports `/shows` but the app
   sees those files at `/tv`, add a [path mapping](docs/integrations.md#path-mappings)
   from `/shows` to `/tv` and click **Save path mappings**. Skip this
   when the paths already match.
5. Enter your Sonarr or Radarr URL and API key from that app's **Settings →
   General**. For example, use `http://192.168.1.20:8989` for Sonarr or
   `http://192.168.1.20:7878` for Radarr, replacing the host and port.
   Click **Test**, then **Save & pull titles**.
6. Open **Titles**, choose a title and expand an episode or movie.
   Select a text track and click **Preview**. If files are missing, check
   the mount and mapping, then click **Rescan title**. If you see only
   picture subtitles such as PGS, get a text subtitle such as SRT first.
7. Click **Queue translation**. Follow **Queue → Active jobs** and check
   for a new subtitle beside the video. If you see **Re-translate**, a
   target subtitle already exists. Choose another file for this test.

**You can stop here for manual translation.** If a job waits for a model,
check the saved backend address and that the model server is running.
For failures, open **Queue → History** and search for the title.

### Add character context

1. Under **Settings → Metadata**, choose sources for cast and background
   information, such as AniList for anime. Test the provider and click
   **Save metadata settings**. Under **Backends**, keep **Context mode**
   set to **Every prompt**.
2. Open a title, select the season if applicable and click **Generate context**.
   When the job finishes, review the cast, names, glossary and relationships.
   For example, a captain may use a first name while a recruit says “Captain”.
   [Set each direction separately](docs/translation-pipeline.md#forms-of-address).
3. In **Settings → Language profile**, enable **Identify speakers and
   listeners before translation** and save. On the next file, select a
   subtitle and use **Preview translation request** to check the saved
   instructions. Speaker guesses made during the job can differ from this preview.

### Try audio analysis

Follow [the Pyannote and Qwen walkthrough](docs/model-setup.md#2-install-the-companion-once)
to install Inference Server on Linux, Windows or Docker. Start with voice
grouping or add speech recognition too. Check **View audio analysis** on
an episode after the first run. You still need a timed text subtitle.

### Automate new imports

1. To generate background notes automatically, turn on **Automatically
   generate context/glossary for titles that need translation** in
   **Settings → Queue** and save.
2. For immediate updates, copy the private webhook URL for each app from
   **Settings → Connections**. In Sonarr or Radarr, open **Settings →
   Connect**, add a **Webhook**, paste the URL and use POST with JSON. If the link starts
   with `localhost`, replace that host with the address Sonarr or Radarr
   can reach. Keep the full path and token private. Enable addition, import,
   upgrade, rename and deletion events. Test and save. Look for the test in
   **Queue → History**. Keep API sync on for monitoring changes.
   [Sonarr events](docs/integrations.md#sonarr-events) ·
   [Radarr events](docs/integrations.md#radarr-events) ·
   [Optional Bazarr notifications](docs/integrations.md#bazarr-events)
3. In **Connections**, select **Only items monitored in Sonarr/Radarr**
   and **Save monitor mode**. Existing monitored files missing translations
   may also enter the queue. On the next import, check **Queue → History**
   for the title. If you only want to choose files yourself, keep **None**.

## Choose a workflow

| Goal | Settings to use | What changes |
| --- | --- | --- |
| Translate text only | Leave audio options off. Set backend context to **No context** and disable automatic context generation for a minimal run. | Sends timed subtitle text in batches. |
| Keep names and terminology consistent | Enable context on the backend. Generate or edit the season or movie context. | Adds the saved glossary, cast and style. **Conversation** also includes translated history. |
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

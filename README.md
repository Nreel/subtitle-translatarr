# subtitle-translatarr

**Let your media server collect work while your PC is off.** When Sonarr
or Radarr imports a movie or episode that needs subtitles, subtitle-translatarr
queues it. Start your local model when you want to translate. The app checks
again every minute by default and processes one job at a time.

We recommend **Gemma 4 26B-A4B** on your PC. Recent [translation tests](research/README.md)
and improvements focused on this model. The app reads embedded text tracks
or subtitle files and writes a timed ASS or SRT file beside each video.
The video stays untouched.

[Quick start](#quick-start) · [Screenshots](#screenshots) · [Workflows](docs/workflows.md) · [All guides](docs/README.md)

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
  A["Sonarr / Radarr"] -->|Imports and library sync| T["subtitle-translatarr"]
  B["Bazarr · optional"] -->|Subtitle arrivals| T
  T -->|Read subtitles and optional audio| M[("Mounted media")]
  T -->|Write subtitle files| M
  T <-->|Subtitle text and enabled context| L["Your PC · Gemma 4"]
  T -.->|Optional audio analysis| I["Inference Server"]
  I -.->|Voice timings or speech| T
  T --> D[("Persistent /data")]
```

## Quick start

You need [Docker with Compose](https://docs.docker.com/compose/install/),
Sonarr or Radarr, and one video with a text subtitle and no subtitles in
your target language. The first test skips Bazarr and audio analysis.

### Install the app

1. On your Docker host, create a folder called `subtitle-translatarr` and
   a `data` folder inside it. Save this as `docker-compose.yml` in
   `subtitle-translatarr`. You can use the published image without cloning this repository.

   ```yaml
   services:
     subtitle-translator: # Keep this service name for existing Docker links.
       image: ghcr.io/nreel/subtitle-translatarr:latest
       restart: unless-stopped
       ports:
         - "5760:5760"
       environment:
         AUTH_PASSWORD: ${AUTH_PASSWORD:?Set AUTH_PASSWORD in .env}
       volumes:
         - ./data:/data
         - /srv/media/shows:/tv
         - /srv/media/movies:/movies
   ```

2. Replace the two `/srv/media/...` paths with your folders. On the right
   use the paths Sonarr or Radarr sees. Remove the line for any unused
   folder. Keep `./data:/data` for settings and queued work. On Linux,
   user ID 1000 needs write access to data and media.
   [Windows paths and permissions](docs/deployment.md#permissions-and-data-directory)
3. Create a private file named `.env` beside `docker-compose.yml`. Add
   `AUTH_PASSWORD=your-own-long-password`, replacing the example with a
   unique password. Compose reads it at startup and stops if it is missing.
   This is the only variable you need. After first sign-in, manage the
   password in **Settings → Account**.
4. In that folder run

   ```sh
   docker compose config -q
   docker compose pull
   docker compose up -d
   docker compose ps
   ```

   When the container is healthy, open [localhost:5760](http://localhost:5760)
   on that host or use its private address, such as `http://192.168.1.20:5760`.
   Sign in as `admin` with your password. Keep the app on a trusted network.
   [Troubleshooting](docs/deployment.md#troubleshooting)

### Translate one file

1. In **Settings → Connections**, choose **None — manual queueing only**
   and **Save monitor mode** before importing your library.
2. [Start Gemma in PolyStrata](docs/model-setup.md#example-with-gemma-and-polystrata).
   In **Settings → Backends → Add backend**, name it and enter your PC’s
   address, for example `http://192.168.1.50:8780/v1`. Replace the IP and
   port. Inside Docker, `localhost` means the container. Click **Test**,
   select the exact model ID and **Save backends**.
3. Keep **Every prompt**, **Max lines per request** at **8**, **Thinking off** and audio off.
   Leave **Advanced sampling** blank on a new Gemma 4 connection. Saving
   applies the [tested values](docs/translation-results.md#try-the-tested-settings). Set **Context budget** to match
   the server, for example **8k tokens** for 8K.
   [When do extra Gemma settings help?](docs/model-setup.md#which-gemma-settings-should-i-change)
4. In **Settings → Language profile**, choose your target language and
   list your source languages in order. Click **Save language profile**.
5. In **Settings → Connections**, enter the Sonarr or Radarr URL and its
   API key from **Settings → General** in that app. Click **Test**, then
   **Save & pull titles**.
6. Open **Titles**, expand a file, **Preview** a text track and click
   **Queue translation**. Watch **Queue → Active jobs** and check beside
   the video for the new subtitle. For missing files or errors, see the
   [detailed walkthrough](docs/workflows.md#translate-one-file).

### Let the queue fill automatically

In **Settings → Connections**, select **Only items monitored in Sonarr/Radarr** and
**Save monitor mode**. Existing monitored files can enter the queue too.
Keep library sync on. [Add webhooks](docs/workflows.md#automate-new-imports)
for immediate imports. You can turn off the model between sessions.

[Character names and glossaries](docs/workflows.md#add-character-context) ·
[Optional voice and speech analysis](docs/workflows.md#try-audio-analysis) ·
[Upgrades and advanced Compose](docs/deployment.md)

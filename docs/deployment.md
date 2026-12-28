# Deployment

**First installation?** Start with [installing the app](../README.md#install-the-app)
and [translating a single file](../README.md#translate-one-file). For
optional audio features, [download the models before starting Inference Server](model-setup.md#2-install-the-companion-once).
The two services can run on separate computers and have separate Compose files.

**Upgrading?** Back up your data and wait for the queue to become idle.
Upgrade one service at a time. Test the audio connection before enabling
speech. Disable speech before reverting to a voice-only service.

## Upgrading to 2.16.0

Back up `./data` and your Compose file first. If you use your own
Compose file, keep it. The new repository template requires a nonempty
`AUTH_PASSWORD` in your private `.env` before Compose will run. Use a
unique value even if you already have an account. On existing data
the app keeps your stored login. Change it through **Settings → Account**.

Existing backend settings stay as saved. To adopt the tested Gemma 4
settings, choose **Settings → Backends**, select the model and use
**Translation → Advanced sampling → Apply model preset**. Check
**Thinking** is **Off**, **Max lines per request** is 8 and
**Context mode** is **Every prompt**. Review any custom settings before
saving. The optional companion can stay on its current compatible version.

## Upgrading to 2.15.2

From 2.15.1, your current configuration still works. For CPU speech in Docker,
download the [new companion ZIP](inference-server.md#standalone-package)
and follow the [Compose guide](../inference-server/README.md#linux-compose).
Existing installations can keep their companion if they do not need this option.

From 2.15.0, keep the existing companion unless you need CPU speech in Docker.
After upgrading the app, re-add any missing Chinese source priorities and
rescan affected tracks. Existing
Compose files can optionally adopt the model revision variables from the
[template](../docker-compose.yml).

From older versions, upgrade the companion for multilingual recognition and shared GPU support.
Existing configurations retain Performance mode. Select **Settings → Model
memory → Memory saving** in Inference Server to load one model at a time
when using explicit local PolyStrata control. See [setup](model-setup.md).

Back up the data directory and wait for an idle queue before restarting.
Refresh open tabs after the upgrade. Text translation and existing voice
analysis can continue without the new companion. For optional transcription,
install [Inference Server](inference-server.md#standalone-package) separately
and test its connection first. Clearing audio analysis removes both cached
voice timings and transcripts for that episode.

## Upgrading from versions before 2.13.0

Audio identification is optional and off by default. Follow the [pyannote setup
guide](audio-analysis.md) to add it. Existing users can keep working with text alone.
Review **Edit context** to add forms of address where supported to an existing season.
Refresh any open browser tabs after upgrading so History uses the new search API.

Existing backend limits, check intervals and season profiles are preserved.
New installations check translation backends every 60 seconds and sync Arr every 120 seconds. To use the new default
on a saved backend, set **Max lines per request** to 8. Optional speaker mapping
uses the existing model endpoint and needs no extra container. Wait for active
translations to finish before restarting if you want to avoid redoing them.

## Published container images (GHCR)

Releases publish multi-arch images (`linux/amd64`, `linux/arm64`) to GitHub Container
Registry:

```text
ghcr.io/nreel/subtitle-translatarr:latest
ghcr.io/nreel/subtitle-translatarr:2.16.0   (from tag v2.16.0)
ghcr.io/nreel/subtitle-translatarr:2.16
ghcr.io/nreel/subtitle-translatarr:2
```

Because the repository is public and the package is repo-linked, images can be pulled
anonymously:

```bash
docker pull ghcr.io/nreel/subtitle-translatarr:latest
```

### Docker Compose using the published image

Use the [minimal Compose file and startup steps](../README.md#install-the-app).
Docker reads the app's private `.env` beside the Compose file. Save it as
plain text and check the filename has no extra `.txt` extension. For example,
replace the text inside the single quotes with your own unique password.

```dotenv
AUTH_PASSWORD='choose-a-long-unique-password'
```

The image already uses port 5760 and stores data under `/data`.
For a different host port, replace the left number in `"5760:5760"`.
To pin this example to a release, change `:latest` to `:2.16.0`.
On a failed start, run `docker compose logs --tail 30 subtitle-translator`
from the same folder. Keep .env and data private.

### Optional Compose overrides for source checkouts

The [repository Compose file](../docker-compose.yml) also supports
`docker compose up -d --build`. Add media mounts under `volumes` first.
Its extra variables let existing installations keep their environment-based
configuration. Only set the ones you need. For example,
`${TZ:-UTC}` reads TZ or uses UTC when missing or empty. The password
uses `:?` so Compose will explain a missing value before starting.

| Variable | When to use it |
| --- | --- |
| `SUBTITLE_TRANSLATOR_TAG` | Choose a published version such as `2.16.0` instead of the default `latest`. |
| `AUTH_USERNAME`, `AUTH_PASSWORD` | Seed the first account. The username defaults to `admin`. |
| `TZ` | Set a time zone such as `Europe/Paris` instead of UTC. |
| `AUDIO_ANALYSIS_URL`, `AUDIO_ANALYSIS_TOKEN` | Connect the optional companion through the environment. You can also use **Settings → Audio analysis**. |
| `AUDIO_SPEECH_MODEL`, `AUDIO_SPEECH_REVISION` | Match a [different speech model](model-setup.md#change-the-speech-model) on the companion. |
| `AUDIO_ANALYSIS_REVISION` | Change the voice cache version when replacing the voice model. Defaults to `community-1`. |

The standalone README example only passes the password. To use any
additional variable, copy its matching line from the repository template.
For a shared Docker network, enable the network entries in the template
and use its actual external name. The app can then receive webhooks at
`http://subtitle-translator:5760` with the full private path from Settings.

### Permissions and data directory

- On Docker Desktop a Windows media mount can look like `"D:/Shows:/tv"`.
  On Linux create the data directory with `mkdir -p data`. If your account
  uses another UID, grant UID 1000 access to that directory and the media
  folders using your host's permissions or ACLs. Check with
  `docker compose exec subtitle-translator sh -c 'test -w /data && test -w /tv && echo writable'`.
  Replace /tv with your actual container path and repeat for movies.
- Container runs as `node` (UID/GID 1000). `./data` must be writable by UID 1000.
- Media mount paths inside the container should match Sonarr/Radarr paths, or configure
  path mappings under **Settings → Connections**.
- Backups: persist/back up `DATA_DIR` (`settings.json`, `state.json`). It contains API
  keys, webhook tokens, hashed credentials, queue/history, titles and context.

## Source build and SSH deploy script (`deploy.sh`)

`deploy.sh` builds from source on a remote Docker host, syncs the build context via SSH,
and restarts the stack. It requires `ssh` and `tar` locally and Docker Compose on the host.
The following are **examples** for the optional SSH script. Set every DEPLOY_ value
for your own host in a private `.env` before use. The script retains legacy
fallbacks for omitted values. Review the dry run before connecting.
For ordinary Compose installs use `AUTH_USERNAME` and `AUTH_PASSWORD`
instead of the `DEPLOY_` variables.

| Variable | Example | Meaning |
| --- | --- | --- |
| `DEPLOY_SSH_HOST` | `subtitle-server` | SSH config alias or `user@host`. |
| `DEPLOY_REMOTE_COMPOSE` | `/opt/stacks/subtitle-translator/compose.yaml` | Remote compose path; parent directory is the build context. |
| `DEPLOY_REMOTE_DATA_DIR` | `/srv/docker-data/subtitle-translator` | Remote persistent data directory (mounted at `/data`). |
| `DEPLOY_OVERWRITE_COMPOSE` | `false` | `true` renders `deploy/compose.yaml` over remote compose (backup `.bak` kept); `false` keeps existing compose and only installs template if missing. |
| `DEPLOY_ERASE_DATA` | `false` | DANGER: deletes remote data directory first. |
| `DEPLOY_PUBLIC_URL` | `http://192.168.1.50:5760` | URL used for Arcane link metadata and health check. |
| `DEPLOY_AUTH_USERNAME` / `DEPLOY_AUTH_PASSWORD` | `admin` / `admin` | Initial credentials used only when rendering compose for first deploy. |
| `DEPLOY_TZ` | `UTC` | Rendered compose timezone. |
| `DEPLOY_MEDIA_SHOWS_DIR` / `DEPLOY_MEDIA_MOVIES_DIR` | `/srv/media/shows` / `/srv/media/movies` | Media mount paths rendered into compose. |

Workflow:

```bash
cp -n .env.example .env   # preserve an existing file, then edit it
bash deploy.sh --dry-run
bash deploy.sh
```

It syncs `package.json`, `Dockerfile`, `.dockerignore`, `src/` (and compose template),
builds image `subtitle-translator:local`, runs `docker compose up -d --build`, and waits
for `GET /api/health` (`ok: true`).

A restart aborts the currently running job; state keeps it persisted and it is requeued
from the beginning on next startup (there is no mid-file checkpoint). Completed outputs,
history, settings, and waiting jobs survive.

## Healthcheck

The Dockerfile defines:

```dockerfile
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5760) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
```

`/api/health` is unauthenticated and reports `{ ok, ffmpeg, ffprobe, version }`.

## Reverse proxy, TLS, and security

- Put the UI behind a reverse proxy with TLS if reachable beyond a trusted LAN.
- Set `COOKIE_SECURE=1` when serving over HTTPS (or terminate TLS in front and forward);
  the session cookie gets `Secure`.
- Change the default `admin`/`admin` password immediately after first login (**Settings →
  Account**), or set `AUTH_USERNAME`/`AUTH_PASSWORD` before first start.
- Treat webhook URLs as secrets; regenerate per-source tokens if leaked.
- Keep `DATA_DIR` permissions restricted (contains backend/Arr keys and the session
  secret).
- Media write access should be limited to directories where sidecar subtitles should be
  created; container runs as non-root `node`.

## Upgrades and rollback

- Compose: change the image tag (e.g. `2.15.3` → `2.16.0`), then
  `docker compose pull && docker compose up -d`.
- Source: `git pull` then `docker compose up -d --build` or `bash deploy.sh`.
- Roll back by pinning the previous image tag/checkout; `settings.json`/`state.json`
  normalization handles older keys (e.g. `queue.retrySeconds` → `backendCheckSeconds`).
- Back up `DATA_DIR` before upgrades.

## Release workflow (maintainers)

`.github/workflows/release.yml` runs when a `v*` tag is pushed:

1. **test** job: Node 24 + ffmpeg, runs `node --test`.
2. **publish** job: Buildx builds `linux/amd64` + `linux/arm64`, pushes tags from
   `docker/metadata-action` (`version`, `major.minor`, `major`, `latest`) to
   `ghcr.io/nreel/subtitle-translatarr`, then creates a GitHub release with changelog notes
   and the tested standalone Inference Server ZIP if one does not exist.

Release steps:

```bash
# update package.json, package-lock.json and CHANGELOG.md
npm test
git add ... && git commit -m "Release vX.Y.Z"
git tag -a vX.Y.Z -m "vX.Y.Z"
git push origin main
git push origin vX.Y.Z
```

Verify the workflow (`gh run list --workflow "Release Container"`) and test pull:
`docker pull ghcr.io/nreel/subtitle-translatarr:X.Y.Z`.

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| Container unhealthy / UI unreachable | `docker ps`, logs, `curl http://host:5760/api/health`; ffmpeg/ffprobe must resolve in image. |
| Jobs stuck queued/waiting | Header backend status; backend URL reachable from container; model loaded; **Settings → Backends → Backend online check interval**; check `worker.nextRetryAt`. |
| Translation very slow | Use `system` context mode, thinking off; apply Gemma 4 preset if applicable; check backend `n_ctx`/VRAM/GPU offload; increase `maxLines` cautiously. The app batches across scene gaps in system/none modes. |
| Bazarr notification cannot prune queue | Bazarr template must send real paths (not literal `{bazarr_*}` placeholders); configure path mappings if host paths differ; inspect `state.events` for `path not found`. |
| Arr webhooks rejected | Check webhook URL token from Settings → Connections matches source; tokens are separate from Arr API keys; regenerating invalidates old URL. |
| Login fails | `AUTH_*` env only seeds first load; use stored credentials or reset data dir (loses state/settings). Check rate limit (10 attempts/5m). |
| Media files missing in container | Mount same paths as Sonarr/Radarr or configure **Settings → Connections → Path mappings**; container user UID 1000 needs read/write. |

## Optional voice analysis

Use Settings → Audio analysis, or follow [audio analysis setup](audio-analysis.md) to configure
`AUDIO_ANALYSIS_URL` and `AUDIO_ANALYSIS_TOKEN` for Inference Server. See [Linux and Windows installation](../inference-server/README.md).
The default app image requires neither Python nor GPU access.

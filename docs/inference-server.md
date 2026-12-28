# Inference Server

**Installing for the first time?** Follow the [model walkthrough](model-setup.md#2-install-the-companion-once)
to download Community-1 and optional speech recognition, or use the
[standalone installation guide](../inference-server/README.md#first-installation)
included in the ZIP. The rest of this page covers packaging, upgrades and the API.

Inference Server groups voices and optionally recognizes speech. Subtitle
Translator still reads the video, uses the original subtitle timings, matches
voices to characters and queues translation. The apps can run on different
computers. The [queue can group episodes](queue-and-backends.md#automatic-audio-groups)
to reuse a loaded model. Only the companion can put a local PolyStrata
profile into standby, and only [when configured](model-setup.md#3-start-both-services).

## Standalone package

Download `inference-server.zip` from the [v2.15.2 release](https://github.com/Nreel/subtitle-translatarr/releases/tag/v2.15.2)
or run `python inference-server/package_server.py` from the repository root
with Python 3.12+. Extract the ZIP (local builds use `dist/inference-server.zip`) to a new private
directory and follow the included [installation and rollback guide](../inference-server/README.md).
For CPU speech, check that the extracted folder contains `compose.cpu-asr.yaml`.
The override ships with v2.15.2 and later. If it is missing, download the
updated package or build it from this checkout.
The independent Build workflow job also tests the extracted package and
uploads it as a CI artifact. Unpack the artifact wrapper first if present.
The allowlist includes the launcher, engines, dashboard, dependency lists,
Compose files, Docker build inputs, guide and license. Provision dependencies,
credentials and model weights separately. No companion image is published
by the subtitle app release workflow.

## Installation and upgrades

Start with [model setup](model-setup.md) for the whole workflow or use
the companion instructions for your platform.

| Method | Installation | Configuration and logs |
| --- | --- | --- |
| Docker on Linux | [Compose](../inference-server/README.md#linux-compose) | `./config` mounted at `/config` |
| Native Linux | [Python and uv](../inference-server/README.md#linux-with-python) | `--config config` in the example |
| Docker Desktop on Windows | [WSL 2 and Compose](../inference-server/README.md#docker-desktop-on-windows) | `./config` mounted at `/config` |
| Native Windows | [PowerShell and uv](../inference-server/README.md#windows) | Launcher folder unless you pass `-Config` |

For a parallel test, use a separate configuration directory, credentials
and port (`INFERENCE_PORT` for Compose, `--port` for Python or `-Port` for
PowerShell). Use a separate Compose project name. Do not manage the
same translation profile from two instances. For a permanent change,
follow [upgrade and rollback](../inference-server/README.md#upgrade-and-rollback).
The old standalone pyannote entry point needs its sibling companion files.
Use the complete package.

## Sign in and connect

Local installs default to http://127.0.0.1:5761/. See [connection examples](model-setup.md#choose-an-address)
for other hosts and containers. Keep this service private. Use a TLS proxy or
secure tunnel across networks and preserve the public Host header.

* **Dashboard password** is generated in admin.token on first start. Open the
  file locally to sign in. To rotate, stop the service, move the file to a
  private backup and restart. INFERENCE_ADMIN_PASSWORD overrides the file.
* **Service token** goes in service.token or AUDIO_ANALYSIS_TOKEN. It must
  differ from the dashboard password. The environment takes priority. LAN
  listeners and all versioned requests require it. Protect both files and
  never put tokens in URLs. The browser uses an eight-hour session. Restarting
  ends sessions. Eight failed logins in a minute temporarily block sign-in.
* **Dashboard** shows the current episode number when supplied, stage,
  elapsed time and GPU memory when available. Cancel waits for a safe point.
  Cancelling audio alone may allow text translation to continue. Cancel the
  queue job in subtitle-translatarr to stop translation.
* **Models** shows the installed engine, device readiness and recovery advice.
  **Activity** keeps the last 60 transitions in memory. **Settings** controls
  browser refresh and [model memory](../inference-server/README.md#model-memory). Change model location, device and port
  at startup. The dashboard cannot restart engines or change credentials.

<a id="japanese-transcription-preview"></a>

## Speech recognition

[Model switching instructions](model-setup.md#change-the-speech-model) cover Qwen3-ASR
and multilingual Whisper Tiny. Choose one speech folder at startup.
`speech.vocabulary` reports support for hints. Whisper uses the intersection of
the app languages and the checkpoint language tokens, excluding Cantonese.
It loads local safetensors through Transformers and never runs downloaded code.
The default companion configuration with Qwen supports the 30 languages of [Qwen3-ASR](https://huggingface.co/Qwen/Qwen3-ASR-1.7B).
Choose a code from `speech.languages` in `GET /v1/capabilities` for the
`language` field. Codes are lowercase, including `tl` for Filipino and
`yue` for Cantonese. Older companions advertise only `speech.language`
and require their single language. Update both applications together.
The companion clips audio at EOF and returns empty text for windows
beyond it. The app also bounds requests for older companions and maps
results back to original cue times before caching.
To try it on this checkout, install the optional model below. In the subtitle
app open **Settings → Audio analysis**, save the companion URL and service
token, then enable **Use speech for translation**. Leave this off
for the legacy pyannote service. The connection test checks the base service.
The queue checks model and language support on a cache miss. Follow the
[translation guide](audio-analysis.md#speech-for-translation)
for track choice, evidence and retries. The dashboard displays live progress.

Follow [model downloads](../inference-server/README.md#download-the-models-once)
and your installation guide. Native installs need `requirements-asr.txt`
alongside `requirements.txt` and a model directory at startup
(`--asr-model` in Python, `-AsrModel` in PowerShell). In Compose use
the speech override for your device. It builds with `WITH_ASR=1` and mounts
the selected model read-only at `/speech`. Omit the override or model
argument for voices alone.

Community-1 must be ready. Qwen loads on demand. On CUDA it requires at least
6 GiB free before loading, a conservative check for the tested setup.
Free memory first and prevent competing inference. In unmanaged Performance mode the companion leaves translation models alone and
releases the speech model after 60 idle seconds or before the next voice job. With
standby enabled it releases the speech model before restoring the local profile. Cancellation takes effect between windows.
Loading and a single window can take time.

For POST /v1/tasks use X-Operation transcribe, X-ASR-Model matching the model name and X-ASR-Revision matching
the speech revision from GET /v1/capabilities. Prefix the FLAC bytes with
UTF-8 JSON and supply its byte length in X-Options-Bytes (maximum 131072).
The total upload limit still applies. Example prefix:

~~~json
{"language":"ja","windows":[[100,1900],[2000,4300]],"vocabulary":["馬閃","壬氏"]}
~~~

Supply 1–5000 ordered windows in integer milliseconds, up to 30 seconds each
and four hours combined. Supply up to 64 printable terms of 1–64 characters,
at most 2048 UTF-8 bytes joined by Japanese commas. Use an empty array for
no hints. Only send terms appropriate to the audio service. The result has
one segments entry per window with start, end and text. Times copy the
input. Each clip includes up to 120 ms of audio on either side. Words may
cross cuts. Empty text indicates missing evidence. Never infer identity
from spelling alone.

Node callers can use transcribe in src/core/transcription.js. The audio cache
now also holds private dialogue when this function is used. Keep
the data directory private. Entries share the speaker cache limits and
per-file removal, with separate keys for media, stream, extraction, endpoint,
model revision, language, exact windows and term list. Changing address rules
alone preserves reuse. Changing timings requires new recognition. For other
weights set --asr-revision on the Python command and pass the same revision
to Node. This is an operator declaration. The server does not hash weights.
Clear old results when replacing a model in place.

## GPU memory controls

See [Model memory](../inference-server/README.md#model-memory) for commands,
upgrade defaults and rollback. An authenticated dashboard session with a
matching Origin and X-CSRF can POST the plain mode value to `/admin/memory`.
Startup overrides, uploads, active jobs, held groups and pending recovery
prevent editing. Capabilities expose `memoryMode`, `effectiveMode`,
`modeReason`, `modeEditable`, `reserved`, `recoveryPending` and memory
in bytes. The two `loaded` flags indicate resident weights. A healthy
service with unloaded weights is ready to try loading on demand. A first
load can still fail if the files are incomplete.

Automatic initially separates the models. Later voice tasks may share
with translation when free memory covers the higher of 2 GiB and the
observed PyTorch voice peak plus a further 1 GiB margin. Existing standby
continues across the group. Speech always gets a separate stage in
Automatic. Before cold task loads the guards require 2 GiB for voices,
1 GiB for Whisper Tiny and 6 GiB for either Qwen size. Warm stages check
for 512 MiB of free working space. These thresholds cannot guarantee fit.
Native Windows takes the lower of CUDA and driver-reported free memory by
GPU UUID. Linux containers use CUDA's value. In WSL 2 this can overstate
available space when Windows applications hold GPU memory. Check the host
with `nvidia-smi` before running concurrent workloads.
A failed voice allocation resets Automatic's peak estimate. Retry or text
fallback follows the subtitle app setting. There is no immediate retry loop.

## Speech groups

With managed standby enabled, capabilities report `speechGroups: true` and
`switching`. The subtitle worker can send the same random `X-Speech-Group`
on consecutive transcribe tasks. For managed Automatic and Memory saving,
`audioGroups: true` and the authenticated health header `X-Audio-Groups: 1`
also allow the same group on v1 diarize tasks. The worker checks the header
before sending voice tasks and keeps legacy `/diarize` for other servers.
Use the task ID character and length limits.
Each task still needs its own ID. Poll the active task regularly. A grouped
task checks for lost contact after 90 seconds at model progress callbacks.
When standby is reserved the service keeps it across successful members.
Other owners must wait. Before recognition, sequential modes release voice
weights. At group release they free audio before restoring translation.
Ungrouped managed tasks restore immediately.

After the last task, send authenticated `DELETE /v1/groups/{id}`. A successful
release or an already idle service returns HTTP 200 with `{"released":true}`.
A different owner or active task returns 409. A failed restoration returns
503 with `restore_pending`. Idle groups expire after 60 seconds. The companion
retries failed recovery and shows the stage and elapsed time on the dashboard.
Keep the service running during recovery. After an interruption restart it
with the same profile and configuration directory. Check the original server
and model if recovery remains pending. Never discard the restore marker to
force a different profile to load.

## Companion HTTP API

One installation represents one trusted API client. Anyone sharing that
client's bearer token shares its tasks. Run separate instances for separate
trust domains. Browser sessions cannot use the versioned API and bearer tokens
cannot administer the dashboard. Send Authorization with the Bearer scheme
on all service requests when a token is configured, including health checks.

| Method and path | Behaviour |
| --- | --- |
| GET /health | Plain ready and X-Audio-Device (cpu or cuda) when the base voice service is ready. A model may load on demand. Returns 503 if unavailable. |
| POST /diarize | Existing Node client. Send raw FLAC with Content-Length. Returns whitespace heartbeats then a JSON object containing turns. Check the final body for errors even after HTTP 200. Busy returns 503. |
| GET /v1/capabilities | API version, model, engine version, device, memory in bytes when available, readiness, limits and supported operations. |
| POST /v1/tasks | Send the same FLAC body and X-Task-Id (1–80 ASCII letters, digits, underscores or hyphens). Optional X-Operation defaults to diarize. Optional X-Episode is a printable ASCII label up to 100 characters. Returns task state with 202 while active or 200 when complete. |
| GET /v1/tasks/{id} | Poll by ID after reconnecting. Returns id, label, state, stage, stage percent when known, elapsed seconds, error and finished turns with speaker, start and end in seconds. |
| DELETE /v1/tasks/{id} | Request cancellation. Poll until cancelled. Completed tasks keep their result. |

Upload one seekable mono FLAC file at 16 kHz with a known duration, at most
384 MiB and four hours. Audio remains in memory only. One model request runs
at a time across both APIs. Use a fresh random ID per task. Retrying the same
ID and audio returns the existing task, including failures. A changed audio
fingerprint returns 409 input_conflict. A different request while occupied
returns 409 busy. Other errors include unsupported_capability, missing_model,
insufficient_memory and invalid_audio. After fixing a failure, retry with a
new ID. For example, using PowerShell with a private service token already set
in the environment and a local test file:

~~~powershell
$base = 'http://127.0.0.1:5761/v1'
$headers = @{ Authorization = "Bearer $env:AUDIO_ANALYSIS_TOKEN" }
$id = [guid]::NewGuid().ToString()
Invoke-RestMethod "$base/tasks" -Method Post -Headers ($headers + @{'X-Task-Id'=$id}) -InFile .\sample.flac -ContentType audio/flac
Invoke-RestMethod "$base/tasks/$id" -Headers $headers
~~~

The last 12 completed versioned tasks expire after one hour at the latest.
A restart drops them. A 404 unknown_task means the client can resubmit.
Legacy results go straight to the caller. The [Node cache](audio-analysis.md#saved-voice-timings)
is separate. Voice matching labels both legacy and grouped requests with the season and
episode number as a label when known. Speech recognition uses the task API
with cue windows and optional Japanese vocabulary.

## Check PolyStrata standby

This optional developer check runs from the repository root on the same machine
as PolyStrata. The companion never runs it automatically. Use the actual
listening port and exact model ID. If authentication is enabled, set
POLYSTRATA_API_KEY privately in your shell. The default command only reads
status over loopback.

~~~powershell
$model = 'gemma-4-26b-a4b-qat-ud-q4_k_xl'
python inference-server/check_polystrata.py --port 8780 --model $model
~~~

For the full check, reserve the machine for testing, verify the subtitle queue is
empty and keep other clients idle. Use a single GPU (NVIDIA index 0) with
nvidia-smi, Python 3.12+ and Node 24 available. The test temporarily unloads
the model and may clear its prompt cache. Allow time to reload.

~~~powershell
python inference-server/check_polystrata.py --port 8780 --model $model --exercise
~~~

The check sends a short synthetic prompt, expects a busy response to a
concurrent load, then requests immediate unload. It runs the Node backend
probe three times, checks for unwanted wakeups and measures free GPU memory.
A simulated audio failure exercises cleanup. The check requests a reload of
the current profile only if it still matches and is idle in standby.
An initially sleeping profile stays asleep.

Keep the terminal open until restoration completes. A crash, network failure
or changed server can prevent recovery. If interrupted, repeat the read-only
check and use PolyStrata to reload the original profile if needed. This
diagnostic provides no lock against other clients. A real generation request
can still wake Gemma. See [measured results](implementation-plan.md).

## Linux image and checks

From the repository root, run the dependency-free checks with Python 3.12+.
The console image exercises startup without model packages or downloads.

~~~sh
python3 -m unittest discover -s inference-server
node --check inference-server/ui.js
docker build --target console -t subtitle-inference:check inference-server
docker run --rm -i --network none --entrypoint python subtitle-inference:check - < inference-server/smoke.py
~~~

For [Linux Compose](../inference-server/README.md#linux-compose), check
the merged configuration with `docker compose config`. The CPU speech
override runs independently of the GPU files. For GPU use, verify the CUDA
wheel index, a single NVIDIA device reservation and `--device cuda`. For
speech, check `WITH_ASR=1` and the read-only `/speech` mount. After startup,
check **Models** and run an uncached request for each enabled operation.

### What has been tested

| Environment | Validation |
| --- | --- |
| Linux x86-64 Docker Engine, CPU | Community-1 alone and with multilingual Whisper Tiny, including authenticated tasks and a shared Docker network |
| Linux x86-64 under WSL 2, native Python | Community-1 on CPU and NVIDIA CUDA, plus Qwen3-ASR-1.7B on CUDA |
| Native Windows | Community-1 and supported speech adapters. See [hardware example](audio-analysis.md#tested-hardware-and-models). |
| Linux container on Docker Desktop with WSL 2, NVIDIA | Community-1 → Qwen3-ASR-1.7B → Community-1 in Memory saving mode, authenticated dashboard and both voice APIs. Verified that each model unloaded between requests. |

The Linux trials used a short synthetic voice clip. They covered model
loading and inference. Full episodes, GPU passthrough on a standalone
Linux host and simultaneous Windows translation were outside these tests.
On Windows,
[Docker Desktop requires its WSL 2 backend](https://docs.docker.com/desktop/features/gpu/)
for NVIDIA passthrough. Run the container GPU check in the setup guide first.
The slim image can warn about missing TorchCodec FFmpeg libraries during
the import check. The companion decodes the supplied FLAC with SoundFile
and passes samples to Community-1. The CPU test verified that path.

For a standalone CPU container, put service.token in a private config directory.
Make config and cache writable by UID 10001. Mount the Community-1 directory
containing config.yaml read-only.

~~~sh
docker build -t subtitle-inference:cpu inference-server
docker run --rm -p 127.0.0.1:5761:5761 \
  -v "$PWD/config:/config" -v "$PWD/cache:/cache" \
  -v "$PWD/model:/models:ro" subtitle-inference:cpu
~~~

The container listens on all interfaces inside its network. Limit access to
trusted clients. Keep credentials out of images and archives. Use
`docker stop --signal SIGINT` when idle for the standalone container.

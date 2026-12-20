# Inference Server design

**Design and roadmap.** The [companion dashboard and API](inference-server.md) are implemented.
[Manual PolyStrata switching](inference-server.md#check-polystrata-standby) has passed a live test.
[transcription and caching](inference-server.md#speech-recognition)
are available in the queue when enabled. The Node worker [groups audio work](queue-and-backends.md#automatic-audio-groups)
automatically. The companion can [manage local PolyStrata standby](model-setup.md#3-start-both-services) for voices and speech according to [memory mode](../inference-server/README.md#model-memory). For voices only, use the
[audio guide](audio-analysis.md). Track implementation in the [handoff](implementation-plan.md).

## Ownership

Keep both applications in this repository. The Node app on Ubuntu owns the
durable episode queue, media access, track selection, FFmpeg extraction,
metadata, reusable results, character rules, translation and sidecar writes.
Keep its existing OpenAI-compatible backend pool and serialized model requests.
Text-only users need no Python or GPU dependencies.

The [independently packaged companion](inference-server.md#standalone-package)
in `inference-server/` has one browser UI and the same API across operating systems.
Keep old launch instructions working through migration. The service owns GPU
allocation, local engine profiles and temporary audio. Ubuntu sends selected
audio and a task ID. The PC needs no media share, Arr keys or Docker host access.

## Runtime and storage

Start natively on Windows with a pinned Python environment and one launcher.
Support a Linux container from the same source. Package inference libraries,
CUDA user-space dependencies, workers and static UI in the image. Install GPU
drivers and the NVIDIA container runtime on the Linux host. Mount versioned
weights at `/models` read-only, writable configuration at `/config`, and
download/runtime cache at `/cache`. Provision gated weights separately.
Keep scratch audio bounded and delete it on completion, cancellation and
startup recovery. Keep PolyStrata external, reachable over a configured URL.
Never mount the Docker socket or Windows executables in the Linux image.

[Docker VMM](https://docs.docker.com/desktop/features/vmm/) on Windows lacks
the NVIDIA GPU passthrough required by these workers. Use WSL 2 if testing
containers on Windows. [Docker Model Runner](https://docs.docker.com/ai/model-runner/inference-engines/)
is an optional future backend. Its engines do not establish support for the
complete pyannote, Qwen and PolyStrata workflow. Measure cold load, warm
inference, transfer time and peak memory on equivalent hardware before
claiming a performance difference.

## Model control

Treat device placement and lifecycle control as separate settings. A dedicated
LLM host only needs to serve translation. Pyannote and ASR may still share
another GPU. Existing external endpoints retain their current behaviour unless
the operator explicitly enables management for a local profile.

1. **PolyStrata on this PC.** Keep the current executable and profile.
   The [installed revision's control documentation](https://github.com/simplexai-labs/PolyStrata/blob/7bcbc3a5858f8b3de8c3b907e0d02bc55a618e00/docs/DETAILS.md)
   and [server implementation](https://github.com/simplexai-labs/PolyStrata/blob/7bcbc3a5858f8b3de8c3b907e0d02bc55a618e00/terminal/serve/server.py)
   expose GET `/v1/status` and JSON POST `/v1/unload` and `/v1/load`.
   Use the configured credentials and current profile. Treat HTTP 409 as busy.
   Unloading leaves the HTTP server available. A generation request can reload
   the model automatically. Reserve this endpoint for coordinated clients.
2. **Other supported APIs.** Upstream [llama-server router mode](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md#router-mode)
   exposes GET `/models`, POST `/models/load` and POST `/models/unload`.
   Check the installed version and launch mode before offering this adapter.
3. **External.** Health and normal inference only. If memory is insufficient,
   wait or report a clear configuration error. Never assume permission to
   unload a model just because an endpoint exists.

Keep engine startup, updates and shutdown under operator control. No generic
process manager, custom engine forks, remote command execution or process
killing. The companion manages its own Python audio models in memory.
If API support disappears after an upgrade, disable switching and explain
the mismatch. Do not fall back to controlling operating system processes.

The companion serializes tasks. When explicitly configured for a local
PolyStrata profile, it checks for busy requests and records the profile and
server identity before unloading an idle model. Qwen checks free GPU memory.
An unrelated client can still wake Gemma. The service checks for this during
audio analysis. A pending recovery marker survives restart. Keep it with the
original profile until recovery completes. See the [group protocol](inference-server.md#speech-groups)
for the polling, release and recovery rules. Coordination assumes one trusted
subtitle server. There is no GPU-wide lock on other applications.

## Service contract and WebUI

Preserve GET `/health` and authenticated POST `/diarize` for existing clients.
Implemented versioned routes under `/v1` on the companion service include
`GET /capabilities` for engine versions, devices and supported operations,
`POST /tasks` for idempotent submission, `GET /tasks/{id}` for progress and
results, and `DELETE /tasks/{id}` for cancellation. Bind task IDs to clients
and input fingerprints. Reconnect by ID after disconnects. Expire results
after acknowledgement or a bounded retention period. Use stable error codes
for busy, insufficient memory, missing model and unsupported capability.

Default to loopback. Require authenticated LAN access, a distinct admin
session for the WebUI, origin and CSRF checks for changes, bounded uploads,
and redacted errors. Use TLS across untrusted networks. Keep service tokens
out of the browser and logs. Provide Dashboard, Models, Activity and Settings.
Show current episode, stage, elapsed time, device memory, loaded model and
recovery actions. Keep continuous progress in live views and transitions
and failures in history. Allow local management only when safe.

## Scheduling and translation

Grouping is automatic when either audio step is enabled. Text-only users
keep the existing defaults. With one shared service and profile, the worker
admits up to four episodes before checking their caches at each step.
Only uncached work reaches the models.

- One episode runs through all required stages in order.
- Two or more share a bounded group. Run diarization across the group, then
  transcription, optional alignment and finally LLM work. Execute one request
  at a time. Close group membership at a stage boundary, honor priorities and
  avoid starvation. Never interrupt running work for a new arrival.
- Recheck cancellation, Bazarr arrivals, media changes and monitoring rules
  between stages. Isolate individual failures. Keep existing context blockers
  before translation and avoid a cycle between context and audio preparation.

Start with Japanese audio plus existing subtitle timings. Run pyannote
Community-1 for anonymous turns and [Qwen3-ASR-1.7B](https://github.com/QwenLM/Qwen3-ASR)
for speech with Japanese names and terminology. Test alignment on longer
utterances and overlaps before requiring another model. Keep reliable ASS
speaker tags, preserve unknowns and separate speaker from listener. Give Gemma
the Japanese transcript as primary evidence and English as optional context.
Keep directional address rules, glossary, cue IDs, formatting and translation
validation. Handle signs without speech separately. The [Phase 7 trial](scene-evaluation.md)
found errors in both audio-only creation and scene review. Both remain experiments.

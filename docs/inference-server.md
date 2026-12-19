# Inference Server

This optional Python companion runs pyannote Community-1 and serves a browser dashboard
on the same port. It groups voices. The Node application still owns media, subtitle
timings, character matching, translation and the durable queue. PolyStrata stays
under your control. There is no transcription or automatic model switching in this build.

## Windows setup and upgrades

For a clean install follow [Install pyannote on Windows](audio-analysis.md#2-install-pyannote-on-windows).
To try this checkout alongside an existing installation, use a **different port**.
This example runs on CPU with the existing environment and weights. It keeps logs
and the dashboard password in the new companion folder. Set a separate service
token there if testing the versioned API.

~~~powershell
$old = 'E:\Personal\AI\pyannote-audio'
.\inference-server\start.ps1 -Device cpu -Port 15761 -Python "$old\.venv\Scripts\python.exe" -Model "$old\model"
~~~

Open http://127.0.0.1:15761/ in that example. For a permanent upgrade, wait for
idle, press Ctrl+C once and wait for **Service stopped**. Save the existing
scripts outside the service folder, then copy the files as shown in the
[Windows installation instructions](audio-analysis.md#2-install-pyannote-on-windows).
Keep the existing model folder, virtual environment and service.token. Skip the
download and installation steps if those versions already match. Existing
CPU and GPU commands still work. To roll back, stop the companion and restore
the saved scripts. The old audio-service entry point inside a checkout needs
its sibling inference-server directory. Copying just two files no longer works.

The default address is http://127.0.0.1:5761/. With -Listen, use that address
instead of 127.0.0.1. Keep this service on a trusted private network. Use a
TLS proxy or secure tunnel across networks and preserve the public Host header.
Do not expose the Python server to the public internet.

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
  queue job in Subtitle Translator to stop translation.
* **Models** shows the installed engine, device readiness and recovery advice.
  **Activity** keeps the last 60 transitions in memory. **Settings** controls
  browser refresh and explains limits. Change model location, device and port
  at startup. The dashboard cannot restart engines or change credentials.

## Companion HTTP API

One installation represents one trusted API client. Anyone sharing that
client's bearer token shares its tasks. Run separate instances for separate
trust domains. Browser sessions cannot use the versioned API and bearer tokens
cannot administer the dashboard. Send Authorization with the Bearer scheme
on all service requests when a token is configured, including health checks.

| Method and path | Behaviour |
| --- | --- |
| GET /health | Plain ready and X-Audio-Device (cpu or cuda) when loaded. Returns 503 if unavailable. |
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
is separate. The Node client still uses the legacy endpoints and sends only
the season and episode number as a label when known.

## Check PolyStrata standby

This optional developer check runs from the repository root on the same PC
as PolyStrata. The companion never runs it automatically. Use the actual
listening port and exact model ID. If authentication is enabled, set
POLYSTRATA_API_KEY privately in your shell. The default command only reads
status over loopback.

~~~powershell
$model = 'gemma-4-26b-a4b-qat-ud-q4_k_xl'
python inference-server/check_polystrata.py --port 8780 --model $model
~~~

For the full check, reserve the PC for testing, verify the subtitle queue is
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

For experimental CPU inference, put service.token in a private config directory.
Make config and cache writable by UID 10001. Mount the Community-1 directory
containing config.yaml read-only. The full runtime image still needs validation.

~~~sh
docker build -t subtitle-inference:cpu inference-server
docker run --rm -p 127.0.0.1:5761:5761 \
  -v "$PWD/config:/config" -v "$PWD/cache:/cache" \
  -v "$PWD/model:/models:ro" subtitle-inference:cpu
~~~

The container listens on all interfaces inside its network. Limit access to
trusted clients. Keep credentials outside the build context. GPU runtime
validation and release packaging remain future work.

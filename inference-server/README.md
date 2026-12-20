# Inference Server

This is the audio companion for Subtitle Translator. Install it once on the
machine that will process audio. Your library stays on the subtitle server.

## Already installed? Start here

1. Start your translation backend. For the shared GPU setup, start your usual
   Gemma profile in PolyStrata. Leave it running.
2. On Windows open PowerShell in the folder containing `start.ps1`. Run
   **one** [launch command](#choose-one-launch-command). On a PC with a
   preconfigured **Start GPU.cmd**, double-click that instead. On Linux run
   `docker compose up -d` with the same Compose files you installed.
3. Wait for **Listening**. Open the address printed in the window. Sign in
   with the contents of `admin.token`. Check **Models**. An audio model that
   says **Ready to load on request** is normal.
4. Leave the service running. The subtitle app starts work automatically
   when the relevant audio option is enabled and an episode is queued.
5. To stop, press Ctrl+C once in the service window and wait for **Service
   stopped**. For a background Windows instance create an empty
   `stop.request` file in the configuration folder. A configured **Stop.cmd**
   does this for you. Wait for the active job and GPU recovery to finish.

## First installation

| What you want | What to install |
| --- | --- |
| Translate existing subtitles only | An OpenAI-compatible translation backend. Skip this companion. |
| Identify recurring voices | Community-1 and the companion |
| Also use speech for meaning | Add Qwen3-ASR or multilingual Whisper Tiny and the ASR packages |
| Share the GPU with Gemma automatically | Add the local PolyStrata options below |

Community-1 is required by this companion even when the voice option in the
subtitle app is off. No alignment model, media share or Node install is
needed here. The ZIP excludes models and passwords.

Extract the ZIP into a private folder or use the repository's
`inference-server` directory. Open a terminal there. Confirm you see
`server.py`, `standby.py`, `tasks.py` and `start.ps1`. Keep all files together.
On Windows install [PowerShell 7](https://github.com/PowerShell/PowerShell/releases),
[uv](https://docs.astral.sh/uv/getting-started/installation/) and the
[Hugging Face CLI](https://huggingface.co/docs/huggingface_hub/guides/cli).
Verify with `uv --version` and `hf --help`. For NVIDIA check `nvidia-smi`.

### Download the models once

Accept the [Community-1 terms](https://huggingface.co/pyannote/speaker-diarization-community-1)
in the browser with the account you will use to download the model. Create
a read token with access to that repository and enter it when prompted.

~~~sh
hf auth login
hf download pyannote/speaker-diarization-community-1 --local-dir model
~~~

Check for `model/config.yaml`. For optional transcription also run

~~~sh
hf download Qwen/Qwen3-ASR-1.7B --revision 7278e1e70fe206f11671096ffdd38061171dd6e5 --local-dir qwen-asr
~~~

## Windows

Use PowerShell 7 and uv. Start in a fresh private folder. These NVIDIA wheels
also support CPU use. For CPU only, change cu128 to cpu and cuda to cpu.

~~~powershell
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe --index-url https://download.pytorch.org/whl/cu128 torch==2.10.0 torchaudio==2.10.0
uv pip install --python .venv\Scripts\python.exe -r requirements.txt
if (!(Test-Path service.token)) {
  [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) | Set-Content -Encoding ascii service.token
}
uv pip check --python .venv\Scripts\python.exe
~~~

For transcription also install

~~~powershell
uv pip install --python .venv\Scripts\python.exe -r requirements.txt -r requirements-asr.txt
~~~

### Choose one launch command

Use the first command for a quick local voice test. If the subtitle app
is on another computer, use the PC's actual private IPv4 address from
`ipconfig` in place of the example. Allow TCP 5761 only from trusted devices.

~~~powershell
# Voices only, local PC
.\start.ps1 -Device cpu

# Voices only, accessible to Ubuntu
.\start.ps1 -Listen 192.168.1.50 -Device cuda

# Voices and speech, sufficient dedicated GPU memory
.\start.ps1 -Listen 192.168.1.50 -Device cuda -AsrModel .\qwen-asr

# Voices and speech, sharing one GPU with local PolyStrata
.\start.ps1 -Listen 192.168.1.50 -Device cuda -AsrModel .\qwen-asr -PolyStrataModel gemma-4-26b-a4b-qat-ud-q4_k_xl -PolyStrataPort 8780
~~~

The last command allows local standby for audio work according to the
[selected memory mode](#model-memory). The service restores a previously
loaded translator afterwards. For voice matching alone omit `-AsrModel`
and its path, then select Memory saving.
Check the exact local model ID and port with
`(Invoke-RestMethod http://127.0.0.1:8780/v1/status).model`.
Use the same PC for both services and reserve this endpoint for the subtitle
app. A separate chat client can wake Gemma during speech recognition.
If needed set `POLYSTRATA_API_KEY` privately for this process. Without
`-PolyStrataModel` the companion leaves your translation backend alone.

If your voice weights already exist elsewhere, append
`-Model 'E:\path\to\model'` to any command. Use `-Port` for the audio
service port. It is separate from the translation backend port.

## Model memory

If your translator and voice model cannot fit together, start the shared
GPU command above with `-MemoryMode saving` appended. This also works on
first launch before you can open the dashboard. With the explicit local
profile, one uncached episode can run in the following order.

1. Check the profile and put an idle translator in standby.
2. Load Community-1 and group voices. Release it before loading speech.
3. Recognize speech and release the speech model.
4. Restore the translator if this server put it in standby.

Cached and disabled steps are skipped. A group of up to four episodes
can share one standby period. The queue sends one request at a time.
Keep other clients idle during analysis. A separate client can wake the
translator independently.

To change the mode in the browser, omit launch overrides. Open **Settings →
Model memory**, select a mode and click **Save mode** when idle. This
releases idle audio models and saves `memory-mode.txt` in the configuration
folder. Dashboard shows the last decision, free space and recovery status.

| Choice | When to use it |
| --- | --- |
| Automatic (`automatic`) | Starts conservatively. Once a voice peak is known, allows voices alongside translation if there is room. Separates voice and speech models. |
| Memory saving (`saving`) | Load one audio model at a time. Request standby for either step when a local profile was supplied. |
| Performance (`performance`) | Keep voices loaded. Only speech recognition requests local standby. Allow room for voices plus the larger of speech and translation. |
| External (`external`) | Release audio after each request and never control the translator. Useful for CPU, another GPU or a separate machine. |

From highest priority to lowest, the mode comes from `-MemoryMode` (Python
`--memory-mode`), `INFERENCE_MEMORY_MODE`, then the saved file. The first
two lock dashboard editing. A new managed configuration without an existing
admin file, log or recovery marker starts in Automatic. Older installations
without a saved setting and unmanaged launches default to Performance.
Choose Performance to revert. Finish recovery before changing profiles,
rolling back or choosing External. Keep the original configuration folder.

In Compose, use `INFERENCE_MEMORY_MODE=saving` in the Compose environment
or leave it blank for dashboard control. Standard containers manage only
their own audio weights. Without an explicit local profile **every** mode
leaves translation alone. CPU mode needs no GPU. A smaller card must still
fit the largest individual model and its working space. On Windows ensure
the NVIDIA driver provides `nvidia-smi.exe` in System32. If GPU memory
cannot be checked, GPU tasks fail safely. Try CPU or a smaller model.

## Linux Compose

Use Docker Engine with Compose on Linux x86-64. For a GPU, install compatible
NVIDIA drivers and configure NVIDIA Container Toolkit for Docker first.
The container runs as UID 10001. Allow it to read the model files and
traverse their directories. Keep config private. On a fresh host run

~~~sh
sudo install -d -m 700 -o 10001 -g 10001 config
sudo sh -c 'umask 077 && set -C && openssl rand -hex 32 > config/service.token && chown 10001:10001 config/service.token'
~~~

Run only one of the following lines. The two GPU variants are experimental.

~~~sh
# CPU
export COMPOSE_FILE=compose.yaml
# NVIDIA
export COMPOSE_FILE=compose.yaml:compose.gpu.yaml
# NVIDIA with transcription
export COMPOSE_FILE=compose.yaml:compose.gpu.yaml:compose.gpu-asr.yaml
~~~

Use the same selection for every command. Give each installation its own
project name with `export COMPOSE_PROJECT_NAME=inference1`. Run

~~~sh
docker compose config -q
docker compose up --build -d --wait
docker compose ps
docker compose logs --tail 30
~~~

The image includes the engines. Model directories are mounted read-only.
The named cache volume is disposable. Credentials and logs live in config.
The health check tests authenticated Community-1 readiness. If unhealthy,
check logs, file permissions, the selected device and available memory.

## Connect and verify

Open http://127.0.0.1:5761 and sign in with the generated `admin.token`
(inside config on Linux). Check Models for Community-1 and the expected
device. Keep the password separate from `service.token`. For another host
set `INFERENCE_BIND` to your private LAN IP before Compose up or append
`-Listen YOUR_LAN_IP` to the Windows launch command. Restrict access to
trusted clients. Use TLS or a tunnel across networks.

In Subtitle Translator open Settings → Audio analysis. Enter the reachable
URL and contents of `service.token`, test and save. Enable the desired options.
Try one uncached episode and check Activity. Speech needs a compatible
subtitle app and supported tagged audio. Only an uncached transcription exercises speech model
loading. Qwen requires at least 6 GiB free before loading on CUDA. The
provided Linux Compose files use independently managed translation backends.

## If something looks wrong

| Symptom | Check |
| --- | --- |
| Browser cannot connect | Wait for Listening. Use the IP and port printed there. Check firewall and that the previous service is stopped. |
| Dashboard opens but login fails | Read `admin.token` from the current configuration folder. The Ubuntu connection uses `service.token`. The download token is different again. |
| Ubuntu reports offline | Test the LAN address from Ubuntu. Using localhost in Docker points inside that container. Check the service token and save the connection. |
| GPU unavailable | Verify the NVIDIA driver and CUDA build of PyTorch. Try the CPU voice test. |
| Speech is missing | Check Models, the optional dependencies, audio language tag, selected subtitle track and Queue history. Cache hits intentionally skip the PC. |
| PolyStrata recovery needed | Keep the original profile running and idle. Check its port and model name. Restart the companion to retry recovery. Preserve `restore-polystrata.json` while recovery is pending. |

For several episodes, the service may keep the speech model loaded between
requests. Watch the dashboard for GPU recovery after the last episode. If
the subtitle server disconnects, an idle group expires after 60 seconds.
Keep PolyStrata open until recovery finishes.

Read `progress.log` for stage changes. On Windows use
`Get-Content .\progress.log -Tail 15 -Wait` in a second window.

## Switch speech models

### Try multilingual Whisper Tiny

Use the same Community-1 installation and optional packages. Keep the
original speech folder for rollback. This option uses the multilingual
[OpenAI checkpoint](https://huggingface.co/openai/whisper-tiny). The English-only
variant and arbitrary model directories are unsupported.

1. In the companion folder, download the pinned weights to a new directory.

~~~powershell
hf download openai/whisper-tiny --revision 169d4a4341b33bc18d8881c4b69c2e104e1cc0af --include "*.json" --include "merges.txt" --include "model.safetensors" --local-dir .\whisper-tiny
~~~

2. Wait for the queue and any shared GPU group to finish. Stop the companion.
   Start it with your usual options, replacing the speech path with
   `-AsrModel .\whisper-tiny`. For Linux Compose with the GPU ASR override,
   set `ASR_MODEL_DIR=./whisper-tiny` in the companion project environment
   and recreate the service. The mount stays read-only.
3. Under **Models**, check the reported name, revision and language codes.
   Merge both values below into the subtitle app service environment.
   Recreate the subtitle container while idle.

~~~yaml
environment:
  AUDIO_SPEECH_MODEL: whisper-tiny
  AUDIO_SPEECH_REVISION: 169d4a4341b33bc18d8881c4b69c2e104e1cc0af
~~~

4. Check **Settings → Audio analysis** for the expected model. With speech
   enabled, try an uncached episode. Watch **Active jobs** and inspect
   **View audio analysis**. This adapter supports 29 of the app's 30 audio
   languages, excluding Cantonese. It transcribes each cue independently
   without vocabulary hints. Short or noisy clips can produce poor text.
5. To return to the default model, restore the original launch path and
   remove the two subtitle environment overrides. Restart both services.
   Each model uses a separate transcript cache. Voice timings can be reused.

## Upgrade and rollback

Wait for idle. Back up scripts, credentials and settings privately. Keep the
old installation intact. Stop it with Ctrl+C or `docker compose stop`.
Extract the new archive in a separate directory. Reuse the weights and copy
both token files with their original permissions (legacy installs may have
only service.token). Skip token generation. Use a fresh environment or a
different Compose project name. Repeat the checks above. To roll back, stop
the new service and run the previous launcher or `docker compose start` with
the old project and files. Disable speech before returning to a
voice-only service. Restarting drops in-memory tasks and browser sessions.

# Inference Server

This optional service helps subtitle-translatarr group voices and recognize
speech. It includes a web dashboard on port 5761. If you only want to translate
existing subtitle text, skip this installation. Your translation model runs
separately.

## First installation

**Start here even if you plan to use Docker.** You download the model files
once, then choose one way to start the server. The Python setup or Docker build
installs pyannote.audio for you. The companion can run on a different machine
from subtitle-translatarr.

| What you want | Download | What to enable in subtitle-translatarr |
| --- | --- | --- |
| Tell voices apart | Community-1 | Use audio to identify speakers |
| Recognize words | Community-1 and one speech model | Use speech for translation |
| Both | Same two downloads | Both options |

If you are unsure, try voices only on CPU first. You can add speech later
using the same folder and tokens. For an NVIDIA GPU with enough free
memory, Qwen3-ASR-1.7B matches the subtitle app defaults.

1. Choose **one** installation below for the machine that will process audio.
   It needs no media folders, library credentials or Node.js.
2. Extract [inference-server.zip](https://github.com/Nreel/subtitle-translatarr/releases/latest/download/inference-server.zip) into a private folder, or open the
   repository's `inference-server` folder. Run commands from the directory
   containing `server.py` and `compose.yaml`. Keep the files together.
3. Install the [Hugging Face CLI](https://huggingface.co/docs/huggingface_hub/guides/cli)
   where you download the models. If you use [uv](https://docs.astral.sh/uv/getting-started/installation/),
   run `uv tool install huggingface_hub`. Check `hf --help` in a new terminal.
4. [Download the models](#download-the-models-once) before using the table
   below. After installation, [connect the app](#connect-and-verify).

| Installation | What you need | Start again after setup |
| --- | --- | --- |
| [Linux Docker Compose](#linux-compose) | Docker Engine with Compose. No host Python environment for inference. | `docker compose up -d --wait` with the same files |
| [Linux with Python](#linux-with-python) | Python 3.12 via uv, no Docker needed | Repeat the chosen Python launch command |
| [Windows](#windows) | PowerShell 7 and uv, no Docker needed | Repeat the chosen `start.ps1` command |
| [Docker Desktop on Windows](#docker-desktop-on-windows) | WSL 2 engine, Linux containers and PowerShell 7 | `docker compose up -d --wait` from the same folder |

CPU works without a graphics card. For NVIDIA, check `nvidia-smi` first.
Use one setup per folder. Keep downloaded models, passwords and logs private.
A new service needs its own `service.token`. On upgrades [keep your existing
credentials](#upgrade-and-rollback).

### Download the models once

Accept the [Community-1 terms](https://huggingface.co/pyannote/speaker-diarization-community-1)
in the browser with the account you will use to download the model. Create
a [read token](https://huggingface.co/settings/tokens) with access to that
repository. From the folder containing `server.py`, run the following commands.
Paste the token at the login prompt only. You can decline saving it to Git.

~~~sh
hf auth login
hf download pyannote/speaker-diarization-community-1 --local-dir model
~~~

If the download returns 401 or 403, run `hf auth whoami`. Check that the
account accepted the terms and the token has read access, then try again.
Confirm that `model/config.yaml` exists. Community-1 is required even for
speech-only use. Stop downloading here if you only need voice grouping.

For speech recognition choose **one** additional download. Qwen3-ASR-1.7B
matches the subtitle app defaults. Use a separate directory for each model.

~~~sh
hf download Qwen/Qwen3-ASR-1.7B --revision 7278e1e70fe206f11671096ffdd38061171dd6e5 --local-dir qwen-asr
~~~

For a smaller CPU installation, use multilingual [Whisper Tiny](#try-multilingual-whisper-tiny).
Follow that section for its download and the two required subtitle app settings.

### Check your folder before starting

For voices and Qwen, the files below should be in the same project folder.
For voices alone, skip the last line. Keep all other extracted files too.

~~~text
inference-server/
  server.py
  start.ps1
  compose.yaml
  model/config.yaml
  qwen-asr/config.json
~~~

Continue with **one** setup. [Linux Docker](#linux-compose) ·
[Docker Desktop on Windows](#docker-desktop-on-windows) ·
[Linux with Python](#linux-with-python) · [Windows](#windows)

## Linux Compose

Use [Docker Engine and Compose](https://docs.docker.com/compose/install/)
on Linux x86-64. The companion builds locally. It is separate from the
published subtitle-translatarr image. The build downloads Python packages.
Weights are mounted read-only and credentials stay outside the image.

**1. Prepare private storage.** On a fresh installation with standard Linux
Docker permissions, create the configuration directory for container user
10001. Run these commands once. Do not replace an existing token.

~~~sh
sudo install -d -m 700 -o 10001 -g 10001 config
sudo sh -c 'umask 077 && set -C && openssl rand -hex 32 > config/service.token && chown 10001:10001 config/service.token'
~~~

Allow UID 10001 to read model files and enter the model directories.
If using rootless Docker or user namespaces, account for the host UID mapping.
Keep `config` writable and private. The named cache volume is disposable.

**2. Choose a configuration.** Create a file called `.env` next to
`compose.yaml` with **one** of the following settings. This keeps the
choice across terminal sessions. The GPU options require a working
[NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)
and compatible driver. Test Docker access with
`docker run --rm --gpus all ubuntu:24.04 nvidia-smi` before building for GPU.
A working host driver alone does not prove container access. On Windows,
[Docker Desktop GPU passthrough](https://docs.docker.com/desktop/features/gpu/)
requires its WSL 2 backend. Linux Docker CPU inference has been tested
with Community-1 and Whisper Tiny. GPU inference with Community-1 and
Qwen3-ASR-1.7B passed on [Docker Desktop with WSL 2](#docker-desktop-on-windows).

| Audio features | Line to put in the companion’s `.env` |
| --- | --- |
| CPU, voices only | `COMPOSE_FILE=compose.yaml` |
| CPU, voices and Whisper Tiny | `COMPOSE_FILE=compose.yaml:compose.cpu-asr.yaml` |
| NVIDIA, voices only | `COMPOSE_FILE=compose.yaml:compose.gpu.yaml` |
| NVIDIA, voices and Qwen | `COMPOSE_FILE=compose.yaml:compose.gpu.yaml:compose.gpu-asr.yaml` |

The CPU speech option expects `./whisper-tiny`. The GPU speech option
expects `./qwen-asr`. To use another supported folder, add
`ASR_MODEL_DIR=./qwen-asr` or your chosen path on its own line.
Larger models need more memory. For another computer to connect, see
[network setup](#connect-and-verify) before starting.

**3. Build and start.** The first build can take several minutes.

~~~sh
docker compose config -q
docker compose up --build -d --wait
docker compose ps
docker compose logs --tail 30
~~~

Look for **healthy**. The check authenticates against the voice service.
It does not transcribe audio. Check the model and run a new task below.
Use `docker compose logs -f` to watch progress. Ctrl+C exits the log
viewer. Run `docker compose stop` when idle to stop the service.

## Docker Desktop on Windows

Use this route for a Linux container on Windows. If you want the companion
to put a Windows PolyStrata profile into standby on a shared GPU, use the
[native Windows launcher](#windows) instead. The container manages only
its own audio models.

**Check GPU memory on Windows.** Run `nvidia-smi` on the host before
starting a shared GPU workload. CUDA in WSL can report more free memory
than the card has available when Windows apps are using the GPU. Allow at
least 6 GiB free for Qwen and room for other active applications. The
dashboard alone cannot confirm this. With limited memory, stop other GPU
work first or use a dedicated device.

1. Choose the [WSL 2 engine](https://docs.docker.com/desktop/features/wsl/)
   in Docker Desktop and use Linux containers. Switching engines can show a
   different set of local images and containers. Check for active work first.
2. For NVIDIA, run the check below in PowerShell. Confirm your GPU appears
   **inside the container** before building. If the runtime reports a missing
   `libnvidia-ml.so.1`, check the active Docker engine and GPU driver first.

~~~powershell
docker info --format '{{.KernelVersion}}'
docker run --rm --gpus all ubuntu:24.04 nvidia-smi
~~~

3. Use a private folder containing the extracted companion, `model` and
   `qwen-asr` from the [download step](#download-the-models-once). In
   PowerShell 7 create a new configuration folder and random service token
   on first installation. Skip this step when reusing an existing config.

~~~powershell
New-Item -ItemType Directory -Path config -Force | Out-Null
if (!(Test-Path config/service.token)) {
  [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) | Set-Content -Encoding ascii config/service.token
}
~~~

4. For GPU voices and speech, put these lines in the companion's `.env`.
   Compose on Windows separates file names with `;`. For voices only,
   leave out the last file. The example port avoids conflicting with a native
   service on 5761.

~~~dotenv
COMPOSE_FILE=compose.yaml;compose.gpu.yaml;compose.gpu-asr.yaml
INFERENCE_MEMORY_MODE=saving
INFERENCE_PORT=15769
~~~

5. Run `docker compose config -q` and `docker compose up --build -d --wait`.
   Open `http://127.0.0.1:15769` and sign in with `config/admin.token`.
   Follow [Connect and verify](#connect-and-verify) using your chosen port.
   For another machine to connect, set `INFERENCE_BIND` to your private
   address before startup. Use `docker compose stop` when idle.

## Linux with Python

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and
OpenSSL. Use a fresh folder owned by your user. For CPU leave the index
as shown. For NVIDIA replace `cpu` in the index URL with `cu128`.

~~~sh
umask 077
mkdir -p config
( set -C; openssl rand -hex 32 > config/service.token )
uv venv --python 3.12 .venv
uv pip install --index-url https://download.pytorch.org/whl/cpu torch==2.10.0 torchaudio==2.10.0
uv pip install -r requirements.txt
~~~

For speech also run

~~~sh
uv pip install -r requirements.txt -r requirements-asr.txt
~~~

Check the environment with `uv pip check`. Start **one** of these examples.
Use `--device cpu` or `--device cuda` to match the installation. For other
model folders, change `--model` and `--asr-model`. Omit the latter for
voices alone.

~~~sh
# Local CPU, voices only
.venv/bin/python server.py --config config --model model --device cpu

# Local CPU with speech
.venv/bin/python server.py --config config --model model --device cpu --asr-model whisper-tiny

# NVIDIA with speech, listening on your private network address
.venv/bin/python server.py --config config --model model --device cuda --asr-model qwen-asr --host 192.168.1.50 --memory-mode saving
~~~

Replace the example IP with this computer's address or omit `--host` for
local access. Add `--port 15761` to use another port. Check **Listening**
and follow `tail -f config/progress.log` in a second terminal.
Press Ctrl+C once in the service terminal to stop. Wait for **Service stopped**.

## Windows

Install [PowerShell 7](https://github.com/PowerShell/PowerShell/releases) and [uv](https://docs.astral.sh/uv/getting-started/installation/). Start in a fresh private folder. These NVIDIA wheels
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

# Voices only, accessible to another machine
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

If a translator shares your GPU, reserve space for it while it is running. Memory saving can separate the two audio models. Only an explicitly
configured local PolyStrata profile can enter standby automatically.

For the shared Windows GPU command append `-MemoryMode saving`. For Python with CUDA
and a compatible local loopback endpoint use
`--memory-mode saving --polystrata-model MODEL_ID --polystrata-port 8780`.
These flags work on first launch before you open the dashboard. With the explicit local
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

## Connect and verify

Keep the terminal running for a native installation. Use a second terminal
or a private text editor to read tokens. The two token files serve different
purposes. Never share their contents in screenshots or logs.

| Task | Native Windows | Linux examples and Docker |
| --- | --- | --- |
| Sign in to the audio dashboard | `admin.token` | `config/admin.token` |
| Connect subtitle-translatarr | `service.token` | `config/service.token` |



1. Open `http://127.0.0.1:5761` on the service host for a local installation.
   If you bound the service to a private address, use that address instead.
   Sign in with **admin.token**, created on first start. Check **Models**.
   “Ready to load on request” is normal. Look in `config/` for the Linux
   commands above or beside `start.ps1` for the default Windows setup.
   On Linux with Docker, read the files privately using
   `sudo cat config/admin.token` or `sudo cat config/service.token`.
2. Choose how **subtitle-translatarr** will reach the companion. The default
   address is local only. Port 5761 serves both the dashboard and API.
   Restrict it to trusted clients. Use TLS or a secure tunnel across networks.
3. In **Settings → Audio analysis**, enter the reachable URL without `/v1`
   and the contents of **service.token**. Click **Test connection**, choose **Use audio to
   identify speakers**, **Use speech for translation** or both, then
   click **Save audio settings**. A Hugging Face token is only for downloads.
4. Queue a file with timed text subtitles and supported tagged audio.
   Check **Activity** and **Queue → Active jobs**. Use an uncached file to
   test speech. Open the file in subtitle-translatarr and choose **View
   audio analysis**. Look for voice IDs or recognized words. Cached results can
   skip the service entirely. Qwen requires
   at least 6 GiB free on CUDA before loading.

### Another machine on your network

Use the private address of the machine running Inference Server, for example
`http://192.168.1.50:5761`. Use `--host 192.168.1.50` on native Linux,
`-Listen 192.168.1.50` on Windows, or add `INFERENCE_BIND=192.168.1.50`
to the companion’s Compose `.env` and run `docker compose up -d --wait`.
Use your actual address. A container cannot reach another service through
its own `localhost`.

### Both services in Docker on one host

Keep the default loopback port for the browser. Connect the services via
a [shared private network](https://docs.docker.com/compose/how-tos/networking/#use-an-existing-external-network).
Run `docker network create subtitle-audio` once. In **both** Compose files
merge the following network entries, using `inference` as the service name
in the companion file and `subtitle-translator` in the app file. Keep your
existing networks and other settings.

~~~yaml
services:
  inference:
    networks: [default, subtitle-audio]
networks:
  subtitle-audio:
    external: true
~~~

Apply each project with `docker compose up -d` when idle. In the app use
`http://inference:5761`. This name works inside the shared network. Open
the dashboard through the published port in your browser.

## If something looks wrong

| Symptom | Check |
| --- | --- |
| Browser cannot connect | Wait for Listening. Use the IP and port printed there. Check firewall and that the previous service is stopped. |
| Dashboard opens but login fails | Read `admin.token` from the current configuration folder. The subtitle app connection uses `service.token`. The download token is different again. |
| subtitle-translatarr reports offline | Test the address from the app container. Using localhost in Docker points inside that container. Check the service token and save the connection. |
| GPU unavailable | Verify the NVIDIA driver and CUDA build of PyTorch. Try the CPU voice test. |
| Speech is missing | Check Models, the optional dependencies, audio language tag, selected subtitle track and Queue history. Cache hits intentionally skip inference. |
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

~~~sh
hf download openai/whisper-tiny --revision 169d4a4341b33bc18d8881c4b69c2e104e1cc0af --include "*.json" --include "merges.txt" --include "model.safetensors" --local-dir whisper-tiny
~~~

2. Wait for the queue and any shared GPU group to finish. Stop the companion.
   Start it with your usual options, replacing the speech path with
   `--asr-model ./whisper-tiny` on Linux or `-AsrModel ./whisper-tiny` on
   Windows. For Compose choose a speech configuration and set
   `ASR_MODEL_DIR=./whisper-tiny` in the companion project environment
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

Wait for idle and check the dashboard for pending model recovery. Complete
recovery with the original profile first. Preserve the configuration folder
(including the saved memory mode), launcher options and Compose `.env`.
Back up scripts, credentials and settings privately. Keep the
old installation intact. Stop it with Ctrl+C or `docker compose stop`.
Extract the new archive in a separate directory. Reuse the weights and copy
both token files with their original permissions (legacy installs may have
only service.token). Skip token generation. Use a fresh environment or a
different Compose project name. Repeat the checks above. To roll back, stop
the new service and run the previous launcher or `docker compose start` with
the old project and files. Disable speech before returning to a
voice-only service. Restarting drops in-memory tasks and browser sessions.

# Inference Server

Run the optional voice identification service on a trusted machine. Use
one installation method below. No Node installation, media share or PolyStrata
access is needed. The archive excludes weights and credentials.

Accept the [Community-1 terms](https://huggingface.co/pyannote/speaker-diarization-community-1)
and install the Hugging Face CLI. Run `hf auth login` on the download machine.
From this directory run `hf download pyannote/speaker-diarization-community-1 --local-dir model`.
Check for `model/config.yaml`. For optional Japanese transcription also run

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
.\start.ps1 -Device cuda
~~~

For Japanese transcription, stop with Ctrl+C when idle, then run

~~~powershell
uv pip install --python .venv\Scripts\python.exe -r requirements.txt -r requirements-asr.txt
.\start.ps1 -Device cuda -AsrModel .\qwen-asr
~~~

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
# NVIDIA with Japanese transcription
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
Try one uncached episode and check Activity. Japanese speech needs a compatible
subtitle app and Japanese audio. Only the first transcription exercises Qwen
loading. Qwen requires at least 6 GiB free before loading on CUDA. Gemma is
never unloaded automatically.

## Upgrade and rollback

Wait for idle. Back up scripts, credentials and settings privately. Keep the
old installation intact. Stop it with Ctrl+C or `docker compose stop`.
Extract the new archive in a separate directory. Reuse the weights and copy
both token files with their original permissions (legacy installs may have
only service.token). Skip token generation. Use a fresh environment or a
different Compose project name. Repeat the checks above. To roll back, stop
the new service and run the previous launcher or `docker compose start` with
the old project and files. Disable Japanese speech before returning to a
voice-only service. Restarting drops in-memory tasks and browser sessions.

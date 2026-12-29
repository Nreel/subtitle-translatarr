# Set up translation, speaker identification and speech recognition

**Start with one episode that already has timed text subtitles.** The app
keeps those timings even when it uses speech. If you have only audio or
image subtitles, you need a text track first.

| What you want | What to run | Example used in testing |
| --- | --- | --- |
| Translate existing subtitles | subtitle-translatarr and a translation backend | Gemma 4 26B-A4B in PolyStrata |
| Help the translator tell voices apart | Add Inference Server with pyannote.audio | `pyannote/speaker-diarization-community-1` |
| Check dialogue against the soundtrack | Add a speech model to the same Inference Server | `Qwen/Qwen3-ASR-1.7B` |

For example, two characters might both say “I'm ready.” Pyannote can mark
the lines as two different voices. The translator uses the cast and nearby
dialogue to suggest who spoke and who listened. Qwen supplies the words it
heard. None of these steps guarantees the right name or form of address.

[1. Connect a translator](#1-get-text-translation-working) ·
[2. Download Pyannote and optional speech](#2-install-the-companion-once) ·
[3. Start Inference Server](#3-start-both-services) ·
[4. Test an episode](#4-connect-subtitle-translatarr-and-test-one-episode)

## Choose an address

Use the address **as seen from subtitle-translatarr**. In a container,
`localhost` means that container. A browser on your laptop sees a different
`localhost`. Replace the sample names, private addresses and ports below.

| Where the service runs | Backend URL example | Audio URL example |
| --- | --- | --- |
| Same private Docker network as the app | `http://translator:8080/v1` | `http://inference:5761` |
| Another machine on your network | `http://192.168.1.50:8780/v1` | `http://192.168.1.50:5761` |
| All processes run directly on the same system, without containers | `http://127.0.0.1:8780/v1` | `http://127.0.0.1:5761` |

For a native service and a container on the same computer, use a reachable
host address and make the service listen there. In Docker Desktop you can
also try `host.docker.internal`. The companion's default loopback binding is
for local tests. See [connecting Compose projects](../inference-server/README.md#connect-and-verify).
Restrict access to trusted clients. Use TLS or a secure tunnel across networks.

## 1. Get text translation working

Follow the [app quick start](../README.md#quick-start) through sign-in.
Your **backend** is the service that runs the translation model. If you
already use an OpenAI-compatible chat service, skip to step 3 below.
For a Linux CPU example, expand the llama.cpp instructions below the settings table.
It receives subtitle text and enabled context, including recognized speech.
Only Inference Server receives audio. Neither service needs your media folders.

### Example with Gemma and PolyStrata

1. On the computer that will translate, install
   [PolyStrata](https://github.com/simplexai-labs/PolyStrata). For the tested
   model, choose **UD-Q4_K_XL** from the
   [Gemma 4 26B-A4B IT QAT GGUF files](https://huggingface.co/unsloth/gemma-4-26B-A4B-it-qat-GGUF/tree/main).
   Load the model in PolyStrata and start its API. The example uses port
   `8780`. Allow the subtitle app to reach it on your private network.
2. Check which model is running. For example, in PowerShell on that computer
   with local access enabled, run the following. If your server requires an
   API key, use its authenticated model list instead.

   ~~~powershell
   Invoke-RestMethod http://127.0.0.1:8780/v1/status | Select-Object model,loaded,context
   ~~~

3. Open **subtitle-translatarr → Settings → Backends → Add backend**.
   Replace the sample IP with your server's address. Click **Test** to
   load available models, select yours and click **Save backends**.

| Field | Example | What to change |
| --- | --- | --- |
| Name | `Local Gemma` | Any label you recognize |
| Base URL | `http://192.168.1.50:8780/v1` | Use the [address the app can reach](#choose-an-address) |
| API key | Leave blank for an unauthenticated local service | Use the translation service's key if required |
| Model | `gemma-4-26b-a4b-qat-ud-q4_k_xl` | Copy the served ID exactly, even if it differs from the filename |
| Context budget | 8,192 tokens for an 8K server | Match the actual server limit. Larger windows can fit longer context. |
| Context mode | **Every prompt** | Keeps cast, glossary and style available in each batch |
| Max lines per request | 8 | Start here for short dialogue |
| Thinking | Off | Use when supported by your backend |

### Which Gemma settings should I change?

We recommend **Gemma 4 26B-A4B** because recent tests and improvements
focused on it. Start with the table above and both audio options off.
Leave **Translation → Advanced sampling** blank on a new connection.
Saving sets temperature 1, Top P 0.95 and Top K 64 for Gemma 4.
On an existing connection, use **Apply model preset** if you want these
values. Leave **Context / glossary** sampling alone.

| If you notice… | Try this | What we saw with Gemma |
| --- | --- | --- |
| A name keeps changing | Check the glossary, then try **Conversation**. | [Spelling switches fell from 14 to 7 across 40 transitions](../research/archive/history.md). History takes space and can repeat mistakes. |
| A difficult line loses meaning | Compare **Thinking → Low** with **Off**. | [Low improved plain text from 13 to 16 of 16 checks](../research/archive/thinking-and-audio.md#longer-conversations-with-history). With generated context both scored 16. Thinking can take longer. |
| Dialogue breaks into tiny requests | Match **Context budget** to the server. At 4K try six **History lines**. | [The same 24 short subtitles came out identically from 4K to 128K](../research/archive/context-size.md). More space helps when a request would otherwise split. |
| A character addresses the wrong person | Review the cast and listener before enabling **Use audio to identify speakers**. | [Voice grouping](audio-analysis.md) helps separate speakers. It cannot establish who is listening. |
| The source subtitles seem inaccurate | Try **Use speech for translation** on one file. | [Speech helped with some words but also contradicted subtitles](../research/archive/thinking-and-audio.md). In the same 16 checks above, context plus speech scored 14 with thinking off and 15 on low. |

These are small English-to-Russian and English-to-French tests. Both audio
features require Inference Server. Change one option at a time and compare
the same scene before enabling it across your library.

**Check your first translation.** [Connect your library and queue one file](../README.md#translate-one-file)
with both audio switches off. If the new subtitle looks good, text setup is
complete. Continue below only if you want audio features.

<details>
<summary>Why this Gemma model? Hardware and other models tested</summary>

The example ran on a Ryzen 7 7700X with 32 GB RAM and an RTX 5070 Ti
with 16 GB of video memory. The profile used an optional Q8_0 MTP draft
model to speed up generation. Some of Gemma ran in system RAM, with
3,072 MiB reserved on the GPU for other work. See the
[tested profile](audio-analysis.md#1-configure-gemma-in-polystrata)
before changing memory settings. This is one working configuration.

In informal subtitle comparisons, `gemma-4-12b-it-UD-Q6_K_XL` and
`Hy-MT3-7B-Q8_0` made more gender and relationship mistakes and produced
less natural dialogue than the 26B model. Results depend on the material.
[Compare settings on your own dialogue](dialogue-benchmark.md).

</details>

<details>
<summary>Example backend with Docker on Linux — llama.cpp</summary>

If you have a GGUF chat model that fits in system memory, you can serve it
on the CPU with [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md).
Put the model in a private `models` folder beside the **app's** Compose
file. Add this service under the existing `services:` key, alongside
`subtitle-translator`. Replace `chat.gguf` with your filename. This example
uses the project's default network and publishes no model port to the host.

~~~yaml
  translator:
    image: ghcr.io/ggml-org/llama.cpp:server
    volumes:
      - ./models:/models:ro
    command: ["-m", "/models/chat.gguf", "--alias", "local-chat", "-c", "8192", "--host", "0.0.0.0", "--port", "8080"]
~~~

Run `docker compose up -d translator`, check `docker compose logs translator`
and test `http://translator:8080/v1` in the app. Use model `local-chat`.
If you customized the app's networks, connect both services to the same
private network. Adjust the context size for your model and available memory.
This example uses the upstream server options. It was not part of the
audio tests.

</details>

## 2. Install the companion once

**One Inference Server runs both models.** Keep them under the same
parent folder, with a separate subfolder for each model. Never download
both into `model/`. Keep Gemma in your translation backend's own folder.

~~~text
inference-server/               Open your terminal here
├── server.py                   Starts the audio service
├── start.ps1                   Windows launcher
├── compose.yaml                Docker setup
├── model/                      Pyannote Community-1
│   ├── config.yaml
│   └── ...                     Keep the entire download
└── qwen-asr/                   Qwen3-ASR-1.7B (optional)
    ├── config.json
    └── ...                     Keep the entire download
~~~

This shows selected files after downloading. Keep the rest of the ZIP too.
For example, if your folder is `D:\AI\inference-server`, the two downloads
go in `D:\AI\inference-server\model` and `D:\AI\inference-server\qwen-asr`.
On Linux the same folders could be `~/inference-server/model` and
`~/inference-server/qwen-asr`.

**For speakers only**, complete A and B, then skip to step 3. **For speech**,
complete A, B and C. You need Community-1 installed in either case.

### A. Prepare a folder on the computer that will process audio

Download [inference-server.zip](https://github.com/Nreel/subtitle-translatarr/releases/latest/download/inference-server.zip)
and extract it into a new private folder. If you already have the repository,
use its `inference-server` folder. Open a terminal **inside the folder with
`server.py` and `compose.yaml`**. Keep using this folder for the audio steps.

Install the [Hugging Face command-line tool](https://huggingface.co/docs/huggingface_hub/guides/cli)
and run `hf --help`. If the command is missing, reopen your terminal after
installation. If you already have [uv](https://docs.astral.sh/uv/getting-started/installation/),
you can install the tool with `uv tool install huggingface_hub`.

### B. Download Pyannote Community-1

1. Sign in to Hugging Face, open
   [Community-1](https://huggingface.co/pyannote/speaker-diarization-community-1)
   and accept the model's access conditions.
2. In the **same account**, [create a read token](https://huggingface.co/settings/tokens)
   with access to Community-1. Run these commands in the audio folder.
   Paste the token only when prompted. You can decline saving it to Git.

   ~~~sh
   hf auth login
   hf download pyannote/speaker-diarization-community-1 --local-dir model
   ~~~

3. Check that `model/config.yaml` is present beside the other downloaded
   model files. If you get **401 or 403**, use `hf auth whoami` to check
   the account, confirm access in the browser and repeat the download.

The platform setup in step 3 includes the **pyannote.audio** software.
You don't need a second Pyannote server. Community-1 is required even
if you enable only speech recognition.

### C. Optional — download Qwen for speech

For the default speech model run this once in the same folder.

~~~sh
hf download Qwen/Qwen3-ASR-1.7B --revision 7278e1e70fe206f11671096ffdd38061171dd6e5 --local-dir qwen-asr
~~~

Check that `qwen-asr/config.json` exists. Both models come with their
own configuration files. Leave them unchanged. For these exact downloads
you can keep subtitle-translatarr's default model and revision settings.
You don't need a Qwen API key or a separate aligner.

**Downloading Qwen alone does not enable speech.** Choose a speech launch
option in step 3 and enable **Use speech for translation** in step 4.

## 3. Start both services

Leave the translation backend running. In the **Inference Server folder**,
follow **one** installation below. Each example is for a fresh installation.
If you already have the service, [keep your existing tokens and configuration](../inference-server/README.md#upgrade-and-rollback).

### Which password goes where?

| What you need | How to get it | Where to use it |
| --- | --- | --- |
| Hugging Face read token | [Create it](https://huggingface.co/settings/tokens) after accepting Community-1 terms | Paste at the `hf auth login` prompt in step 2 only |
| `service.token` | The installation commands below generate a random secret before startup | Paste its contents into **subtitle-translatarr → Settings → Audio analysis → Authentication token** |
| `admin.token` | Inference Server creates this file on first start | Paste its contents into **Dashboard password** in the Inference Server browser tab |

Keep the two files private and separate. **Do not create an empty
`admin.token`**. The translation backend's API key stays in **Settings →
Backends**. Neither audio token belongs in a model folder.

After the first start, look in these locations relative to `server.py`.

| Installation below | App connection | Browser login |
| --- | --- | --- |
| Native Windows | `service.token` | `admin.token` |
| Native Linux or either Docker example | `config/service.token` | `config/admin.token` |

### Choose your installation

Replace `192.168.1.50` with the private IP of the **audio computer**.
Allow connections only from trusted devices. If the app runs directly
on the same computer without Docker, use `127.0.0.1`. For two containers on
one host, see [shared Docker networking](../inference-server/README.md#both-services-in-docker-on-one-host).
If both services use Docker on the shared network, keep the default
loopback binding for the browser by omitting `INFERENCE_BIND` below.
For NVIDIA, check `nvidia-smi` first. Qwen needs at least 6 GiB free on CUDA.

<details>
<summary>Windows without Docker — PowerShell 7</summary>

Install [PowerShell 7](https://github.com/PowerShell/PowerShell/releases)
and [uv](https://docs.astral.sh/uv/getting-started/installation/).
Open PowerShell 7 in the folder containing `start.ps1`. For CPU only,
replace `cu128` with `cpu` below and `cuda` with `cpu` when starting.

~~~powershell
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe --index-url https://download.pytorch.org/whl/cu128 torch==2.10.0 torchaudio==2.10.0
uv pip install --python .venv\Scripts\python.exe -r requirements.txt
if (!(Test-Path service.token)) {
  [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) | Set-Content -Encoding ascii service.token
}
uv pip check --python .venv\Scripts\python.exe
~~~

**For speech**, also run this once.

~~~powershell
uv pip install --python .venv\Scripts\python.exe -r requirements.txt -r requirements-asr.txt
~~~

Start **one** command. If sharing a GPU with PolyStrata, use the shared
GPU example below instead. Keep this window open.

**Voices and Qwen**

~~~powershell
.\start.ps1 -Listen 192.168.1.50 -Device cuda -AsrModel .\qwen-asr
~~~

**Voices only**

~~~powershell
.\start.ps1 -Listen 192.168.1.50 -Device cuda
~~~

Both token files are beside `start.ps1`. Open them privately in a text
editor. [More Windows options](../inference-server/README.md#windows).

</details>

<details>
<summary>Linux without Docker — Python with uv</summary>

Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and
OpenSSL. The commands below install CPU support. For NVIDIA, replace
`/whl/cpu` with `/whl/cu128` and use `--device cuda` when starting.

~~~sh
umask 077
mkdir -p config
( set -C; openssl rand -hex 32 > config/service.token )
uv venv --python 3.12 .venv
uv pip install --index-url https://download.pytorch.org/whl/cpu torch==2.10.0 torchaudio==2.10.0
uv pip install -r requirements.txt
~~~

**For speech**, also run this once.

~~~sh
uv pip install -r requirements.txt -r requirements-asr.txt
~~~

Start **one** command and keep the terminal open.

**Voices and Qwen**

~~~sh
.venv/bin/python server.py --config config --model model --device cpu --asr-model qwen-asr --host 192.168.1.50
~~~

**Voices only**

~~~sh
.venv/bin/python server.py --config config --model model --device cpu --host 192.168.1.50
~~~

Both tokens are in `config/`. Open them privately in a text editor.
[More Linux options](../inference-server/README.md#linux-with-python).

</details>

<details>
<summary>Linux with Docker Compose — CPU or NVIDIA</summary>

Use [Docker Engine with Compose](https://docs.docker.com/compose/install/)
on Linux x86-64. For standard Docker permissions, run these commands once
to create a private configuration folder owned by the container user.
That user (UID 10001) also needs read access to both downloaded folders.

~~~sh
sudo install -d -m 700 -o 10001 -g 10001 config
sudo sh -c 'umask 077 && set -C && openssl rand -hex 32 > config/service.token && chown 10001:10001 config/service.token'
~~~

Create `.env` beside the **audio** `compose.yaml`. For NVIDIA with both
models, first [check GPU access](../inference-server/README.md#linux-compose)
and use these lines.

~~~dotenv
COMPOSE_FILE=compose.yaml:compose.gpu.yaml:compose.gpu-asr.yaml
INFERENCE_BIND=192.168.1.50
INFERENCE_MEMORY_MODE=saving
~~~

For CPU with Qwen, replace the first line with **both** lines below.
The CPU speech file otherwise expects Whisper Tiny.

~~~dotenv
COMPOSE_FILE=compose.yaml:compose.cpu-asr.yaml
ASR_MODEL_DIR=./qwen-asr
~~~

For voices only, use `COMPOSE_FILE=compose.yaml` for CPU or
`COMPOSE_FILE=compose.yaml:compose.gpu.yaml` for NVIDIA. Keep the bind
and memory lines. Start the service.

~~~sh
docker compose config -q
docker compose up --build -d --wait
docker compose ps
~~~

Look for **healthy**. Read each token privately with
`sudo cat config/admin.token` or `sudo cat config/service.token`.

</details>

<details>
<summary>Docker Desktop on Windows — WSL 2 with NVIDIA</summary>

[Check Docker GPU access](../inference-server/README.md#docker-desktop-on-windows)
first. Check free memory on the Windows host because WSL can overestimate
the space available. In PowerShell 7, create the service token once.

~~~powershell
New-Item -ItemType Directory -Path config -Force | Out-Null
if (!(Test-Path config/service.token)) {
  [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) | Set-Content -Encoding ascii config/service.token
}
~~~

Create `.env` beside the **audio** `compose.yaml`. Windows uses semicolons
between file names. For voices alone, remove `;compose.gpu-asr.yaml`.

~~~dotenv
COMPOSE_FILE=compose.yaml;compose.gpu.yaml;compose.gpu-asr.yaml
INFERENCE_BIND=192.168.1.50
INFERENCE_PORT=15769
INFERENCE_MEMORY_MODE=saving
~~~

~~~powershell
docker compose config -q
docker compose up --build -d --wait
docker compose ps
~~~

Look for **healthy**. Open both token files privately in `config/`.
Use port **15769** in the browser and in subtitle-translatarr for this example.

</details>

<details>
<summary>Optional — sharing one NVIDIA GPU with PolyStrata</summary>

For native Windows, after installing the dependencies, use this **instead of**
the normal launch command. Replace the IP, model ID and port with your own.
Both services must run on the same machine and PolyStrata must allow local
loopback access. If required, set `POLYSTRATA_API_KEY` privately for this process.

~~~powershell
.\start.ps1 -Listen 192.168.1.50 -Device cuda -AsrModel .\qwen-asr -PolyStrataModel gemma-4-26b-a4b-qat-ud-q4_k_xl -PolyStrataPort 8780 -MemoryMode saving
~~~

For voices alone remove `-AsrModel .\qwen-asr`. With the explicit profile,
[Memory saving](../inference-server/README.md#model-memory) can put idle
Gemma in standby, run Pyannote, release it, run Qwen and restore Gemma.
Keep PolyStrata open until recovery finishes. For native Linux use the
[Python memory settings](../inference-server/README.md#model-memory).
Standard Docker setups manage only audio models.

</details>

<details>
<summary>Optional — use model folders you already downloaded</summary>

Point each option at the folder containing its configuration file. Keep
the same pinned Qwen version from step 2 for the default app settings.

| Setup | Community-1 folder | Qwen folder |
| --- | --- | --- |
| Windows launcher | `-Model 'D:\Models\community-1'` | `-AsrModel 'D:\Models\qwen-asr'` |
| Linux Python | `--model /srv/models/community-1` | `--asr-model /srv/models/qwen-asr` |
| Docker Compose | In `compose.yaml`, change the source `./model` for the `/models` mount | Set `ASR_MODEL_DIR=/srv/models/qwen-asr` in the companion's `.env` with a speech override |

Replace the sample paths with yours. Keep container paths unchanged.
Stop the service when idle before changing paths. Restart with the new
command or run `docker compose up -d --wait` to apply the changes.

</details>

### Check the running service

Open `http://192.168.1.50:5761` in a browser using your actual address
and port. For the Docker Desktop example use `http://192.168.1.50:15769`.
Sign in with the contents of `admin.token`. Here is what to expect
before the first episode.

| Inference Server screen | Expected result |
| --- | --- |
| **Dashboard** | **Ready for audio** and the device you chose |
| **Models → Speaker identification** | **pyannote · Community-1** ready to load or already loaded |
| **Models → Speech recognition** | **Qwen3-ASR-1.7B** and **Ready to load on request** or **Loaded**. **Not configured** is correct for voices only. |

If you expected Qwen but see **Not configured**, check the speech launch
option or Compose files above. If the folder is missing, check that
`config.json` sits directly inside `qwen-asr/`. Restart after correcting the
path. [More troubleshooting](../inference-server/README.md#if-something-looks-wrong).

## 4. Connect subtitle-translatarr and test one episode

1. Open **Settings → Audio analysis**. Set **Service URL** to the reachable
   address, for example `http://192.168.1.50:5761` **without** `/v1`. Paste
   the contents of **service.token** into **Authentication token**. Click **Test connection**.
   Expect CPU or GPU. This checks the service without sending audio.
2. Turn on **Use audio to identify speakers** for voice groups and/or
   **Use speech for translation** if you installed speech recognition.
   For speaker names, keep **Every prompt** enabled and
   [check the cast](workflows.md#add-character-context).
3. Under **Audio analysis**, **Prefer matching audio and subtitle languages**
   can pick an English track over higher-priority French subtitles when the
   audio is English. A manual subtitle choice wins. Review **If no subtitle
   matches the audio language** if you use translated source subtitles.
4. Click **Save audio settings** after making your choices. In **Language profile**,
   include the source subtitle languages you allow and save. Queue an unprocessed
   episode with a supported, language-tagged audio track and timed text.
   Watch **Queue → Active jobs** and **Inference Server → Activity**.
5. Open the episode → **View audio analysis**. Look for repeated voice IDs
   and, if speech is enabled, recognized words next to the matching lines.
   Check the saved subtitle too. An online indicator alone cannot confirm
   transcription. [Inspect results and cached runs](audio-analysis.md#inspect-an-episode).

If the model computer is sometimes off, select **Wait and retry automatically**
for offline audio to wait for it. Otherwise failed steps can fall back to
subtitles. If no results appear, check [common connection problems](../inference-server/README.md#if-something-looks-wrong).
Once your test passes, [turn on automatic imports](workflows.md#automate-new-imports).

### What a running episode looks like

With both options enabled and no saved analysis, one episode follows this path.

```mermaid
flowchart TD
  A["subtitle-translatarr reads the video and timed subtitles"] --> B["Pyannote groups voices"]
  B --> C["Qwen recognizes speech for subtitle timings"]
  C --> D["Translation backend uses dialogue and available cast information"]
  D --> E["subtitle-translatarr saves the new subtitle beside the video"]
```

For example, **View audio analysis** might show the same anonymous voice
on lines 12 and 15, with a different voice on line 13. With speech enabled,
you can also see the words recognized for each usable line. The translator
uses this evidence to help interpret the scene. A voice number alone
doesn't tell you the character's name.

After audio finishes, Inference Server may show **Ready for audio** while
Gemma is still translating. Follow **Queue → Active jobs** in Subtitle
Translator until the file is saved. A repeat translation can reuse saved
audio and skip both audio steps.

**Next time**, start the translation backend and repeat just the chosen
launch command, or run `docker compose up -d --wait` in the audio folder.
Keep the model folders, tokens and any Compose `.env` in place.

## Change the speech model

Skip this section for the standard Qwen3-ASR-1.7B setup.
You can keep several speech models in separate folders and select one
when starting Inference Server.

<details>
<summary>Try the smaller Qwen3-ASR-0.6B</summary>

The default is the pinned 1.7B model. To try the smaller
[Qwen3-ASR-0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B), stop the
companion when idle and use a new folder.

~~~sh
hf download Qwen/Qwen3-ASR-0.6B --revision 5eb144179a02acc5e5ba31e748d22b0cf3e303b0 --local-dir qwen-small
~~~

Use `-AsrModel ./qwen-small` on Windows, `--asr-model ./qwen-small` on Linux
or set `ASR_MODEL_DIR=./qwen-small` in the companion Compose environment
with a speech override and recreate it. In the **subtitle app** Compose
service, merge these keys into the existing environment mapping.

~~~yaml
environment:
  AUDIO_SPEECH_MODEL: Qwen3-ASR-0.6B
  AUDIO_SPEECH_REVISION: 5eb144179a02acc5e5ba31e748d22b0cf3e303b0
~~~

Recreate the subtitle container when idle. Verify the model name in the
dashboard and test a new file. For custom weights, declare the same revision in the app and companion
(`-AsrRevision` on Windows or `--asr-revision` in Python). To revert, remove both environment
overrides, recreate the subtitle container and restart with the original
model folder. Existing caches are separate. The default revision is an
operator declaration, not a checksum of the weight files.

</details>

<a id="try-multilingual-whisper-tiny"></a>

<details>
<summary>Try multilingual Whisper Tiny</summary>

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
   `-AsrModel ./whisper-tiny` on Windows or `--asr-model ./whisper-tiny` on
   Linux. For Compose with either speech override,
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

</details>

<details>
<summary>Use a different speech engine</summary>

The bundled loader supports two Qwen3-ASR sizes and multilingual Whisper Tiny. Other engines
need an adapter implementing the [companion API](inference-server.md).
It must accept cue windows with a language code and vocabulary, identify the model
and revision, and return one ordered result per window. A generic
transcription URL or a different weights folder alone is insufficient.
Use a supported tagged audio track. Check the language list in the companion capabilities response.

</details>

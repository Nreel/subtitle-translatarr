# Set up translation, speaker identification and speech recognition

**Start with one episode that already has timed text subtitles.** The app
keeps those timings even when it uses speech. If you have only audio or
image subtitles, you need a text track first.

| What you want | What to run | Example used in testing |
| --- | --- | --- |
| Translate existing subtitles | Subtitle Translator and a translation backend | Gemma 4 26B-A4B in PolyStrata |
| Help the translator tell voices apart | Add Inference Server with pyannote.audio | `pyannote/speaker-diarization-community-1` |
| Check dialogue against the soundtrack | Add a speech model to the same Inference Server | `Qwen/Qwen3-ASR-1.7B` |

For example, two characters might both say “I'm ready.” Pyannote can mark
the lines as two different voices. The translator uses the cast and nearby
dialogue to suggest who spoke and who listened. Qwen supplies the words it
heard. None of these steps guarantees the right name or form of address.

[1. Connect a translator](#1-get-text-translation-working) ·
[2. Download Pyannote and optional speech](#2-install-the-companion-once) ·
[3. Start Inference Server](#3-start-both-services) ·
[4. Test an episode](#4-connect-subtitle-translator-and-test-one-episode)

## Choose an address

Use the address **as seen from Subtitle Translator**. In a container,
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

3. Open **Subtitle Translator → Settings → Backends → Add backend**.
   Replace the sample IP with your server's address. Click **Test** to
   load available models, select yours and click **Save backends**.

| Field | Example | What to change |
| --- | --- | --- |
| Name | `Local Gemma` | Any label you recognize |
| Base URL | `http://192.168.1.50:8780/v1` | Use the [address the app can reach](#choose-an-address) |
| API key | Leave blank for an unauthenticated local service | Use the translation service's key if required |
| Model | `gemma-4-26b-a4b-qat-ud-q4_k_xl` | Copy the served ID exactly, even if it differs from the filename |
| Context budget | 32,768 tokens | Match your server's configured limit |
| Context mode | **Every prompt** | Keeps cast, glossary and style available in each batch |
| Max lines per request | 8 | Start here for short dialogue |
| Thinking | Off | Use when supported by your backend |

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

**For speakers only, complete A and B, then skip to step 3.** For speech
recognition, complete A, B and C. Both features use the same service.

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

You should now have `model/config.yaml` and `qwen-asr/config.json` in separate
folders. For a smaller installation see [Qwen 0.6B or Whisper Tiny](#change-the-speech-model).
No separate aligner is needed.

## 3. Start both services

Leave the translator running. Choose **one** row below. The link takes
you to the commands for installing dependencies, creating a private
service token and starting Inference Server. Return here after startup.

| Where you run audio | For voices only | To include Qwen |
| --- | --- | --- |
| [Linux Docker Compose](../inference-server/README.md#linux-compose) | Choose CPU or NVIDIA voices only | Choose NVIDIA voices and Qwen |
| [Linux with Python](../inference-server/README.md#linux-with-python) | Use the first launch command | Install speech packages and use `--asr-model qwen-asr` |
| [Windows with PowerShell](../inference-server/README.md#windows) | Start with `.\start.ps1 -Device cpu` for local testing | Install speech packages and use `-AsrModel .\qwen-asr` |
| [Docker Desktop on Windows](../inference-server/README.md#docker-desktop-on-windows) | Omit the speech override | Follow the WSL 2 GPU example, which uses port **15769** |

If the subtitle app runs elsewhere, [enable access from that machine](../inference-server/README.md#another-machine-on-your-network)
before starting. Open the address printed at startup, for example
`http://192.168.1.50:5761`. Sign in with **admin.token** and open **Models**.
“Ready to load on request” means the model can wait until the first episode.

| Secret | Where to find it | Where it goes |
| --- | --- | --- |
| Hugging Face token | Your Hugging Face account | `hf auth login` during download only |
| `admin.token` | Created at first startup | Inference Server browser login |
| `service.token` | Created during installation | Subtitle Translator → Settings → Audio analysis |

Look beside `start.ps1` for native Windows or in `config/` for Linux and Docker.
Paste the text inside each file. Keep these credentials private.

### Sharing one NVIDIA GPU with PolyStrata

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
Keep PolyStrata open until recovery finishes. Standard Docker setups manage
only audio models. On WSL 2 check free GPU memory on the Windows host with
`nvidia-smi` before starting. Qwen needs at least 6 GiB free on CUDA.

## 4. Connect Subtitle Translator and test one episode

1. Open **Settings → Audio analysis**. Set **Service URL** to the reachable
   address, for example `http://192.168.1.50:5761` **without** `/v1`. Paste
   **service.token** into **Authentication token**. Click **Test connection**.
   Expect CPU or GPU. This checks the service without sending audio.
2. Turn on **Use audio to identify speakers** for voice groups and/or
   **Use speech for translation** if you installed speech recognition.
   For speaker names, keep **Every prompt** enabled and
   [check the cast](../README.md#add-character-context).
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
Once your test passes, [turn on automatic imports](../README.md#automate-new-imports).

## Change the speech model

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

The bundled loader supports two Qwen3-ASR sizes and multilingual Whisper Tiny. Other engines
need an adapter implementing the [companion API](inference-server.md).
It must accept cue windows with a language code and vocabulary, identify the model
and revision, and return one ordered result per window. A generic
transcription URL or a different weights folder alone is insufficient.
Use a supported tagged audio track. Check the language list in the companion capabilities response.

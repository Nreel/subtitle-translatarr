# Connect a translation model and optional audio analysis

Start with text translation. **Subtitle Translator** keeps your library, queue
and settings, reads your videos and saves subtitles. It can send work to two
different services. Neither needs access to your media folders.

| Service | What it receives | When you need it |
| --- | --- | --- |
| Translation backend | Subtitle text and any enabled context or speech hints | Always. Use a server that accepts OpenAI-compatible chat requests. |
| Inference Server | Audio for voice grouping, or audio with timestamps and supported vocabulary for transcription | Only if you enable an audio feature. |

You can run everything on one machine, split the work between a media server
and a computer with a GPU, or use a hosted translation backend. Check what
you're comfortable sending before enabling a remote service.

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

1. [Install the app](../README.md#quick-start). Have the backend's API base
   URL, model name and any API key ready. If you already run a compatible
   model server, keep it. The app does not need its model files.
2. In **Settings → Backends**, add the base URL (usually ending in `/v1`),
   enter the key if required, test the connection, select the exact served
   model ID and save. Use the context length configured on the backend.
3. Set your language profile, leave both audio options off and queue one
   file with a readable subtitle track. Check the result before enabling
   automatic work. **You can stop here for text-only translation.**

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

<details>
<summary>Example backend on Windows — Gemma in PolyStrata</summary>

Follow the [PolyStrata installer](https://github.com/simplexai-labs/PolyStrata).
Start the profile, check its port and allow connections from the app. To let
Inference Server manage this profile, also allow local loopback access.
Check the model ID in PowerShell on the machine running PolyStrata.
If authentication is enabled, supply the authorization header privately.

~~~powershell
$status = Invoke-RestMethod http://127.0.0.1:8780/v1/status
$status | Select-Object model,loaded,auto_load,context
~~~

The [tested profile](audio-analysis.md#1-configure-gemma-in-polystrata)
used Gemma 4 26B-A4B QAT UD-Q4_K_XL, an optional Q8_0 MTP draft,
32,768 tokens of context and 3,072 MiB of GPU memory reserved, with some
experts in system RAM. See [translation trials](dialogue-benchmark.md)
before copying sampling settings.

</details>

## 2. Install the companion once

Download the [standalone ZIP](inference-server.md#standalone-package) or
use the repository's `inference-server` folder. For Docker CPU speech use a package
containing `compose.cpu-asr.yaml` or use this checkout. Follow [first installation](../inference-server/README.md#first-installation)
to download Community-1. This companion requires it even when you only want
speech recognition. For speech, also choose **one** model. Qwen3-ASR-1.7B
is the app default. [Smaller models](#change-the-speech-model) require
matching model and revision settings in the app. No forced aligner is needed.

| Where you want to process audio | Follow this guide |
| --- | --- |
| A Linux server running containers | [Linux Compose](../inference-server/README.md#linux-compose) |
| Linux without Docker | [Python environment and launch commands](../inference-server/README.md#linux-with-python) |
| Docker Desktop on Windows | [WSL 2 GPU container](../inference-server/README.md#docker-desktop-on-windows) |
| Windows without Docker | [PowerShell setup and launch commands](../inference-server/README.md#windows) |

## 3. Start both services

Start your translation backend and the companion using your chosen guide.
Open the companion dashboard at its private address on port 5761. Sign in
and check **Models** for the expected device and models. A model can be
ready to load without occupying memory yet.

| Credential | Where to use it |
| --- | --- |
| Hugging Face read token | Download Community-1 with `hf auth login` |
| `service.token` | Subtitle Translator → Settings → Audio analysis |
| `admin.token` | Browser login to Inference Server |
| Translation API key, if required | Settings → Backends. For local PolyStrata control also set `POLYSTRATA_API_KEY` privately for the companion. |

**Sharing a GPU?** The provided Docker setup manages audio models only.
Budget memory for any translation model left running. Native launches can
optionally control a compatible PolyStrata profile on the same system via
its loopback API. For example on Windows, replace the address and model ID.

~~~powershell
.\start.ps1 -Listen 192.168.1.50 -Device cuda -AsrModel .\qwen-asr -PolyStrataModel gemma-4-26b-a4b-qat-ud-q4_k_xl -PolyStrataPort 8780 -MemoryMode saving
~~~

With this profile, [Memory saving](../inference-server/README.md#model-memory)
can put the translator in standby before loading audio models. Leave the
PolyStrata service running. Omit the PolyStrata options for other backends.

## 4. Connect Subtitle Translator and test one episode

1. In **Settings → Audio analysis**, enter the audio URL without `/v1`
   and paste the contents of `service.token`. Test and save. This checks
   the voice service. Only an uncached speech task tests transcription.
2. In **Language profile**, include the subtitle languages you allow.
   Enable **Prefer matching audio and subtitle languages** for closer
   timing when available. Manual subtitle choices still win.
3. Enable either audio option or both. Choose wait and retry if you want
   the queue to wait for an offline service. For character matching,
   review the cast and both directions of any forms of address.
4. Queue one episode. Compare **Queue → Active jobs** with **Activity** on
   the companion. Inspect **View audio analysis** and the finished subtitle.
   Cached results can skip audio work on repeat runs.
5. For automatic work leave the services running. Before shutdown, let
   active jobs finish. Stop the companion first if it manages the translator.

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

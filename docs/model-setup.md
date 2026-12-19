# Set up local translation and audio

Ubuntu keeps the library and queue. On the model PC, start **PolyStrata**
for translation and **Inference Server** for optional audio analysis. You
can run the applications separately. The PC does not need access to the
media folders. The subtitle server must be able to reach both addresses.

| Component | Job | When needed |
| --- | --- | --- |
| Gemma 4 26B-A4B in PolyStrata | Translate, generate context and identify characters | Or use another supported OpenAI-compatible backend |
| pyannote Community-1 | Identify when the same voice speaks | Needed to start this audio companion |
| Qwen3-ASR-1.7B | Recognize Japanese speech within subtitle timings | Only for the Japanese speech option |
| Qwen3-ASR-0.6B | Smaller alternative for the same job | Choose one speech model |
| Forced aligner | Experimental word timing | Skip it. The app uses existing subtitle timings |

The example uses **192.168.1.50** for the Windows PC. Substitute your own
private address everywhere. Restrict inbound connections to trusted clients.
Use a VPN or TLS across untrusted networks. Do not publish either port on
the internet. A request monitor may expose subtitle text.

## 1. Get text translation working

1. Follow the [PolyStrata Windows installer](https://github.com/simplexai-labs/PolyStrata).
   Extract the project, run `START-HERE.bat`, select Gemma 4 26B-A4B and
   choose the QAT UD-Q4_K_XL profile if available. Let the installer set up
   the engine, tokenizer and weights. The tested profile also uses a Q8_0
   MTP draft model for acceleration. It is optional for translation.
2. Start the installed profile. Find the actual listening port in the log.
   The example uses 8780. For a shared GPU, configure local loopback access
   as well as access from Ubuntu. Use an API key when available.
3. Verify the actual serving process from PowerShell on the PC. If you
   enabled authentication, supply your Authorization header privately.

~~~powershell
$status = Invoke-RestMethod http://127.0.0.1:8780/v1/status
$status | Select-Object model,loaded,auto_load,context
~~~

4. In Subtitle Translator open **Settings → Backends**. Add the OpenAI-compatible
   address `http://192.168.1.50:8780/v1`, enter the API key if needed, test
   the connection and select the model ID reported above. Save the backend.
5. Verify a text-only translation first. The [tested 16 GB configuration](audio-analysis.md#1-configure-gemma-in-polystrata)
   uses a 32,768-token context and 3,072 MiB of VRAM reserve, with some experts
   in system RAM. For a controlled Russian trial try eight lines, window
   context, 12 history lines, temperature 0, top-p 0.95, top-k 64 and thinking
   off. See [trade-offs](dialogue-benchmark.md). These are trial values.

## 2. Install the companion once

Use the repository's `inference-server` folder or build the standalone ZIP
with `python inference-server/package_server.py` from the repository root.
Extract `dist/inference-server.zip` into a private directory. Follow
[First installation](../inference-server/README.md#first-installation)
through the model downloads and Windows package installation. For Linux
use [Compose](../inference-server/README.md#linux-compose) instead.

The launcher expects Community-1 under `model`. Qwen is a separate directory
with its own config, tokenizer and weights. Use `-Model` and `-AsrModel`
to point to existing downloads. Do not overwrite either set of weights with
another model. Keep `service.token` when upgrading. Never start the old
Pyannote script and the companion on the same port.

## 3. Start both services

Start PolyStrata first. In a PowerShell window in the companion directory,
run this example for a shared Windows GPU. Replace the model ID with the
exact value from step 1.

~~~powershell
.\start.ps1 -Listen 192.168.1.50 -Device cuda -AsrModel .\qwen-asr -PolyStrataModel gemma-4-26b-a4b-qat-ud-q4_k_xl -PolyStrataPort 8780
~~~

For dedicated devices or other translation servers omit both PolyStrata
arguments. See [other launch modes](../inference-server/README.md#choose-one-launch-command).
The supplied containers leave external models alone. Switching uses the
local loopback API. A separate container's loopback cannot reach the host.

Open `http://192.168.1.50:5761/`. Sign in with the contents of `admin.token`
created on first start. Under **Models** check Community-1, your speech model
and the shared GPU status. The speech model loads only when needed.

| Secret | Where to use it |
| --- | --- |
| Hugging Face read token | One-time model download through `hf auth login` |
| `service.token` | Subtitle Translator → Audio analysis |
| `admin.token` | Browser login to Inference Server |
| PolyStrata API key if configured | Translation backend and companion process environment `POLYSTRATA_API_KEY` |

## 4. Connect Ubuntu and test one episode

1. In **Settings → Audio analysis** enter `http://192.168.1.50:5761`
   and the service token. Test and save. The test verifies the voice service.
   Verify speech separately under **Models** and with an uncached job.
2. In **Language profile** include Japanese among allowed sources when
   Japanese subtitles exist. Include English if you want an English fallback.
   Matching subtitles are preferred for audio analysis. For Japanese audio
   with English-only subtitles choose the mismatch option that still analyzes
   audio. Manual track choices take priority.
3. Enable voice identification and, if installed, Japanese speech. Choose
   wait and retry if you want jobs to wait for your PC. Set the title's
   character details and both directions of any Russian forms of address.
4. Queue one episode. Check **Active jobs** and the companion's **Activity**.
   Expect voice grouping, Japanese speech, listener checks and translation
   when all are applicable. Context and language checks may also run.
   Verify both subtitle text and speech in the live batch. Inspect thoughts,
   names, gender, direction of address and meaning in the result.
5. Try two episodes. Uncached speech work can share one model load. A repeat
   may show no audio activity because Ubuntu reuses saved results. Use
   **Clear audio analysis** only when you intend to recompute them.
6. Leave both applications open for automatic work. To stop the PC services,
   let the queue finish, stop the companion first and then exit PolyStrata.

## Change the speech model

The default is the pinned 1.7B model. To try the smaller
[Qwen3-ASR-0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B), stop the
companion when idle and use a new folder.

~~~powershell
hf download Qwen/Qwen3-ASR-0.6B --revision 5eb144179a02acc5e5ba31e748d22b0cf3e303b0 --local-dir .\qwen-small
~~~

Use `-AsrModel .\qwen-small` in the launch command. In Ubuntu's subtitle
app Compose service, merge these keys into the existing environment mapping.

~~~yaml
environment:
  AUDIO_SPEECH_MODEL: Qwen3-ASR-0.6B
  AUDIO_SPEECH_REVISION: 5eb144179a02acc5e5ba31e748d22b0cf3e303b0
~~~

Recreate the subtitle container when idle. Verify the model name in the
dashboard and test a new file. For a custom revision use `-AsrRevision` on
the PC and set the same revision on Ubuntu. To revert, remove both environment
overrides, recreate the subtitle container and restart with the original
model folder. Existing caches are separate. The default revision is an
operator declaration, not a checksum of the weight files.

The bundled loader supports the two Qwen3-ASR sizes above. Other engines
need an adapter implementing the [companion API](inference-server.md).
It must accept the Japanese cue windows and vocabulary, identify the model
and revision, and return one ordered result per window. A generic
transcription URL or a different weights folder alone is insufficient.
The app still requires a Japanese track for this option. Other languages
need language selection, prompt and cache changes.

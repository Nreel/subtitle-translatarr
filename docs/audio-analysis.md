# Audio-assisted speaker identification

Keep your translation model running. A separate [pyannote Community-1](https://huggingface.co/pyannote/speaker-diarization-community-1)
service groups voices on a PC. CPU mode leaves video memory available to the LLM.
Voice matching is off by default. Speech recognition has its own switch.

With either option enabled, one episode starts immediately. For a backlog,
the app [groups up to four episodes](queue-and-backends.md#automatic-audio-groups).
It checks voices across the group, then speech recognition, then translates
each episode. Disabled steps are skipped. New downloads wait for the next
group. Leave enough GPU memory available for each step.

<a id="japanese-speech-for-translation"></a>

## Speech for translation

1. Install the [Inference Server with Qwen3-ASR-1.7B](inference-server.md#speech-recognition).
   For a shared GPU, follow the [PolyStrata launch instructions](model-setup.md#3-start-both-services).
2. Save its URL and service token under **Settings → Audio analysis** and turn on
   **Use speech for translation**. Voice matching is optional. The
   header checks the base service, so Online alone cannot confirm speech model availability.
3. Include the subtitle languages you allow in **Language profile**. Speech
   uses the first supported tagged track, default audio first. A different
   subtitle language is fine. For a closer match, turn on **Prefer matching
   audio and subtitle languages** (off by default). For example, with French
   subtitles ahead of English in the profile and only English audio, the app
   prefers English subtitles when available. Otherwise normal subtitle priority
   applies. Manual selections stay in effect. Voice matching has its own
   existing preference for matching tracks and mismatch policy.
4. Queue a translation. The app sends audio and eligible cue times to the
   companion. For Japanese audio with Qwen it can also send up to 64 Japanese source
   names and terms from saved context. Other languages use no vocabulary
   hints. Both audio steps may upload audio if neither result is cached.
5. In **Queue → Active jobs** look for the audio language code below a subtitle in the current
   or last completed batch. **Subtitles only** means no speech evidence for that
   line. Two lines displayed together can share one spoken sentence.
   The translator gets that sentence once. If the request limit forces a
   split inside it, the translator uses the printed fragments alone.
   Overlaps, detected sign and song styles, mixed speakers, long cues
   over 30 seconds and empty results use subtitle text. Unmarked signs, music,
   cuts and incorrect timing can still confuse recognition. Recognition stops
   at the end of the audio even if a subtitle remains visible. Later cues
   use text alone. The app preserves the original subtitle timings.
6. By default a model failure falls back to subtitles. Choose **Wait and retry
   automatically** to retry the failed audio step at the backend check interval.
   An unsupported track, invalid input or completely silent result uses text
   even in wait mode. Update both apps for multilingual recognition.
   Check History for setup or memory errors if retries continue. Fix the cause
   or switch to text fallback. Voice and speech results are cached separately.
   Changes to the timing windows or vocabulary require new recognition. Editing
   only a form of address allows both audio results to be reused.

The speech model transcribes dialogue. It cannot establish character identity
or relationships. Keep checking names and ambiguous wording against the scene.
This option requires existing subtitles and does not generate new cue timings.

## Inspect an episode

Open the title, find the file and select a source subtitle track.

* **View audio analysis** appears with audio enabled. Search all matched
  cues by subtitle text, recognized speech or anonymous voice ID. Times refer
  to the selected subtitle. Each row has one or both kinds of evidence.
  A voice number is local to the recording. Character guesses from the
  translation pass are temporary. Different subtitle timings, models or
  vocabulary can hide a previous result. This view never starts analysis.
* **Preview translation request** shows the first enabled backend's system
  prompt, user message and standard request settings. Save settings first.
  The app reads the selected subtitles and any compatible transcript with
  speech enabled. It skips network calls, model discovery, language confirmation
  and new speaker mapping. Actual backend selection, new analysis and
  context updates can change the request. Treat this preview as private.
* With audio enabled, **Re-translate** offers **Reuse saved analysis** or
  **Run fresh analysis**. Reuse runs any missing steps. Fresh bypasses
  existing results for enabled steps on this file only. Each successful
  step can replace its own cache entry, even if translation later stops.
  Cancelling the dialog changes nothing. Existing offline and backup rules
  still apply. **Clear audio analysis** removes all saved versions for the file.

## Saved voice timings

After the first successful analysis, the subtitle server saves anonymous speaker
IDs and their start and end times. Re-translate normally after correcting names,
relationships or subtitle timings. The app matches the saved intervals to the
current subtitles before checking the audio service. Look for **Reusing saved
audio analysis** in Queue history. Translation still needs an available LLM.
Episodes processed before this feature need one new analysis.

To force another analysis, open the episode and choose **Clear audio analysis**
while either audio option is enabled and no translation for the file is queued
or running. Confirm, then queue translation as usual. This clears transcripts and timings for
all audio streams of that file and leaves subtitles and character rules intact.

The server stores the results under `DATA_DIR/cache/voices`. Each record expires
after 90 days. After writes the server removes expired records and trims older
entries to a 256 MiB budget. Both audio steps share these limits. Voice records contain
only anonymous timings. Speech records contain private dialogue, which may
include names. Protect the data directory and backups. Neither record stores
audio or credentials.

Changes to the video path, file identity, size, timestamps, audio stream,
extraction version, service URL or configured revision trigger a new analysis.
File identity uses filesystem metadata to avoid reading the whole video.
A changed Sonarr or Radarr file ID at the same path also clears the old
voice timings, transcripts, extracted subtitle text and previews, even if
size and modification time match. If a replacement preserves every file
attribute and the Arr ID, use **Clear audio analysis** and rescan.
Voice matching still uses the legacy audio API and a manual model revision. When changing its
model or analysis settings at the same URL, change `AUDIO_ANALYSIS_REVISION`
on the subtitle server and restart it, or clear affected files individually.
Unreadable or invalid entries follow the usual offline and fallback settings.

## Tested hardware and models

This example keeps Subtitle Translator running on Ubuntu while a Windows PC runs
Gemma through PolyStrata and groups voices with pyannote.audio Community-1.
Leave both services running. The queue contacts them in sequence. No model
switching is needed between episodes.

| Component | Example deployment |
| --- | --- |
| Subtitle server | Ubuntu 26.04.1 LTS, Docker, Intel Core i7-9700K host with 4 CPUs and 6.7 GiB of RAM visible to Ubuntu |
| Model PC | Windows 11 Pro, AMD Ryzen 7 7700X (8 cores, 16 threads), 32 GB RAM |
| GPU | NVIDIA GeForce RTX 5070 Ti, 16 GB VRAM, driver 621.47 |
| Translation | PolyStrata, Gemma 4 26B-A4B QAT UD-Q4_K_XL with the Q8_0 MTP draft model |
| Voice grouping | Python 3.12, pyannote.audio 4.2.0, PyTorch 2.10.0 + CUDA 12.8 |

### Results on this machine

A 23 min 35 s episode with Japanese audio and English subtitles took about
7 min 4 s for the CPU audio step including extraction. The GPU service processed
the audio in 35–36 s with Gemma loaded. A repeat run with pyannote already
loaded took 17 s. GPU timings exclude extraction and transfer. The initial CPU
and GPU runs each matched 212 of 271 timed cues. A matched voice ID can still
be assigned to the wrong character. A separate
GPU pass reported 1,882 MiB peak reserved by the PyTorch allocator. Other episodes,
batch sizes and background GPU use can change memory needs.

For **anime subtitles translated from English** the operator found
`gemma-4-26b-a4b-qat-ud-q4_k_xl` more reliable than both
`gemma-4-12b-it-UD-Q6_K_XL` and `Hy-MT3-7B-Q8_0`. The two alternatives
made more mistakes with gender and how characters address each other, and some
lines sounded less natural. This was a qualitative comparison on this library.
Even the preferred model sometimes switched between informal and formal address in one conversation.
[Directional address rules](translation-pipeline.md#forms-of-address) target that failure.

## 1. Configure Gemma in PolyStrata

Start with a working PolyStrata installation and a Gemma profile that already
serves chat completions. Stop the model when idle before changing the launch
configuration. Back up its JSON file in the PolyStrata `terminal` folder.

```powershell
$profileFile = '.\strata-gemma4-qat-ud-q4_k_xl.json'
Copy-Item -LiteralPath $profileFile -Destination ($profileFile + '.' + (Get-Date -Format yyyyMMdd-HHmmss) + '.bak')
```

In the profile, merge these two options into the top-level `user_args` array.
Replace existing values for the same flags. Preserve the model paths, expert
profile, draft model and unrelated flags. This is a fragment of the run config.

```json
{
  "user_args": ["--max-context", "32768", "--vram-reserve-mib", "3072"]
}
```

Restart PolyStrata and check the startup log for the effective reserve and expert
placement. The context limit was lowered from 131,072 to 32,768 tokens for this
translation workload. The 3,072 MiB reserve leaves space for pyannote. PolyStrata
keeps part of Gemma outside video memory in pinned system RAM, which can cost
translation speed. In this setup the log showed 7.4 GiB of routed experts on
the GPU, 5.4 GiB of pinned memory for offloaded experts and a 3,152 MiB effective
reserve. The GPU expert count stayed at 2,366 of 3,840 after the change. The
smaller context made room without forcing more experts off the GPU in this run.

This example uses Performance mode. Community-1 stays loaded alongside
translation. For a shared GPU with less room, use [Memory saving](../inference-server/README.md#model-memory)
and explicit local PolyStrata control to load each model separately.
If tuning, keep the context fixed, vary the reserve separately and compare
uncached voice grouping, translation throughput and peak memory before adopting
a change.

## 2. Install pyannote on Windows

Use PowerShell 7 with `uv` and the Hugging Face CLI (`hf`) available.
From the repository root, copy the companion files into a dedicated folder.
Use your own folder and PC address throughout this guide.

```powershell
$audioDir = 'E:\Personal\AI\pyannote-audio'
New-Item -ItemType Directory -Force -Path $audioDir
$files = 'server.py','standby.py','check_polystrata.py','tasks.py','engine.py','speech.py','requirements-asr.txt','ui.css','ui.js','index.html','favicon.svg','requirements.txt','start.ps1'
foreach ($file in $files) {
  Copy-Item -LiteralPath ".\inference-server\$file" -Destination $audioDir
}
Set-Location -LiteralPath $audioDir
```

Review and accept the [Community-1 access terms](https://huggingface.co/pyannote/speaker-diarization-community-1)
with your Hugging Face account. Use a read token with access to the model.
The two install commands below install CUDA wheels first and the Windows audio
packages separately. The same installation supports CPU mode.

```powershell
hf auth login
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe --index-url https://download.pytorch.org/whl/cu128 torch==2.10.0 torchaudio==2.10.0
uv pip install --python .venv\Scripts\python.exe -r .\requirements.txt
hf download pyannote/speaker-diarization-community-1 --local-dir model
if (!(Test-Path -LiteralPath service.token)) {
  [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) | Set-Content -Encoding ascii service.token
}
```

Keep `service.token` private. This locally generated token authenticates the app
to the audio service. The Hugging Face token is only needed for the download.

## 3. Start one audio service

Replace `192.168.1.10` with the Windows PC's LAN address. Run **one** of the
following commands from the audio folder. Use GPU for speed or CPU if VRAM is tight.

```powershell
# GPU
.\start.ps1 -Listen 192.168.1.10 -Device cuda

# CPU
.\start.ps1 -Listen 192.168.1.10 -Device cpu
```

Without `-Listen` only the same PC can connect. Keep the terminal open.
Use another terminal to check readiness and follow progress.

```powershell
$headers = @{Authorization = 'Bearer ' + (Get-Content -Raw service.token).Trim()}
Invoke-RestMethod 'http://192.168.1.10:5761/health' -Headers $headers
Get-Content .\progress.log -Tail 15 -Wait
```

Open the same address without /health to [sign in to the dashboard](inference-server.md).
Use the separate generated admin.token password. Keep both tokens private.

A healthy service returns `ready`. Press Ctrl+C in the log viewer to stop
watching. In the service window, Ctrl+C waits for the active request and then
releases the port. Wait for “Service stopped” before switching devices.
The service uses SoundFile for decoding. It disables pyannote metrics and sets
Hugging Face Hub to offline mode before loading the local model.

The console and `progress.log` beside the service show elapsed time, current stage,
and progress at most every ten seconds within a stage, plus stage changes and
completion. Percentages refer to the current stage. A 200 response starts the
stream. Look for “Finished” to confirm that the timeline was sent. Logs rotate
at 2 MB with three backups. Stop the current instance before changing devices.

## 4. Connect the Ubuntu app

Open **Settings → Backends**. Add the OpenAI-compatible PolyStrata URL reachable
from the Ubuntu container, for example `http://192.168.1.10:8780/v1`. Use the
port shown by your own server and select the exact model ID it advertises.
Test and save the backend.

| Backend setting | Value used here |
| --- | --- |
| Context tokens | 32768, matching PolyStrata |
| Maximum lines per request | 8 |
| Context mode | System |
| Reasoning | Off |
| Temperature / top P / top K | 1 / 0.95 / 64 |

These are the operator's settings. Tune them on your own subtitles. Keep the
service ports accessible only to trusted machines.

In **Settings → Audio analysis**, enter the service URL (for example,
`http://192.168.1.10:5761`) and the contents of
`service.token`. Click **Test connection** and then **Save audio settings**.
Changing the URL clears the saved token. For the same URL a blank token keeps
the current one. The app stores overrides in the private settings file. Updated
services validate the token and report CPU or GPU mode. Older services can only
confirm reachability. Restart the Python process after updating its files.
Press Ctrl+C once and wait for “Service stopped”. Active analysis finishes first.

Alternatively, set `AUDIO_ANALYSIS_URL=http://192.168.1.10:5761` and `AUDIO_ANALYSIS_TOKEN`
(the contents of `service.token`) in a private .env next to Compose on the Docker host.
Use the updated Compose template or pass both variables to the existing container.
Recreate the app when the queue is idle after Docker changes. Select **Use Docker
settings** and save to remove an override. Changes through the UI take effect
without restarting the app. Keep secrets out of logs and source control.
Use only on a trusted private network. Plain HTTP carries audio and the bearer token
without encryption. Use a secure tunnel or HTTPS proxy across untrusted networks.

## 5. Choose languages and test one episode

Open **Settings → Language profile**. Include the spoken language in **Source languages**,
then enable **Use audio to identify speakers** under **Settings → Audio analysis**. Refresh previously scanned titles for
updated language choices. For automatic translation, the default non-commentary audio
language is preferred, then other available audio languages in stream order. Only
languages on your list can win this preference. Usual dialogue and track preferences
still apply. Manual subtitle picks win. Matching subtitles often have closer timing.
Tags may be incorrect and dubbed speech can differ from subtitle wording.

* **No match** defaults to translating the usual subtitles with the first available
  audio track. You can choose text only or skip automatic translation until a rescan
  finds a match. Without usable audio, the default falls back to text.
* **Offline** defaults to continuing with text. Choose wait for automatic retries at
  the backend check interval. Extraction errors and invalid results fall back to text.
  Check Queue history for details.

When either audio option is enabled, the header shows a separate audio badge.
Hover over it for the last result and when the next check is due. Online services
can report CPU or GPU mode. With automatic checks off, use **Test connection**.
The idle status bar shows when an offline service is due for another check.
Jobs set to wait show their own retry countdown, which can differ from the health
check interval. Disabling both audio options hides both indicators.

Queue one episode. In **Queue → History**, check how many timed cues matched
voices. Confirm that the dialogue pass used the correct season cast. In the
episode preview, compare how the same two characters speak in both directions.
If they switch between formal and informal speech incorrectly, open **Edit
context** and find the forms of address section where available and save one rule per direction. A
retranslation creates a backup of the prior sidecar.

For example, in *The Apothecary Diaries* S03E12, the saved season rules were
informal from Jinshi to Basen and formal in the other direction. At 00:12:55.45 the app
identified both characters and sent the first rule with “You overestimate me.”
Gemma used informal address where the earlier translation had used formal address.
The rule only applies when the app identifies both people.

## What the model receives

A queued translation can start voice grouping before season context is ready.
FFmpeg creates temporary 16 kHz mono FLAC and sends just that stream to `/diarize`.
The service accepts up to 384 MiB and four hours. The app removes the temporary file
after the request. It keeps cue assignments on the active job. No voice database is built.

The app skips weak or mixed cues. After context is ready, the dialogue pass uses
episode-local voice IDs, labels, dialogue and the saved cast. Explicit names win.
Repeated consistent assignments can fill gaps across batches. A voice never establishes
gender, listener or relationship on its own. Check the season's character cards for
gender and directed relationships. Without a cast or with context disabled, voice
grouping cannot add named character hints to translation.

The [episode cast](translation-pipeline.md#episode-cast-matching) can include
additional names while mapping. Voice repetition alone cannot propagate
a temporary candidate. A cluster number belongs to one recording. In two
consecutive test episodes, the same number mostly represented different
people. Clearing and recomputing the cache cannot turn those numbers into
stable character identities. The companion sends timing and cluster IDs only.

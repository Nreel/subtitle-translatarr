# Audio translation implementation and handoff

Read [the design](inference-service.md) and [the running setup](audio-analysis.md)
before editing. This is a development record. Only checked items are complete.

## Recommendations to carry forward

Read this section when resuming. The original eight milestones end at packaging.
These follow-ups are separate from packaging and are still open.

1. **Protect speaker mapping from individual batch failures.** The [dialogue
   benchmark](dialogue-benchmark.md) and live fallback revealed two distinct
   problems. Keep good batches when a later model reply is malformed. Retry
   just the affected range in smaller parts and preserve cancellation and
   backend retry semantics. Then evaluate the focused listener prompt on
   more labelled scenes. Keep unknown available for thoughts, groups and
   weak evidence. Check both directions, gender and false assignments.
   Defer general rewrites and default changes.
2. **Keep subtitle cues as the baseline.** Preserve ASS labels and formatting.
   Use Pyannote for voice continuity and optional Qwen speech as supporting
   evidence. Names can be wrong even with vocabulary hints. Leave speech off
   by default until broader comparisons show consistent gains. Revisit audio-only
   output after testing segmentation and alignment on short and overlapping turns.
3. **Before unattended shared-GPU use**, implement opt-in PolyStrata reservation
   and recovery through its supported API. Check for busy clients, restore the
   original profile after failure or restart and test a full episode and a
   multi-episode queue. Phase 3 verified manual switching only. Phase 6 groups
   work but does not free Gemma's VRAM. See [model control](inference-service.md#model-control).

## Current checkpoint

- [x] 0. Agree on architecture and inspect the installed PolyStrata controls.
  Baseline is v2.13.0. This checkpoint changes documentation only.
  Local PolyStrata revision `7bcbc3a58` exposes load, unload and status.
  No listener was observed on configured port 8080 during the check.
  See Phase 3 for the live check on a different port.
  Use supported APIs only. No generic process control or engine fork.
- [x] 1. Persistent diarization cache in the Node server. Tested locally on
  v2.13.0 plus this milestone. All 528 tests passed, none skipped. The FFmpeg
  integration test used a mock audio service and mock LLM. After restarting,
  a second job reused the first upload offline. Clearing triggered a fresh
  upload. Verified the per-file confirmation and success notice in a browser
  with synthetic data. ESM syntax and diff checks passed. No Ubuntu deployment
  or live GPU run for this milestone. See [limitations and manual revision](audio-analysis.md#saved-voice-timings).
- [x] 2. [Companion WebUI and API](inference-server.md) on top of 2decb6d.
  Dashboard, Models, Activity and Settings, single-client bearer auth, separate
  admin sessions, reconnectable in-memory tasks, cancellation and legacy API.
  The Node app still uses /diarize and sends an optional season/episode label.
  All 528 Node tests and six companion contract tests passed. Checked JS syntax,
  browser sign-in, all four views and sign-out. Native Windows CPU preview used
  installed Community-1 with synthetic speech. Both routes returned identical
  four turns. A longer real CPU task cancelled and health returned ready.
  Ctrl+C logged a clean stop (PowerShell reported exit code 1). Ubuntu isolated
  Linux console smoke passed including first-run password generation. No
  runtime image, GPU, actual episode or live deployment test. Existing installed
  service files and Ubuntu app unchanged. No push or release. The companion
  assumes one trusted API client. Task IDs survive disconnects only within the
  retention window and current process. See the guide for upgrade steps.
- [x] 3. [PolyStrata switching exercise](inference-server.md#check-polystrata-standby)
  on top of ec0f49b. The Windows listener was on port 8780 with Gemma 4
  26B-A4B QAT UD-Q4_K_XL, context 32768, zero pending requests and an empty
  Ubuntu queue. A synthetic generation produced HTTP 409 on concurrent load.
  Explicit unload took 1.21 s. GPU 0 free memory went from 4702 to 13743 MiB
  (+9041 MiB). Three real Node probeBackend calls left loaded false and the
  inference count unchanged. Injected worker failure triggered restoration in
  11.43 s. Verified unchanged server start, model and context. A separate
  32-token generation succeeded and free memory settled at 4986 MiB.
  All 12 companion tests and 21 backend tests passed. No deployment or changes
  to installed files. This is a manual diagnostic only. No live outage,
  hard crash, restart recovery, automatic reservation or ASR tested.
- [x] 4. [Qwen3-ASR-1.7B preview](inference-server.md#japanese-transcription-preview)
  on top of 7996432. Optional authenticated transcribe task, bounded Japanese
  vocabulary and cue windows, serialized execution and idle release.
  Node transcribe in src/core/transcription.js shares FLAC extraction and
  cache limits with voice grouping. Separate transcript keys include timing
  windows and vocabulary. Retiming requires fresh ASR in this first version.
  529 Node tests and 15 companion tests passed. Windows CUDA, Python 3.12,
  qwen-asr 0.0.6 and the documented snapshot on RTX 5070 Ti with Community-1
  resident and idle Gemma temporarily in standby. S03E12 65-second excerpt,
  15 English ASS windows from 12:06.35 to 13:00.06. Direct ASR with three name
  hints took 15.98 s cold and 6.64 s warm. Warm without hints took 6.42 s.
  Peak PyTorch allocation 4522 MiB cold and 3983 MiB warm, 4562 MiB peak
  reserved in this process. Separate Node → companion cold task took 33 s
  on final run. Verified fresh Node process reused all 15 results offline.
  Restored original Gemma profile. No permanent install, deployment or release.
  No CPU ASR, Linux runtime or full-episode test.
  All 15 windows had text. Hints improved exact spellings from 0/3 to 1/3
  (one Basen mention). Jinshi and the second Basen mention were still wrong.
  The exchange uses a term for tactics or negotiation with romantic subtext.
  Some words about pain and the final aside were misrecognized. Compare
  sources in Phase 5. No Russian output generated in this test.
  Times are supplied, so no cumulative ASR clock drift can be measured.
  Comparing visible outer speech edges to cue boundaries, median absolute
  differences were about 140 ms at starts and 350 ms at ends (14 each,
  excluding one continuous internal cut). No missing cue justified another
  alignment model yet. Revisit on overlaps, long lines and poor timings.
- [x] 5. Japanese speech plus subtitles on top of d04580d. Independent
  languageProfile.japaneseSpeech switch, off by default. See the
  [queue setup](audio-analysis.md#japanese-speech-for-translation).
  Serialized speech preparation uses existing season vocabulary when available.
  Wait retries failed recognition while keeping completed voice work. The live
  batch shows speech or subtitle-only use. Restart rechecks the disk cache.
  533 Node tests passed, none skipped (Windows temporary rename denied once,
  full rerun passed). 15 companion tests passed. FFmpeg integration with mock
  services covered English ASS with Japanese audio, outage, independent retry,
  cached retranslation and disabling. Unit checks covered missing audio,
  overlaps, signs, songs and no-context requests. Browser ESM syntax and
  diff checks passed. Headless Chrome rendered audio settings and live batches
  with sample data, including draft retention and the save payload.
  Live local comparison on the same 65-second S03E12 excerpt with the pinned
  CUDA Qwen model and three name hints. All 15 windows returned text and
  a fresh Node process reused them offline. Used those rows with the real
  translation pipeline, Gemma on PolyStrata, the two relevant cast entries,
  both directional rules, ASS labels and a model listener pass. Both variants
  got masculine self-reference and both directions of address right. Speech
  improved one stiff reply. Initial speech-assisted draft reversed a subject
  and object. After prompt clarification that line improved, but adjacent
  phrasing still overstated discomfort as dislike and the courtship nuance
  remained weak. No general quality win established. Kept speech off by default.
  No automatic model switching tested. Gemma ready afterward. Temporary
  inputs and output deleted. No live full queue or full episode test, no
  changes to Ubuntu deployment, installed companion or release.
- [x] 6. [Automatic audio groups](queue-and-backends.md#automatic-audio-groups)
  on top of c90d427. The single worker snapshots up to four eligible episodes
  in FIFO order when either audio option is on. It prepares voices across the
  group, then speech, then drains translations with context blockers intact.
  The cap includes cache hits to bound memory and time before translation.
  Only misses need inference. Audio retries yield to existing work. New arrivals
  wait for the next group, including while the translation backend is offline.
  541 Node tests passed with no skips, 15 companion tests passed, diff clean.
  Worker tests covered one and two episodes, bounded backlog, late arrivals,
  FIFO priority, context and verification, slow retries, removal, track and media
  changes, interrupted state reload, isolated failure and peak concurrency one.
  FFmpeg integration with mock endpoints verified one cached and one cold file
  used one new upload per audio model. No live GPU timing, deployment, installed
  service changes, push or release. Automatic PolyStrata management still needs
  a separate opt-in reservation and recovery implementation before relying on
  shared VRAM. Grouping alone cannot ensure the models fit.
- [x] 7. [Scene review and audio-only trials](scene-evaluation.md) on 9f93bd8.
  Live Windows GPU and PolyStrata tests on the same 65-second S03E12 clip.
  Four review trials showed no reliable improvement. A controlled listener
  comparison reproduced the address error and recovered ты with Basen supplied.
  Merging 27 voice turns into 15 audio-only windows reduced vocabulary echoes
  but still lost speaker, meaning and thought boundaries in the temporary SRT.
  Kept all defaults unchanged. Documentation only. Checked links and diff.
  Temporary media and outputs removed. Gemma loaded and Ubuntu queue empty
  afterward. No deployment, push or release. Broader listener evaluation and
  audio alignment remain future work.
- [x] 8. [Standalone packaging](inference-server.md#standalone-package) and
  [installation guide](../inference-server/README.md) on top of d8f243f.
  New independent CI job builds the allowlisted ZIP and checks its contents
  through Compose validation and a console smoke test. Exercised these steps
  locally and on Ubuntu. The hosted workflow has not run yet.
  All 541 Node and 15 Python tests passed. JS syntax and diff checks passed.
  Fresh Windows Python 3.12 environment from cached CUDA wheels including
  optional ASR dependencies, existing weights and disposable credentials.
  On the RTX 5070 Ti, the v2.13.0 server, extracted companion and restored
  v2.13.0 server each returned four turns over HTTP for synthetic speech.
  Verified Qwen capability advertisement only in this trial.
  Ubuntu x86-64 CPU image initially failed at PyTorch username lookup.
  Added a real account for UID 10001 and an import check at build time.
  Authenticated health and four-turn inference passed before and after
  container recreation with the same password and service token.
  Validated CPU, CUDA and CUDA plus Qwen Compose configurations and inspected
  merged device, arguments and mounts. No NVIDIA runtime on Ubuntu and local
  Docker Desktop stopped. **Linux CUDA execution remains unverified.**
  Removed temporary installations. No installed service changes, deployment,
  push or release. Release only on request.

## Open validation after Phase 8

On an NVIDIA Docker host, build both GPU configurations from the ZIP, check
CUDA readiness, process uncached voice and speech requests and verify recovery
after restart. See [Linux checks](inference-server.md#linux-image-and-checks).

## Post-packaging dialogue benchmark

Tested the application from 4ff2f26 with local Gemma, the Phase 7 English
ASS excerpt and two original scenes. See [reproduction and findings](dialogue-benchmark.md).
Temperature and history changes alone did not reliably fix a missing listener.
The experimental focused prompt improved coverage over off in repeated mapping
comparisons. It still missed direct replies. No production behavior or saved
settings changed in this milestone. The benchmark has independent reasoning
settings, so avoid low comparisons while diagnosing live queue activity.
All 546 Node tests passed. No deployment, push or release. Next step is
recommendation 1 above.

## First milestone details

Start in `src/core/worker.js` at `prepareAudio`, `src/core/audio-speakers.js`
at `analyzeAudio` and `alignVoices`, and `src/core/queue.js` where the job map
is cleared. The current job stores cue assignments. Persist validated raw
speaker intervals separately so new subtitle timings can reuse the analysis.

1. Store versioned artifacts outside `state.json` under the app data directory.
   Use atomic writes, bounded sizes and retention, per-file removal and safe
   handling of corrupt or incompatible records. Exclude raw media and secrets.
2. Key turns by media identity and revision, audio stream, extraction settings,
   diarization engine/model revision and options. Check media again before
   publishing. For legacy services without model identity, document a manual
   revision or explicit invalidation mechanism. Never reuse across unknown
   media revisions. Keep subtitle text and relationships out of this key.
3. Consult the cache before waiting for the PC or extracting audio. On a hit,
   realign to the current cues and apply the existing speaker rules.
   Do not cache failed, partial, cancelled or fallback results. Preserve
   offline policy on a miss. Expose reuse and explicit refresh in the UI.
4. Later cache transcription separately by audio, language, ASR revision and
   vocabulary. Key alignment on transcript and timing inputs. Key character
   mapping on relevant evidence. A ты/вы edit should rerun affected translation
   without triggering either audio model.
5. Prove two independent jobs and a restart produce one service call.
   Test a changed track, replaced file at the same path, retimed subtitles,
   changed model, offline hit, corruption, cancellation, deletion and forced
   refresh. Check that active progress remains visible without history spam.

## Resume procedure

Work without subagents. Stop after each tested feature, update this handoff
and remind the user to compact before continuing. Inspect Git status and the latest
diff first. Preserve unrelated work and verify the actual state after any
interruption. Follow AGENTS.md for tests, browser checks and deployment.

For live evaluation use The Apothecary Diaries S03E12 around 12:06–12:58.
Check natural Russian, the meaning of the courtship exchange against Japanese,
Jinshi's masculine agreement, Jinshi → Basen ты and Basen → Jinshi вы.
The downloaded Russian translation is a comparison, not ground truth.
Keep local paths, dialogue data and credentials out of commits.

After each milestone update this file with the completed scope, tested
revision, checks and results, outstanding risks, live deployment status,
and next action. Keep a separate commit per tested milestone. Never mark a
live check complete based on mocked results.

# Audio translation implementation and handoff

Read [the design](inference-service.md) and [the running setup](audio-analysis.md)
before editing. This is a development record. Only checked items are complete.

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
- [ ] 5. **Next task** — Add opt-in Japanese audio plus subtitle translation, visible source
  evidence and per-stage retry. Test subtitle-only regression, missing audio,
  conflicting source languages, overlaps, songs, signs and ASS round trips.
- [ ] 6. Add automatic grouping. Test one episode, two compatible episodes,
  mixed cache hits, arrivals during work, priority, starvation, removal,
  restart and one failed member. Confirm serialized execution.
- [ ] 7. Evaluate scene-level review and audio-only creation separately.
  Require evidence of improvement before changing translation defaults.
- [ ] 8. Verify clean installation, upgrade, rollback, GPU Compose setup,
  independent packaging and user documentation. Release only on request.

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

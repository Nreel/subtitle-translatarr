# Audio translation implementation and handoff

Read [the design](inference-service.md) and [the running setup](audio-analysis.md)
before editing. This is a development record. Only checked items are complete.

## Current checkpoint

- [x] 0. Agree on architecture and inspect the installed PolyStrata controls.
  Baseline is v2.13.0. This checkpoint changes documentation only.
  Local PolyStrata revision `7bcbc3a58` exposes load, unload and status.
  No listener was observed on configured port 8080 during the check.
  Live unloading, VRAM recovery, timing and restoration remain untested.
  Use supported APIs only. No generic process control or engine fork.
- [x] 1. Persistent diarization cache in the Node server. Tested locally on
  v2.13.0 plus this milestone. All 528 tests passed, none skipped. The FFmpeg
  integration test used a mock audio service and mock LLM. After restarting,
  a second job reused the first upload offline. Clearing triggered a fresh
  upload. Verified the per-file confirmation and success notice in a browser
  with synthetic data. ESM syntax and diff checks passed. No Ubuntu deployment
  or live GPU run for this milestone. See [limitations and manual revision](audio-analysis.md#saved-voice-timings).
- [ ] 2. **Next task** — add companion WebUI and versioned API. Test legacy clients, auth,
  reconnect, cancellation, redaction and native Windows startup. Include a
  Linux image smoke test before expanding the inference dependencies.
- [ ] 3. Exercise PolyStrata switching on an idle test machine. Verify status,
  busy rejection, deliberate standby, memory release, failure recovery and
  return to the original profile. Confirm that probes never reload Gemma.
- [ ] 4. Add Qwen3-ASR-1.7B and cache Japanese speech. Compare cold and warm
  times, peak memory, proper names, missing lines and timestamp drift.
  Test optional forced alignment only if cue matching needs it.
- [ ] 5. Add opt-in Japanese audio plus subtitle translation, visible source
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

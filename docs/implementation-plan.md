# Audio translation implementation and handoff

## 2.16.0 release checks

The Gemma translation preset now applies on first save to new connections with blank advanced sampling. Existing choices stay intact. The release includes the guarded glossary, speaker and agreement improvements. Experimental automatic source selection remains confined to benchmarks. See [workflows](workflows.md) and the [research overview](../research/README.md).

On Ubuntu, the deployed image passed the full 797-test Node suite in
an isolated container. The same suite passed locally along with 29
companion tests and a ZIP integrity check. A fresh Compose installation
using the candidate image, isolated port and empty writable mounts
passed login and settings persistence checks. The main installation
retained its Compose file, saved settings and library.

A temporary embedded English passage with Japanese speech exercised
No context, Every prompt and Conversation. All 24 translations with
thinking off or low retained the eight timestamps and nonempty text.
These included subtitle-only and speech inputs in all modes, plus text
speaker mapping, voice mapping and voice with speech where context
was enabled. Conversation used two batches. The voice service aligned
seven cues, while the cast mapping retained no voice labels in this
passage. Twelve further runs with Provider default exercised the same
modes and the anonymous voice fallback, which kept seven voice hints.
All 36 runs retained the timestamps and produced no pipeline warnings.
The tests checked processing and structure only. No library files or
model settings were changed.

## Research handoff before 2.16.0

The active task is improving translation for ordinary users across unfamiliar
libraries. Use live local Gemma experiments, original paired controls and
fresh embedded tracks. Avoid title-specific fixes. External subtitles may
be previous app outputs. Never use them as sources or references for these
trials. Check the queue, model, retained job history and ffprobe stream
metadata before testing. Keep runs sequential and outputs private.

The pre-release research baseline was `b79e2db`.
Prioritize translation fidelity and natural dialogue over speed or brevity.
Start with the [research overview](../research/README.md). Results now
live in research/ by topic. Keep summary tables, limitations and direct
links to [procedures](dialogue-benchmark.md) with every new result.
At the research checkpoint all 795 tests passed. Studies 28–45 were benchmark experiments.

[Study 45](../research/archive/thinking-and-audio.md#independent-clues-and-direct-comparison)
found 9/10 supported choices using direct comparison with low thinking.
Giving one chosen reading preserved 5/6 fresh control claims at both efforts.
Low thinking kept no speech on two embedded passages. Next test preserving
equivalent speech while resolving only concrete conflicts on new passages.

[Study 44](../research/archive/thinking-and-audio.md#screening-speech-before-translation)
kept 12/12 embedded facts at both efforts but rejected all four supported
speech corrections at each effort.
[Study 43](../research/archive/prompts.md#choosing-examples-by-dialogue) found
no gain from keyword examples across six settings on two new passages.

[Study 42](../research/archive/review.md#specificity-and-timing) corrected
11/16 planted errors but no saved drafts with thinking off. The wider
editor window did not improve results. See the [comparison of other
projects](../research/archive/other-projects.md) for source links.

[Study 41](../research/archive/review.md#factual-review-on-embedded-dialogue)
tested two new embedded passages in all six settings. All 13 cues had
speech. The eight selected facts survived all six conditions. On the
profile plus speech low drafts, direct meaning comparison caught 8/8
deliberate changes. Independent low questions caught 4/8 alone and
5/8 with neighboring English. All missed an added specificity issue.
Temporary clips removed. Keep questions and direct comparison experimental.

[Study 40](../research/archive/review.md#independent-factual-questions)
compared separate factual answers. Low-generated questions with low
grouped answers flagged 16/16 fresh planted errors and 0/16 correct
paraphrases. Only eight English facts. The isolated real cue was
skipped. See study 41 for the embedded comparison.

[Study 39](../research/archive/review.md#quantities-and-selective-review)
found 13/16 planted errors with direct review. Both payment reversals
survived. Adding explanations with thinking off or low missed the same
errors and sometimes produced wrong numbers despite a correct note.
Keep corrections experimental.

[Study 38](../research/archive/thinking-and-audio.md#low-thinking-on-the-first-batch)
used openingOnly on four fresh embedded passages. All six conditions
kept 8/8 related meanings. Low opening effort had no clear advantage.
Withholding a malformed mixed-script glossary term removed the defect
in four profile outputs. It occurred independently without a glossary.
Clips removed, transcripts saved privately. Keep the mixed-script
finding exploratory.

[Study 37](../research/archive/history.md#when-a-glossary-offers-two-translations)
compared slash alternatives, omission and review. Low thinking got 24/24
noun senses on both mentions in invented cases. With thinking off and
no glossary, translated history repeated six errors. Earlier English
alone recovered five later mentions while leaving the first errors in
place. Only one real profile had slash alternatives. Keep automatic
replacement experimental.

[Study 36](../research/archive/review.md#english-sentences-left-in-a-translation)
found one known paraphrase among 1,687 saved lines. Thinking off repaired
the French cue. The intent check still approved a protected title. Keep
these checks in the benchmark.

[Study 35](../research/archive/thinking-and-audio.md#comparing-speech-priority-on-real-audio)
tested reconcileSpeech on four repeat and four fresh passages. No
consistent real gain. Keep defaults unchanged. The glossary follow-up
exposed a paraphrased English sentence in a French cue after retry.
Study 36 compared targeted repairs against intentional English controls.
Test glossary alternatives separately, protecting meaningful slashes.
The repeatedQuote benchmark flags one new natural duplicate. Avoid
deleting a repeated line when another phrase may also have gone missing.

[Study 34](../research/archive/thinking-and-audio.md#when-speech-and-subtitles-disagree)
held profile and history fixed for real speech comparisons. The first
versus only error did not recur. On balanced original controls,
bench/speech-conflicts.js reconcile with low thinking scored 27/32
against 16/32 for current low. Separate decisions scored 26/32 with
fallback. Study 35 tested real recognized speech in English and
Japanese with profile and opening fixed as in the
[method](dialogue-benchmark.md#isolate-speech-disagreements).
Check ownership, changed facts and omissions before considering defaults.

[Study 33](../research/archive/thinking-and-audio.md#listener-instructions-on-embedded-dialogue)
completed 32 matched drafts on embedded tracks with four input and
thinking combinations. The reminder changed 37/64 paired cues without
a clear gain. Retain exact opening replies in memory for comparisons.
Even a fixed seed produced different histories. Keep the reminder out
of defaults. Study 34 followed up with matched profile-only controls.

[Study 32](../research/archive/history.md#how-far-back-can-gemma-use-a-clue)
finished 68 Gemma calls on original controls. Four earlier rows selected
by hand plus eight recent rows preserved the tested distinctions. A
listener reminder helped on one scene and tied on another. Study 33
followed up on unfamiliar episodes. The [procedure](dialogue-benchmark.md#test-whether-gemma-follows-older-evidence)
includes the exact prompt. Automatic selection still needs testing.

[Study 31](../research/archive/thinking-and-audio.md#longer-conversations-with-history)
finished all six conditions on 37 fresh cues and the [4K comparison](../research/archive/context-size.md#3-longer-conversations-at-4k).
Context alone passed 16/16 selected meanings with both thinking settings.
Check errors outside the scorecard. The benchmark planner kept all speech
but discarded ten history rows in one request. Study 32 tested older
evidence in short requests. For larger trials measure actual prompt plus output and requested
limits separately. Keep production defaults unchanged.

User wants ordinary translation plus low thinking, generated context with
audio, and context with audio and low thinking. Keep both context-only
controls. [Study 29](../research/archive/thinking-and-audio.md) used real English
and Japanese audio and six matched conditions. All 24 low requests had
reasoning. Repeat with new dialogue, varied speaker/listener relationships
and names. Use bench/thinking-audio.js and bench/continuity.js. Keep
unmatched ASR names and cue boundaries as challenges. No overall winner.

[Study 30](../research/archive/context-size.md) verified windows through 128K.
On identical short inputs all five actual capacities agreed. The 4K app
budget with 12 history lines split wrapped cues and lost eight of 24
speech hints. Six history lines recovered them. Study 31 repeated this
finding on fresh dialogue with the benchmark-only planner as a third arm.

[Study 28](../research/archive/rendering.md#selective-retries-for-damaged-dialogue)
recovered 214 of 216 planted extra lines exactly but did not find a fresh
natural copy. Retain bench/rendered-controls.js and rendered-dialogue.js.
Private data/gemma-trial files include cases28, retry28, later28, spill28,
prep29, more29, profile29, asr29, speechmore29, trial29, larger29, budget30,
native30, actual30, score30, suite30 and checkdocs30. The temporary model
servers exited and PolyStrata was restored. Never publish private extracts.

Private data/gemma-trial files include run27, case27, fresh27, freshcase27,
edit27, quotes27, qjoin27, qheld27, heldq27, reviewq27, freshq27, reflow27,
freshquoted27 and recheck27.log. Retain heldq27 case 8 both French repeats
for raw retry evidence, case 3 for duplication, case 0 for drift,
freshcase27-14 for an extra speaker reply and freshquoted27 case 5 for
name spelling. Use held26-8 for closing quotes and fixed26-33 for duration.
Preserve study 25 track 2 positions 33–35 and track 3 positions 11–16.

## Current checkpoint - full episodes and sentence fragments

Based on edf4d29 with earlier work preserved. [Results](../research/archive/history.md#does-conversation-help-over-a-whole-episode)
and [reproduction](dialogue-benchmark.md#compare-complete-subtitle-tracks).
No runtime changes in this round, deployment, settings edits, commit,
push or library writes. Private extracts and results stay outside Git.
All 637 Node tests passed with localhost available, none skipped.

883 new live Gemma requests. Verified idle queue, model, retained job
history and embedded English ASS streams. Compared two fresh S01E02
tracks under four conditions, 655 calls, no audio, cards or glossary.
All eight temporary SRTs retained cue counts and timestamps. Verified
identical batch boundaries within each pair. Reviewed 24 systematically
selected openings and eight singletons. For two recurring names, history
reduced spelling switches from 14 to 7 across packed batches and from
16 to 6 across scene-split batches. Only one run per mode. Incorrect
choices can persist. See results for cost and errors.

108 original fragment trials, 108 capitalization trials and 12 embedded
replays. A lowercase second line prevented false commands in the synthetic
controls but left a tense error in the embedded example. No production
prompt or text normalization change. Next compare a generated glossary
with history on fresh episodes. Measure wrong terms persisting as well
as switches. For fragments, test preserving the subject and tense across
breaks with held-out examples, including actual commands, proper names,
speaker changes and new scenes. Keep source text and timings intact.

## Previous checkpoint - short replies across batch boundaries

Working tree based on edf4d29. Preserved earlier edits. Added
[reply benchmark](dialogue-benchmark.md#test-short-answers-across-requests),
tests and [results](../research/archive/history.md#does-translated-history-help-short-answers).
No runtime, saved settings, deployment, media or library changes in this
round. No commit or push. Full Node suite passed all 633 tests, none
skipped. Keep the local inputs, model replies and logs outside Git.

552 additional local Gemma requests. Verified the idle queue and model.
Checked retained history and embedded English streams with ffprobe for
four fresh titles. No sidecars. Generated history improved agreement
across fixed boundaries from 11 to 24 of 24 in Russian and from 17 to
24 of 24 in French. Four distinct pairs per language. This scores form,
not meaning. The embedded comparison showed no clear overall win and
one broken follow-up question with history. Keep defaults unchanged.

Next compare full tracks with the actual scene reset and batching policy,
including one-line batches. Separate the effect of history from changing
boundaries. Hold source, speaker hints and glossary fixed. Count errors
introduced as well as corrected, request counts, retries and total time.
Use fresh embedded tracks and keep generated output in temporary storage.

## Previous checkpoint - live prompt comparison and speaker safeguards

Working tree on edf4d29, with the earlier edits and private trials preserved.
Use embedded streams for library experiments. Sidecars can be app output.
Checked queue, retained history and ffprobe streams before testing. No
deployment, library edits, model setting changes or saved prompt changes.

[Gemma results](../research/archive/prompts.md#how-should-gemma-read-wrapped-dialogue)
cover 408 live English to Russian requests on the local 26B model. Counts
are 48 plain, 36 numbered controls, 144 embedded layout tests and 108 + 72
grammar comparisons. The second grammar set used fresh batches from two
of the same four titles. Compare first drafts only. No corrections, cast
cards, automatic identification or audio. Use the new plain, wraps and
grammar modes in [the benchmark](dialogue-benchmark.md#compare-free-dialogue-line-breaks-and-grammar).
Do not promote the joined layout. It can silently shift subtitles when
the prompt describes the same cue with different breaks. No reliable
net gain from either grammar reminder. Next test whether more context
helps short replies with an omitted subject or object, using paired
opposite readings and new embedded material. Include latency and count
new mistakes on neighboring lines.

Separate code changes match unique full speaker labels across spacing,
hyphens and apostrophe variants. Exact labels win. No first-name expansion,
new cast members or changes to saved relationships. Conflicting direct
calls block voice propagation before and after identification and on
fallback. These checks are covered by synthetic tests, not scored by the
live prompt comparison. A missing namesake outside the known cast can
still cause mistakes. Full Node suite passed 629 tests, none skipped,
with localhost available for mock servers. No commit or push.

## Previous checkpoint - translation stability across libraries

The user wants general improvements across unfamiliar libraries. Prioritize
reproducible failure modes across titles, languages and backends. Leave
the audio countdown and spelling experiments below separate. No changes to
speaker matching, cast membership, identification prompts or model settings
in this milestone.

Working tree based on edf4d29 with the earlier uncommitted work below
preserved. [Terminology retries](translation-pipeline.md#9-glossary-validation-and-retry)
previously gave the model episode line numbers for a request numbered
from one, then replaced every translation in the batch. The retry now
attaches each draft and its missing terms to the affected line. Keep
only changes that reduce its missing terms without losing another term
in the timed cue. Address and gender edits also check adjacent display
lines for lost terms. A malformed or oversized isolated glossary retry
can retain the draft with a warning. Outages and cancellation still
interrupt translation.

All 626 Node tests passed, none skipped. Mocked checks covered German,
Japanese and Russian terms at one, two and four lines per batch, protected
terms, wrapped cues, split requests, conversation history, malformed output,
overflow, cancellation and backend failure. A separate six-line English to
French mock through buildClient and runTranslation accepted one requested
repair and discarded two unrelated rewrites. Live preview events matched
the reopened temporary SRT. The local model endpoint timed out during the
availability check. No live model evaluation, deployment or library changes.
Tests establish which edits can be applied. They cannot establish fluency
or preservation of meaning on the edited line.

Next, measure stability on held-out titles. Compare drafts and final lines
with and without corrections across repeated runs, using the same inputs
and speaker evidence. Count introduced errors as well as fixes. Include
unlabelled sources, missing cast members and conflicting assignments.
Score wrong speakers and listeners separately from unknowns. Check the
meaning of changed lines independently of the automatic term check.

## Previous checkpoint - audio countdown investigated, fix pending

The local checkout is still based on `edf4d29`. Preserve the uncommitted
translation changes, tests, docs and both untracked scripts
(`bench/prompts.js` and `bench/corrections.js`). The last full suite passed
622 tests after the tentative-identity safeguard. No commit, push, release
or deployment since that work. No changes to installed settings or library
subtitles. Keep private benchmark inputs and outputs out of Git.

### Why a 60-second audio check showed 23 minutes

* Read-only server check confirmed a saved audio interval of 60 seconds,
  queue backend interval of 60 seconds, subtitle fallback enabled and an
  empty queue. A separate health probe from the subtitle container reached
  the GPU service. That probe did not refresh the running app's status.
  The screenshot showed an earlier eight-second timeout. Its network cause
  and exact consecutive failure count are unknown.
* `App.createAudioMonitor` in `src/core/app.js` uses the shared monitor in
  `src/core/availability.js`. After consecutive failures a 60-second base
  becomes 2, 4, 8, 16 and then 32 minutes plus up to 10% jitter. A success
  resets the counter. `src/web/js/main.js` displays the remaining time to
  `audioHealth.nextCheckAt`. The long countdown fits that schedule.
* Background status and queued audio work have different timers.
  `src/core/worker.js` uses `queue.backendCheckSeconds` for eligible retries
  in wait mode. With subtitle fallback, a failed audio step can continue
  without audio. The status countdown does not block the queue.

### Suggested next work, not implemented

1. Give audio its own fixed polling policy and consider a 60-second
   default for new installations. The current default is 300 seconds.
   Preserve saved intervals and zero to disable. Keep metadata and Arr
   behavior unchanged unless requested separately.
2. Check `check`, `refreshNextChecks`, `schedule` and `runCycle` together.
   The due time and polling timer currently draw jitter independently.
   An early timer can skip a check and wait another full interval.
   Test actual probe times as well as the displayed countdown, including
   repeated failures, recovery, manual tests, settings changes and restart.
   Keep the timeout, single-flight protection and manual cooldown.
3. Cover defaults and fallbacks in `src/core/config.js`, update the Audio
   analysis help and settings search, then verify the header and status bar
   in a browser. Test both queue policies separately from background checks.
4. Resume the character identification experiments below. Prioritize
   explicit label variants and unknown speakers before changing prompts.
   Recheck service availability and the queue before further live tests.

## Previous checkpoint — complete episodes with automatic identification

Local working tree based on edf4d29. See [episode results](../research/archive/prompts.md#what-happened-on-complete-episodes).
Used the live local 26B model and Community-1. Verified queue idle before
each episode, checked available job history and embedded stream origins.
Used the saved season profiles and other-season candidates without edits.
Reused the Apothecary voice timeline and computed four more without cache
writes. Transcription and source-language confirmation were off. Ran
episodeCast, mapSpeakers, speakerHints and runTranslation on the full
tracks with temporary ASS outputs, outside the queue. No deployment.

All 1,768 units across 1,506 translated cues (262 wrapped) survived with
original dialogue timestamps. Mapping plus translation took 94, 78, 97,
108 and 67 seconds respectively in table order, excluding audio preparation.
Erased had a mapping gap at 385–393. Only two automated edits occurred.
Neither proves a net benefit of the proposed prompt on full episodes.

In Fate/Zero the same anonymous voice was mapped to opposite characters
on lines 143 and 148. Both versions of the correction prompt endorsed
the incorrect listener on 148. The new guard skips a gender retry based
on a provisional identity. Replayed all five frozen maps, post-glossary
drafts and available retry answers through the updated pipeline. Only
148 changed, preserving its correct draft and reporting a warning.
The guard doesn't fix wrong mappings to saved characters or initial drafts.
Re:Zero 444 needs a group-versus-individual review. All 622 Node tests
passed with the safeguard, including the tentative-listener regression.

Next test explicit subtitle labels against unique normalized aliases
with collision and missing-cast controls. The 332 potential matches are
an offline count, not validated automatic assignments. Keep first-name
matching distinct from punctuation normalization. Test rejecting ungrounded
identities when the speaker introduces an unknown name, especially Erased.
Do not infer listener identity from voice alone. Preserve manual context.

## Previous checkpoint — targeted correction replay

Local changes based on edf4d29. [Results and limitations](../research/archive/prompts.md#what-helped-when-gemma-got-a-line-wrong)
and [private trial instructions](dialogue-benchmark.md#test-corrections-on-saved-drafts).
Baseline queue idle. Used the local 26B model, private first drafts and
synthetic controls. All 622 Node tests passed, including the final address
guard. Both benchmark scripts passed syntax checks. No deployment, profile
changes or library writes.

* The old listener matcher missed two of 21 drafts. Added a linked clause
  variant and a tightly matched missing-comma participle. Also handle the
  comma before a causal conjunction so both verbs change together, plus
  two more listener actions. Keep the subject, object and ambiguity checks.
* With the expanded detector, replayed 28 fixed drafts twice each through
  runTranslation with real single-line retries, a minimal cast, directed
  rules, rebuilt SRT cues and temporary sidecars. Held the initial draft
  fixed, alternating the order of old and new retry prompts. The old
  instructions accepted 13/28 and explicit proposals 28/28 on the focal
  errors. No other line changed. These are just two distinct error sites.
  One retained a semantic reversal. Do not score these as perfect translations.
* Keep existing validation. The address suggestion is restricted to a
  single dative construction. Other cases can need different cases or
  verb changes. A fresh conditional example required an irregular verb
  change the validator rejected. Avoid broad pronoun substitution.
* Rejected general review and extra nearby dialogue for now. No change to
  the initial prompt. Next verify actual speaker maps, wrapped cues,
  wrong-listener controls and unrelated new titles before expanding proposals.
  Test whether the proposed wording biases confirmation of incorrect hints.

## Previous checkpoint — translation prompt comparisons

At edf4d29, ran [six-title prompt tests](../research/archive/prompts.md#does-a-professional-translator-prompt-help)
on the local 26B profile with an idle queue. 147 first drafts plus 54 listener
controls, all schema responses with complete numbered outputs. See
[the runner](dialogue-benchmark.md#compare-translation-prompts-on-private-scenes).
Kept inputs and individual results out of Git. No settings, service,
subtitle or production prompt changes. No deployment.

Keep the default. A role prefix merits a larger blinded comparison, but
examples, more rules and translating the base prompt did not solve the
duel. Use fixed identities to separate missing listeners from batch
interference. Next inspect missed listener-action patterns and test
constrained edits end to end with wrapped lines and ambiguous subjects.
Do not treat detector hits as successful corrections. Compare against
the existing targeted retry before adding new calls.

## Previous checkpoint — first installation guides

The v2.15.2 release at d9f8be8 passed both workflows. Verified the
multi-architecture image, standalone ZIP and five stable release labels.
The WSL shared GPU memory limitation below remains open.

Documentation only. Start with the root README for manual queueing before
library import, one translation, context, audio and automation. Model setup
covers the tested Gemma profile, Community-1 access and optional Qwen.
Keep the packaged companion README self-contained. AGENTS.md now requires
beginner-friendly instructions and verifiable steps. No change to running
services, model settings or translation defaults.

Validated local guide links and anchors, the example app and llama.cpp
Compose configuration, packaged README and four companion Compose variants
plus the Windows example. Configuration checks only. No new live inference run.

## v2.15.2 release preparation and deployment

Release baseline d6297a8. The operator requested deployment, publication
and roughly five stable GitHub milestones. Keep v2.0.0 (web app), v2.6.0
(monitoring), v2.12.0 (speaker-aware translation), v2.14.1 (companion)
and v2.15.2. Mark the other published releases as prereleases, keeping
v2.15.1 stable until publication succeeds. This changes release labels only.
Keep tags, images, release notes and downloads. No change to future automation.

* 621 Node tests and 29 companion tests passed. Built and tested the ZIP
  with all four Compose files. Updated pinned versions and upgrade guidance.
* Deployed the app on an idle queue, preserving data and Compose settings.
  Confirmed v2.15.2, healthy container, 62 titles, idle queue and both
  companion capabilities. No installed companion or model changes.
* Publication checks completed as recorded above.
  The WSL shared GPU memory limitation below remains open.

## Docker Desktop WSL 2 GPU validated

Baseline f7e8ff4. The operator requested switching Docker Desktop and
testing real container GPU inference. No app or companion runtime changes.
No push, deployment or release. This supersedes the container GPU limitation
in the prior checkpoint for this specific environment.

* Backed up Docker Desktop settings outside Git. The previous Docker VMM
  engine was idle, with one local image and no containers or volumes.
  Settings version 49 ignored the older WslEngineEnabled key. Removed that
  key and changed EngineTypeWindows from docker-vmm to wsl2. The engine
  reported a Microsoft WSL 2 kernel and a separate empty image store. The
  previous image store was left untouched. A disposable GPU container
  verified NVIDIA access before building the packaged companion.
* Used the Linux GPU and speech Compose overrides, Memory saving, private
  loopback port, new test credentials and read-only Windows model mounts.
  Queue idle on preflight. No PolyStrata control. Confirmed device CUDA,
  RTX 5070 Ti, torch 2.10.0+cu128, pyannote.audio 4.2.0, authenticated health,
  token rejection, browser API login, dashboard status and capabilities.
* Tested with the Windows models stopped. A 6.585 s synthetic 16 kHz mono
  FLAC produced one voice turn (0.217–6.342 s) via v1 in about 21 s.
  Qwen3-ASR-1.7B reproduced the spoken sentence in about 30 s including
  weight loading. Sampled CUDA free memory dropped about 4,492 MiB on
  that task. The legacy /diarize request then returned the same turn in
  about 1 s. Both loaded flags were false after every task. Verified
  clean shutdown and recovery of GPU memory. These are functional checks,
  not throughput estimates, a full episode or a standalone Linux GPU test.
* Important follow-up for WSL. While native Windows models were loaded,
  CUDA reported 15,009 MiB free versus 3,432 MiB on the host. In-container
  nvidia-smi also reported limited space. Do not rely solely on CUDA for
  admission. Consider extending the native Windows lower-of-two memory
  guard to WSL with tests. Confirmed nvidia-smi queries by CUDA UUID work
  in this container. Do not assume every Linux install has this utility.
  No concurrent model loading attempted. Prefer native Windows for local
  PolyStrata standby until shared GPU use is addressed.
* Removed the isolated container, network, cache volume, temporary
  credentials, test images and large dependency layer. Docker Desktop
  returned to stopped with WSL 2 saved. User notified that native services
  can restart. Updated the standalone guide with PowerShell setup and the
  Windows Compose path separator. Checked the example, package and links.

## Previous checkpoint — portable setup and Linux validation

Baseline 8ee262f, v2.15.1, released after task 10 (e2234cf). Confirmed
the app deployment, GitHub release, attached companion ZIP and multi-arch
image publication. The following changes are local only. No production
settings, profiles, media, jobs or installed companion files changed.

* Reworked both READMEs, setup, deployment, connection examples and audio
  guides around service roles. Keep hardware measurements separate from
  requirements. The SSH environment sample now uses example values.
  Existing deploy.sh fallbacks remain unchanged for compatibility.
* Added a CPU speech Compose override, packaged it and included it in CI
  Compose validation. It defaults to multilingual Whisper Tiny. The app
  still expects Qwen3-ASR-1.7B unless configured otherwise. Set both speech
  variables in the subtitle app for Whisper. The published v2.15.1 archive
  does not include the new override. Use this checkout pending a release.
* Linux x86-64 Docker Engine with Compose on the test server ran the
  packaged CPU voice service and then CPU speech with the new override.
  Synthetic 16 kHz mono FLAC only. Checked dashboard HTTP, missing-token
  rejection, authenticated readiness, voice grouping, transcription,
  second-container name resolution on a shared network, restart with the
  saved token, repeat transcription and graceful stop. One voice detected.
  Whisper Tiny got most words but misheard a time of day twice. Do not
  extrapolate model quality or full-episode performance from this test.
* Native Python 3.12 in Linux under WSL 2, isolated uv environments, passed
  Community-1 on CPU and CUDA. Memory saving on CUDA then transcribed the
  same clip accurately with Qwen3-ASR-1.7B. Native services stopped cleanly.
  No managed standby test here. Installed services were stopped by the
  user for the GPU trial and the user was notified when free to restart.
* CUDA Docker image with speech built and imported both speech engines
  offline. Docker Desktop's current LinuxKit engine could not start a GPU
  container (missing libnvidia-ml.so.1 at runtime initialization). WSL CUDA
  works separately. No switch of Docker engines or driver changes. Treat
  container GPU execution as unverified. Next validation needs a working
  NVIDIA Container Toolkit host or GPU-enabled Docker Desktop WSL 2 backend.
  Check nvidia-smi inside a container first, then run both real operations.
  The slim image warns about TorchCodec during the build. SoundFile handles
  the supported FLAC input successfully. Avoid adding unused codecs.
* Removed isolated projects, test credentials, downloaded dependency
  environments, model copies and large image layers. Returned Docker
  Desktop to stopped. Checked 29 companion tests, packaged files, four
  Compose variants, dashboard syntax and documentation links. No Node
  runtime changes. No deployment, push or release for this milestone.

## Previous checkpoint — task 10 reliability audit complete locally

The baseline is bd5f85b, **v2.15.0**, published after the previous checkpoint.
Both the Ubuntu test app and Windows companion were updated at that release.
Existing Performance mode was preserved. The older handoffs below are historical.
Task 10 changes remain local. No deployment, push, release, model switch,
production queue action or live configuration change. Work without subagents.

### Audit results

* Reproduced the Chinese script collision in profile deduplication, effective
  track code and audio priority ordering. Keep explicit source scripts distinct
  across save, selection and strict audio matching. Generic Chinese remains
  the wildcard. Existing users must add any discarded choice back. No attempt
  to guess old preferences or change target filename or base-language checks.
  Support explicit script labels, CHS/CHT and common regional tags. The
  source list can include a generic fallback after both specific scripts.
* Track classification now ignores the video title, distinguishes a language
  suffix from a later HI flag, avoids matching ED/OP inside unrelated words
  and streams UTF-8 preview text across chunk boundaries. Retained the existing
  manual override, dialogue weighting, first-track mode, non-dialogue last
  resort, image exclusion and ASS preservation. Avoid new broad content
  filters that might remove short dialogue, captions or readable signs.
* Reviewed context, hints, speech alignment, batching, validation and retries,
  prompt preview, output and language verification. Preserved model defaults.
  Prepared evidence checks cue identity and selected audio before reuse.
  Inspection checks video changes for sidecar sources. Re-translation stops
  when the manual source disappears or becomes a target. File metadata and
  tagged target inventory are compared just before writing, including a
  different-format target arriving during translation. On change re-probe
  and skip the draft. A mismatch repair checks the earlier verification
  signature and cannot use the original bad file as restart completion.
  A concurrent verification change requeues once instead of deduplicating
  against the still-running job. No merging mismatch and replacement jobs.
* Settings review included partial updates, track preference legacy flags,
  target changes, preview, audio and backend configuration. A new target
  withdraws replacement permission and stops running jobs. A new track
  drops stale source overrides. Cancellation and pruning clear temporary
  maps and live rows in history, including restart settlement. Preserve
  refresh requests across interruption. Both Compose templates now forward
  speech model and revision and voice cache revision. Invalid local model
  configuration falls back with a warning. Retain wait or text policy for
  a valid expected revision temporarily missing from the companion.
* Arr sync rejects malformed title lists before pruning and checks connection,
  mapping and webhook changes during a pull. Missing episode details preserve
  known flags. Shared files consider all linked episodes. Reconcile confirmed
  missing files conservatively and keep existing local media. Numeric versus
  string file IDs no longer cause false upgrades. Handle multiple file deletes,
  zero external IDs and stale rename events. See [integration rules](integrations.md#dynamic-queue-reconciliation).
* Rebuilt the [README](../README.md) around four diagrams and linked setup,
  settings and troubleshooting guides. No operator-specific target examples.

### Validation and boundaries

* 621 Node tests passed with no skips, including isolated FFmpeg media,
  mock model services and Arr lifecycle races. 29 Python companion tests
  passed. Checked browser module syntax, README local links and anchors,
  Compose config and the deployment template with synthetic mount paths.
  Headless Chrome on an isolated local app saved and reloaded Traditional
  followed by Simplified as separate entries. No live library or GPU tests.
* Retained bounded group scheduling and restart release protocol. Pending
  409/503 responses deliberately keep waiting to avoid simultaneous loads.
  Unreachable recovery has a bounded escape. Unknown memory stays conservative.
  No physical device, outage or power-loss validation in this audit.
* File checks cannot lock out another writer between final stat and rename.
  Identical metadata may hide changes. Sync is not transactional. A webhook
  can interrupt a partial sync, so use another pull for remaining entries.
  A structurally valid but incomplete upstream title list cannot be reliably
  distinguished from real title deletion. Offline preview cannot predict
  generated hints or failover. No translation quality comparison was run.
* Stop here. For future live validation obtain a fresh request, check service
  activity and queue first, and preserve profiles, media and manual context.
  Keep the earlier benchmark provenance requirements for any quality tests.

## Previous checkpoint — task 9.5 complete locally, pause before task 10

After compact start **task 10 only** using the scope below under
“Deferred until after task 9.5 and compact”. Read AGENTS.md, this handoff,
the related linked guides, recent commits and working tree first. Work
without subagents. No release, push, deployment, installed service upgrade
or profile edits. Latest published version and test deployment remain as
described in earlier checkpoints. Use isolated tests, check service activity
and queue first. Protect existing media, settings and credentials.

### Implemented after a83bade

* See [mode setup and upgrade](../inference-server/README.md#model-memory),
  [protocol and thresholds](inference-server.md#gpu-memory-controls) and
  [queue](queue-and-backends.md#automatic-audio-groups). The Python engine
  can decode audio with voice weights unloaded. Managed Memory saving
  separates Community-1, ASR and the local translator. Voice-only control
  no longer needs ASR. Automatic uses measured peak plus headroom after a
  conservative first run. Performance retains earlier behavior. External
  never controls translation. No control without explicit local profile.
* New managed directories default to Automatic. Existing launches retain
  Performance unless saved or overridden. Save mode in authenticated
  Settings when idle. Startup flags outrank environment and saved mode.
  Companion reports readiness separately from residency. Preserve the
  recovery marker and original endpoint. A separate client can still wake
  a model. No system-wide GPU lock. A lost connection can delay recovery.
* Node uses authenticated health negotiation for grouped voice tasks and
  preserves legacy voice uploads. One through four episodes share a bounded
  group across both stages. Cache hits skip uploads. Before a grouped upload
  persist only a random ID, address hash and job ID. Recover after restart
  using current credentials, even if remaining work is cached. Owner release
  precedes unrelated work. Busy/recovery responses keep waiting. Preserve
  the 150 s escape for unreachable services and warning on address change.
  Companion retains poll timeout, idle expiry and recovery retry.
* No profile tuning. Keep the current 32,768 context and 3,072 MiB reserve.
  For strict separation after a future upgrade choose Memory saving in the
  companion. Existing installed service and Ubuntu app still use old code.

### Checks and findings

* 604 Node and 29 Python tests passed. Coverage includes grouped and legacy
  transport, lost replies, cache hits, fresh work, partial misses, removal,
  priorities, restart cleanup, failed restore, owner checks, unowned standby,
  cancellation, low memory doubles, new voice-only startup and stop.request.
  Isolated Chrome checked saving mode and online/unloaded state plus prior
  queue and inspection controls. UI syntax, all three Compose configurations
  and rebuilt standalone ZIP integrity passed.
* Live tests used isolated synthetic speech, FFmpeg, Node audio clients,
  a separate temporary loopback companion with installed weights and the
  supported local PolyStrata API. Verified idle queue and services first.
  No episodes processed. Existing companion stayed idle but resident.
  Four uncached Memory saving groups across two experiments, then two
  voice-only Automatic cycles. Original profile loaded and idle at end,
  request count unchanged, production queue empty.
* **Windows finding** CUDA reported 15,037 MiB free while the driver showed
  around 4,010 MiB. Rejected CUDA alone on Windows. Query System32
  nvidia-smi by UUID at stage boundaries and take the lower reading. Keep
  Qwen guard at 6 GiB. With the fix, two uncached groups each reserved
  once across two voice and two ASR calls. A cached repeat took 0–1 ms
  per call and no switches. First group voice calls 4.43/1.06 s and Qwen
  1.7B calls 7.21/0.67 s including transport and polling. Restore 9.38
  and 9.21 s. PyTorch peaks 246 MiB voices and 4,508 MiB speech for this
  short clip. Driver free 3,194 MiB before, 12,862 during voice, 8,419
  during ASR, 2,967 then 2,974 after restores. Small runtime overhead
  remained while running. After test process exit 3,287 MiB free against
  3,264 before the last test. Do not extrapolate short clips to episodes.
* Voice-only Automatic selected saving twice, initially unmeasured and
  then below the 3 GiB minimum sharing threshold. Restores 9.18 and 8.68 s.
  Sharing decision at high headroom and small-card limits tested with
  doubles only. No physical small card, Linux GPU, full episode, production
  restart or quality test. During task 10 include stalled releases,
  endpoint changes, unknown memory and interruptions across both services.
  Do not treat the independent client tests as a full live queue run.

## Previous checkpoint — plan task 9.5 before task 10

**Next implementation target: task 9.5 only.** Tasks 5–9 are complete in
8071a0f. This checkpoint adds planning notes only. No new memory modes exist
yet. No installed model, profile, queue, deployment or release changes.
Read the [model control design](inference-service.md#model-control), the
[companion protocol](inference-server.md#speech-groups), [group scheduling](queue-and-backends.md#automatic-audio-groups),
[model setup](model-setup.md) and validation notes below. Check status and
recent commits. Work without subagents. Stop for compact before task 10.

### Task 9.5 — GPU memory management for sequential inference

Goal: let each model use a shared GPU in turn, including voice-only jobs.
Keep the Node app independent of device size and profile details. A card
must still fit each individual model plus runtime, workspace and display
overhead. Do not promise compatibility from nominal VRAM alone. Smaller
speech models, CPU audio and a separate translator remain useful options.

**Verified starting point at 8071a0f**

* `inference-server/server.py` builds Community-1 at startup. The launcher
  currently requires CUDA and an ASR folder for PolyStrata control.
  `engine.py` initializes the decoder together with the voice pipeline.
  `Engine.release()` only clears unused allocator blocks. Live weights stay
  on the device. The dashboard currently infers loaded status from no error.
* `tasks.py` reserves the translator only for transcription. Voice grouping
  can run with Gemma resident. `speech.py` loads on demand and both Qwen
  sizes currently require 6 GiB free on CUDA. Whisper Tiny has a separate
  adapter. Measure peaks before relaxing any threshold.
* `src/core/worker.js` groups up to four episodes and runs voice work, then
  ASR, then translation. This scheduling policy does not determine which
  weights stay resident. `audio-speakers.js` uses legacy /diarize. Only ASR
  supports group ownership today. A single uncached episode can also
  benefit from holding standby across the two audio stages.

**Proposed controls in Inference Server**

| Mode | Intended behavior |
| --- | --- |
| Automatic | Proposed default for new managed setups. Use measured free memory, known stage peaks and a safety margin. Prefer sequential loading when uncertain. Explain the choice. |
| Performance | Keep Community-1 resident. Preserve current managed standby for ASR. Avoid extra reloads when memory allows. |
| Memory saving | Load voice and ASR weights only for their stages. With explicit local control, reserve Gemma before either stage and release audio weights before restoring it. |
| External | Never control the translator. Allow companion-owned audio models to run sequentially on a dedicated device or CPU. |

Preserve existing launch behavior on upgrade. Management requires explicit
local profile configuration regardless of mode. Never infer permission from
a reachable API. Show configured and effective mode, current model residency,
available VRAM, reason for waiting and recovery status. Make mode changes
idle-only, authenticated and persistent. Document Windows and Compose
configuration, precedence, upgrade and rollback. Keep existing CPU and
unmanaged installations working. No process killing or profile rewriting.

**Implementation order**

1. Separate decoding and readiness from model residency. Add idempotent
   load/unload operations for Community-1 and ASR. Drop references, collect
   unused memory and check actual free memory before the next load. Keep
   probes lightweight. Distinguish ready to load, loaded, missing weights,
   insufficient memory and recovery pending. Test these states with doubles.
2. Implement explicit memory saving first. Extend the existing
   `standby.py` ownership and recovery marker to voice work, including
   voice-only startup without ASR. Check busy state, exact profile, server
   identity and external wakeups. Never wake a translator already idle in
   standby. Always release owned audio before restoring a previously loaded
   translator. On restore failure retain the marker, show the problem and
   retry safely. Preserve the existing timeout and shutdown paths.
3. Coordinate the bounded group across both stages. Negotiate a new
   capability before extending group ownership to voice requests. Existing
   companions and legacy callers must continue to work. Keep credentials
   private. Check caches before reserving anything. All hits mean zero
   switches. For misses, reserve once, run required voice jobs, free voices,
   run required recognition jobs, free ASR and confirm restoration before
   any LLM work. Skip absent stages. End the group before other work even
   if the next stage is cached, cancelled or pruned. Keep owner checks,
   idempotent release, lost-response handling and idle expiry. Do not hold
   standby while waiting indefinitely for another episode or service.
4. Add Automatic and Performance decisions and dashboard controls. Recheck
   free memory at stage boundaries. Do not assume one idle reading is a
   reliable peak. Bound any retry after allocation failure. Preserve the
   configured wait or text fallback policy and avoid repeated unload loops.
   Report stage changes and elapsed time without flooding History.
5. Update setup, API, queue, recovery, package and handoff docs. Commit
   locally after tests. Keep task 10 separate.

**Validation and decision criteria**

* Test one and several episodes, voice only, speech only, both, all hit,
  partial hit, fresh analysis, retries, priorities and mid-group removal.
  Verify call order and switch counts. Simulate low VRAM, failed loads,
  busy or externally awakened Gemma, mismatched identity, cancellation,
  dropped connections, lost release response, restart and shutdown.
  Confirm no unowned restoration and no early translation during recovery.
* Run Node and companion suites, browser checks, ZIP integrity and Compose
  validation. Before live testing check the queue and both services. Use
  isolated synthetic inputs, cache, port and configuration. Preserve all
  profiles, subtitles and credentials. Avoid interrupting other clients.
  Verify actual GPU peaks and return to baseline across repeated cycles,
  cold/warm times, standby count, cache hits and translation readiness.
  Label mocked low-memory cases separately from physical hardware checks.
* Keep the current Gemma profile unchanged. The larger old context has no
  demonstrated speed benefit. Only on a separate request compare a smaller
  reserve at fixed 32,768 context in an isolated profile after sequential
  recovery works. Compare throughput, GPU expert count and peak memory
  across the complete workflow. See the measurements below.

## Previous checkpoint — tasks 5–9 complete locally

Based on 37ecd6c. Read this handoff and the linked guides first. Inspect Git
status and recent commits. No push, release, deployment, service replacement,
live queue changes or edits to installed profiles. The previous Ubuntu
deployment checkpoint still applies. Work without subagents. Preserve user
settings, installed models, manual context, relationships and existing sidecars.
Keep media, credentials and operator language preferences out of Git.

### Completed and tested

5. [Re-translate](audio-analysis.md#inspect-an-episode) already reused compatible
   results. The new dialog offers reuse, fresh analysis or cancel when audio
   is enabled. A fresh manual replacement persists `refreshAudio`, rejects
   another active translation and bypasses both enabled cache reads. Each
   successful step stores its result normally. No pre-emptive deletion.
   Cancel before queueing does nothing. Existing .bak handling is unchanged.
6. [Live queue](queue-and-backends.md) distinguishes labels, voice matching,
   recognition and dialogue mapping. Provisional match counts, current lines,
   available speaker/listener, speech evidence, retries, completed batches
   and output checks appear as available. No streaming of partial model tokens.
   Avoid per-batch History events. First full run exposed a missing backend
   name at final verification. Fixed and retested failover and the full suite.
7. The episode inspector shows only compatible cached cues, anonymous voice
   IDs, subtitle timings, source and speech. Search spans all returned cues.
   Character guesses are temporary. Session-only routes reuse serialized
   subtitle reads, current media identity, cue windows, model, revision,
   vocabulary, expiry and integrity checks. No new transcript history.
8. [First translation request](translation-pipeline.md#preview-the-first-translation-request)
   uses the first enabled backend, real batching, profile, context and cached
   speech. The isolated client stops at the transport boundary, uses an
   allowlist, and the pipeline independently guards writes. No probes, language
   confirmation or new speaker inference. Runtime fallback and new evidence
   can change messages. Mock integration matched the actual initial request
   for the cached speech fixture. Custom prompt and secret omission tested.
9. [Model switching](model-setup.md#change-the-speech-model) adds multilingual
   Whisper Tiny via local Transformers safetensors. The adapter supports 29
   shared codes (excludes Cantonese), no vocabulary hints. Original Qwen
   choices remain. Dashboard shows revision, languages and hints. Change
   folder and matching app model/revision while idle, restart both. No
   hot swapping during jobs. Explicit identity protects offline cache reuse.
   New Linux Compose mount variable `ASR_MODEL_DIR` defaults to the old path.

### Validation and findings

* All 600 Node tests and 23 companion tests passed. Browser module syntax,
  standalone ZIP integrity, HF download dry-run and Compose mount resolution
  checked. Isolated Chrome checked queue stage, analysis results, request
  redaction, cancel/reuse/fresh, audio settings and companion Models using
  fixtures. No live Linux CUDA run or full episode quality comparison.
* Checked idle Ubuntu queue and local backend before tests. Downloaded
  Whisper Tiny and Qwen3-ASR-0.6B separately under the Windows temporary
  directory (`st-asr-whisper-tiny`, `st-asr-qwen-small`). Used the installed
  environment read-only, a separate loopback companion, real Community-1
  CPU engine, FFmpeg, Node transcribe and isolated cache. Limited free RAM
  motivated using the smaller Qwen for CPU. No PolyStrata control in this test.
* On synthetic English speech the system default voice gave poor Whisper
  text. Selecting an English voice gave exact words on GPU (6.03 s) and CPU.
  In one isolated CPU session loaded Whisper (712 ms), unloaded and switched
  to Qwen small (4,133 ms), then selected Whisper again (2 ms cache hit).
  Both uncached calls matched the spoken words. These are single clip timings
  with different warm-up costs. No speed or quality ranking. This exercised
  service adapters and model-specific caching, not the production restart
  procedure or real shared-GPU restoration. Keep the default model.
* Profile question checked against launcher, installed tasks code, startup
  logs and backup. Managed standby surrounds speech recognition only.
  Community-1 remains resident and can group voices with Gemma loaded.
  Current 32,768 context and 3,072 MiB reserve left about 4,240 MiB free
  in one idle snapshot. Latest load logged 2,306 of 3,840 routed experts
  on GPU. Earlier matched comparison recorded 2,366 in both configurations.
  The old 131,072 context without explicit reserve has no demonstrated speed
  advantage. Keep current settings. Only if requested, try a separate profile
  at fixed 32,768 with a slightly smaller reserve, measuring uncached voice
  peak, ASR recovery, experts, throughput and stability before any rollout.

### Deferred until after task 9.5 and compact — task 10 only

After compact, review the translation pipeline, settings combinations and
Arr lifecycle for reliability. Cover monitor changes, manual jobs, replacements,
deletion, target arrivals, retries, cancellation, restart, grouping and recovery.
Include refresh flags after interruptions, preview vs runtime differences,
model revision mismatches and stale cache risks. Add regression tests, fix
confirmed issues, update docs and commit locally. Check service/queue activity
before any live tests. Use isolated fixtures. For reference comparisons verify
both translation history and actual subtitle origins. No deployment or publishing
without a fresh request.

## Previous checkpoint — history and audio tasks 1–4 complete locally

Pause for compact. No deployment, push, release, model installation, episode
rerun or live settings change. The deployment checkpoint below still applies.
Read this handoff and the linked guides first. Work without subagents. Check
Git status and recent commits. Preserve user edits, models and media. Before
any live test check queue and services, use isolated fixtures, verify origin
against history and actual streams for reference comparisons, and keep private
data and target-language preferences out of public files.

* **History** now merges retained events and completed jobs by time in one
  scrolling table. Default All history includes warnings and errors. Server
  search still covers 100 saved events and 200 jobs before pagination. The UI
  takes the newest N of both prefixes with distinct row IDs. No API migration.
  Successful per-batch progress noise stays suppressed.
* **Speech** uses tagged audio across Qwen's 30 languages. Checked the
  [model card](https://huggingface.co/Qwen/Qwen3-ASR-1.7B) and installed
  runtime language list. The caller and companion had hardcoded Japanese.
  Keep the persisted `japaneseSpeech` key and Japanese prompt field for
  compatibility. Other languages use `transcript` and `speechLanguage`.
  Only Japanese currently receives vocabulary hints. Default selection is
  first supported tagged audio, default stream first. Opt-in
  `preferMatchingAudio` prefers a pair allowed by the source profile.
  Keep manual choices, existing voice preferences and mismatch handling.
  Review [selection](audio-analysis.md#speech-for-translation) and
  [protocol](inference-server.md#speech-recognition). Update both apps
  before testing other languages live. Older companions advertise one language.
  Rescan old files with missing language tags after upgrading.
* **Invalid audio** was a timing boundary, not a malformed FLAC. The reported
  S01E11 ended at 1,419,968 ms but the final window ended at 1,420,000.
  The companion previously rejected the entire request before model loading.
  Re-extracted the real audio temporarily on Ubuntu and exercised the new
  STREAMINFO bounds logic. All 623 windows remained, exactly one changed,
  zero overruns. The app restores original times for validation of saved
  results and cache reuse. The companion independently bounds clips. Cues
  starting past EOF use text. Permanent input errors and unsupported languages
  fall back without retry loops. No live transcription or translation was run.
* **Replacements** already missed the disk cache on filesystem identity
  changes. Same-path Arr ID changes now invalidate both audio results,
  subtitle extraction and previews, including when API sync beats the webhook.
  A Download listing its replacement path in deletedFiles cannot remove the
  new entry. Tested unchanged timestamps and duplicate notifications.
  If all identity attributes including Arr ID are preserved, clear the cache
  manually. See [integrations](integrations.md) and [cache](audio-analysis.md#saved-voice-timings).
* **Validation** passed 598 Node and 22 companion tests, standalone ZIP
  build and isolated headless Chrome checks for ordering, warnings, errors,
  scrolling through 42 mixed entries, search and default/save of pairing.
  Model calls in automated tests used doubles. Multilingual GPU quality
  remains unverified. No weights or private clips belong in Git.

### Original scope — tasks 5–9 (completed above)

5. Re-translate currently reuses compatible caches. Offer reuse vs fresh
   analysis when safe. Preserve backups, cancellation, queue exclusions
   and unrelated episodes. Avoid silently clearing anything on cancel.
6. Show accurate live queue stages and available outputs. Keep per-batch
   progress out of retained history.
7. Let authenticated users inspect per-episode analysis. Validate cache
   identity and avoid exposing stale/private evidence in logs.
8. Preview the initial translation request with actual settings. Redact
   credentials and avoid sending a request or altering queue state.
9. Extend model selection and actually test downloading and switching a
   second speech model separately. The current loader recognizes Qwen3-ASR
   1.7B and 0.6B. Other families need adapters. Keep capability languages,
   cache separation, group release and standby restoration correct. Document
   tested steps and preserve installed profiles. Check [model setup](model-setup.md).

Stop after 9 for compact. Task 10 is a separate reliability review of the
translation pipeline, settings interactions and Arr lifecycle. No publishing
or deployment without a new request.

## Previous checkpoint — deployed on Ubuntu, publication paused

The user stopped release preparation and requested a handoff. Do not push,
tag, publish or redeploy without a fresh request. The latest published
version is v2.14.1 (9d09862). No v2.14.2 tag was created. Version and
changelog edits were reverted. Local main contains the episode benchmark
(9538d10), scene and settings controls (7e6eddd), runtime changes (33a71d0)
and these notes. The installed Windows companion and models are unchanged.

* Ubuntu runs 33a71d0 from deploy.sh, still labelled 2.14.1. Backed up
  data before restarting. Verified both changed runtime file hashes,
  health, FFmpeg, FFprobe, 62 titles and an empty queue at deployment.
  No episode was requeued. Recheck service and queue state before live work.
* Latest local validation passed all 595 Node and 21 companion tests.
  The rebuilt standalone ZIP passed integrity checks and matched the
  previous package. No publication workflow was triggered.
* Read the [live findings](scene-evaluation.md#surrounding-dialogue-implementation)
  and [replay procedure](dialogue-benchmark.md#scene-evidence-controls).
  Keep temperature 1 and eight lines for now. If continuing quality work,
  start with the reversed final retort and inconsistent references below.
  Compare against the deployed build on isolated clips, verify retained
  history and embedded stream origins first, and keep private data out of Git.
  Transcript-first translation and training remain deferred.

## Previous checkpoint — surrounding dialogue implemented locally

Starting from 7e6eddd, added [bounded source cues](translation-pipeline.md#surrounding-dialogue)
and automatic retries for leaked fields and likely shifts. Read the
[live findings and limitations](scene-evaluation.md#surrounding-dialogue-implementation).
No generated notes or new settings. Existing model and batch defaults remain.
Seven new synthetic tests cover field leakage, scene limits, mixed voices,
overflow, split boundaries and movement within versus between cues. All
595 Node tests passed. Ubuntu queue and model idle after isolated trials.
No deployment, push, saved settings or media changes.

Next investigate subject/object reversal in short replies and inconsistent
third-person references. Neither a full transcript nor correct speaker IDs
guarantee those roles. Avoid broad rewrites. Keep transcript-first work
deferred until requested. Prior handoffs below record benchmark controls.

## Resume here — scene and settings experiments

After 9538d10, tested only. See [findings and exclusions](scene-evaluation.md#scene-evidence-and-temperature)
and [controls](dialogue-benchmark.md#scene-evidence-controls). 588 Node tests
passed. Saved temperature 1 and eight-line limit unchanged. Queue empty,
model loaded and idle. No deployment or release. No private inputs in Git.

Temperature alone did not explain agreement errors or omissions. Do not
change defaults from these small samples. Direct scene dialogue was more
promising than generated notes. Keep optional transcript-first translation
deferred. If asked to implement fixes, reproduce JSON field leakage inside
a returned string and silent cue shifts with synthetic fixtures first.
Check wrapped clauses crossing an ID even when the response count passes.
Then compare bounded neighbouring cues against direct scene dialogue on
unseen material with and without speaker labels. Keep notes separate from
saved cast and address rules. No automatic note injection recommended.

## Resume here — continuous audio context pilot

After the successful v2.14.1 release (9d09862, Ubuntu healthy), tested
episode notes separately. Read [results](scene-evaluation.md#continuous-audio-context)
and [replay](dialogue-benchmark.md#full-audio-as-episode-context) before
continuing. Only benchmark helpers, tests and notes changed. 584 Node tests
passed. The queue was empty afterwards and the original model loaded and idle.
No production defaults, profiles, saved subtitles or installed services changed.
Keep this work local pending a separate request.

* Full-track ASR worked twice. Raw episode summaries invented details.
  Repeating local evidence and including labelled dialogue helped one
  distinction, also recoverable with existing cue transcripts. Replaying
  a saved note tests translation variance, not summary reliability.
* Next quality experiment should isolate labelled dialogue alone, local
  audio evidence and episode-wide evidence with the same scene input.
  Regenerate notes independently, include unseen scenes, score omissions
  and wrong subjects even if IDs match. Avoid inferred notes in mapping
  until they beat the existing listener check. Retain the earlier explicit
  agreement test before considering training.
* User deferred a separate transcript-first translation mode. Currently
  eligible cues prioritize speech but subtitle timing, segmentation and
  fallback still govern output. Later investigate independent utterance
  boundaries, overlap deduplication, turn alignment, optional supporting
  subtitles, and safe timing reconstruction. Do not treat overlapping ASR
  intervals as dialogue cues. No transcript-first mode was implemented.

## Release checkpoint v2.14.1

The v2.14.0 tag failed Linux CI before publication. FFmpeg shifted the
AAC fixture by 20 ms. Use PCM for the speech timing test to retain strict
window and subtitle timestamp checks. No runtime timing logic changed.
The user authorized Ubuntu deployment, push and release after Phase 3.
This release includes the quality changes through cf6cdc5 and packages
Inference Server separately. Local validation passed 579 app tests and
21 companion tests. No model switch, training or Windows profile changes.
Check the [release](https://github.com/Nreel/subtitle-translatarr/releases/tag/v2.14.1)
and running version for publication and deployment status. The conditional
Phase 4 recommendation below still applies.

## Resume here — translation quality Phase 3 complete

Based on 100a244. Work without subagents. Commit locally without coauthor
trailers. No push, deployment, release, installed profile edits or queue
changes. Keep preferences, actual dialogue, media paths, keys and generated
outputs private. Read [results](scene-evaluation.md#specialist-model-comparison),
[replay](dialogue-benchmark.md#native-specialist-replay), all previous
checkpoints, translation pipeline, model setup, audio and inference notes.

* Verified the GGUF revision and SHA-256. Separate 5,126,307,008-byte file
  and matching card retained in the private translation models directory
  under `phase3-e4b`. No model in Git. The installed PolyStrata native
  engine rejected the file with missing `gemma4.expert_count`. Its
  [documented Gemma profile](https://github.com/simplexai-labs/PolyStrata)
  is a mixture of experts. Do not repurpose the larger profile, expert
  pack, draft or tokenizer. Used a temporary loopback llama.cpp server.
  Verified template roles, special tokens and GPU loading. The default
  template added a thinking token, so repeated with reasoning disabled.
* Checked history and embedded tracks again. Compared four scenes, including
  two unseen windows, 38 cues, two identity conditions and two passes each.
  Read the full evaluation for counts, methodological limits and omissions.
  The duel map changed from seven to nine correct pairs out of twelve in a
  fresh run. A single favourable map cannot validate mapping accuracy.
  The app used system mode, so the configured history length did not add a
  rolling window. The specialist used its own paired prior cues. No shared
  generated translations. Matched isolated tests used no history.
* Keep the current 26B workflow. The specialist saved roughly a quarter
  of warm elapsed time and used much less device memory. Both passed the
  three regression checks. The existing retry repaired a recurrent raw
  duel error four times. The specialist still lost rank, idiom and listener
  agreement. Making the listener rule explicit helped when identities were
  right. The automatic reversal survived. A second pass without history
  recovered an idiom but got two other listeners wrong. Reject global
  history removal, blind voting, automatic replacement and verifier use.
  No production changes. No training, adaptation or rollout.
* 579 Node tests passed, zero skipped. Replayed the new offline helper on
  the live specialist with both identity conditions. Temporary listener
  closed, original model restored after all four standby cycles and verified
  loaded and idle, Ubuntu queue empty. Installed app and companion unchanged.

**Next, conditional Phase 4 only.** Research feasibility before deciding
whether to train. First separate source ambiguity, mapping error and
translation error. The clearest remaining candidates are recurring errors
with correct identities that survive retries. Check on a larger held-out
set across titles before accepting the cost of adaptation. Compare an
explicit listener rule and approved terminology as cheaper controls.
Investigate lawful data sources, human correction, split by series,
leakage, hardware and memory budgets, base checkpoint and tokenizer,
adapter support, merge and quantization, runtime compatibility, evaluation
and rollback. Do not train, publish, deploy or replace any model without
a separate decision. If evidence remains weak, recommend deferral.

## Previous checkpoint — translation quality Phase 2 complete

Based on b4fc1ee. Work without subagents. Stop after each phase, commit
locally without coauthor trailers, update this handoff and provide a compact
continuation prompt. No deployment, push, release, installed profile edits
or production queue changes. Keep target preferences, private media,
credentials, local paths and actual subtitle content out of public docs.
Read [the evaluation](scene-evaluation.md#episode-cast-and-dialogue-mapping),
[test procedure](dialogue-benchmark.md#episode-identity-checks),
[episode cast](translation-pipeline.md#episode-cast-matching), audio analysis,
model setup, inference server and the earlier checkpoints before resuming.

* Traced the loss from provider metadata to sampled context to saved cards.
  The season summary had a count, no alternate names. Normal production
  already normalizes the profile before hashing. The earlier missing map
  due to optional fields was a harness error. The worker now rebuilds an
  ephemeral cast from the whole track before mapping and translation, and
  passes the identical cast to the key check. Changing listener focus also
  invalidates a queued map. No migration or additional service.
* New context generation retains a bounded private provider index. Existing
  generated profiles can benefit from same-title evidence immediately.
  Do not regenerate user profiles just to obtain the index. Manual saves
  preserve the index for recognized names only. Enrichment never replaces
  character fields or directional rules. Explicit regeneration remains a
  replacement. Reviewed [TVmaze guest cast](https://www.tvmaze.com/api#episode-guest-cast)
  and [TMDB episode credits](https://developer.themoviedb.org/reference/tv-episode-credits).
  Both require episode matching and additional lookups. Used guest names
  already present in TMDB season responses and retained aliases from the
  configured providers. No new credentials, fan-out or external title queries.
* Temporary episode candidates can recover missing people, including the
  two combatants. Role clues are weaker than exact labels. A role change
  between seasons, a generic title, a gap during action or a name shared
  by people outside the known cast can still mislead the model. Reject
  ambiguous aliases, disputed voice propagation and self-address reversals.
  Keep unknown possible. Avoid promoting repeated bracket labels to cast
  members. In anonymous windows without any usable anchors the existing
  general mapper can still guess. See the evaluation for rejected prompts,
  coverage, contradictory assignments and per-scene results.
* Isolated live tests used verified embedded streams after retained history
  checks. Compared clips, full 255-unit speaker mapping and focused translations.
  The final full map recovered seven of twelve annotated duel pairs, missed
  three and reversed two. One Phase 1 retry fixed the focal agreement. A
  different decision verb remained wrong despite a correct pair. Other
  scenes often abstained. S03E12 preserved the three regression checks with
  and without speech. Discomfort still became dislike with speech. No overall
  accuracy claim. Numeric voice IDs switched dominant characters between two
  episodes. No persistent voice enrollment. Future work needs verified
  anchors and held-out voice tests. Do not reuse cached IDs across media.
* 577 Node tests passed, none skipped. New worker handoff integration and
  metadata tests used local fixtures. No companion code change. The private
  scripts used scratch directories and existing caches. Queue empty and
  Gemma loaded with no active or waiting requests afterwards. No installed
  service, configuration, subtitle or live queue changes.

**Next, Phase 3 only.** Research and benchmark
[Translate Gemma 4 Sub E4B](https://huggingface.co/17slever17/translate-gemma-4-sub-e4b-GGUF)
against the existing 26B profile. Verify the current upstream model card,
native single-segment template, tokenizer and inference compatibility first.
Do not force the application's batched JSON prompt onto the specialist.
Check service status, queue, retained translation history and actual embedded
streams again. Exclude previous outputs and unverified references. Use unseen
scenes, the duel and S03E12. Freeze source, timing, cast, direction and prior
context where supported. Compare known-correct identities separately from
automatic maps. Repeat trials and inspect actual replies. Record agreement,
register, meaning, naturalness, omissions, cold and warm speed and peak VRAM.
Assess primary, secondary and verification roles. Preserve installed models
and settings. Phase 4 remains conditional, with feasibility research before
any training.

## Previous checkpoint — translation quality Phase 1 complete

This is a new four-phase sequence after the audio work. Work without
subagents. Stop after each phase, commit locally without coauthor trailers,
and give the next prompt for compaction. No push, deployment, release,
changes to installed profiles or live queue writes unless requested.
Keep the operator's target language and private media out of documentation.

**Phase 1, based on dacb635.** Read the [observations](scene-evaluation.md#isolated-listener-retries),
[reproduction notes](dialogue-benchmark.md#isolated-agreement-retries) and
[validation contract](translation-pipeline.md#9-glossary-validation-and-retry).
The existing pipeline already isolated address and agreement conflicts.
The missing case was a past action inside a second-person clause. Extended
the existing target-specific validator and retry path. No new model, setting,
sampling change or broad review pass. Ordinary batches keep their prompt.

* New checks require English source evidence, a known pair, supported
  action and clear grammatical subject. One bounded confirmation request
  retains the brief, glossary, line hints and relationship. Accept only
  the expected inflections. Reuse the existing warning, progress, billing,
  cancellation and outage handling. Skip uncertain turns. Thoughts may
  still need first-person agreement. Recognition of quotes, groups and
  thoughts is heuristic. Styling can be lost in parsing.
* Live isolated Ubuntu scratch runs with local modules and idle Gemma.
  Checked retained history and embedded stream provenance first. No sidecar
  used as a reference. Six direct probes in the supplied-pair duel control
  reproduced the batch reversal twice. Fresh individual translations also
  changed phrasing. Chose constrained confirmation instead. Normalize the
  profile before hashing the map and inspect actual request hints.
* Seven pipeline conditions across five titles returned 112 display lines,
  including repeated material. One new retry corrected two linked verbs in
  the supplied-pair control. Original cast failed. S03E12 with and without
  speech preserved gender and both directions of address. Speech still
  distorted discomfort. The three fresh clips had no identified pairs.
  Do not treat those as evidence of correction precision.
* Refined just the new retry instruction after injected synthetic errors
  produced unnecessary rewrites. Exact fixes improved from four to six of
  six. Final code repeated six of six and corrected a different draft of
  the duel with a single finite verb. Full Node suite passed 569/569.
  No full-episode rerun. Temporary jobs removed, queue empty, Gemma idle.
  No server or library changes. This is a narrow improvement, not an
  estimate of general fluency or overall accuracy.

**Next, Phase 2 only.** Audit cast completeness and the path from
provider data through context normalization to speaker and listener IDs.
Separate absent cast, aliases, speaker errors, listener gaps and invalidated
maps. Begin with the missing duel pair and the three fresh scenes above.
Check provider capabilities before adding dependencies. Test episode-specific
discovery and whether cross-episode voice evidence can safely improve
coverage. Keep unknown as an outcome. Never force a closest match or
overwrite manual context and directional rules. Measure false attributions
alongside recovered pairs. Include unseen scenes and S03E12 regression.
Check actual service status, queue, history and embedded tracks again.

Later, Phase 3 compares [Translate Gemma 4 Sub E4B](https://huggingface.co/17slever17/translate-gemma-4-sub-e4b-GGUF)
using its documented native prompt with the current 26B model. Compare
quality, omissions, time, memory and possible verification use. Phase 4
is conditional on remaining gaps. Assess a translation LoRA before training.

## Earlier checkpoint — read-only dialogue and cast controls complete

Work without subagents. Keep the operator's target language out of docs
and examples. [Results](scene-evaluation.md#read-only-dialogue-and-cast-controls)
and [benchmark](dialogue-benchmark.md#complete-dialogue-as-read-only-context).
567 Node tests passed. No deployment, settings change, push or release.

Next if requested, test isolated retries for likely agreement conflicts at
speaker changes with reliable listener evidence. Compare the same cast map
in full batches and isolated turns. Include negative controls for quotations,
groups, missing subjects and ambiguous listeners. Avoid treating a changed
draft as a correction without checking meaning and register. Keep production
defaults. An alternative to benchmark separately is Translate Gemma 4 Sub
E4B using its documented single-segment format. No alternative installed.

## Earlier checkpoint — controlled cue comparison complete

Work without subagents. Keep public documentation and examples independent
of the operator's target language. See [results](scene-evaluation.md#controlled-cue-comparison)
and the [benchmark](dialogue-benchmark.md#complete-cues-with-stable-ids).
The local experiment ran against idle Gemma and isolated Ubuntu excerpts.
All 566 Node tests passed. No deployment, library writes, changes to settings
or release. The queue was empty afterwards. No change to translation defaults.

Next experiment if requested: provide the whole utterance as context while
keeping one output per original line. Compare with the same frozen maps and
include fresh clips. Check history and actual embedded streams before using
any source. Exclude previous app outputs and unverified sidecars. Keep S03E12
as a regression case only. Investigate missing cast entries and listener
coverage separately. Never count a fallback as a successful new draft.

## Previous plan after c2afae4

Work without subagents. Read the session results below and the
[plain dialogue trial](scene-evaluation.md#plain-dialogue-versus-numbered-lines)
first. The operator agreed to test **complete dialogue cues with speaker
labels and stable subtitle IDs** next. This is an experiment. No release.

1. Add a reversible comparison to the local benchmark. Hold the source,
   speaker and listener map, brief, sampling, scene boundaries and batch
   membership fixed. Compare current numbered fragments, whole-cue JSON
   and labelled plain dialogue. Use the same model and repeat runs.
2. Join display wraps within one speaker's timed cue only. Keep stable
   IDs outside model-generated text, preserve distinct turns, thoughts,
   speaker and listener hints, directed address, tags and timing. Reject
   missing, duplicate or reordered results. Fall back to current translation
   when alignment or reflow is uncertain. Avoid paragraph-based sidecars.
3. Start with the two Apothecary scenes and the four additional titles
   below. Compare English alone first, then cached Japanese speech with
   identical timing. Score agreement, pronouns, address, subtext, naturalness,
   missing meaning and formatting. Review failures manually. Keep media,
   reference text, credentials and generated subtitles out of Git.
4. Update this handoff with results before changing any defaults. Check
   the actual queue and services before live work. On exit the queue was
   empty, Gemma loaded and idle, scratch folders removed. No automatic
   retranslation or deployment requested.

The main-branch push includes recovery (4d395a2), wrapped speech (a88d84b),
the icon (68c4f69), dialogue quality (c2afae4) and this handoff. No tags.
Ubuntu still runs the earlier 4f4519f build. Only the icon update was
installed on the Windows companion. The earlier deployment and milestone
notes below describe their respective points in time.

## Dialogue quality after a88d84b

Work without subagents. Read [the broader tests](scene-evaluation.md#dialogue-checks-across-titles)
and [plain dialogue trial](scene-evaluation.md#plain-dialogue-versus-numbered-lines).
No Ubuntu deployment or release during these tests.
The Inference Server icon is committed separately in 68c4f69. Backed up the
installed index and server files, updated just the icon and its route on
Windows and restarted the idle service. Verified SVG delivery and a request
from headless Chrome. The installed task scheduler still predates 4d395a2.

* Translation from English to a supported target now has a narrow direct past-verb check for labelled
  speakers, conservative named listener recovery with saved rules, inline
  listener name hints, scene-local repeated terms and a recent address
  reminder for anonymous exchanges. Text-only batches now keep cues together
  and can move a cue at a continuation or a lone final line. See the
  [pipeline](translation-pipeline.md#dialogue-boundaries-and-forms-of-address).
* Isolated full episodes via the translation pipeline on Ubuntu, cached
  speech and saved System settings (temperature 1, reasoning off), no voice
  clustering in these trials. S03E11 returned 354 units and S03E12 370
  with no pipeline warnings. The first full S03E11 pass changed second
  person to third after correctly using masculine agreement. Subsequent
  prompt, listener name, batching and register edits were tested on clips,
  not full episodes. Last focused runs returned 18/18 and 21/21 lines,
  masculine first person, second person in the interrupted response and
  both saved directions of address. S03E12 still overstated dislike and
  had redundant wording. Do not treat lack of warnings as quality proof.
* 563 Node and 21 Python tests passed. Verified the 20-entry companion ZIP
  against source. Scratch copies only. No library or persisted settings
  changes. Additional short tests on Andor, Erased, Violet Evergarden and
  Fate/Zero exposed coverage gaps. Check cast completeness and test a
  reversible whole-cue translation experiment next. Keep production defaults.

## Wrapped subtitle validation

Work without subagents. The last pushed checkpoint was 4f4519f. Recovery
work is in local commit 4d395a2. This trial used a private Ubuntu process
with the working Node modules and the installed Windows companion. No
deployment, settings change, push, release or library replacement.

* An isolated Worker.pump queue used copies of the two full Japanese audio
  and English ASS tracks, without the video. Synthetic track IDs were invalid
  after preflight rescanned the copies, so that attempt tested only audio.
  The second run used actual scanner IDs. Both completed voice analysis
  by 40 seconds and speech by 249 seconds, with one group release returning
  HTTP 200 at 260 seconds. Gemma was back before the first speaker pass.
  Both translations finished in 440 seconds total. S03E11 yielded 252 cues
  with one unresolved agreement warning (line 113, Rikuson). Temporary
  files removed. The live worker ran before final batching cleanup and
  monitoring refinements. The final code was tested on the focused scene.
* Live crash recovery passed separately. An isolated controller reserved
  the real Gemma profile and exited abruptly with its restore marker intact.
  A fresh manager with the updated task scheduler and a dummy audio engine
  restored the profile in 11.5 seconds and cleared the marker. The installed
  companion was never interrupted. This did not simulate a PC power loss.
* Wrapped speech now travels once per complete cue. Partial retries use
  subtitle evidence alone. See [request shape](translation-pipeline.md#speaker-and-listener-hints).
  Verified 556 Node tests and 20 companion tests. Ran Compose validation
  for CPU, GPU and GPU plus ASR and the isolated Linux console smoke from
  the rebuilt ZIP. Ubuntu lacks an NVIDIA runtime. Docker Desktop was offline.
* S03E12 retained all 271 cues and 370 units. The three specific repetition
  errors from the earlier run did not recur. Remaining issues include an
  unnecessary adverb in the first question, inconsistent rendering of the
  repeated ambiguous term, and a name inflection error. The reference
  uses a courtship interpretation. Avoid treating the reference as ground truth.
  See [the controlled comparison](scene-evaluation.md#wrapped-dialogue-follow-up).
  Next, evaluate sense consistency and redundant phrasing across more scenes.
  Check the S03E11 warning before making any automatic corrections. The
  installed Windows service was started with Start GPU.cmd and left running.
  At final check Gemma was loaded and idle. No live retranslation was queued.
* Separate finding outside wrapped dialogue: one single-line animated Title
  cue around 6.4 s changes from transparent to visible mid-line. The existing
  ASS serializer intentionally drops inline styles, including that visibility
  change. Investigate layered title rendering separately before changing it.

## Recovery validation after 4f4519f

The previous checkpoint was pushed on main without a release. Work without
subagents. This follow-up is local. The installed services still use 4f4519f.

* Group release now validates the response and registers cleanup before upload.
  A failed release has a bounded retry window and a changed endpoint can move
  on. Watch for unconfirmed recovery in history. The companion holds its
  inference slot during restoration but leaves dashboard progress accessible.
* 552 Node and 20 Python tests passed. Tested failed release, changed URL,
  retry and expiry, offline model/revision/window/hint identity, concurrent
  recovery and abrupt subprocess exit with a simulated PolyStrata API.
  See the later controller crash trial above. Linux NVIDIA execution remains unverified.
* Reconciled setup, configuration, queue, benchmark and API docs. Rebuilt
  the ZIP, compared all 19 entries to source and checked local Markdown links.
  No installed files replaced. See the newer live trial above.

## Previous checkpoint — post-benchmark, phases 9–13

Stopped at the operator's usage limit. This historical section describes the original open work. Local work based on e783e97. No push or release. Work without subagents.
Read [model setup](model-setup.md), [companion README](../inference-server/README.md),
[benchmark](dialogue-benchmark.md) and [scene evaluation](scene-evaluation.md).

* **9. Installed.** Windows companion in the Inference Server folder beside
  the old pyannote-audio installation. Old service stopped by operator. Old
  folder intact, launcher backup in previous. New environment Python 3.12,
  torch 2.10 cu128, Qwen 1.7B in speech, reuses old Community-1 model and
  service token. Windows Start GPU.cmd and Stop.cmd, README.txt, README.md
  and model-setup.md installed. Runs hidden on the existing LAN address
  port 5761. Use admin.token locally. No auto-start installed. Do not run
  both launchers. Ubuntu authenticated successfully. Qwen 0.6B separate
  CPU trial in user temp subtitle-asr-small-test returned text on 2/2
  windows. No quality comparison. Main service stays on 1.7B. See model
  setup for paired AUDIO_SPEECH_MODEL / AUDIO_SPEECH_REVISION overrides.
  Other engines require an adapter. Japanese only.
* **10. Implemented opt-in PolyStrata standby** on loopback 8780 via the
  existing API. Persistent restore marker, busy checks, idle group expiry,
  task polling heartbeat, shutdown and recovery. Real cancellation during
  Qwen loading restored Gemma in 17 s total. Two short grouped tasks ran
  in 12 s and 1 s with one load. Ubuntu deployment interrupted the disposable
  client during release so the DELETE response was not observed. Windows
  logged group release and Gemma was verified loaded. Recovery across
  restart tested with mocks only. Other clients can still wake Gemma.
* **11. Live tests.** Private Node Worker queue in Ubuntu Docker used real
  media, saved season context, FFmpeg, Community-1 and Qwen. S03E12 and
  S03E11 voice coverage 212/271 and 199/252 cues, Japanese text 266/271
  and 244/252. Total 296 s before warm grouping upgrade, including two
  restorations. Kept normal private disk caches. Reused both caches on
  final deployed build for a separate full S03E12 English ASS translation
  run via runTranslation with real Gemma, temperature 0, thinking off,
  window history 12, eight lines. 110 s, 370/370 units, 271/271 cues,
  no pipeline warnings. Scratch sidecar deleted. No library files changed.
  Ubuntu deploy.sh via Git Bash passed health, retained Compose and data.
  No live settings changed. Audio speakers on, Japanese speech off at last
  settings inspection. Trials opted in independently. User prefers thinking
  off. No outstanding test requests. At stop queue empty, Gemma loaded
  with zero queued or active, companion ready, Qwen unloaded, no marker.
* **12. Deployed local speaker batch recovery** with one smaller split,
  gap reporting, focused listener prompt for fully labelled batches with
  address rules and wrapped-address propagation. 8/16 batches focused,
  74 listeners, 14 rule matches. Jinshi masculine and both forms of address
  correct in the test scene. His earlier question to Basen lacked an explicit
  listener despite correct informal wording. No broad automatic review.
* **13. Alignment trial only.** Official Qwen3-ForcedAligner-0.6B revision
  c7cbfc2048c462b0d63a45797104fc9db3ad62b7 in alignment-trial on model PC.
  CPU with cached Japanese ASR on five long cues, five containing multiple
  voice intervals and five scene cues. Compared 120 vs 500 ms padding.
  Some starts changed by 620–700 ms and some tokens had zero or negative
  duration. No ground truth. Keep existing timings and leave aligner out
  of production. No persistent raw audio saved.

**Next priority:** fix repeated meaning across wrapped ASS lines with speech
enabled. At 12:15.76 the success verb was duplicated, 12:36.95 duplicated
the causal link, 12:57.51 repeated the start of the final comparison.
No warning caught these. Each part receives the entire Japanese cue.
Compare cue-aware grouping and one shared transcript against text-only and
current behavior, including batch boundaries, two speakers, tags and line
counts. Keep the original library safe and review naturalness manually.

**Validation and remaining work:** 549 Node tests, 18 Python tests, syntax
and two headless Chrome fixture checks passed. Repeat a real two-episode
queue through Worker.pump with the final managed group protocol. Test hard
restart, lost release and changed endpoint while waiting. Review whether
release failures could block unrelated jobs, verify offline cache identity,
and add service progress during group restoration. No Linux GPU test.
Finish reconciling older docs with opt-in switching, new modules, group API
and speech model overrides. Rebuild dist/inference-server.zip after README
changes, check package and docs links. Local installed guide has relative
links intended for the repo. No automatic production retranslation requested.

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
  sources in Phase 5. No translated output generated in this test.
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
  comparison reproduced the address error and recovered informal address with Basen supplied.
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
   mapping on relevant evidence. An address rule edit should rerun affected translation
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

For the older audio-specific regression only, use The Apothecary Diaries S03E12 around 12:06–12:58.
Check natural phrasing, the meaning of the courtship exchange against Japanese,
Jinshi's masculine agreement, informal address from Jinshi to Basen and formal address in reverse.
The downloaded reference translation is a comparison, not ground truth.
Keep local paths, dialogue data and credentials out of commits.

After each milestone update this file with the completed scope, tested
revision, checks and results, outstanding risks, live deployment status,
and next action. Keep a separate commit per tested milestone. Never mark a
live check complete based on mocked results.

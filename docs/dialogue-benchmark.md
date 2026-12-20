# Gemma dialogue benchmark

Use this local experiment to distinguish a bad speaker map from a translation
that ignores a good map. It runs outside the queue. It never updates the
library, deployment, prompts or saved settings.

## What to compare

* [Google's generation config](https://huggingface.co/google/gemma-4-26B-A4B-it/blob/main/generation_config.json)
  specifies 1.0, 0.95 and 64. Treat that as a general baseline. Test reasoning
  and temperature separately. The app already requests temperature zero for
  speaker identification, regardless of translation temperature.
* [LLM-Subtrans](https://github.com/machinewrapped/llm-subtrans/wiki) groups
  batches into scenes and carries condensed context forward. Here, system
  mode already includes nearby **source** text. Window mode additionally
  passes translated history and can split at scene gaps. History can carry
  both good terminology and a previous speaker's wrong register.
* [VideoLingo](https://github.com/Huanshere/VideoLingo/blob/main/docs/pages/docs/tech.en-US.md)
  separates meaning-based splitting, terminology, translation and refinement.
  Our [scene review](scene-evaluation.md) introduced new mistakes. Check
  specific constraints first. Test joining wrapped parts for understanding
  while retaining original cue and line IDs for output.
* [Voita et al.](https://aclanthology.org/P19-1116/) evaluate cross-language
  subtitle consistency with targeted challenges. [Research on dialogue
  participants](https://aclanthology.org/2022.eamt-1.15/) separates speaker,
  addressee and formality in translation. These methods inform
  the tests. They do not establish the best Gemma settings.

## Run locally

Use Node 24 and the existing PolyStrata Gemma 4 26B-A4B QAT UD-Q4_K_XL
profile on loopback port 8780. Prefer an idle service. The server may retain
prompts in its request monitor. Keep both the monitor and results private.
From the repository root in PowerShell, start with the built-in original
English dialogue (16 units, two scenes, three characters).

```powershell
node bench/dialogue.js mapping off low off low
node bench/dialogue.js baseline off cool cold history
$env:BENCH_MAPPING_OFF = '1'
$env:BENCH_MASK = '1'
node bench/dialogue.js cold rules recheck confirmed
Remove-Item Env:BENCH_MASK, Env:BENCH_MAPPING_OFF
node bench/dialogue.js mapping focused focused
$env:BENCH_FOCUSED = '1'
node bench/dialogue.js cold history candidate
Remove-Item Env:BENCH_FOCUSED
```

For a private reproduction set `$env:BENCH_ASS` to the path of the UTF-8
English ASS file or extracted dialogue lines from the [Phase 7 scene](scene-evaluation.md).
The loader selects 12:06.35 through the last cue starting in minute 12 and
checks the expected 15 cues, 21 units and focal Jinshi line. Use the same
release and check timing and labels before interpreting results. Clear
`Env:BENCH_ASS` afterwards. The reference translation is never supplied.

The CLI checks the model ID and runs serially. It prints one JSON object per
line. Redirect to a private file outside the repo for review. Each translation
invocation freezes one real speaker map across all variants. Mapping defaults
to low reasoning. Set `BENCH_MAPPING_OFF=1` for off. The separate `mapping`
command repeats fresh maps, recording finish reasons, total tokens and timing.
The mask removes only the focal listener after mapping to reproduce a known
failure. The initial report always shows the original map. Repeating a name
in the same command tests variation with identical inputs.

The experimental `focused` map requires known speakers throughout. It asks
only for direct listeners, supplies ASS style and marks gaps over three
seconds. It uses reasoning off. `BENCH_FOCUSED=1` selects this mapper for
translation trials. The separate `recheck` experiment asks about one missing
listener at a time using nearby lines and requires a numbered supporting
turn by that character. Both experiments are confined to the benchmark.
They assume English dialogue. Neither validates whether a supporting turn
was actually audible to the speaker.

| Variant | Change |
| --- | --- |
| baseline | Temperature 1, reasoning low, system context, eight units, default prompt |
| off | Baseline with reasoning off |
| cool / cold | Off at temperature 0.2 / 0 |
| history | Cold with window context and up to 12 translated units |
| larger | Cold with batches of 12 |
| rules | Cold with all directed pairs appended to the system prompt |
| recheck | Cold with an experimental local question about missing listeners |
| candidate | History with the same experimental recheck |
| confirmed | Cold with the correct focal listener supplied by the evaluator, a diagnostic control only |

All use top-p 0.95, top-k 64, 32K context and the real client, parser,
speaker hints, correction and output pipeline. Temporary sidecars are deleted
after the run. This bypasses queue scheduling, audio, language detection,
context generation and the deployed season profile. Wall time includes any
other queued requests.

Read `listenersSeen` as [unit, expected ID, observed ID]. Check
`falseAssignments` for single listeners attached to thoughts, groups and
quotes. `changes` lists [unit, new ID, supporting unit]. Compare `drafts`
(client responses before pipeline corrections) with `output` and inspect
retries in `batches`. Each mark is [unit, expected feature, result].
Word checks are limited to these fixtures. Review mixed or absent evidence
manually. Also inspect agreement within a phrase, meaning, omissions,
negative scope, ambiguity and naturalness even for matches. A correct
pronoun alone cannot establish translation quality.

## Complete cues with stable IDs

Run `node bench/dialogue.js cues` with the default prompt. The built-in
scene adds five display breaks to the original dialogue. The same command
accepts the private `BENCH_ASS` excerpt described above. Use original embedded
dialogue. Before testing library material, check completed jobs by media path
and output path, confirm stream identity with ffprobe and exclude generated
sidecars and previous app outputs. History is capped. An absent job does
not establish that a subtitle was translated by a person.

One map feeds two repetitions of each format. The benchmark uses the app's
eight-line batch planner, System mode, temperature zero, reasoning off and
one strict JSON reply schema per batch. Only the plain input changes the
input description and renders hints as inline labels. No translated history,
post-processing, repair requests or library writes. This isolates the draft
translation step. The normal benchmark above exercises the complete pipeline.

* `fragments` sends one numbered entry per display line.
* `whole` joins eligible two-line wraps in a single timed event.
* `plain` uses the same groups with numbered dialogue and bracketed hints.

The private test harness can call `compareCues` in `bench/cues.js` with a
parsed source, profile, frozen rows, client, signal, report callback and
optional `speech` object keyed by zero-based event index. Cached evidence
adds a second pair of runs. Never pass a reference translation to the model.

Read `drafts` for the original proposals and `output` for the aligned result.
Each ID is an event index and display line index within the input clip.
Malformed batches and uncertain two-line splits use the same run's fragment
drafts. Missing baseline entries stay null. Inspect `failures` before counting
matches. The marks check the full cue containing each labelled unit. Multiple
marks can cover the same cue. The benchmark does not write subtitle files.
See the [six-scene findings](scene-evaluation.md#controlled-cue-comparison).

### Complete dialogue as read-only context

Run `node bench/dialogue.js cue-context` to compare the numbered baseline
with the same lines and a separate `dialogue` field. Each entry contains
the complete source utterance and its batch-local line numbers. The same
conservative join checks apply. Batches without eligible wraps have identical
requests. Both variants retain all line hints, the original output schema
and one stable ID per display line. No reflow is needed. The private harness
uses `contextOnly: true` with the same optional cached speech input.
Compare drafts before any fallback. [Results](scene-evaluation.md#read-only-dialogue-and-cast-controls).

## Isolated agreement retries

Use `node --test test/speakers.test.js test/pipeline.test.js` for synthetic
positive and negative controls. The cue comparison commands measure drafts
and do not run the correction stage. For a live comparison use the following
procedure with a private copy of the selected events and a scratch output
directory. Never supply previous app output as a reference.

1. Check retained job inputs and outputs, verify the actual embedded stream
   and select a complete turn with a confirmed change of speaker. Freeze
   one map. Normalize the profile **before** computing the speaker key.
   Even a missing optional field can otherwise invalidate the map.
2. Compare the original batch, the same line alone and that line with
   the proposed agreement change. Keep the brief, hints, decoding settings
   and response schema fixed. Check the actual IDs on the outgoing line.
3. Exercise `runTranslation` with the same material. Copy the draft texts
   when the client returns them, before the pipeline updates them in place.
   Compare against the final preview and serialized output. Count missing
   pairs separately from missed conflicts, rejected edits and accepted fixes.
4. Inspect subject, register, meaning, glossary and adjacent turns. Include
   unlabelled material and a second pass without manually supplied identities.
   See the [observations](scene-evaluation.md#isolated-listener-retries).

## Episode identity checks

Use `node --test test/speakers.test.js test/audio-speakers.test.js test/metadata.test.js test/openai-compatible.test.js`.
The queued integration case is in `test/app.test.js` under “temporary episode cast”.

For a private comparison, inspect retained translation jobs and output paths
and verify the actual stream index, codec and title with ffprobe. Exclude
generated translations and unverified sidecars from comparisons. Check the
queue and inference activity first. Use a disposable data directory and
output folder. Keep media, dialogue and local results outside Git.

1. Load the whole embedded source and normalize the same-target profile.
   Call `episodeCast` with all units, that profile, its season record and
   other same-title, same-target normalized profiles. Compare against the
   saved cast alone. Keep temporary candidates out of the translation brief.
2. Run `mapSpeakers` on both the whole episode and an isolated excerpt.
   Use `speakerHints` to include explicit labels when scoring. Preserve the
   original 24-line boundaries for the full run. For clip translation, rebase
   only the selected results to the clip indices and recompute `speakerKey`
   with the clip's actual track, units, episode cast and event timings.
   Supply that same cast as `speakerMap.characters`.
3. Inspect both IDs, incoming hints, draft, retries and final meaning.
   Count missing identities separately from reversed and unsupported guesses.
   Inspect the surrounding turns when the two runs disagree. Include a scene
   with a different pair and no supporting names. Repeat with cached voices
   on labelled material. Never reuse numeric clusters across episodes.

See [phase findings](scene-evaluation.md#episode-cast-and-dialogue-mapping).

## Local findings

Measured on the [Windows profile](audio-analysis.md) with the application
pipeline from 4ff2f26. The live queue shared PolyStrata's single serving slot,
so elapsed times are unsuitable for speed comparisons. The backend initially
had low reasoning and later reported off. No settings were written by the
benchmark.

### Isolating a missing listener

The first real scene pass (low reasoning for mapping) recognized three of
four labelled direct-address units, including Jinshi's reply. We **removed**
the listener on that reply to isolate the Phase 7 failure. Baseline, off,
cool, cold, history, larger and rules all used the formal form. Restoring
Basen alone produced the intended informal reply. All eight retained
masculine self-reference. Window history kept the repeated term consistent
across batches in this comparison. Its interpretation still needs review.

With a different frozen map (reasoning off), the same masked reply came
out informal even at cold, while the rules variant made it formal again.
This map missed both nearby formal-address units and assigned a listener
to four thoughts. The recheck recovered the focal pair, but one other
correct assignment cited an internal thought as evidence. Counting just
the final word would hide both problems.

On the two original scenes an off mapping response hit the generation
limit and yielded just one of nine expected listeners. With that map,
temperature 1, 0.2 and 0 and the history variant each missed four formal
replies. Adding all rules to the prompt left two wrong. The recheck added
six correct IDs and reduced the four errors to one. This includes manual
review of a pronoun-free verb ending, now covered by the scorer. Supplying
only the focal listener did nothing to resolve the reverse direction.

### Repeatability of speaker mapping

Two fresh passes per setting and fixture. Each cell reports both runs.
The 11 thought units come from the labelled scene and were checked manually.
The two original negative controls are a group and a quotation.

| Mapper | Correct direct listeners, original /9 | Correct direct listeners, S03E12 /4 | False listeners on thoughts /11 |
| --- | --- | --- | --- |
| Standard, off | 1, 1 | 0, 0 | 0, 0 |
| Standard, low | 9, 9 | 4, 3 | 11, 1 |
| Focused, off | 7, 7 | 3, 3 | 0, 0 |

All six original passes avoided the two negative controls. These are small,
selected fixtures with known ASS speakers. A missing assignment is separate
from an incorrect ID. A complete JSON response can still omit most listeners.
The off results here were worse than the earlier independent scene pass.
Temperature zero did not make the model perfectly repeatable.

### Suggested trial settings

For translation try **window, 12 history units, eight units per request,
temperature 0, top-p 0.95, top-k 64, reasoning off**. Use the existing
translation prompt. Keep context generation separate. This is a candidate
for testing, with the strongest evidence for history improving consistency
of a repeated term. There was no clear temperature winner for address.

With a fresh focused map and no masking, cold, history and candidate each
passed five feature checks on S03E12. History kept the same term across
three occurrences. A reply about rarely needing it still sounded unnatural.
On the original scenes each passed 15 of 16 checks. The superior's reply
remained formal, even after the targeted retry. These checks do not measure
overall fluency, courtship subtext or full-episode accuracy. Later builds automatically use focused mapping for fully labelled batches with address rules and retry malformed batches in smaller parts.

### Pipeline finding and priorities

The Ubuntu job logged `speakers-fallback` with `No usable speaker map returned`.
The observed error does not identify why the reply was unusable. In the
benchmarked revision, `mapSpeakers` accumulates results across batches locally and
returns only after the last one succeeds. A parsing exception can therefore
discard every successful batch. The worker falls back to existing labels and
voice matches, which supply no listeners. The directed rule and address check
then cannot activate. This is distinct from a cancelled job or an unavailable
backend.

1. Keep completed batches. For an unusable response, retry a smaller range,
   retain partial evidence and report any remaining gaps. Test malformed,
   truncated and sparse responses, cancellation and offline recovery.
2. Compare focused mapping with the existing mapper on unseen episodes.
   Reassemble wrapped cues for listener detection where they form a single
   turn. Preserve separate speakers in multi-person cues. Give the model
   scene boundaries and style as hints. Italics alone do not prove a thought.
3. Keep low reasoning out of automatic retries until false assignments and
   timeouts are measured. A small targeted retry can still cite bad evidence.
   Review false positives alongside improvements before enabling it.

## Native specialist replay

For an isolated trial of [E4B Q4_K_XL](https://huggingface.co/17slever17/translate-gemma-4-sub-e4b-GGUF),
use a separate directory outside the checkout. Download the model and card
together. Check the SHA-256 against
`0b3d302f371fefa42945371635cbb2355a74c1c8a5ecf80670b21ccf421027d9`.

```sh
hf download 17slever17/translate-gemma-4-sub-e4b-GGUF translate_gemma4_sub-E4B-Q4_K_XL.gguf README.md --revision 10d94e65ab684c0a6d22f3417604b6a7999aff3d --local-dir /private/e4b
llama-server --host 127.0.0.1 --port 18783 -m /private/e4b/translate_gemma4_sub-E4B-Q4_K_XL.gguf -ngl all -np 1 -c 1344 --jinja --reasoning off --no-webui
```

Check the queue, other inference work, free memory and port before starting.
Use an idle device. The runner does not manage other profiles. If switching,
use supported standby with busy protection and guaranteed restoration.
The tested llama.cpp build was 13467 (ef5421c58). Confirm the server reports
E4B and the Gemma 4 tokenizer. Inspect a synthetic system/user pair with
`/apply-template` and `/tokenize`. On this build omitting `--reasoning off`
inserted a thinking marker. Keep those results separate.

In another terminal, supply UTF-8 JSON on standard input to
[the runner](../bench/specialist.js). Replace the two language placeholders
with full names. Each inner array is one scene. Use a complete timed cue per
entry, retaining the private cue ID mapping separately. Split at speaker
changes. Include only supported rules for that cue. Example input shape

```json
{
  "source": "<source language>",
  "target": "<target language>",
  "historySize": 12,
  "scenes": [[
    {"text": "Ready?", "rules": ["speaker name: Alex", "listener name: Sam"]},
    {"text": "Almost.", "style": "neutral"}
  ]]
}
```

```sh
node bench/specialist.js /private/e4b/README.md < /private/scenes.json
```

For PowerShell, pipe the raw UTF-8 input to the command instead of using
input redirection. The runner reads the final instruction from the pinned
card. It sends one request at a time and prints **private** JSON rows with
source, translation, request milliseconds and token usage. It stops on
truncation, empty text or leaked block labels. Inspect the actual text
for omissions. Ensure prompts plus 256 output tokens fit the context.
Use zero history for isolated trials. Run automatic and checked mappings
separately, twice, resetting between scenes. Keep output outside Git.
Stop the temporary server and verify the initial service state afterwards.
See [measurements and limitations](scene-evaluation.md#specialist-model-comparison).

## Full audio as episode context

Use [bench/episode.js](../bench/episode.js) only in an isolated benchmark.
Keep transcripts, summaries, cast data and translations outside Git.

1. Check the queue, inference service, model and retained job history. Verify
   embedded streams directly. Ignore generated tracks and sidecars.
2. Measure the decoded audio duration in whole milliseconds using the same
   resampling and start offset as the audio uploader. Pass
   `episodeWindows(durationMs)` to the existing transcription client. These
   28-second intervals advance by 26 seconds, independent of subtitles.
   Use the normal vocabulary hints. Check that the last interval ends at the
   measured duration. Wait for model restoration before asking for notes.
3. Call `generateNotes(client, rows, profile, scenes, signal)` once per
   episode and evidence source. Rows have millisecond start/end times and
   text. Scenes are pairs of start/end **seconds** in playback order.
   Use a small set of scenes and verify the entire request fits the model.
   Compare full audio with cached cue transcripts where available. Include
   neither reference translations nor a translation from a previous arm.
   The final optional argument defaults to repeating overlapping transcript
   rows per scene. Use `{ focus: false }` for timestamps alone, or
   `{ dialogue }` with an array per scene of source rows containing
   `text` and optional `speaker` for the combined experiment.
4. Freeze cast, cue IDs, voice evidence, speaker/listener map, address
   rules, batch limits and per-cue speech. Run the translation pipeline
   once unchanged, then append only the matching `notes[i]` to the existing
   context on every translation request for that scene, including retries.
   Repeat critical scenes with checked identities. Separately measure the
   effect of providing the note as background in speaker mapping input.
5. Check the underlying transcript, note accuracy, role direction, meaning,
   agreement, omissions and address. Overlapping windows can repeat turns.
   A window timestamp does not identify a speaker. Never save inferred
   episode details into the season profile.

## Scene evidence controls

Use [bench/scene.js](../bench/scene.js) with the same isolated pipeline
as above. Select complete dialogue events for each excerpt, label each
with the first unit's known speaker and join wrapped source text with a
space. Keep unknown labels absent. Freeze the automatic map before testing.

* Pass the resolved client, dialogue, full transcript rows, scene range
  **in milliseconds**, mode and abort signal to `sceneNote`. Compare
  `dialogue` (no speech in the note request), `local` (overlapping windows)
  and `episode` (all windows). The translation itself retains the same
  per-cue speech in every arm where available. Omit blank notes and count
  these fallbacks separately. Append the nonempty note as fallible context.
  Regenerate for every trial, reverse order and repeat a no-note control.
* For direct evidence, append `JSON.stringify(pairedDialogue(dialogue, byEvent))`
  as context-only data instead. Omit the second argument for the equivalent
  dialogue control. Try preserving each cue's display lines as a nested
  array. Keep translation IDs intact. For a separate contrast control, use
  `distinctionMessages` with temperature zero and a 150-token reply limit.
* Check individual cues against their source, especially after a wrapped
  cue. Count shifted clauses separately from lost meaning. Run temperature
  sweeps with generated notes off. Verify the outgoing sampling values
  and compare message hashes at the first batch. Earlier translations can
  change later requests. Score after normal retries and log retry settings.

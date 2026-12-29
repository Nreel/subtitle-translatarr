# Gemma dialogue benchmark

For the latest paired comparisons, use the [study protocol](../research/PROTOCOL.md)
and [results](../research/README.md). The recipes below document earlier
experiments with different test material and settings.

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

## Compare translation prompts on private scenes

Use [the prompt comparison](../bench/prompts.js) to see what the translation
model gets right **before** the app checks and repairs individual lines.
It sends real requests to the local Gemma profile described below. Wait for
an idle queue. Only use data you can share with that backend.

Save a UTF-8 JSON array outside the repository. Each entry represents one
batch of up to eight English lines. For example, save this as
`scenes.json` in your home folder.

```json
[
  {
    "lines": ["I was late.", "You were early."],
    "cast": {"C1":{"source":"Ada","gender":"female"},"C2":{"source":"Tom","gender":"male"}},
    "hints": [
      {"speaker":"C1","to":"C2","speakerGender":"female","listenerGender":"male","addressForm":"ты"},
      {"speaker":"C2","to":"C1","speakerGender":"male","listenerGender":"female","addressForm":"вы"}
    ]
  }
]
```

From the project root in PowerShell 7, run either comparison. Use fresh
output filenames for each run. The output includes translated dialogue.

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
Get-Content "$HOME/scenes.json" -Raw -Encoding utf8 | node bench/prompts.js > "$HOME/prompts.jsonl"
Get-Content "$HOME/scenes.json" -Raw -Encoding utf8 | node bench/prompts.js --listener > "$HOME/listeners.jsonl"
```

The first command runs seven prompts three times per batch. The second
compares three listener instructions three times each. Include a separate
one-line entry with the same hint to check whether the surrounding batch
changes agreement. Omit hints and cast for an unlabelled control.

Each result records the zero-based scene and round, prompt name, elapsed
milliseconds, response format and translation. `valid` checks numbered
output only. Review meaning and agreement manually. A neutral paraphrase
doesn't demonstrate correct gender. Keep both files private.

### Compare free dialogue, line breaks and grammar

Use the same commands above with one of these options and a fresh output
filename. For library trials, extract the embedded English stream directly
from the video. Check its language, stream number, title and flags with
ffprobe. Exclude forced, commentary, signs-only and known generated tracks.
Check retained translation history for the video and any output matching
that video. Sidecars may already be app translations.

* `--plain` compares two unnumbered chat prompts. Use input such as
  `[{"context":"A woman speaking informally to one man","source":"I thought you were gone. You should have called me."}]`.
  The result is free text. Review it directly.
* `--grammar` takes the same numbered input as the default comparison.
  It tests the default against extra grammar guidance in English and Russian.
* `--wraps` also needs a `cueIds` array with one integer per display line.
  For example, `[0,0,1]` puts the first two lines on screen together.
  Choose complete cues with one speaker and identical hints within each
  cue. Leave out audio and line-specific corrections. If you include
  `context`, also supply `joinedContext` with the same surrounding dialogue
  but each cue's display lines joined with a space in its scene description.
  Keep the rest of the brief identical. Compare the current prompt,
  continuous reading across breaks, joining only the request and joining
  both the request and scene description. For the last two, check each
  result against the **timed cue** instead of the display line.

Repeat each scene with fixed inputs. Count lost meaning, invented details,
agreement and timing errors separately. A correct number of keys can hide
a missing sentence. [See the comparison results](../research/archive/prompts.md#how-should-gemma-read-wrapped-dialogue).

## Test short answers across requests

Use [the reply comparison](../bench/replies.js) to check if an answer
still fits its question when the two land in different requests. It uses
the local Gemma model and port from the prompt comparison above. Wait for
the queue to be idle. Run one command at a time from the project root in
PowerShell 7. Choose new filenames for each run.

```powershell
node bench/replies.js > "$HOME/replies.jsonl"
node bench/replies.js --boundary > "$HOME/question-history.jsonl"
node bench/replies.js --generated > "$HOME/generated-history.jsonl"
node bench/replies.js --french > "$HOME/french-history.jsonl"
```

The first run compares identical replies with different clues before or
after them. The second supplies a checked Russian translation of the
question as an experimental control. The last two use the app's translation
client to generate the previous batch in Russian or French. Each scene
runs three times with the comparison order rotated.

* In the generated runs, `prefix` records Gemma's previous translations.
  Both split comparisons use the same original question. Only `history`
  gets the translated text. Score each answer against the wording actually
  chosen in that round's question.
* In `together`, the last question moves to the start of the next request.
  Check its meaning again before scoring the reply. The measured time
  covers that request alone. These comparisons fix the batch boundary
  manually and do not simulate scene resets.
* Review adjacent lines for new errors. A grammatically consistent answer
  may still follow an incorrect interpretation. Compare identical
  `scene` and `round` values, then check both halves of each pair.

For an embedded sample, follow the stream checks above. Save a private
JSON array outside Git. Each entry needs `previous` and `lines` arrays
of two to eight display lines each. End `previous` with a complete
question. Set `questionLines` to its number of display lines (default 1).
The question plus `lines` must fit in eight lines. For example:

```json
[{"previous":["Wait.","Who did","you invite?"],"questionLines":2,"lines":["My sister.","Is that okay?"]}]
```

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
Get-Content "$HOME/exchanges.json" -Raw -Encoding utf8 | node bench/replies.js --generated --stdin > "$HOME/exchange-results.jsonl"
```

For a separate first-draft comparison, use `--stdin` alone with the same
input. It also accepts optional `following` lines, `hints`, `cast` and
the app's `dialogue` string. It compares the current batch alone, one
line on either side when different, the usual source context and a
reminder about omitted words. Check `valid` before scoring. This mode
bypasses retries. Keep the inputs and output private.
[Read the results](../research/archive/history.md#does-translated-history-help-short-answers).

## Compare complete subtitle tracks

[The continuity benchmark](../bench/continuity.js) runs the normal
translation pipeline outside the app queue. It uses the local Gemma model
above, English to Russian, eight display lines per request, up to 12 lines
of history and a three-second scene gap. It retains embedded speaker
labels and leaves audio, cast identification and the glossary off. It
writes an SRT in a new temporary directory, opens it again to verify cue
count and times, then removes that directory. The JSON result contains
the translated text, so keep it private.

First check the embedded source as described above. Save one **complete**
extracted text track as `episode.ass` or `episode.srt` in your home folder.
Use the same file for every comparison. In PowerShell 7 at the project
root, replace the filename and format below if using SRT. Choose a new
output folder for each episode. Check the live queue is idle before
each run. Change the order on the next episode.

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
$sample = @{format='ass'; text=(Get-Content "$HOME/episode.ass" -Raw -Encoding utf8)} | ConvertTo-Json -Compress
$folder = New-Item -ItemType Directory -Path "$HOME/episode-comparison"
$sample | node bench/continuity.js system > "$folder/system.json"
$sample | node bench/continuity.js continuous > "$folder/continuous.json"
$sample | node bench/continuity.js reset > "$folder/reset.json"
$sample | node bench/continuity.js split > "$folder/split.json"
$sample | node bench/continuity.js --compare "$folder/system.json" "$folder/continuous.json" "$folder/reset.json" "$folder/split.json" > "$folder/review.json"
```

| Run | Batch boundaries | Previous translations |
|---|---|---|
| `system` | Pack across gaps | None, as in Every prompt |
| `continuous` | Pack across gaps | Conversation with scene resets off |
| `reset` | Split at scene gaps | Conversation with scene resets on |
| `split` | Split at scene gaps | Withheld for this experiment only |

The last command runs offline. It checks `first` and `size` in `batches`
to verify the two runs in each pair used the same boundaries. Keep each
episode in a separate folder. Matching line counts alone cannot prove
two inputs are identical. Subtract the number of batches from the
number of `requests` for additional calls, including retries and smaller
requests after splitting. The `history` count shows how many translated
lines were actually sent. A one-line request receives none. The `ms`
field covers translation through writing the file, excluding extraction,
queue time and verification.

Pick review lines from the source before looking at the translations.
For the short-answer comparison we took packed batch openings starting
a cue within three seconds of the previous cue, with at most 35 characters
on the first display line. We divided those openings into 12 equal
intervals in file order and took the middle entry of each. We also
reviewed every one-line batch in the scene-split layout. Read each
complete cue with its neighbors. Compare meaning, who did what, agreement
and timing. Record newly introduced mistakes separately from fixes.

To check whether a capitalized verb after a break is mistaken for an
order, run `node bench/replies.js --fragments` separately on the idle
model. The six original pairs share the second line and speaker. In each
pair the first example continues a sentence and the second gives an
instruction. Compare the default prompt, a reminder about sentence
structure and an extra copy of the two lines joined for reading. Score
the two kinds of sentence separately. Check that both numbered lines
remain usable and that a command hasn't become a statement.

Run `node bench/replies.js --case` for a separate comparison of nine pairs,
including three new pairs. It changes only the initial letter of the
second line in one version. Score mistaken commands, lost commands and
capitalization errors separately. This is a diagnostic for the model.
Do not lowercase a whole subtitle track.

## Test corrections on saved drafts

Use the same local model and PowerShell setup as above. Copy one scene
into a new JSON array in `$HOME/drafts.json`. Add an `id` and an `output`
array containing one translated string per source line. For the example
above, use `"id": "trial"` and `"output": ["Я пришёл поздно.", "Вы пришли рано."]`.
The first line contains a deliberate speaker error.

```powershell
Get-Content "$HOME/drafts.json" -Raw -Encoding utf8 | node bench/corrections.js > "$HOME/checks.jsonl"
Get-Content "$HOME/drafts.json" -Raw -Encoding utf8 | node bench/corrections.js --proposal > "$HOME/proposals.jsonl"
```

The first command asks Gemma to flag conflicts without rewriting anything.
It then tests the rule-based checks independently of those flags. The
second skips the AI review and adds proposed wording for supported listener
and address conflicts. The example speaker error uses the same retry in
both runs. Each detected conflict produces two results. `current` uses
the line alone and `nearby` adds up to three preceding and two following
source lines. Keep each sample inside one scene. Check candidates for
meaning even if `accepted` is true.

This diagnostic assumes one line per cue unless you supply an `events`
entry per line with the original cue's `lines`, style and raw text.
It isolates one issue per line, prioritizing address. It does not run
the pipeline's glossary checks, direct speaker fixes or file writer.
See [the separate pipeline replay results](../research/archive/prompts.md#what-helped-when-gemma-got-a-line-wrong).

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

## Reproduce glossary and self-review trials

Run from the repository root with Node 24 and an idle local OpenAI-compatible
model. Keep extracted subtitles and replies private. Use only original
embedded text streams. Check the queue before testing. Use one request at
a time. See the [results and settings](../research/archive/history.md#generated-glossary-and-translated-history).

For the glossary test, sample the full parsed track once with TrackLoader.sampleLines,
call client.generateContext and keep the normalized glossary from
stripConflictingNoTranslate. Use the same parsed event slice for every run.
Call measure from bench/continuity.js with { subtitle, glossary }, mode split
(history off) or reset (history on), and the same backend. Repeat with an
empty glossary. Compare batch starts and sizes before scoring. If generation
returned no terms, run just the history pair.

For the joined comparison, call fragments from bench/join-review.js on each
slice. This English heuristic groups up to four parts starting with a lowercase
continuation after unfinished text. Crossing cues requires the same nonempty
speaker and a gap of zero to one second. Placeholder labels can still mislead.
Use groups of five. Call trial(client, groups) for joined drafts. For separate
lines, flatten each group into one record per part with its original zero-based
unit ID and a one-element parts array. Review the joined drafts with
trial(client, groups, drafts.rows). For the context variant add before and
after arrays to each group. Call assess with the same arguments to test word
offsets. Count invalid batches and null lines as failures.

To run the synthetic tests without library access, save the following as
a temporary CommonJS file in the repository root. Replace the URL and model
with your own local values. Run it with Node. Check each output for meaning
and record any invalid responses before counting scores.

~~~js
const { buildClient } = require('./src/core/backends');
const { persistence, calibration } = require('./bench/review-controls');
const client = buildClient({
  baseUrl: 'http://127.0.0.1:8780', model: 'gemma-4-26b-a4b-qat-ud-q4_k_xl',
  contextMode: 'window', historyLines: 12, maxLines: 8, contextTokens: 32768,
  temperature: 1, topP: 0.95, topK: 64, reasoning: 'off',
});
(async () => {
  console.log(JSON.stringify(await persistence(client)));
  console.log(JSON.stringify(await calibration(client)));
  console.log(JSON.stringify(await calibration(client, true)));
})();
~~~

For persistence, the first digit denotes no glossary (0), correct glossary
(1) or wrong glossary (2). The second digit denotes absent (0) or wrong
history (1). For calibration the draft is deliberately wrong when the ID
plus round is odd. A score of 3 or less flags an error.

## Reproduce within-cue comparisons

Use the same private embedded input, model and queue checks described above.
Read the [within-cue results](../research/archive/readability.md#joining-within-a-cue-and-validating-glossary-entries)
for the trial settings. These are research helpers, outside the app.

From the repository root, use a CommonJS script with the configured client
from the previous section. Pass a parsed subtitle excerpt and the same
backend options used to build the client to this function.

~~~js
const { measure } = require('./bench/continuity');
const { wrap } = require('./bench/cue-study');
const sub = require('./src/core/subtitle');
const assert = require('node:assert/strict');

async function compareCues(subtitle, backend) {
  const base = await measure({ subtitle }, 'system', backend);
  const aligned = await measure({ subtitle, join: 'aligned' }, 'system', backend);
  assert.deepEqual(base.batches.map(b => b.size), aligned.batches.map(b => b.size));
  const original = sub.fromUnits(subtitle, base.output).events;
  const joined = sub.fromUnits(subtitle, aligned.output).events;
  return aligned.joined.map(id => {
    const source = subtitle.events[id].lines;
    const lines = original[id].lines;
    const local = wrap(lines.join(' '));
    assert.ok(local);
    assert.equal(local.join(' '), lines.join(' ').trim().replace(/\s+/g, ' '));
    return { id, source, lines, local, joined: joined[id].lines };
  });
}
~~~

Use join set to true only to reproduce the mismatched scene control. Add
countHint set to true for the explicit line-count test. The aligned mode
mirrors matching source pairs in the scene summary. Matching is by text,
so repeated identical pairs in nearby context may also be joined. This
helper targets English continuations with two lines and matching hints.
Do not use it for production subtitle output. A single-word reply cannot
be split and fails the trial.

For review, pass the joined source and draft strings to risks from
bench/cue-study.js. For flagged cues call reviewOne(client, row) with
source, draft and adjacent source cues as before and after. A null response
is a failed check. Compare every change with the original and inspect
unflagged rows for missed errors. The batch control uses checkRows with
the same rows plus unique numeric IDs and kind 'review'.

For glossary checks, pass checkRows(client, rows, 'glossary') groups of
up to four objects with id, source, target and examples. Use the first three
matching English cues from each full track. Compare proposed entries with
the returned keep decisions. Repeat with the original terms from
bench/review-controls.js, alternating correct and incorrect targets and
then reversing the choices. Test ambiguous mappings with one example of
each sense in both orders. Preserve the original profile throughout.

## Compare Conversation across languages

Use the same setup as the within-cue benchmark. For each targetLang of RU
and FR, run the following from a CommonJS script in the repository root.
Pass the same parsed excerpt and backend options to each call. Use
historyLines 12 and maxLines 8. Inspect the review rows privately.

~~~js
const { measure } = require('./bench/continuity');
const { audit } = require('./bench/conversation-study');

async function conversation(subtitle, backend, targetLang) {
  const input = { subtitle, targetLang };
  const base = await measure(input, 'reset', backend);
  const joined = await measure({ ...input, join: 'aligned' }, 'reset', backend);
  const split = await measure({ ...input, join: 'aligned' }, 'split', backend);
  return audit(subtitle, base, joined, split);
}
~~~

The audit checks batch boundaries, cue IDs, history exclusion and SRT timing.
Compare long lines and reading speed with meaning in adjacent cues. For
ASS, also serialize the translated units back into the original parsed
source and compare each sampled event by assSource.lineIndex. See the
[Conversation results](../research/archive/readability.md#conversation-with-joined-cues-in-russian-and-french).

## Test selective shortening

Use the same local client and parsed embedded excerpt as in the
Conversation comparison. Call measure with mode reset and targetLang RU
or FR. Pass the resulting run and its exact source excerpt to the helper
below from a CommonJS script in the repository root. Keep output private.

~~~js
const { sample, shorten, screen, verify } = require('./bench/shortening');
const { controls } = require('./bench/shortening-controls');

async function study(client, subtitle, run) {
  const results = [];
  let index = 0;
  for (const row of sample(subtitle, run).filter(r => r.selected)) {
    const decisions = new Map();
    for (const cautious of index++ % 2 ? [true, false] : [false, true]) {
      const text = await shorten(client, row, cautious);
      const check = screen(row, text);
      if (!decisions.has(text)) decisions.set(text, await verify(client, row, text));
      results.push({ row, cautious, text, check, accepted: decisions.get(text) });
    }
  }
  return results;
}
~~~

Call controls(client) separately to check known good and corrupted examples.
For the strict and cautious comparisons, keep the original draft whenever
the check is not candidate. In the additional verification runs also
require accepted to be true. Apply wrap from bench/cue-study.js to two-line
replacements. Keep unselected cues and count them in the totals. Reopen
each simulated SRT and verify text and timings. Manually inspect both
accepted and rejected edits together with their neighbors. See the
[shortening results](../research/archive/readability.md#selective-shortening-for-reading-speed).

## Compare reading targets during the first translation

Use the same local settings and private embedded input as in the
Conversation benchmark. From a CommonJS script in the repository root,
pass an excerpt, the backend settings and RU or FR to this function.

~~~js
const { measure } = require('./bench/continuity');
const { compare } = require('./bench/reading-budget');

async function readingStudy(subtitle, backend, targetLang) {
  const input = { subtitle, targetLang };
  const base = await measure(input, 'reset', backend);
  const soft = await measure({ ...input, reading: 'soft' }, 'reset', backend);
  const concise = await measure({ ...input, reading: 'concise' }, 'reset', backend);
  return compare(subtitle, base, soft, concise);
}
~~~

Rotate run order between excerpts. Both experimental prompts request
concise speech and preservation of meaning. Only soft sends a character
target shared by all lines of a cue. Each target is the duration in
seconds times 20, rounded down. The prompt explicitly permits longer
translations. Partial cues, nonpositive budgets and styles containing
sign, credit, song or karaoke get no target. The plain-text fallback
does not carry these hints. The check uses matching original batches,
while each run builds its own translation history.

Inspect rows privately, including neighbors for cues crossing the threshold
in either direction. Check ordinary cues too. A smaller fast count can
hide lost words or speaker labels. In stats, excess sums the characters
above the targets. Long counts cues with a line over 42 characters.
See the [first-pass results](../research/archive/readability.md#soft-reading-targets-during-translation).

## Review meaning with prompt labels hidden

Use the [first-pass procedure](#compare-reading-targets-during-the-first-translation)
with reading omitted, soft and selective. Retain the three measure results
for the same language and parsed subtitle. From a CommonJS script in the
repository root, call the helpers below. Keep the sheet and key private.

~~~js
const { prepare, tally } = require('./bench/quality-review');
const { sheet, key } = prepare(subtitle, { base, soft, selective });
~~~

Give the reviewer only the sheet and surrounding source dialogue. Each
row has its own randomized order. Save scores by cue ID in an object,
with an array in displayed order for each ID. Use 0 for a serious meaning
or attribution error, 1 for a minor issue and 2 for an acceptable
translation. Give identical answers equal scores. Finish scoring before
calling tally(key, scores). The three counts for dense and neighbor are
in that same rating order. Save the original key since a new call to
prepare reshuffles the answers.

For the English to Russian ownership controls use study from
bench/possessives.js. Run study(client, false) and then study(client, true)
on the same idle window-mode backend. The second argument controls sentence
splitting. Each call includes ordinary and guided translations. Manually
inspect ambiguous results and verify who acts on whom. See the
[quality findings](../research/archive/readability.md#quality-review-of-selective-reading-targets).

## Review targeted repairs

Use an idle local Gemma client in window mode as described in the
[review trials](#reproduce-glossary-and-self-review-trials). Run the
following from a CommonJS script in the repository root. Run calls
sequentially. Keep private output out of the repository.

~~~js
const { controls, retry, ownerConflict, confirmedEdit } = require('./bench/repair-study');
const { holdout } = require('./bench/owner-holdout');

async function compareRepairs(client) {
  const rows = [];
  for (const row of controls) {
    const isolated = await retry(client, row, 'isolated');
    const contextual = await retry(client, row, 'context');
    const good = await retry(client, { ...row, draft: row.good }, 'review');
    const bad = await retry(client, { ...row, draft: row.bad }, 'review');
    const planted = { ...row, draft: row.bad };
    rows.push({ row, isolated, contextual, good, bad,
      flagged: ownerConflict(row.source, row.bad),
      edit: confirmedEdit(planted, isolated) });
  }
  return { rows, independent: await holdout(client) };
}
~~~

For embedded tracks, parse the first 20 minutes of the original English
stream. Take every cue containing the standalone word his or her, add
five earlier and four later cues and merge overlapping or touching ranges.
Use measure in reset mode separately for each range with targetLang RU.
Use sub.fromUnits to recover the translated events. Join each cue's lines
with spaces for review. Supply source, draft and adjacent English cues as
before and after. Compare isolated, context and review on every selected
cue, counting damage to good translations separately from corrections.

To test planted errors, copy drafts with exactly one standalone его, её
or ее. Switch the pronoun in memory, preserving case. Compare review and
pronoun modes on that copy and check the unaltered draft too. Evaluate
the entire cue, including names and idioms. Never write test edits back
to the video library. Read the [results](../research/archive/review.md#targeted-retries-for-ownership-and-misplaced-dialogue).

## Test batch recovery

Use the private embedded excerpts, local backend and Conversation settings
from the [cross-language comparison](#compare-conversation-across-languages).
From a CommonJS script in the repository root, pass a parsed excerpt, its
ordinary reset-mode measure result and an idle client to this helper.

~~~js
const { batches, damage, inspect, recover, signals } = require('./bench/batch-recovery');

async function checkBatches(subtitle, run, client) {
  const pool = batches(subtitle, run).filter(({ rows }) =>
    rows.length >= 4 && new Set(rows.map(r => r.draft)).size === rows.length);
  const count = Math.min(4, pool.length);
  const trials = [];
  for (let i = 0; i < count; i++) {
    const batch = pool[Math.floor((i + 0.5) * pool.length / count)];
    for (const kind of ['original', 'swap', 'spill', 'duplicate', 'shift', 'move', 'omit']) {
      const input = damage(batch, kind);
      const verdict = await inspect(client, input);
      const output = await recover(client, input);
      const exact = output?.every((text, j) => text === batch.rows[j].draft) ?? false;
      trials.push({ batch, kind, input, flags: signals(input), verdict, output, exact });
    }
  }
  return trials;
}
~~~

The two partial faults split the longest non-final draft at its middle
word boundary. Use samples with a multiword draft for these cases. The
local overlap check exempts repeated source text. Count null replies
separately and preserve the input on failure. For controls, also run
inspect and recover on all remaining multi-cue originals and on
repetitionControls('RU') and repetitionControls('FR') from the same module.

For previously observed failures use regenerate(client, batch) to obtain
a fresh translation without supplying the damaged text. Compare each
result with its own English source and the adjacent cues. Keep all copies
private. Do not write these proposed edits to the media directory.
Read the [batch recovery findings](../research/archive/review.md#recovering-misplaced-dialogue-across-a-batch).

## Compare selective repair and isolated review

Follow [batch recovery](#test-batch-recovery) with two fresh embedded
English tracks. For the episode 12 comparison use the first 48 cues
of each, Russian and French, and the reset variant in bench/continuity.js.
Use eight lines, 12 history lines, a three-second scene gap, 32768 tokens,
temperature 1, top-p 0.95, top-k 64 and reasoning off. Use a single
client sequentially. Keep source and results private.

1. From batches() keep complete batches of at least four cues with
   distinct drafts. Take zero-based indices floor(0.25 × count) and
   floor(0.75 × count) in each run. Check that the two differ.
2. Call study(client, batch) from bench/span-recovery.js. It freezes one
   source-only translation and calls locate at temperature zero for the
   original and six modified drafts. Count intersections with broken,
   extra IDs, exact sets, null replies and actual changes outside broken.
   The known positions are for scoring only. Shuffle each pair of original
   and fresh translations before grading against the source and neighbors.
3. Call locate on all remaining multi-cue originals and repetition controls.
   For flagged batches use regenerate and replace. Call inspect from
   bench/batch-recovery.js on each selective result, including unchanged
   ones. Compare residual errors with alerts. Reuse identical requests.
4. Run coverage(client, row) on all unmodified rows in these batches and
   controls. Also test move and omit on every non-control batch with at
   least four cues and a multiword longest non-final draft. Cache by exact
   source and draft pair within this run. Check both affected positions
   for moves. Review original alerts in context before calling them false
   positives. Keep null verdicts separate.

[Read the results and limitations](../research/archive/review.md#selective-repair-and-isolated-cue-review).

## Compare surrounding English and examples during review

Use the same embedded extracts, backend and reset settings as the
[selective repair study](#compare-selective-repair-and-isolated-review).
Take the next 12 cues per track (zero-based indices 48 through 59).
Run measure separately on each slice in Russian and French. Reassemble
the output with subtitle.fromUnits and join each cue's lines with spaces.
Review the drafts against English before reading model verdicts. Mark
substantial meaning issues separately from awkward wording.

For each language, run samples(lang) from bench/coverage-study.js plus
both sets of embedded drafts. Each row needs source, draft, before and
after. Supply only the immediately preceding and following English cue
within the slice, using empty strings at the ends. No scene filtering was
applied to review neighbors. Keep model requests sequential.

- compare(client, row, lang) runs isolated review, review with English
  neighbors and review with the same neighbors plus four example
  exchanges in the target language. Keep the two good and two bad
  demonstrations distinct from the scored controls.
- fidelity(client, row) asks about meaning more broadly with neighbors
  and no examples. This exploratory arm followed inspection of partial
  results. Use a fresh sample before drawing conclusions about it.
- Score BAD separately on flawed and acceptable drafts. Count invalid
  responses separately. Each check uses temperature zero and up to
  12 output tokens. The reviewer never sees expected labels, adjacent
  translations, speaker metadata or prior verdicts. No edits are applied.

[Results and upstream references](../research/archive/prompts.md#surrounding-english-and-example-exchanges).

## Test examples during initial translation

Use bench/continuity.js with the same reset and sampling settings as the
[review comparison](#compare-surrounding-english-and-examples-during-review).
Read English dialogue from embedded tracks only. The episode 14 experiment
took up to 12 minutes per file and kept tracks with at least 80 parsed cues.
Take 16 cues starting at floor(parsed cue count / 2) minus eight. Keep
speaker metadata as parsed. Pass a subtitle containing that slice to measure.

1. Translate each slice into Russian and French twice per condition.
   Set examples to false or true. Alternate which condition goes first
   across tracks and languages, then reverse the order on the repeat.
   Each demonstration is one six-line user and assistant exchange before
   the real user message. Preserve the actual history and system prompt.
2. Check batch sizes, output count and timing. Reconstruct cue strings
   using subtitle.fromUnits. For each cue, shuffle distinct outputs
   across all four runs together. Grade against the source and neighbors
   before revealing the mapping. Count substantial meaning and clear
   grammar problems separately from uncertain gender or register. Inspect
   matches to distinctive example terms and check both sides of splits.
3. For targeted tests create a fresh buildClient per sentence at temperature
   zero. Use one English text and empty history. Before client.chat, either
   keep the request unchanged or call insertExamples(messages, lang, options)
   from bench/translation-examples.js. For addressControls use default
   examples and { formal: true }. Compare ambiguous and explicit plurals
   separately. Use the two demonstration conditions on opposite sides of
   the plain request, reversing order on alternate sentences.
4. For the Russian gender test use default and { feminine: true } examples.
   Use I and You with each of “forgot the address”, “arrived early”,
   “bought the tickets” and “saw the accident”. Repeat with explicit
   speaker clues (sister, bride, father, boy respectively) or direct
   address (Dad, Grandpa, Mom, Grandma). Score gender-neutral alternatives
   separately from incorrect gender.

[Findings on examples and form of address](../research/archive/prompts.md#examples-during-initial-translation).

## Test history against examples and factual contradictions

Use bench/history-address.js with the same Gemma backend as the
[example comparison](#test-examples-during-initial-translation). Keep the
model calls sequential. For controlled tests use temperature zero, window
mode and two texts per translation. Single-line requests omit history.
Check the final user message for the expected number of history pairs on
each multi-line request. Keep retries and any singleton fallbacks in the
log. Score the final translations.

- For controls(lang), use demonstrate on the chat messages with plain,
  neutral and the address opposite to the prior translation. Score both
  lines together. A plural audience requires plural forms. For family
  dialogue the preferred informal form is a study convention.
- Compare factControls(lang, false) and factControls(lang, true) without
  demonstrations. For the reminder arm keep the damaged history and add
  a translation brief asking Gemma to treat previous translations as
  fallible, verify names, numbers, relationships, negation and direction
  against each current English line, and preserve only supported history.
- Compare withoutRepeats on damaged fact controls and repeatControls
  against the unfiltered cases. Check the historical pairs separately
  with checkPair, including clean controls. Never include answer labels.
- For embedded evaluation, take up to 12 minutes per English track.
  Starting at floor(parsed cue count / 3), use the first 16-cue window
  with at least four cues containing the word you or your. Run measure
  in reset mode at temperature one with examples false and 'neutral'.
  Alternate which comes first by track. Hide the condition labels and
  randomize the order per passage and language. Review meaning and
  agreement with neighbors. Run checkPair independently on each plain
  source and output cue, joining its lines with spaces. Repeat on changed
  neutral outputs, reusing verdicts for identical pairs.

[Results and limitations](../research/archive/history.md#history-register-and-factual-contradictions).

## Compare paraphrases with misplaced duplicates

Use bench/duplicate-study.js and the Gemma settings from the preceding
history study. For natural data, use measure in reset mode at temperature
one. Select the first 32 parsed cues from each of four fresh episode 16
embedded English ASS streams. Alternate Russian and French across tracks.
Use observeReply to parse each response with parseReply before retries.
Run detectShift on complete mappings, converting history translation
fields to target and lines to source strings. Keep raw replies private.

1. Use controls(lang) for each language. For the first four embedded cues
   at zero-based positions 1, 5, 9 and 13 per track, pair each translated
   cue with a manually paraphrased English source. As a negative control,
   assign the same translation to the next actual English cue. Evaluate
   complete joined cues here, even when the app used separate lines.
2. For each pair, use flagged to identify duplicates eligible for the
   existing safeguard. Call judge sequentially with bilingual false and
   true, caching identical English pairs. The prompt receives no labels.
   Count invalid responses as inconclusive. Use decision to require
   both approvals and matching question status.
3. Test the frozen decision on holdout(lang), keeping the initial set
   separate. Replay the four prior valid retries from factControls in
   bench/history-address.js (Russian index 6 and French 0, 3, 6).
4. For each new paraphrase, replace the target with the next paraphrase's
   translation in the same language, wrapping at the end. Then separately
   substitute a translation of the changed English alternative. Reuse
   only the English verdict and recompute eligibility for each target.
   These are simulated errors. Never use these verdicts to alter a file.

[Results and limitations](../research/archive/history.md#valid-paraphrases-and-misplaced-duplicates).

## Test address during single-line retries

Use bench/retry-address.js with a fresh buildClient in window mode, Gemma
at temperature zero and no glossary. Keep model work sequential. The
experiment uses the normal client's split behavior. Never enable the
simulated replies on a shared or production client.

1. Replay the four eligible factControls from the previous study without
   injecting replies. Classify the historical targets using infer. Compare
   ordinary retries with brief(label) as context on singleton requests.
   Reuse the baseline when the label is UNKNOWN.
2. Run all controls from bench/history-address.js for Russian and French.
   Pass the second history target as duplicate to replay. Each replay
   simulates two failed attempts and then calls Gemma on each original
   English line separately. Compare UNKNOWN, the inferred label and the
   same label with an update callback that calls infer on the first new
   translation. Check both lines for consistent address and lost content.
3. Take up to 12 minutes of embedded English ASS from each of four fresh
   episode 17 files. Choose the first three nonoverlapping four-cue
   windows per track with distinct strings, gaps below three seconds and
   at least one occurrence of you or your in each half. Join lines within
   cues. Alternate Russian and French by window and track.
4. Translate the first pair, then translate the second with the first
   pair as history. Use the first eligible translation from the second
   pair as the simulated duplicate. Compare plain and updated retries.
   Use speaker metadata for review only. Score whether the two meanings
   return to their respective positions separately from overall accuracy.
5. Compare explicit and infer on the history and first retried line.
   For an additional classifier test, use four pairs per language covering
   subject, object, possessive and indirect address. Follow each informal
   or polite sentence with either an affirmative or its opposite-register
   version. Expect UNKNOWN for mixed evidence. This tests the listed
   pronouns only. It does not establish that the listener stayed the same.

[Results and scope](../research/archive/history.md#address-during-single-line-retries).

## Match drafts without showing their timestamps

Use the same reset and sampling settings as the
[duplicate study](#compare-paraphrases-with-misplaced-duplicates). For
each of four fresh episode 18 embedded English ASS tracks, translate
the first 24 cues, alternating Russian and French. Reassemble full cues
and group consecutive sets of six for review. These review windows may
cross translation batch or scene boundaries.

1. Check the originals for natural timing errors before viewing alerts.
   Use damage from bench/batch-recovery.js for swap, duplicate, shift,
   spill, move and omit on windows starting at zero-based 0 and 12.
   Score differences from the original strings at each position. When
   every draft in one window repeats, retain it separately as a stress
   case and use the next window starting at 18 for the main comparison.
2. Add the six previously labeled Russian failures and repetitionControls
   for both languages. Reuse earlier locate verdicts for known failures.
   For all other cases run locate from bench/span-recovery.js. Run
   coverage on each source and draft pair. Cache exact pairs within a run.
3. Use align in bench/blind-alignment.js. Each request shows the ordered
   English window and one complete translated draft with no assigned ID
   or neighboring translations. Gemma maps its content to one or more
   local positions. A negative position denotes partial coverage. Cache
   by exact source window and draft. Accept any single positive match
   with identical English wording, including repeated occurrences.
4. Pass the rows, locate IDs, signed matches and isolated verdicts to
   combine. Score majority and foreignOrConfirmed separately. The latter
   flags any match to a different source or agreement between locate and
   coverage. Count invalid verdicts separately. Never rewrite from these
   classifications.
5. Repeat the three reviews on trials(lang) in bench/fluent-omissions.js.
   Each four-cue set has an intact version and four variants, each with
   one detail removed while keeping the sentence grammatical. Compare
   detections at the changed position and alerts on untouched positions.

[Results and limitations](../research/archive/review.md#matching-drafts-without-showing-their-timestamps).

## Check exact omission evidence and proposed repairs

Use bench/omission-evidence.js with the same local Gemma backend and
sampling settings as the [hidden mapping study](#match-drafts-without-showing-their-timestamps).
For the episode 19 runs, use zero-based cues 48 through 63 from each of
four fresh embedded English ASS tracks. Alternate French and Russian.
Use measure in reset mode, then reassemble the original cue boundaries
and join each cue's lines for the review. Reviewers receive one complete
cue at a time. Never write proposed edits back to the library.

1. For each language take the intact rows once per set from trials in
   bench/fluent-omissions.js. For each damaged variant take only the
   changed row. Add idiomControls for both languages. Keep the correct
   answers and labels outside all prompts.
2. Review the 64 unmodified embedded drafts manually before reading
   model verdicts. For an additional challenge, remove four details per
   track from the drafts while keeping the remaining wording plausible.
   Include time, degree, attribution, objects and short clauses. Retain
   private copies for comparison. These are constructed errors.
3. Run study(client, row, { repairAll: true }) sequentially at temperature
   zero. It compares isolated coverage with an exact English quotation
   request. An empty list means no omission. An invalid response gives
   no evidence. A substring match verifies the quote, not the diagnosis.
   For every valid quote compare repairs with and without the quote.
   Reuse the ordinary repair for each selection policy in candidates.
4. Shuffle distinct wording options before revealing which prompt
   produced each selective edit. Score recovery of the removed detail
   separately from tone, grammar, ambiguity and unnecessary changes.
   Inspect adjacent cues before accepting changes to fragments.
5. Run compare on every changed ordinary repair twice internally, swapping
   A and B. Only the embedded cases include surrounding context, the
   immediately adjacent English lines within the slice. Accept the edit
   in this comparison only if both votes prefer it. Count disagreement,
   ties and malformed results separately. This is a model preference
   experiment. Human review remains necessary.

[Results and limitations](../research/archive/review.md#exact-omission-evidence-and-proposed-repairs).

## Review connected fragments

Use [the omission study settings](#check-exact-omission-evidence-and-proposed-repairs)
with bench/context-repair.js. Keep the model sequential and all drafts
private. Do not apply these proposed edits to subtitle files.

1. Reuse the 64 episode 19 drafts and 16 single-detail omissions. For
   each omission change only the current draft. Keep both neighbors
   unchanged. Also translate zero-based cues 24 through 47 from four
   new episode 20 embedded English ASS streams, alternating French and
   Russian. Reassemble each cue by joining its lines with spaces.
2. Use compare(client, rows, index, prior) for each cue. A row contains
   source, draft and targetLang. Supply prior only when reusing the
   identical isolated repair. English and bilingual review see up to one
   adjacent cue per side within the sample, without filtering scene gaps.
   Both have the same added instructions. Review shuffled distinct outputs
   against the English and neighboring translations before revealing the
   condition. Record recovered details separately from changed strings.
3. Run trials(lang) from bench/fragment-controls.js for RU and FR. Each
   English pair has two plausible translations of the first fragment.
   Cross each with the matching and mismatching second fragment. Cache
   identical requests. Compare the three omission prompts with agree on
   the second fragment. For the embedded check select cues that begin
   with a lowercase English letter or follow a comma, colon or semicolon.
4. Call agree with and without its fourth argument set to true on these
   pairs and on referents(lang) from bench/referent-controls.js. Pass
   only the preceding and current cue. Inspect malformed replies before
   scoring. Accept a standalone JSON array of one nonempty single-line
   string, optionally inside a Markdown code fence.
5. Use consensus to keep an edit only when both parsed proposals match.
   Test on trials(lang, true) after freezing the prompts and rule. Record
   exact matches and review spelling variants separately. Do not assume
   the earlier draft is always correct or that two prompts on the same
   model provide independent judgments.

[Results and limitations](../research/archive/review.md#reviewing-connected-fragments).

## Stress test grammar review

1. Use controls('RU') and controls('FR') from bench/grammar-stress.js.
   Each has four three-cue sentences in correct and incorrect versions,
   four wrong earlier drafts and four changes of speaker. Keep expected
   endings and case labels outside prompts.
2. For this run use the first four eligible episode 21 embedded English
   tracks after history checks. Take events 24 through 71 inclusive,
   zero-based, from the first twelve minutes. Alternate Russian and French
   starting with Russian. Use bench/continuity.js reset mode and the same
   local Gemma configuration as the preceding study. Exclude sidecars,
   audio and glossaries. Save source, draft and available speaker per cue.
3. Select a cue after the first if its source starts with a lowercase
   letter or the prior cue ends in a comma, semicolon or colon. Also take
   the first two other changes between nonempty speaker labels per track.
   Include one prior cue and one more if the previous cue meets the same
   punctuation or lowercase rule. Sign labels can also trigger a change.
4. Run compare(client, rows) sequentially. The new prompt sees either
   the whole window, its last two cues, or the whole window with earlier
   drafts omitted. Reuse identical two-cue requests. Review at temperature
   zero. Count exact matches and inspect spelling variants separately.
   For the exploratory rule keep the original unless third and sourceOnly
   agree on a nonempty result. Review adjoining timestamps for moved text.

[Results](../research/archive/review.md#longer-sentences-and-unreliable-history).

## Check subtitle placement

Use bench/cue-placement.js with the preceding study's extraction and
translation settings, advancing to episode 22. Compare the raw reply
against the rendered cue pairs. Also replay zero-based cues 24–28 within
the preceding study's third translated sample as a known failure.

1. Pass [source, draft] pairs to windows per track. Take the first four
   disjoint triples with at least six whitespace-separated words in the
   middle draft. Alternate moving its first half earlier and its second
   half later. Inspect the original placements before scoring.
2. Call check once per triple and again for each zero-based index with
   the same neighbors. Keep invalid replies separate. Use restore on
   changed triples and alerted originals. Compare exact triples and
   inspect alternatives in context. Review calls run sequentially at
   temperature zero through the app client.
3. Call redistribute on each changed triple. It sees no old boundaries.
   Require the same words, punctuation and order after whitespace
   normalization. Repeat on disjoint groups of three after the fourth
   selected window through the end of each sample. Drop incomplete groups.
4. For missing-content controls keep the first draft, split the middle
   draft at half its word count rounded down and replace the last draft
   with the second half. Preserve all three sources. Compare redistribute,
   restore and restore with all drafts empty. Inspect actual omissions,
   displaced text and new meaning errors separately.

[Results](../research/archive/timing.md#detecting-misplaced-subtitle-text).

## Verify reconstructed boundaries

1. Repeat the placement study extraction and baseline with episode 23.
   Use bench/meaning-location.js. Within the first 24 cues of each track
   select disjoint triples with a removable phrase in the middle. This
   study used the following zero-based starts and signed word counts.
   Negative moves a prefix earlier and positive moves a suffix later.

   | Track in extraction order | Start and count pairs |
   | --- | --- |
   | 0 | (5, 2), (8, -1), (11, 3), (17, -4) |
   | 1 | (0, 5), (4, -5), (7, -5), (14, 2) |
   | 2 | (0, -1), (4, 2), (11, 3), (16, -1) |
   | 3 | (1, 3), (4, 3), (11, 2), (15, -2) |

2. Call variants and review on each version plus controls for RU and FR.
   For the known five-cue failure use index 4. Review gives the direct
   classification and two coverage checks. Local yes means intact.
   Local no with joined yes means moved. Two negatives mean missing.
   Record invalid replies separately. Never send labels or original
   boundaries to the splitter.
3. Independently call redistribute from bench/cue-placement.js, then
   verifyChanges on each input. Reuse a split for identical continuous
   text and source arrays. Reject absent, rewritten or unchanged outputs
   and require a positive local check on every changed timestamp.
4. Freeze the rule. For each track t use starts i = 24, 28, …, 44 with
   four cues per window. Set p = (i / 4 + t) modulo 2. Skip windows
   with fewer than four words in draft p + 1. Apply variants to three
   cues starting at p using two words, early when i / 4 is even. Keep
   the fourth cue in its original position. Run step 3 over all four
   cues. Compare proposals with the original translations exactly.

[Results](../research/archive/timing.md#checking-meaning-after-restoring-boundaries).

## Audit complete embedded tracks for timing shifts

1. Follow the preceding study's history, stream and queue checks. For this
   run take the first two eligible season 1 episode 24 English streams.
   Extract the whole embedded subtitle without a time limit. Process every
   parsed event in order using reset mode, Russian then French. Keep raw
   translation diagnostics and rendered lines private. Verify that each
   temporary SRT has the original cue count and timestamps.
2. Build [English, draft] pairs from the original and translated events,
   joining lines within each cue with spaces. Call starts in
   bench/placement-audit.js. Review each four-cue window sequentially
   with inspect. Move two cues at a time, adding the last four cues if
   required to cover the end. Always read the initial drafts. Never
   feed edits into later windows.
3. Count unchanged, invalid, rejected and accepted responses separately.
   Review every proposed edit against both languages. For overlap count
   only windows containing all changed positions. Compare the proposed
   strings before verification, then check whether each proposal passed.
   Count identical edits at identical positions once for viewer impact.
4. Use impact to compare characters per second including spaces and the
   longest line at fixed timestamps. For two lines simulate the existing
   benchmark wrap function. Flag unsupported layouts, speaker changes,
   hard line breaks, formatting and signs separately. The 20 characters
   per second and 42 characters per line measures are diagnostics.
5. For each track, order unchanged windows by starting cue and inspect
   the windows at floor((k + 0.5) × count / 4), k from 0 to 3. Also
   inspect four adjacent pairs contained in unchanged windows with the
   largest absolute change in log source-to-target length ratio. Add
   four to every length before division. Keep pair starts more than three
   positions away from previously sampled starts. Record unrelated
   meaning errors separately. This sample cannot establish recall.

[Results](../research/archive/timing.md#full-episode-timing-audit).

## Compare explicit timestamp groups

1. Use the first four eligible season 2 episode 1 embedded English streams
   after queue, history and metadata checks. Extract the first 12 minutes.
   Use parsed events 24–59 inclusive, zero-based. Alternate RU and FR
   starting with RU. Use the same local Gemma settings as the previous
   study. No sidecars, audio or glossary.
2. Run bench/continuity.js measure in reset mode with default options,
   grouping set to true or join set to 'aligned'. Rotate starting arm
   by track index. Each translation starts with an empty history. For
   grouping, bench/timestamp-groups.js rebuilds line-number groups after
   splitting and adds instructions only to JSON requests with a multiline
   group. Check observed requests, output lines and neighboring cues.
3. Replay study 21 track 2 events 48–52 in the original extract and
   study 24 track 0 events 59–65. Run six times per applicable condition
   including the first replay. Skip further join runs when none qualify.
   For fresh study 25 replay track 2 sample positions 33–35 and track 3
   positions 11–16 four additional times each. Keep isolated replays
   separate from the full passage. Check actual meaning and placement.
4. Use eligible and wrap from bench/cue-study.js to simulate rewrapping
   ordinary translations on these four samples and both full study 24
   translations. Require exact text equality after joining with a space.
   Check every newly fitting cue, and enumerate all word boundaries on
   remaining overflows to see whether two 42-character lines are possible.

[Results](../research/archive/readability.md#explicit-timestamps-versus-joining-before-translation).

## Review question intent

1. Use bench/question-intent.js with the preceding study's local Gemma
   settings. Compare ordinary reset mode in bench/continuity.js with
   intent enabled. Alternate order within each pair of consecutive cases,
   reversing the initial order every two cases. Use a new history per
   passage. Record raw replies and temporary output checks privately.
2. Repeat study 25 track 2 positions 33–35 in Russian and track 3 positions
   11–16 in French six times each. Use aligned joining for the French
   regression. Render the eight original four-cue controls as consecutive
   two-second SRT cues in each language. Join eligible pairs for even
   zero-based control indices in both prompt arms.
3. Use the first four eligible embedded English streams of season 2
   episode 2 after history checks, limited to the first 12 minutes.
   Alternate RU and FR. Take the first four disjoint three-cue windows
   with a question mark in the middle. After these, take disjoint triples
   with a middle question containing how long, many, much, often, far,
   soon, old, late, fast or close, or why, when, where, whose, which,
   what time, what day or what kind. Keep the original line separation.
4. For each ordinary control, keep the second and third drafts and make
   a separate yes/no version of the second draft by removing the requested
   detail. Include both fresh arms' middle drafts, both arms' French
   duration replays and study 25's original joined French duration draft
   plus its four isolated joined repeats. Join rendered lines with a space.
5. Call classify with the draft and English source together. Separately,
   classify each language alone and compare valid labels. Keep invalid
   replies separate. Call repair on every valid disagreement using the
   English classification. Inspect restored information, other wording,
   unnecessary changes and abstentions. Never treat the broad other
   category as evidence of full semantic agreement.

[Results](../research/archive/questions.md#preserving-the-question-and-the-final-thought).

## Check each request in a question

1. Keep the [previous setup](#review-question-intent). Run the RU and FR
   controls from bench/compound-questions.js through the same local Gemma
   model. Keep each English source, full translation and damaged draft
   separate. Classify English once per language case. Run fresh on English
   alone. For even indices compare the damaged draft first, reversing for
   odd indices. Never show either draft to the fresh translator.
2. Use compare to get an independent target label, the old editor's
   proposal if the source label is valid, and a separate paired verdict.
   Collect proposals even on intact drafts for analysis. Count mismatches
   only between two valid labels. A null edit is unavailable. A returned
   draft can mean the editor explicitly declined to revise.
3. Take the first four eligible season 2 episode 3 English embedded
   streams without retained translation jobs. Limit to 12 minutes. Select
   every cue containing double quotes, two question marks, two English
   question words before a question mark, or know, wonder, tell me,
   think, remember or idea before a question mark. Include one neighboring
   cue on each side. Translate each triple separately in reset mode with
   original line breaks at temperature 1. Alternate Russian and French
   by track. Join rendered lines with a space for review. Count only
   questions in the question results.
4. Use restore at temperature 0 on both control drafts, fresh questions
   and the previous 30 warnings. Compare all proposals to the subset
   selected by decision. Count warnings, actual changes, restored requests
   and new damage separately. Check rhetorical replies with the original
   neighboring dialogue visible. Repeated outputs from one question
   remain one source.

[Results](../research/archive/questions.md#questions-with-more-than-one-request).

## Compare quoted lines

1. Save raw replies, temporary SRT validation and translated lines
   privately. Use the same eight-line limit, three-second reset, 12 lines
   of history, no audio or glossary, and a new conversation per triple.
   Keep calls sequential. Check the model and queue between groups.
2. Compare unchanged ASCII quotes to variant from bench/quoted-dialogue.js.
   Replay the earlier French notice, three quoted episode 3 passages and
   the first four original quote controls in both languages. Put each
   control between “Read it again.” and “That is all.” in consecutive
   two-second cues. Alternate order by passage and repeat index for
   three rounds. Repeat both quote styles with aligned joining for the
   five cases whose quoted cue passes the existing eligibility rules.
3. Separately collect distinct two-line English cues from prior embedded
   extracts in reverse study order from 25 through 10. Require no retained
   translation jobs, text ASS or SubRip, one neighbor on both sides,
   ordinary joining eligibility and spansLines. Exclude forced,
   commentary and signs or songs tracks. Use original ASCII quotation
   marks in both arms. Compare reset mode with join disabled to join set
   to 'quoted' in bench/continuity.js. This joins only eligible pairs
   spanning one balanced quotation, mirrors that in the scene description
   and restores two lines using the existing wrap function.
4. Repeat twice in each language, flipping order by index, language and
   round. Shuffle paired drafts before marking misplaced or duplicated
   text, exposed response formatting and unmatched or mismatched quotes.
   Inspect neighbors and raw replies after marking. Count lines over 42
   characters separately. Do not treat a correct cue count as evidence
   that words stayed in their original cue.
5. Check new embedded streams for natural matches before running a
   separate stress test. Use up to 25 minutes of season 2 episode 4
   streams. With reflow, place a break inside an intact quotation at
   the most balanced eligible space. Change only the middle cue of each
   triple. Compare both arms on this same artificial source. Keep these
   counts separate from natural splits and count distinct tracks.

[Results](../research/archive/rendering.md#when-a-quotation-crosses-a-line-break).

## Test repairs after rendering

1. Use bench/rendered-controls.js for Russian and French. Inspect the
   draft arrays before flattening any internal newlines. Compare inspect
   and localCopyFix in bench/rendered-dialogue.js with the later screen,
   patch and vet checks. Retain the intact counterpart for scoring only.
2. Replay both earlier arms of the ten natural quotations, eight artificial
   breaks, the straight and curly mark trials with and without joining,
   the 24 episode 3 windows and both arms of the 17 later episode 2
   questions. Include neighboring cues. Keep repeated examples labeled.
3. Use the first five eligible season 2 episode 5 English streams with
   empty retained translation history. Exclude commentary, forced, sign
   and song tracks. Use the first 12 minutes, with two SubRip and three
   ASS tracks in this run. Translate the first 100 cues in reset mode
   per track, alternating Russian and French. Reverse the languages and
   reset history for the remainder. Use the preceding study's Gemma
   settings. Review balanced and unmatched quotation marks, stray
   delimiters, newlines, speaker turns and repetitions separately.
4. On the first screen's warnings compare retry in edit and translate
   modes, alternating order. Keep both English neighbors when available.
   Give neither method the intact translation. Check the format before
   reviewing shuffled proposals. Apply vet separately. Score meaning,
   gender, address and actual changes even on proposals that pass.
5. For each unflagged two-line draft in the later sample, inject a copy
   of both lines into either output entry in turn, separated by a newline.
   In a third variant append the number and text fields with the second
   translation inside the first string. Count exact recoveries separately
   from rejected drafts. Keep the original draft immutable.
6. Use spill to find a source quotation whose closing mark appears in the
   next translated cue. Run recover and regenerate from bench/batch-recovery.js
   on both adjacent rows at temperature zero. Compare the same methods on
   spillControls. Withhold intact drafts and alternate request order.

[Results](../research/archive/rendering.md#selective-retries-for-damaged-dialogue).

## Compare thinking with context and speech

1. Set up [Gemma and the companion](model-setup.md). Use the same
   English embedded streams in all conditions. Require empty retained
   translation history, exclude forced, commentary and sign tracks and
   check the original audio language with ffprobe. Do not use sidecars.
   The reported comparison used the first four eligible season 2 episode
   6 streams, alternating RU and FR, in the first 12 minutes of each.
2. Use speechPlan on the full extract. After the first minute, select
   the first four consecutive eligible cues with at most two lines each,
   ending before 178 seconds and with gaps no longer than three seconds.
   For a second passage after the first, prefer the most printed lines up
   to eight, then the most wrapped cues, then questions and personal
   pronouns. Require at least three eligible cues and the same time
   and gap limits. Choose from the English source before seeing outputs.
3. Generate a profile once per track from sampleLines and generateContext
   with thinking off. Normalize with stripConflictingNoTranslate. Keep
   the same profile for all context conditions. Use the first three
   minutes of the matching soundtrack, resampled to mono 16 kHz. Run
   the app’s transcribe step with Qwen3-ASR-1.7B and map nonempty
   results to the original event indices. Keep the speech input fixed.
   Release the speech group before translation and confirm Gemma is ready.
4. In bench/thinking-audio.js use conditions with track index on the
   first pass and track index plus three on the later passages. Use run
   with the subtitle, targetLang, profile and transcript containing
   language and byEvent. Use Conversation with resets at three seconds,
   a fresh conversation per passage, 12 history lines, 32,768 tokens,
   eight lines per request, temperature 1, top P 0.95 and top K 64.
   Compare subtitles, profile, and profile with recognized speech.
   Run each with both thinking off and low. Keep requests sequential.
5. Record counts with observe. Check actual effort, whether the server
   returned a reasoning field, output limits, speech entries and retries.
   Do not record private reasoning. Count speech on first attempts to
   avoid counting repeated calls twice. Reopen temporary SRTs and check
   cue counts and timestamps. Compare shuffled drafts with the English
   and speech evidence. Count changed cues separately from quality.
   The study used one translation per condition for each passage.

[Results](../research/archive/thinking-and-audio.md).

## Compare context size and actual history

1. Reuse the four longer passages, generated profiles and speech inputs
   from the [thinking comparison](#compare-thinking-with-context-and-speech).
   Set thinking off, temperature zero, seed 29 and eight lines per request.
   Record the line cap, actual request count, included speech, number of
   history pairs, prompt tokens and finish reason. Compare request bodies
   for equality without publishing them.
2. For the app budget test keep PolyStrata fixed. Change contextTokens
   between 4,096, 8,192, 32,768 and 131,072 while keeping historyLines
   at 12. Only use budgets supported by the server. Repeat 4,096 with
   history length 2 and 6. Zero is an additional benchmark control
   outside the saved backend range. Compare the predicted limits from
   plan in bench/context-size.js with the pipeline requests.
3. Separately load the same Gemma weights on an isolated llama.cpp server
   at 4,096, 8,192, 32,768, 65,536 and 131,072 tokens, one slot at a time.
   Check the actual slot size before each test. Use identical weights,
   Q8_0 key and value caches, flash attention, 14 CPU expert layers,
   the same template, and no draft model or thinking. Use an identical
   app request at every size. For these short probes we froze planning
   at 8,192 and verified all inputs plus the 2,048-token answer allowance
   fit even the 4,096 slot. Do not overstate capacity in saved settings.
   Restore the previous profile after the isolated tests.
4. For the history experiment use the [five earlier 100-cue drafts](#test-repairs-after-rendering).
   Select a suffix of up to eight printed lines with tail, starting on a
   cue boundary. Use historyTrial to translate only that suffix with
   the previous 2, 12 and 60 verified source and draft pairs from the
   same run. Rotate order by track, keep the 128K budget and leave out
   the generated profile and speech. Verify how many pairs reached the
   model. Count changes per cue and review meaning separately.

[Results](../research/archive/context-size.md).

## Longer conversations with recognized speech

Follow [the six-condition setup](#compare-thinking-with-context-and-speech)
using four fresh embedded English tracks. Use two Japanese and two English
soundtracks, one of each per target language (French and Russian). Keep
external subtitles out of the test. Generate one profile per track from
the first 12 minutes and freeze the recognized speech and profile across
runs. For study 31 we used Qwen3-ASR-1.7B and Gemma 4 26B A4B QAT UD Q4_K_XL.

1. Before translation, enumerate contiguous passages ending before 178 s
   with gaps of at most three seconds. Include only speech-eligible cues
   with one or two printed lines. Maximize printed lines up to 16, then
   the number of two-line cues, then prefer the earliest start.
2. Choose four meaning checks per passage before reading any draft.
   Keep judgments about punctuation, register and fluency separate.
3. Use `conditions(trackIndex)` and `run` in
   [thinking-audio.js](../bench/thinking-audio.js) sequentially. Set the
   app budget to 8192, max lines to 8, history to 12, temperature to 1,
   top P to 0.95, top K to 64 and seed to 31. Use Conversation with a
   three-second scene reset. Keep history within each passage. Start
   each condition with an empty history.
4. Shuffle the six drafts separately for each passage. Compare the
   rendered dialogue against embedded English, consulting recognized
   speech for context. Save judgments before revealing settings.
   Count speech hints on the first request of each batch so retries
   cannot inflate coverage. Count reasoning and finish status on every call.
5. To test a smaller app budget, repeat context plus speech with thinking
   off at 4096. Compare 12 and six history lines with a third run using
   12 and `adaptive: true` on the condition. The [experimental planner](../bench/history-budget.js)
   computes initial limits without placeholder history, then drops oldest
   entries as needed using estimated prompt size. Inspect `planning` for
   available and retained rows. Check actual token counts separately.
   An app budget does not constrain the physical server window.

## Test whether Gemma follows older evidence

Use [the station controls](../bench/distant-history.js) with the same
Gemma profile as the longer conversation study. These are original
English and Russian controls, so no library files are needed.

1. Call `sample(version, mode)` for versions 0 and 1. Separate
   `historyLines` from the request and pass that number to `buildClient`
   with Conversation mode (`window`), seed 32, 8192 context tokens and
   thinking off or low. Give the rest to `client.translate` directly.
   This isolates the client's history limit from app batch planning.
2. Run recent, distant, clipped, selected and eight in order. Run off
   before low for version 0 and reverse the order for version 1. For
   clipped, the outgoing JSON is identical across versions, so reuse
   one reply per thinking setting. The mock test verifies this equality.
3. Record the number of history rows in the final user message and
   [observe](../bench/thinking-audio.js) usage, reasoning and stop status.
   Do not log model reasoning. Inspect the seven final translations.
4. Require both past-tense verbs to match the speaker, both map questions
   to match the form of address, the exact established name spelling,
   and the cousin's gender. For each of these four tests, credit a
   distinction only when **both** variants match. Separately require
   plural address on the last line even after informal singular.
   Inspect other wording and report limitations of the controls.

5. Repeat the selected condition with `singleChange(factor)` for
   speaker, listener, name and relative, using off then low. Compare
   each with selected version 0. Check the other three decisions too.
6. For the follow-up, pair version 0 with the speaker-only change at
   seeds 32 through 38 with thinking off. Reuse the first two seed 32
   results. Alternate which version goes first, starting with version 0
   on even seeds. Repeat with the following sentence group appended to
   the system message after a newline. Score both map questions together
   and inspect the plural switch and the other three decisions.

> Track the speaker and the listener separately. When the listener is
> unchanged, keep the form of address established in the translation
> history. Follow new audience cues in the current dialogue.

For the separate photo scene, use the same two prompts with thinking off
and history limit 12. Use seed 39 in ordinary then modified order and
40 in reverse. Give the scene note “A photographer speaks to one person,
then explicitly addresses someone else.” Use these two history entries.

| Source | French | Russian |
| --- | --- | --- |
| I have your photo. | J’ai votre photo. / J’ai ta photo. | У меня ваша фотография. / У меня твоя фотография. |
| The light was perfect. | La lumière était parfaite. | Свет был идеальным. |

Start with “Did you like the picture?” and “Would you like another copy?”
For a formal start add “Mom, can you hold this for me?” and “Put it in
your purse.” For informal add “Everyone, move a little closer.” and
“Look at the camera.” Check both initial questions against the first
history row, then both following lines against the new listener.
The family control assumes familiar singular address.

## Compare listener prompts on embedded dialogue

Use the [longer conversation setup](#longer-conversations-with-recognized-speech)
with seed 33. For study 33 we chose four unfamiliar embedded English
exchanges before translating. Each offered two consecutive batches
without a scene reset. The passages had 8, 11, 13 and 9 cues. Three
soundtracks were Japanese and one English. We used Russian for passages
one and three and French for two and four. No manual speech edits.

1. Start each passage with a new in-memory `openingReplies: new Map()`
   on the sample passed to `run` in [thinking-audio.js](../bench/thinking-audio.js).
   Keep the map private to that passage and backend. Reuse it for the
   eight conditions. Use the plain and audio arms of `conditions(index)`
   with thinking off and low. Audio includes generated context.
2. For each condition set `listenerTrial` to false then true. Reverse
   that order for every second passage. Both settings use thinking off
   on the opening. The first identical opening request supplies the
   cached reply. The second batch receives the requested thinking
   setting and, if enabled, the study 32 instruction. Omit the option
   entirely to restore normal thinking behavior throughout.
3. Check the rendered opening is identical within each input type.
   Confirm the subsequent request contains its history. Match final
   batches by cue and verify reasoning, speech coverage, stop reason,
   timing and warnings. Count actual requests separately from cache hits.
4. Shuffle the eight drafts per passage, recording meaning and form of
   address before revealing settings. Do not assign an error to a
   plausible choice of register without evidence of who is listening.
   Check unrelated details too, including lost clauses or a change of
   speaker. One sample per setting cannot isolate sampling noise.

## Isolate speech disagreements

Study 34 uses the same four [embedded passages](#compare-listener-prompts-on-embedded-dialogue)
and frozen profiles and transcripts as study 33. Use seed 34, the
context and audio arms of `conditions(index)`, both efforts and
`listenerTrial: false`. Keep a single opening cache per passage. Remove
speech entries for the first 4, 7, 8 and 6 cues respectively from the
transcript before calling the benchmark. Verify the opening and its
history length match across all four conditions. Score only the final
16 cues, shuffling outputs within each passage. The speech condition
includes the application's usual instructions for handling speech.

### Original disagreement controls

The [control module](../bench/speech-conflicts.js) includes two possible
readings and two different supporting lines per situation. These are
invented English transcript fields. No speech recognizer is involved.

1. Run `sample(version, reversed, targetLang)` for both versions, both
   reversal settings and RU and FR. Use `buildClient` and `translate`
   directly with Conversation, 8192 tokens, eight lines, temperature 1,
   top P 0.95, top K 64, seed 34. Use the returned request only. Keep
   the answer key private. Repeat with thinking off and low.
2. Compare normal translation with `reconcile(messages)` immediately
   before `client.chat`. This changes the instruction giving speech
   priority. Keep all other instructions and the dialogue identical.
   Run ordinary first when version plus reversal is even, modified
   first otherwise.
3. Score the four disputed facts against the next line. For version 0
   expect first mistake, 15 tickets, unlocked gate and a man lending
   his car to a woman. For version 1 expect only mistake, 50 tickets,
   locked gate and a woman lending her car to a man. Count a correct
   reading anywhere in the draft and separately at its intended time.
   Inspect supporting lines and the roles in the return of the car.
4. For the separate check, use `compare` on each distinct disagreement
   with thinking off and temperature zero. Supply both readings and
   their shared next line, then swap the two readings. Require agreement
   on the same wording. Reuse each verdict across target languages and
   source reversals. On abstention keep the subtitle. Translate the
   resulting eight lines without speech, thinking off. Also run the
   eight holdout comparisons without translating, withholding the
   expected answer. Do not infer a safe real-world correction rate
   from controls with disagreement positions supplied in advance.

## Compare speech priority on actual transcripts

For study 35, repeat the [fixed opening procedure](#isolate-speech-disagreements)
with seed 35 and only the audio arm. For both thinking settings compare
`reconcileSpeech: false` and `true`. Start with the ordinary prompt on
even zero-based track numbers with thinking off and on odd tracks with
low thinking. Keep `listenerTrial: false` and reuse one opening cache
per passage. Verify equal rendered openings, identical numbers of prior
lines, full speech coverage and normal completion. Compare shuffled
continuations with the embedded text and the frozen transcript.

Report the four earlier passages separately from four new tracks.
For the new tracks, take two Japanese and two English soundtracks,
paired with embedded English dialogue. Translate the first track in
each audio language to French and the second to Russian. Exclude opening
lyrics and overlapping sign text before choosing the passage. Apply
the [speech eligibility and gap limits](#longer-conversations-with-recognized-speech).
Pack whole cues up to eight printed lines for the opening. Require
another two to eight printed lines for the continuation. Prefer the
continuation with the most cues containing at least one of the following
English words, a negative contraction or a number.

> not, no, never, only, first, last, none, nobody, nothing, without,
> before, after, one, two, three, he, she, her, his, him, they, them,
> their, mine, yours, our, my

Break ties by more continuation cues, then more printed lines in the
whole passage, then earliest start. Freeze a list of facts before
reading drafts. When the transcript appears shifted, score the fact at
its original timestamp and also check whether it appears elsewhere.
Do not assume that the recognized words are a verified transcription.

## Review English left in a translated cue

Study 36 used [wrong-language.js](../bench/wrong-language.js) and
[original controls](../bench/language-controls.js). It covers English
into French and Russian only. Run from the repository root with
`node --test test/wrong-language.test.js` for offline checks.

1. Match saved printed lines to the embedded English by event and line
   index. Use the main and smaller-budget results of study 31, the
   matched drafts from studies 33–35 and the study 35 glossary follow-up.
   Do not include the abandoned pilot. Count unique source, draft and
   target-language triples separately from repeated lines.
2. Compare the client's `detectEcho` with `candidates` on unmodified
   drafts. For a separate exact-copy check, take one draft per track
   and printed source position. Replace one line at a time with its
   source, keeping other text unchanged. These artificial copies may
   include short fragments or legitimate English.
3. Run `controls(lang)` for FR and RU. Pass the source and draft
   arrays, target language and surrounding source dialogue to `retry`
   for each candidate, withholding its test category. For the real
   example use one preceding and one following event. Keep all other
   lines unchanged. Count usable proposals, then inspect meaning and
   unintended edits separately. Use the same Gemma profile, 8K app
   budget, temperature zero, seed 36 and 2048 maximum response tokens.
4. Use thinking off for all flagged controls. For a small low-thinking
   comparison use indices 0, 4, 8, 17 and 25 and the natural example.
   Repeat the natural example with requested seeds 36 and 37. These
   repetitions at temperature zero are not independent observations.
5. After the initial review, try `paraphrases` as a stricter filter.
   Reuse the first proposals where inputs match. Run the new
   `holdout(lang)` examples through the stricter filter and retry
   surviving lines with thinking off. Compare ordinary dialogue with
   the intentional English cases. Count abstentions separately from
   successful translations. Avoid applying proposals to library files.
6. As a separate diagnostic, call `ordinarySpeech` with thinking off
   on every initial candidate in both sets and the real example. The
   request contains the two text versions and neighboring dialogue,
   without a language or category label. Use one call per distinct input
   across languages. Only an exact TRANSLATE reply passes. Count decisions
   separately from edits and intersect them with the stricter filter.

## Glossary alternatives and repeated meanings

[Results and limitations](../research/archive/history.md#when-a-glossary-offers-two-translations)

Use [glossary-choices.js](../bench/glossary-choices.js) with the same local
Gemma backend as the [thinking and audio study](../research/archive/thinking-and-audio.md).
Keep the queue idle and run one request at a time. Save only final answers
and request counts locally. The invented cases need no media files.

1. Build a client with thinking off, an 8,192-token window and requested
   seed 37. For each of FR and RU, pass each item from `cases(lang)`
   to `review(client, item)`. Save the result by index. The review uses
   temperature zero and swaps the options. Compare the selected term
   against `expected` only after both calls. Null means that a single
   translation would be unsafe. Also run `protectedCases()`. Report skips,
   abstentions and decisions separately.
2. Repeat with `secondUse(lang)`. Pair these results in order with the
   single-meaning cases from step 1. Call `consensus(entry, [first, second], 2)`.
   For a mixed pair, combine the first two separate decisions in each
   group of three from step 1 and compare with the third, joint decision.
   These are reused observations. Never pass the reference answer to Gemma.
3. For version 0 then 1, take the corresponding item in each group of
   three. Map its source word to the original single-example review result.
   Call `passage(lang, version, mode, decisions)` with modes `original`,
   `omit` and `review`. Reverse that order for version 1. The review arm
   leaves out unresolved terms. Keep the synopsis in all three arms.
4. Use `run` from [thinking-audio.js](../bench/thinking-audio.js) with
   kind `context`, once with thinking off and once with low throughout.
   Set maxLines to 6, historyLines to 12, temperature to 1, top P to
   0.95 and top K to 64. Keep the same seed and window. Check for two
   batches of six, six history rows in the second, returned reasoning
   indicators for low and a successful SRT round trip. Include retries
   in request counts. Score the intended noun meaning in each batch,
   allowing synonyms and inflections. Check grammar separately.
5. To isolate history with thinking off, use `measure` from
   [continuity.js](../bench/continuity.js) with the same passage and
   backend. Compare mode `split` for no conversation pairs with mode
   `reset` and `sourceHistory: true` for English history. The latter removes
   previous translations from the JSON sent to Gemma and updates the
   history description. Internal validation still sees the paired history.
   Both keep earlier English in the app's brief. Repeat `split` with
   `profile.window = { previousLines: 0 }` to remove that clue too.
   Compare first batches before attributing changes to history.
6. For a natural check, use only automatically generated alternatives
   from the fresh embedded passages in the speech priority study.
   Compare the whole source passage with separate windows of one cue
   on either side of each mention. In a copy of the profile, apply the
   whole-passage choice and rerun the original context and speech
   comparison at seed 35. Keep the shared opening with thinking off
   within each condition. Review singular and plural mentions and look
   for unrelated regressions. Never rewrite a saved profile or subtitle.

## Low thinking on the first batch

[Study 38 results](../research/archive/thinking-and-audio.md#low-thinking-on-the-first-batch)

1. Use fresh embedded English dialogue with a verified audio stream.
   Exclude forced tracks, commentary, previous translation jobs and
   sidecars. For this run, sample the first 12 minutes for a profile.
   Within the first five minutes, prefer two consecutive batches with
   repeated words of at least four letters, excluding common words.
   Keep whole cues, no scene gap over three seconds and at most eight
   lines per batch. Three passages had 8 + 8 lines. The shorter one
   had 8 + 4. Stop selection before viewing any translation.
2. Freeze one generated profile and one speech transcript per passage.
   Use the speech windows for both batches. Keep speech hints outside
   the text-only comparisons. Review the embedded source and write down
   two related checks spanning the boundary plus four other checks per
   passage. Include negation, quantities, relationships or actions.
3. Run the six `conditions(index)` in [thinking-audio.js](../bench/thinking-audio.js)
   with `openingOnly: true`. Leave listener trials unset. The three
   inputs are ordinary dialogue, generated profile, and generated
   profile with recognized speech. Each uses off or low for requests
   without history. Requests with history always use off. Use the same
   8K setup as study 37, eight lines per batch and requested seed 38.
   Verify exactly two batches, nonempty history on the continuation,
   effort indicators and speech coverage. Inspect retries separately.
4. Shuffle the six completed files independently per passage. Group
   identical cue text and score each check against the source before
   revealing the order. Accept paraphrases. Also flag unrelated losses
   and inconsistent wording. Compare the source with speech if they
   appear to disagree. Keep the clips temporary and the reports anonymous.

## Quantities and selective review

[Study 39 results](../research/archive/review.md#quantities-and-selective-review)

Use [quantities.js](../bench/quantities.js) with the local study 38 backend
at requested seed 39. All new lines are invented. The only library
comparison reuses saved embedded dialogue from study 38.

1. Send `sample(lang, batch)` for FR and RU, batches 0 and 1, separately
   through [run](../bench/thinking-audio.js) with kind `plain`. Test off
   and low on each batch, alternating which runs first. Use eight lines
   per request, an 8K window and the ordinary prompt. Inspect each final
   line against the interpretation in `items`. Never send the key.
2. Call `review(client, row)` on each of `controls(lang)` in both
   languages. The reviewer uses thinking off and temperature zero.
   Record proposals, unchanged lines and abstentions separately. Inspect
   whether the proposed text actually restores the relationship. Include
   both intact and deliberately altered drafts. Also review all 64
   translations from step 1. These cover related material, so report
   them separately from the controls.
3. Reuse all twelve versions of the short competition rule from study
   38, including the repeats without the malformed glossary entry.
   Supply one embedded source cue on each side in `neighbors`. Cache
   identical requests. Count both unique drafts and appearances.
4. As a follow-up, call `explain(client, row)` with thinking off and
   then low. Use one explanation per distinct English source and its
   neighbors, shared between languages and drafts. The writer sees no
   translation. Pass its final sentence as the optional third argument
   of `review`, with reviewer thinking still off. Reuse direct decisions
   if the note is unavailable. Compare the 32 controls, 12 competition
   drafts and four translations of the score margin where direct review
   suggested changes. These last two sets were selected after review.
   Check actual corrections manually, with no edits to any saved subtitles.
5. For a separate generation comparison, call `render(client, row, note)`
   at temperature zero with thinking off. Send one request per distinct
   language and source for the controls, the game rule and the margin
   example. Keep the same neighbors and withhold both the draft and the
   error label. Compare no note with the two notes from step 4. Alternate
   the order between sources. Report generation separately from whether
   review would have triggered it. Do not accept a draft and a correction
   joined by an arrow as a complete subtitle.

## Independent factual questions

[Study 40 results](../research/archive/review.md#independent-factual-questions)

Use [factual-review.js](../bench/factual-review.js) with Gemma, temperature
zero, requested seed 40 and an 8,192-token window. Keep requests sequential.

1. Combine `cases('FR')` and `cases('RU')` in order. For each row,
   run the direct [quantity reviewer](../bench/quantities.js) with
   thinking off. Compare with `ask(client, line, question)` on the
   original English and on the draft in separate conversations. Reuse
   the same English answer for identical source and question pairs.
   Only opposite definite answers count as a flag. Count unknown or
   malformed replies as abstentions, even if both replies match.
2. Repeat the question test with `prior` in place of `cases`. Compare
   against the saved direct decisions from study 39. Each source has
   a fixed English question. Treat this as a repeat on familiar cases.
3. For the fresh set, replace the fixed question with `generate` from
   the source alone, once with thinking off and once with low. Answer
   separately with thinking off. If no question passes the format
   check, abstain on every draft for that source. Include the saved
   competition cue from study 39 as a separate diagnostic, using the
   isolated cue and no neighbors. Reuse identical drafts. The direct
   reviewer in study 39 had neighbors, so avoid ranking the methods
   against each other on that cue.
4. For each of the fresh and prior sets separately, send the fixed
   questions through `groups` and `answerGroup` with thinking off and
   low. Run both settings on the same groups, alternating order. The
   first group contains unique English sources. Each language then has
   two groups with different drafts of each source. Never put two
   competing drafts together. Map answers back by row number and report
   invalid labels. This changes both the prompt format and group size.
5. Count flags on planted errors, flags on intact paraphrases and
   abstentions separately. Check that unknown answers reflect uncertainty
   in the dialogue. Inspect proposed rewrites manually. The factual
   comparison never changes subtitle text.
6. The first grouped run required bare JSON and rejected all 20 replies.
   Repeat it while retaining only final labels and their formatting,
   without private reasoning. Use `parseGroup` on the repeat. It also
   accepts a single Markdown block around the object. Reject extra
   commentary, missing row numbers and malformed JSON. Count formatting
   failures separately from model judgments. Only the repeat was scored.
7. On the new set, use `shuffledGroups(rows, false)` to change only
   the order within each group. Repeat the fixed questions with low
   answers. Then substitute the questions generated with low thinking,
   leaving missing questions null. Test answers with thinking off and
   low, counting missing questions as abstentions.
8. For fixed questions, call `shuffledGroups(rows)` with its default
   mixing enabled. Reuse the identical shuffled English answers and
   repeat the four translated groups with low thinking. Each group has
   four expected YES, four NO and one UNKNOWN. Inspect both absolute
   answers and disagreements. Fixed questions and generated ones may
   have different correct answers for the same line.

## Factual review on embedded dialogue

[Study 41 results](../research/archive/review.md#factual-review-on-embedded-dialogue)

Use the [study 40 question writer and answer format](../bench/factual-review.js)
with [dialogue-facts.js](../bench/dialogue-facts.js). The private subtitle
files and voice clips stay outside the repository.

1. Find unused embedded English dialogue with one Japanese and one English
   audio stream across two files. Check the queue and retained history.
   Skip forced, commentary and signs-only tracks. Use the first 12 minutes
   for profile sampling. Within the first five minutes, select a continuous
   passage of six to eight lines with at least four spoken cues. Prefer
   dialogue with people, negations and comparisons. Exclude scene gaps over
   three seconds. Keep whole cues and original timings.
2. Before reading output, select four facts per passage and write one
   contrasting target line per fact. Use one target language per passage.
   Run all six `conditions(index)` through [thinking-audio.js](../bench/thinking-audio.js)
   with seed 41, 8K window and eight lines per batch. Generate the profile
   once and reuse the same cue-aligned speech across settings. Review the
   six drafts in randomized order per passage against the original source.
   Score the selected facts separately from unrelated flaws. If a fact
   fails in a model draft, record it rather than treating it as intact.
3. Use the profile plus speech and low thinking output for the review
   comparison. Keep the alternate drafts separate. For each fact call
   `generate(client, source)` with low thinking and the study 40 settings
   (temperature zero and seed 40). Repeat with a third argument
   `{ before, after }` containing the immediately adjacent English cues
   inside the selected passage. Use empty strings at passage boundaries.
   Only the question writer sees the neighbors.
4. Give `plan` a list of objects with `source`, `lang`, `question`,
   `intact` and `changed`. Preserve null questions. Run `answerGroup`
   with low thinking separately on each nonempty batch. Use an empty
   array for an empty batch. Pass the plan and answer arrays to
   `evaluate`. Count flags, agreements and abstentions for each
   draft type. Inspect whether the generated question actually checks
   the changed detail.
5. Compare with `direct(client, row)` using thinking off on each row.
   This general meaning check differs from study 39’s quantity-specific
   rewrite request. A flag is a decision to inspect a subtitle. No arm
   writes a correction to the library.

## Specificity and timing

[Study 42 results](../research/archive/review.md#specificity-and-timing)

Use [detail-review.js](../bench/detail-review.js) with the local Gemma
profile, 8K window, requested seed 42 and temperature zero. Run each
request separately and sequentially. Save only final text and request
counts in the private research directory.

1. For `cases('FR')` and `cases('RU')`, call `check(client, row, false)`
   and `check(client, row, true)` with thinking off. Alternate which
   runs first. Each receives the same preceding English line when
   available. The flag changes the review instruction. Keep the
   category and example number out of the messages.
2. For the saved dialogue comparison, use the final Russian cue in
   study 41 across all six drafts. Also select eight cues containing
   English time expressions from the embedded tracks in studies 31,
   33, 35, 38 and 41. Use the original profile and speech settings,
   without listener or speech prompt revisions. Compare the saved
   off and low variants. Earlier studies applied low thinking to
   different parts of a passage. Keep those outputs as review cases,
   without inferring which thinking setting translates better.
3. Run `repair(client, row)` independently with thinking off on every
   draft so that missed opportunities are visible. Inspect proposals
   before counting a successful correction. To simulate selective
   review, count only proposals on rows flagged by the chosen reviewer.
   Reuse identical source, preceding line, draft and language tuples.
   Never change the source files.
4. Repeat repair with low thinking on the firearm example and the two
   observed timing errors with their corresponding alternate drafts.
   These cases were selected after seeing the errors. Count changes in
   accurate terms and errors introduced elsewhere in the line.
5. For `contrasts(lang)`, reuse the focused review when inputs match.
   Compare it with `evidence(client, row)` using thinking off. The
   previous line is either neutral, supportive or explicitly rules out
   a detail mentioned in it. Report the three conditions separately.
6. For the [AI SubContext comparison](../research/archive/other-projects.md),
   apply `windowed(row, events, index)` to the same saved cues. Use
   the original passage boundaries and up to five English cues before
   and after the current one. Run the general check and separate repair
   again with thinking off. Keep the draft fixed and exclude speech,
   the generated profile and earlier translations. Compare flags and
   edits separately. The earlier context was a single string. The
   wider version uses two arrays, so the wire format also changes.

## Choosing examples and screening speech

For studies 43–44 use Gemma 4 26B A4B QAT UD Q4_K_XL at 8K with
seed 43, temperature 1, top P 0.95, top K 64 and eight lines per batch.
Run serially. Prepare a generated profile from the first 12 minutes and
freeze one Qwen3-ASR transcript per episode. Select a continuous block
of six to eight lines in the first five minutes with at least four complete
cues and gaps up to three seconds. Favor references to people, negations
and comparisons before viewing any translation. Keep the media private.

1. For [study 43](../research/archive/prompts.md#choosing-examples-by-dialogue),
   call `run` in `bench/thinking-audio.js` for each setting from
   `conditions(episodeIndex)`. Rotate `exampleMode` through `none`,
   `matched` and `unrelated`, starting at (episode index + setting index)
   modulo three. Rank the 12 categories in `bench/relevant-examples.js`
   by matching lines, breaking ties by bank order. For each of the top
   two use a distinct nonmatching pair closest in combined character
   length as a control. Count prompt tokens before retries separately.
2. Predetermine six facts per passage. Hide settings and group identical
   translations by cue for grading. Flag additions separately. Repeat
   with `sample(lang)` for FR and RU using plain translation, both
   effort levels and all three example modes. Check the relations in
   `contrasts`. Never send the answer key.
3. For [study 44](../research/archive/thinking-and-audio.md#screening-speech-before-translation)
   reuse the no-example drafts. With each effort level call `screen`
   in `bench/speech-evidence.js` on whole cues and frozen speech using
   the same client settings, temperature zero and 2,048 output tokens.
   Pass the selected transcript to the audio condition at the same
   effort. Use profile alone if the selection is empty. Reject malformed
   selections. Inspect which hints survived as well as the final text.
4. Compare profile alone, full speech and screened speech with
   `control(0, 'FR')` and `control(1, 'RU')`. Check each first line
   against the following line. If evidence is neutral, measure whether
   the translation follows the subtitle. Report paraphrases separately.
5. For the follow-up, use `control(0, 'RU', true)` and
   `control(1, 'FR', true)`. Reverse the order of exchanges and swap
   subtitle and speech only on the two resolvable claims in each group.
   Keep the evidence lines unchanged. This also switches target language,
   so the repeat checks robustness without isolating the cause of a change.
   Count each direction separately and inspect the translated evidence
   for new contradictions.

## Comparing evidence without source labels

For [study 45](../research/archive/thinking-and-audio.md#independent-clues-and-direct-comparison)
use the study 43 model settings. Use the eight original exchanges in
`bench/speech-evidence.js` and the separate eight in
`bench/independent-clues.js`. Each row contains the subtitle, the
alternative speech, the following line and a verdict for scoring only.

1. For each set and effort, call `infer` with just the eight following
   lines. Use temperature zero and a 3,072 token output limit for all
   decisions. Check the response contains a string for each row.
2. Call `decide` twice, swapping A and B. Compare using inferred facts
   with using the original following lines directly. Neither choice has
   a source label. Use `consensus` after mapping positions back to sources.
   Count unknown and inconsistent decisions as misses on supported facts.
   Check that neutral and equivalent cases get no preference.
3. For the new exchanges call `passage(0, 'FR')` and `passage(1, 'RU')`.
   Use all six settings in `bench/thinking-audio.js`. The profile states
   that pairs are separate conversations. Speech here is simulated.
   For each evidence method, pass its eight decisions as the third
   argument to `passage` and run the audio condition at the same effort.
   Keep the common follow-up and only include the disputed hint when
   both orders support speech. Reuse identical requests. Grade the
   translated claim separately from the choice that preceded it.
4. For the embedded follow-up, pair every cue except the last with
   the next embedded cue. Use direct comparison in both orders. Join
   wrapped lines with a space for the decision only. Exclude speech
   on the final cue because there is no following evidence. If no
   speech survives, reuse the corresponding study 43 profile draft.
   Count retained hints as well as facts to detect apparent improvements
   caused by dropping audio.
5. To check whether Gemma used the selected correction, call
   `resolved(index, lang, votes)` with direct decisions. Run profile
   translation at matching effort on a temporary copy with the winning
   English wording in place of each accepted claim. This extra control
   applies only to the invented English examples. It never changes
   media or source files.

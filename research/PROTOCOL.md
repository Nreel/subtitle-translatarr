# Gemma replication protocol · version 1

## Decision

Would changing the translator prevent more meaning errors than it creates?
Keep production unchanged. This is a paired screening study. Require improvement in
both languages on unseen titles, no new major error on a previously correct item,
and independent bilingual review before proposing a default. A tie, missing
comparison or inconsistent ordering means insufficient evidence. Freeze labels
before inspecting the corresponding translations. Record deviations in the report.

## Sampling and separation

* Use [original timed dialogue](datasets/dialogue.json) plus synthetic challenge
  sets in [bench](../bench). A challenge pair has a valid paraphrase and a
  deliberately damaged alternative. Never give the expected answer to the model.
* [Sample](suite/sample.cjs) one file per title in salted hash order. Use only
  English embedded SRT/ASS dialogue. Exclude forced, commentary and likely
  machine or signs tracks. Require at least 100 cues and take the first nine
  eligible cues between 60 and 270 seconds with a wrapped line and no gap over
  three seconds. Stratify by Japanese or English audio. This favors dense
  dialogue and excludes many films and sparse scenes. Embedded English may itself
  be translated. It is the source for fidelity tests, never a target reference.
* In each audio stratum use indices 0 and 1 for development and 2 and 3 for
  confirmation. Alternate French/Russian in opposite orders between strata.
  Keep each passage in one language across all conditions. Lock the confirmation
  set until prototypes are fixed. Never estimate library prevalence from controls.
* Keep raw tracks, clips, transcripts, prompts and replies local under
  `data/research-v1/`. Separate inputs and runs. Keep historic data independent.
  Retain IDs, hashes and aggregate counts in the public record. No sidecars.

## Comparisons and scoring

1. Revisit prior questions using the same passages or the relevant fixed
   challenge pairs. Separate effort, history, profile, reading, repair, and
   speech. Distinguish reduced replications from exact replays. Record exclusions.
2. Compare project-inspired methods only after the first screen. Use the same
   inputs, backend and draft for paired edits. For examples compare matched,
   length-controlled unrelated, and none. Keep evidence separate from rules.
3. Primary endpoint for translations is preservation of four preselected facts
   per passage at their intended cues. Accept paraphrase, including equivalent
   numbers. Record missing, reversed, unsupported and displaced facts. Count
   wrong placement separately from changed meaning. Inspect differences with
   method names hidden. Do not substitute Gemma's opinion for a reference.
   Secondary measures include nonblank text, cue count, exact start/end,
   lines over 42 characters, and cues over 20 characters per second.
4. For review count true flags / damaged, false flags / valid, abstentions
   and invalid outputs. Detection and successful correction are distinct.
   For speech conflicts score agreement with the planted evidence and abstention
   on ambiguous evidence. Score real speech against subtitle facts separately.
5. Show paired wins, losses and ties at passage level. The independent unit
   is the title or original problem, never repeated prompts, translations,
   cues or languages. Report counts by stratum. With four confirmation titles
   even four wins yield two-sided sign-test p = 0.125. No leaderboard, claims
   of significance or pooling multiple exploratory tests. Require a larger
   fresh sample for a recommendation. One AI grader cannot establish human
   fluency, label reliability or generalization.

## Reporting basis

The [NeurIPS checklist](https://neurips.cc/public/guides/PaperChecklist)
motivates explicit settings, limitations, uncertainty and reproducibility.
[Marie et al.](https://aclanthology.org/2021.acl-long.566/) explain why a
metric change alone is weak evidence in translation. [Freitag et al.](https://aclanthology.org/2021.tacl-1.87/)
motivate contextual error annotation with expert review. This study uses
narrow fact checks, with full expert evaluation still required. Report question,
control, change, evidence, failure cases and decision together.

## Execution record

Application code [fe1cb3c](https://github.com/Nreel/subtitle-translatarr/tree/fe1cb3c),
Node 24.23.0, local PolyStrata Gemma 4 26B A4B QAT UD-Q4_K_XL, server
131,072 tokens. Translation requests ask for temperature 1, top-p 0.95,
top-k 64, seed 1701, thinking off, 128,000-token planning allowance, eight
lines and up to twelve accepted history pairs. Check prompts usually request
temperature zero. Backend acceptance does not prove seed reproducibility.
One repeat changes the requested seed to 1702. Calls run serially.
Order rotates by passage. Most cells have one generation. Expect sampling noise.

**Selection amendment before generating real outputs.** The first automatic
selection included a song and an episode title. [The cleanup step](suite/clean.cjs)
excludes cues with music symbols and title styles in affected windows and
takes the next eligible window by the same deterministic rule. Ren1 had no
eligible three-second window, so the next threshold was four seconds.
Rja2 used three seconds. Both original selections are retained privately.
The four confirmation sources were inspected to define facts before translation.
Only their target output was held back. The English subtitle language was fixed.
The audio language is the first qualifying stream, which can be a dub.

**Frozen inputs.** One profile per passage uses the app's sampler over the
entire source track, or the nine synthetic cues, without external metadata.
It is reused across comparisons, including errors. The companion transcribes
the development clips once with Qwen3-ASR-1.7B and the app's speech windows.
No reference translations or vocabulary hints are supplied. The first local
audio preparation attempt stopped on an invalid cache adapter. It produced
no observations. The rerun disabled cache reuse. Synthetic and real ratings
remain separate. All comparisons use text only unless explicitly marked speech.

**Counting rules.** An answer with an unclear probe is scored as a failure
in the conservative tally. Review a distinct target wording once per probe,
with source passage available, before joining it back to methods. The same
wording can receive the same score even if a different error occurs elsewhere.
Report grammar problems outside these probes qualitatively. For ratings use
1–3 as flags, 4–5 as acceptances. For exact restoration count only an exact
match to the authored answer. This undercounts legitimate paraphrases.
A missing or invalid response never earns a successful correction.

**Project comparisons fixed before confirmation.** Use Conversation as the
shared draft, except the natural-language polish uses the dedicated faithful
draft. Compare the editor with and without surrounding source dialogue, and
compare the same generic revision prompt with and without specific suggestions.
For the scene summary use only the first translated batch's English source.
For nearby text use four prior and four following lines without draft history.
Use five original pairs ranked by keyword coverage and a nonmatching set of
five padded to the same character count, including JSON. Token counts may differ.
Skip both insertions if either set cannot be formed. Report effective exposures.
Use separate within-cue and cross-cue joining runs. Require identical cue times
after saving and reloading SRT. A fact moved to an adjacent cue is an error
even with identical timestamps. Use an additional synthetic timing manipulation
when the passage contains no applicable cross-cue sentence.

## Reproduction

From the repository root, use Node 24, ffmpeg and ffprobe. The local service
must match [the profile](suite/common.cjs). Use an idle model and one command
at a time. The research code has no runtime role in the app.

1. Run `node research/suite/controls.cjs`, `node research/suite/repair.cjs`
   and `node research/suite/challenges.cjs`. Use `node research/suite/tally.cjs`
   to recount the detection controls.
2. For synthetic dialogue only, run `node research/suite/prepare.cjs synthetic`,
   then `node research/suite/translate.cjs synthetic`. For real tracks follow
   the collection procedure below. Do not upload private data.
3. Run `node research/suite/prepare.cjs dev` with the local companion URL
   in `RESEARCH_AUDIO_URL` and its token supplied privately through
   `RESEARCH_AUDIO_TOKEN`. Then run `node research/suite/translate.cjs dev`
   and `node research/suite/episode.cjs`. The latter uses the shortest
   development track and overlapping windows of four cues, advancing by two.
4. Run `node research/suite/projects.cjs dev`. Freeze code, labels and comparisons
   before `node research/suite/prepare.cjs confirm` and
   `node research/suite/projects.cjs confirm`. Leave audio variables unset
   for text-only confirmation.
5. Use `node research/suite/blind.cjs S1 S2 S3 S4` or replace the IDs with
   embedded passage IDs. Score each listed variant against its source and
   neighboring cues before looking up the method.

Reusing the same folder resumes saved cells. For an independent repetition,
start with an empty runs directory in a separate copy and preserve the frozen
inputs. Store a new run separately after changing code. Never mix study
versions. Caches check some parameters but cannot detect every helper change.


### Collecting a new embedded sample

In a private checkout use `node research/suite/collect.cjs HOST` with the SSH
alias of your own idle Docker server. The collector expects a container called
`subtitle-translatarr` with state at `/data/state.json`. It reads complete
subtitle tracks and the first 272 seconds of matching audio. Each file must
be MKV. The collector takes the first candidate per title after sorting,
excludes known completed translation paths from the current job history and
skips unavailable or timed-out files. The library and its history change over
time. Use saved inputs to reproduce a run. A new extraction is a new sample.

The private directory `data/research-v1/inputs/` holds the track, audio,
selected cues, profile and transcript per ID. Before generating translations,
create `facts.json` there with an object mapping each real ID to four pairs
of one-based cue number and fact description. Synthetic facts use one-based
display line numbers in the published JSON. Lines 5 and 6 share cue 5.
Each synthetic cue lasts two seconds and starts 2.4 seconds after the previous
one. The timed English input digest in results.csv covers the text and timing
used by the experiment. No titles, transcripts or media files are published.

For extra challenge tests, `node research/suite/followup.cjs` uses an additional
private array in `inputs/mutations.json` after generating development drafts.
Each entry contains the ID, zero-based cue index, exact draft substring,
deliberately wrong replacement and question about the changed fact. We used
two changes per title, matched with the original draft. This tests detection
on plausible edits to a baseline. Its artificial error rate does not represent
natural mistakes. Run `node research/suite/editors.cjs` then repeat with
`--blind` to inspect the independent paired editor controls.

For scoring, map each blind identifier to `pass`, `unclear`, `missing`,
`unsupported`, `changed` or `moved` in private `data/research-v1/grades.json`.
Run `node research/suite/report.cjs` for the summary. The optional
`--csv` replaces the public table. Each row contains four labels in probe
order, plus counts. Changed compares normalized cue wording to Conversation
on that same passage. Long and fast count cues, not lines. Requests count
observed replies for that run, including auxiliary checks such as the
shortening trial on the Conversation output. Editor rows start from a
saved draft and show only their additional work. The counts cannot be
used to rank speed. Control totals use the authored labels in the paired
challenge sets. The Russian targeted-retry label was corrected offline by
comparing the input draft with its authored valid counterpart, after detecting
a shadowed variable. No reply was changed.

### Crosswalk to earlier research

The old [reports](archive/README.md) remain available for audit. These are
**replications of questions** with new samples. Each row states the scope
so a narrower check cannot be mistaken for an exact repeat. The early
prompt work predated consistent numbering.

| Earlier scope | Repeated comparison | Scope of this run |
| --- | --- | --- |
| Initial prompts, replies and episodes through 3 | Original role prompts, five temperatures, short replies, profiles and history | One full episode in two modes, paired passages and a Russian prompt grid on one fixed scenario |
| 4–6 | Persistence, glossary validation, joining, ratings, rewrapping | Russian noun and rating controls, bilingual timed passages |
| 7–9 | Selective shortening, reading targets and hidden-label review | Authored compression pairs and four probes per passage |
| 10–12 | Ownership, damaged batches, targeted retries | Paired controls, exact editing and affected line IDs |
| 13–15 | Examples, surrounding text and wrong history | Both target languages. One changed history fact per control |
| 16–18 | Paraphrases, address on retry and hidden alignment | Holdout pairs, forced retries and paired batch damage |
| 19–21 | Omission spans, fragments, unreliable attachments | English source with French and Russian drafts |
| 22–25 | Moved words, boundary restoration, full-track audit, timestamp hints | Mechanical single-word changes, one complete episode, paired layouts |
| 26–28 | Questions, quotations, rendering | Request pairs, source punctuation and planted output damage |
| 29–31 | Speech, thinking, app budget and server capacity | Four speech passages. Low on two. Same eight short requests at five native sizes |
| 32–35 | Distant history, listener change, speech conflicts and priority | Station contrasts, forced listener changes, paired artificial and real disagreements |
| 36–38 | English leftovers, competing senses, opening effort | Paired controls and two opening-effort passages |
| 39–42 | Quantities, questions, embedded damage, unsupported detail | Authored and generated questions, eight source-based edits, paired time and specificity controls |
| 43–45 | Relevant examples, screening speech and resolving clues | Matched and unrelated pairs, real transcripts and reversed choices |

Exact historical repetitions remain outside these figures. This design does
not reproduce every earlier seed, title, prompt wording, hand-chosen cue,
voice identity experiment, other model or hardware combination. Consult the
[legacy procedures](../docs/dialogue-benchmark.md) for those distinctions.


## Additional runs and deviations

* For the capacity test we used the same GGUF file in a separate, single-slot
  llama.cpp server on localhost port 18782. We verified the allocated window
  via `/props`, then ran `node research/suite/window.cjs SIZE` for each
  size in the report. Temperature zero, seed 1701, no history, first eight
  lines of each development and synthetic passage. We compared request hashes
  and all responses against 8K. PolyStrata was restored after this test.
* The historical cross-check `node research/suite/early.cjs` uses the original
  prompt templates, one new eight-line Russian agreement challenge, three
  requested seeds per condition, and the five original temperatures on the
  baseline. It also compares short and detailed plain translation prompts,
  self-ratings on fresh drafts and generated terms without the rest of the profile.
  These supporting diagnostics are outside the passage CSV.
* In development one editor call returned a duplicate JSON key and another
  exceeded its output limit. These two interrupted cells were resumed. The
  saved results are the completed attempts. The runner now counts these response
  errors as editor fallbacks. Baseline text is kept on missing or malformed
  edits. This can hide weak editors, so compare fallback counts as well as facts.
  The numbered alternative was added during development before translating
  confirmation titles. It renumbers each batch locally and requests the
  app's schema. This comparison combines numbering, response shape and wording.
* For confirmation one joined first draft stopped at the output limit.
  We recorded the failure and did not substitute another method's result.
  `node research/suite/repeat.cjs` is a post hoc sensitivity check of the
  leading editor. It changes the draft seed to 1702 and keeps editor
  temperature at zero. In the CSV compare repeatNumbered with repeat.
  The changed column always refers to the first Conversation run.
* Grading accepts natural synonyms. Ambiguous cases include unclear time
  restrictions, a past plan in place of a current one and a bird flying
  away instead of being removed. Review spans and counts were evaluated
  against the intended cue. A shifted numeral failed placement even when
  the sentence was complete. Auxiliary checks are exploratory. Independent
  bilingual raters should resolve these judgment calls in a larger study.
* The CSV has 428 planned cells. Each title or synthetic passage has one
  digest. The synthetic and development groups cover the initial settings
  screen plus the project comparisons. Confirmation covers the project
  comparisons, two app modes and the seed sensitivity check. Results are
  dependent within a title. The number of cells is not a sample size.

## Follow-up · all-cue audit

The first screen selected the numbered editor. Can it fix more **natural
major errors** than it creates? This follow-up uses new material and counts
every cue. No hand-selected facts or artificial damage enter the primary test.
The app baseline is Conversation with the existing study settings and seed
1831. Review uses the identical numbered prompt, neighboring English and
temperature zero. Both see exactly the same source and the editor starts
from the saved draft. A fallback counts as an unchanged draft.

* Sample in reverse order of the original salted title hashes. Keep the
  MKV, job history and embedded English track filters. Extract only the
  opening six minutes. Drop the 100-cue minimum, wrapped-line requirement
  and audio strata. Take the first ten contiguous cues after 150 seconds
  without gaps over six seconds, long layouts, marked songs or title styles.
  From up to 14 candidates, take eight distinct title hashes after excluding
  timed source lines that overlap any original track. Alternate RU and FR.
  A passage can include a three-second history reset. Profiles are sampled
  from the extracted opening. The original collection did not save title
  hashes, so this checks passage overlap, not guaranteed title independence
  from the earlier study.
* Present both full versions side by side with method identity hidden,
  assigning left/right separately for each passage. Read every cue in context.
  Count a major error for lost or altered meaning, attribution, quantity,
  negation, intent, identity or an important unsupported detail. Mark a
  minor error for punctuation, awkward wording or grammar that preserves
  the intended reading. Do not penalize plausible alternate translations
  or unknown gender. Count the worst error once per cue. Attribute a
  multi-cue problem to the first affected cue.
* Primary comparison per title is major errors fixed minus new major
  errors. Separately count changed cues, minor issues, failed batches and
  exact timestamp preservation. Keep the decision rule from the original
  protocol. This is one blinded AI assessment. It cannot replace the two
  independent human ratings required before recommending a default.
* Run `node research/suite/audit.cjs collect HOST` then
  `node research/suite/audit.cjs run`. New inputs use the separate private
  file `inputs/audit.json`. No audio or application changes are required.
* Run `node research/suite/audit.cjs blind` to assign four passages per
  display order at random and persist that assignment locally. A single
  target text means both versions are identical. Save `audit-labels.json`
  in the private study root as an object keyed by passage ID. Each value
  contains ten two-character strings, one grade per side. Use 0 for accepted,
  1 for minor and 2 for major. Record reasons before decoding the order.
  Run `node research/suite/audit.cjs score` to reject missing ratings,
  check identical cues for consistent grades and reveal the paired totals.

## Continuous translation and video frames

Two sequential experiments use local Gemma, seed 2041, temperature zero,
thinking off. Keep all 12 six-cue passages. Alternate Russian and French
within [four authored passages](datasets/continuations.json) and eight
distinct embedded English tracks. Use the [collector](suite/frame-sample.cjs)
on the idle server. It samples titles by a new salted hash, beginning
after 365 seconds. Keep the first non-overlapping six-cue stretch per
title with gaps up to three seconds, at least one apparent continuation
across timestamps and a personal or demonstrative pronoun. This favors
connected dialogue. One subtitle can include more than one speaker.
An English track may be a translation. The eight titles may overlap
other studies, but these windows come later.

1. Compare the app's Every prompt translation without a brief against a
   single request containing separate cue texts, sentence groups or a whole
   paragraph. Within the experimental arms only the grouping changes.
   Sentence groups join lowercase continuations after unfinished text across
   gaps up to a second. Keep the first draft, then review it independently,
   correct only groups scoring 1–3 out of 5 with an explicit issue, and
   repeat with another independent check. Fresh calls use the same model,
   no chat history or previous scores. Restore original cue and display
   line counts by optimizing length and punctuation cuts over the translated
   words at each checkpoint. Never feed those cuts into later reviews.
   Report a failed layout separately. Reject invalid model structures and
   keep the prior draft on a failed review or correction.
2. Only after the text runs, repeat sentence and paragraph arms on the
   eight real passages with a 3 by 2 sheet of midpoint frames in the draft
   request, then with an unrelated sheet from the next title cyclically.
   Alternate the order by title. The same instruction covers all three
   conditions. Review and correction remain text-only to isolate the
   contribution of images to drafting. Confirm image ingestion with color
   controls. A frame can show the listener or omit the speaker.

Score distinct translations with arm names hidden against all six source
cues. Count major meaning errors once per affected idea, attributing
multi-cue errors to their first source cue. Separately count boundaries
that shift meaning to a different timestamp, allowing natural word order.
Do not infer speaker identity from a face alone. Report losses and fixes,
failed outputs, reading speed and exact timestamp checks. Primary endpoint
is major errors after two rounds. Compare at passage level. Keep synthetic
and embedded results separate. Require improvement over both controls
before claiming evidence for visual benefit. No population estimate.


### Additional diagnostic controls

After observing few flags in the text-only arms, exercise the same review
and repair code with four authored paragraph translations and four
one-fact mutations. Keep the authentic and changed versions in separate
requests. Compare the restored meaning after each pass and verify that
intact drafts stay intact. These are detection and repair controls only.

Test visual agreement separately with six fictional speakers, arranged in
three opposing pairs. Assign each a role for an invented line and choose
a frame where that character is visible. Supply the same two English lines
in Russian and French. Compare text alone, the assigned sheet and panel
location, the opposite sheet with the same location, and an explicit
grammatical gender hint without a picture. Score the two inflections
together per speaker and language. Neutral or ambiguous renderings provide
no evidence of the intended agreement. These assigned roles are controls.
The test cannot verify automatic identification of real dialogue speakers.


A post hoc test relaxes that strong speaker hint on exactly the same
assigned examples. Compare a frame index described only as the timing
of the lines with a full sheet without an index. Warn both that the
visible character may be listening. Hold the two English lines fixed
and keep the original role labels. These variants still use six chosen
scenes. Counting results under the opposite assignment simulates the
consequence of mistaking a listener for a speaker.


The first six assigned roles also matched without an index. To test
whether Gemma can switch within the same sheet, add the contrasting
role in V2 panel 4 and V5 panel 5. Reuse the original assigned roles
in V2 panel 5 and V5 panel 3. Use identical prompts and the same two
translations per character. When there is no index, reuse the same
answer for both roles. These are post hoc, synthetic assignments. Grade
both sides of each pair and require both to match for a successful switch.


After testing the sheets, send just the corresponding 320 by 180 panel
from the saved six-frame sample to remove the competing views. Score
the six original and two contrasting roles separately, then require
both assignments within a scene to pass. This explores visual agreement
when the visible character really is the intended speaker. A single frame
can still be the wrong evidence during reaction shots.


### Reproduce the continuous-text and frame study

Use the same local service and SSH setup as above. The loaded model must
accept images. All frames and replies stay in the ignored study folder.
Use a clean study directory for a new sample. The assigned speaker controls
depend on these exact private frames. When collecting new tracks, label
the panel locations and roles before running the controls and update their
pair list and switching cases accordingly.

1. Run `node research/suite/flow.cjs probe` then
   `node research/suite/flow.cjs collect HOST`. The first command checks
   two color frames and the second reads the subtitle and six frames per
   title from an idle Ubuntu container.
2. Run `node research/suite/flow.cjs text`, then
   `node research/suite/flow.cjs vision`. Keep the translation calls
   serial. The text run rotates method order. Within each image grouping
   the starting sheet alternates with passage number. All variants use
   the app client. Only the app control uses the full app translation
   pipeline. Local checks apply to every restored output.
3. Run `node research/suite/flow-report.cjs blind T1 T2 T3 T4 V1 V2 V3 V4 V5 V6 V7 V8`.
   Grade the whole displayed passage once per distinct wording and
   timing. Use a private `data/research-v1/flow-labels.json` object
   keyed by the eight-character blind ID. Each value is two digit lists
   separated by a colon. For example, `3:15` records a major issue at cue
   3 and placement shifts across boundaries 1 and 5. Use `:` for neither.
   Count moved actions, objects, comparisons and replies. Ignore a
   conjunction or grammatical link alone. Save reasons separately before
   running `node research/suite/flow-report.cjs score --csv`.
4. In [flow.csv](flow.csv) read major and moved as digit lists. Round 0
   means the draft. A blank ID with an error means no usable checkpoint.
   The same failed draft appears in all three rows. Bad counts rejected
   calls at that round, flagged counts groups and patched counts usable
   correction responses. Fast and long use the original thresholds.
   Compare matching and unrelated sheets only where text succeeded.
5. Run `node research/suite/flow-controls.cjs` first. Then use that command
   with each argument in sequence, `extra`, `switch`, `single`, `score`.
   The control scoring checks both inflections in the observed wordings.
   Check unfamiliar paraphrases manually. Unlike the full passage test,
   the speaker controls use short standalone prompts without review.

**Deviations and exclusions.** An initial run stopped when a word check
caught spaces introduced while splitting multiline cues. The corrected
splitter passed source round trips. All arms were restarted under
`runs/flow-v1`. The first timed speaker-switch follow-up omitted its image
and defaulted to masculine. Its results were discarded. Both switch arms
were rerun with verified frame inputs under the prefix `paired`.
Only those reruns enter scoring. A regression test now checks the image
selection. Timed runs for the original roles and the main passage test
included images. The switch and isolated frame tests followed inspection
of the earlier results and are exploratory. Only one AI reviewer graded
the 56 distinct timed renderings. All repeated reviews use the same
Gemma weights and cannot be treated as independent judges.


## Splitting translation, judgment and correction

**Question.** Does an independent model catch and repair more real errors
than self-review, without introducing new ones? Compare the installed
profiles as users would run them. This comparison cannot isolate model
weights from sampling, reasoning or quantization.

**Inputs.** Reuse all 24 embedded passages in the R, A and V samples,
with their original language assignments. Check for duplicate source
cues by comparing text and timestamps. Count 100 Russian and 100 French
cues per translator. Different sample collections can revisit a title.
Use S1–S4 separately (36 cues) and a [paired challenge](datasets/role-controls.json).
The challenge contains 12 English statements. Each has an accurate and a
damaged translation in each language. Two complementary lists per language
alternate six errors with six intact translations, without showing the
judge both versions or the key. Judge and corrector see the whole passage
without model names. All input to the models is text.

**Profiles.** Run a single model at a time. Both use a 131,072-token
PolyStrata context and the app's 128,000 planning budget. Use Every prompt
with eight lines per batch, no brief or speech. The app's accepted draft
is frozen after its ordinary retries and SRT checks. Compare the Gemma
profile described above with seed 2701 (review temperature zero) and
[Unsloth Qwen4-35B-A3B UD-Q4_K_XL](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-Q4_K_XL).
The SHA-256 digests of both local shards and BF16 projector matched
PolyStrata's pinned revision `3260a77d6f04ad2a5b227b1915b6a1d148140fad`.
The first shard differs from the [December 28 Dynamic v3.5 update](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/b068eeccbecff93347583944ec4d42bca763b8ce/UD-Q4_K_XL).
Keep the installed build. The Qwen request filter passes only model,
messages, streaming flag, output token limit and response format. Record
field names on every request, including retries. The local Qwen template
defaults to high effort. Leave sampling, thinking, seed and cache selection
to PolyStrata. The request limit is 2,048 tokens. Record the presence of a
reasoning response without storing its contents.

**Comparisons.** Score each unchanged draft and each model's direct edits
with thinking off and on. Also ask each judge for OK or a specific error per cue.
Give its findings to each corrector in turn. Only lines within flagged
cues can change. Correctors can reject the diagnosis and return an equals
sign to keep the line. Missing, extra, blank or multiline answers reject
the entire response. Failed checks leave the draft intact and count as
rejected. Never cascade edits into the next arm. A clean judge report
skips the correction call. Repeat
the same review design on the fixed challenge inputs to separate review
skill from the difficulty of a translator's mistakes.

**Matched thinking comparisons.** Keep the two translator drafts fixed.
Vary thinking in the judge and corrector independently. Compare Gemma
off (G) with Qwen off (O) and Gemma on (T) with Qwen default high (Q).
Both models see exactly the same messages, schemas and response limits
within each role. Gemma's installed template has a boolean switch. The
app sends low to turn it on. Qwen's template has off, low, high and xhigh.
PolyStrata maps medium to high. Also run Qwen low (L) and xhigh (X)
as judges only. These explicit effort trials change only the effort
field in each Qwen request. The server can select different sampling
when thinking changes. Compare the profiles as configured. An enabled
model may answer without returning a reasoning field.

Each draft has four independent direct edits and 16 selective outputs
(four judges crossed with four correctors). Reuse the same judge report
for all four editors, with no averaging or majority vote. The fix command
also fills in the alternate direct edit before the targeted corrections.
In the results table, L and X rows with no corrector show the original
draft alongside judge flags. They do not measure editing. Count a judge
once per draft when aggregating, never once for each editor.

**Grading.** Compare distinct rendered cues in passage order with model
labels suppressed. Grade 0 for faithful language including valid
paraphrases, 1 for minor grammar, register or wording problems and 2
for a material change of meaning or unusable text. An ambiguous speaker
alone does not justify a penalty. Apply identical grades to identical
renderings at one source position. Check neighboring dialogue for context.
Grade changed wordings separately before counting fixes and regressions.
One AI assessor, reused material and one sample per condition make this
exploratory. A flag on a major cue measures location, even when the
diagnosis is wrong. A flag on a clean cue measures false alarms.

**Reading [roles.csv](roles.csv).** Each of 60 inputs has 23 rows,
including the original draft and two additional judge-only settings.
H identifies an authored challenge draft and a dash means the role was
skipped. The codes G, O, T, Q, L and X are defined above. After the
prefix g, each digit in grades gives the final severity of one cue.
Flagged and modified contain one-based cue positions separated by pipes.
Changed counts cues, even when several display lines changed. Fixed and
added count transitions out of and into grade 2. The cleanDamage column
counts previously correct cues now graded 1 or 2. Reject counts unusable
calls. An equals sign alone retained a line. Some replies prefixed real
words with that marker. These passed shape checks and were graded as
displayed. We graded 418 distinct draft wordings and 552 additional edit
wordings, plus the preassigned challenge labels.

**Time.** All CSV times are milliseconds. For a single combination of
roles, sum totalMs across the desired set and language. It sums draftMs,
judgeMs and correctionMs, including unsuccessful attempts. A skipped
stage costs zero. The sums reuse timings for common stages. Do not add
all workflows to estimate time spent on the experiment. Translation
includes the app pipeline and temporary subtitle output. The other
stages include requests and response checks. Exclude availability
probes, profile switching, source extraction and grading. Totals use
unrounded values. Model runs were serialized in blocks to share one GPU,
so order, load and cache effects remain possible.

The earlier [results.csv](results.csv) now reports translationMs for
316 cells where the original pipeline timer was saved. It excludes
separate analysis, editing and preparation. Blank means unrecorded.
In [flow.csv](flow.csv), runMs on round 0 covers the entire run including
later rounds. The stageMs column records the calls in that round only,
or the whole pipeline for the app checkpoint. A missing stage has no duration.

**Reproduction on the research host.** Prepare the private samples in the
previous sections. Start the idle Qwen profile on port 8080. Use the
installed PolyStrata terminal directory's Gemma JSON file for PROFILE
below. The helper uses the companion's standby and recovery logic and a
temporary loopback-only Gemma server on port 18783. It restores Qwen
after the Gemma block. Run commands separately from the repository root.

```powershell
node research/suite/roles.cjs draft Q
python research/suite/role-switch.py PROFILE draft
node research/suite/roles.cjs judge Q edit none
python research/suite/role-switch.py PROFILE judge edit thinking fix
node research/suite/roles.cjs fix Q low xhigh
node research/suite/role-report.cjs status
node research/suite/role-report.cjs blind draft
node research/suite/role-report.cjs blind edits
node research/suite/role-report.cjs judges
node research/suite/role-report.cjs score --csv
```

After each blind command, record each passage with the corresponding
stage. For example, `node research/suite/role-report.cjs rate edits 'S1=01,2'`
grades two alternatives on the first displayed cue and one on the next.
Skipped cue numbers have no new wording to assess. Use `score --lang`
for language totals. Private inputs, requests and grades stay under
`data/research-v1`. Use a fresh study directory for a new repetition.

**Deviations.** The first Qwen run incorrectly reused Gemma's translation
settings, including thinking off, temperature 1, top-k 64, top-p 0.95 and
seed 2701. Its drafts had 17 major and 36 minor issues on 200 embedded
cues. A partial review with overrides was stopped. Exclude all those
Qwen requests from the main comparison. The new run keeps matching
Gemma-only results and regenerates every result that involves Qwen.
The initial grades were frozen, and the same assessor reused grades
for identical wordings. New wording from the replacement translator
could therefore be inferred. The added effort tests followed inspection
of the draft results and some initial control scores. This is a follow-up
comparison without an untouched test set.


## Fresh title validation of selective Gemma review

**Plan before translation.** Compare just two outputs per input. Freeze
the Every prompt draft from Gemma with thinking off, then reuse exactly
the prior Gemma thinking-on judge and thinking-on selective correction.
Keep seed 2701, eight display lines per translation request, the same
review prompts and 2,048-token reply cap. Give the judge ten timed cues.
No extra retries beyond the original pipeline. A failed review preserves
the draft and counts as a failure. No switching settings after seeing
outputs.

Use one passage from each of the first 32 eligible Ubuntu titles in
a new salted order, or all eligible titles if fewer. Match the previous
eight R titles using at least four of nine exact timed source cues in
the same file selection. Exclude A and V by their original salted title
identifiers. Follow the original embedded English track filters. Start
at a hashed offset of 480–779 seconds, then take the first ten consecutive
eligible non-overlapping cues before minute 18 with gaps up to six
seconds. Reject repeated passages. Check against timed cues from the old
R tracks, A and V passages and the rest of the new sample. Never read
a sidecar as input or reference. Translate each passage into both
Russian and French, alternating which language goes first.

**Primary endpoint.** Count major errors repaired and introduced in
each language. Retain the prior rubric of 0 faithful, 1 minor and 2
material meaning change or unusable wording. Grade every cue against
the English passage, accepting harmless paraphrases and ambiguous speaker
choices. Randomize the order of the two versions within each passage
before showing them to the assessor. Hide judgments and model roles.
Identical text gets one grade. Freeze both grades before unmasking.
Report clean cues damaged, false alarms, edits, exact timestamp checks,
reading speed, lines over 42 characters and measured stage times. Count
title wins, ties and losses by summing major errors over both languages.
Use a two-sided exact sign test on non-tied titles. The languages and
cues within a title are dependent. Improvement in both languages with
zero new major errors is the screen for further validation. Independent
bilingual review remains necessary for changing the default.


**Sample and run.** The collector examined 62 title entries. It excluded
19 without an eligible embedded stream, 19 for prior study participation
and two without a qualifying window. All eight R source fingerprints
matched. All 22 remaining titles were included, with 13 SubRip and nine
ASS tracks. The 220 source cues contained 295 display lines. Extraction
preserved the dialogue, labels, transcription defects and occasional
on-screen text present in those tracks. The source was normalized to
timed SRT events for the test. No claim about original ASS styling or
audio accuracy follows. Title exclusion applies to the R, A and V sets
in section 8. It does not guarantee independence across franchises or
all historical experiments.

Use the same prerequisites as the role study. Run from the repository
root on the research PC. Replace HOST with the Ubuntu SSH alias and
PROFILE with the installed Gemma profile path. The collector reads only
when the queue is idle. It stores samples under the ignored inputs folder.
The model helper restores the loaded Qwen profile afterward.

```powershell
node research/suite/holdout.cjs collect HOST
python research/suite/role-switch.py PROFILE holdout
node research/suite/holdout.cjs blind
node research/suite/holdout.cjs rate 'B01RU=0,0,0,1,0,0,0,0,0,0'
node research/suite/holdout.cjs score --csv
```

The rate command illustrates the format only. Replace its ID and grades
with the displayed passage and actual assessment. Enter one digit for
a single wording or two digits in display order for different versions.
Repeat for all passages before scoring. A random order file assigns the
draft to each side 22 times. It never appears in the public results.
Passages were assessed in batches as they finished. Grade files were
locked before scoring. The grader saw English and candidate text but
no audio, frames, judge reports or stage identities. Examples where
context could change the grade include ambiguous references to fighters
and employment, and indications of a character returning to a location.

In [holdout.csv](holdout.csv) each title has one row per language.
The draft and review grade columns use the same severity digits as
[roles.csv](roles.csv). Major, minor, fast and long describe the reviewed
version. Draft-prefixed columns describe the original. Each row records
elapsed milliseconds for each stage, including any rejected responses.
The thinking column counts review and correction replies with reported
reasoning. All 53 had it. Language summaries describe the same titles.
Only the joint test uses the title as the unit across both languages.


## Comparing three Gemma judge prompts

**Question and decision rule.** Can a change to the judge alone recover
more major errors without introducing new ones? Compare the final count
of major errors with the original judge on the same fresh drafts.
Advance an alternative only if it beats the control in both languages
and adds no major errors to the draft. Also compare with no review.
Summarize paired title wins, ties and losses across languages. Treat
sign tests as descriptive, given two comparisons, repeated titles and
a single AI assessor. Keep production settings unchanged.

**Sampling.** Return to the B titles. Use the same eligible file and
embedded English stream selection rules. Start the search 840–959 seconds
in, determined by the next four hexadecimal digits of the title hash
modulo 120, or at least a minute past the B passage, whichever is later.
Take the first qualifying ten-cue window within 350 seconds using the B
gap and display rules. Exclude exact timed cue repeats and matching runs
of three normalized cues against R source tracks, A, V, B and earlier
selected windows. Keep all eligible passages. D identifiers retain the
corresponding B number. These are new passages from familiar titles.

**Intervention.** Freeze one Russian and one French Gemma draft per
passage with the B settings. Alternate language order. Rotate the starting
judge across drafts, cycling through control, facts and reverse. Use
the B prompt unchanged for control. Facts asks the model to compare
participants, actions, scope, time and certainty in both directions.
Reverse asks it to silently restate the draft's meaning in English
and compare intent. Neither produces an intermediate text we can verify.
Exact appendices are in [judge.cjs](suite/judge.cjs). Keep the schema,
thinking, token budget, context and correction instruction fixed.
Each correction starts from the same original draft, sees only its
own judge's findings and can edit only flagged cues. Keep drafts on
rejection. Record elapsed time even on rejection.

**Assessment.** Hide arm, stage and judge feedback. Display English and
all distinct candidate renderings for each cue in hash order. Use the
B rubric, locking each cue's grades before scoring. Count flagged major
draft errors, clean cues flagged, changes, repairs, new major errors,
damage to clean cues, minor errors, speed and line length warnings.
A flag on a major cue does not guarantee the diagnosis is right.
Verify every output's cue count and timestamps. Compare stage times
as if each workflow ran alone, including the shared draft once per arm.

**Separate diagnostic.** Reuse the eight B passages in the affected
languages where a major error survived. Replay the two alternatives on
their frozen drafts. Keep cached control results and previous grades
for identical wording. Only assess new wording. These cases motivated
the prompts and are excluded from the fresh comparison.


**Collection and reproduction.** Of the 22 B titles, 20 had a qualifying
later window and two had none. All 20 passed the duplication checks.
Eleven tracks were SubRip and nine ASS, with 269 display lines across
200 cues. A first collection attempt was stopped because reads extended
past the intended interval. The complete rerun used an output time limit.
No first-attempt extracts entered the study.

Use the private B inputs, judgments and locked grades from the previous
study. From the repository root, replace HOST and PROFILE as above.
Use `--standalone` only when both usual local servers are offline.
Otherwise omit it and use the loaded Qwen profile as in the B study.

```powershell
node research/suite/judge.cjs collect HOST
python research/suite/role-switch.py PROFILE prompt --standalone
node research/suite/judge.cjs blind
node research/suite/judge.cjs rate 'ID=GRADES'
node research/suite/judge.cjs score --csv
```

Replace ID with the passage and language shown. Replace GRADES with
comma-separated groups in cue order, one digit per displayed alternative.
Omit source-only cues whose grades were already frozen. Repeat until
no ungraded passages remain. The diagnostic runs first. Its grades are
independent of D grades. The study can resume from complete saved calls.
The public [judge results](judges.csv) use the B columns plus sample
and arm. Each trio repeats one draft. Sum draft counts or times in just
one arm. The fresh and diagnostic groups are separate.


**Sensitivity checks.** While grading and before unmasking D, the
assessor identified garbled source text at D08 cue 3, a joke about
appearance at D09 cue 4, and invented dialect at D14. Recount major
errors after removing the first two cue positions in both languages,
then removing the whole dialect passage in both languages, then both
exclusions together. These exploratory checks do not change the primary
grades. For each arm, count the 2 digits in reviewGrades after skipping
the selected one-based positions. Use draftGrades for the baseline.


**Post-run check on copied reports.** Compare each flagged response
verbatim with the corresponding rendered draft cue, joining its display
lines with one space. The echoed column lists matching cue numbers,
echoCount counts them and cleanEcho counts the matches graded faithful.
These columns were added after unmasking. No calls or flags were removed.
All 120 fresh judgments and 32 correction calls returned structurally
valid replies with reported reasoning. The final model session ended
after the last passage and unloaded Gemma. A single AI assessor graded
both studies. The last batch's run log exposed which D22 arm requested
a correction before grading. All D22 wordings were identical across
arms, so there was no choice between candidates for that passage.


## Source-hidden back-translation and copied judgments

**Plan before extraction.** Separate two questions. First, on all D
reports containing an exact draft copy, compare the saved result with
dropping copies and with one live retry of that judge. Keep all
noncopied findings. Only use the retry's answers at copied positions.
Ignore further copies or invalid retries. Compare time, clean flags,
major repairs, new errors and whether the draft changes. This diagnostic
cannot estimate benefits on unseen cases.

Second, compare review with the original prompt, silent reverse reading,
and a separate back-translation. For the last method Gemma sees only the
draft in the target language, grouped by cue. It produces one plain
English reading per cue. The original judge sees this additional
evidence, explicitly labeled fallible, alongside the original and
draft. Only the judge's findings go to the same selective corrector.
Count failed back-translations and fall back to the original judgment.
Apply the same copy filter and single retry to every judge. Retain the
observed time for every call, even when its output is discarded.

**E sample.** Exclude all 22 B/D title identifiers before extraction.
Use the same first-file and track rules as B. Search for ten consecutive
cues under the D rules, 570–749 seconds in using the next four hex
digits of the title hash modulo 180 and a 350-second window. Reject
overlaps with the eight R tracks and A/V/B/D samples as in D. Accept
all qualifying passages. Earlier A and V titles can recur with new
dialogue. This tests titles outside the B/D prompt studies. It cannot
establish independence from the whole project history. Use both
languages, alternating which goes first. Rotate judge order across
drafts. Freeze four facts at explicit cue positions from English alone
before generating any E translations. Keep these facts private.

**Scoring and decision.** Use the D draft and review settings throughout.
Freeze one draft per language. Assess each distinct rendering in hash
order with method names hidden. Report the primary fact count by
language and paired title wins, ties and losses against the original
judge. A fact must be supported at its specified position. Identify
wrong placement separately. Also grade every cue for meaning on the
D scale. Report major errors repaired and added, clean flags, cue and
timestamp integrity, reading limits and elapsed times. Any recommendation
requires gains in both languages, zero new major errors and independent
bilingual assessment. Additional exploratory measures cannot override
the primary outcome. Separately use the four existing balanced sets of
12 authored role controls, with both faithful and damaged versions of
each problem. The correct answers and the sampling labels stay hidden
from Gemma. Count detections, false flags and repairs separately.


**Lock before model calls.** Of 40 remaining titles, 19 lacked a
qualifying stream and three lacked a window. Eight of 18 candidate
windows overlapped prior material. Ten passed, five ASS and five SubRip,
with 100 cues and 129 display lines. The SHA-256 of the JSON-serialized
private source facts and input digest is
`44091b4810d86c23c15b4fe0cebe6cdb2b6f8da76a426aa982f9a4cda98f3251`.
In each passage four different cues are probed. Require all specified
parts and allow idiomatic equivalents. Record missing, reversed, added
contradictory information or displaced facts. An indeterminate result
counts as a failed fact. E uses the same Every prompt draft as D, seed
2701, no season brief. The separate reading uses the same thinking-on
review configuration and 2,048-token cap as the judge. The order cycles
original, silent and separate with the starting index rotating once per
passage-language pair. No prompt tuning between controls and E.


### Running the source-hidden comparison

The existing Gemma profile came online on port 8780 before the first
request. The temporary helper detected the listener and exited without
starting another server. We used the idle profile on 8780 directly
and left it running. Use the same D study files and private grades.
Run from the repository root with PowerShell and the Ubuntu SSH alias
in place of HOST. The original raw subtitle passages stay private.
Reproduction on a different library requires fresh selection and grading.

```powershell
node research/suite/judge.cjs outside HOST
node research/suite/reverse.cjs sources
Get-Content -Raw data/research-v1/new-facts.json | node research/suite/reverse.cjs freeze
$env:RESEARCH_USE_LOCAL_GEMMA='1'
node research/suite/reverse.cjs run
node research/suite/reverse.cjs blind
node research/suite/reverse.cjs rate 'ID=GRADES/CHECKS'
```

Before freezing, prepare the local new-facts.json with one object per
displayed title ID, each mapping four distinct cue numbers to short
English claims. Record the file under inputs via the freeze step before
running. Where both local servers are offline, use the same Python
helper described above with the reverse stage and --standalone instead
of setting the environment variable and running Node directly.

Grade the groups shown after each pipe in order. Use one comma-separated
group per cue with at least one new option. Locked identical wordings
need no new grade. Omit the slash and checks for controls and diagnostics.
For E, append one fact character per option at the marked cue positions
in order. P means preserved, M missing, R reversed, A unsupported
addition that changes the fact, D displaced, U uncertain. The same
rendering in the same cue receives a single grade across methods.
Repeat until all passages are locked. Run blind to register cases
where every option was already locked.

In [reverse.csv](reverse.csv), the two grade strings
use the D severity scale in cue order. The two fact strings follow the
four selected positions in ascending order. Each arm includes the time
of the shared draft. Back, judge, retry and fix times are recorded
separately in milliseconds. Copies are exact matches to the draft after
joining display lines with one space. Unresolved counts copied positions
without a valid replacement after the filter. The saved diagnostic arm
keeps the original suspect flags. The other two arms either discard
them or retry. The diagnostic cases are limited to three Russian
reports. They should never be combined with E.


### Exploratory English-only comparison

**Amendment after the E comparison, before any new calls.** Three
surviving major errors were apparent in the separate readings. Test
whether withholding the draft from the judge changes the decisions.
Rerun every E and authored case. Use the same saved separate readings
and drafts. Give the judge the source and reading per cue with no
target text or target language identifier. Change the instruction
to compare a fallible English reading with the English source and
report definite material differences. This changes both the evidence
and prompt. A flag may result from a back-translation error alone.
Use the same settings, schema, copy handling (comparing against the
visible English reading) and selective bilingual corrector. Review
all newly flagged lines in the original draft. Include the cached
draft and back-translation times in the workflow estimate.

Retain every locked grade and probe. Grade unseen wordings alone,
without displaying the previous candidates. The assessor knows
only one method is being added. This limits masking. Compare facts,
repairs, new errors, clean flags and time against the separate method.
Score the entire sample and show the three motivating cases separately.
Harm to a correct translation or a failure to improve both languages
rules out promotion. This is hypothesis generation on reused data.

After locking the initial ratings, run the extra comparison using
the same Gemma session on port 8780. Use the same grading format for
any new wording. The final export includes both experiments.

```powershell
node research/suite/reverse.cjs english
node research/suite/reverse.cjs blind-en
node research/suite/reverse.cjs rate-en 'ID=GRADES/CHECKS'
node research/suite/reverse.cjs score --csv
```

The separate and English-only arms each include the time of the same
saved reading. Compare their totals individually. A single AI assessor
graded the E study without audio, frames or reference translations.


## Resolving source meaning before translation

**Plan before extraction.** Does choosing the intended reading in English
first preserve more meaning than direct translation or reviewing a draft?
Use one earlier scene from each of the first 12 eligible B titles in the
same salted order. Search from 300 seconds to 30 seconds before B or 540
seconds, whichever is earlier. Keep D track, ten-cue and timing rules.
Exclude matching timed cues and runs of three normalized cues against
R tracks and A/V/B/D/E windows. New passages from familiar titles test
transfer across dialogue. They cannot demonstrate transfer to new titles.

Before inference, select four distinct facts per real passage with two
possible English readings at each position. Freeze the expected reading
or mark unresolved if neither can be selected from the text alone.
Include six authored phrases, each with two contrasting contexts and
one ambiguous context. Keep choices and keys separate in requests.
Score abstention explicitly. A genuinely unresolved probe is excluded
from translation accuracy and counted separately for the source task.
Do not count a necessary grammatical choice as an error without evidence.

**Paired methods.** Compare the unchanged app draft, a single English
explanation generated from dialogue alone at the selected positions,
and a choice between the two authored readings or abstention. Ask twice
in reversed order, varying the starting order by probe. Use a choice
only when both calls select the same meaning. Withhold disagreements,
abstentions and malformed results. Both preparatory methods see English
only. Give the translator only the resulting English notes for the
passage, marked as fallible. Reuse an identical direct draft if no
notes survive. Also run the original bilingual judge and selective
corrector on the real direct drafts as in section 11. No correction on
the prepared translations. The authored choices test selection with
assistance. The free explanation still has hand-selected cue positions.
Neither simulates automatic detection of hard cues.

Use the E settings and both languages. Rotate drafting order by
passage-language pair and alternate first language. Keep the model
and parameters fixed. Record preparatory time once per passage for
each standalone language workflow. Report separate timing for each
stage and distinguish reused work. Primary outcome is the fraction of
frozen supported facts preserved at their cues in each language. Use
the E fact codes and severity rubric, distinct wordings in hash order
with methods hidden. Check all real cues for introduced major errors,
timestamps, line length and reading speed. Group paired changes by
title across both languages. Keep the synthetic results separate,
using the phrase as the unit. Only consider further validation if
both languages improve without new major errors. Independent bilingual
replication on new titles remains necessary before changing defaults.


**Lock before inference.** Twenty windows qualified, two had no eligible
passage and no additional windows failed the overlap check. Twelve were
retained (six ASS, six SubRip, 165 display lines). The private lock's
JSON hash is `de53311cb96b604b34160071c3b20c01a9cb8a2dba0009c4b7a7ad222a1b220e`.
Of 48 English probes, 45 have a preferred meaning and three require
abstention. The [authored set](datasets/senses.json) adds 12 resolved
and six underdetermined items. Translation scores exclude the latter
from the denominator. Grade severity on all cues. The second authored
cue is the test phrase. Give one source interpretation per position,
using the same thinking-on settings as E review. The hash of the
passage ID and question index selects the initial option order. Reverse
it for the other call. No answers are revealed. Give notes as a list
of quoted source texts with optional meanings in the system message
for each translation batch. No target examples or model changes.


### Running the source study

Use the E study's local Gemma session. The collector requires an idle
Ubuntu queue and the prior private source sets. Start from the repo
root and substitute your SSH alias for HOST. Use a fresh study directory
for a new selection. The original source locks are write-once.

```powershell
node research/suite/judge.cjs earlier HOST
node research/suite/sense.cjs sources
Get-Content -Raw data/research-v1/choices.json | node research/suite/sense.cjs freeze
$env:RESEARCH_USE_LOCAL_GEMMA='1'
node research/suite/sense.cjs run
node research/suite/sense.cjs blind
node research/suite/sense.cjs rate 'ID=GRADES/CHECKS'
node research/suite/sense.cjs score --csv
```

Prepare the private choices file after examining only the sources.
Each passage ID maps four one-based cue numbers to arrays containing
two short English interpretations followed by a string key, 0 or 1
for the preferred reading or ? for insufficient evidence. Repeat the
E grading procedure before scoring. For an entirely ambiguous authored
passage omit the slash and checks. In the assessment view only the
preferred fact appears, without the distractor, method or model report.

In [sense.csv](sense.csv) the positions column gives the cue numbers
tested for preservation. For the choice method the selected column
covers every question including ambiguous ones, in increasing cue
order. P means the preferred choice, W the other choice, G an
unsupported commitment and U no note. The disagree count includes
one-sided abstentions. For either preparation method guessed counts
nonempty notes on underdetermined cues, even an unhelpful repetition.
A fallback reuses the direct translation. Only the review arm can
edit the direct output. For other arms modified compares two separately
generated translations. Compare grades, counts and times within a
sample. Read selection counts once per passage, since both languages
share the same English analysis. Translation time includes app retries.


### Exploratory review after choosing a source meaning

**Amendment after the initial score, before combined calls.** Choice
preserved 88/90 facts but added three major errors. Apply the identical
E judge and corrector to all 24 frozen F choice drafts. The reviewer
sees the English source and translation only. Withhold interpretations
and keys. Compare the combined workflow with both choice alone and
review of the ordinary draft. Count lost and recovered facts, new and
repaired major errors relative to each parent, plus time including both
preparation calls. Check every cue. Reuse grades for identical wording
and grade only new versions. The single assessor knows there is only
one new arm, which limits masking. These results can motivate fresh
testing only. They cannot justify promotion.


After scoring the first comparison, run the following with the same
Gemma profile. Repeat the blind and rate steps for new wording.
Use the original grade syntax only for cues with new candidates.

```powershell
node research/suite/sense.cjs combined
node research/suite/sense.cjs blind-more
node research/suite/sense.cjs rate-more 'ID=GRADES/CHECKS'
node research/suite/sense.cjs score --combined --csv
```

In combined rows the original direct draft remains the reference for
changes, repairs, damage and added errors. Flags, hits and clean flags
use the actual input to review, the choice draft. To compare against
choice or ordinary review instead, pair by ID and language and count
transitions into and out of grade 2. Preparation and translation times
are reused from the choice workflow.


## Automatic ambiguity detection versus later dialogue

**Plan before selection.** Does an English-only Gemma pass that finds
and resolves ambiguous expressions improve the same draft that already
has four later cues? The primary comparison is automatic selection against
extra dialogue alone. Direct translation and ordinary selective review
are controls. Keep production unchanged.

**G sample.** Search the B titles in their fixed order from 75 through
275 seconds, using the previous file, embedded English SRT/ASS filters,
queue guard and ten-cue rules. Require at most eight display lines in
the first six cues so they fit one translation batch. Keep the first
qualifying window per title. Check all ten cues against R tracks and
A/V/B/D/E/F windows and other G selections for exact timed duplicates
or runs of three normalized cues. Retain the first 16 eligible titles
or all if fewer. These are new passages from previously studied titles.
Translate the first six cues into both languages. The last four are
read-only evidence. Keep all text and labels private. Freeze four facts
on separate target cues, including their positions, from English alone
before inference. Mark which target cues the assessor expects later
dialogue to disambiguate. This assessment is subjective. Do not use
the marks or facts as input to any stage.

**Methods.** Use the F app configuration, seed 2701, thinking off for
translation and on for detection and review. Alternate language order,
rotate translation order and serialize calls. Compare the following.

1. Translate the target cues directly with no future evidence.
2. Append four later English cues as context only.
3. Ask Gemma to inspect every source cue without a draft, human choices,
   highlighted words, fact labels or a target language. Require a literal
   span, a later evidence cue number and a short reading. Distinguish
   unresolved ambiguity from no issue. Accept only structurally valid,
   grounded spans and in-range later cues. The same detector output serves
   both languages. Translate with the same four cues plus the resulting
   notes. Merge only the identified cues into method 2, keeping all
   neighbors unchanged. If no notes survive, reuse method 2 exactly.
   Record how many changes outside selected cues were discarded.
4. For G only, run the ordinary bilingual judge and selective correction
   on method 2 with the same future dialogue available in both passes.
   Preserve the draft on invalid reports. Withhold copied findings.

**Controls and scoring.** Use eight new authored phrases each with two
opposing later clues and one inconclusive continuation. In each triple
the target dialogue is identical. Count hints on resolved and ambiguous
targets, spurious flags on surrounding cues, and translations preserving
both contrasting senses. Separate synthetic results from real dialogue.
Grade every distinct wording once per cue in hidden hash order using
the E rubric. Inspect neighbors for displaced content. Check the
expected meaning at the specified cue, accepting paraphrases, and
report missing, reversed, unsupported, displaced and uncertain probes.
The primary outcome is paired fact preservation by language. Count
title wins, ties and losses across both languages. Use the phrase as
the synthetic unit. Count major errors fixed and introduced relative
to dialogue alone, damage to clean cues, reading limits, timings and
failed calls. Charge reused stages once per standalone workflow. Require
improvement in both languages with no new major errors for further
validation. No production recommendation without fresh titles and
independent bilingual assessment.


**Lock before calls.** Six of 22 titles lacked a qualifying window.
All 16 remaining passages passed overlap checks. Nine ASS and seven
SubRip tracks contributed 96 target cues (118 display lines) and 64
context cues. The local lock digest is
`c4db2e12d52302a328d39c705f13d176cf90c250d65a6fd99e3188b28440cdb0`.
There are 64 facts and eight candidate positions where later text
may help, including reference resolution and fragments. Other cues
can still be ambiguous. A flag outside these marks is not automatically
a false diagnosis. Report edits to previously correct cues separately.

For the [authored set](datasets/lookahead.json), each phrase is the
second of three target cues. A single informative or neutral sentence
plus three fixed neutral lines form the later window. Share the direct
draft across the three contexts because its input is identical. Score
the 16 resolved cases per language. Grade uncertain translations only
for independent defects, accepting either plausible sense. For G count
facts that move across a cue boundary as displaced. In the assisted
workflow, regenerate the same batch with the detector notes, then copy
back only the selected display lines. Include both translations and
detection in the time. A structurally invalid detector result or no
accepted notes leaves the dialogue-only draft intact. The validator
checks quotation and ID format. It cannot verify semantic support.


### Reproducing the automatic comparison

Use the E study prerequisites and a local Gemma profile on 8780.
From the repo root, replace HOST with the Ubuntu SSH alias. Collection
uses the prior private source sets to check for repeats. New material
needs its own facts file. Before any call, read the sources and supply
one object per G ID with a facts object mapping four one-based cue
numbers to English facts and an expected array of cue numbers where
later dialogue may help, possibly empty. Keep the file private.
The freeze step stores a write-once copy and the source digest.

```powershell
node research/suite/judge.cjs lookahead HOST
node research/suite/lookahead.cjs sources
Get-Content -Raw data/research-v1/later-facts.json | node research/suite/lookahead.cjs freeze
$env:RESEARCH_USE_LOCAL_GEMMA='1'
node research/suite/lookahead.cjs run
node research/suite/lookahead.cjs blind
node research/suite/lookahead.cjs rate 'ID=GRADES/CHECKS'
node research/suite/lookahead.cjs score --csv
```

Use the E grading syntax. Repeat blind and rate until all 80
passage-language pairs are locked. The display includes all four later
lines for G and the variable continuation for the authored triples.
With ambiguous controls, omit the slash and checks. The source-only
detector schema expects a dash for no ambiguity, a question mark for
unresolved ambiguity or a quoted span, evidence ID and English gloss
separated by pipes. No tuning during the run. Labels are locked by
passage as each completes. Grading is by one AI assessor.

In [lookahead.csv](lookahead.csv) direct, auto and review all use
dialogue as the reference for changed, fixed, added and cleanDamage.
For auto, flagged means accepted source notes. A correct draft may
still contain an ambiguous source cue. Count reviewed false alarms
separately. Expected, matched, uncertain and rejected concern detection.
Source decisions repeat across languages. For auto, withheld counts
unselected cues whose proposed translations differed from dialogue.
Modified lists actual changes. For direct it describes a comparison
of independent drafts. Read grade and fact codes as in E. Interpret
time columns as standalone workflow estimates in milliseconds, including
reused drafts, shared detector time and rejected attempts.


## H · Dialogue direction, distance and scene boundaries

Freeze this design before collection. Search all 22 B titles in B order
for a new 12-cue window between 410 and 850 seconds on the same eligible
embedded English tracks. Exclude time overlaps with B/D/F/G, then apply
G's exact timed cue and normalized three-cue exclusions including G.
Accept every survivor, one per title. Require positive durations, no
overlaps, gaps at most 60 seconds and four central targets with no
internal gap over three seconds. Prefer the first gap over three seconds
immediately before the targets on odd titles, after on even titles,
then the opposite edge, then any such gap in the flanks, then continuous
dialogue. This deliberately enriches pauses. Reused titles are exploratory.

Before generation lock one factual check per target and classify each
flanking gap over three seconds from source dialogue alone as likely
continuation, likely switch or unclear. These are impressions, not video
verification. Add original paired sense controls with a decisive clue
before or after, near or distant, and a competing clue across a known
scene cut. Vary whether timing identifies the cut or hides it and whether
a long same-scene pause intervenes. Keep these separate from real results.

Compare earlier + later English cues 0+0, 2+0, 4+0, 0+2, 0+4, 2+2,
4+4 and 4+4 stopped on each side at the first gap strictly over three
or six seconds. Include a known-cut control on authored inputs only.
Never trim targets. Same Gemma G translation profile and read-only
context template throughout, ordinary app prompt for empty context.
Alternate language order, rotate conditions, reuse identical requests.
No detector or editing. Primary paired comparisons are 4+4 against 0+4
and three-second clipping against unrestricted 4+4. Other comparisons
are descriptive. Report how many contexts actually change.

Use G's masked grading and fact codes. Score every target and distinct
rendering before revealing condition identities. Count preserved facts
on the intended cue, changes, major fixes and regressions, damage to clean
cues, structural and reading checks and request time. Group paired fact
differences by title across languages for an exact two-sided sign test.
Show each language separately. No promotion on this screen.


### Reproduce H

Run from the repository root using the original private inputs through G, an
idle Ubuntu app container and the same local Gemma profile used for G.
Replace HOST with the SSH alias. Collection, annotation and rating files
are write-once. The run resumes matching requests.

```powershell
node research/suite/judge.cjs windows HOST
node research/suite/windows.cjs sources
Get-Content -Raw data/research-v1/h-labels.json | node research/suite/windows.cjs freeze
$env:RESEARCH_USE_LOCAL_GEMMA='1'
node research/suite/windows.cjs run
node research/suite/windows.cjs blind
node research/suite/windows.cjs rate 'ID=GRADES/CHECKS'
node research/suite/windows.cjs score --csv
```

Prepare the private annotation file after inspecting sources. Key each
object by H ID. Give it a `facts` object keyed 1 through 4 and a `cuts`
string with one C (continuation), S (switch) or U (unclear) per displayed
gap, from left to right. Compare unrounded microseconds. Displayed gap
durations are rounded. The lock covers the sources, annotations, authored
controls and arm definitions. Blind shows up to eight outstanding groups.
Repeat blind and rate using the G syntax until complete. Timing variants
share the same possible renderings. Rate each distinct wording once per
sense and language and transfer by exact text only.

The source and annotation lock for this run has SHA-256
`ed54aac263cf067bb978ee747d90e84c11e2ee21f4b23420985a5deebb5342c6`
using the suite's JSON hash. The [authored rows](datasets/windows.json)
give a target, two competing clues and the two intended senses in order.
For each phrase the clues stay in place while the target changes scene.
The decisive clue is one or three cues away. In cut8 and cut4 the gap at
the true cut is eight or four seconds. In pause8 the eight seconds fall
on the same-scene side. All other gaps are one second. The known arm
keeps the four cues in the correct scene. A translation natural for both
senses counts as preserved for each. This cannot prove disambiguation.

In [windows.csv](windows.csv) p and f give counts before and after.
Gap arms start with four on either side. Reference, changed wordings,
major fixes and additions, and clean damage are relative to the listed
`ref`. Read `gaps` as the number of source cues before each long pause
in the full passage. A request ID identifies one measured translation.
Sum milliseconds per arm for standalone estimates, deduplicate request
IDs for measured translation time including app processing. Preserve authored timing variants as
paired counterfactuals. Never add them together as independent evidence.
For H, R covers a conflicting meaning, including a wrong sense.
An implied direction can be missing from a fact check even if the cue
is usable. After grading we also looked at sensitivity to four
judgment-dependent passages and grouped passages by whether any gap
had a likely switch. Both are descriptive follow-ups.

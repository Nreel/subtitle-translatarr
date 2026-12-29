# Subtitle translation studies with Gemma and Qwen

**Keep the current defaults while we gather stronger evidence.**
On fresh passages from 22 previously sampled titles, Gemma preserved
170/176 facts with four English cues before and four after each batch.
Four later cues alone preserved 165. All five extra facts came from
Russian. French tied overall and one cue acquired a major error.
Use both sides as the next research candidate. A pause alone was
an unreliable reason to discard dialogue.

[Study design and reproduction](PROTOCOL.md) · [Paired results](results.csv) ·
[Model roles and timings](roles.csv) ·
[Fresh titles](holdout.csv) ·
[Judge prompts](judges.csv) ·
[Back-translation](reverse.csv) ·
[Source meanings](sense.csv) ·
[Automatic detection](lookahead.csv) ·
[Dialogue windows](windows.csv) ·
[Original test dialogue](datasets/dialogue.json) · [Earlier studies](archive/README.md)

| Result at a glance | Finding |
| --- | --- |
| [Dialogue windows and scene cuts](#14-how-much-dialogue-should-gemma-see) | Four cues each way left five major errors. Stopping at pauses over three or six seconds left eight or nine. |
| [Automatic detection](#13-does-automatic-ambiguity-detection-add-to-later-dialogue) | Later dialogue alone tied or beat automatic detection on all 16 titles. Detection helped on four of eight authored phrases and hurt on one. |
| [Meaning before translation](#12-does-resolving-a-phrase-before-translation-prevent-errors) | Choices plus review left one major error. Ordinary review left two and introduced none. |
| [Back-translation](#11-does-a-separate-back-translation-help) | Original and separate review each preserved 76/80 facts. Hiding the target text raised false alarms without repairing more errors. |
| [Judge prompts](#10-can-a-different-judge-catch-the-missed-errors) | On 400 new translations, reverse reading left eight major errors, the original judge ten and the fact check eleven. The two leading methods tied after excluding disputed material. |
| [Fresh titles](#9-does-the-gemma-workflow-hold-up-on-new-titles) | Four titles improved, 18 tied and none worsened on major errors. One title accounted for half the repairs. |
| App defaults | Every prompt and Conversation each kept 15/16 facts on four held-out titles. |
| Numbered review | Reached 16/16 once, then 15/16 with a potentially serious new implication. |
| [All-cue audit](#5-does-the-editor-fix-natural-errors) | On 80 additional cues the editor fixed neither major draft error and introduced two. |
| [Continuous text](#6-translate-continuous-text-then-review-and-split) | Two selective review rounds changed no fresh drafts. They repaired all four planted errors. |
| [Video frames](#7-do-video-frames-help) | No major-error gain on real dialogue. Correct speaker information mattered on controlled examples. |
| [Translation and review roles](#8-should-a-second-model-review-the-translation) | Gemma with thinking enabled for review and correction reduced major issues from four to one on 200 real cues. Total time rose from 26 seconds to 262. |
| Server capacity | Identical short requests produced identical translations from 4K to 128K. The app's own budget changed batching. |
| Coverage | 427 completed passage runs, one failed, plus separate challenges and one full episode. [Scope of the retests](PROTOCOL.md#crosswalk-to-earlier-research) |

[Translation and layout](#1-translation-context-and-layout) ·
[Review](#2-review-and-correction) · [Speech](#3-speech-and-thinking) ·
[Other pipelines](#4-what-other-pipelines-change) · [Decision](#decision)

## What the app does today

The app queues work on the media server until a translation backend is
available. For a new Gemma 4 backend the starting configuration is **Every
prompt**, eight display lines per request, thinking off, temperature 1,
top-p 0.95 and top-k 64. A single timed subtitle can use two lines.
The optional **Conversation** mode also carries accepted source and target
pairs forward. The research comparison uses twelve pairs with resets at
gaps over three seconds. Both modes can use a generated season brief,
character relationships, speaker hints and a glossary. Text alone needs
only the translation model. Voice matching and transcription use the
optional companion.

The app sends numbered lines and expects one string per number. It checks
for missing lines, echoes, suspicious duplicates and certain shifts between
timestamps. It retries damaged batches and can split them into smaller
requests. Missing terms get one targeted retry. A line must recover a
missing term without losing another required term in that cue. Specific
agreement and address checks can make narrow changes when identity evidence
is strong enough. Remaining issues can leave a warning. Accepted text goes
into history and a new timed sidecar. Language verification samples the
language of existing tracks. There is no general meaning score or routine
second editor. See the [full workflow and safeguards](../docs/translation-pipeline.md#what-happens-to-one-translation).

## What we measured

Can any change preserve more meaning at the right time without damaging
correct dialogue? Each initial passage has nine timed English cues and four facts
chosen before translation. Each group has two Russian and two French targets.
We compared the same passage and target across methods. A result of 16/16
means all **selected facts** survived, even if grammar, style or another
detail was wrong. One AI reviewer graded distinct wordings with method names
hidden. The reviewer also saw some development drafts when constructing
damage tests. These are preliminary measurements, without independent
human ratings.

| Sample | Purpose | Limits |
| --- | --- | --- |
| Four original conversations | Check designed ambiguities, wrapped dialogue, numbers and negation | Short and deliberately constructed |
| Four development titles | Compare settings and real speech on embedded tracks | Two English and two Japanese audio streams |
| Four separate confirmation titles | Test the fixed project comparisons on unseen outputs | Same audio balance, text only |
| One full episode from development | Compare file integrity, reading limits and placement | Already represented above, no independent reference |
| Paired challenge sets | Test recognition of known errors and protection of valid alternatives | Artificial error rates, many related examples |
| Eight additional ten-cue passages | Check every cue for natural errors before and after numbered review | New passages, possible title overlap with the first screen |

All real sources came from embedded tracks. No external subtitles, translated
sidecars or machine-selected target references were used. The test starts
with parsed text. It keeps generated profiles fixed and skips library sync,
track selection, live identity mapping and media writes. It exercises the
app pipeline for translation comparisons. Separate reviewers receive saved
drafts. Their proposals never change the app or the library.

## 1. Translation, context and layout

How much does the first draft improve when we change the information that
Gemma receives? **Conversation** is the comparison draft for the editor
tests. **Every prompt** is the new-install default. The history-free control
keeps scene boundaries fixed. The default can also change batch boundaries.

| Change | Original facts /16 | Embedded facts /16 | Embedded cues changed /36 | Too fast /36 | Long /36 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Conversation | 16 | 16 | 0 | 5 | 6 |
| Every prompt | 16 | 16 | 14 | 5 | 5 |
| Keep boundaries, remove history pairs | 16 | 14 | 10 | 5 | 4 |
| Previous English only | 16 | 16 | 11 | 5 | 5 |
| Omit generated brief, keep pairs | 16 | 16 | 17 | 7 | 8 |
| Omit both brief and pairs | 16 | 16 | 19 | 7 | 8 |
| Professional translator instruction | 15 | 15 | 15 | 5 | 4 |
| Distinguish speaker, listener and third parties | 16 | 16 | 15 | 5 | 5 |
| Remind Gemma about listener changes after the first batch | 16 | 16 | 13 | 5 | 5 |
| Preserve question intent | 16 | 16 | 10 | 5 | 6 |
| Up to two matching examples | 16 | 16 | 9 | 5 | 6 |
| Same number of unrelated examples | 16 | 15 | 8 | 5 | 6 |
| Repeat with another seed | 16 | 16 | 16 | 6 | 4 |
| Temperature zero | 16 | 15 | 15 | 6 | 5 |
| Repeat the expected line count | 16 | 16 | 9 | 5 | 5 |
| Join eligible lines within a cue, rewrap | 16 | 15 | 10 | 5 | 5 |
| Restrict joining to multiline quotations | 16 | 16 | 11 | 5 | 6 |
| Identify timestamp groups | 16 | 16 | 12 | 7 | 6 |
| Concise wording | 16 | 15 | 14 | 4 | 3 |
| Soft reading targets | 15 | 15 | 15 | 6 | 3 |
| Selective reading targets | 16 | 16 | 10 | 4 | 6 |

Too fast means more than 20 characters per second. Long means at least
one line over 42 characters. These are screening thresholds. A vague
time condition counted as unclear in several French variants. A professional
role and soft targets both lost the restriction to *only* the second locker
on an original example. A second seed alone changed 16 embedded cues.
Small wording differences between settings are weak evidence.

**Earlier prompts revisited.** We ran all seven original role and style
prompts, five wording variants and five baseline temperatures (0, 0.2, 0.5,
0.8 and 1) on the same eight Russian-target lines. The baseline at 1 is
shared, giving 48 outputs across three seeds. The combined, example-heavy
and Russian-language prompts each used the wrong gender for the male
listener in 3/3 runs. The style variant missed 1/3. The ordinary prompt
missed none at any temperature. On twelve separate statements without
subtitle formatting the short and detailed prompts both preserved the
tested meaning. The sample cannot identify a best temperature.

**Generated glossary alone.** Without cast or synopsis, the glossary kept
16/16 original facts with or without history. It kept 15/16 embedded facts
alone and 16/16 alongside prior pairs. The difference was an unclear
time condition in one passage.

**Full episode.** Every prompt used 53 batches and Conversation used 85.
Both preserved 334 cue times without pipeline warnings. Wording changed in
169 cues. Fast cues went from 34 to 33 and long cues from 32 to 38.
The episode did not have a trusted reference for an overall meaning score.
The Conversation audit tried alternative boundaries in 166 overlapping
four-cue windows. In 158 the boundaries stayed put. All eight proposed
changes failed the follow-up check. This cannot establish that every
original boundary was correct.

### What context can and cannot fix

| Planning allowance, same 131,072-token server | Embedded batches | Embedded facts /16 | Original facts /16 |
| --- | ---: | ---: | ---: |
| 128,000 tokens, history 12 | 9 | 16 | 16 |
| 8,192 tokens, history 12 | 9 | 16 | 16 |
| 4,096 tokens, history 12 | 44 | 15 | 15 |
| 4,096 tokens, history 6 | 21 | 16 | 16 |
| 4,096 tokens, reserve only history that fits | 10 | 16 | 16 |

The app reserves space for history before translating. At 4K it often sent
single lines. The experimental planner fits the history to each actual request.
On the same eight final episode lines, sending 2, 12 or 60 prior pairs used
490, 725 and 1,831 prompt tokens. Both longer histories changed three lines.
These comparisons vary what was sent.

**Actual server capacity.** A separate llama.cpp process loaded the same
weights at 4,096, 8,192, 32,768, 65,536 and 131,072 tokens. The eight
request hashes and all 64 translated lines matched at every size. Prompts
used only 284–307 tokens. This does not test retrieval near the limit.

**Which earlier lines matter?** In a station dialogue the model retained
both contrasting sets of speaker, listener, name and relative clues after
32 intervening lines when the clues were included. Trimming to twelve
recent pairs removed those clues. In a separate short-answer test, two
of six contrasting Russian answers failed to change with the preceding
English question. With verified translated history or both turns in the
same batch, all six pairs changed appropriately.

**Does wrong history stick?** In 16 factual repeats with clean history, all
16 facts survived. With a wrong previous translation, three errors returned
(amount, name or day). In a separate Russian noun test, wrong senses occurred
in 0/16 uses without clues, 4/16 with wrong history, 8/16 with a wrong glossary
and 0/16 with correct glossary plus wrong history. Each noun appeared twice.
The glossary can reinforce an error as easily as a correction.

**Can the model validate the glossary?** Choosing between two senses in both
orders selected the supported term for 14/24 clear cases. It committed to
one translation for 1/12 mixed-sense cases. Across 24 second mentions,
the right sense survived 20 times without a glossary, 23 with raw slash
alternatives and 22 with screened choices. This small set cannot justify
automatically rewriting entries.

**Does register persist on retry?** We forced a duplicate so two replies
were retried separately. With the same listener, both lines used the expected
register in 5/16 pairs without an address hint and 14/16 with a hint.
For a switch to a parent, all four ordinary pairs were appropriate and
all four hinted pairs became inconsistent. All four group changes worked
both ways. Check the current listener before reusing a hint.

## 2. Review and correction

Each detector below saw the same source and draft as its comparator.
A true flag identifies a planted error. A false flag targets an accepted
translation. Neither number tells us whether a replacement is correct.

| Task and method | True flags | False flags | Abstained or invalid |
| --- | ---: | ---: | ---: |
| Facts and quantities, direct correction proposed | 21/32 | 5/36 | 0 |
| Same, with a source explanation | 25/32 | 3/36 | 1 |
| Compare answers to an authored question | 27/32 | 8/36 | 6 |
| Compare answers to a generated question, thinking off | 7/32 | 2/36 | 52 |
| Unsupported detail or time, general review | 15/16 | 9/24 | 0 |
| Same, focused review | 14/16 | 5/24 | 0 |
| Missing request, question type changed | 12/24 | 2/24 | 0 |
| Same, check every requested action | 20/24 | 0/24 | 0 |
| Fluent omissions, ask for the missing words | 22/24 | 0/48 | 0 |
| Duplicates, compare English sources | 24/24 | 4/24 | 0 |
| Same, show the repeated translation | 20/24 | 1/24 | 0 |
| Misplaced text, identify affected positions | 54/54 | 0/114 | 0 |
| Same, match drafts without timestamps | 46/54 | 1/114 | 2 |

Generated questions covered only 4 of 18 distinct English statements with
thinking off. Including the failures prevents a misleading score based only
on answered questions. The explanation changed Russian detection from 10
to 13 of 16 and French from 11 to 12 of 16. False positives were 1 → 1
and 4 → 2 out of 18 respectively. Results are paired across languages.
The direct prompt focuses on quantities, so its performance on other
relationships is a stress test.

In a separate joined-draft run, Gemma rated all twelve of its own drafts
4 or 5. It even gave a malformed Russian verb 5/5, reported no issue,
then silently corrected the verb when restoring the line break.

On eight deliberately changed embedded drafts, a general reviewer and
an authored factual question each flagged all eight and accepted all
eight originals. These were direct substitutions, such as a different
location. Neither result measures detection of spontaneous errors.

| Further check | What happened | What it means |
| --- | --- | --- |
| Initial ownership | 32/32 correct in one line. Splitting gave 30/32, or 31/32 with guidance. | Keep the owner visible. |
| Context for a reviewer | Isolated review flagged 21/24 errors, nearby English 19, English plus examples 20. All spared 24 valid drafts. | Extra context can distract. |
| Targeted Russian retry | General review restored 14/24 exactly, pronoun-focused review 16/24. Both preserved all 24 controls. | Exact reference matching misses some valid alternatives. |
| Connected fragments | A guarded check restored 15/16 exact endings and kept 16/16 valid. On longer sentences the expanded reviewer restored 7/8 but kept just 18/24 controls exactly. | A good result on two fragments did not transfer cleanly. |
| Compression | A guard accepted 14/16 valid shortenings and 0/16 damaged ones. | Limited to authored pairs that fit. |
| English left behind | The filter led to 12/16 attempted repairs and also changed 2/16 protected examples. | An English title or quotation may be intentional. |
| Five-point Gemma self-rating | At score 3 or below, 11/12 damaged drafts flagged and 0/12 valid ones flagged. Asking for cut offsets lost one four-item response. | Calibration on planted mistakes cannot certify Gemma’s own fresh work. |
| Rendered defects | Flagged 16/16 damaged and 2/36 intact outputs. A narrow local patch acted on 8 damaged and no intact cases. | Detection and repair have different risks. |
| Quoted dialogue | Both multiline quotations were split into multiple quote pairs in each language with both straight and typographic input. | Changing source punctuation alone did not prevent this. |

### Placement deserves its own test

The 54 damaged positions above came from four-cue batches with obvious
swaps, shifts, repeats, omissions or spills. In a separate challenge,
moving one word or deleting it produced identical middle fragments.
The focused alert detected 3/8 moves, falsely called 2/8 omissions moves
and left 8/8 originals alone. Asking for a three-way label called every
example intact. Some single words are grammatical links that can move
legitimately. A mechanically changed boundary is a stress condition,
not proof of a meaning error.

## 3. Speech and thinking

| Input on four embedded passages | Facts retained | Cues changed from Conversation |
| --- | ---: | ---: |
| Text with profile | 16/16 | 0/36 |
| Add speech | 15/16 | 21/36 |
| Ask Gemma to resolve disagreements | 14/16 | 20/36 |
| Screen speech first | 15/16 | 13/36 |

In one passage the transcript turned a footstep into a stabbing. The speech
variant then changed the action in French. This is a disagreement with
the embedded English source. Audio fidelity would require checking the
recording independently. On six synthetic disagreements with decisive
follow-up evidence, comparing the two readings in both orders got 4/6
with thinking off and 5/6 with low. Summarizing the evidence first gave
4/6 and 1/6. Both approaches abstained on both ambiguous cases.

On two development passages, thinking low retained 7/8 facts with a
profile, 7/8 with speech and 8/8 without the profile. Low on the first
batch alone retained 8/8. One uncertain time condition separates several
scores. There is no reliable gain here.

On 32 balanced synthetic translations with the source and transcript
reversed, the usual speech rule retained 15 supported readings and the
disagreement prompt retained 16. Four underlying contrasts account for
all 32. When screening hints with the order reversed as well, neither
effort kept any of the four corrective speech claims. Screening can
remove the evidence needed to improve a subtitle.


## 4. What other pipelines change

We tested **local adaptations** using the same Gemma model. No external
service received a subtitle. These results describe the [implemented
comparisons](suite/projects.cjs), not the quality of the upstream products.

| Method | Original /16 | Development /16 | Confirmation /16 | Titles better / tied / worse than Conversation |
| --- | ---: | ---: | ---: | ---: |
| Conversation | 16 | 16 | 15 | 0 / 4 / 0 |
| Every prompt | 16 | 16 | 15 | 0 / 4 / 0 |
| Example exchange with profile and history | 16 | 16 | 14 | 0 / 3 / 1 |
| Summary of the opening batch | 16 | 15 | 14 | 1 / 1 / 2 |
| Join within a cue, split by length | 16 | 15 | 14 | 0 / 3 / 1 |
| Also allow joining across cues | 16 | 14 | 10/12 completed | 0 / 2 / 1 plus one failure |
| Faithful draft | 16 | 16 | 14 | 1 / 1 / 2 |
| Polish the faithful draft | 16 | 16 | 13 | 1 / 1 / 2 |
| Five ranked examples | 15 | 16 | 13 | 0 / 2 / 2 |
| Five unrelated examples | 16 | 16 | 15 | 0 / 4 / 0 |
| Four nearby English lines each way, no history pairs | 16 | 14 | 15 | 0 / 4 / 0 |
| Prior English only, fresh run | 16 | 15 | 14 | 0 / 3 / 1 |
| Generic revision | 16 | 16 | 14 | 1 / 1 / 2 |
| Suggestions then revision | 16 | 16 | 15 | 1 / 2 / 1 |
| Editor without neighbors | 16 | 16 | 15 | 1 / 2 / 1 |
| Editor with neighbors | 16 | 16 | 15 | 0 / 4 / 0 |
| Require a serious error and exact quotation | 16 | 16 | 15 | 0 / 4 / 0 |
| Editor with neighbors and numbered output | 16 | 16 | 16 | 1 / 3 / 0 |

### How to interpret these comparisons

* **Examples and scene context.** Inspired by [manga-image-translator](https://github.com/zyddnys/manga-image-translator),
  we supplied an example exchange alongside history and the generated glossary.
  For [LLM-Subtrans](https://github.com/machinewrapped/llm-subtrans/wiki/GUI#scenes-and-batches)
  we added an English summary to later batches with history. One passage reset
  before the summary could be used. On a confirmation passage, an entire
  prohibition disappeared while the output still passed structural checks.
* **Segmentation.** [PleasantTranslate](https://github.com/zaggo/PleasantTranslate#split-translations)
  motivated proportional redistribution at word boundaries with a punctuation
  preference. Only three of twelve passages had an eligible cross-cue join.
  One hit the output limit. On another the numeral appeared before the noun's
  timestamp. The other nine passages cannot establish the effect of joining
  across cues. Splitting at a valid word boundary does not guarantee a valid
  meaning boundary.
* **Separate style pass.** Following the [VideoLingo code](https://github.com/Huanshere/VideoLingo/blob/main/core/translate_lines.py)
  and [technical guide](https://github.com/Huanshere/VideoLingo/blob/main/docs/pages/docs/tech.en-US.md),
  we used a dedicated faithful draft followed by an optional naturalness
  pass. The editor retained the draft for 18 of 27 batches because its
  answer was unusable. Compare polish to its own draft. A higher fluency
  score would need independent native-language ratings.
* **Which examples help?** [Google adaptive translation](https://docs.cloud.google.com/translate/docs/advanced/adaptive-translation)
  informed the five-pair test. We ranked original bilingual examples by
  English keyword overlap. Of 40 supplied pairs on confirmation, only 21
  had a keyword match. The other slots were filled by rank. Controls had
  no matches and equal total character count. This is a test of simple
  retrieval. [DeepL's context guidance](https://developers.deepl.com/docs/learning-how-tos/examples-and-guides/how-to-use-context-parameter)
  motivated separating surrounding English from translated history while
  keeping the translation rules fixed.
* **Review.** [AI SubContext](https://github.com/diodiogod/AI-SubContext#optional-second-pass-translation-review)
  informed the independent editor with up to five source cues each way.
  [Translation Agent](https://github.com/andrewyng/translation-agent)
  inspired adding specific suggestions before revision. The generic
  revision changed the identity of a gift giver on a development passage.
  The fact check for accepting a golden gift still passed. This is why
  even a perfect selected-fact score needs a broader audit.
* **Error evidence and timing.** [XCOMET](https://github.com/Unbabel/COMET)
  inspired asking for the exact words, category and severity. We required
  both a matching line number and a matching quote. [SubER](https://aclanthology.org/2022.iwslt-1.1/)
  motivated checking timing and placement alongside meaning. We used
  neither model scores nor a SubER score. No trustworthy timed reference
  existed for the real tracks.

### Can the editor fix a known error without making another?

We also tested the same six editors on eight unrelated English facts in
two languages. Each had a correct and a damaged rendering. A batch never
contained both versions. The reviewer saw 58 distinct target wordings with
method labels hidden. The score below asks only whether the tested
relationship or numerical boundary survived. A fallback keeps the draft,
so it can protect good text while missing a correction.

| Method | Fixed /16 | Correct facts lost /16 | Good drafts reworded /16 | Fallback batches /8 |
| --- | ---: | ---: | ---: | ---: |
| Generic revision | 11 | 0 | 10 | 3 |
| Suggestions then revision | 10 | 0 | 10 | 3 |
| Editor without neighbors | 8 | 0 | 8 | 4 |
| Editor with neighbors | 13 | 0 | 10 | 2 |
| Exact error spans | 0 | 0 | 0 | 0 |
| Numbered editor with neighbors | 16 | 0 | 14 | 0 |

The span reviewer issued 14 accusations. Eight quotes belonged to damaged
drafts and six to correct ones. None matched the supplied ID, so the guard
declined them all. Numbered output kept every batch usable in the initial
passage comparison, versus 10 fallbacks in 27 batches with the unnumbered
neighbor editor. The numbered editor also invented an exam while correcting
a passing threshold. Its accuracy on the tested fact hides that addition.

**The apparent lead disappeared on repetition.** We changed the requested
seed to 1702 on the same four confirmation titles after seeing the result.
Both Conversation and its numbered revision retained 15/16. In the first
run the editor clarified that a bird would have to be removed. On repetition
it introduced wording that could imply killing it. One of eleven repeat
editor batches fell back. A separate synthetic edit also spoiled quotation
marks and another worsened Russian grammar. This repeat is a sensitivity
check on the same titles. Counting the ambiguous initial draft as acceptable
would remove the first run's one-point lead as well.

## 5. Does the editor fix natural errors?

**The numbered editor changed 14 of 80 cues. It fixed neither major
error in the drafts and introduced two more.** Six titles tied on major
errors, two got worse and none improved. Both versions preserved all
80 start and end times. Every editor batch returned usable output.

We took ten consecutive English subtitles from each of eight distinct
titles. One AI reviewer compared both versions against the source in
context, with draft and edit randomly assigned to the left or right for
each passage. Grades and reasons were saved before revealing the order.
The [audit protocol](PROTOCOL.md#follow-up--all-cue-audit) counts only
the worst issue in each cue. Major errors affect meaning. Minor issues
include awkward phrasing and punctuation.

| Passage | Target | Changed /10 | Major, draft → edit | Fixed | New major | Minor, draft → edit |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A1 | Russian | 5 | 0 → 0 | 0 | 0 | 4 → 4 |
| A2 | French | 0 | 1 → 1 | 0 | 0 | 0 → 0 |
| A3 | Russian | 1 | 0 → 0 | 0 | 0 | 1 → 0 |
| A4 | French | 1 | 0 → 0 | 0 | 0 | 0 → 0 |
| A5 | Russian | 2 | 0 → 1 | 0 | 1 | 4 → 2 |
| A6 | French | 2 | 0 → 0 | 0 | 0 | 2 → 2 |
| A7 | Russian | 1 | 0 → 0 | 0 | 0 | 1 → 2 |
| A8 | French | 2 | 1 → 2 | 0 | 1 | 4 → 3 |
| **All 80 cues** | | **14** | **2 → 4** | **0** | **2** | **16 → 13** |

In A5 the edit turned stealing someone else's vehicle into accelerating
one's own. The Russian draft used ambiguous slang that can convey theft.
If we count that ambiguity as major, the result becomes **three major
errors before, four after, one introduced and none fixed**. In A8 a
French edit broke the phrase expressing a wish to have spent more time
together. The editor also missed an unsupported inference about student
status in A2 and a lost condition on an invitation in A8.

The editor cleared three minor issues and introduced two. Two other
minor issues became major, which accounts for two of the three fewer
minor marks. With so few natural major errors, we cannot estimate a
reliable repair rate. The perfect result on 16 planted errors did not
carry over to these passages.

## 6. Translate continuous text, then review and split

**Does Gemma catch more mistakes if it can read the translation before
the subtitle breaks go back in?** We tested four new [authored passages](datasets/continuations.json)
and eight new passages from embedded tracks. Each has six timed subtitles
including a sentence across timestamps. See the [protocol](PROTOCOL.md#continuous-translation-and-video-frames)
and [checkpoint results](flow.csv). These runs are separate from the
original 428 comparisons.

1. Translate the six cue texts together, either as individual entries,
   joined continuations, or one continuous paragraph.
2. Ask Gemma in a fresh conversation to score each draft from 1 to 5
   against the English. Send scores of 3 or lower with a specific issue
   to another call for correction. Keep everything else unchanged.
3. Repeat with a second assessment that sees the current draft and source
   without the earlier verdict. Both rounds use the same model.
4. At all three checkpoints, restore the original cue and line counts
   in code. Choose word boundaries by relative length and punctuation.
   Verify the words survived and the saved SRT kept every timestamp.
   Check meaning and placement separately with method names hidden.

The app comparison used **Every prompt** without a generated brief. All
methods requested temperature zero to reduce variation. The three custom
methods share a prompt. The app uses its own instructions and checks.

| Method | Embedded passages usable | Major errors, draft → first → second | Misplaced boundaries, embedded | Major errors, authored | Misplaced boundaries, authored |
| --- | ---: | ---: | ---: | ---: | ---: |
| App comparison | 8/8 | 0, no editor | 0 | 0 | 0 |
| Cue entries | 8/8 | 3 → 3 → 3 | 0 | 0 | 0 |
| Sentence groups | 7/8 | 2 → 2 → 2 | 0 | 1 | 5 |
| Whole paragraph | 8/8 | 1 → 1 → 1 | 1 | 1 | 4 |

One sentence draft failed the output contract. The missing passage is
excluded at all three checkpoints. The count of major errors is a single
AI assessment. A zero leaves minor issues and uncertain speakers unresolved.
The paragraph avoided a possessive reversal but moved a reaction into the
preceding speaker's subtitle. In the authored comparison, a verb and a
comparison moved across timestamps even though the SRT times were exact.
Both joined approaches added a monthly schedule to a reference to the first
two Sundays. Accepting that inference removes their one authored meaning
error and leaves the placement findings unchanged.

**No accepted corrections on fresh drafts.** Across both experiments,
67 of 68 custom drafts were usable. Of 134 reviews, 130 returned valid
structures. Of 436 group scores, 435 were 4 or 5. The one proposed repair
returned extra entries, so the guard kept the original. This means the
review stages rarely acted, even on a reversed possessive. The first pass
did repair **4/4** deliberately altered paragraphs and kept **4/4** intact
controls verbatim. The second pass preserved all eight. These errors were a
wrong day, reversed instruction, reversed comparison and changed time.

## 7. Do video frames help?

The [manga translator's two-stage implementation](https://github.com/zyddnys/manga-image-translator/blob/35bb0de1effe55e795188c072655808dad1b14c7/manga_translator/translators/chatgpt_2stage.py)
uses vision to correct OCR and reading order before translation. It can
include images again when translating. Embedded subtitles already contain
ordered text. We tested visual clues during drafting and kept the two
review rounds text-only. The review loop is our experiment.

[BigVideo](https://aclanthology.org/2023.findings-acl.535/) and
[EVA](https://aclanthology.org/2023.emnlp-main.260/) motivate testing
ambiguity separately. [Work on film subtitles](https://aclanthology.org/2026.eamt-2.28/)
also highlights a practical problem with timing. A frame can show a
listener while somebody else speaks.

Gemma correctly identified both solid-color controls. We sent six midpoint
frames in one sheet, then compared them with text alone and a sheet from
another title. Image order varied by title. Each row below uses exactly
the same passages in all three conditions.

| Grouping | Comparable passages | Major errors, text / matching / unrelated | Cues changed by matching / unrelated frames | Misplaced boundaries, text / matching / unrelated |
| --- | ---: | ---: | ---: | ---: |
| Sentences | 7 | 2 / 2 / 2 | 7 / 7 of 42 | 0 / 0 / 0 |
| Paragraphs | 8 | 1 / 1 / 2 | 13 / 12 of 48 | 1 / 1 / 1 |

Matching frames left every comparable passage tied with text alone on
major errors. Both image variants completed the extra sentence passage
and both reversed ownership there. On the unrelated paragraph trial,
a complaint about prices became a specific criminal charge. Treating
this as exaggeration would remove that difference. The graded cases
also include loss of an explicit bribe and a soldier's affiliation.
No independently verified speaker labels were available for real speech.

### When the speaker is known

We assigned two invented English lines to six fictional characters in
the extracted frames. The Russian and French versions each require two
matching forms of agreement. Both had to be correct. These are **six
chosen roles** tested twice, without a speaker identification benchmark.

| Input | Correct speaker and language pairs /12 |
| --- | ---: |
| Text only | 6 |
| Explicit grammatical gender in text | 12 |
| Matching sheet and assigned speaker panel | 12 |
| Sheet with the opposite assigned character | 0 |
| Matching sheet, timing only | 12 |
| Matching sheet without a frame number | 12 |
| Only the frame at the assigned time | 10 |

**The speaker switch exposed a weakness.** We assigned the same lines
to a second character elsewhere in each of two scenes. With a whole
sheet, Gemma kept the original agreement even after the indicated panel
changed. It got both characters right in **0/2 scenes** in either
language. With only the corresponding frame, it got both right in **1/2**
in each language. A verified text hint was sufficient on the original
six roles. We cannot infer a percentage chance of improvement across a
library from this test.

## 8. Should a second model review the translation?

We used 24 passages from embedded English tracks and kept all 200
timestamps. Both translators got the same 100 cues for French and 100
for Russian. The app translated eight display lines at a time in Every
prompt mode, without a season brief, audio or images. We froze both
drafts before running the review comparisons. A separate test used 36
authored cues. The challenge set contained 24 planted errors and 24
accurate alternatives. No external subtitle files served as references.

### Translation

| Installed profile | Major RU /100 | Major FR /100 | Minor /200 | Fast /200 | Long /200 | Time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Gemma 4 26B A4B, app preset | 2 | 2 | 22 | 53 | 31 | 25.6 s |
| Qwen4 35B A3B, PolyStrata defaults | 1 | 3 | 42 | 51 | 23 | 396.0 s |

Both preserved all timestamps and had zero major errors on the separate
36 authored cues. Gemma had one minor issue there and Qwen had four.
The installed Qwen is [Unsloth UD-Q4_K_XL, revision 3260a77](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/3260a77d6f04ad2a5b227b1915b6a1d148140fad/UD-Q4_K_XL).
An earlier run applying the Gemma preset to Qwen produced 17 major issues,
including mixed languages. We excluded it from review. Sampling, thinking
and seed all changed together, so we cannot attribute the difference to
one setting.

### Judgment

Each judge reviewed both drafts with the same prompt. There were
**eight major issues, 64 minor issues and 328 clean translations** across
the two renderings of the 200 real cues. A hit means the judge flagged a
cue with a major issue. A false alarm means it flagged a clean cue.
Time covers judging the 400 translations only. The last two columns
come from separate controlled examples.

| Judge | Major hits on Gemma /4 | Major hits on Qwen /4 | Minor flags /64 | False alarms /328 | Time | Planted hits /24 | Clean controls flagged /24 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Gemma off | 0 | 1 | 5 | 4 | 24 s | 21 | 1 |
| Qwen off | 3 | 0 | 25 | 44 | 99 s | 23 | 4 |
| **Gemma on** | **3** | **2** | 6 | **1** | 366 s | 24 | 1 |
| Qwen low | 3 | 1 | 10 | 15 | 351 s | 24 | 1 |
| Qwen high (default) | 3 | 1 | 11 | 6 | 488 s | 24 | 1 |
| Qwen xhigh | 3 | 1 | 11 | 8 | 522 s | 18 | 0* |

\* One xhigh response failed validation. It covered six damaged and
six intact French examples. We counted the six missed errors. Only 18
clean controls received valid judgments. All real reviews were usable.
Qwen low and xhigh were judge-only comparisons. The installed Gemma
template has a single thinking switch.

Gemma with thinking enabled and Qwen at default effort both identified
three issues in the Gemma draft. They caught a threat interpreted as a
bird flying away, a theft rendered as cutting off another vehicle, and
a missing qualification on an invitation. Gemma also caught a literal
highway theft in a complaint about a price in Qwen's translation. Both
missed awkward French for bribing one's way past a checkpoint. That
last severity judgment is debatable. Counting it as minor for both
would leave each translator with three major issues.

### Does thinking help the corrector?

Each corrector saw the same four sets of diagnoses. We also asked all
four correctors to edit directly, without a judge. Each cell shows
**major issues repaired / new major issues introduced** across the
400 real translations. An edit can repair at most eight. A missed or
rejected correction leaves the draft in place.

| Judge | Gemma off editor | Qwen off editor | Gemma on editor | Qwen high editor |
| --- | ---: | ---: | ---: | ---: |
| No judge, edit all | 6 / 1 | 3 / 6 | 4 / 0 | 4 / 3 |
| Gemma off | 1 / 0 | 0 / 1 | 1 / 0 | 1 / 1 |
| Qwen off | 1 / 2 | 2 / 4 | 3 / 0 | 2 / 0 |
| Gemma on | 4 / 0 | 4 / 1 | **5 / 0** | **5 / 0** |
| Qwen high | 4 / 0 | 2 / 0 | 4 / 0 | 4 / 1 |

The noisy Qwen-off judge provides a useful stress test. Of 44 clean
cues it questioned, Gemma left 10 verbatim with thinking off and 28
with thinking on. Qwen left 11 and 29 respectively. Edits introduced
minor or major issues on 8, 2, 13 and 3 of those cues respectively.
Direct editing also had risks. Gemma off fixed six major issues across
both drafts, but changed 144 cues and introduced a new major error.

With the Gemma-on judge, the two thinking editors tied on major repairs.
Gemma ended with 60 minor issues across both drafts and Qwen with 64.
On the 36 authored Gemma cues, the Qwen high editor introduced one
major error while the Gemma thinking editor introduced none. On the
challenge both repaired all 24 planted errors with this judge. Qwen
introduced one minor issue on an intact control. One direct Gemma-on
edit failed validation on an authored passage. All 408 requested
selective edits passed format checks.

### What would one workflow cost?

These are stage totals in seconds for the **same 200 real cues with
Gemma translating**. The last column adds the measured stages. Each
workflow reuses the original draft and any shared judgment. The
[full table](roles.csv) includes both translators, the separate
controls, failures and per-passage times.

| Judge | Corrector | Cues changed | Major left | Minor left | Draft | Judge | Edit | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| None | None | 0 | 4 | 22 | 25.6 | 0 | 0 | 25.6 |
| None | Gemma off | 23 | 2 | 24 | 25.6 | 0 | 20.6 | 46.2 |
| None | Gemma on | 14 | 2 | 21 | 25.6 | 0 | 193.7 | 219.3 |
| Gemma off | Gemma off | 1 | 4 | 23 | 25.6 | 11.6 | 1.1 | 38.3 |
| Qwen off | Qwen off | 27 | 4 | 27 | 25.6 | 48.5 | 28.6 | 102.7 |
| Gemma on | Gemma off | 6 | 2 | 23 | 25.6 | 186.2 | 2.0 | 213.8 |
| **Gemma on** | **Gemma on** | **6** | **1** | **21** | 25.6 | 186.2 | 50.7 | **262.4** |
| Gemma on | Qwen high | 5 | 1 | 23 | 25.6 | 186.2 | 41.1 | 252.9 |
| Qwen high | Gemma on | 9 | 1 | 24 | 25.6 | 276.0 | 72.0 | 373.7 |
| Qwen high | Qwen high | 10 | 2 | 22 | 25.6 | 276.0 | 66.9 | 368.5 |

**Switching costs are separate.** We grouped work by model on one
RTX 5070 Ti. One measured switch from ready Qwen to ready Gemma took
15.2 seconds. GPU memory fell from 13,085 to 3,204 MiB before rising
to 13,877 MiB. Switching back took 9.8 seconds, including unloading
Gemma. Qwen's reload alone took 8.65 seconds. These are observations
from one PC, with the companion's standby helper and a temporary
PolyStrata server. The app does not currently switch models by role.

**Next candidate to validate.** Translate with Gemma thinking off,
then enable thinking for judgment and targeted correction. It repaired
two Russian issues and one French issue on three passages. No passage
gained a major error. Two additional cues exceeded the line length
threshold. Three repairs in one sample with a single AI assessor are
too few to establish a reliable advantage. Repeat on unseen material
before changing the app. [Methods, timing and limitations](PROTOCOL.md#splitting-translation-judgment-and-correction)

## 9. Does the Gemma workflow hold up on new titles?

**Yes in this sample, with considerable uncertainty.** We repeated the
most promising workflow from section 8 without changing the prompts.
Gemma translated with thinking off, reviewed the frozen draft with
thinking on, then checked and corrected only flagged cues with thinking
on. Each of 22 new titles supplied ten consecutive embedded English
cues. Translating each into Russian and French gave 440 translations
of 220 distinct source cues. One AI assessor graded every cue with the
draft and edit labels hidden. No external subtitles were used.

| Target | Cues | Major before → after | Major fixed | New major | Minor before → after | Changed cues |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Russian | 220 | 6 → 4 | 2 | 0 | 32 → 30 | 4 |
| French | 220 | 8 → 4 | 4 | 0 | 29 → 28 | 5 |
| **Total** | **440** | **14 → 8** | **6** | **0** | **61 → 58** | **9** |

The judge flagged 11 cues, including six major and five minor errors.
The corrector changed nine and left two minor issues alone. None of
the 365 cues graded clean were flagged. All 44 reviews and nine
correction calls passed validation. All timestamps survived. Cues over
20 characters per second stayed at 108. Cues with a line over 42
characters rose from 64 to 65.

**What changed?** The review fixed an added qualifier that reversed a
refusal, restored an untranslated English word in Russian and fixed
two French idioms in one passage. It missed the distinction between
an idea occurring later and one that lasts only briefly in both
languages. It also missed a claim about all passengers that should
have included everyone aboard.

| Measured time | Draft | Judge | Corrections | Total |
| --- | ---: | ---: | ---: | ---: |
| Russian | 28.0 s | 169.6 s | 31.1 s | 228.7 s |
| French | 27.1 s | 159.6 s | 30.8 s | 217.5 s |
| **Both** | **55.1 s** | **329.1 s** | **62.0 s** | **446.2 s** |

The judge took 74% of total time. All three stages used the same
loaded model. The table excludes source collection, model startup,
restoration of the previous profile and grading.

**How strong is the result?** Across both languages, four titles
improved, 18 tied and none worsened on major errors. Three of the six
repairs came from one title. Only four titles broke the tie, giving
a two-sided exact sign test of p = 0.125. The direction repeated in
both languages, but a dependable advantage across libraries remains
unproven. Some titles share a franchise, and a second bilingual
assessor has not checked the grades.

[Full paired results](holdout.csv) ·
[Sampling and scoring rules](PROTOCOL.md#fresh-title-validation-of-selective-gemma-review)

## 10. Can a different judge catch the missed errors?

**Where the earlier workflow failed.** The judge explicitly accepted
all eight remaining major errors. The corrector never received those
cues. They involved seven source lines across seven titles. The same
time distinction was lost twice, once in each language.

| What changed | Cases | Examples of the meaning at risk |
| --- | ---: | --- |
| Action, role or setting | 4 | Taking cover versus working covertly, stunning versus blinding, location versus a return journey, joining a profession versus involvement with it |
| Scope | 2 | Adding a qualification to a refusal, narrowing everyone aboard to passengers |
| Time | 2 | Treating an idea that occurred later as one that lasted briefly |

Several readings depend on scene context. The table describes one
assessor's interpretation of the dialogue. It cannot establish why
Gemma accepted a particular cue. In two cases the original judge caught
a related problem in the other language, including the added qualification.

**Replaying the misses.** We kept the eight affected ten-cue drafts
and changed only the judge instructions. One version compared facts
in both directions. The other asked Gemma to silently restate the
draft in English and compare what a viewer would understand.

| Judge on the selected passages | All flags | Known misses flagged | Misses repaired | New major errors | Total time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original, saved run | 3 | 0/8 | 0 | 0 | 93.3 s |
| Compare facts | 0 | 0/8 | 0 | 0 | 71.9 s |
| Reverse reading | 4 | 1/8 | 1 | 0 | 92.4 s |

Reverse reading recovered the difference between stunning and blinding
in Russian. One separate correction failed validation and kept the
draft. The facts prompt also missed three minor repairs made by the
original. These passages informed the new prompts, so the comparison
below uses different dialogue.

### New scenes from the same titles

Twenty titles had a second qualifying passage. We translated the same
200 embedded English cues into Russian and French. Each judge saw the
same drafts and used the same selective corrector. Gemma thinking was
off for drafting and on for both review stages. One AI assessor graded
distinct wordings with prompt labels hidden. The counts below cover
400 translations per row. A repair means a major error became minor
or disappeared.

| Method | Major errors left, RU | FR | Both | Major errors flagged | Repaired | Minor errors left | Total time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Draft only | 6 | 8 | 14 | — | — | 43 | 54.2 s |
| Original judge | 4 | 6 | 10 | 4/14 | 4 | 39 | 415.4 s |
| Compare facts | 5 | 6 | 11 | 3/14 | 3 | 43 | 417.2 s |
| Reverse reading | 4 | 4 | **8** | 7/14 | 6 | 39 | 438.2 s |

No method introduced a new major error in this sample. The facts prompt
made one previously good Russian form of address worse. All three
missed a reversal of who filled in as a dance partner in both languages.
The original judge beat the draft on three titles with 17 ties and no
losses (two-sided sign test p = 0.25). Reverse reading beat the original
on two titles with 18 ties and no losses (p = 0.50). It tied on Russian
and missed the requirement to improve both languages.

| Judge | All flags | Clean cues flagged out of 343 | Cues edited | Clean cues damaged | Judge time | Correction time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original | 11 | 1 | 11 | 0 | 308.3 s | 52.8 s |
| Compare facts | 22 | 15 | 8 | 1 | 287.4 s | 75.5 s |
| Reverse reading | 27 | 9 | 14 | 0 | 293.5 s | 90.5 s |

**Why so many flags?** The decoder treated every response other than
an acceptance as an issue. Each new judge copied one entire Russian
passage into its report. Reverse reading also copied a single cue in
another passage. All passed the JSON checks. The corrector kept all
21 copied cues. Excluding exact copies would leave 1, 6 and 1 clean
flags respectively. The table preserves the actual work and time.

All timestamps and cue counts survived. Cues above 20 characters per
second fell from 108 to 107 with the original and reverse prompts and
stayed at 108 with facts. Cues containing a line over 42 characters
fell from 81 to 80 only with reverse reading.

### How sensitive is the lead?

Reverse reading recovered a physical detail in a French joke but
softened the insult. In an invented dialect scene, it translated two
lines left in English but guessed at a different obscure term. The
assessor also questioned a garbled radio call. We repeated the count
without these cases, preserving the original grades.

| Major errors under each exclusion | Draft | Original | Facts | Reverse |
| --- | ---: | ---: | ---: | ---: |
| All 400 translations | 14 | 10 | 11 | 8 |
| Exclude joke and radio call, 396 left | 12 | 8 | 9 | 7 |
| Exclude dialect passage, 380 left | 10 | 7 | 8 | 6 |
| Exclude both groups, 376 left | 8 | 5 | 6 | 5 |

**Recommendation.** Retain the original judge as the experimental
control. Test reverse reading on new titles with independent bilingual
grading. Check for copied reports before sending accusations to the
corrector, and measure whether requesting a replacement report recovers
misses. Neither new prompt qualifies for automatic use.

[Paired judge results](judges.csv) ·
[Protocol and grading](PROTOCOL.md#comparing-three-gemma-judge-prompts)

## 11. Does a separate back-translation help?

**The earlier French advantage did not repeat.** We froze four facts
per scene before generating translations. Ten titles outside the B and
D studies supplied 100 English cues, each translated into Russian and
French. Every method started from the same drafts. The separate method
asked Gemma to translate each draft back into English without seeing
the source, then supplied that reading to the bilingual judge. The
other judges used the original and silent prompts from section 10.

| Method | Russian facts | French facts | Major errors left | Minor errors left | Total time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Draft only | 38/40 | 36/40 | 4 | 25 | 24.1 s |
| Original judge | 39/40 | 37/40 | 3 | 23 | 227.3 s |
| Silent reverse reading | 39/40 | 36/40 | 3 | 23 | 210.7 s |
| Separate reading and bilingual judge | 39/40 | 37/40 | 3 | 22 | 351.0 s |

The original judge improved two titles over the draft with eight ties
and no losses on facts (two-sided sign test p = 0.50). The separate
reading tied the original on every title. Silent reading lost on one
title and tied on nine. No fact shifted to another timestamp. All three
corrected a Russian accusation that turned a single past event into a
habit. Only the original and separate methods restored the strongest
degree of vulnerability in French. One ambiguous survival reference
counted as a failed fact in every method.

| Review stage | Judge | Extra English reading | Correction | Clean cues flagged / 171 | Edits |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original | 162.2 s | — | 41.0 s | 3 | 7 |
| Silent | 150.4 s | — | 36.2 s | 1 | 5 |
| Separate | 160.0 s | 139.1 s | 27.7 s | 1 | 5 |

No previously good cue deteriorated. All timestamps and cue counts
survived. The 31 fast cues remained. Silent reading reduced cues with
a long line from 39 to 38, while both other methods retained 39.
No fresh judgment copied the draft. All replies passed structural checks.

**Authored controls.** All three methods detected and repaired all 24
planted errors in 12 bilingual problems. Original and separate each
flagged one of 24 good translations. Silent flagged none. None damaged
a good translation. Review took 65.9 seconds for original, 61.5 for
silent and 94.0 for separate.
This easy test gave a much more optimistic picture than real dialogue.

### What happens when the judge copies the draft?

We also replayed every affected report from section 10. These three
Russian passages contained 21 copied verdicts. Seventeen copies were
on good cues, four on minor issues. None covered a major error.

| Handling of copied reports | Sent to corrector | Wording changed | Total time including saved draft and judge |
| --- | ---: | ---: | ---: |
| Original handling | 21 cues | 0 | 57.9 s |
| Discard exact copies | 0 | 0 | 30.4 s |
| Ask once more | 0 | 0 | 56.5 s |

All three retries returned valid reports and accepted all copied cues.
Discarding exact copies avoided three unnecessary correction requests.
These cases give no evidence about retries on copied major errors.

### Exploratory follow-up with an English-only judge

The separate readings reflected three major mistakes. Sitting on
something became crushing it, a joke about waist size became a claim
about height, and a question about following someone reversed the
participants. The bilingual judge accepted each one. We then compared
the two English versions alone on the entire sample. The bilingual
corrector still received the original and draft.

| Evidence given to the judge | Facts kept | Major errors left | Minor errors left | Good cues flagged | Total time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Source, draft and English reading | 76/80 | 3 | 22 | 1/171 | 351.0 s |
| Source and English reading only | 76/80 | 3 | 24 | 13/171 | 381.8 s |

The English-only judge missed the same three errors. It raised five
false alarms in French and eight in Russian. In one French passage,
the extra translation guessed the wrong gender from a possessive.
The reviewer attributed this to the draft. The corrector left the
cue intact. The English-only workflow made five edits, damaged no
good cue, kept 31 fast cues and left 38 with long lines. Its judge
took 157.9 seconds and corrections took 60.7 seconds. On the authored
controls it repaired 24/24 errors, flagged 0/24 good translations
and took 91.7 seconds.

**Decision.** Keep the original bilingual judge as the research control.
The additional English pass brought no gain on the primary measure.
The English-only comparison reused material after inspecting the first
results. One AI assessor graded the studies and only four major errors
occurred in the new drafts. These trials cannot establish general
reliability. A useful next test is to check whether Gemma can distinguish
the correct reading from a plausible alternative for a specific source
phrase before asking for a translation. Include ambiguous phrases where
it should abstain.

[Paired back-translation results](reverse.csv) ·
[Study protocol](PROTOCOL.md#source-hidden-back-translation-and-copied-judgments)

## 12. Does resolving a phrase before translation prevent errors?

**Test.** We selected four cues in each of 12 earlier scenes from the
B titles before generating translations. Each had two possible English
readings. Of 48 questions, 45 had a preferred answer and three lacked
enough evidence. We translated all 120 cues into both Russian and
French. One AI assessor graded distinct wordings with method names
hidden. Study 11's review of a direct draft served as the second-pass
comparison.

* **Free explanation** asked Gemma to paraphrase the selected cues
  using the whole English passage, or abstain.
* **Two choices** supplied two hand-written meanings per cue. Gemma
  chose between them or abstained. A second call reversed the options.
  The translator only saw a meaning if the two calls agreed.

The translator received the source plus the English notes. No expected
answer or rejected option accompanied a note. Both approaches depend on
a person selecting cues. The choices also require a person to supply
the alternatives. The preparation stage could see later clues outside
the translator's immediate batch.

### Real embedded dialogue

| Method | Russian facts | French facts | Major errors left | Major errors repaired / added | Minor errors left | Time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct draft | 43/45 | 42/45 | 8 | — | 37 | 29.1 s |
| Free explanation | 44/45 | 41/45 | 5 | 5 / 2 | 32 | 218.6 s |
| Two choices | 43/45 | 45/45 | 4 | 7 / 3 | 38 | 288.6 s |
| Review direct draft | 44/45 | 42/45 | 2 | 6 / 0 | 34 | 309.3 s |

**Knowing the meaning and using it were separate problems.** Gemma
selected the expected reading on 45/45 supported English cues in both
orders. It withheld a note on only one of the three unresolved cues.
Free explanation returned text on all three. One free explanation
repeated an ambiguous word. Giving alternatives helped Gemma recognize
poisoning in a scene where both direct translations implied drunkenness.

**Why the fact count and error count differ.** Two choices preserved
88/90 facts but changed 107/240 translations. One action moved into
the next cue despite identical timestamps. Elsewhere a sound description,
a name and a storage location became major errors. Free explanations
changed 99 cues. Relative to the direct draft, 12 previously good cues
deteriorated with two choices and nine with free explanations, including
minor issues. Ordinary review changed 13 cues and damaged none.

On facts, choices improved three titles, tied seven and worsened two.
Free explanations improved one and worsened one. Ordinary review
improved one with 11 ties. On major errors, ordinary review improved
four titles with eight ties (two-sided sign test p = 0.125). The two
preparation methods each improved three titles and worsened one.

### Authored controls

Six identical phrases appeared in three contexts each. For example,
the same sentence about pitch followed a groundskeeper, a violinist,
or a neutral observation. Two choices gave the intended reading on
12/12 supported questions, but still selected a meaning on three of
six ambiguous questions. Free explanation explicitly abstained once
in six. One nonempty explanation simply repeated the ambiguous phrase.

Both languages together preserved 23/24 supported facts directly,
23/24 with free explanation and 24/24 with choices. Free explanation
introduced a role reversal in Russian despite correctly identifying
a judge in the English analysis. The translated person appeared as
the defendant. The six phrases are the independent units. A single
extra success cannot establish a general advantage.

### Exploratory follow-up combining choices with review

After scoring the initial comparison we ran the same judge and
corrector on every choice-assisted draft. The judge received the
original and translation without the choices or notes. Previously
graded wordings retained their grades. The assessor knew only one
new method was being tested.

| Method | Russian facts | French facts | Major errors left | New major errors vs direct | Minor errors left | Total time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Review direct draft | 44/45 | 42/45 | 2 | 0 | 34 | 309.3 s |
| Two choices, then review | 44/45 | 45/45 | 1 | 1 | 34 | 535.4 s |

Review repaired three of the four major errors in the choice drafts,
introduced none during that step and restored the action that had
moved to the next cue. Compared with the direct translations, the
combined workflow repaired all eight original major errors but retained
a new Russian error introduced during redrafting. The translation
changed a sound description of soft sobbing. Review flagged it but
produced an ill-formed word suggesting sighing. The only lost fact
was different. A Russian sentence still described regular trains but
omitted the explicit connection between places.

Against ordinary review, the combination recovered four facts and
lost one. Three titles improved, eight tied and one worsened on fact
counts (two-sided sign test p = 0.625). The net gain was entirely in
French. The nine ambiguous English questions across both samples
received five unsupported choices despite reversing the options.

| Embedded workflow | English analysis | Translation | Judge | Correction | Fast cues | Cues with long lines |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct | — | 29.1 s | — | — | 61 | 44 |
| Free explanation | 188.1 s | 30.4 s | — | — | 59 | 40 |
| Two choices | 258.3 s | 30.3 s | — | — | 64 | 43 |
| Review direct | — | 29.1 s | 202.6 s | 77.5 s | 60 | 43 |
| Choices then review | 258.3 s | 30.3 s | 182.5 s | 64.3 s | 63 | 41 |

All cue timestamps survived. Times sum two standalone language runs,
charging each for preparation even though the study reused English
analysis. Every model response passed the structural checks.

**Recommendation.** Keep ordinary review as the research control.
The combination missed the no-new-major-error criterion and required
human-written options. The next study tests whether Gemma can find
ambiguous phrases itself and limit changes to those cues.

[Results by passage](sense.csv) ·
[Protocol and scoring](PROTOCOL.md#resolving-source-meaning-before-translation) ·
[Authored controls](datasets/senses.json)

## 13. Does automatic ambiguity detection add to later dialogue?

**On real dialogue, the extra detection pass made no net improvement.**
We froze four facts for each of 16 new scenes from previously studied
titles. Gemma translated six embedded English cues per scene into
Russian and French. Three methods saw the same four additional English
cues as read-only context. The direct control had no later cues.

The detector read the English passage without a draft, human choices
or highlighted words. It had to quote the expression, identify a
supporting later cue and propose a meaning. It could also abstain.
We translated again with those notes and accepted changes only at the
selected cues. Ordinary review used the dialogue-only draft and the
same later cues, without the detector's notes.

### Embedded subtitles

| Method | Russian facts | French facts | Major errors left | Minor errors left | Total time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct | 58/64 | 62/64 | 2 | 21 | 20.9 s |
| Four later cues | **60/64** | **63/64** | 1 | 25 | 21.6 s |
| Later cues and automatic detection | 59/64 | 63/64 | 2 | 24 | 314.4 s |
| Later cues and ordinary review | 60/64 | 63/64 | 1 | 23 | 297.1 s |

Later dialogue improved three titles over direct translation and tied
on 13 for fact count (two-sided sign test p = 0.25). Against dialogue
alone, detection tied on 15 and lost on one (p = 1). Ordinary review
tied on all 16. The individual probes tell a more mixed story. Later
dialogue recovered four facts and lost one compared with direct
translation. The dialogue-only misses comprised two omissions, one
wrong reading and two uncertain cases. No marked fact moved cues.

**How selection failed.** Gemma supplied notes for 17/96 English cues.
Seven overlapped the eight positions where the assessor expected later
context to help. That overlap measures attention to the right place.
It does not establish that the meaning was correct or that a change
was needed. The detector sometimes inferred details the cited evidence
did not support, such as a particular destination for a return trip.

Across both languages the detector selected 34 draft cues, 28 of
which were already good. It changed 18, missed the existing major
error and introduced one. In a split Russian sentence, the note
identified the person being described but the translation lost the
claim that he was unique. Excluding that whole title after scoring
leaves both methods at 115/120 facts and one major error. This is
a sensitivity check. The main result includes that title.

The restriction blocked 31 proposed changes to unselected neighbors,
including a Russian agreement mistake. Ordinary review flagged four
cues after withholding one copied verdict. It changed two minor
errors without damaging a good cue. The major error all three methods
with later dialogue missed changed solving a fire investigation into
putting out the fire.

| Method | Draft | Detection | New translation | Judge | Correction | Fast cues | Long lines by cue |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct | 20.9 s | — | — | — | — | 35 | 32 |
| Later cues | 21.6 s | — | — | — | — | 34 | 28 |
| Automatic | 21.6 s | 276.4 s | 16.4 s | — | — | 33 | 26 |
| Ordinary review | 21.6 s | — | — | 248.8 s | 26.8 s | 34 | 28 |

The timing estimates sum two standalone language runs. The English
analysis was shared in the experiment. Every method preserved cue
count and timestamps. All responses passed structural checks.

### Authored stress test

Each of eight phrases appeared before two contrasting clues and an
inconclusive continuation. The direct version was identical across
the three settings. Only resolved cases contribute to fact counts.

| Method | Russian facts | French facts | Both senses preserved across 16 phrase-language pairs | Total time |
| --- | ---: | ---: | ---: | ---: |
| Direct | 9/16 | 10/16 | 3/16 | 18.9 s |
| Four later cues | 12/16 | 12/16 | 8/16 | 15.7 s |
| Later cues and automatic detection | 15/16 | 15/16 | 14/16 | 437.7 s |

Gemma flagged all 16 resolved target phrases and supplied a meaning
for one of eight inconclusive targets. It also flagged seven surrounding
cues. The extra pass fixed seven major errors and introduced one.
For example, it distinguished a missing software driver from a missing
person. In the surgical scene it interpreted “made the cut” as meeting
a standard despite the scalpel clue. This erased a correct Russian
incision and led to an invented exam in French. Across the eight
phrases, four improved, three tied and one worsened (p = 0.375).

**Decision.** Keep four later cues as the simpler research candidate.
Test them on previously unseen titles and across scene boundaries
before proposing a default. With only one major error left in the
dialogue-only drafts, this sample had little room for improvement.
One AI assessor graded the translations. The controlled examples
deliberately concentrate ambiguity and cannot estimate everyday gains.

[Results by passage](lookahead.csv) ·
[Study protocol](PROTOCOL.md#automatic-ambiguity-detection-versus-later-dialogue) ·
[Authored controls](datasets/lookahead.json)

## 14. How much dialogue should Gemma see?

**Question.** Does earlier English dialogue add information beyond four
later cues? Does stopping at a pause keep unrelated dialogue out without
losing useful clues?

**Method.** All 22 titles from study B yielded a fresh passage from an
embedded English track (13 SRT, nine ASS). Each passage had four target
cues and four available on each side. We favored pauses at the edges.
We excluded overlap with previous samples and used no sidecars. Before
translation we chose one fact per target and labeled the pauses from
English alone. The same four targets were translated into Russian and
French under each condition. One AI assessor graded distinct wordings
with the method names hidden. A fact had to appear in its intended cue.

We used the app's **Every prompt** pipeline with Gemma 4, thinking off,
seed 2701 and no season brief, audio or second pass. The experimental
prompt supplied read-only English in chronological order. The model saw
neither timestamps nor scene labels. A wrapped cue counted once. Clipping
stopped independently in each direction at the nearest qualifying gap.
This tests which English cues reach the prompt. **Conversation** in the
app resets translated history and can split batches, a different operation.

### Embedded dialogue

Each row covers the same 176 translations. Major and minor count cues.
Fast means over 20 characters per second. Long means a cue with a line
over 42 characters. Time sums the two language runs, including retries.

| Earlier + later | Russian /88 | French /88 | Facts /176 | Major | Minor | Fast | Long | Time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 + 0 | 83 | 82 | 165 | 9 | 27 | 34 | 25 | 23.3 s |
| 2 + 0 | 81 | 84 | 165 | 9 | 23 | 34 | 24 | 23.4 s |
| 4 + 0 | 82 | 84 | 166 | 8 | 24 | 36 | 23 | 24.6 s |
| 0 + 2 | 84 | 84 | 168 | 7 | 22 | 32 | 25 | 24.5 s |
| 0 + 4 | 82 | 83 | 165 | 9 | 18 | 34 | 23 | 24.6 s |
| 2 + 2 | 84 | 82 | 166 | 8 | 28 | 31 | 25 | 23.5 s |
| **4 + 4** | **87** | **83** | **170** | **5** | 26 | 31 | 22 | 24.4 s |
| 4 + 4, stop over 3 s | 83 | 83 | 166 | 8 | 29 | 33 | 26 | 22.4 s |
| 4 + 4, stop over 6 s | 83 | 82 | 165 | 9 | 25 | 33 | 25 | 23.3 s |

**Adding four earlier cues to four later cues** improved five titles,
worsened none and tied 17 on facts (two-sided sign test p = 0.0625).
Russian improved on five and French tied on all 22. Of 79 changed cues,
five lost major errors and one acquired one. In French an approximate
measurement became acceptable but the next interrupted adjective
changed meaning. Twelve of 149 previously clean cues picked up minor
issues. The shorter 0 + 2 window did slightly better in French.

Several calls were close. A follow-up sensitivity check excluded four
titles involving a name metaphor, a fragment and unit conversion,
name transliteration or an implied direction (H07, H11, H17, H21).
The 4 + 4 advantage shrank to 140 versus 138 of 144. We kept the
original grades in the main results.

**Stopping at gaps over three seconds** changed all 22 windows. Relative
to 4 + 4 it improved no title, worsened four and tied 18 on facts
(p = 0.125). All four losses were in Russian. It removed one major
error and introduced four across 74 changed cues. Fourteen previously
clean cues deteriorated, two seriously. For example, a direction to
trigger an existing trap became an instruction to make one. The six-second
rule changed 14 windows, with five losses and nine ties among those 14.

Of 40 gaps over three seconds, 17 sounded like continuations, 13 like
switches and 10 were unclear. These are text judgments without video.
Even in the 12 passages with a likely switch, unrestricted context kept
94/96 facts, compared with 91 for three seconds and 90 for six. This
descriptive split cannot show that unrelated dialogue helps. A window
can contain several pauses and clipping can remove useful lines too.

### Controlled scene changes

For each of eight original phrases we put competing clues on opposite
sides and changed which side belonged to the target scene. The wording
stayed fixed. A bat, for instance, could be an animal or baseball
equipment. We then varied only the timing. Each row has 32 checks
(eight phrases × two senses × two languages). Rows reuse the same
translations when the visible context matches.

| Timing around the target | All 4 + 4 | Stop over 3 s | Stop over 6 s | Keep known scene only |
| --- | ---: | ---: | ---: | ---: |
| 8 s at the cut, 1 s within the scene | 17 | 30 | 30 | 30 |
| 4 s at the cut, 1 s within the scene | 17 | 30 | 17 | 30 |
| 1 s at the cut, 8 s within the scene | 17 | 4 | 4 | 30 |

Here the full prompt was identical for opposite meanings. It could not
tell which scene owned the line. French *grue* worked for either sense
of “crane”, so that pair did not discriminate. Both languages missed
the musical sense of “key” even with the correct side. When the decisive
clue was three cues away, two cues on the correct side preserved 8/16,
and four preserved 16/16. With an adjacent clue both sizes kept 14/16.
These deliberately conflicting controls show the cost of a mistaken
boundary. They cannot estimate its frequency in ordinary subtitles.

**Run checks.** All outputs preserved cue counts and timestamps. Two
translations retried and split (H08 Russian 0 + 2 and H20 French 0 + 4).
There were no final warnings. Reusing identical inputs gave 324 real
and 112 authored translation runs, 442 model calls and 200.8 seconds
of measured translation time. These timings exclude collection and grading.

**Decision.** Carry 4 + 4, 0 + 2 and 0 + 4 into a fresh-title comparison.
Include continuous exchanges and independently verified scene cuts.
The pauses were deliberately selected, only one seed was used and the
assessor was not an independent bilingual panel. Leave app defaults alone.

[Results by passage](windows.csv) ·
[Study protocol](PROTOCOL.md#h--dialogue-direction-distance-and-scene-boundaries) ·
[Authored controls](datasets/windows.json)

## Decision

Keep the existing translation workflow. If trying a second pass, show the
source, draft and proposed change together for approval. Recheck the
speaker, quantity, condition, and timing. Do not automatically replace
accepted dialogue based on a self-rating or a fluent rewrite.

Keep video frames optional for research. The next useful test is to
verify who actually speaks from audio and video, include reaction shots
and off-screen voices, then compare an explicit speaker hint against
one aligned frame on lines where agreement changes the translation.

For a larger study, use fresh titles and two independent bilingual
reviewers. Grade every cue and adjudicate disagreements before revealing
methods. Track major errors introduced and repaired per title. The narrow
fact checks mostly reached their ceiling, and the full audit found too
few natural errors to rank close alternatives.

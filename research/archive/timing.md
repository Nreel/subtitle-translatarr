# Dialogue at the wrong timestamp

[Research overview](README.md) · [Test settings](../../docs/translation-results.md#try-the-tested-settings) · [Methods](../../docs/dialogue-benchmark.md)

Correct timestamps and line counts can still hide a missing sentence. Check what both the sending and receiving cues say.

| Test | Finding | What to watch for |
| --- | --- | --- |
| Complete episodes | 748 cues across two episodes with no pipeline warnings | One distinct repair was accepted in two overlapping windows. |
| Rejected edits | Six proposed shifts were harmful | Four would have moved dialogue between speakers. |
| Readability after one repair | 21.4 to 27.6 characters per second | Restoring the whole phrase left less time to read it. |

### In this report

- [Detecting misplaced subtitle text](#detecting-misplaced-subtitle-text)
- [Checking meaning after restoring boundaries](#checking-meaning-after-restoring-boundaries)
- [Full episode timing audit](#full-episode-timing-audit)

## Detecting misplaced subtitle text

In the previous five-cue failure the raw Gemma reply had eight lines for
eight inputs. It spent three lines translating the first two, moved the
following content later and lost the closing question. This happened
before subtitle serialization. Checking counts and timestamps alone missed it.

We translated 192 new embedded English cues across four episode 22 ASS
tracks into Russian or French, using the same settings as the preceding
study. All four runs preserved timing and count without warnings across
38 observed translation requests. We manually checked 16 three-cue windows
for alignment and created an early or late variant of each by moving half
the middle translation across one boundary. These are controlled changes
to Gemma drafts. The originals are references for placement only.

| Check | Detected / 16 shifts | Alerts / 16 originals |
| --- | ---: | ---: |
| One decision for the window | 11 | 0 |
| Check the middle timestamp alone with neighbors visible | 11 | 0 |
| Check each timestamp and take any positive | 13 | 0 |

Both window and per-timestamp checks flagged the prior natural failure.
All three misses by the combined per-timestamp check were early moves.
This is a small sample of conspicuous changes. No estimate of ordinary
error prevalence or false alarm rates follows from it.

### Recovering the boundaries

For diagnosis we attempted repairs even on missed shifts. A free repair
restored 13/16 original triples exactly. Two others changed wording or
gender and one preserved the wrong split. Hiding boundaries, showing the
continuous translation alongside each English cue and requiring exactly
the same word sequence restored 16/16. It also reproduced all 43 untouched
triples from later in the same extracts. This measures stability, since
existing mistakes could also be reproduced. A detector followed by that
repair would recover only 13/16 with the per-timestamp trigger.

The initial strict JSON reader rejected all 17 free repairs and all 17
boundary attempts. After allowing a single Markdown fence we rescored
saved boundary replies and reran the 16 free repairs. For the natural
failure we used a recorded retry. Free repair recovered the last question
and exclamation but still placed a relative clause late. The boundary
attempt supplied the missing question and was correctly rejected by
the unchanged-word check. Retranslating from English restored placement
but changed a possessive, which needs surrounding context to evaluate.

### Missing content

We then reused all 16 triples, deleted the last translation and spread the
middle one over two timestamps. The unchanged-word check rejected 15/16
proposals. Some included untranslated English. One passed by splitting
the first translation across two cues and moving the second to the last
timestamp. The missing apology remained absent.

Free repair exactly matched four original triples. Manual review found
nine with the final thought back in its own slot and the preceding content
in place. One more included the missing thought with earlier text still
late. Five omitted the final thought and one retained English instead of
translating the corrected technical term. Even among the nine, one changed
a singular name to a plural. Translating all three from English with empty
drafts produced 16 populated triples with broadly corresponding positions
but changed names and speaker gender, introduced bad French grammar and
erased a deliberate mispronunciation. Placement alone is insufficient.

Keep this experimental. Next test whether an independent check for missing
meaning can distinguish displacement from omission before any repair.
Use new windows with subtle shifts, valid cross-cue reordering, repeated
dialogue and wrong translations in the middle of a sequence. Score new
damage to intact cues separately. See the [procedure](../../docs/dialogue-benchmark.md#check-subtitle-placement).

## Checking meaning after restoring boundaries

Four fresh episode 23 embedded English ASS tracks produced 192 cues
in Russian and French with zero warnings and 39 observed translation
requests. We compared 16 original triples with paired versions where a
short phrase from the middle was either moved next door or deleted.
The damaged middle cue was identical in both versions. These are controlled
changes to Gemma translations, not reference translations. Some changes
removed hedges or emphasis that a translator might reasonably compress.

### Ask where the meaning went

We supplied the affected index to both diagnostic methods. Directly
asking Gemma to classify the focus cue returned the expected single label
on 8/16 originals, 1/16 moves and 1/16 deletions. Respectively 8, 6 and
11 replies were invalid. On retrying these 25 calls with raw logging,
23 returned three labels and two returned one. We kept the initial scores.

A second method checked the focus source against its own translation and
then the continuous translation. It classified 16/16 originals, 6/16 moves
and 8/16 deletions as expected. In both damaged sets it called the local
draft complete six times. It also judged the joined translation incomplete
for three originals and four moves. All 16 pairs had identical joined
text. Do not rely on repeatability at
temperature zero. On the earlier natural failure the separate questions
detected the absent final question. The direct prompt called it intact.

The separate checks kept all six repeated-dialogue controls and eight
natural phrasing controls. They identified five of six wrong middle
answers as missing and one as moved. The direct prompt returned the
expected labels for four repeats, all eight phrasing examples and five
wrong answers. Its three remaining replies were invalid.

### Reconstruct first and check every affected timestamp

We next hid all draft boundaries, asked Gemma to split the continuous
translation against the English cues and required the identical word
sequence. We accepted a change only when each changed translation covered
its own source in a separate call. No affected index was supplied.

The split restored all 16 moves, left all 16 originals alone and returned
14 deletions unchanged. One deletion failed the word check. Another
borrowed text about monsters from the next timestamp to complete a place
name. Verifying the changed cues rejected that proposal and the prior
study's false repair of a missing apology. The rule accepted all 16 correct
repairs and made no changes on the 20 constructed controls. This was an
exploratory rule informed by these failures.

### Frozen rule on later four-cue windows

Using the same tracks but disjoint later passages, we moved or deleted
two whitespace-separated tokens per window. The affected position varied.
We reused the split for each original and moved pair because the input
to the splitter was identical.

| Input | Windows | Accepted changes | Exact restorations |
| --- | ---: | ---: | ---: |
| Original | 16 | 0 | Already at baseline |
| Moved | 16 | 15 | 15 |
| Deleted | 16 | 0 | 0 |

The remaining shift was correctly split but failed verification. A French
question opener had moved to the previous cue. Some two-token deletions
removed punctuation or grammatical words and one removed a question
opener that is optional in French. Abstention on deletions means no extra
damage. It does not imply the omission was identified or recovered.
This tests placement relative to the original draft. Existing meaning
errors and unnatural translations can pass unchanged.

Next run the frozen rule on unmodified full embedded tracks. Inspect
all proposed changes, sample unchanged windows and compare overlapping
windows for conflicting edits. Check speaker boundaries, text on screen,
line lengths and timing before considering app integration.
See the [procedure](../../docs/dialogue-benchmark.md#verify-reconstructed-boundaries).

## Full episode timing audit

We applied the frozen reconstruction and meaning checks to all 748 parsed
cues from two fresh episode 24 embedded English ASS tracks. Neither file
had a retained translation job. Baseline translations used the preceding
study's conversation settings. Both temporary SRTs kept cue counts and
timestamps with zero warnings. There were 92 observed Russian translation
requests and 66 French. Four Russian duplicate alerts came from retries
of the same passage. Adjacent, differently worded English lines naturally
translated to identical repeated Russian. Manual review found no shift
there.

Every four-cue review used the original translated draft. Overlapping
windows are correlated. We inspected every change and invalid proposal.

| Target | Cues | Windows | Unchanged | Failed word check | Failed meaning check | Accepted |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Russian | 449 | 224 | 214 | 1 | 7 | 2 |
| French | 299 | 149 | 149 | 0 | 0 | 0 |

The two accepted windows contained **one distinct repair**. Both moved
the end of a proverb back from the following punchline to its own cue.
The speaker, style and formatting were unchanged. The model had originally
spread a two-line source across three output lines while returning the
correct total for the batch. The repair kept the existing localized
proverb, which differs in imagery from the English saying.

The seven rejected proposals included six harmful shifts. Gemma often
split an utterance at an exclamation, hesitation or sentence break, then
pushed the rest into a later cue. Four of those six crossed speakers.
The seventh moved a conjunction across a sentence fragment with no clear
benefit. No other window contained all affected positions for these seven
proposals. The invalid reply changed a closing quotation mark.

### Readability after placement

At the original 2.94 seconds, the first repaired cue rose from 21.4 to
27.6 characters per second. The longest line grew from 32 to 44 characters
with the benchmark's two-line wrap. The next cue fell from 18.1 to 7.9
characters per second. The corrected timing concentrated more reading in
the first cue. These are diagnostics without a viewer study.

We tried three temperature-zero translations on every accepted cue above
20 characters per second, just one unique cue. The target was 58 characters.
Source alone yielded 67 characters. Providing the repaired draft yielded
60 but broke the grammar of the proverb. Asking for cautious idiomatic
compression with the draft yielded 67. Both 67-character versions fit
two lines under 42 characters each but remained above the speed target.
This example cannot establish a preferred shortening method.

### Unchanged sample and decision

We checked 48 cue positions across eight evenly sampled windows and eight
adjacent pairs with unusually different length ratios. No clear timing
shift appeared. An unrelated Russian translation lost a specific detail
about potato stamps, and repeated French dialogue used an ungrammatical
curse. Correct placement alone cannot detect those problems. The French
sample included repeated preview signs. These two episodes and sampled
positions cannot establish general accuracy or recall.

Keep the rule experimental. It caught a real shift but the only accepted
edit made a fast cue harder to read. A useful next test is preventing
overflow during initial translation. Compare ordinary requests with
cue-level grouping and explicit timestamp boundaries on fresh material.
Score lost meaning, misplaced phrases, changes to neighboring lines,
grammar and reading load together. Include repeated short utterances
and several sentences within one timestamp.
See the [procedure](../../docs/dialogue-benchmark.md#audit-complete-embedded-tracks-for-timing-shifts).

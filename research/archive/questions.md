# Missing questions and requests

[Research overview](README.md) · [Test settings](../../docs/translation-results.md#try-the-tested-settings) · [Methods](../../docs/dialogue-benchmark.md)

Check each request separately. A translation can still ask for a time while losing the question about when a store closes.

| Test | Finding | What to watch for |
| --- | --- | --- |
| Lost compound requests | 16 of 16 caught by comparing each request, 4 by comparing answer categories | Both languages used the same eight English sources. |
| Lost indirect requests | 4 of 8 caught by comparing each request, 8 by comparing categories | The two checks missed different problems. |
| Automatic correction | 22 of 24 omissions recovered after combined warnings | One intact rhetorical reply also changed meaning. |

### In this report

- [Preserving the question and the final thought](#preserving-the-question-and-the-final-thought)
- [Questions with more than one request](#questions-with-more-than-one-request)

## Preserving the question and the final thought

We tested a short instruction to preserve the kind of answer requested,
keep idiomatic requests natural and silently check the final numbered
translation. Ordinary and amended prompts each made 61 observed JSON
translation requests. All temporary SRTs preserved counts and timestamps
without warnings. Each passage started without earlier history.

| Feature retained | Ordinary | Added instruction |
| --- | ---: | ---: |
| Final sentence after a long command, six Russian replays | 6/6 | 6/6 |
| Duration in a joined French question, six replays | 6/6 | 5/6 |
| Requested information in original Russian and French controls | 16/16 | 16/16 |
| Separate follow-up question or request in those controls | 16/16 | 16/16 |
| Overall question type in fresh embedded triples | 33/33 | 33/33 |

This measures question intent, not full accuracy. The French error varied
between runs and there is no clear evidence that the extra instruction
helps. Even the successful duration requests sometimes contained spelling
errors. Both versions produced malformed Russian imperatives and awkward
phrasing. The amended prompt helped one weather transition but dropped
a parenthetical detail from a title. We saw no final-cue displacement in
this round. Previous failures did not recur consistently.

The 99 fresh English cues came from two embedded ASS and two SubRip
streams. The first 16 triples were selected by question mark. The next
17 came from later, disjoint passages containing specific question words.
These short samples do not reproduce full conversation history. In one
quoted two-line notice both prompt variants ended the translation
with a literal backslash in place of the closing quotation mark. The
saved JSON itself contained the escaped backslash. This was already
present in the model output before parsing.

### Separate versus paired question review

We compared showing both languages together with classifying each one
independently. The separate reviewer assigned duration, distance, quantity,
reason, frequency or other. The English classification was reused for
matching examples. A mismatch triggered review only when both answers
were valid. All judgments used the same Gemma model.

| Material | Paired alerts | Separate alerts |
| --- | ---: | ---: |
| 16 controlled lost requests, changed to yes/no | 14 | 16 |
| 16 intact counterparts and 16 follow-up controls | 0 | 0 |
| Four actual losses of duration across two studies | 1 | 4 |
| 13 retained duration translations of that same source | 0 | 0 |
| 66 translations of 33 fresh questions with intent preserved | 0 | 10 |

Both paired misses on the controls involved a request for a reason phrased
as “how come”. The four natural losses all involved **one English question**,
including duplicate outputs. They are not independent evidence across
questions. On fresh examples, the separate approach falsely flagged
confirmations, hypotheticals, fragments and rhetorical questions. Two
additional comparisons abstained due to invalid labels on a multi-speaker
cue. Restricting comparisons after inspection to explicit English forms
such as why and how long left one false alarm and two abstentions among
28 translations. This exploratory filter would miss other phrasing.

### Selective correction

We submitted all 30 separate alerts to a correction prompt that could
abstain. It restored the requested information in 14/16 controlled losses,
leaving both “how come” examples unchanged. One Russian duration repair
was awkward and the French distance repair added a unit. All four natural
losses recovered duration, though the French placement of the question
phrase was awkward and one existing spelling error survived. Nine of ten
false alarms were left alone. One Russian punctuation change was unrelated
to intent. No library output was modified.

The separate check is promising for finding omissions. Its false alarms
and narrow natural sample rule out automatic adoption at this point.
Next freeze the review prompts on unseen indirect, idiomatic and compound
questions with several kinds of genuine omissions. Compare minimum edits
against a fresh translation and check both lost detail and new damage.
Also investigate quote corruption with repeatable controls.
See the [procedure](../../docs/dialogue-benchmark.md#review-question-intent).

## Questions with more than one request

**A warning can be useful even when Gemma cannot safely fix the draft.**
A question such as “When does the store open, and when does it close?”
can lose the second part while still asking for a time. We compared two
checks on 12 new English controls in Russian and French. Each had an
intact draft and a deliberately shortened or changed one. The languages
share the same English examples.

The first check compares a single answer category assigned independently
to each language. The second shows Gemma both versions and asks it to
check each requested fact or action. We also counted a warning from
either check. These counts measure detection, before editing.

| Drafts | Separate categories | Check each request | Either |
| --- | ---: | ---: | ---: |
| 8 damaged indirect questions | 8 | 4 | 8 |
| 16 damaged compound questions | 4 | 16 | 16 |
| 8 intact indirect questions | 0 | 0 | 0 |
| 16 intact compound questions | 2 | 0 | 2 |
| 22 fresh embedded questions | 1 | 0 | 1 |

Six compound sources across the two languages failed to yield a valid
single category, across three English examples. Those comparisons
abstained for both drafts. Every paired verdict was valid. The paired
check missed frequency and reason in both languages. We accepted a
natural Russian request about whether the shelter was far as conveying
distance, though it doesn't demand a precise measurement.

### What the edits changed

The previous category-based editor changed 11 of 24 damaged drafts when
triggered by the separate check. One French change still asked whether
a bus came often rather than how often. The editor could not act on a
missing source category. Giving it all the paired warnings would still
leave six compound cases without a proposal.

A new editor used just the English and the draft. With either warning
as the trigger, it changed all 24 damaged drafts. On manual review,
22 recovered the requested information. The French frequency problem
remained and a Russian safety question became “How is that safe?”
instead of “Is it safe?” The editor also rephrased one intact control.
Running the editor indiscriminately would have changed five intact
controls and four fresh questions.

A fresh translation from English alone conveyed the requests in all
24 controls. It had no obligation to match the existing form of address.
It sometimes chose informal speech where the draft was formal, and a
Russian door question used a less explicit verb for locking. This is
a check on the requested facts, not a score for the entire translation.

We also replayed all 30 earlier warnings. The new editor addressed both
previously missed “how come” controls, but left one of four real duration
losses unchanged. All four came from one English sentence. One of ten
unnecessary warnings resulted in punctuation cleanup. Problems included
awkward ways to express a delay and adding a distance unit.

### Fresh embedded dialogue

The 22 questions came from 24 three-cue passages on four new embedded
tracks. Two quoted statements were excluded from the question results.
The windows sometimes overlap. The only warning concerned a rhetorical
reply to a question about why something happened. The original draft
naturally invited the listener to guess. The new editor and a fresh
translation both changed it into a request to justify an opinion. The
old editor kept the original. One other fresh translation returned
no valid string. Both checks also missed a likely name rendered as a
literal common phrase. Agreement about questions cannot certify a name.

No automatic correction is recommended. These are small, single-reviewer
comparisons with intentionally damaged controls. Fresh translations had
neither the three-cue context nor the same temperature as the ordinary
pipeline draft. See the [procedure](../../docs/dialogue-benchmark.md#check-each-request-in-a-question).

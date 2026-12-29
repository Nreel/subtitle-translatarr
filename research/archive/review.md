# Second opinions and targeted corrections

[Research overview](README.md) · [Test settings](../../docs/translation-results.md#try-the-tested-settings) · [Methods](../../docs/dialogue-benchmark.md)

Check whether a mistake is real before replacing dialogue. A correct warning can still lead to an inaccurate edit.

| Test | Finding | What to watch for |
| --- | --- | --- |
| Pronoun ownership | 8 of 12 reversed pronouns fixed. All 24 intact examples preserved. | No natural conflict triggered the same rule in that sample. |
| Isolated review | Found 22 of 22 planted omissions and 43 of 44 affected positions in moves | The injected errors often had conspicuous endings. |
| Repeated agreement | Two reviewers can prefer the same unnecessary change | Read the proposed correction alongside the source and the neighboring cues. |

### In this report

- [Specificity and timing](#specificity-and-timing)
- [Factual review on embedded dialogue](#factual-review-on-embedded-dialogue)
- [Independent factual questions](#independent-factual-questions)
- [Quantities and selective review](#quantities-and-selective-review)
- [English sentences left in a translation](#english-sentences-left-in-a-translation)

- [Targeted retries for ownership and misplaced dialogue](#targeted-retries-for-ownership-and-misplaced-dialogue)
- [Recovering misplaced dialogue across a batch](#recovering-misplaced-dialogue-across-a-batch)
- [Selective repair and isolated cue review](#selective-repair-and-isolated-cue-review)
- [Matching drafts without showing their timestamps](#matching-drafts-without-showing-their-timestamps)
- [Exact omission evidence and proposed repairs](#exact-omission-evidence-and-proposed-repairs)
- [Reviewing connected fragments](#reviewing-connected-fragments)
- [Longer sentences and unreliable history](#longer-sentences-and-unreliable-history)

## Targeted retries for ownership and misplaced dialogue

**Keep the original translation unless there is strong evidence for a
specific change.** A fresh translation of a single cue can lose information
about speakers or idioms. The most promising ownership check fixed eight
of twelve deliberately reversed pronouns while preserving all 24 correct
holdout drafts. No naturally occurring conflict met the same trigger in
the new library sample. We have no estimate yet of real-world benefit.

### Fresh embedded dialogue

We extracted up to 20 minutes of English from four new episode 10 files
with one embedded SubRip and three embedded ASS tracks. No file had a
retained translation job. No sidecars were read. We selected every parsed
cue containing the whole English word his or her, including object pronouns.
The app translated 211 cues in 17 merged windows with the existing Russian
Conversation settings and 66 requests. Each window started with empty
history. The 27 selected cues received three research retries each,
regardless of whether they looked wrong. These were offline comparisons.

| Retry | Changed drafts out of 27 | Observations |
| --- | ---: | --- |
| Translate the cue alone | 24 | Lost a death idiom, invented a proportion, changed speaker gender and register |
| Translate with neighboring English cues, without the draft | 22 | Included the next cue in one answer, invented the same proportion and changed gender |
| Review the draft with neighbors and allow KEEP | 2 | Improved a mistranslated idiom about living at another person's expense and rephrased a question |

Changes include punctuation and are not a quality score. The isolated
version turned an idiom for dying into buying something. Both fresh
versions turned an unspecified group into half. The review left some
awkward dialogue untouched. None of the 27 ordinary drafts started with
an explicit opposite Russian owner after English his or her. A missing
possessive was often natural in Russian.

### Original controls and planted errors

We paired 24 correct drafts with 24 altered drafts covering ownership,
kinship, reversed roles, speaker and listener agreement, adjacent-cue
leakage, quantities, polarity, uncertainty and scope. The reviewer preserved
all 24 correct drafts exactly. Of 24 flawed drafts it returned the reference
wording 13 times, proposed five other wordings and left six wrong drafts
unchanged. The six misses were two ownership reversals, one role reversal
and three cases of displaced or duplicated dialogue. Some alternatives
were useful paraphrases. One dropped a time connector, and one left a
possible ambiguity between ability and uncertainty.

Without a draft, the context-aware translation handled all four explicit
speaker and listener controls. The isolated translation missed three,
including a switch from informal to formal address. The context-aware
version also added an unsupported time nuance in an unrelated example.
Simple control performance did not transfer reliably to real dialogue.

In 12 fresh drafts with exactly one standalone Russian его, её or ее,
we deliberately flipped that token in memory. Both the general reviewer
and the pronoun-focused version restored the expected pronoun in 10/12,
but each exactly restored the whole draft in only 6/12. Both missed the
same two leading pronouns. The focused reviewer also truncated a sentence.
On the corresponding clean drafts the focused reviewer kept 11/12 exactly.
A separate replay of the previous episode's sick-relative example failed
with both reviewers when they saw the incorrect draft.

### Independent confirmation

A conservative English-to-Russian check flags opposite leading forms
only. It declines multiple referents and accepts a change only when an
independent translation agrees with replacing just that first token,
allowing е/ё variation and keeping original spelling elsewhere. On the
four planted ownership controls it would accept three exact repairs.
On the two fresh leading-token swaps it accepted one and declined the
other because the isolated version also damaged an idiom.

We then created a separate set of 12 new leading-pronoun swaps and 24
correct examples, including reordered objects, reflexives, omitted
possessives and multiple referents. The trigger flagged all 12 swaps and
four correct reordered sentences. The confirmation step fixed eight
swaps and changed zero correct examples. It declined four swaps because
the independent retry changed wording, order or the gender of a relative.
One such refusal avoided introducing an unsupported gender change.
These are engineered cases with known error positions. Do not use 8/12
as a general detection rate.

The live tests used the existing Gemma model and app translation settings.
The separate review and contextual regeneration prompts used temperature
zero. Request format, context and sampling differed across approaches.
Keep all variants in research. Test naturally occurring errors on more
unseen material and address whole-batch shifts before adopting retries.
See the [repair study procedure](../../docs/dialogue-benchmark.md#review-targeted-repairs).

## Recovering misplaced dialogue across a batch

**Detect alignment problems separately from repairing them.** Gemma
found most planted errors, but a valid repair could still lose meaning.
A second translation from the English source restored timing in several
difficult cases at the cost of changing nearly all the wording. These
experiments left the production pipeline unchanged.

### New episodes and controlled faults

We extracted the first nine minutes of embedded English SubRip and ASS
streams from two episode 11 files. Neither had retained translation jobs.
No sidecars were read. The first 64 cues per stream went through ordinary
Conversation translation in Russian and French with the same local Gemma
settings as the quality study. The four runs made 64 translation requests.
We reopened each temporary SRT and verified cue counts and timing.

Review operated on complete timed cues, joining wrapped text within each
cue for comparison only. Of 64 batches, 58 had multiple cues, covering
250 translated cues. We selected four batches per stream and language from
those with at least four cues and distinct drafts, spread across the
excerpt. That gives 16 source batches in translation, eight underlying
passages in two languages. For each we kept the original and created six
damaged copies in memory. No times or row counts changed.

Gemma inspected each batch for misplaced content. A separate local check
looked for adjacent duplicate or overlapping translations, leaked output
keys and extreme expansion. We also asked Gemma to return only the cues
needing repair. We ran this last step regardless of the detection result
so a missed detection did not prevent testing the repair.

| Planted fault, 16 trials each | Gemma flagged | Local check flagged | Entire batch exactly restored |
| --- | ---: | ---: | ---: |
| Neighboring translations swapped | 16 | 0 | 13 |
| Previous translation copied into the next cue | 11 | 16 | 16 |
| One translation replaced by its neighbor | 16 | 16 | 8 |
| Later translations shifted and final one repeated | 16 | 16 | 10 |
| Second half moved to next cue | 16 | 0 | 12 |
| Second half deleted | 12 | 0 | 9 |
| Total | 87 | 48 | 68 |

Taking either detection signal caught 92/96. The four misses were partial
omissions. Neither method flagged the 58 unmodified batches or 12 original
controls with deliberate repetition. This is agreement on a small sample,
not proof the unmodified translations were perfect. We reused batches for
multiple tests. The local pattern for leaked keys was adjusted after
looking at historical failures.

Exact restoration requires matching the pre-damage wording throughout
the batch. Some alternatives were good paraphrases. Others changed a name,
changed a death into a kidnapping, misplaced a clause or dropped a
character reference. Two partial-move responses failed validation and
kept their inputs. One previously unaffected cue was rephrased across
the 96 damaged batches. Editing unmodified batches changed four cues and
returned one invalid response. One repetition control was also rephrased.
The separate alignment check caught a remaining French placement error
when repeated on the 17 non-exact repairs of whole-cue faults. It did
not identify the wrong word sense, which is outside its instructions.

### Replay of earlier failures

We also tested six known Russian failures from earlier embedded trials.
Two were ordinary Conversation runs. Four were stress cases from the
experiment that joined requests but left scene context split. These
selected batches are not a representative failure rate.

- Gemma detected all six. The local signals caught two after tuning.
- Editing the damaged drafts fully realigned two, partially repaired one,
  removed a greeting in another and returned two invalid responses.
- Translating one source string per cue without the damaged drafts or
  translated history restored placement in all six on manual review.
  It changed 32 of the 34 cue strings. The alignment check accepted all
  six, even though an ambiguous noun still had the wrong sense.

The last comparison checked placement, not a complete output file. The
repair experiments did not rebuild ASS styling, line breaks or downstream
history. The older failures were already known and all six were Russian.
Before enabling recovery, compare selective replacement of only confirmed
bad spans against full regeneration on new held-out passages. Check
speaker identity, names, negation, numbers, idioms and unaffected neighbors.
See the [benchmark procedure](../../docs/dialogue-benchmark.md#test-batch-recovery).

## Selective repair and isolated cue review

**Reviewing one cue at a time helped find missing clauses. Replacing only
flagged cues protected more neighboring dialogue.** Neither check establishes
that a new translation is better. These are research results only.

We took the first 48 cues from each of two previously untested episode 12
embedded English streams (SubRip and ASS). No sidecars, audio, title hints
or glossaries were used. Gemma 4 26B A4B QAT UD Q4_K_XL translated both
into Russian and French with Conversation history, resetting at scene gaps.
The four temporary SRTs retained their counts and timings across 192 cue
translations and 56 baseline requests. Correct timestamps do not guarantee
the right dialogue appears under them.

### Which cues should be replaced?

Eight translated batches covered four passages in two languages, 46 cue
translations. Gemma saw each modified draft alongside English and returned
the IDs it thought were misplaced. Both policies used the same decision to
start repair and the same new translation from English alone. One took
only marked IDs. The other took the entire new batch.

| Fault | Affected IDs found | Exact ID sets out of 8 | Unaffected strings changed, selective / whole |
| --- | ---: | ---: | ---: |
| Swap | 16/16 | 8 | 0 / 13 |
| Duplicate | 8/8 | 8 | 0 / 20 |
| Shift | 30/30 | 5 | 2 / 7 |
| Extra preceding dialogue | 8/8 | 6 | 2 / 20 |
| Moved ending | 12/16 | 6 | 0 / 12 |
| Omitted ending | 5/8 | 3 | 2 / 12 |
| Total | 79/86 | 36 | 6 / 84 |

Both policies replaced all planted positions in 43/48 variants and missed
the other five entirely. Seven extra IDs were marked. One had identical
replacement text. The 190 unaffected positions include repeated uses of
the same neighbors. Wording changes alone are not errors.

In a single randomized, hidden-label review of the 46 pairs, the original
drafts had 40 acceptable, five questionable and one materially wrong cue.
The fresh translations changed 24 strings and scored 37, six and three
respectively. Both French versions named the wrong guitar part. Fresh
Russian introduced an incorrect sense of a social introduction and a
grammatical agreement error. The former would reach intact neighbors in
five whole-batch variants and zero selective ones. The latter still
reached one intact neighbor under selective repair and four genuinely
damaged positions. A shift in formality was also possible without history.
These judgments are subjective, with no independent bilingual panel.

On six previously selected Russian failures the locator identified all 28
known affected positions across 34 cues. Reusing the previous fresh
translations selectively spared four additional neighbor edits. These
known examples cannot estimate performance on a new library.

### Can another review find the remaining errors?

A second batch alignment check on the selective outputs missed all five
remaining faults. It flagged five aligned variants of a single passage
containing the agreement problem. Identical inputs shared verdicts across
the 100 cases (80 distinct requests).

We then hid all other cues and asked about missing or extra content in
each source and draft pair. That found all 24 affected positions in the
16 moved or omitted ending variants, including the seven missed positions.
On 22 additional eligible translated batches it found 22/22 omissions
and 43/44 positions in moves. In one French move it missed the added
words on the receiving cue. Repairing just the donor could duplicate
dialogue. Seven additional positions were flagged across those 44 variants.
These are simulated half-cue errors, often with conspicuously abrupt
endings. This test does not measure subtle omissions or natural prevalence.

Across 40 unmodified multi-cue batches (186 translations), isolated review
flagged eight cues. Four were a real Russian timing shift and one changed
an age from 14 to 13. Two valid short French replies lost their context
and one Russian paraphrase was debatable. Batch localization also caught
the shift and age plus the guitar vocabulary error. Selective replacement
restored the shifted meanings and age, but still got the guitar part wrong.
Neither method flagged any of 48 deliberate repetition controls. Isolated
review used 272 distinct requests including the modified pairs.

Next test whether showing just the surrounding English to the isolated
reviewer preserves valid short replies. Use independent samples with
natural ellipsis, speaker changes, numbers and subtle omissions. Check both
sides of suspected moves before accepting changes. Keep automatic edits
disabled pending stronger evidence. See the [procedure](../../docs/dialogue-benchmark.md#compare-selective-repair-and-isolated-review).

## Matching drafts without showing their timestamps

**Reviewing a single cue against its own source caught the most subtle
omissions. Mapping it back to nearby English cues was useful for misplaced
speech but unreliable for missing words.** A combined vote improved
localization on shifted dialogue while losing many valid omission alerts.

### New embedded dialogue

Four fresh episode 18 English ASS streams had no retained translation
jobs. Gemma translated 96 cues into Russian or French in 29 requests.
All four temporary SRTs preserved counts and timing. Manual review before
scoring found no clear cross-cue shifts. Some wording and grammar were
poor, including a malformed Russian verb and an unnatural French verb.
No external subtitles, audio or title-specific hints were used.

We compared three reviews at temperature zero. Batch review saw the
current source and draft assignments. Hidden mapping saw the English
window and one translated draft, then reported which cues contributed
meaning and whether each was complete. Isolated review checked only one
assigned pair. All returned usable verdicts. Identical inputs were cached.

Eight windows of six cues each received six types of damage. The 48
variants had 88 changed positions and 200 untouched positions, with
repeated use of the same passages. Exact means the entire set of changed
positions was identified without additional alerts.

| Method | Changed positions found /88 | Extra alerts /200 | Exact windows /48 | Alerts on unmodified cues /96 |
| --- | ---: | ---: | ---: | ---: |
| Batch review | 80 | 4 | 37 | 0 |
| Hidden mapping | 74 | 6 | 30 | 2 |
| Isolated review | 76 | 8 | 31 | 3 |
| Two of three | 82 | 2 | 40 | 0 |
| Different source or both other checks | 84 | 2 | 42 | 0 |

The last two rules were exploratory combinations chosen after inspecting
individual results. Taking every alert from batch and isolated review
found 86/88 but touched ten extra positions. Requiring both found 70/88
with two extras. Some alerts on unmodified originals concerned genuine
wording problems. String changes in planted faults do not always imply
a meaningful loss, especially when neighboring lines are nearly synonymous.

Hidden mapping found all 16 swapped and 32 shifted positions, but only
9/16 positions in moves and 1/8 omissions. It often located a moved ending
while treating the shortened original as complete. On six known Russian
failures it raised an alert in every window but identified only 22/28
affected cues. Batch and isolated review each found 28/28. These were
previously studied failures, not independent validation.

On 48 intentional repetition controls hidden mapping flagged one French
statement as a repeated question. The other individual checks flagged
none. A separate embedded window repeated the same title six times.
Swapping, shifting or duplicating identical strings made no change.
For the remaining variants, hidden mapping missed all four changed
positions. Batch review found all four but also flagged four intact
neighbors. Isolated review found three with no extra alerts. These
variants are excluded from the main table.

### Fluent omissions

We then created 12 original English lines in both languages. Each lost
one detail while remaining grammatical. Examples include missing frequency,
time, qualifiers and conditions. Unlike cutting a draft in half, these
changes rarely leave an obvious fragment.

| Method | Omissions found /24 | Extra alerts across 72 untouched positions in damaged windows |
| --- | ---: | ---: |
| Batch review | 8 | 0 |
| Hidden mapping | 6 | 3 |
| Isolated review | 22 | 0 |
| Two of three | 12 | 0 |
| Different source or both other checks | 9 | 0 |

Only hidden mapping flagged an intact control, one of 24. Isolated review
missed two French omissions concerning exclusivity and priority. These
small constructed controls reuse the same English sources. They do not
estimate everyday error rates. No automated edits were applied.

Next test whether asking Gemma for the exact missing source phrase can
distinguish an omission from a valid idiom or implicit detail. Evaluate
only supported corrections against untouched examples, with separate
checks for new meaning, register and cue placement. See the
[procedure](../../docs/dialogue-benchmark.md#match-drafts-without-showing-their-timestamps).

## Exact omission evidence and proposed repairs

**An exact quote can still point to the wrong problem.** Asking Gemma
to repair every cue recovered more details but also rewrote valid dialogue.
Even consistent model preferences did not reliably distinguish improvements
from unnecessary changes.

Four fresh episode 19 embedded English ASS files with no retained translation
jobs yielded 64 translated cues. Thirteen ordinary Gemma requests preserved
the four temporary SRTs' timing and cue counts. No external subtitles,
glossary or audio were used. Before inspecting verdicts we reviewed the
drafts and made 16 extra private variants with one detail removed each.
We also used 24 previously studied omissions, their complete counterparts
and 24 intact idioms or short answers in Russian and French.

### Which cues did each method change?

All 152 cases received isolated coverage and quotation checks. For the
selective comparison we generated a direct repair on either alert and a
second version with the exact quote when available. We then generated
the remaining 121 direct repairs. The table counts changed strings,
including punctuation differences. A change is not a verified fix.

| Trigger | Constructed omissions /24 | Removed embedded details /16 | Complete controls /24 | Intact idioms /24 | Unmodified embedded drafts /64 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Coverage alert | 21 | 7 | 0 | 0 | 0 |
| Quoted phrase, guided repair | 21 | 7 | 0 | 0 | 2 |
| Either alert | 22 | 7 | 0 | 0 | 2 |
| Both alerts | 20 | 7 | 0 | 0 | 0 |
| Repair every cue | 24 | 16 | 2 | 9 | 16 |
| Repair every cue, require both preference votes | 23 | 14 | 1 | 6 | 9 |

Coverage alone found 21/24 this time versus 22/24 in the previous run
on the same constructed omissions. On the embedded variants the two
checks flagged the same seven. Two of their seven quotes identified
meaning already present, even though the proposed edits restored the
actual missing details. Exact wording alone is weak evidence.

Across 30 quote-guided comparisons the two repair prompts produced
identical output in 27, including all 21 quoted constructed omissions.
One differing Russian fragment was less natural with the quote. Both
prompts misinterpreted a hostile look as reflected light in a French
exchange. An ambiguous Russian expression about catching up was rewritten
as meeting or chatting, although the scene also involved a chase. Neither
alert was clear evidence of missing content.

### Did the extra edits help?

Direct repair restored the removed detail or a plausible reading in all
24 constructed omissions and 15/16 embedded variants on manual review.
One Russian rewrite strengthened a description without restoring that
something was no longer true. A French conditional regained its condition
but switched from informal singular to polite or plural. A Russian
translation of calling someone could mean summoning them instead of
phoning. Meaning recovery and overall correctness are separate measures.

Among unmodified drafts, direct repair restored a possessive and corrected
Russian agreement in a fragment. It also changed a French infinitive to
an imperative while the next cue continued in the infinitive. One short
Russian negative reply became an unsupported future refusal. Several
other edits were equivalent paraphrases.

Gemma compared the 67 changed direct repairs in both orders. Preferences
were inconsistent on eight, including the useful Russian agreement edit.
Both votes rejected the French reflected-light error, but favored the
Russian rewrite that still lacked the missing time distinction. They
also endorsed six unnecessary idiom rewrites. Only one pair tied in
both orders. All replies were parseable. This used the same model to
propose and choose, so agreement is not independent validation.

The small samples and subjective judgments cannot establish a production
benefit. The embedded omissions were deliberately introduced, and unchanged
drafts were not guaranteed correct. No automatic edits were enabled.
Next compare context-aware repair of connected fragments against single-cue
repair, scoring cross-cue grammar and movement of dialogue. See the
[procedure](../../docs/dialogue-benchmark.md#check-exact-omission-evidence-and-proposed-repairs).

## Reviewing connected fragments

**A dedicated grammar check was more promising than adding neighbors to
the general omission prompt.** Asking two versions of the grammar question
and keeping only identical proposals preserved the correct fragments in
a second controlled set. These short examples do not yet justify automatic
changes.

### What surrounding context changed

Four fresh episode 20 embedded English ASS streams without retained
translation jobs supplied 96 Russian or French cue translations. All
22 baseline requests completed and temporary SRTs retained cue counts
and timings. We also replayed the 64 original episode 19 drafts and 16
manually shortened variants from the previous study. The review compared
one draft alone, with neighboring English, or with neighboring English
and frozen translations. No external subtitles were used.

| Omission repair | Removed details restored /16 | Episode 19 strings changed /64 | Fresh strings changed /96 |
| --- | ---: | ---: | ---: |
| Isolated | 15 | 16 | 21 |
| English neighbors | 15 | 16 | 23 |
| Bilingual neighbors | 14 | 12 | 19 |

English context restored the lost time distinction but missed the kind
of drink ordered. Bilingual context also missed an earlier time reference.
Both context settings preserved the meaning of a hostile look that the
isolated prompt misread as reflected light. All three changed a French
infinitive to an imperative before another infinitive. In a fresh French
continuation the isolated repair changed singular agreement to plural.
Both context settings retained the correct wording there. No entire
neighbor of at least eight characters was newly copied verbatim. This
check cannot rule out shorter or paraphrased transfers. Changed wording
is not a count of mistakes.

### Agreement across a cue boundary

We held the English constant and varied the first translation to require
a different gender, number or form of address in the second fragment.
Each Russian and French example included both valid and invalid pairings.
The first three prompts focused on recovering lost meaning. The fourth
explicitly asked to repair only agreement with the preceding translation.

| First controlled set | Mismatches corrected /16 | Correct strings preserved /16 |
| --- | ---: | ---: |
| General, isolated | 2 | 12 |
| General, English neighbors | 4 | 12 |
| General, bilingual neighbors | 7 | 13 |
| Agreement only | 15 | 16 |
| Agreement with explicit pronoun protection | 15 | 14 |
| Identical proposals required | 15 | 16 |

The original parser rejected 30 of 42 grammar replies. After inspecting
raw replies we allowed standalone fenced JSON and reran the comparison.
All 42 parsed, including 30 fenced arrays. These were output formatting
issues. The table uses the rerun.

On ten embedded continuations, the grammar prompt left nine unchanged
but changed an explicit male referent to female to match a grammatically
feminine noun. A second prompt emphasized that English pronouns determine
the intended person. It preserved all ten. On 16 additional intact
pronoun controls, the first prompt reversed six referents. The second
reversed none but introduced two regressions in the original agreement
set. Requiring identical proposals prevented those reversals and both
regressions. It still shortened one valid Russian control unnecessarily.

### Frozen rule on new examples

On a second set of 16 mismatches and 16 correct fragments, both grammar
prompts fixed all 16 mismatches on manual review. Fifteen matched the
expected strings exactly. One Russian spelling used е for ё. The first
prompt broke one valid collective noun construction. The protected prompt
and the identical-proposal rule preserved all 16 correct fragments.
The combined rule had no advantage over the protected prompt in this
second set alone.

The second set uses new wording but the same four construction types.
The embedded examples supplied very few genuine agreement failures.
Further tests should include longer intervening phrases, changes of
speaker, wrong preceding translations and naturally occurring errors.
Compare full sentences across the join before accepting any proposed
change. See the [procedure](../../docs/dialogue-benchmark.md#review-connected-fragments).

## Longer sentences and unreliable history

The [manga translator comparison](prompts.md#what-the-manga-translator-does) suggested
a useful control. Keep earlier English but hide earlier translations from
the reviewer. We applied this during review, whereas the upstream project
can use source context during translation. We tested local Gemma on 32
original Russian and French controls and 18 windows selected from 192
newly translated cues across four embedded English tracks.

Each control column counts exact expected endings out of eight. For bad
history, success means leaving a source-correct ending alone. The earlier
mistake remains. The last column counts unchanged embedded endings, which
measures intervention frequency only.

| Review | Fixed mismatch | Kept intact | Resisted bad history | Kept speaker change | Unchanged embedded / 18 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Previous prompt | 5 | 2 | 5 | 4 | 14 |
| Previous prompt with referent protection | 1 | 2 | 3 | 7 | 14 |
| Both previous prompts agree | 1 | 2 | 5 | 7 | 15 |
| New prompt, last two cues | 1 | 4 | 2 | 8 | 14 |
| New prompt, up to three bilingual cues | 7 | 8 | 2 | 8 | 14 |
| New prompt, earlier English only | 5 | 8 | 8 | 8 | 13 |
| Both new context variants agree, exploratory | 5 | 8 | 8 | 8 | 16 |

One Russian cancellation used е for ё. Counting that valid spelling gives
the first prompt 6/8 and full bilingual review 8/8 repairs. The strongest
comparison held the new prompt fixed. Restoring the governing subject
improved repairs from one to eight and protected all intact endings.
The earlier prompts both broke six correct endings when the subject was
missing. Their previous success on short fragments did not generalize.

When a draft changed a daughter to a son, both earlier prompts and the new
bilingual prompt changed the ending to masculine in both languages.
The new bilingual prompt also repeated missing subjects in three Russian
endings, leaving contradictory information on screen. Hiding the earlier
draft prevented these errors but missed three repairs on longer sentences.
The two history conditions are identical in length on the bad-history and
speaker controls. Speaker labels and new instructions changed together
relative to the older prompts.

### Embedded review

All four 48-cue runs preserved timing and cue count with zero warnings.
Manual inspection of the selected windows found no clear agreement error
that needed the proposed fix. One Russian translation shifted text into
later cues, leaving the next exclamation without its own translation at
its timestamp. The bilingual reviewer dropped part of the current cue.
The English-only reviewer restored content that would then appear twice.
Even the exploratory agreement rule changed punctuation and turned a
French lexical error into another error, using “au esprit” where French
requires “à l’esprit”. Neither accepted edit demonstrated an agreement fix.

Keep automatic rewriting disabled for this approach. Next compare reviewing
the entire connected span with checking each source cue against its timed
translation, including adjacent cues for detecting displaced text. Score
both meaning and placement. These small constructed tests and selected
windows cannot estimate how often errors occur in a typical library.
See the [procedure](../../docs/dialogue-benchmark.md#stress-test-grammar-review).

## English sentences left in a translation

**Use this check for review only.** A targeted retry repaired the
[English paraphrase in a French cue](thinking-and-audio.md#a-glossary-choice-printed-on-screen)
without touching the other printed line. But the same approach translated
a show title intended to remain in English. Asking Gemma to classify
the line first did not prevent that mistake.

### How much did the filter catch?

We looked for several English function words in a complete printed
sentence. We skipped quoted material, protected phrases and incomplete
continuations. The stricter version also skipped exact word copies,
some multi-clause lines and nearby mentions of English or titles.

| Sample | Current exact-copy check | Initial sentence filter | Stricter filter |
| --- | ---: | ---: | ---: |
| 1,687 saved printed lines | 0 | 1 | 1 |
| 169 planted exact copies | 151 | 57 | 0 by design |
| 16 original English paraphrases | 0 | 11 | 11 |
| 20 original intentional English or translated controls | 9 flagged | 5 flagged | 0 flagged |
| 8 new paraphrases | 0 | 7 | 6 |
| 8 new protected examples | 0 flagged | 4 flagged | 1 flagged |

The archived sample comprised 1,237 cue versions from 12 embedded
tracks. Only 522 source, draft and language combinations were distinct.
The one flag was the incident that prompted the study. We did not
independently annotate the entire archive. One flag does not establish
the error rate or show that we found all errors. The planted copies
include fragments and legitimate short English. The exact-copy check
is one component of the client, not a measure of the final app retry
rate. Keep it for copies. This experiment targets different wording.

### What happened after the retry?

With thinking off, Gemma returned French and Russian replacements for
all 11 flagged original errors and all six stricter-filter errors in
the second set. These are proposals. A French rendering of a contrast
between her decision and his lost the explicit gender distinction.
Short phrases such as a two-word command were easy to miss entirely.

| Risk check | Thinking off | Low thinking |
| --- | --- | --- |
| Known English line in French cue | Repaired, neighboring French line unchanged | No usable edit in either seed run. A recorded repeat said KEEP. |
| Three selected paraphrases per language | 6/6 proposals | 6/6 proposals |
| Selected title and language lesson in both languages | Title preserved, lesson translated | Title preserved, lesson translated |

The larger off test translated four of five flagged intentional English
examples per language. The stricter filter excluded all five in the
first set. It still sent one new show title to Gemma, which translated
it in both languages. It also missed a genuine error after a reference
to speaking English. A separate intent question approved all 11 original
and seven new flagged errors, plus the real example. It incorrectly
approved one of five original and three of four new flagged protected
examples. Even combining both checks left the show title exposed.

These are invented contrasts, including instructions to keep selected
signs and titles in English. A user's actual preferences can differ.
No blanket replacement rule is justified. The [procedure](../../docs/dialogue-benchmark.md#review-english-left-in-a-translated-cue)
and [filter](../../bench/wrong-language.js) are for local research only.

## Quantities and selective review

[Repeat study 39](../../docs/dialogue-benchmark.md#quantities-and-selective-review)

We tested whether Gemma could preserve a quantity when the important
detail was a relationship. For example, a price falling **by** a third
leaves twice as much as one falling **to** a third. Counting the numbers
in the output would miss this distinction.

### Ordinary translation

We translated 16 original English lines into French and Russian with
thinking off and low. All eight batches finished without warnings, with
reasoning indicators on the four low requests. The 60 outputs for 15
clear prompts conveyed the intended quantities on manual review. This
includes an idiomatic best-of-five rule. It excludes a short “first to
five” prompt after inspection because the unit was open to interpretation.
Russian drafts supplied points or wins. The French lines left the unit
open. This test says little about the frequency of errors in a library.

### A review that sees the draft

We gave Gemma eight pairs of near-identical drafts per language. One
draft in each pair was correct. We changed a boundary, proportion,
participant or rule in the other. The reviewer saw one draft at a time
with no answer key. A proposal is a request to change a line, even when
the new translation is unusable.

Direct review proposed changes for 7/8 planted French errors and 6/8
Russian ones. It missed a reversal of who paid more in both languages
and accepted an inclusive ceiling in place of a strict Russian limit.
It left all 16 correct controls untouched. Some proposals still needed
editing, including a French sentence that combined “only” with “all
except two”.

On the 60 clear ordinary outputs, direct review proposed two unnecessary
changes, both for the same losing margin in the low runs. It kept all
four versions of the open-ended score prompt. We reused replies for
identical inputs, so these 64 lines represent 46 distinct requests.

### Does explaining the source first help?

We generated one English explanation per source, without showing Gemma
the translation. We reused it across drafts and languages. All ten low
requests returned a reasoning indicator. The reviewer itself always
had thinking off.

| Review input | Planted errors flagged | Changes proposed to intact pairs | Unnecessary changes to four margin drafts | Usable fixes among nine distinct competition drafts |
| --- | --- | --- | --- | --- |
| Draft and source | 13/16 | 0/16 | 2 | 0 from 2 proposals |
| Add ordinary explanation | 13/16 | 0/16 | 1 | 0 from 3 proposals |
| Add low thinking explanation | 13/16 | 0/16 | 2 | 1 from 3 proposals |

The last column uses one embedded competition cue from [study 38](thinking-and-audio.md#low-thinking-on-the-first-batch).
The twelve appearances included three duplicates. One rule applied
throughout, so these are different renderings of a single problem.
We required a clear first-to-two rule in usable Russian and counted a
response containing both a draft and an arrow to a correction as
unusable. Direct review turned an impossible three wins from two games
into three from five. The ordinary explanation led to the right answer
alongside the original error in the same line. The low explanation
yielded a clean first-to-two rule on that draft. All three reviewers
still accepted another draft that required three wins.

The explanations left the same three planted mistakes undetected.
The low explanation also led to a French correction that failed to
convey the four-seat limit. The number of flags alone overstates the
benefit of a second pass.

### Starting again without the draft

We asked for a fresh single-line translation at temperature zero, keeping
the English neighbors when available. Each condition used 19 requests.
This measures generation independently of the decision to intervene.

| Input | Correct relationships on paired control sources | Correct losing margins | Clear competition rule |
| --- | --- | --- | --- |
| Source alone with available neighbors | 16/16 | 2/2 | 0/1 |
| Add ordinary explanation | 15/16 | 2/2 | 0/1 |
| Add low thinking explanation | 15/16 | 2/2 | 0/1 |

Both explanations correctly specified three wins in a best-of-five
series. With either explanation the French translation required two.
Without the note it used the standard expression. All three fresh
Russian drafts for the short embedded cue translated it literally as
the best among three, losing the win condition.

**Keep corrections under review.** An independent translation can
offer a useful alternative when a draft reverses a relationship. It
cannot help if the checker misses that reversal. These controls reuse
the same sources, with only one naturally occurring competition cue.
A stronger test would ask a concrete question about each version
separately, such as who paid more or whether exactly six qualifies,
then check disagreements on unseen dialogue before suggesting edits.

## Independent factual questions

[Repeat study 40](../../docs/dialogue-benchmark.md#independent-factual-questions)

**Asking about one fact helped find reversals, but the answers were
too unreliable for automatic edits.** For example, if someone finished
two hours before the speaker, the speaker finished two hours later.
Direct review proposed reversing the timing in both correct French
and Russian paraphrases. Asking each version independently who finished
first preserved both.

We wrote four new examples about who did what and four about exact
limits. Each had a correct paraphrase and a changed meaning in French
and Russian. Two more sources left the fact uncertain. Each had a
faithful translation in both languages. The same English examples
appear in both languages, so the counts share evidence.

### Can Gemma choose what to check?

| Check on the new examples | Errors flagged out of 16 | Correct paraphrases flagged out of 16 | No decision on clear drafts out of 32 |
| --- | --- | --- | --- |
| Direct review of source and draft | 7 | 5 | 0 |
| Separate answers to a question we wrote | 16 | 3 | 1 |
| Separate answers to a question Gemma wrote with thinking off | 6 | 2 | 20 |
| Separate answers to a question Gemma wrote with low thinking | 14 | 2 | 1 |

The direct reviewer proposed a change when it saw an error. A question
flag means the answers were opposites. It offers no correction. All
single answers used thinking off. The low setting in the last row
applied only to generating the question from the original English.
Gemma produced usable questions on 3/8 clear sources with thinking off
and 8/8 with low. Both missed the isolated competition rule from
[study 39](#quantities-and-selective-review), for which neither produced
a usable question. That was one short cue without its neighbors.

The low question writer helped catch all eight reversed relationships
and six of eight limit errors. It missed both translations that changed
“up to nine” into “fewer than nine”. The two false alarms involved a
French weight comparison and a short Russian way of acknowledging a debt.
The question wording and implicit participants matter.

We also combined direct review and the low-generated questions after
seeing the results. Flagging a line if either method objected caught
16/16 errors and flagged six correct drafts. Requiring both caught 5/16
and still flagged the correct French weight comparison. These are
alternative decisions on the same examples, without a new validation set.

On four faithful translations of uncertain statements, both automatic
methods abstained every time. The fixed questions exposed a different
risk. For an approximate head count, Gemma answered that the exact
count was wrong in all three languages. The dialogue left it open.
Matching answers can conceal a shared misunderstanding.

### Retesting familiar examples

On the earlier 16 planted errors, our fixed questions caught only 10
and falsely flagged 5/16 intact drafts. Direct review had caught 13
and left all 16 intact. Both payment reversals again went undetected.
Gemma sometimes misread the English itself, accepting exactly six
for “fewer than six” and rejecting six for “at least six”. Always check
the source answer before treating a disagreement as proof of a bad
translation.

### Asking several questions at once

We grouped unrelated lines by language, always keeping competing
translations apart. We asked the fixed questions in groups of eight
to ten lines. The first 20 replies failed a strict JSON check. We
repeated the run and inspected the final responses. Gemma enclosed the
answers in Markdown. Accepting a single wrapper in the benchmark
recovered all 172 labels in the repeat. We did not score the first run.

| Fixed questions in groups | Errors flagged out of 16 | Correct paraphrases flagged out of 16 | No decision on clear drafts out of 32 |
| --- | --- | --- | --- |
| New material, thinking off | 14 | 2 | 0 |
| New material, low | 16 | 0 | 0 |
| Earlier material, thinking off | 12 | 3 | 3 |
| Earlier material, low | 14 | 0 | 4 |

Low answers caught both payment reversals in the earlier set. On that
set the two missed errors were abstentions. Grouping changed both the
response format and which other lines were visible. This comparison
cannot isolate the effect of group size alone.

The new examples had a hidden pattern. We alternated correct and
incorrect drafts, and the expected English answers also alternated.
That left each translated group with only one expected answer on all
eight clear lines. Shuffling the order within each group still caught
16 errors without false alarms, but left this pattern intact. On the
uncertain cases, two of four shuffled comparisons incorrectly gave
matching definite answers.

We then mixed four expected yes and four expected no answers into
each translated group, plus one uncertain case. Low thinking still
caught 16/16 and flagged 0/16 intact paraphrases. Three of the four
uncertain comparisons abstained. One again gave matching definite
answers about an approximate count.

### Can the whole check run automatically?

Using Gemma’s low-generated questions with shuffled groups gave the
most promising result. We reused the same questions for both rows.
The two translations of the approximate head count had no generated
question and counted as abstentions.

| Answer setting | Errors flagged | Correct paraphrases flagged | Uncertain comparisons withheld |
| --- | --- | --- | --- |
| Off | 13/16 | 0/16 | 4/4 |
| Low | 16/16 | 0/16 | 4/4 |

This shows that the method can work on the examples that motivated
it. It does not establish reliability on unfamiliar dialogue. The
automatic questions changed which answers were expected, and their
groups were shuffled without enforcing an even split. The perfect
score covers just eight English facts repeated across two languages.
The question writer also skipped the one real competition cue.
Before suggesting edits, test the entire automatic procedure on unseen
passages, including cues with missing context and unchanged controls.
Keep the original translation when the check has no answer.

## Factual review on embedded dialogue

[Repeat study 41](../../docs/dialogue-benchmark.md#factual-review-on-embedded-dialogue)

We took two unused passages from embedded English subtitles. One had
Japanese audio and French output, the other English audio and Russian
output. The episodes were new to this test. Some series appeared in
earlier research. We excluded external subtitles and files with a
retained translation job. We favored passages with people, comparisons
and negation. This was a small, selected sample of 13 cues.

### What appeared on screen

We picked four facts per passage before looking at any translation.
One reviewer compared the six translations in shuffled order. All six
settings preserved all eight selected facts. Each setting used two
translation requests. All 12 outputs reopened with nonempty cues and
unchanged timing. Six low requests returned reasoning indicators.
The two speech settings received a transcript for every cue. There
were no warnings.

| Passage | What the checks covered | What the checks missed |
| --- | --- | --- |
| French argument | An accusation, readiness for the truth, a lack of understanding and the urgency of a search | Some versions softened the instruction. The question about disclosing information varied in tense. |
| Russian investigation | No new leads, continued interference, an opponent’s strength and which items remained | All six narrowed a general term for firearms to pistols or revolvers. One ordinary version had awkward grammar in the sentence about interference. |

Both the embedded English and the recognized English used the general
term. All six versions translated the same line. These observations
do not establish a preferred decoding setting.

### Could a reviewer spot a changed fact?

We used the profile plus audio translation with low thinking as the
starting point. Each of the eight selected facts was intact. We also
wrote a contrasting draft for each fact, for example moving an urgent
search to the following day. Those changes were deliberate. The test
measures sensitivity to known changes and false alarms on the original
facts. It cannot estimate how often real subtitle mistakes occur.

| Review method | Changed facts flagged out of 8 | Original drafts flagged out of 8 | No decision on changed / original drafts |
| --- | --- | --- | --- |
| Direct meaning comparison, thinking off | 8 | 0 | 0 / 0 |
| Independent questions, low | 4 | 0 | 2 / 1 |
| Independent questions with nearby English for the question writer, low | 5 | 0 | 3 / 2 |

Direct comparison used a general meaning prompt. The earlier quantity
study used a narrower instruction and asked for a rewrite. The scores
cannot be compared directly. The independent method used the same
question and answer settings as study 40. All 16 question requests and
10 grouped answer requests showed reasoning and stopped normally. Only
the question writer received the additional English lines in the last
condition.

**The question often checked the wrong detail.** Gemma generated seven
questions from eight isolated cues. It asked whether a woman was being
discussed, which did not test whether she was considered ready for the
truth. It asked whether someone was told to search, overlooking urgency.
It also answered the same way after a negative statement about
understanding was reversed, despite asking about the relevant fact.

With neighbors, Gemma generated all eight questions and detected the
change from a strong opponent to a weak one. It still missed three
changes in the argument. Asking whether someone revealed the truth
introduced a fact that the isolated line could not settle. This helps
explain why better question coverage did not mean reliable checking.

**Use these as review signals only.** The planted changes were fairly
explicit. The direct reviewer accepted the untouched Russian draft
with a narrower firearm term, as did both question methods. Zero flags
on the originals does not mean those lines were flawless. The next
test should include overly specific wording, time changes and intact
paraphrases across new passages. Score which exact detail is lost
before considering any automatic replacement.

## Specificity and timing

[Repeat study 42](../../docs/dialogue-benchmark.md#specificity-and-timing) · [Other projects](other-projects.md)

**A second pass helped most on clear timing errors in invented dialogue.**
With thinking off it corrected seven of eight time changes and four
of eight unsupported details. It left all 24 accepted drafts untouched.
It proposed no fixes on the saved library examples, even when the
reviewer correctly flagged a problem.

### Can Gemma tell which details are justified?

We tested four English situations and four timing contrasts, each in
French and Russian. For example, translating “flowers” as “roses” is
reasonable when the preceding line identifies the order as roses.
We treated such wording as acceptable when the speaker was referring
to the same thing. This is a judgment about the scene, not a guarantee
that every viewer prefers the more specific term.

| Draft type | General review flagged | Focused review flagged | Actual changes after either review and a separate edit |
| --- | --- | --- | --- |
| Unsupported detail | 7/8 | 7/8 | 4/8 |
| Changed timing | 8/8 | 7/8 | 7/8 |
| Detail supported by earlier dialogue | 8/8 | 5/8 | 0/8 |
| Accurate general wording | 1/8 | 0/8 | 0/8 |
| Accurate timing | 0/8 | 0/8 | 0/8 |

The first two columns count requests for review. The third counts
accepted proposals after manual inspection. Both ways of selecting
lines for editing yielded the same eleven fixes. Asking the editor
about every line also yielded those same fixes. These controls reuse
the same situations and do not establish a general correction rate.

We then asked whether the earlier line supplied evidence for the
specific wording. This reduced false alarms on supported details from
5/8 to 1/8 but detected only 4/8 unsupported details. When the previous
line explicitly ruled out the detail, the evidence question caught
4/8 and focused review caught 7/8. Merely mentioning a thing can make
it seem like a valid choice even when the speaker has rejected it.

### Saved output from embedded subtitles

We inspected 16 translations of eight time expressions and six
translations of one over-specific noun. These came from earlier local
experiments. Identical inputs shared a response, leaving 19 distinct
requests per condition. We scored timing and specificity separately
from grammar, phrasing and name quality. A general flag does not tell
us which feature of a sentence the reviewer noticed.

| Review with thinking off | Two timing errors flagged | Other 14 timing drafts flagged | Narrow noun flagged across six drafts |
| --- | --- | --- | --- |
| General, one preceding cue | 2 | 4 | 4 |
| Focused, one preceding cue | 1 | 0 | 2 |
| General, up to five surrounding cues on each side | 1 | 5 | 0 |

The wider window was inspired by [AI SubContext’s second pass](https://github.com/diodiogod/AI-SubContext#optional-second-pass-translation-review).
We supplied only the source neighborhood and current draft. Five
surrounding cues were not always available. The test also changed how
the lines were packaged. It gives no reason to widen every review.

All ordinary repair attempts kept the existing text in both windows.
In a separate low-thinking trial on the two timing errors and their
alternate drafts, Gemma restored “first” in place of “only” and left
both accurate alternatives alone. On the “always” versus “never”
question it changed a name and left unclear wording. We rejected that
edit. On the four distinct noun drafts it sometimes swapped one narrow
term for another or used a colloquial alternative. We found no reliable
general fix. Keep these suggestions separate from published subtitles.

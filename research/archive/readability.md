# Line breaks, reading speed and shortening

[Research overview](README.md) · [Test settings](../../docs/translation-results.md#try-the-tested-settings) · [Methods](../../docs/dialogue-benchmark.md)

Try moving a line break before asking Gemma to shorten a sentence. Check that the new break keeps a phrase together.

| Test | Finding | What to watch for |
| --- | --- | --- |
| Move only the line break | 10 of 28 overlong cues then fit. No new overflows. | 18 had no suitable break. Some shorter lines split natural phrases. |
| Ask for shorter translations | 6 serious errors with ordinary prompts, 8 with broad targets and 11 with selective targets | 78 selected comparisons per method, scored with labels hidden. |
| Join then rewrap | 2 of 35 eligible cues still had long lines, versus 6 originally | A French duration question also lost its meaning. |

### In this report

- [Joined passages and self-review](#joined-passages-and-self-review)
- [Joining within a cue and validating glossary entries](#joining-within-a-cue-and-validating-glossary-entries)
- [Conversation with joined cues in Russian and French](#conversation-with-joined-cues-in-russian-and-french)
- [Selective shortening for reading speed](#selective-shortening-for-reading-speed)
- [Soft reading targets during translation](#soft-reading-targets-during-translation)
- [Quality review of selective reading targets](#quality-review-of-selective-reading-targets)
- [Explicit timestamps versus joining before translation](#explicit-timestamps-versus-joining-before-translation)

## Joined passages and self-review

We tested all 28 qualifying continuations in the same excerpts on
PolyStrata, covering 64 source lines. Twenty were within a cue and eight
crossed cue boundaries. The research prompt compared separate lines with
space-joined passages in seven batches, alternating order. Both arms used
the same simple translation instruction without cast, glossary or history.
The second pass saw the English parts and joined Russian draft, rated it
from 1 to 5, then attempted corrections and a split back to the original
line count. This was a prompt experiment. No joined result was exported.

- Separate lines took 7.97 seconds. Joined drafts took 6.37 seconds plus
  8.71 seconds for review, about 1.9 times the separate-line cost overall.
  These are single-run wall times including the failed review.
- Both first passes returned every requested ID. Review returned 27 usable
  structures and one malformed response. Eight of 27 had a line over
  42 characters, a readability diagnostic only. A valid count cannot prove
  that the right words appear at the right time.
- Joining clarified whose number was copied from a card. It also turned
  flattery into an expression implying desire, which received 5/5.
  An interrupted sentence lost its subject when the selected fragment
  excluded an earlier phrase. The reviewer flagged the subject and kept
  the mistake. The full app excerpt retained the correct subject.
- Review changed 12 of 22 drafts rated 4 or 5 after normalizing line breaks.
  One changed trust to mutual understanding. Adding four prior and two
  following source lines plus a verbatim instruction still changed 9 of
  19 high scores and rejected two batches for missing parts (20/28 usable).
- A separate reviewer could only score and choose word boundaries.
  Just 7/28 had the required valid cuts. Four of those seven had a line
  over 42 characters. The model often returned empty cut lists.

In 12 paired original controls the first reviewer scored all 12 planted
errors at most 3 and all 12 correct versions at least 4. Yet it damaged a
correct idiom while giving it 5. The word-boundary reviewer missed four of
ten planted errors in parseable batches and lost a four-item batch. These
are small diagnostic samples. The scores cannot certify a subtitle or
justify automatic rewriting.

Keep the current defaults. The next useful comparison is joining only
within one cue, wrapping locally and using a separate review only for
specific risks. Preserve the ordinary translation as a fallback. Test on
new material before changing runtime behavior.

## Joining within a cue and validating glossary entries

**Rewrapping translated text locally was the safest readability improvement
in this trial.** It preserved the words and reduced the number of long lines.
When trying joined translation, keep the scene description and numbered
request consistent. An accurate timestamp alone cannot prevent a sentence
from appearing at the wrong time.

We used two new English ASS streams embedded in different series. Both
were episode 5 with no retained translation history for those files. No
sidecars were read. PolyStrata served the same Gemma 4 26B A4B QAT model
with the previous sampling settings. We used the app pipeline with eight
lines per batch, Every prompt mode, no translated history, no glossary in
the layout trials and no audio. Both tracks contributed two consecutive
96-cue excerpts followed by a 64-cue check selected before seeing its output.
All comparisons used matching source batches and the same speaker evidence.

### Layout results

Of 512 source cues, 95 qualified for joining. The first four excerpts
contributed 72 and the final two contributed 23. We compared the current
app, the same output rewrapped locally, and translation of joined text with
the same join applied to matching scene context. The local line breaks
were chosen by word length, punctuation and common Russian function words.
We counted cues with either line longer than 42 characters, a diagnostic
rather than a limit imposed by the app.

| Approach | Long cues in first 72 | Long cues in final 23 | Mean absolute length difference between lines | Translation time |
| --- | ---: | ---: | ---: | ---: |
| Ordinary app | 15 | 3 | 9.7 characters | 65.3 s |
| Rewrap ordinary output | 9 | 2 | 4.7 characters | Same translations |
| Join request and scene context, then wrap | 9 | 3 | 5.5 characters | 63.2 s |

Both translation runs took 83 calls apiece across six excerpts. Local
rewrapping needed no model calls and preserved every word after whitespace
normalization. We reopened temporary SRT output and checked cue timing and
two-line restoration. These measurements do not cover ASS styling or reading
speed. The small time difference is from one run per condition.

Joining only the request left the same words split in the scene context.
This caused obvious shifts in both tracks, including missing phrases,
translated fragments in subsequent cues and stray model text. Explicitly
stating the required output count still produced shifts on both second
excerpts. After aligning the scene context we saw no obvious shifts among
the 95 joined cues, including the final 23. This was a manual comparison,
not a blinded quality score. A wrong noun sense, inconsistent translations
of a recurring place and a word combining Korean and Cyrillic still occurred.
Joining also changed formality in some passages. Keep current defaults.

### Selective review

We screened for digit changes, missing negative markers, expressions of
scope or uncertainty, unexpected length and remaining Latin text. The first
review used batches of up to four items. Two of three batches covering nine
flagged cues in the initial mismatched run failed response validation.
A single-cue review at temperature zero with source neighbors restored
missing clauses, but it could not repair the rest of a shifted batch.

On 12 deliberately wrong and 12 correct controls, the filter selected eight
errors and five good translations. The individual reviewer repaired all
eight selected errors and introduced no clear meaning error in the five
controls. The filter missed reversed roles, a number written in words, an
idiom and a changed action. These cases were known during development.

On the 72 aligned drafts the filter selected 11. We added one visibly mixed
script case after inspecting output. The 12 individual checks took 2.99 s
and changed four drafts. Two edits removed English or Korean text and two
rephrased otherwise understandable Russian. The mixed-script repair still
used an awkward technical term. An incorrect interpretation of an ambiguous
noun passed the filter. No edits were applied to the library.

### Glossary validation

Gemma sampled 327 and 276 lines from the complete embedded tracks using the
app sampler. It proposed five and six glossary entries. A separate check
used up to three matching source cues per entry. It retained 10/11 in
four calls totaling 1.74 s. In a paired 32-cue replay, dropping the one
rejected fantasy term led to an added concept absent from the English.
Rejection alone is insufficient evidence to discard a suggested mapping.

On the earlier eight noun controls, the validator accepted all eight correct
mappings and rejected all eight wrong ones. We then mixed senses and reversed
example order. Both times it rejected the six entries needing distinct Russian
words and retained the two where the same spelling works for both meanings
(mouse and organ). This supports checking usage examples before enforcing
a term. It does not establish accuracy on arbitrary generated glossaries.

## Conversation with joined cues in Russian and French

The next trial used the same local Gemma and sampling settings as the
within-cue study. We changed to Conversation with 12 history lines and a
three-second reset. Two fresh embedded English streams supplied the first
48 cues each, one SubRip and one ASS. No sidecars, audio, generated glossary
or manual cast were used. A third extracted stream had only four parsed
cues and no qualifying pairs. Its six one-request runs are excluded.

For each target, 13 SubRip and eight ASS cues qualified. We compared the
same 21 passages twice, once per language. All runs kept identical source
batch boundaries. The joined arms aligned the current request with the
scene summary. Previous translations in history kept the original line
positions. The no-history control retained the same scene resets.

| Approach | Russian long / fast | French long / fast | Calls across both languages |
| --- | ---: | ---: | ---: |
| Ordinary Conversation | 6 / 8 | 11 / 15 | 57 |
| Local rewrap of ordinary results | 3 / 8 | 5 / 15 | No additional calls |
| Aligned joining with history | 3 / 7 | 6 / 14 | 53 |
| Aligned joining without history | 4 / 7 | 6 / 15 | 53 |

Long means a cue with a line over 42 characters. Fast means over 20
characters per second including spaces. Both are diagnostics. Local
rewrapping reduced long cases from 17 to 8 across 42 translations and
preserved the wording. It cannot reduce the amount of text to read.
One ordinary Russian result had an unexpected extra line and pulled the
following sentence into the cue. Rewrapping fixed the line count alone.
No such shift was apparent in manual review of the 42 joined translations.

The joined French rendering clarified who had to pass an audition, but
another changed inability into having nothing left to do. A Russian joined
result introduced a stray Latin letter into a stutter. One reference to
payment became a payroll document. The sample supports testing aligned
joining further without establishing an overall semantic improvement.

In one French exchange the preceding direct address was informal. At the
next batch opening the joined translation kept that address with history
and switched to formal without it. We replayed the four joined cues five
times in each condition, alternating order, using the same preceding 12
generated source and translation pairs or none. This isolated client replay
omitted scene notes. Informal address was preserved 5/5 with history and
0/5 without. These are repeats of one exchange. The result measures
consistency, not whether the initial relationship was correct.

Temporary SRTs retained timing. All six ASS runs also round-tripped the
48 sampled events with matching styles, timing, translated text and override
tags. Nine events contained tags, none of them joined. The benchmark now
skips such events. A single sign-heavy batch accounted for 12 extra calls
in each French ASS run and three in each Russian ASS run. Review the
handling of names and prices separately before drawing speed conclusions.

Recommendation: retain history, test rewrapping as a conservative layout
option and evaluate meaning separately. Test shorter translations for
fast cues next, protecting numbers, names, negation and speaker intent.

## Selective shortening for reading speed

**Keep automatic shortening experimental.** In these trials the largest
reading-speed gains came with lost meaning. Gemma sometimes accepted its
own mistakes even when a separate check worked well on simple controls.

We used the first 80 cues from each of two fresh embedded English streams,
one SubRip and one ASS, with no retained translation job for either file.
No external subtitles were read. The same local Gemma 4 model translated
each excerpt into Russian and French in Conversation mode with eight lines,
12 history lines and three-second scene resets. The four baseline runs
took 46.2 seconds and 76 requests. All variants reused these drafts.

Of 320 translated cues, 61 exceeded 20 characters per second including
spaces. We attempted 54 edits, 21 in Russian and 33 in French. Seven fast
cues did not meet the layout and dialogue checks. The two prompts received
identical source, draft, preceding and following English cue, and a budget
rounded down to whole characters. The strict version asked for the length
limit. The cautious version also asked for preservation of meaning and
allowed KEEP. We alternated order and used temperature zero for edits.

| Output | Edits applied | Above 20 characters/s | Cues with a line over 42 characters |
| --- | ---: | ---: | ---: |
| Ordinary translation | 0 | 61 | 47 |
| Rewrap locally | 0 | 61 | 39 |
| Strict shortening after basic checks | 41 | 20 | 21 |
| Cautious shortening after basic checks | 32 | 29 | 24 |
| Strict plus separate Gemma check | 10 | 51 | 37 |
| Cautious plus separate Gemma check | 5 | 56 | 38 |

The local and shortened rows use the same rewrapping for eligible two-line
cues. These are offline simulations. Each variant round-tripped through SRT
with matching timestamps and cue text. Character counts are diagnostics,
not measured viewer comprehension. No library file was changed.

The strict and cautious edit passes took 13.0 and 13.3 seconds respectively.
Basic checks rejected changed digit sequences, obvious differences in
negation, missing capitalized terms, question changes and unsuitable
format or length. These checks cannot establish semantic equivalence.
For example, removing a negation can be a faithful paraphrase. Removing
uncertainty or a frequency qualifier can produce an inaccurate sentence
that passes every check. In one French response the cautious prompt
answered a question using the next cue. The question check blocked it.

A separate Gemma judgment of 49 distinct passing proposals took 10.1 seconds
total, sharing identical candidates across the two prompts. It rejected
31/41 strict and 27/32 cautious proposals. Both sets of accepted edits
still included a Russian change from claiming a favor owed to making a
friendly request. A strict edit also turned a job interview into a term
more commonly associated with a media interview. The reviewer rejected
some useful edits too. The accepted counts are not counts of correct edits.

On 16 original bilingual pairs, basic checks passed all 16 good versions
and blocked nine corruptions. Gemma then blocked all seven remaining
corruptions and accepted 14/16 good versions. The controls covered digits,
names, polarity, roles, uncertainty, frequency, spelled numbers and scope.
They were short constructed examples. The same model wrote and judged
the library edits, and the real dialogue exposed limits of the controls.

A useful next comparison is giving the initial translation a soft reading
budget, with explicit permission to exceed it when meaning is at risk.
Measure losses on ordinary and fast cues before changing any defaults.

## Soft reading targets during translation

**A duration-based target reduced the number of fast cues, but some
shorter answers lost information.** Keep this as a research option.
The earlier second-pass trial used different episodes, so its counts
cannot be compared directly with these results.

We used two new embedded English streams, one SubRip and one ASS. Neither
file had retained translation history. No external subtitles were read.
Each contributed 64 cues translated into Russian and French. After observing
errors on speaker labels we also tested the next 64 SubRip cues in both
languages. This check contains more continuous speech but shares a title
with the first sample. The totals cover 192 source cues and 384 translations
per approach.

The app ran in Conversation mode on the same local Gemma model with
temperature 1, thinking off, eight lines, 12 history lines and three-second
scene resets. The ordinary prompt was the baseline. The concise prompt
requested natural, short dialogue with explicit meaning safeguards. The
soft version added one character target per complete cue based on duration,
explicitly allowing longer translations. No editing pass was used. Each
run generated its own history and reopened temporary SRT output with
matching cue counts and timestamps. Source batches matched across runs.

| Approach | Fast in first 256 | Fast in next 128 | Total fast | Cues with a line over 42 | Calls | Tokens | Seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary | 68 | 59 | 127 | 59 | 101 | 96,371 | 61.0 |
| Concise | 68 | 54 | 122 | 60 | 100 | 99,318 | 59.8 |
| Soft target | 56 | 50 | 106 | 58 | 101 | 108,200 | 63.5 |

At 20 characters per second the soft target brought 29 previously fast
translations within budget and pushed eight previously fitting translations
over it. That leaves 21 fewer fast cases, a 16.5% relative reduction. The
total characters above budget fell from 1,103 to 949. Token use rose 12.3%.
The French count fell from 77 to 69 and the Russian count from 50 to 37.
On the follow-up excerpt alone the French concise and soft runs both
had 33 fast cases. Russian had 21 with concise and 17 with soft.

We inspected threshold crossings, large reductions and every eighth cue
starting at the fourth. In the first Russian excerpt two apparent gains
dropped numbered speaker labels and produced corrupted commands. Another
short command mixed scripts. The baseline also dropped a label on a
different cue. In French an ordinary question changed from formal to
informal even with ample time. In the follow-up, some shorter Russian
phrases retained the intended action and quantities. Neither reading speed
nor a correct number of rows proves fidelity. These are single runs and
manual observations, not a blinded semantic error rate.

Next test guidance only for dense, single-speaker dialogue. Withhold it
from speaker labels, multiple speakers, short commands and stylized text.
Compare with unmodified batches on fresh material, including checks for
lost names, changes of address and new errors in neighboring cues.
See the [benchmark procedure](../../docs/dialogue-benchmark.md#compare-reading-targets-during-the-first-translation).

## Quality review of selective reading targets

**Keep the ordinary Conversation prompt.** Selective targets produced a
few more polished translations, but they also produced more serious errors
in the reviewed sample. We prioritized meaning, relationships and natural
dialogue over reading length or inference time.

Two new embedded English streams, one SubRip and one ASS, each supplied
64 cues from episode 9 of different series. Neither file had a retained
translation job. No external subtitles were used. We ran ordinary, broad
soft and selective prompts in Russian and French using the same Conversation
settings and source batch boundaries as before. The selective version
offered a length goal only for likely single-speaker dialogue exceeding
16 English characters per second, with at least six words and 35 characters.
It also changed the prompt to explicitly prioritize nuance. This comparison
measures that combined intervention.

Before inspecting translation quality we selected all 31 qualifying source
cues and eight nearby controls. We evaluated both languages, giving 78
comparisons. Each row had its three outputs shuffled and prompt labels
hidden. We read the surrounding English dialogue, rated the translations
and then decoded the assignments. One assistant evaluator made these
judgments. This was a small exploratory review without independent human
ratings. A shift across several cues can count more than once.

| Prompt | Serious error | Minor issue | Acceptable | Better / tied / worse than ordinary |
| --- | ---: | ---: | ---: | --- |
| Ordinary | 6 | 22 | 50 | Reference |
| Broad soft target | 8 | 20 | 50 | 7 / 63 / 8 |
| Selective target | 11 | 16 | 51 | 7 / 62 / 9 |

Serious errors included incorrect relationships, missing content, displaced
clauses and incorrect gender supported by context. Minor issues included
awkward language and small shifts in nuance. All 11 serious selective
errors occurred on qualifying cues. One broad-target error occurred on a
neighbor. For example, a line about being short of workers became a claim
that the people being addressed would be absent. In another passage the
selective result repeated the explanation for a symptom. The sample does
not establish a population-wide difference between the prompts.

For comparison, across all 256 translated cues per approach, the ordinary,
broad and selective runs had 77, 68 and 73 cues above 20 characters per
second respectively. The number of long cues was 33, 26 and 34. The lower
fast counts did not predict better meaning.

### Who owns what?

All three Russian versions attributed an illness to the wrong person's
mother. We tested eight original situations, each with four combinations
of subject and possessive. The target was an explicit Russian equivalent
of the English owner. This narrow check does not measure overall accuracy.

| English input layout | Ordinary | With owner reminder |
| --- | ---: | ---: |
| Both sentences on one line | 32/32 | 32/32 |
| Sentences on separate lines | 30/32 | 30/32 |

The same two split cases failed in each condition. In one guided response
Gemma changed who needed help. We then replayed the original six-cue
passage through the translation client without history or scene notes,
three times per combination of split or joined cues and ordinary or guided
instructions. Only one of 12 replays kept the correct relationship, a
guided split run. Some answers changed the relative as well as the owner.

Requesting just the affected sentence worked in nine of nine replays
across three context settings. All nine tested the same sentence. In a
follow-up on eight original examples drawn from two frames, single-sentence
requests preserved meaning in 8/8 without context, 6/8 with the previous
English sentence, and 8/8 with that sentence and the owner reminder.
These examples overlap the controls and include repeated second sentences.
This is a lead for a targeted retry, not evidence to remove context globally.

Next test on unseen relationships and ambiguous pronouns. Measure false
alarms and regressions on correct translations, including cases where the
target language naturally omits the possessive. Do not auto-replace a
translation solely because a pronoun is absent.

## Explicit timestamps versus joining before translation

We tested 144 fresh English cues from four embedded tracks, three ASS and
one SubRip. We compared ordinary conversation mode, explicit timestamp
groups that preserve line numbering, and joining eligible lines in both
the request and scene context with local rewrapping. Gemma received the
timestamp groups on 31 requests. Joining affected 35 of the 43 two-line
cues. One additional cue had three lines. All temporary SRTs preserved
cue counts and times. The rendered drafts preserved line counts and the
app reported no warnings. Each arm had its own evolving history.

| Approach | Observed JSON requests | Cues above 20 characters/s | Cues with a line over 42 | Over 42 among 35 eligible |
| --- | ---: | ---: | ---: | ---: |
| Ordinary | 45 | 21 | 20 | 6 |
| Timestamp groups | 45 | 22 | 23 | 6 |
| Join and rewrap | 46 | 22 | 20 | 2 |
| Rewrap ordinary eligible drafts locally | Same as ordinary | 21 | 17 | 3 |

Manual comparison across all four passages found a clear displacement
in the grouped arm. The last phrase of a command replaced the next
sentence despite correct group annotations and five populated outputs.
On another passage grouping changed a question about whether the listener
understood into a statement about repeating oneself. Joining lost the
duration question in French and softened a profanity, but produced a
more natural prison order. The ordinary version of that order was
ungrammatical. Two arms varied the spelling of a recurring name.
The sample cannot establish a ranking of overall translation quality.
Some differences occurred on unchanged inputs or after history diverged.

### Stability checks

We repeated isolated source batches with fresh history. These are
stress tests on selected failures, separate from the fresh sample.

| What stayed at the correct timestamp or retained its meaning | Ordinary | Groups | Joined |
| --- | ---: | ---: | ---: |
| Prior five-cue passage with a previously lost closing question | 6/6 | 6/6 | 6/6 |
| Prior proverb complete before the punchline | 3/6 | 6/6 | Ineligible |
| New command followed by a short independent sentence | 3/4 | 3/4 | 4/4 |
| New French question retained the request for duration | 4/4 | 4/4 | 2/4 |

These counts score only the stated feature. One ordinary proverb was
garbled even though its timing was correct. The proverb's second line
starts with a quotation mark and does not qualify for joining. A single
nominal join run confirmed zero joins and was excluded from comparison.
One grouped command reply ended with stray braces and lost the last
sentence without triggering a warning. A joined French rendering retained
the question but misspelled a word. Isolating the old five-cue failure
removed its prior conversation history and the failure did not recur.

### What rewrapping alone buys

We also ran the existing word-break chooser offline over ordinary drafts
from the 144 new cues and the preceding 748-cue full-episode study. Of
892 cues, 108 were eligible. Rewrapping all 108 moved 64 breaks. It
preserved every word and space when joining each pair of lines with one
space. Of 28 cues exceeding the line diagnostic, 10 now fit and 18 had
no word boundary allowing both lines to fit. No new overflows appeared.
Reviewing all ten improvements exposed awkward breaks between a
preposition and its object, a number and its noun, or an adjective and
its noun. One broke a natural clause boundary to meet the length target.
A shorter longest line does not guarantee easier reading.

Keep current defaults. Prioritize preventing omissions of question meaning
and final clauses, with intact idioms and genuine yes/no questions as
controls. For layout, evaluate changes only on overflowing cues and
protect strong grammatical boundaries before considering automatic
rewrapping. See the [procedure](../../docs/dialogue-benchmark.md#compare-explicit-timestamp-groups).

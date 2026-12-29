# Quotation marks, repeated lines and broken output

[Research overview](README.md) · [Test settings](../../docs/translation-results.md#try-the-tested-settings) · [Methods](../../docs/dialogue-benchmark.md)

Check the actual text after translation. A valid response can still put formatting characters or another speaker’s words on screen.

| Test | Finding | What to watch for |
| --- | --- | --- |
| Naturally split quotes | 6 visible faults in 40 ordinary drafts, none in 40 joined drafts | All six faults came from three English passages. |
| Names under artificial line breaks | Two spelling errors after joining | Both affected the same name. |
| Exact extra-line copies | 214 of 216 planted copies reversed exactly | The rule skipped two overlaps. No such natural copy appeared in 856 fresh cues. |

### In this report

- [When a quotation crosses a line break](#when-a-quotation-crosses-a-line-break)
- [Selective retries for damaged dialogue](#selective-retries-for-damaged-dialogue)

## When a quotation crosses a line break

**Joining a split quotation before translation is worth further testing.**
It prevented several kinds of damaged text in these passages. It also
changed the spelling of a name in a separate stress test. We have kept
the experiment out of the app.

### Changing only the quotation marks

We compared ordinary straight English quotation marks with curly marks
in 12 passage and language combinations, each repeated three times.
Four were embedded passages including the previous French regression.
The other eight were original controls translated into French and Russian.

* With straight marks, one of 36 outputs ended with a backslash and
  another mixed a French opening mark with a straight closing mark.
* With curly input, neither fault occurred. One of 36 outputs instead
  contained a stray sequence of quotation marks and a comma from the
  response format. It was inside a valid JSON string.
* Five eligible cases were then translated with their two lines joined
  and locally rewrapped. None of 15 runs per quote style showed those
  three faults. Some spacing and phrasing remained awkward.

### Naturally split quotations

We found ten different eligible passages in ten earlier embedded English
extracts, nine ASS and one SubRip. These were reused tracks. We saw each
middle cue in Russian and French twice per method, in shuffled pairs.
Both methods used the original straight quotes. Only the second method
joined eligible lines within a single quotation. Both used 56 translation
requests across 40 passages, retained cue counts and timing, and reported
zero pipeline warnings.

| Visible problem in the quoted cue | Ordinary lines | Joined and rewrapped |
| --- | ---: | ---: |
| Response formatting appeared in the translation | 3 | 0 |
| A phrase moved into the next cue | 1 | 0 |
| The second line appeared twice | 1 | 0 |
| Opening and closing quotation styles disagreed | 1 | 0 |
| Any of these problems | 6/40 | 0/40 |
| At least one line exceeded 42 characters, counted separately | 18/40 | 11/40 |

All six faults came from just three English passages. The three formatting
failures came from **one passage** whose previous cue also had an
unmatched quote. In both French repeats, early replies had a readable
middle cue. After retries and splitting, the accepted result exposed
number and text fields inside the subtitles. A single pass over the final
cue count would miss this. The joined versions still had awkward French
verbs and uncertain terminology. This comparison measured visible damage
and line length, not a general increase in translation accuracy.

A separate audit of saved request pairs from studies 25–27 found one
exact copy of an adjacent response on an extra line among 1,658 returned
line values before the quote experiments. The extra speaker response was
already in Gemma's reply. This count only covers records with matching
input and output counts. It includes reruns, controls and joined inputs.

### Artificial breaks in new embedded dialogue

Six new episode 4 streams yielded 2,126 cues, with **no qualifying natural
split quotation**. We inserted a break inside eight existing quotations
from five tracks, leaving the words and cue times unchanged. Three examples
came from consecutive cues. We used the same modified inputs in both
arms, with two repeats in each language. These are stress tests only.

Ordinary translation mixed opening and closing quote styles three times
on one source. In two other runs it hyphenated a single French word
across lines. Joined translation avoided both issues. However, it
misspelled the same Russian transliterated name twice where the ordinary
draft got it right. Four ordinary drafts and no joined drafts exceeded
42 characters on a line. Both arms preserved timing and cue counts.

Next compare checking the final text for leaked response fields or
duplicated speaker turns against proactively joining quoted lines.
Measure whether a targeted retry preserves names, neighboring dialogue
and intentional repetitions. Keep valid quotations, measurements and
ordinary punctuation as negative controls.
See the [procedure](../../docs/dialogue-benchmark.md#compare-quoted-lines).

## Selective retries for damaged dialogue

**Preserve the original words when the damage is purely mechanical.**
We tested how to handle duplicated dialogue, leaked response fields,
stray backslashes and broken quotation marks. This is a research result.
The app does not apply these experimental edits.

### Finding the problem

The first check inspected individual translated lines before flattening
the cue. It caught all 16 planted errors in eight Russian and eight French
drafts. Among 36 intact controls it wrongly flagged two translations of
the same deliberate repetition. The repeated word was the end of one
line and the whole next line. Deleting the extra line would have removed
speech that belonged there.

We also replayed 912 cue outputs from earlier trials, including reruns,
controls and artificial breaks. The check flagged 16, including all six
previously marked damaged natural quotations. One had shifted text to the
next timestamp. We kept that case separate from single-cue repairs. We
designed this check with those examples in view.

On the first 500 cues of five new embedded tracks, the check raised no
warnings. An additional scan of quotation marks, line breaks, punctuation,
multiple speakers and repetitions found an unmatched opening guillemet
added where there had been no quotation in English. Broadening the scan
also identified the receiving cue of the earlier shift. This was a
targeted review, not an independent full accuracy assessment.

### What the retries did

We sent each flagged cue to Gemma twice at temperature zero, once with
the broken draft and once with just the source. Both had neighboring
English where available. The table counts proposals that passed format
checks, including a second check against literal newline escapes and full
English echoes. A passing proposal can still be a poor translation.

| Changed material | Edit the draft | Translate again | Narrow local edit |
| --- | ---: | ---: | ---: |
| 16 planted faults | 13 | 16 | 8 |
| 15 earlier single-cue faults | 10 | 12 | 12 |

The draft editor sometimes returned the English source or the characters
for a newline. Translating again changed a Russian speaker from female
to male, turned a prohibition into an observation and reversed a direction
in one earlier passage. These judgments came from shuffled pairs. The
direct edits restored all eight affected control drafts exactly. On the
earlier examples they repaired the visible fault while retaining unrelated
defects, including a misplaced comma and awkward vocabulary.

The revised local method withholds edits on overlapping boundary words,
unexplained openings or leaked fields. It fixes an exact extra line or
a narrow set of quote defects only with supporting source punctuation
for the quote repairs. It left all 36 intact controls alone. This rule
was refined on those examples.

### Checking the revised method

A further 356 cues from the same five tracks produced no warnings.
Four adjacent repetitions had identical English at both timestamps.
Of 108 two-line drafts we made two damaged versions each by copying one
entire line into its neighbor. The method restored **214/216** exactly
and declined two where words overlapped. It identified 108/108 injected
field leaks without trying to delete the fields automatically. The
recovery score compares with the draft before injection. It does not
prove that the draft was translated correctly or that such faults are
common. None of the 856 new cues naturally reproduced this exact copy.

For a closing quote that moved to the next timestamp we retried both
cues together. The draft editor returned usable realignments for 11/12
constructed pairs and the earlier natural case. Fresh translation put
the quotation back in the correct cue on all 12 and the natural case.
Both methods guessed a male Russian speaker where the missing wording
in the control was feminine. The source alone did not establish gender.
Fresh translation also changed forms of address and added a group in
one French example. These tests favor cautious handling of cross-cue
errors. See the [procedure](../../docs/dialogue-benchmark.md#test-repairs-after-rendering).

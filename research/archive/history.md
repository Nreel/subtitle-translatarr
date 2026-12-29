# Conversation and glossaries

[Research overview](README.md) · [Test settings](../../docs/translation-results.md#try-the-tested-settings) · [Methods](../../docs/dialogue-benchmark.md)

History helped recurring names stay consistent. Check important terms first, since a wrong translation can also persist.

| Test | Finding | What to watch for |
| --- | --- | --- |
| Name spelling changes across 40 transitions | 14 with Every prompt, 7 with continuous history, 6 with scene resets | Two episodes and two names. Fewer switches do not establish the right spelling. |
| Wrong noun senses in 16 controls | 5 with bad history, 9 with a bad glossary, 0 with a correct glossary and bad history | We planted the errors. These counts do not estimate how often an automatic glossary is wrong. |
| Retry with an address hint | Helped when the listener stayed the same | A listener change can make the previous hint wrong. |

### In this report

- [When a glossary offers two translations](#when-a-glossary-offers-two-translations)
- [Older dialogue and changes of listener](#how-far-back-can-gemma-use-a-clue)

- [Does Conversation help over a whole episode?](#does-conversation-help-over-a-whole-episode)
- [Does translated history help short answers?](#does-translated-history-help-short-answers)
- [Generated glossary and translated history](#generated-glossary-and-translated-history)
- [History, register and factual contradictions](#history-register-and-factual-contradictions)
- [Valid paraphrases and misplaced duplicates](#valid-paraphrases-and-misplaced-duplicates)
- [Address during single-line retries](#address-during-single-line-retries)

## Does Conversation help over a whole episode?

**Try Conversation for short answers or names that keep changing.**
Review a few scenes before switching a whole library. A spelling can
stay consistent for several lines and still be wrong. For important
names, review the character cards and glossary.

We ran the full translation pipeline on two previously unused English
ASS tracks from BOCCHI THE ROCK! S01E02 and Chainsaw Man S01E02. We
checked retained job history and stream metadata and extracted only
embedded subtitles. We kept the tracks' speaker labels. We used no audio,
cast cards, glossary, manual corrections or previously translated files.
This isolates the effect of history in a subtitle-only setup.

### Cost of keeping previous translations

The local Gemma 26B settings in the [setup guide](../../docs/translation-results.md#try-the-tested-settings) were fixed. Each row covers both
episodes once. We checked the batch boundaries within each pair. Times
include writing a temporary SRT and exclude extraction, queue time and
verification. Extra calls include retries and requests split into smaller
parts. Token totals are as reported by the backend.

| Mode | Batches | Calls | Extra calls | Calls with history | Tokens | Seconds |
|---|---:|---:|---:|---:|---:|---:|
| Every prompt | 139 | 151 | 12 | 0 | 181,323 | 113.9 |
| Conversation without scene resets | 139 | 149 | 10 | 143 | 223,881 | 115.0 |
| Conversation with scene resets | 174 | 177 | 3 | 105 | 228,340 | 121.9 |
| Same scene breaks, history withheld for comparison | 174 | 178 | 4 | 0 | 199,608 | 119.5 |

All eight temporary SRT files reopened with the original cue counts and
timestamps. Each comparison covered 1,071 display lines in 852 timed
cues. The final row is an experimental control, not a settings option.

With the same packed batches, Conversation used 23% more tokens. The
small time difference on this machine may be noise. Scene resets had
different effects on each episode. Chainsaw Man went from 53 calls to
80, taking about nine seconds longer than Every prompt. On BOCCHI THE
ROCK!, fewer retries offset the extra batches. It took about 71 seconds
with resets and 72 seconds with Every prompt.

### What changed in the dialogue

We selected 12 short batch openings per episode from the English text
before comparing translations. We also reviewed the eight one-line
batches created by scene splitting. Those requests never received
translated history. This is a targeted review, not a score for every line.

One recurring problem was a statement split across two cues. A character
described what someone had done. Gemma turned the second half into an
order. This happened even when scene splitting put both halves together.
In a different scene, two conversations overlapped. Gemma interpreted a
staff member's apology for poor work as a comment on performing on stage.
Continuous history also produced a broken verb there.

We then counted spelling changes between consecutive mentions of each
lead's name in dialogue. We excluded signs, ignored honorifics and counted
once per display line. That gave 28 mentions of Bocchi and 14 of Denji,
or 40 transitions. We chose these names after reviewing the outputs.
This checks consistency only. It cannot tell us which spelling is best.

Every prompt switched spellings 14 times. Conversation switched seven
times without resets and six times with resets. With identical scene
breaks but no history, the count rose to 16. The most common spelling
of Bocchi nevertheless fell from 22 of 28 mentions to 18 with continuous
history. An alternative spelling persisted through the last four mentions.
In Chainsaw Man, continuous history kept one invented term stable across
nine nearby mentions, then switched after a long gap.

The short-answer results below used controlled examples. The full
episodes show why those gains cannot predict the overall translation
quality of another title. [Repeat the full-track comparison](../../docs/dialogue-benchmark.md#compare-complete-subtitle-tracks).

### Why did a statement become a command?

We tested original two-line examples with a shared speaker label. For
example, “Lock the gate” can finish “You really did…” or follow “One last
thing.” Only the second reading should give an order. In 108 requests
on six pairs, neither extra instructions about sentence structure nor a
joined copy of the dialogue fixed the gate example in any of three runs.

We then repeated those six pairs and three new pairs with the default
prompt. In half the requests only the first letter of the second line
changed. Each of the nine pairs ran three times per version.

| Second line | Statements turned into commands | Genuine commands preserved | Commands starting lowercase |
|---|---:|---:|---:|
| Original capital | 9/27 | 27/27 | 0/27 |
| Lowercase initial | 0/27 | 27/27 | 22/27 |

The nine errors came from three distinct examples with the English
auxiliary “did”. We replayed two Chainsaw Man batches with the same
speaker labels and nearby dialogue, three times each per version. In
the problem exchange the lowercase initial removed the command all three
times, but Gemma used present tense for a past action every time. The
second exchange already kept the right sentence type with either version.
Changing case alone is unsafe as an automatic fix. It can also change
names and the start of a genuine new sentence.

## Does translated history help short answers?

**Try Conversation when short answers stop fitting the question at a
request boundary.** Under **Settings → Backends**, open the translation
backend and set **Context mode** to **Conversation**. Leave **History
lines** at 12 for a first comparison. Check the question, answer and next
line. If a wrong term keeps getting repeated, compare **Every prompt**
on the same source. Neither mode can guarantee a correct interpretation.

For example, the French answer to a question about a door is *la deuxième*.
For a drawer it's *le deuxième*. English uses “the second one” for both.
Gemma used masculine forms for both objects in all three source-only
runs. Seeing its own translated question fixed the door answer each time.

### Using Gemma's own previous translation

We tested four pairs of original exchanges per target language, three
times each. A three-line request ended with the question. The next request
started with the answer and included one more line. Both modes saw the
same previous English lines. Only Conversation saw Gemma's translations.
We scored whether the reply matched the **actual preceding translation**
in that run. The times are medians for the answer request alone.

| Check | Every prompt | Conversation | Median time, Every prompt / Conversation |
|---|---:|---:|---:|
| Russian case and agreement | 11/24 | 24/24 | 327 / 333 ms |
| French gender agreement | 17/24 | 24/24 | 339 / 348 ms |

These are narrow grammar checks. For Russian we required a direct
grammatical fit, including the case selected by the translated question.
For example, after *На каком поезде?* we counted *На втором* as a match
and the bare *Второй* as a mismatch. Excluding that whole example still
gave 11/21 versus 21/21. A reply could agree with a mistaken reading.
Gemma chose an alphabet character twice and a written message once for
the ambiguous English noun “letter”. History followed both choices.

Forcing the question and answer into the same request also helped
agreement, but sometimes changed the question. In one trial missing a
bus stop became missing the bus. We kept the current batching rules.

### Checks on embedded dialogue

We used embedded English ASS streams from BOCCHI THE ROCK!, Chainsaw Man
and Lycoris Recoil (all S01E01), and embedded English SubRip from Harry
Potter and the Chamber of Secrets. We checked ffprobe metadata and retained
job history. No external subtitles or previous app translations were used.
These tests compare the English text with the output. They do not verify
the English subtitles against the original audio.

* Eight batches ran three times with four amounts or types of context.
  All 96 first drafts had the requested keys. The usual context lost
  the literal sense of a request to bite once in three runs. A reminder
  about interpreting short replies preserved it all three times but
  introduced an error about grinding teeth in another batch. No reminder
  reliably improved all the scenes.
* Four short exchanges from three of those titles tested generated history
  with fixed boundaries. The central replies were understandable with
  either mode in all 12 comparisons. Conversation introduced one broken
  follow-up question and one variant of a name on a neighboring line.
  Median answer time was 417 ms with Every prompt and 425 ms with
  Conversation. There was no clear overall winner on these samples.

### Scope and limits

The 552 local Gemma requests included 108 first drafts on paired controls,
96 first drafts on embedded batches, 108 comparisons with a supplied
Russian question translation, 144 requests with generated Russian history
and 96 with generated French history. The supplied translation was a
control. In that comparison every history reply chose the expected noun
or pronoun form, although one dropped a preposition.

We used the model and sampling settings in the [setup guide](../../docs/translation-results.md#try-the-tested-settings) and rotated comparison
order. The generated-history runs used the app's translation client with
fixed batches and no cast, audio or speaker labels. They did not run full
episodes. The app skips history on single-line requests. By default,
Conversation also starts new batches at scene gaps, which can increase
total runtime. The timings above do not measure that cost.
[Repeat the short-answer tests](../../docs/dialogue-benchmark.md#test-short-answers-across-requests).

## Generated glossary and translated history

Two fresh embedded English ASS tracks, both episode 4 of different series,
provided three excerpts. Neither file had a retained translation job. No
sidecars were read. Each full track went through the app's sampleLines and
generateContext once. We froze the glossary alone, excluding generated cast,
style and synopsis. The samples contained 373 and 78 lines. They produced
four entries and zero entries respectively. Empty coverage matters because
the second excerpt had eight mentions of a recurring object.

We used Gemma 4 26B A4B QAT UD Q4_K_XL, English to Russian, temperature 1,
top P 0.95, top K 64, thinking off, a 32,768-token window, eight lines per
batch and three-second scene resets. History was either withheld or limited
to 12 lines. The first two excerpts and profile generation used local
llama.cpp build 12411. The third used PolyStrata after restart with the
same model ID. We discarded the partial third comparison and reran all its
conditions together. Compare within each excerpt only.

| Excerpt | Neither | History | Glossary | Both |
| --- | --- | --- | --- | --- |
| A, 49 units, repeated name in Cyrillic | 1/3 | 1/3 | 3/3 | 3/3 |
| B, 53 units, distinct Russian terms for one object | 2 | 2 | No entries | No entries |
| C, 54 units, repeated name in Cyrillic | 1/2 | 2/2 | 2/2 | 2/2 |

A and C are different passages with the same name. The glossary stabilized
its spelling. In C both glossary runs also lost the everyday noun explaining
an unfamiliar borrowed word for a fan. In B history delayed the synonym
switch. These observations do not establish a general quality ranking.

All ten temporary SRTs reopened with original cue timings and nonempty
outputs. The batch sizes matched within each excerpt. The 84 translation
requests needed no extra calls. Only 3 of 8, 6 of 8 and 5 of 9 batches
respectively actually received history when enabled. Token totals for A
were 7351, 8041, 7623 and 8318 in table order. B used 8335 and 10104.
C used 9856, 11244, 10145 and 11510. These exclude profile generation.

### Can a bad translation spread?

A separate PolyStrata stress test supplied eight ambiguous English nouns,
each in two disambiguating sentences. These were invented controls with
deliberately incorrect prior translations or glossary entries. They measure
susceptibility, not how often the generator creates bad entries. We reviewed
the intended noun sense in the first translation, before pipeline corrections.

| Input | Wrong senses out of 16 |
| --- | ---: |
| Neither | 0 |
| Incorrect history | 5 |
| Correct glossary | 0 |
| Correct glossary and incorrect history | 0 |
| Incorrect glossary | 9 |

Four of the five history errors repeated the planted sense. The other
substituted a different animal. A correct noun could still occur in a
grammatically broken sentence. Check context before enforcing ambiguous
terms, especially common nouns with several meanings.

## History, register and factual contradictions

**Keep dialogue history available.** Removing all exact repeats repaired
two planted factual errors, but also changed the established form of
address in half the repetition controls. A separate contradiction check
was more selective on controlled examples. Its value on ordinary dialogue
is still uncertain.

### When the audience changes

Gemma received two previously translated lines followed by two new lines
at temperature zero. We compared ordinary requests, six neutral example
lines without second-person address, and six examples using the opposite
register to the history. All 72 requests contained the intended history.

| Two-line cases, Russian and French combined | Plain | Neutral | Opposing register |
| --- | ---: | ---: | ---: |
| Matched prior register | 14/16 | 14/16 | 14/16 |
| Switched to explicit group | 4/4 | 4/4 | 4/4 |
| Switched to informal family address | 4/4 | 4/4 | 4/4 |

Both languages used a polite form for signing and keeping a receipt even
after informal dialogue. That is plausible in a service encounter. The
score measures consistency only. One ordinary Russian family reply had
a grammatical error despite choosing the intended register.

### Can an incorrect translation persist?

We changed one fact in a previous translation while keeping its English
source unchanged. A new two-line request repeated or paraphrased the fact.
The 16 cases tested time, money, negation, relationship, weekday, roles,
direction and names in both languages.

| History condition | Correct current facts |
| --- | ---: |
| Accurate | 16/16 |
| Deliberately incorrect | 14/16 |
| Incorrect with explicit verification instructions | 14/16 |
| Incorrect with exact source repeats removed | 16/16 |

The same Russian name and French weekday errors survived the reminder.
Filtering removed the only history pair in ten cases. In a separate test
on valid repeated lines, register retention fell from 16/16 to 8/16
after filtering. Neither address is inherently incorrect without context.

Four accurate-history cases required retries. The app treats identical
translations for different source strings as a possible shift. In both
languages a paraphrased direction initially received the same correct
translation as its history. The retry split the lines, dropped history
and converted an informal imperative to a formal or plural one. This
is a reason to examine the safeguard with both genuine shifts and valid
paraphrases before considering changes.

### Independent contradiction check

Checking a previous source and translation in isolation flagged 16/16
planted contradictions and kept all 16 accurate facts and 16 valid
address controls. Those examples were small, obvious and known when
the prompt was designed. This was a screening test, with no automatic
edits or downstream correction pass.

Across 128 ordinary embedded cue translations the check flagged just one
French interpretation of an English title whose gender was unspecified.
It missed a French wording that added exclusivity. A follow-up on the
64 changed drafts with neutral examples flagged none, including one
Russian draft that dropped the listener reference. These are omissions
and nuance rather than direct reversals. No verified natural set of
contradictions was available to estimate recall.

### Neutral examples on fresh embedded dialogue

Four episode 15 embedded English ASS streams had no retained translations.
We sampled 16 cues from each in Russian and French, using ordinary
Conversation settings and no sidecars. Sixteen temporary SRTs retained
cue counts and timings. Only 16 of 76 translation requests actually had
history after scene resets and singletons. This comparison primarily
tests the examples.

Neutral examples changed 64/128 paired cue strings. A single reviewer
with hidden condition labels counted three clear wording, grammar or
meaning issues per condition. Both versions produced an invalid French
verb. The plain version garbled a Russian reference to the listener
and added exclusivity in French. The neutral version dropped that
listener reference and introduced a Russian agreement error.
Uncertain gender, ambiguous word senses and awkward
style were excluded. One sample per condition gives no clear evidence
of improvement.

Next compare legitimate paraphrases with true shifts that duplicate
earlier text. Test preserving history on supported paraphrases without
weakening detection of lost dialogue. See the [procedure](../../docs/dialogue-benchmark.md#test-history-against-examples-and-factual-contradictions).

## Valid paraphrases and misplaced duplicates

**Retain the current retry.** Two Gemma checks could have spared all four
known unnecessary retries, but both accepted a repeated translation that
lost an important qualifier. We observed no natural duplicate alerts in
the new sample, so the practical benefit remains uncertain.

### Natural dialogue and controlled copies

Four fresh episode 16 files with no retained translation jobs supplied
embedded English ASS dialogue. We translated 32 cues per file, alternating
Russian and French. All 26 requests returned complete mappings. None
triggered detectShift. All temporary SRTs retained counts and timestamps.
No sidecars were used. The following comparisons are controlled replays,
separate from the 128 natural cue translations.

One check compared the earlier and current English lines alone. The other
also saw the repeated translation. Both ran at temperature zero. The app
normally exempts short translations from this safeguard. We report the
subset that triggered it when replayed as a history pair. The initial set
combined 64 original contrasts with 32 examples derived from embedded
cues. Of these, 58 met the threshold. A later set added 48 controls, 44
of which met the threshold.

| Eligible pairs | English alone kept | Bilingual kept | Both kept |
| --- | ---: | ---: | ---: |
| Initial valid paraphrases | 25/29 | 29/29 | 25/29 |
| Initial changed meanings | 1/29 | 2/29 | 1/29 |
| New valid paraphrases | 18/22 | 21/22 | 18/22 |
| New changed meanings | 0/22 | 3/22 | 0/22 |

The initial shared mistake accepted a question copied over the answer,
a person's name. Requiring matching question status prevented that
specific error. We added this rule before the new set, where changed
meanings had matching question status. The English check was conservative
about potentially ambiguous paraphrases. The bilingual check sometimes
accepted changes in obligation or the amount of help requested. The
combined rule also accepted all four valid history repeats from the prior
experiment, including two directions whose informal address was lost on
retry. These are counterfactual decisions, not measured end-to-end repairs.

### When the earlier translation itself is wrong

For the 24 new paraphrases, we tested two additional sets of incorrect
targets. The bilingual check rejected all 24 unrelated targets, including
22 eligible for the safeguard. With more subtle errors, both checks kept
two of 24. French reversed the participants in a waiting scene, below the
current threshold. Russian lost the additional time in a request for two
more days. This second error was one of 23 eligible cases and would have
bypassed a real retry. The English comparison cannot identify a bad
translation shared by equivalent sources.

These judgments reuse English pairs across two languages. Some contrasts
involve debatable nuance. No broad estimate of false-positive rates is
possible. Next test retaining relevant context during retries without
accepting the flagged draft. Verify that a genuinely shifted batch still
recovers missing dialogue and that context does not reintroduce earlier
errors. See the [procedure](../../docs/dialogue-benchmark.md#compare-paraphrases-with-misplaced-duplicates).

## Address during single-line retries

**A short address note helped when the same people kept talking. A stale
note caused errors when the listener changed.** Updating it after the
first recovered line improved consistency on the controlled examples.
The evidence is too limited for a default change.

The client deliberately omits translation history from single-line
requests. We kept that safeguard. Gemma classified earlier translated
dialogue as informal singular, polite or plural, or unknown. Only a fixed
description of the category went to the retry. No earlier translations
or rejected drafts were sent. For the updated version we asked Gemma to
classify the first recovered line, retaining the prior label when uncertain.

### Known and simulated retries

All four earlier paraphrase cases again triggered two singleton requests
each. The ordinary Russian and French directions became polite. Both
returned to informal address with the note. For the time and relationship
cases the classifier returned unknown, so no note was needed.

We also forced two successive duplicate responses per two-line batch.
The normal client then split the request and Gemma translated each line
afresh. Each score requires both lines to use the intended address.

| Controlled exchanges | Plain split | Fixed note | Updated note |
| --- | ---: | ---: | ---: |
| Same register as history | 5/16 | 14/16 | 14/16 |
| Change to group | 4/4 | 4/4 | 4/4 |
| Change to parent | 4/4 | 0/4 | 4/4 |

Both languages preferred polite signing instructions despite informal
history. The fixed note made the next instruction informal, creating a
mismatch. The update kept both polite. For parents the first line used
informal address but the fixed note changed the second back to polite.
The updated version retained informal address. One Russian request to a
father was still ungrammatical with the update. These scores measure
address only. Informal family address is an assumption of the controls.

### Embedded and historical checks

Twelve windows from four previously untested embedded English ASS files
with no retained translation jobs supplied 24 retry cues, six windows per
language. Each simulated copy displaced one cue. Both strategies restored
separate meanings in all 12 pairs on manual review. Updating changed 10
of 24 strings. It made both halves of a Russian conditional informal
instead of mixing forms, and kept a French polite exchange consistent.
It also changed a short Russian question from asking what something is
to asking what happened. Both versions still inferred unsupported gender
in a Russian fragment. No independent reference translations or blinded
panel were available. This was a forced split, not a natural alert rate.

Of 24 inputs examined across those windows, 15 contained
an explicit pronoun or possessive from our narrow check. Gemma agreed
on 14 but called a Russian informal question followed by an affirmative
polite. On 32 additional controlled histories Gemma classified 16/16
unmixed and 15/16 mixed cases as expected. The word check matched all
32 by construction. It cannot reliably handle quotations, changes of
speaker, or verb-only imperatives. It was evaluated separately and did
not steer the live translations.

None of the six previously observed Russian alignment failures triggered
detectShift when replayed as complete joined cues with empty history.
A change confined to duplicate retries would miss these examples.
Next test whether Gemma can map each translated clause back to its
English source cue without seeing its assigned timestamp. Include natural
fragments and short answers. See the [procedure](../../docs/dialogue-benchmark.md#test-address-during-single-line-retries).

## How far back can Gemma use a clue?

**In one controlled conversation, keeping the relevant lines mattered
more than increasing the number of recent lines.** Study 32 used the
same seven English subtitles with two different Russian translation
histories. The earlier lines established four things that the English
continuation left open. Could Gemma preserve the speaker's gender,
the listener's form of address, the spelling of a name and the gender
of a cousin? A point required matching **both** versions of the exchange.

| Earlier exchange | Rows sent | Prompt tokens, off / low | Distinctions preserved, off | Low |
| --- | ---: | ---: | ---: | ---: |
| Immediately before | 4 | 566 / 564 | 4/4 | 4/4 |
| Eight lines earlier | 12 | 709 / 707 | 4/4 | 4/4 |
| 32 lines earlier, retained | 36 | 1,115 / 1,113 | 4/4 | 4/4 |
| 32 lines earlier, latest 12 only | 12 | 683 / 681 | 0/4 | 0/4 |
| 32 lines earlier, four relevant plus latest eight | 12 | 698 / 696 | 4/4 | 4/4 |

When the earlier exchange dropped out, the two prompts became identical.
We ran that shared prompt once per thinking setting. Both replies happened
to match the male speaker, informal listener, Рей and male cousin.
There was no evidence left to choose between the two possibilities.
The zero measures a lost distinction. It does **not** mean all four
translations were wrong. In every condition the traveler switched to
plural address when asking the whole group to sit down.

### Limits of this comparison

We chose the relevant lines by hand. The model had a short scene note
confirming the same speaker and listener until the group address.
The intervening directions were repetitive, with no competing names
or changes of speaker. All 18 requests used an 8K app budget, with a
2,048-token answer allowance. Even the largest prompt left ample room.
This measures whether Gemma can use supplied history across a modest
gap. It does not establish recall near 128K, automatic selection quality,
or safety when old translations contain mistakes. The client was called
directly to isolate history clipping from [app batch planning](context-size.md).
Some drafts still shifted “early” toward “earlier” or “now” toward
“already”. See the [procedure](../../docs/dialogue-benchmark.md#test-whether-gemma-follows-older-evidence).


### Can the speaker change without changing the listener?

The paired test changed four things at once. We then changed one at
a time in the selected 12 rows. All eight drafts followed the changed
detail. In one of them, changing only the speaker to male also made
the two map questions informal. Low thinking preserved formal address
in that example. Neither result establishes a general gender effect.

We repeated the two formal versions with thinking off across seven
seeds. A short [instruction](../../docs/dialogue-benchmark.md#test-whether-gemma-follows-older-evidence)
asked Gemma to track the speaker and listener separately, preserve
established address and follow explicit audience changes.

| Check | Ordinary | Extra instruction |
| --- | ---: | ---: |
| Both questions stay formal, female speaker | 6/7 | 7/7 |
| Both questions stay formal, male speaker | 4/7 | 7/7 |
| Switch to plural for the group | 14/14 | 14/14 |
| Separate photo scene, preserve first listener's address | 8/8 | 8/8 |
| Photo scene, switch to family or group | 8/8 | 8/8 |

The photo scene covered French and Russian, formal and informal starts
and two seeds. The ordinary prompt already handled the changes. The
instruction gave no additional gain there. Other phrasing changed too.
One Russian draft with the instruction conveyed that a cousin needed
her bag without explicitly conveying that she wanted it back.

Across the 68 calls, all returned answers with a normal stop. All 13
low calls returned reasoning. These are repeated variants of two original
scenes. The improvement on the first scene needs confirmation on unfamiliar
embedded tracks with less explicit listener information before changing
the default prompt.

## When a glossary offers two translations

**Check the meaning of the first mention before trusting consistent
wording.** Gemma repeated the same meaning in all 24 follow-up lines
with thinking off and no glossary. Six of those meanings were wrong.
For instance, both languages used the flying animal for a baseball bat,
then repeated the animal when the speaker recalled it.

[Repeat study 37](../../docs/dialogue-benchmark.md#glossary-alternatives-and-repeated-meanings)

### Can Gemma choose between two suggestions?

We gave Gemma six English nouns with two possible meanings each in
French and Russian. For each example we asked twice with the choices
in opposite orders. We accepted a choice only if both answers selected
the same translation. We also tried requiring agreement across two
separate uses of the noun. The reviewer had thinking off throughout.

| Evidence | Correct choices on clear meanings | Incorrectly forced one meaning on mixed uses |
| --- | --- | --- |
| First example for clear cases, both examples together for mixed cases | 15/24 | 2/12 |
| A different example for each clear case | 14/24 | Untested |
| Both uses checked separately and required to agree | 11/24 | 0/12 |

Every remaining clear case was undecided. The joint review forced a
single Russian term for two different uses of *bank* and *match*.
Checking each separately avoided those mistakes, but also gave up four
correct decisions. The order check alone cannot guarantee correctness.
Of 13 controls, seven bypassed review, including manual entries and
ratios. Gemma declined to choose on all six other pairs, including a
stage name and a unit. In the translation trial we withheld unresolved
alternatives. Withholding a meaningful pair could itself lose information.

### What happened on embedded dialogue?

Only one of 90 glossary entries across 12 saved profiles contained a
slash. On that passage we used embedded English subtitles, recognized
Japanese speech and French output. Each comparison shared its opening
between thinking settings. Seven lines in the continuation received
speech hints. The opening was regenerated separately for each glossary.

| Glossary | Opening and later mention | Other issues |
| --- | --- | --- |
| Original generated alternatives | Printed both choices in plural and singular under both settings | No warning about the visible slash |
| Entry withheld | Used one consistent borrowed term | With thinking off, a full English paraphrase survived a retry |
| Whole passage reviewed | Chose the same borrowed term and kept it in both forms | With thinking off, an English word remained. Low produced French there. The opening lost the specificity of ghostwriting. |

Reviewing the two mentions separately yielded one decision and one
abstention. The stricter approach would have withheld this entry.
One example establishes a visible formatting issue. It cannot tell us
which local translation of a fictional role viewers would prefer.

### Which earlier lines helped?

We translated two batches of six lines each. The first mention had a
clue. The second simply recalled the same object. Each cell gives the
number of correct meanings **at first mention → later mention**, out
of 24. English went into French and Russian. The glossary alternatives
here were invented. Reviewed entries came from the first example alone.

| Earlier dialogue available for the second batch | Glossary omitted | Both alternatives | Reviewed choices |
| --- | --- | --- | --- |
| None, thinking off | 17 → 12 | 23 → 12 | 22 → 17 |
| Earlier English in the brief, thinking off | 18 → 23 | 23 → 23 | 22 → 24 |
| Earlier English in both brief and history, thinking off | 17 → 22 | 23 → 24 | 22 → 24 |
| English brief and translated conversation, thinking off | 18 → 18 | 23 → 23 | 22 → 22 |
| English brief and translated conversation, low throughout | 24 → 24 | 24 → 24 | 24 → 24 |

When earlier English was absent and the glossary gave no decisive clue,
the two versions had identical later lines with opposite intended meanings.
Gemma gave identical answers to those pairs, so exactly half were right.
With the English brief alone and no glossary, five wrong first meanings
became correct later. That still leaves viewers with contradictory subtitles.
With translated conversation, all first choices persisted, even when wrong.

Low thinking resolved all six initial errors without a glossary and also
fixed Russian agreement for *canoe* in that comparison. This score covers
only the noun senses. A tied score at halftime sometimes became a claim
that a team had equalized. A perfect score here still allows such errors.

All 60 temporary subtitle files passed timing and completeness checks.
Each row used 32 translation requests, including eight extra calls with
eight warnings for the slash glossary. None of the final invented lines
displayed a slash. All 32 low requests returned a reasoning indicator.
Separate glossary reviews are excluded from those request counts.

The first batches varied even with the same requested seed. First mentions
were regenerated, so differences of a line or two are weak evidence. The
two languages share the same six nouns and sentence patterns. Keep earlier
source dialogue available. Test low thinking on unfamiliar ambiguous
dialogue before making it a default or automatically changing a glossary.

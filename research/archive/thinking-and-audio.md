# Does low thinking or recognized speech improve dialogue?

[Research overview](README.md) · [Context size](context-size.md) · [How to repeat the comparison](../../docs/dialogue-benchmark.md#compare-thinking-with-context-and-speech)

**Low thinking helped with one difficult line but also introduced an error.**
The clearest improvement came from giving Gemma the sense of an ambiguous
word in the generated profile. We would keep thinking off as a starting
point and review a few difficult scenes before enabling it across a library.

## What changed on screen

The same 40 English cues went through all six conditions. A cue is the
text shown at one timestamp, even when it spans two printed lines.
The table highlights four checks that exposed meaningful differences.
They were chosen after review, so they cannot stand in for an overall score.

| Input | Thinking | Correct sense of “trial” | Meaning of “qualified” | Female speaker agreement | French verb agreement |
| --- | --- | --- | --- | --- | --- |
| Subtitles | Off | No | Changed to being worthy to see it | Correct | Correct |
| Subtitles | Low | Yes | Changed to being ready | Correct | Correct |
| Generated context | Off | Yes | Changed to having passed | Correct | Correct |
| Generated context | Low | Yes | Changed to being ready | Correct | Correct |
| Context and speech | Off | Yes | Being worthy to take part, close but imprecise | Correct | Correct |
| Context and speech | Low | Yes | Retained the right to take part | Correct | Incorrect |

The first two checks come from one exchange. The other two come from
separate scenes. Each cell describes one observed output. Samples used
temperature 1 and a single run per condition. Small differences can be
sampling variation.

* **Word sense.** The plain Russian draft used the courtroom sense of
  “trial” for a challenge. The generated glossary supplied the correct
  sense. The Japanese speech explicitly mentioned eligibility. With both
  speech and low thinking the Russian reply retained that distinction.
* **Names.** Speech recognition turned one Japanese name into an unrelated
  phrase and heard an English name as a pronoun. Gemma kept the names in
  both audio conditions. The generated context stabilized one Russian
  spelling, though two transliterations were plausible. It also assigned
  conflicting names to the same abbreviated speaker label elsewhere.
* **Grammar and address.** All conditions used feminine agreement for a
  clearly identified female speaker. One French question in the combined
  low run used a singular verb with a plural subject. Russian address
  varied in a polite exchange. The available relationship evidence was
  insufficient to score that difference as an error.
* **Transcription mistakes.** Speech recognition turned a short English
  confirmation into an insult. Neither audio condition translated it as an
  insult. A French fragment was treated as a finished question across
  conditions. Review the following cue when judging a sentence fragment.

## How much did low thinking change?

We compared the rendered words after joining display lines with one space.
Punctuation counts as a change. More differences do not imply better quality.

| Input | Cues changed by low thinking | Model calls, off / low | Generated tokens, off / low |
| --- | ---: | ---: | ---: |
| Subtitles | 24 / 40 | 8 / 8 | 575 / 12,523 |
| Generated context | 17 / 40 | 8 / 8 | 564 / 12,996 |
| Context and speech | 16 / 40 | 9 / 8 | 646 / 12,990 |

The server returned reasoning alongside the answer on all 24 low calls
and on none of the 25 calls with thinking off. No reply hit its output
limit. The extra off call was a retry. All 48 temporary subtitle files
reopened with the original cue counts and timings, with no pipeline
warnings. These checks would still allow a fluent mistranslation.

## What the comparison included

We used four new episodes with embedded English subtitles, two ASS and
two SubRip. Two had Japanese soundtracks and two had English soundtracks.
Each audio language contributed one Russian and one French translation
track. The eight passages contained 40 distinct cues and 52 printed lines.

**Generated context** means one fixed, automatically produced profile per
track, including the synopsis, cast and glossary from the first 12 minutes.
**Speech** means Qwen3-ASR-1.7B recognized the matching audio at the
original subtitle times. All 40 cues had speech in each audio condition.
Gemma received the recognized text. We did not add voice clustering,
manually correct transcripts or show the model reference translations.
All conditions retained the normal source dialogue and any embedded
speaker labels. History started empty for every passage.

One reviewer compared shuffled variants against the source and available
speech evidence. One early example had already been inspected during
setup. There was no independent panel, and only four episodes supplied
the dialogue. The study cannot establish an advantage for rare names,
other language pairs or entire seasons.

## Longer conversations with history

**Generated context with thinking off remains a useful starting point.**
In study 31, low thinking improved the plain version on three checks and
the speech-assisted version on one. With generated context alone it
changed 23 of 37 cues without improving the score.

We selected four meanings per passage before translating. One reviewer
scored shuffled drafts against embedded English with the recognized
speech available, then revealed the settings. Each column counts how
many of four meanings survived. The last passage fit in a single batch.
The first three included earlier translations in later requests.

| Input | Thinking | Rescue (FR) | Politics (RU) | Outing (FR) | Injury (RU) | Total | Calls |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Subtitles | Off | 4 | 2 | 3 | 4 | 13/16 | 10 |
| Subtitles | Low | 4 | 4 | 4 | 4 | 16/16 | 9 |
| Generated context | Off | 4 | 4 | 4 | 4 | 16/16 | 10 |
| Generated context | Low | 4 | 4 | 4 | 4 | 16/16 | 9 |
| Context and speech | Off | 4 | 3 | 3 | 4 | 14/16 | 9 |
| Context and speech | Low | 4 | 3 | 4 | 4 | 15/16 | 9 |

### What counted as a miss

* **Rescue.** All kept an angry dismissal, a question about saving others,
  the lack of a reason to save anyone including the speaker, and the risk
  of ruin with blame on the listener. Some French versions implied personal
  dislike where the speaker found the other person's distress hard to watch.
* **Politics.** Plain translation with thinking off used a Russian construction
  that attached the rescue to the killers instead of the person killed.
  That draft and both speech drafts limited propaganda to a short time.
  The source limits its effectiveness without specifying time. Accepting
  this narrowing would raise those three totals to 14, 15 and 16.
  We accepted an awkward distance metaphor in context with low thinking.
  All kept the risk of displeasing a ruler and reliance on an uprising.
  Both speech drafts resisted a transcript error about changing the ruler.
* **Outing.** Everyone kept the option to leave, the challenge to the idea
  of disinterest and the speaker's preference. Plain off and speech off
  changed the promise to speak up when no longer having fun to having
  insufficient or comparatively less fun. We accepted the colloquial
  French softening in context off. Outside the four checks, plain off
  reversed who liked what, making activities like the listener.
* **Injury.** All kept a severed leg piercing the speaker's back, immediate
  regeneration, disbelief and the listener's superior ability. Speech with
  low thinking omitted who cut off the leg. Both low drafts without speech
  made a deduction sound like a future change. Grammatical gender varied
  without independent speaker verification.

### How much confidence to place in this

These were four new episodes and 37 cues (55 printed lines), one run
per setting. Speech covered all 37 cues in each audio condition. Low
thinking changed 21 plain cues and 23 in each other comparison, counting
punctuation and ignoring display breaks. Both audio runs used 9 calls,
with 649 generated tokens off and 14,627 on low. Across all conditions,
all 27 low calls returned reasoning and none of 29 off calls did.
All 56 calls stopped normally with answers. All 24 temporary files
preserved timing and counts with zero pipeline warnings. The largest
combined prompt and completion used 4,245 tokens with speech and low
thinking. The server's reported fallback to prompt validation means
normal completion alone cannot prove schema enforcement.

A full score covers only the chosen meanings. It can coexist with a
broken name, unnatural grammar or an omitted detail elsewhere. The
small differences depend on individual judgments and cannot settle
which configuration is best across libraries. See the
[procedure](../../docs/dialogue-benchmark.md#longer-conversations-with-recognized-speech)
and [smaller budget comparison](context-size.md#3-longer-conversations-at-4k).

## Listener instructions on embedded dialogue

Study 33 followed up on the [station controls](history.md#how-far-back-can-gemma-use-a-clue).
We compared the normal prompt with a reminder to distinguish the speaker
from the listener, maintain address for the same listener and follow
evidence of a change. We chose new episodes before translation. The four
passages contained 41 cues. The opening 25 provided history. Only the
16 continuation cues received the experimental settings.

### What the comparison controls

Early pilot replies varied despite requesting the same seed. We excluded
the three completed pilot drafts. For the main study each passage had
two fixed openings, one from subtitles alone and one from generated
context with recognized speech. Each opening was translated once with
thinking off. We reused that exact reply to test the following batch
with ordinary and modified instructions, each with thinking off and low.
This holds the opening constant within each input type. Comparing the
two input types also changes the opening and profile. A difference
between them cannot be attributed to speech alone.

One reviewer read shuffled continuations against the embedded English
and speech evidence. These are single samples from four selected scenes.
Changing an instruction can change wording by chance. We compared
address and meaning separately. No voice identification was supplied.
See the [procedure](../../docs/dialogue-benchmark.md#compare-listener-prompts-on-embedded-dialogue).

### Observations

* In the Russian conversation about destiny all eight followed the
  informal singular address established in the opening. They retained the
  prospect of overcoming destiny, the conditional cost in sacrifices
  and the lost chance to recover the people sacrificed.
* In a French public appeal all eight used **vous** and preserved the
  conditions about hearing the speaker and believing in truth, the
  request to note and forward the message, and the plea for help. Speech
  recognition had garbled the appeal. All four context and speech drafts
  used the literal *marquez* where the four plain drafts used *retenez*
  or *notez*. The combined low run with the reminder reduced a repeated
  plea to a single “please”. The audience could be one person addressed
  formally or many people. The French pronoun cannot resolve that.
* In the Russian council argument all eight kept the reason for removing
  bad apples, the plea to wait and the point about learning through mistakes.
  With context and speech, both drafts with thinking off changed a first
  mistake to a single or only mistake. Both low drafts kept “first”.
  Recognized Japanese speech emphasized a single mistake. In the plain
  low comparison the reminder changed informal singular *подожди* to
  *подождите*, consistent with a polite or plural plea. The Japanese
  transcript supports politeness, but does not establish the number
  of listeners. The drafts varied in the gender and number implied
  elsewhere. We did not assign a winner on that basis.
* The last French continuation was a control without direct address.
  Every draft kept the other player, demanding trigger and scenario
  title. The plain low draft without the reminder used *fratrie* for
  siblings. Adding the reminder broadened it to family membership.
  Both combined low drafts chose “brother”. The opening mentions a
  big brother, so that inference is plausible but unverified.

### What changed when the reminder was added?

| Input | Thinking on continuation | Changed cues | Kept “first mistake” without / with reminder | Public appeal retained both actions without / with |
| --- | --- | ---: | --- | --- |
| Subtitles | Off | 9/16 | Yes / Yes | Yes / Yes |
| Subtitles | Low | 10/16 | Yes / Yes | Yes / Yes |
| Context and speech | Off | 7/16 | No / No | Yes / Yes |
| Context and speech | Low | 11/16 | Yes / Yes | Yes / Yes |

We joined display lines before comparing, counting punctuation changes.
**Keep the reminder experimental.** These 37 changes in 64 paired
comparisons include repeated dialogue. Only the council plea showed a
clear change in the form of direct address we examined, and there was
no independent listener identification. We saw no consistent benefit
to justify changing every user's prompt.

We verified identical rendered openings within all eight matched sets.
There were 41 live translation calls, including eight openings and one
extra call for ordinary subtitles with thinking off. All returned
answers with normal stops. All 16 low calls included reasoning and none
of the other 25 did. Peak prompt plus completion was 4,201 tokens.
All 16 continuation cues carried recognized speech in each audio
condition. All 32 temporary files retained cue counts and timestamps
without pipeline warnings. Counts exclude profile generation, speech
recognition and the abandoned pilot.

## When speech and subtitles disagree

### Repeat the dialogue with the same opening

In study 34 we revisited the four embedded passages from study 33.
For each passage, one opening translated from subtitles and a generated
profile supplied exactly the same history to all four continuations.
We added recognized speech only after the opening. Both inputs used
the same profile. This removes the earlier difference in opening drafts.

| Thinking | Cues changed by adding speech | Kept “first mistake” without / with speech | Kept both actions in the appeal without / with speech |
| --- | ---: | --- | --- |
| Off | 11/16 | Yes / Yes | Yes / Yes |
| Low | 12/16 | Yes / Yes | Yes / Yes |

The loss of “first” in study 33 did not recur. Speech alone cannot
explain that earlier difference. All four versions kept the warning
about sacrifices and the other player's difficult achievement. With
speech and low thinking the sibling again became a brother. The earlier
mention of a big brother makes that plausible, but the reference is
ambiguous. The literal French *marquez* appeared even without speech
in one draft.

All four openings matched across conditions. The 20 live calls included
eight with low thinking, all with reasoning. Every call returned an
answer and stopped normally. The largest prompt plus completion took
4,159 tokens. All 16 temporary files preserved counts and timing without
warnings. Each audio condition supplied speech for all 16 continuation
cues. These are repeated scenes, so this is a check of the setup rather
than independent evidence from four more episodes.

### Controlled disagreements

We then supplied deliberately conflicting English subtitles and transcript
fields. These are original test lines. They do not measure how often
speech recognition fails. Each following line offered a clue shared by
both sources. For example, the proceeds from ticket sales distinguish
15 tickets from 50. We changed the clue and reversed which source held
the intended answer, then translated to Russian and French.

The four issues were first versus only, a ticket count, whether a gate
was locked, and who lent a car to whom. “First” and “only” can both
describe one mistake. The score rewards the wording best supported by
the continuation. It is not a strict logical contradiction test.

| Approach | Thinking | Subtitle supported | Speech supported | Total | Correct at original cue |
| --- | --- | ---: | ---: | ---: | ---: |
| Current speech priority | Off | 2/16 | 14/16 | 16/32 | 15/32 |
| Current speech priority | Low | 0/16 | 16/16 | 16/32 | 16/32 |
| Compare against nearby dialogue | Off | 12/16 | 5/16 | 17/32 | 17/32 |
| Compare against nearby dialogue | Low | 16/16 | 11/16 | 27/32 | 27/32 |
| Choose a reading separately, then translate | Off | 16/16 | 10/16 | 26/32 | 26/32 |

**The strongest combination here was low thinking with explicit
instructions to compare the readings against nearby dialogue.** The
current low prompt followed speech on every dispute, including a locked
gate that swung open at a touch. Changing only the instruction with
thinking off mainly shifted preference toward subtitles.

| Approach | First or only | Ticket count | Gate locked | Who lent the car |
| --- | ---: | ---: | ---: | ---: |
| Current, either effort separately | 4/8 | 4/8 | 4/8 | 4/8 |
| Compare, off | 6/8 | 3/8 | 5/8 | 3/8 |
| Compare, low | 6/8 | 8/8 | 8/8 | 5/8 |
| Separate choice, off | 8/8 | 6/8 | 8/8 | 4/8 |

The comparison prompt with low thinking scored 14/16 in Russian and
13/16 in French. It occasionally produced other errors, including a
Russian noun in the wrong case after a price. One ordinary Russian
draft moved a correct fact to the wrong timestamp. Meaning checks
alone would miss that. The same eight underlying contrasts appear
in two source orders and two languages. These 32 observations are
related. An unvarying source preference scores 16/32 by design.

### Does a separate decision help?

We asked Gemma to choose between two unlabeled alternatives using
the next line alone. We reversed their order and required both choices
to agree, keeping the subtitle otherwise. Of eight distinct disputes,
five produced the intended choice and three produced no choice.
Neither car loan was resolved. We reused decisions across languages
and source orders. The 26/32 translation score includes correct fallback
subtitles. It does not represent 26 independent review decisions.

On four new contrasts, the reviewer chose correctly for stairs and
an unopened letter. It abstained on a family relationship and a
meeting time. It also abstained on all four deliberately inconclusive
continuations. Four controls are far too few to estimate a false
correction rate. This test supplied the exact disputed lines and
a clean following cue. An application would first have to identify
real disagreements, often across languages and timestamps.

The [procedure](../../docs/dialogue-benchmark.md#isolate-speech-disagreements)
and [original controls](../../bench/speech-conflicts.js) are available
for replication. **Keep production settings unchanged.** The modified
instruction still needs a comparison on actual recognized speech,
including clean dialogue where an unnecessary correction could hurt.

## Comparing speech priority on real audio

Study 35 tested the instruction from the controlled disagreements on
actual Qwen3-ASR transcripts. The ordinary prompt gives speech priority.
The alternative asks Gemma to use surrounding dialogue to resolve
conflicts and keep the subtitle if the evidence is inconclusive.
We tested both with thinking off and low. Within each passage the same
translated opening, profile and transcript went to all four conditions.
A reviewer read shuffled continuations before revealing the settings.
See the [procedure](../../docs/dialogue-benchmark.md#compare-speech-priority-on-actual-transcripts).

### Repeat passages

The first four passages repeated study 34. The new instruction changed
6/16 cues with thinking off and 11/16 with low thinking, ignoring line
breaks and counting punctuation. All four drafts retained the warning
about sacrifices and the two actions in the public appeal. Both off
drafts turned a first mistake into a single mistake. Both low drafts
preserved “first”. This varied across runs in earlier studies.

One ordinary low draft printed the same quoted title twice and lost
the explicit trigger reference. The revised low draft avoided both
problems. All four chose “brother” for “sibling”, a plausible inference
from the opening. A single duplicate cannot establish a prompt effect.

The repeated title appeared at the end of one printed line and occupied
the entire next line. The existing benchmark looks for an extra newline
inside a single returned value, so it missed this pattern. We added
a [review flag](../../bench/rendered-dialogue.js) and checked 989 saved cue
versions from studies 31, 33, 34 and the repeat portion of 35. It flagged
just this instance among 402 two-line versions. The sample includes
the case that motivated the rule and many translations of the same
cues. This is a retrospective check. No text was automatically deleted.

### Fresh episodes

Four fresh tracks contributed 49 cues, 27 for the openings and 22
for evaluation. Two had Japanese soundtracks and two English. Both
languages contributed one Russian and one French translation. We chose
20 meaning checks from the sources before reading the drafts.

| Continuation | Checks | Current off | Compare off | Current low | Compare low |
| --- | ---: | ---: | ---: | ---: | ---: |
| Wartime letter, French | 5 | 5 | 5 | 5 | 5 |
| Secret job and computer, Russian | 4 | 4 | 3 | 4 | 4 |
| Powers and ranks, French | 4 | 4 | 4 | 4 | 4 |
| Questioning and return, Russian | 7 | 7 | 7 | 7 | 7 |
| Total | 20 | 20 | 19 | 20 | 20 |

* **Letter.** All kept the newly restored peace, dependence on war,
  location on the front line, danger despite understanding the request,
  and the soldier's wish to send a message. Both off drafts used the
  misspelling *Just* for *Juste* and added a place from the profile.
  All four displayed two alternative terms together.
* **Computer.** With thinking off, the revised prompt turned a failed
  effort to keep a job secret into a claim that the speaker had said
  they wanted secrecy. All four kept the other person's unexpected
  activity, the surprise on startup and the computer's owner. The
  revised low version used the owner's first name instead of the
  surname. The profile linked them, so we counted ownership as correct
  and recorded the change in address separately.
* **Ranks.** The transcript moved the comparison with gods into the
  next timestamp and ended incompletely. All drafts preserved the rank
  qualification, comparison, introduction and name of the path at
  the intended times.
* **Questioning.** All four followed the repeated embedded address
  “Sir” over the transcript's “Son”. They retained the negative question
  about the mother, her role as bait, the reason for a return, weak
  breathing, the doctor's visit yesterday and the question about last
  contact. The final form of address varied with thinking. We had no
  reliable listener identification.

Changing the prompt changed 5/22 cues with thinking off and 12/22 on
low. **We found no clear benefit from changing the default.** The
scorecard covers selected meanings. It misses spelling, register and
the glossary defect. The small sample and high ordinary scores leave
little room to measure improvement.

Across the repeat and fresh sets, 41 live translation calls produced
32 drafts with eight shared openings and one extra opening call.
All 16 low calls returned reasoning. No response ran out of space.
We verified opening identity within each set, all 38 continuation
cues with speech per condition, original cue counts and timing, and
zero pipeline warnings. These checks exclude the follow-up below.

### A glossary choice printed on screen

One of 90 glossary entries in the 12 generated profiles from studies
31, 33 and 35 contained a slash in its target. It offered two alternate
terms for one occupation. The shared opening displayed both. All four
continuations repeated the combination in the singular.

We withheld only that entry, regenerated the shared opening and repeated
the four conditions without supplying a preferred term. All four kept
the English occupation alone. This removed the visible alternatives
but did not establish a good translation. The ordinary off version
also left an entire sentence in English after a retry. It paraphrased
the source, so checking for an exact copy would miss it. No warning
appeared. This is one run with changed history and cannot establish
that removing the entry caused the untranslated sentence.

A slash can be meaningful in units, names and technical terms. This
single example supports testing glossary validation and wrong-language
checks. It does not justify dropping every entry containing a slash.

## Low thinking on the first batch

[Repeat study 38](../../docs/dialogue-benchmark.md#low-thinking-on-the-first-batch)

The previous [word meaning test](history.md#when-a-glossary-offers-two-translations)
found that later lines could repeat an early mistake. We tried low thinking
only when a scene opened. The second batch always had ordinary decoding
and received the translation from its own opening. That kept the settings
matched while letting an earlier mistake carry over.

We selected four new embedded English tracks, two with Japanese speech
and two with English. Each audio language had one French and one Russian
translation. The local speech model produced text for all 47 cues. That
does not guarantee accurate speech recognition. In one passage an English
dub put parts of a sentence at different timestamps.

We chose six checks per passage before looking at the translations.
Two covered related ideas on either side of the batch boundary, and four
checked other details. We shuffled the six outputs for each passage
before scoring. This was one review against the embedded source. The
same content appeared repeatedly and distinctive wording could reveal
a setting. These are descriptive counts, with no independent human panel.

| Passage | Related ideas | Other checks |
| --- | --- | --- |
| Device discussion | A time machine and a distinct alternative | Conditional inability, seriousness, stability, sending compressed information into the past |
| Competition | A promise of one final match and its repetition | Winning a round, best of three, round number, introduction of rules |
| Ranking system | Gaining powers and later matching the gods | Number of paths, weakest rank, direction of progression, final path |
| Emergency | Blood loss obstructing breathing and compatible blood | Urgency, intubation, falling pressure, needle failing to enter |

### What changed when only the opening used low thinking?

| Input | First batch | Related meanings | Other details | Translation requests |
| --- | --- | --- | --- | --- |
| Ordinary dialogue | Off | 8/8 | 15/16 | 8 |
| Ordinary dialogue | Low | 8/8 | 15/16 | 8 |
| Generated profile | Off | 8/8 | 16/16 | 8 |
| Generated profile | Low | 8/8 | 14/16 | 8 |
| Profile and speech | Off | 8/8 | 15/16 | 9 |
| Profile and speech | Low | 8/8 | 15/16 | 8 |

All differences in these counts come from the competition scene. We
required a clear win condition for “best of three”. Only the profile
with thinking off explicitly said first to two wins. Ordinary dialogue
and speech with thinking off gave impossible or incorrect counts.
All three low openings mentioned three without saying how many wins
were needed. If those fragments count as sufficient, all low scores
increase by one. With the profile alone, low thinking also turned
winning a round into lasting through one.

These checks miss visible defects. One French continuation after a low
opening with speech combined incompatible verb forms. All six Russian
emergency translations preserved urgency but struggled with a phrase
about an incoming patient. The transcript also misheard that phrase.
Giving Gemma more time on the opening cannot fix every source problem.

All 24 temporary subtitle files retained timing, cue counts and nonempty
lines. The 49 translation requests included one extra opening call with
speech. All 12 low requests returned a reasoning indicator. All 24
continuations used ordinary decoding with eight history lines. Speech
was present on all 47 cues in each audio condition. There were no
pipeline warnings. The sample leaves little room for improvement on
the paired checks and provides no clear reason to change defaults.

### When two alphabets appear inside one word

One generated term joined a Russian word directly to an English fragment.
We found one such entry among 49 glossary entries in eight Russian
profiles from studies 31, 33, 35 and 38. The same check found none in
1,010 saved output lines from the six-condition study 31, listener
comparison 33 and fresh speech comparison 35. Those lines include
repeated outputs and French translations. They are a check for other
examples, not a prevalence estimate.

We repeated the competition passage in reverse condition order. In a
copy of the generated profile we withheld the single unprotected entry
with adjacent Latin and Russian letters. The two ordinary translations
received no glossary in either run.

| Input | Mixed word initially | Mixed word on repeat |
| --- | --- | --- |
| Ordinary dialogue | 1/2 | 1/2 |
| Generated profile | 2/2 | 0/2 |
| Profile and speech | 2/2 | 0/2 |

The malformed glossary appears to reinforce an error Gemma can make
independently. All four profile repeats avoided the fragment, but the
new terms varied, and the previously clear first-to-two rule became
awkward. Even the unchanged ordinary translations varied at the same
requested seed. Keep this as a review signal. Names and technical
expressions can intentionally mix scripts. A single affected passage
does not justify deleting terms or rewriting dialogue automatically.

## Screening speech before translation

**Study 44.** Can Gemma tell which speech hints to trust before it
starts translating? We tried an extra step that sees whole subtitle
cues alongside the transcript. It can keep equivalent speech or an
alternative backed by a different cue. It must drop incomplete hints
and unresolved differences. Only selected speech goes to the ordinary
translator. No draft, glossary, target language or grading key goes
to the selector.

| Embedded dialogue from study 43 | Thinking off | Low thinking |
| --- | ---: | ---: |
| Plain | 12/12 | 12/12 |
| Profile | 12/12 | 12/12 |
| Profile and all speech | 11/12 | 12/12 |
| Profile and screened speech | 12/12 | 12/12 |
| Speech hints retained by screening | 8/12 | 7/12 |

In the English audio passage the selector kept only one of four hints
at either effort level. It dropped the contradiction about whether
someone acted and the extra building detail. All six checks on the
Japanese audio passage passed even when screening dropped two of
eight hints. This is a follow-up on a known disagreement, with the
embedded track as reference. A different dub or imperfect transcription
can explain a difference. These results measure subtitle fidelity.

### Can it also accept a useful correction?

We wrote eight new exchanges. In four, another line identifies the
intended reading. In two, neither source has stronger evidence and
we prefer to keep the subtitle. In two, both sources agree in meaning.
We repeated them in the other language with the exchanges in reverse
order, switching which source was right for the four decidable claims.
Each row below covers the same eight exchanges twice. The scores
concern the first line in each exchange.

| Method | Speech supported | Subtitle supported | Subtitle kept when unclear | Equivalent meaning |
| --- | ---: | ---: | ---: | ---: |
| Profile alone, off or low | 0/4 each | 4/4 each | 4/4 each | 4/4 each |
| All speech, off | 3/4 | 2/4 | 1/4 | 4/4 |
| All speech, low | 4/4 | 1/4 | 0/4 | 4/4 |
| Screened, off or low | 0/4 each | 4/4 each | 4/4 each | 4/4 each |

The selector rejected every disputed first line, including all four
supported corrections at each effort. For example, two broken cups and
six remaining imply eight purchased. Screening kept the subtitle's six.
Full speech with low thinking recovered every supported correction but
also accepted three wrong alternatives. A second risk showed up in a
Russian full-speech draft with thinking off. It changed whose key it
was in the following line, even though both sources agreed there.

**Recommendation.** Keep this filter experimental. Next test a method
that first derives the expected fact from the following line alone,
then checks each alternative against it. Include cases where neither
can be inferred. The key example assumes a single exchange, and other
interpretations are possible. The repeated controls are small and the
language changed with the order. They cannot estimate everyday error rates.

The first attempt at a bare list failed parsing. We switched to a JSON
object with validated cue numbers for all scored runs. All 12 selection
calls and 28 new translations finished normally after that change.
[Repeat the trial](../../docs/dialogue-benchmark.md#choosing-examples-and-screening-speech).

## Independent clues and direct comparison

**Study 45.** Gemma made better choices when it saw the following
line in full. Asking it to infer a short fact first often removed
the very detail needed to resolve a disagreement.

We hid which version came from speech, presented the two readings in
both orders and required the same choice twice. One method used only
a fact Gemma inferred before seeing either alternative. The other used
the next line directly. On ten supported claims we wanted a decision.
On four unresolved differences and two equivalent paraphrases we
wanted no preference.

| Evidence | Thinking | Correct choice | No decision on supported claims | Wrong choice | No preference when appropriate |
| --- | --- | ---: | ---: | ---: | ---: |
| Inferred fact | Off | 5/10 | 5 | 0 | 6/6 |
| Inferred fact | Low | 1/10 | 9 | 0 | 6/6 |
| Following line | Off | 8/10 | 2 | 0 | 6/6 |
| Following line | Low | 9/10 | 1 | 0 | 6/6 |

For instance, a line that placed a ringing alarm after a meal became
a statement that a meal had ended. Without the link to the alarm,
neither option had clear support. In another case Gemma inferred the
right initial quantity but then declined to apply it to the objects in
the alternatives. More thinking did not consistently help both steps.

Four of the ten supported claims came from study 44. On the six new
ones, direct comparison got four with thinking off and five with low.
In both modes it missed the starting headcount when two people resigned
and three remained. With low thinking one presentation order got it
right and the other abstained. The arithmetic assumes the original
hires were the entire group. These are intended readings of short
exchanges. Other interpretations are possible.

### Did Gemma translate the chosen reading?

We translated the eight new exchanges in two batches, four into French
and four into Russian. Three claims favored speech, three favored the
subtitle, and two lacked evidence. The score for the last two measures
our fallback preference. The speech in this experiment comes
from invented English transcripts. The profile only explains that
each exchange is separate.

| Input | Supported claims off | Supported claims low | Subtitle kept when unclear, off / low |
| --- | ---: | ---: | ---: |
| Plain | 3/6 | 3/6 | 2/2 · 2/2 |
| Profile | 3/6 | 3/6 | 2/2 · 2/2 |
| Profile and all speech | 3/6 | 3/6 | 0/2 · 0/2 |
| Profile and speech selected by inferred facts | 3/6 | 3/6 | 2/2 · 2/2 |
| Profile and speech selected by direct comparison | 3/6 | 5/6 | 2/2 · 2/2 |
| Profile with one chosen English reading | 5/6 | 5/6 | 2/2 · 2/2 |

Full speech corrected all three wrong subtitles but reversed all three
correct ones. Direct comparison selected two helpful speech hints
at both efforts. With thinking off, Gemma ignored both hints during
translation. It turned a failed test into a pass and left a three-hour
trip at two hours. Low thinking followed both. Giving the translator
one selected English reading in a temporary copy preserved both fixes
even with thinking off. This last comparison also removes all other
speech, including repeated follow-up lines. It tests the entire change.

These scores measure the disputed detail only. For example, we graded
lateness without assuming whether “coach” meant a person or a vehicle.
The two methods selected identical hints with thinking off, so those
two batches reused the same replies.

### What happened with real speech?

On the two embedded passages from study 43, direct comparison kept
two of twelve speech hints with thinking off and zero with low thinking.
The last cue in each passage had no following evidence and was excluded
automatically. That includes the known Russian disagreement. Both modes
kept 12/12 checked facts. The profile alone did as well. Three of four
runs reused those profile drafts because no hints survived.

**Keep automatic source replacement experimental.** In these controls
the next line was designed to resolve a specific disagreement. Real
dialogue rarely supplied evidence this clear in our small sample. A
useful follow-up would preserve equivalent speech and seek evidence
only for identified conflicts. Test that separately on unfamiliar
embedded passages with independently verified audio before changing
defaults. [Repeat study 45](../../docs/dialogue-benchmark.md#comparing-evidence-without-source-labels).

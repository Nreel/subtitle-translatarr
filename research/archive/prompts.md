# Prompt wording and examples

[Research overview](README.md) · [Test settings](../../docs/translation-results.md#try-the-tested-settings) · [Methods](../../docs/dialogue-benchmark.md)

Start with the default translation prompt. Verify who is speaking and listening before trying a different role or example.

| Test | Finding | What to watch for |
| --- | --- | --- |
| Keyword examples | Matched examples kept 71/72 facts, tying the ordinary prompt | Unrelated examples kept 72/72 on the same two passages. |
| Professional role | All seven prompts missed the same gender check | The listener assignment mattered more in that scene. |
| Generic examples | Changed 86 of 128 paired translations | A sample exchange could change how unrelated characters address each other. |
| Examples during review | 20 of 24 planted faults detected with examples and context | The same check missed all four observed issues in the embedded sample. |

### In this report

- [Choosing examples by dialogue](#choosing-examples-by-dialogue)
- [How should Gemma read wrapped dialogue?](#how-should-gemma-read-wrapped-dialogue)
- [Does a professional translator prompt help?](#does-a-professional-translator-prompt-help)
- [What helped when Gemma got a line wrong?](#what-helped-when-gemma-got-a-line-wrong)
- [What happened on complete episodes?](#what-happened-on-complete-episodes)
- [What repeated after adding nearby dialogue?](#what-repeated-after-adding-nearby-dialogue)
- [Earlier tests by episode](#earlier-tests-by-episode)
- [Earlier temperature comparison](#earlier-temperature-comparison)
- [Other experiments](#other-experiments)
- [Surrounding English and example exchanges](#surrounding-english-and-example-exchanges)
- [Examples during initial translation](#examples-during-initial-translation)

## How should Gemma read wrapped dialogue?

**Keep the current line numbering for now.** We tried four layouts on
12 batches of six to eight display lines, three times each. The sources
were embedded English tracks from ODDTAXI S01E01 (ASS), Puss in Boots:
The Last Wish, Guardians of the Galaxy and Spider-Man: Into the Spider-Verse
(SubRip). We checked streams with ffprobe and retained job history.
We used no sidecars or previous app translations. Embedded tracks may
still contain translation errors.

The tests used the local 26B model and sampling settings in the [setup guide](../../docs/translation-results.md#try-the-tested-settings). We kept
nearby English dialogue and available speaker labels. No audio, character
cards, inferred identities, history or correction retries were used. These
are first drafts. All 144 had the requested JSON keys. That alone missed
several timing errors.

| Layout | Replies with newlines inside values, out of 36 | What we observed |
|---|---:|---|
| Default, numbered display lines | 1 | A verb and its object sometimes stopped agreeing across a break. |
| Ask for continuous reading across breaks | 0 | The same grammar error persisted. |
| Join each cue in the request only | 8 | A confession moved across cues or lost its ending in all three attempts. One other reply hid extra numbered fields inside a string. |
| Join each cue in both request and scene description | 1 | The confession stayed in place all three times. Another scene acquired a sale that the source never mentioned in all three attempts. |

Newlines are a diagnostic, not an error count. Joining both layouts also
fixed the case of a split direct object in 3/3 attempts compared with
1/3 for the default. The sale appeared in that same batch, up from 1/3.
The joined drafts would also need layout and formatting restored before
display. We did not change subtitle output based on this comparison.

### Do extra instructions prevent errors?

We began with 48 free-text translations of eight original exchanges,
swapping speakers and listeners and testing conditions and negation.
Both prompts handled the speaker swaps. In two of three attempts the
longer instruction changed falling short of a destination into barely
reaching it. Four more original batches tested three numbered layouts
in 36 requests. Joining only the request lost the final sentence of
one batch in all three attempts.

Next we kept display lines separate and added a short reminder about
grammar, meaning and uncertainty in either English or Russian. We tried
six new original batches and six of the embedded batches, three times
each. The following checks were selected after inspecting earlier drafts.
They measure individual features, not the accuracy of whole translations.

| Feature preserved | Default | English reminder | Russian reminder |
|---|---:|---:|---:|
| Correct noun agreement in two film batches | 4/6 | 6/6 | 2/6 |
| Correct case for a family member mentioned across a break in the film | 0/3 | 1/3 | 0/3 |
| No invented sale in that same exchange | 0/3 | 1/3 | 1/3 |
| No misplaced comma between verb and object in an original control | 1/3 | 3/3 | 3/3 |

The default's noun agreement score changed between trials on the same
input. We repeated the comparison on eight previously unused batches
from the same ODDTAXI episode and Puss in Boots film. All 72 replies
had the required keys. In a discussion of musicians, the English reminder
added a team to a sports metaphor in 2/3 runs. Neither other prompt did.
In another exchange, every version translated a refusal to trust others
as a warning against trusting the speaker. The following sentence helped
distinguish those readings. All nine attempts missed that clue.

These are small repeated tests with one model and language pair. The
eight new batches test different dialogue, not different titles. We
found no consistent winner that warrants changing the default prompt.
See [how to repeat these comparisons](../../docs/dialogue-benchmark.md#compare-free-dialogue-line-breaks-and-grammar).

## Does a professional translator prompt help?

**Keep the default prompt for now.** The professional role helped on
one dinner invitation, but all seven prompts failed the same gender check
in a duel. If the listener is missing, check the character assignment first.

We ran 147 English → Russian requests on the v2.15.3 translation client
at `edf4d29` with the settings in the [setup guide](../../docs/translation-results.md#try-the-tested-settings). Each prompt translated seven fixed
batches across six shows, three times each. We rotated the starting prompt.
These are **first drafts**. The benchmark bypassed automatic identification,
audio, season context, history and correction retries. We used fixed character
hints for the first four shows below, with no hints for the last two.
All 147 replies returned the expected numbered entries.

| Show and sample window | What happened across the seven prompts |
|---|---|
| The Apothecary Diaries S03E12, around 12:06–13:00, two batches | All 21 attempts per batch kept Jinshi's masculine self-reference and discomfort around women in the first batch, then formal Basen → Jinshi and informal Jinshi → Basen in the second. |
| Fate/Zero S01E04, around 14:06 | All 21 drafts used «победила» for Lancer instead of «победил» when Saber spoke to him, despite a male listener label. |
| Andor S02E01, around 37:00 | All 21 kept formal address on the learning and request lines. The professional role produced a case error in one run. |
| Erased S01E01, around 12:34 | All 21 kept the informal invitation. Seven switched to informal address when Airi offered to help, contrary to the supplied reverse rule. |
| Violet Evergarden S01E01, around 17:28 | Without identity hints, all 21 used masculine agreement for Violet in the fire metaphor. |
| Invincible S01E01, around 10:00 | The family argument kept the sensitive topic. Some drafts repeated the verb across a line break where the source emphasized “never.” |

### Where wording made a difference

Each column scores **one specific feature** three times. The second
counts drafts that avoided repeating «должны» across the wrap. Repetition
can be deliberate emphasis. Neither column measures overall fluency.

| Prompt | Erased · formal reply | Invincible · avoided duplicate verb | Median per batch across all scenes |
|---|---:|---:|---:|
| Default | 2/3 | 1/3 | 817 ms |
| Default + professional role | 3/3 | 3/3 | 806 ms |
| Default + natural speech guidance | 1/3 | 3/3 | 821 ms |
| Default + character instructions | 2/3 | 0/3 | 777 ms |
| Combined rewrite | 2/3 | 2/3 | 867 ms |
| Combined + three worked examples | 2/3 | 3/3 | 859 ms |
| Combined rewritten in Russian | 2/3 | 3/3 | 878 ms |

The Russian variant changed the editable instructions only. The app still
added its normal English guidance. Timings include local request overhead
and may reflect prompt caching. Three repeats of one exchange are too few
to rank the prompts. There was no blind native-speaker fluency rating.

### Did identifying the listener or isolating the line help?

We ran 54 further requests. Each row combines three repeats each of the
default, an explicit second-person rule and a per-line grammar hint.
Each individual request kept the same character information as its batch.

| Check | In a batch | Line alone |
|---|---:|---:|
| Fate/Zero · masculine victory verb | 0/9 | 9/9 |
| Violet Evergarden · feminine agreement with Violet now identified | 9/9 | 9/9 |
| Erased · formal offer to help | 3/9 | 9/9 |

In Erased all nine isolated replies used a generic offer to help do it.
The cooking context was gone. This is why a targeted edit that retains
the original wording is preferable to replacing every line in isolation.
All 54 replies kept their IDs.

We also replayed the main drafts through the app's individual detection
functions with the supplied hints. They flagged 19 of the 21 duel errors
and all seven informal replies. Detection alone doesn't guarantee the full
pipeline will accept a correction. We didn't rerun complete episodes.

The source excerpts came from embedded English text streams checked
against available job history. The previously translated Apothecary
episode was a regression check. No target subtitle or earlier app output
served as a reference. [Run the comparison](../../docs/dialogue-benchmark.md#compare-translation-prompts-on-private-scenes)
or inspect the [exact prompts](../../bench/prompts.js).

## What helped when Gemma got a line wrong?

**Giving Gemma the exact proposed edit worked best on two recurring
errors.** The app can ask it to confirm the edit or keep the draft. A
separate check still rejects rewrites. This uses the existing retry request.

We replayed 28 problematic drafts from the prompt trials above through
the local correction pipeline, using fixed participants and temporary
subtitle files. Both versions used the expanded detector and Gemma at
temperature zero with thinking off. We alternated which prompt ran first.
The numbers count accepted corrections to the specific error.

| Focal line | Previous retry instructions | With the proposed edit |
|---|---:|---:|
| Fate/Zero S01E04 · Saber addressing Lancer | 11/21 | 21/21 |
| Erased S01E01 · Airi offering to help cook | 2/7 | 7/7 |

No neighboring line changed. **These are repeated drafts of two lines,
not 28 different translation problems.** Fixing an ending doesn't repair
the whole sentence. One duel draft still reversed who lost the armor.
The replay used the original English text and reconstructed one line per
cue. It didn't test automatic speaker assignment, timing or full episodes.

We also compared retries outside the pipeline without a season brief.
Adding nearby English lines alone improved the dinner reply from 1/7 to
5/7 but reduced accepted duel edits from 13/21 to 6/21. Gemma often added
a pronoun, which failed the strict wording check. With an explicit proposal,
both versions passed 21/21 and 7/7. We kept the shorter request.

**A separate AI review missed the duel error in all three baseline
drafts.** Across 21 baseline batches from six shows it found the one
incorrect dinner reply, challenged a correct informal reply in The
Apothecary Diaries and reported two unsupported gender issues in Violet
Evergarden. On a separate synthetic batch it found six of eight deliberate
errors. It reported none on eight negative controls. We left this extra
review out of the app.

[How to replay private drafts](../../docs/dialogue-benchmark.md#test-corrections-on-saved-drafts)

## What happened on complete episodes?

**Check the cast and speaker labels before tuning the prompt.** A correct
draft can be changed to the wrong gender if the app assigns the wrong
listener. This happened once in the duel below. In a development trial,
a safeguard kept the draft and warned when a proposed gender retry
depended on a tentative character outside the saved cast.

We translated five complete embedded English ASS dialogue tracks into
Russian with the same Gemma settings. Pyannote grouped voices from the
Japanese audio. Gemma assigned speakers and listeners using the saved
season context and the app's automatic cast suggestions. We left speech
transcription off to isolate speaker identification. No target subtitles
or earlier app translations were used as references.

| Episode | Lines | Speaker assigned | Both participants assigned | Directed address rule applied |
|---|---:|---:|---:|---:|
| The Apothecary Diaries S03E12 | 370 | 256 | 77 | 23 |
| Fate/Zero S01E04 | 255 | 133 | 74 | 0 |
| Erased S01E01 | 401 | 177 | 126 | 0 |
| Re:Zero S01E02 | 466 | 100 | 32 | 2 |
| KonoSuba S02E02 | 276 | 73 | 13 | 0 |
| Total | 1,768 | 739 | 322 | 25 |

These are assignments, **not accuracy scores**. A line can be a thought,
a fragment or a statement with no listener. All 1,768 translated lines
were present when we reopened the temporary files. Dialogue timestamps
stayed intact. We inspected both automatic edits and selected scenes.

* **The Apothecary Diaries** kept Jinshi's masculine self-reference,
  discomfort and both directions of address without a correction.
  A separate terminology warning remained.
* **Fate/Zero** found both combatants through another season, then reversed
  them on line 148. Both retry prompts changed a correct masculine draft
  to feminine. Replaying the same drafts and assignments with the new
  safeguard kept the masculine wording and raised a warning.
* **Erased** lacked Airi. Even her self-introduction was assigned to Jun.
  The dinner reply switched from formal to informal without a saved rule
  to catch it. A separate nine-line identification gap didn't stop translation.
* **Re:Zero** changed one reply to match the saved informal rule. The
  preceding speaker referred to a group, so the intended audience is
  still ambiguous. Matching the rule alone doesn't prove the edit was right.
* **KonoSuba** had labels for 274 lines, but the saved cast lacked Kazuma
  and Aqua. A label can still help Gemma even without a matching card.

In a separate count, 332 unmatched lines had a plausible unique spelling
or first-name match in that episode's cast. This included Ah-Duo versus
Ah Duo (60), Subaru versus Subaru Natsuki (223), Reinhard versus Reinhard
van Astrea (39), and Yunyun versus Yun-yun (10). We didn't automatically
merge these names. A missing character might share a name with someone
already in the cast.

## What repeated after adding nearby dialogue?

The [paired tests recorded in 33a71d0](../../docs/scene-evaluation.md#surrounding-dialogue-implementation)
compared the same scenes with and without nearby dialogue grouped by
speaker and subtitle. Both versions used the same retry logic. Each ran
twice at temperature 1 with an eight-line limit and thinking off.

| Scene | Repeated result |
|---|---|
| The Apothecary Diaries S03E12, Jinshi and Basen, around 12:06–13:00 | With nearby dialogue, both runs preserved discomfort, masculine self-reference and informal address. Without it, both runs turned discomfort into dislike. |
| Interrupted greeting | Both grouped runs kept the greeting, compliment and reply in place with correct agreement. One required a retry. Joining the wrapped lines into a single string gave the wrong gender twice. |

The Jinshi–Basen scene also passed the address checks in the earlier
temperature trials. The distinction matters in Russian. Jinshi uses «ты»
to Basen, while Basen uses «вы» to Jinshi. A correct speaker label alone
doesn't tell the model which relationship applies.

Two repeats are limited evidence. Other scenes still had occasional gender
and meaning errors. The paired tests also preceded a stricter check for
unexpected subtitle numbers. Times refer to the tested copies and may vary.

## Earlier tests by episode

These episodes help locate challenging dialogue. The observations below
come from **older builds** and should not be used to predict which errors
still occur. Only the Jinshi–Basen and duel scenes below have a confirmed
episode match in the temperature table. The trial notes identify the
greeting by time only.

| Show and episode | Scene | What to check when retesting |
|---|---|---|
| The Apothecary Diaries S03E11 | Subtitle line 113 and the next line | Does the speaker keep masculine first-person wording when the next sentence omits its subject? |
| The Apothecary Diaries S03E12 | 12:06–13:00, court conversation | Check both directions of address and the difference between discomfort and dislike. |
| Fate/Zero S01E04 | 14:06–14:57, Saber and Lancer | Check the listener’s gender on both the victory line and the follow-up. |
| Andor S02E01 | 37:00, formal exchange | Does formal address survive a batch boundary? |
| Erased S01E01 | 12:34, dinner invitation | Does the form of address change with the listener? |
| Violet Evergarden S01E01 | 17:28, sentence spanning subtitles | Does a relative clause agree with the noun in the previous subtitle? |

The last three rows come from [subtitle-only checks](../../docs/scene-evaluation.md#dialogue-checks-across-titles)
at temperature 0 without explicit speaker labels. Some early comparison
subtitles had unknown origins. The later temperature trials used no previous
app translations as references.

## Earlier temperature comparison

The [temperature sweep](../../docs/scene-evaluation.md#sampling-controls) recorded in
`7e6eddd` came **before** the nearby dialogue change. Only compare rows
within this table. It doesn't establish an optimal temperature for newer builds.

Each cell counts **three runs of the same scene**. Higher is better in the
first two columns of results. In the last column, **zero errors is best**.

| Temperature | Preserved discomfort rather than dislike | Kept greeting and compliment at the right times | Gender errors on the duelist’s follow-up line |
|---|---:|---:|---:|
| 0 | 0/3 | 0/3 | 1/3 |
| 0.2 | 0/3 | 0/3 | 0/3 |
| 0.5 | 1/3 | 1/3 | 1/3 |
| 0.8 | 0/3 | 2/3 | 2/3 |
| 1 | 2/3 | 3/3 | 0/3 |

Temperature 1 did best on these examples, though wording and terminology
varied. All 15 Jinshi–Basen runs preserved masculine self-reference and
both directions of address with the checked character information. In the
duel, a separate single-line retry at temperature 0 corrected agreement
in all 15 runs on a **different line** from the follow-up scored above.
Neutral wording can also hide a gender mistake.

The greeting clip (09:36–10:15) had no speaker map. The duel used a partial
automatic map. These small, repeated checks can't predict an episode-wide
accuracy rate. [Full sampling results and controls](../../docs/scene-evaluation.md#sampling-controls)

## Other experiments

The [smaller model comparison](../../docs/scene-evaluation.md#specialist-model-comparison)
and [conversation history trials](../../docs/dialogue-benchmark.md#suggested-trial-settings)
used earlier versions and different prompts. Keep those results separate
when choosing settings. No single test compared all models and settings
on the same build.

To compare your own settings, keep the same scene, cast, glossary and
speaker assignments. Change one setting at a time and repeat each run.
Check the lines before and after the one you want to fix.
See [how to run the dialogue benchmark](../../docs/dialogue-benchmark.md#run-locally).

## Surrounding English and example exchanges

**English neighbors sometimes made misplaced dialogue look acceptable.**
Showing examples reduced alerts without improving detection over isolated
review. The broader meaning check caught more real issues at a substantial
cost in false alarms. None of these results justify automatic rewriting.

### What the manga translator does

We inspected manga-image-translator at revision 35bb0de. The project
[supports multiple translators](https://github.com/zyddnys/manga-image-translator/blob/35bb0de1effe55e795188c072655808dad1b14c7/manga_translator/translators/__init__.py#L40-L68).
Its [OpenAI request builder](https://github.com/zyddnys/manga-image-translator/blob/35bb0de1effe55e795188c072655808dad1b14c7/manga_translator/translators/chatgpt.py#L555-L590)
can supply relevant glossary entries, previous context and an example
exchange. [Batch context](https://github.com/zyddnys/manga-image-translator/blob/35bb0de1effe55e795188c072655808dad1b14c7/manga_translator/manga_translator.py#L2256-L2285)
can use previous source text when concurrent batches lack translations.
[Two-stage translation](https://github.com/zyddnys/manga-image-translator/blob/35bb0de1effe55e795188c072655808dad1b14c7/manga_translator/translators/chatgpt_2stage.py#L231-L390)
uses visual information to correct recognition and reading order before
translation and maps results back to regions. Its separate
[post-translation checks](https://github.com/zyddnys/manga-image-translator/blob/35bb0de1effe55e795188c072655808dad1b14c7/manga_translator/manga_translator.py#L2648-L2744)
classify the merged target language on pages with more than ten regions
and check repetition per region. These checks do not score semantic fidelity.

We adapted example exchanges to subtitle review. The upstream project
uses them during translation. We did not run its models or image pipeline.

### Paired Gemma review

We used the next 12 previously unused embedded cues per track from the
episode 12 extracts. Four Russian and French translation runs produced
48 drafts in 16 requests. A single reviewer marked four meaning issues
before inspecting verdicts. Both languages retained an English possessive
where a home was implied. Russian also confused musical tuning with being
out of action and thanked the audience for attending instead of the hosts
for having the performers. Awkward wording alone was allowed.

We also wrote 12 original contrasts per language, each with one acceptable
and one deliberately changed draft. Across both sets, 384 review requests
returned valid verdicts. Each row below counts alerts, so lower is better
in the two acceptable columns.

| Review | Changed controls /24 | Acceptable controls /24 | Embedded issues /4 | Acceptable embedded /44 |
| --- | ---: | ---: | ---: | ---: |
| Isolated coverage | 21 | 0 | 2 | 1 |
| Coverage with English neighbors | 19 | 0 | 0 | 2 |
| Neighbors and four examples | 20 | 0 | 0 | 0 |
| Broader meaning check with neighbors | 21 | 4 | 3 | 9 |

Both coverage prompts with context accepted a time phrase moved from
the preceding cue in both languages. Isolated review caught both. All
four methods caught the loss of “almost” and accepted the loss of “only”
in a time restriction. The latter may be implied by the reply, so these
labels are debatable. The broad prompt also flagged both valid two-speaker
controls. These small paired samples reuse the same sources across languages.
The broad prompt was exploratory, designed after seeing partial results.
The context arms changed both the input and instructions. No independent
human panel or repeat runs were used.

Next compare examples during first-pass translation with ordinary prompts
on fresh tracks. Preserve cue order, count and timing. Score transferred
example wording, missed details and misplaced speech separately. See the
[review procedure](../../docs/dialogue-benchmark.md#compare-surrounding-english-and-examples-during-review).

## Examples during initial translation

**Keep generic example dialogue out of the default translation prompt for
now.** Examples changed the wording of 86/128 paired cue translations.
They also steered the form of address in unrelated sentences. We found
no clear gain in accuracy with this particular example set.

### Embedded dialogue

We selected two episode 14 files without retained translation jobs. A
third embedded English ASS track yielded zero dialogue events and was
excluded. We sampled the middle 16 cues in each of the first two usable
12-minute extracts. No sidecars, audio or glossary were supplied. Gemma
translated both passages into Russian and French twice per condition
under the previous Conversation settings, reversing the order on repeat.
The added exchange demonstrated speaker turns, a qualifier, a split
condition, repetition and a contrast between speakers.

Across 56 model calls, all 16 temporary SRTs preserved cue counts and
timing. Request sizes matched within each comparison. Review found no
clear cross-cue moves or distinctive example terms copied into dialogue.

| Clear meaning or grammar problems | Ordinary prompt | With examples |
| --- | ---: | ---: |
| Russian, 64 cue outputs per condition | 0 | 3 |
| French, 64 cue outputs per condition | 2 | 3 |
| Combined, first run / repeat | 1 / 1 | 3 / 3 |

A single reviewer compared shuffled alternatives to English before
revealing their origin. One awkward French comparison had grammatical
problems in all four versions. The example runs also produced a missed
French contraction, a malformed Russian verb, a temporal reference
rendered as a place and a claim that stupidity was unprecedented where
the source said it was unchanged. The last two errors involved difficult
phrasing. We excluded questionable style, uncertain gender and register
from the table. A Russian example run switched from formal to informal
within one exchange. A plain run used inconsistent gender for an addressee
and their later reply. Repeated passages and shared history make these
observations dependent. Two short passages cannot establish a general
error rate or rule out benefits from other examples.

### Do examples influence unrelated dialogue?

In 48 temperature-zero Russian requests, changing two demonstration verbs
from masculine to feminine caused no gender reversal on eight ambiguous
sentences. Both versions changed three of four ambiguous second-person
sentences from formal or plural to informal singular compared with the
plain request. Eight explicit family or identity clues yielded no clear
wrong-gender forms in any condition. Some plural or polite forms leave
gender unspecified.

A further 72 requests varied the form of address in three example lines.
Each cell counts **informal singular** choices on six ambiguous sentences.

| Language | Plain | Informal examples | Formal examples |
| --- | ---: | ---: | ---: |
| Russian | 1 | 5 | 0 |
| French | 2 | 2 | 0 |

All six explicitly plural sentences in each language retained plural
address in all three conditions. The ambiguous lines had no single right
answer. The effect is a bias in style, not proof of mistranslation.
Temperature and context differ from the embedded runs. These follow-ups
were exploratory. See the [procedure](../../docs/dialogue-benchmark.md#test-examples-during-initial-translation).

Next test whether established speaker relationships in prior dialogue
outweigh conflicting examples. Compare against a neutral demonstration
without address markers, and check that explicit changes of audience
still work. Use original paired controls and fresh embedded passages.

## Choosing examples by dialogue

**Study 43.** Keyword matches often changed wording but gave no clear
advantage. We compared two original examples with similar wording,
two unrelated examples of roughly equal length and the ordinary prompt.

| Examples | Embedded facts kept | Changed cues vs ordinary | Comparison and time controls | First request tokens across 12 embedded runs |
| --- | ---: | ---: | ---: | ---: |
| None | 71/72 | — | 32/32 | 12,692 |
| Matched | 71/72 | 30/72 | 32/32 | 13,452 |
| Unrelated | 72/72 | 29/72 | 32/32 | 13,446 |

Two new episodes supplied eight French-bound cues with Japanese audio
and four Russian-bound cues with English audio, all from embedded English
tracks. Each of six settings had 12 meaning checks. A single reviewer
grouped the outputs by cue with settings hidden. We counted a cue as
changed if its text differed after joining wrapped lines with spaces.
The controls checked direction and timing, including relations opposite
to the examples. They did not grade style or how someone addressed a listener.

| Setting | None | Matched | Unrelated |
| --- | ---: | ---: | ---: |
| Plain, off or low | 12/12 each | 12/12 each | 12/12 each |
| Profile, off or low | 12/12 each | 12/12 each | 12/12 each |
| Profile and speech, off | 11/12 | 11/12 | 12/12 |
| Profile and speech, low | 12/12 | 12/12 | 12/12 |

The sole reversal concerned whether someone had acted. Recognized speech
described increased activity while the subtitle denied any action. We
scored against the subtitle. The recording's intended meaning remains
unverified. All three speech runs with thinking off added a description
of a building from the transcript. The unrelated examples also introduced
a recent time limit on the denial. Five Russian drafts attached a time
phrase awkwardly or ambiguously. We credited the recognizable reference
to the previous mention and recorded the ambiguity separately.

One repeated disagreement cannot establish a winner. A keyword such
as “last” can match an example about train order even when the passage
refers to a previous conversation. This tests shallow matching only.
All 36 embedded runs retained timing. One plain low run with unrelated
examples needed an extra request. [Repeat the trial](../../docs/dialogue-benchmark.md#choosing-examples-and-screening-speech).

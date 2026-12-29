> **Exploratory archive.** These studies used different samples and app versions. See the [current report](../README.md) for controlled retests.

# Subtitle translation research

**Start with eight lines per request, thinking off, and enough context
space to keep a speaker’s sentence together.** For the Gemma setup tested
here, an 8K window handled our short audio-assisted passages as well as
128K. A larger window is useful only if the app needs the space.

[Set up Gemma](../../docs/model-setup.md) · [Try the tested settings](../../docs/translation-results.md) · [Repeat a study](../../docs/dialogue-benchmark.md)

## Findings through study 45

Keep the ordinary prompt as a starting point. [Matched examples](prompts.md#choosing-examples-by-dialogue)
changed 30 of 72 cue translations but tied the baseline on meaning.
Our [speech selection trial](thinking-and-audio.md#screening-speech-before-translation)
kept a denial that the transcript contradicted. It also discarded useful
corrections when the subtitle was wrong. Check disagreements in context
before trusting either source across a library.

See the [comparison of ten translation projects and research sources](other-projects.md)
for the ideas behind the examples trial. These reports cover development
experiments. Features and safeguards can differ from the installed release.

## What should I try first?

| What you notice | Try this | Evidence |
| --- | --- | --- |
| Sentences break apart or speech hints disappear | Check **Context budget** against the server window. At 4K, try six **History lines**. | [All 24 cues kept their speech, up from 16](context-size.md) |
| Names keep changing | Try **Conversation** and review the glossary for important terms. | [Spelling changes fell from 14 to 7 in 40 transitions](history.md) |
| A term has the wrong meaning | Check the generated context. Compare the same dialogue with and without recognized speech. | [Thinking, context and audio](thinking-and-audio.md) |
| Characters use the wrong gender or form of address | Verify the speaker, listener and relationship. Check whether the listener just changed. | [Prompt and listener tests](prompts.md) |
| A subtitle is hard to read | Check the line break first. Shortening can remove important words. | [Reading speed and line breaks](readability.md) |

## Latest comparisons

| Question | What we found | What remains uncertain |
| --- | --- | --- |
| [Can nearby dialogue settle disagreements?](thinking-and-audio.md#independent-clues-and-direct-comparison) | Low thinking chose 9/10 supported readings using the next line. One chosen input preserved 5/6 new facts at either effort. | On two embedded passages low thinking discarded every speech hint. |
| [Can Gemma screen speech before translation?](thinking-and-audio.md#screening-speech-before-translation) | Screening kept 12/12 embedded facts with thinking off and low. | The profile alone also kept all 12. |
| [Do similar examples help?](prompts.md#choosing-examples-by-dialogue) | Matched examples and the ordinary prompt both kept 71/72 facts. | Two passages and one reviewer. Unrelated examples kept 72/72. |
| [How do other projects translate subtitles?](other-projects.md) | Ten projects and research sources suggest ways to choose examples, divide sentences and check edits. | A wider review window yielded no fixes on 22 saved drafts. Other approaches need matched tests. |
| [Can Gemma fix added details and timing?](review.md#specificity-and-timing) | A separate edit fixed 11/16 planted errors and preserved 24 accepted drafts. | Thinking off produced no edits on the saved library examples. |
| [Did factual questions work on embedded dialogue?](review.md#factual-review-on-embedded-dialogue) | Direct review caught 8/8 deliberate changes. Questions caught 4/8, or 5/8 with adjacent dialogue. | Two passages. All methods accepted a narrower term in an original draft. |
| [Can Gemma check facts independently?](review.md#independent-factual-questions) | With low thinking for question writing and grouped answers, Gemma flagged 16/16 planted errors and 0/16 correct paraphrases. | Eight English facts across two languages. The automatic check skipped a real competition rule. |
| [Can review catch a changed quantity?](review.md#quantities-and-selective-review) | Direct review flagged 13/16 planted errors and kept 16/16 intact controls. It missed both reversals of who paid more. | Correct English explanations still led to wrong numbers in translation. Only one real competition cue was tested. |
| [Should Gemma think longer at the start of a scene?](thinking-and-audio.md#low-thinking-on-the-first-batch) | All six settings kept 8/8 related meanings across batches. Low thinking left a game rule unclear in three runs. | Four new embedded passages. One malformed glossary term spread to all four translations using it. |
| [Can history repeat a wrong meaning?](history.md#when-a-glossary-offers-two-translations) | Without a glossary, thinking off repeated six mistakes. Low thinking got all 24 meanings right on both mentions. | Six invented nouns in two languages. Only one real glossary offered slash alternatives. |
| [Can Gemma repair English left in a translated cue?](review.md#english-sentences-left-in-a-translation) | A retry repaired one French cue. The stricter filter caught six of eight new paraphrases. | A show title was translated incorrectly in both languages. Keep edits under review. |
| [Did the speech revision help on real tracks?](thinking-and-audio.md#comparing-speech-priority-on-real-audio) | On four fresh passages both low prompts kept 20/20 selected meanings. With thinking off the revision lost one. | Both prompts printed a glossary entry with two alternatives. Meaning checks missed that defect. |
| [Which source should Gemma trust?](thinking-and-audio.md#when-speech-and-subtitles-disagree) | On balanced disagreements, low thinking with a nearby-dialogue check preserved 27/32 intended readings. Current low thinking preserved 16/32. | Eight invented contrasts repeated across languages and source orders. The improvement did not carry over clearly to real speech. |
| [Did the listener reminder help on embedded subtitles?](thinking-and-audio.md#listener-instructions-on-embedded-dialogue) | Wording changed in 37/64 comparisons. We found no consistent improvement in address. | Four passages, including a control without direct address. The speaker and listener were not independently identified. |
| [Can Gemma use older dialogue?](history.md#how-far-back-can-gemma-use-a-clue) | Four relevant lines plus eight recent ones preserved all four distinctions. A listener reminder improved formal address from 10/14 to 14/14 drafts. | We selected the lines by hand. In a separate scene both prompts scored equally. |
| [Does a bigger window help?](context-size.md) | Identical requests produced identical translations for all 24 cues at five sizes from 4K to 128K. | The longest prompt in this comparison was 1,855 tokens. Retrieval from a nearly full window is untested. |
| [Does low thinking help across batches?](thinking-and-audio.md#longer-conversations-with-history) | Plain subtitles improved from 13 to 16 of 16 meaning checks. Context alone scored 16 both ways. Adding speech scored 14 off and 15 low. | Four passages, one reviewer. Even a full score missed errors outside the chosen checks. |
| [Can a small window keep speech?](context-size.md#3-longer-conversations-at-4k) | At 4K, six history lines and an experimental planner both preserved 37/37 speech hints, up from 19. | How much earlier dialogue can safely be dropped is still unclear. |
| [Can we fix duplicated lines safely?](rendering.md#selective-retries-for-damaged-dialogue) | A narrow rule restored 214 of 216 planted copies exactly and declined two. | No identical natural fault appeared in the 856 new cues. |

## Explore the full reports

Each report starts with a summary table. Follow the section links for
examples, counts, conditions and limitations.

| Topic | What the report covers |
| --- | --- |
| [Other projects](other-projects.md) | Source links, comparisons, a local follow-up and proposed experiments |
| [Thinking and audio](thinking-and-audio.md) | Six combinations of ordinary translation, generated profiles, recognized speech and low thinking |
| [Context size](context-size.md) | Server capacity, the app’s batch planning and the history actually sent |
| [Conversation and glossaries](history.md) | Short replies, names, wrong terms that persist, formality and listener changes |
| [Prompts and examples](prompts.md) | Translator roles, cast information, complete episodes and [ideas from manga-image-translator](prompts.md#what-the-manga-translator-does) |
| [Line breaks and reading speed](readability.md) | Joining lines, restoring breaks, shortening and checking glossary entries |
| [Second opinions and corrections](review.md) | Self-review, ownership, grammar, omissions and the risks of replacing whole passages |
| [Timing and placement](timing.md) | Words moving between timestamps and a 748-cue episode audit |
| [Questions and requests](questions.md) | Indirect questions, missing clauses and rhetorical replies |
| [Quotes and repeated dialogue](rendering.md) | Broken quotes, accidental duplication, visible response formatting and retries |

Earlier [scene and speech studies](../../docs/scene-evaluation.md) also cover
voice labels, audio-only subtitles and other models.

## How to read the numbers

A **cue** is all the text shown at a single timestamp. It can contain
several printed lines. A model call can translate several cues together.
Changing more words, producing fewer warnings or meeting a length limit
does not by itself improve meaning.

Recent trials use embedded English tracks and original test dialogue.
External subtitles can be previous app output, so we exclude them as
sources and references. Tests with planted mistakes measure whether a
method can catch that mistake. They do not measure its frequency in a
library. Repeated translations of one scene are related observations.
Compare methods within the same table. Different studies used different
material and sometimes different app versions.

The research folder contains findings and methods only. Raw media,
transcripts, request logs and library paths stay out of the reports.

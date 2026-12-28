# Subtitle translation tests with Gemma 4

**For a first trial, use eight lines per request, thinking off and temperature 1.**
If a character unexpectedly switches between «ты» and «вы», check who is
speaking and who is listening before changing temperature.

The [research overview](../research/README.md) summarizes the main
findings. Most trials used embedded English subtitles translated into
Russian or French. Some added Japanese or English speech recognized by
Qwen3-ASR-1.7B. You can try the text settings without the audio service.
The app changed between experiments, so compare settings within a study.

## Try the tested settings

In **Settings → Backends**, open your translation backend. Use the
[Gemma and PolyStrata setup guide](model-setup.md#example-with-gemma-and-polystrata)
if you haven't connected a model yet.

| Setting | Starting point |
|---|---|
| Model served by PolyStrata | `gemma-4-26b-a4b-qat-ud-q4_k_xl` |
| Context mode | Every prompt |
| Max lines per request | 8 |
| Thinking | Off |
| Translation → Advanced sampling → Temperature | 1 |
| Top P / Top K | 0.95 / 64 |

For a new Gemma 4 connection, leave **Advanced sampling** blank and
save to apply the translation values above. For an existing connection
use **Apply model preset** in the Translation tab. Set **Context budget**
to the server limit. [8K handled the short tests](../research/context-size.md).
Start with audio off. Enable it only after comparing a few scenes,
since [recognized speech can disagree with the subtitles](../research/thinking-and-audio.md#independent-clues-and-direct-comparison).

Leave **Context / glossary** unchanged while comparing translations.
It controls a separate task. These trials didn't establish the best
temperature for generating character profiles.

[Which Gemma settings should I change?](model-setup.md#which-gemma-settings-should-i-change)

## Find a test result

[All research and recommendations](../research/README.md) · [Context size](../research/context-size.md) · [Thinking, context and audio](../research/thinking-and-audio.md) · [How to repeat the tests](dialogue-benchmark.md)

### Conversation and glossaries

History helped recurring names stay consistent. Check important terms first, since a wrong translation can also persist.

- <a id="does-conversation-help-over-a-whole-episode"></a>[Does Conversation help over a whole episode?](../research/history.md#does-conversation-help-over-a-whole-episode)
- <a id="does-translated-history-help-short-answers"></a>[Does translated history help short answers?](../research/history.md#does-translated-history-help-short-answers)
- <a id="generated-glossary-and-translated-history"></a>[Generated glossary and translated history](../research/history.md#generated-glossary-and-translated-history)
- <a id="history-register-and-factual-contradictions"></a>[History, register and factual contradictions](../research/history.md#history-register-and-factual-contradictions)
- <a id="valid-paraphrases-and-misplaced-duplicates"></a>[Valid paraphrases and misplaced duplicates](../research/history.md#valid-paraphrases-and-misplaced-duplicates)
- <a id="address-during-single-line-retries"></a>[Address during single-line retries](../research/history.md#address-during-single-line-retries)

### Prompt wording and examples

Start with the default translation prompt. Verify who is speaking and listening before trying a different role or example.

- <a id="how-should-gemma-read-wrapped-dialogue"></a>[How should Gemma read wrapped dialogue?](../research/prompts.md#how-should-gemma-read-wrapped-dialogue)
- <a id="does-a-professional-translator-prompt-help"></a>[Does a professional translator prompt help?](../research/prompts.md#does-a-professional-translator-prompt-help)
- <a id="what-helped-when-gemma-got-a-line-wrong"></a>[What helped when Gemma got a line wrong?](../research/prompts.md#what-helped-when-gemma-got-a-line-wrong)
- <a id="what-happened-on-complete-episodes"></a>[What happened on complete episodes?](../research/prompts.md#what-happened-on-complete-episodes)
- <a id="what-repeated-after-adding-nearby-dialogue"></a>[What repeated after adding nearby dialogue?](../research/prompts.md#what-repeated-after-adding-nearby-dialogue)
- <a id="earlier-tests-by-episode"></a>[Earlier tests by episode](../research/prompts.md#earlier-tests-by-episode)
- <a id="earlier-temperature-comparison"></a>[Earlier temperature comparison](../research/prompts.md#earlier-temperature-comparison)
- <a id="other-experiments"></a>[Other experiments](../research/prompts.md#other-experiments)
- <a id="surrounding-english-and-example-exchanges"></a>[Surrounding English and example exchanges](../research/prompts.md#surrounding-english-and-example-exchanges)
- <a id="examples-during-initial-translation"></a>[Examples during initial translation](../research/prompts.md#examples-during-initial-translation)

### Line breaks, reading speed and shortening

Try moving a line break before asking Gemma to shorten a sentence. Check that the new break keeps a phrase together.

- <a id="joined-passages-and-self-review"></a>[Joined passages and self-review](../research/readability.md#joined-passages-and-self-review)
- <a id="joining-within-a-cue-and-validating-glossary-entries"></a>[Joining within a cue and validating glossary entries](../research/readability.md#joining-within-a-cue-and-validating-glossary-entries)
- <a id="conversation-with-joined-cues-in-russian-and-french"></a>[Conversation with joined cues in Russian and French](../research/readability.md#conversation-with-joined-cues-in-russian-and-french)
- <a id="selective-shortening-for-reading-speed"></a>[Selective shortening for reading speed](../research/readability.md#selective-shortening-for-reading-speed)
- <a id="soft-reading-targets-during-translation"></a>[Soft reading targets during translation](../research/readability.md#soft-reading-targets-during-translation)
- <a id="quality-review-of-selective-reading-targets"></a>[Quality review of selective reading targets](../research/readability.md#quality-review-of-selective-reading-targets)
- <a id="explicit-timestamps-versus-joining-before-translation"></a>[Explicit timestamps versus joining before translation](../research/readability.md#explicit-timestamps-versus-joining-before-translation)

### Second opinions and targeted corrections

Check whether a mistake is real before replacing dialogue. A correct warning can still lead to an inaccurate edit.

- <a id="targeted-retries-for-ownership-and-misplaced-dialogue"></a>[Targeted retries for ownership and misplaced dialogue](../research/review.md#targeted-retries-for-ownership-and-misplaced-dialogue)
- <a id="recovering-misplaced-dialogue-across-a-batch"></a>[Recovering misplaced dialogue across a batch](../research/review.md#recovering-misplaced-dialogue-across-a-batch)
- <a id="selective-repair-and-isolated-cue-review"></a>[Selective repair and isolated cue review](../research/review.md#selective-repair-and-isolated-cue-review)
- <a id="matching-drafts-without-showing-their-timestamps"></a>[Matching drafts without showing their timestamps](../research/review.md#matching-drafts-without-showing-their-timestamps)
- <a id="exact-omission-evidence-and-proposed-repairs"></a>[Exact omission evidence and proposed repairs](../research/review.md#exact-omission-evidence-and-proposed-repairs)
- <a id="reviewing-connected-fragments"></a>[Reviewing connected fragments](../research/review.md#reviewing-connected-fragments)
- <a id="longer-sentences-and-unreliable-history"></a>[Longer sentences and unreliable history](../research/review.md#longer-sentences-and-unreliable-history)

### Dialogue at the wrong timestamp

Correct timestamps and line counts can still hide a missing sentence. Check what both the sending and receiving cues say.

- <a id="detecting-misplaced-subtitle-text"></a>[Detecting misplaced subtitle text](../research/timing.md#detecting-misplaced-subtitle-text)
- <a id="checking-meaning-after-restoring-boundaries"></a>[Checking meaning after restoring boundaries](../research/timing.md#checking-meaning-after-restoring-boundaries)
- <a id="full-episode-timing-audit"></a>[Full episode timing audit](../research/timing.md#full-episode-timing-audit)

### Missing questions and requests

Check each request separately. A translation can still ask for a time while losing the question about when a store closes.

- <a id="preserving-the-question-and-the-final-thought"></a>[Preserving the question and the final thought](../research/questions.md#preserving-the-question-and-the-final-thought)
- <a id="questions-with-more-than-one-request"></a>[Questions with more than one request](../research/questions.md#questions-with-more-than-one-request)

### Quotation marks, repeated lines and broken output

Check the actual text after translation. A valid response can still put formatting characters or another speaker’s words on screen.

- <a id="when-a-quotation-crosses-a-line-break"></a>[When a quotation crosses a line break](../research/rendering.md#when-a-quotation-crosses-a-line-break)
- <a id="selective-retries-for-damaged-dialogue"></a>[Selective retries for damaged dialogue](../research/rendering.md#selective-retries-for-damaged-dialogue)

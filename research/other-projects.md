# How other projects translate subtitles

[Research overview](README.md) · [Local review results](review.md#specificity-and-timing)

**The most promising next test is to give Gemma a few verified examples
that match the current dialogue.** A previous translation can preserve
a mistake. An example selected for the relationship it illustrates
could help without telling Gemma how to translate a particular title.
This is a hypothesis. The sources below describe how other systems
work. We did not run those systems or send them library material.

## Subtitle and dialogue projects

| Project | What it does | What we can test locally |
| --- | --- | --- |
| [AI SubContext](https://github.com/diodiogod/AI-SubContext#optional-second-pass-translation-review) | An optional editor gets the original, the draft and up to five nearby source cues each way. It omits the context card and visual guides. Users can compare versions and revert. | Keep the first draft available. We tested the source window below. |
| [VideoLingo translation code](https://github.com/Huanshere/VideoLingo/blob/main/core/translate_lines.py) and [technical guide](https://github.com/Huanshere/VideoLingo/blob/main/docs/pages/docs/tech.en-US.md) | Produces a faithful draft and optionally revises for natural expression. Other stages handle sentence splitting, alignment and fitting subtitles to time. | Rate meaning and spoken fluency separately. Reject an elegant rewrite if it drops a condition or changes who acted. |
| [PleasantTranslate](https://github.com/zaggo/PleasantTranslate#split-translations) | Separates text from timestamps, joins sentences and redistributes the translation using original length proportions, word boundaries and preferred break points. | Compare this with a punctuation-aware split within one cue. When crossing timestamps, check when the viewer first sees each fact. |
| [LLM-Subtrans](https://github.com/machinewrapped/llm-subtrans/wiki/GUI#scenes-and-batches) | Organizes batches by scene. Users can edit summaries that inform later translations. Its [transcription notes](https://github.com/machinewrapped/llm-subtrans) warn that speaker labels can restart with each audio chunk. | Compare a short source-only scene summary with recent translated lines. Test speaker changes at audio boundaries. |
| [manga-image-translator](https://github.com/zyddnys/manga-image-translator) | Supports prior-page context and glossary input in its OpenAI translator, plus dictionaries before and after translation. Its [request builder](https://github.com/zyddnys/manga-image-translator/blob/35bb0de1effe55e795188c072655808dad1b14c7/manga_translator/translators/chatgpt.py#L555-L590) also uses examples. | Supply only relevant terms. Keep uncertain names out of automatic replacements. See our [earlier source inspection](prompts.md#what-the-manga-translator-does). |

## Translation and evaluation methods

| Source | Useful distinction | Why it matters here |
| --- | --- | --- |
| [Google Cloud adaptive translation](https://docs.cloud.google.com/translate/docs/advanced/adaptive-translation) | With a dataset, the service selects five similar reference sentences. Callers can also supply example pairs. | Compare verified matching examples with equally long unrelated examples and no examples. Use original controls and never assume sidecars are trustworthy references. |
| [DeepL context guidance](https://developers.deepl.com/docs/learning-how-tos/examples-and-guides/how-to-use-context-parameter) | Surrounding text can clarify short expressions and grammar. Instructions and surrounding dialogue serve different roles. | Compare short English context with translated history while keeping translation rules fixed. This is a prompt experiment, with no provider change. |
| [Andrew Ng’s Translation Agent](https://github.com/andrewyng/translation-agent) | Separates drafting, suggestions and revision. | Check if a specific explanation helps an editor more than a generic request to improve a line. The [quantity study](review.md#quantities-and-selective-review) found correct explanations could still lead to wrong numbers. |
| [Unbabel COMET](https://github.com/Unbabel/COMET) | XCOMET can mark error spans and assign severity as well as scoring a translation. | Require a reviewer to identify the exact words and the kind of error. Measure false accusations on correct paraphrases before considering edits. |
| [SubER paper](https://aclanthology.org/2022.iwslt-1.1/) | Evaluates subtitle wording, segmentation and timing together against a reference. | On deliberately authored timed examples, check both text and placement. Where a reliable reference is missing, report manual meaning and timing checks separately. We did not calculate SubER. |

## What happened when we tried a wider review window?

We borrowed AI SubContext’s idea of separating the editor from generated
context. We used our own Gemma prompts and a single draft per request.
This is a partial adaptation, not a benchmark of the upstream project.

| General review | Known timing errors flagged | Other timing drafts flagged | Overly narrow noun flagged | Proposed repairs with thinking off |
| --- | --- | --- | --- | --- |
| One earlier cue | 2/2 | 4/14 | 4/6 | 0 |
| Up to five earlier and five later cues | 1/2 | 5/14 | 0/6 | 0 |

The 22 drafts cover nine source cues. Repeated versions share the same
dialogue. The longer input also changed the message format. No broad
conclusion about window size follows. [Study 42](review.md#specificity-and-timing)
explains the controls and why a warning is different from a correction.

## What to try next

1. Test retrieval of verified examples on new dialogue with a different
   cast and vocabulary. Include examples where similar words express the
   opposite relationship. Score both benefit and harmful copying.
2. Ask the reviewer to quote an exact problem span before proposing a
   change. Compare with direct review and protect names, time and numbers.
3. Compare a scene summary derived from English with bilingual history
   on a later scene. Include a wrong earlier translation and a listener
   change. Check whether the error persists.

Use the same embedded passages for each comparison, with ordinary
translation, generated context and context plus recognized speech.
Run thinking off and low separately. Preserve cue timing and evaluate
the final displayed lines.

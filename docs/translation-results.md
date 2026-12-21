# English → Russian subtitle tests with Gemma 4

**For a first trial, use eight lines per request, thinking off and temperature 1.**
If a character unexpectedly switches between «ты» and «вы», check who is
speaking and who is listening before changing temperature.

These are development tests. The app changed between experiments. The
results below separate repeated observations from older tests. The full
comparison hasn't been repeated on v2.15.3.

The tests used English subtitles as the source and Russian as the target.
Some anime trials also supplied Japanese speech recognized by Qwen3-ASR-1.7B.
You can try the text settings without installing the audio service.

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

Leave **Context / glossary** unchanged while comparing translations.
It controls a separate task. These trials didn't establish the best
temperature for generating character profiles.

## What repeated after adding nearby dialogue?

The [paired tests recorded in 33a71d0](scene-evaluation.md#surrounding-dialogue-implementation)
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

The last three rows come from [subtitle-only checks](scene-evaluation.md#dialogue-checks-across-titles)
at temperature 0 without explicit speaker labels. Some early comparison
subtitles had unknown origins. The later temperature trials used no previous
app translations as references.

## Earlier temperature comparison

The [temperature sweep](scene-evaluation.md#sampling-controls) recorded in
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
accuracy rate. [Full sampling results and controls](scene-evaluation.md#sampling-controls)

## Other experiments

The [smaller model comparison](scene-evaluation.md#specialist-model-comparison)
and [conversation history trials](dialogue-benchmark.md#suggested-trial-settings)
used earlier versions and different prompts. Keep those results separate
when choosing settings. No single test compared all models and settings
on the same build.

To compare your own settings, keep the same scene, cast, glossary and
speaker assignments. Change one setting at a time and repeat each run.
Check the lines before and after the one you want to fix.
See [how to run the dialogue benchmark](dialogue-benchmark.md#run-locally).

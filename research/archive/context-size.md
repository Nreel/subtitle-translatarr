# Does a larger context window improve translation?

[Research overview](README.md) · [Thinking and speech](thinking-and-audio.md) · [How to repeat the comparison](../../docs/dialogue-benchmark.md#compare-context-size-and-actual-history)

**The biggest difference came from how the app divided the dialogue.**
On the same short prompts, Gemma produced identical translations at every
verified server size from 4K through 128K. When we changed the app’s
budget, small batches sometimes lost the connection between two lines.

| Setting | What it controls | Practical conclusion from this test |
| --- | --- | --- |
| Server context window | How many tokens the model can accommodate at once | Increasing capacity alone did not improve short requests. |
| **Context budget** | How much room the app assumes it has for instructions, history, dialogue and the answer | Use a value the server can actually provide. At 8K these passages already fit in full. |
| **History lines** in **Conversation** | How many earlier translations the app reserves room for and can reuse | Check this setting if requests shrink to single lines. At 4K, six history lines kept these cues together. |

## 1. Same requests at five server sizes

We loaded the same Gemma 4 26B A4B QAT UD-Q4_K_XL weights in an isolated
llama.cpp server and checked its reported window after every load.
We used four eight-line passages from the [speech trial](thinking-and-audio.md).
They contain 24 cues in total, with the same generated profiles, speech
and original English in every run. The request bodies matched across sizes.

| Verified tokens per server slot | Cues | Rendered cues different from 8K | Pipeline warnings |
| ---: | ---: | ---: | ---: |
| 4,096 | 24 | 0 | 0 |
| 8,192 | 24 | Reference | 0 |
| 32,768 | 24 | 0 | 0 |
| 65,536 | 24 | 0 | 0 |
| 131,072 | 24 | 0 | 0 |

All printed line breaks also matched. Prompts used 1,204–1,855 tokens,
with up to 2,048 tokens reserved for each answer. Even the largest request
fit in the smallest window. **This tests the effect of allocating space.**
It does not tell us how accurately Gemma uses evidence buried in 128K
tokens of dialogue. In normal use the app sends selected dialogue and
history. Increasing the window does not automatically send a whole episode.

## 2. Same server with different app budgets

We kept PolyStrata running with the same profile for this comparison.
We varied the app budget and history allowance while retaining the same
four passages. Each contained eight printed lines. All 24 cues had
recognized speech available. The counts below reflect what actually
reached the model.

| App budget | History lines | Planned line cap | Calls | Cues sent with speech |
| ---: | ---: | ---: | ---: | ---: |
| 4,096 | 12 | 1 | 32 | 16 / 24 |
| 4,096 | 6 | 3 | 12 | 24 / 24 |
| 4,096 | 2 | 5 | 8 | 24 / 24 |
| 4,096 | 0, diagnostic only | 6 | 8 | 24 / 24 |
| 8,192 | 12 | 8 | 4 | 24 / 24 |
| 32,768 | 12 | 8 | 4 | 24 / 24 |
| 131,072 | 12 | 8 | 4 | 24 / 24 |

The planner allows space for long history entries before seeing the actual
dialogue. At 4K with 12 lines reserved it chose a single line per request.
The client omits history for a lone line. The pipeline also withholds
speech when it cannot send the entire matching cue together. This left
all eight two-line cues without their audio evidence.

The consequences were visible. One Russian sentence began twice and
never completed the first thought. Another question broke into two
incompatible parts. A French comparison lost the meaning of “more than.”
With six history lines at 4K all three examples recovered. With two,
one French question unexpectedly changed who it referred to. The best
history length can vary with the scene and the size of the profile.

At 8K, 32K and 128K the app sent identical request bodies. Some wording
still varied on PolyStrata, even at temperature zero with a fixed seed.
Three of 24 cues differed between 8K and 32K. We cannot attribute those
differences to the budget. The native server comparison above used a
different serving engine and compared outputs only within that engine.

## 3. Actually sending more earlier dialogue

We held each final batch fixed on five other embedded tracks and supplied
the last 2, 12 or 60 previous English lines with their saved translations.
The client received a 128K allowance. We bypassed automatic scene resets
and batch planning here to isolate the content of the history. This test
used no audio or generated profile.

| Earlier lines actually sent | Prompt tokens across five requests, min–max | Cues changed from 12 lines |
| ---: | ---: | ---: |
| 2 | 447–489 | 13 / 33 |
| 12 | 633–714 | Reference |
| 60 | 1,477–1,789 | 13 / 33 |

The 60-line version improved one awkward Russian phrase. It also changed
a French form of address and left a repeated move name in English on
three cues where both shorter versions translated it. Those three cues
represent one terminology choice. Some name choices are defensible in
either language. We found no reliable reason to maximize history.

## What to try

In **Settings → Backends**, use a **Context budget** that fits one server
slot. With **Conversation** and an eight-line request limit, try 12 history
lines on an 8K or larger slot. On a 4K slot, compare six history lines
on a scene with wrapped dialogue. Check that the translated sentence
reads naturally across the break and that the next speaker still answers
the right question. The exact limits above depend on the prompt and profile.

## 3. Longer conversations at 4K

On [four new passages](thinking-and-audio.md#longer-conversations-with-history),
**all 18 two-line cues lost their speech hints** when the 4K app budget
reserved 12 full history rows. Every request contained just one line.
The client also withholds prior dialogue on single lines, so reserving
more space for history actually left every request without it.

| App budget | History setting | Calls | Calls with history | Cues with speech | Peak prompt plus answer |
| --- | --- | ---: | ---: | ---: | ---: |
| 4K | 12 lines | 55 | 0 | 19/37 | 1,710 |
| 4K | 6 lines | 25 | 19 | 37/37 | 2,061 |
| 4K | Up to 12, experimental | 11 | 7 | 37/37 | 2,335 |
| 8K | 12 lines | 9 | 5 | 37/37 | 2,694 |

We included generated context and speech with thinking switched off.
All 100 requests completed normally. All 16 files preserved cue counts
and timing with no warnings. These are live translations on a larger
server with different **app budgets**. The peak counts are actual usage.
A server may need more space to reserve the requested output limit.

### What a viewer would notice

* With 12 lines at 4K, one French challenge became two separate questions.
  A repeated hedge interrupted another sentence midway. A Russian
  comparison ended with a singular verb after a plural subject.
  Both alternatives kept those sentences together and avoided those errors.
* With six lines, the Russian sentence about someone dying to save the
  speaker attached the rescue to the killers. The experimental version
  named the rescuer clearly. It also kept the limit on propaganda's
  effectiveness, where the other three settings narrowed it to time.
* The experimental version still confused a people with a place, and
  the apparent gender of a speaker or listener changed across drafts.
  We had no independent identification for that exchange.

The [experimental planner](../../bench/history-budget.js) sizes the batch
without assuming a full history, then estimates the space needed for the
actual dialogue. In six of seven requests with earlier lines it kept all
available history. In one it kept just the most recent of 11 rows to
protect scene information and output space. This trade-off needs testing
where an older line determines a name, relationship or pronoun.

These observations came from comparing labeled drafts after the main
study. The coverage counts are direct measurements. The wording examples
are exploratory. Batch boundaries, history and speech changed together.
The [procedure](../../docs/dialogue-benchmark.md#longer-conversations-with-recognized-speech)
does not isolate the contribution of each. Try six history lines if a
4K setup is splitting dialogue. The experimental planner is only in the
benchmark.

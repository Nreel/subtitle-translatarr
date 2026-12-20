# Scene review and audio-only subtitles

**Decision for Phase 7** — Keep existing subtitle timings and speaker labels.
Leave Japanese speech optional. Neither automatic scene rewrites nor audio-only
subtitle generation passed this trial. The most useful next experiment is to
check uncertain listeners before translation.

## What was tested

Local revision 9f93bd8, The Apothecary Diaries S03E12, 12:00–13:05.
The focus was the exchange at 12:06–13:00. The 15 English ASS cues in that
exchange produce 21 translation units because some have hard line breaks.
The audio-only run also includes dialogue at the edges of the clip.
The independent reference was used for comparison only. No reference translations
were sent to the models.

Used the [Windows GPU setup](audio-analysis.md), Community-1, the
[pinned Qwen3-ASR-1.7B](inference-server.md#japanese-transcription-preview)
and Gemma 4 26B-A4B QAT UD-Q4_K_XL on PolyStrata. Translation used the
app's speaker mapping and translation pipeline, window context, eight lines,
temperature zero and a two-character brief. Both characters are male.
Jinshi addresses Basen informally and Basen replies formally.
Qwen received three Japanese name hints. This was an isolated local trial
with temporary files. No installed queue job or library sidecar was changed.

## Experiment A — Review after translation

1. Translate from English with ASS speakers and inferred listeners. Repeat
   with Japanese recognition in the existing subtitle windows.
2. Give the same model the entire exchange, cast, rules, source, draft and
   optional Japanese. Request only clear corrections to meaning, subtext,
   naturalness, gender and address. Preserve ambiguity and cue boundaries.
   Compare suggested edits without applying them.
3. Repeat with fresh drafts grouped by original cue. Include the app's actual
   speaker and listener hints. Require one replacement string per original
   part and consistent treatment of repeated terms.

| Trial | Observed result |
| --- | --- |
| English, flat review | Minor wording change. Missed the wrong formal address in Jinshi's reply. |
| English plus speech, flat review | Suggested negotiation in the question while leaving a different sense in the reply. Missed the contradiction between discomfort and dislike. |
| English, grouped review | Returned malformed edits and assigned the wrong form to the pair. |
| English plus speech, grouped review | Echoed source objects, added commentary and returned another answer. No usable correction. |

All four drafts preserved Jinshi's masculine self-reference and Basen's
formal address. Both speech-assisted drafts used the intended informal reply,
but overstated Basen's discomfort as dislike. Neither review recovered the
courtship implication consistently. The scene plays on different readings
of a term for strategy. An explicit romantic paraphrase can also erase
that ambiguity. Matching the downloaded wording alone would be a poor score.

### Why a saved address rule can be missed

In the grouped run the ASS label identified Jinshi on cue 14 (unit 19).
The listener was absent. Without a confirmed pair, the app correctly skipped
its one-to-one address check. A fresh speaker pass supplied Basen even at
temperature zero. In a separate controlled pair of English runs, setting
only that unit's listener to unknown produced formal address and setting it to Basen
produced informal address. This isolates a real failure mode in this clip. It cannot
establish what happened in an older deployed job.

Test a focused second listener check on ambiguous direct replies before
trying a general rewrite. Require local evidence and a known cast ID.
Keep unknown available for thoughts, quotations, groups and scene changes.
Measure both recovered pairs and new false assignments across more scenes.
Keep existing address validation and reject edits that change unrelated text.

## Experiment B — Create cues from audio alone

Decode the 65-second mono 16 kHz clip. Use anonymous voice intervals from
Community-1 as Qwen windows with the existing 120 ms padding. Supply no ASS
boundaries, speaker names from the track, English text or reference translation.

* Community-1 produced 27 turns in 3.6 seconds. Four consecutive windows
  around one name returned the entire vocabulary list. Three of those
  windows were shorter than 40 ms.
* Drop turns shorter than 100 ms and join adjacent turns of the same voice
  across gaps up to 800 ms when the combined span stays within six seconds.
  This produced 15 windows over the **whole clip**. The repeated vocabulary
  disappeared. These trial thresholds can also discard genuine short speech.
* Build a temporary Japanese SRT from those windows. Map speakers with the
  anonymous voice IDs and translate. A 287 ms response was assigned
  to the wrong voice. A direct reply merged with an internal thought, losing
  the distinction between dialogue and narration. Recognition errors introduced
  an unrelated reference to ninjas and obscured the explanation about pain.
  The final aside lost its meaning. Masculine agreement survived, but a
  third-person rendering obscured Basen's direct address.

Before considering this for unattended use, test speech segmentation and
word alignment separately from voice clustering. Check short replies,
overlaps, readable durations, thought transitions, names and signs across
multiple episodes. Audio alone cannot recover silent signs or ASS styling.
This single scene gives no estimate of general accuracy or full-episode cost.

## Wrapped dialogue follow-up

The same S03E12 scene was run through the translation pipeline with one
speaker and listener map held fixed. The 15 original cues produced 21 numbered
lines. Used the saved season brief, cached Japanese recognition, Gemma with
thinking off, temperature zero, eight lines per request and 12 history lines.
The old request was taken from the installed 4f4519f build.

| Input | Result on the selected exchange |
| --- | --- |
| English only | Clearer about discomfort around women. The ambiguous term became psychological games. |
| English and Japanese repeated per line | Rendered the term as playing a double game. Repeated the idea of success using both a verb and an adverb. |
| English and one Japanese transcript per wrapped cue | Avoided restarting the sentence across the wrap. Retained the redundant adverb and overstated discomfort as dislike. |

All three returned 21 lines without pipeline warnings, kept masculine
self-reference and used the intended forms of address in both directions.
The earlier three conspicuous repetitions did not reliably reproduce with
the old format either. This comparison verifies request structure and
illustrates remaining issues. It cannot establish an accuracy improvement
across episodes. Three alternate prompts and removing the independent-line
instruction did not eliminate the redundant adverb. Replacing individual
source texts with part labels made the model translate those labels. Keep
the original text on every numbered line.

A separate full two-episode queue trial retained all S03E12 dialogue lines
and timings. The verb, causal connector and final comparison did not restart
at the three reported wraps. The same ambiguous term changed sense across
batches. Review continuity and ASR errors separately from line wrapping.
See the [handoff](implementation-plan.md) for runtime and recovery checks.

## Dialogue checks across titles

These are qualitative spot checks on local Gemma. Timings identify the
English clips, not universal episode timestamps. Existing target tracks
were for human comparison only. Some were sidecars of unknown provenance.
Use context from the corresponding season when available. No new character
details, reference translations or rules were supplied. The four additional
titles used subtitles alone with no explicit speaker labels. Each clip used
12 cues, eight lines per batch and temperature zero. Both System and Window
were tried during development. The last comparison used System.

| Scene | Finding |
| --- | --- |
| Andor S02E01, 37:00 | A formal exchange switched to informal at a request boundary. Keeping cues intact moved the error. The recent form reminder kept formal address through the last request. |
| Erased S01E01, 12:34 | A change of addressee at a dinner invitation still confused formality. An earlier hospital clip also had uncertain gender. More identities are needed. |
| Fate/Zero S01E04, 14:06 | The duel included gender reversals. The saved season cast did not include Saber or Lancer. Do not assign the closest cast entry to fill that gap. |
| Violet Evergarden S01E01, 17:28 | A relative clause in a new timed cue had the wrong grammatical gender. Moving the preceding cue corrected agreement. A reminder helped preserve informal address. The reference itself varied. |

The Apothecary Diaries S03E11 line 113 has an explicit male speaker and
first-person English. A controlled regression test injects the wrong
past-tense form because live replays did not always reproduce that error.
A separate risk appeared on the following line. The transcript omits the
subject and the previous thought concerns a third person. Even a known
listener ID did not always prevent a perspective change. Listener names and
a prompt reminder help convey the distinction. Results varied on repeated
runs. S03E12 repeated-term checks compared the same mapping with and without
the reminder. Consistency improved in some runs, with no guarantee that the
first term captured the intended romantic subtext.

These tests do not establish an overall accuracy rate. Do not infer speaker
identity, gender or a relationship from formality alone. Check titles with
missing cast members and new scenes before broadening automatic corrections.

## Plain dialogue versus numbered lines

Short S03E11 and S03E12 trials used English subtitles only, the same
Gemma profile at temperature zero, the season brief and one speaker map per
trial. Compared the normal eight-line System batches, one JSON request
with one entry per timed cue, whole cues in plain text with speaker labels,
and one continuous paragraph. Joined the printed lines of each cue before
the last three trials. Plain text used a simpler instruction. Both the
batch size and prompt changed, so these are exploratory comparisons.

* S03E11 had 18 printed lines across 13 cues. Plain labelled dialogue
  returned 13 lines, addressed the right person in the interrupted response
  and phrased the dance invitation naturally. Whole-cue JSON kept all 13
  but added a third-person reference and sounded awkward in the invitation.
* S03E12 had 21 lines across 15 cues. Whole-cue JSON kept 15 entries.
  The plain variants were smoother in places but still had stiff phrasing,
  missed nuances and introduced dialogue dashes on internal thoughts.
  The single paragraph lost turn boundaries in both scenes.
* Keep the current default. Next compare whole cues and display fragments
  at the same batch size with identical cast hints. Keep stable cue IDs,
  separate speakers and timing. Validate returned line counts and styling
  before considering any reflow. Include unlabelled and overlapping turns.

## Controlled cue comparison

Six excerpts, two runs per format, with cached Japanese speech as an
additional input condition for the two Apothecary scenes. Used the same
Gemma profile, temperature zero, top-p 0.95, top-k 64, reasoning off and a
single speaker and listener map per excerpt. [Method](dialogue-benchmark.md#complete-cues-with-stable-ids).
The first exploratory pass omitted the response schema and was discarded.
With the schema, all 126 translation requests returned ordered IDs.

Checked the last 200 jobs by path and confirmed all six embedded English
streams with ffprobe. No input matched a saved job output. S03E12 had
14 completed translations and serves only as a regression case. No prior
translation was found for the other five in retained history. No translated
sidecar or reference track was used. These are familiar clips, not an unseen
test set. Earlier history may have expired.

| Scene | Eligible joins per run | Observation |
| --- | ---: | --- |
| Apothecary S03E11 | 4 | All formats retained the speaker's gender and second person in the interrupted reply. Joining kept more of the question about who told whom in one exchange. |
| Apothecary S03E12 | 5 | The final aligned results kept both address directions and masculine self-reference. Speech sometimes turned discomfort into dislike. The courtship metaphor remained unreliable. |
| Andor | 2 | Joining clarified a smear campaign in one exchange. Address consistency still needs dialogue context across batches. |
| Erased | 0 | The invitation still changed register. Only the presentation of the input differed for plain dialogue. |
| Fate/Zero | 1 | The duel still reversed gender. Most turns had no cast match. |
| Violet Evergarden | 1 | Joining improved the opening time phrase. The speaker change remained ambiguous. |

For each whole-cue format, 44 joined translations needed two display lines.
The conservative 42-character limit per line and word-boundary check rejected
12 JSON and 10 labelled drafts, concentrated in S03E12 and Fate/Zero.
The aligned results include those fallbacks. The limit is experimental.
A valid split can still break a phrase awkwardly. These are manual spot checks,
not an accuracy estimate. Keep current defaults. Next test a complete cue as
read-only context while requesting the original line IDs, and evaluate cast
coverage separately from translation format.

## Read-only dialogue and cast controls

Used the six embedded clips above and two fresh 12-cue excerpts starting
120 seconds later in Andor and Violet Evergarden. Rechecked retained job
paths and excluded prior app outputs. S03E12 remained a regression case.
Used the same model settings, repeated each condition twice and froze one
map per comparison. The two Apothecary scenes also ran with cached speech.
The scored set includes a separate manually labelled duel control and the
complete repeat of S03E12 because the first output capture was truncated.
All 112 batch replies in this set kept the expected IDs. No reflow or
alignment fallback. This measures draft structure, not translation accuracy.

* Complete dialogue helped some wrapped questions. It did not consistently
  improve register or gender. Erased and the fresh Violet excerpt had no
  eligible joins, so they only check baseline variation. In S03E12 speech
  plus read-only dialogue still turned discomfort into dislike in both runs.
* In the Fate/Zero duel, the saved cast lacked both combatants. Supplying
  their identities, genders and directed turns manually fixed one reversal.
  Another persisted when a female speaker told a male listener that removing
  her armor did not mean he had won. The original map lacked that pair.
* In separate probes with the supplied pair, both standard eight-line
  requests assigned the win verb the wrong gender. Explicit pronoun hints
  also failed twice. With just that line, the same brief, supplied pair and
  standard prompt produced the correct gender twice. This is one diagnostic
  case. The isolated request loses nearby context and should be tested on
  ambiguous dialogue before any automatic retry is enabled.

## Isolated listener retries

Used the [isolated comparison procedure](dialogue-benchmark.md#isolated-agreement-retries)
with the same local 26B profile, System context, eight lines, temperature
zero and reasoning off. Verified embedded English tracks with ffprobe and
checked the last 200 jobs by file and output path. No selected input matched
an output. No translated track was used as a reference. History is bounded.
The previously translated S03E12 was a regression check only.

* With the manually supplied duel pair, both batch drafts reversed the
  listener's gender. Two fresh single-line translations fixed it but changed
  the phrasing. Two constrained retries fixed both linked actions and kept
  the wording. These are repeats of one failure, not independent examples.
* A pipeline run with the saved cast still missed the duel pair. With the
  normalized, augmented cast and fixed turns, the same scene triggered one
  retry. Both inflections changed together. The reverse turn was also
  correct. Discarded an earlier control whose unnormalized profile caused
  the speaker map to be ignored.
* New 12-cue samples from Andor S02E01 (30:26), Erased S01E01 (06:00)
  and Violet Evergarden S01E01 (10:54) had 44 display lines and **zero**
  mapped speaker-listener pairs. No listener correction fired. These are
  abstention checks only. Investigate mapping and cast coverage next.
* S03E12 retained masculine self-reference and both directions of address
  in 21 lines with text alone and again with cached speech. Speech still
  overstated discomfort as dislike. No agreement retry was necessary.
* On six synthetic injected errors alternating listener genders, the old
  correction instruction returned four exact edits. Two replies changed
  unrelated wording. A shorter reminder produced five exact edits. Explicit
  subject verification and word-position preservation produced six.
  Keep the exact acceptance check. Do not accept an unrestricted rewrite.

This checks response behavior on selected conflicts. It does not measure
natural error frequency or general translation quality. An incorrect listener
can still lead to a plausible but incorrect edit.

## Episode cast and dialogue mapping

Phase 2 followed the [identity protocol](dialogue-benchmark.md#episode-identity-checks).
The retained 200 jobs and 100 events are a limited history. Verified embedded
English inputs with ffprobe, used no translated files as references, and
kept S03E12 as regression only because it has prior generated sidecars.
One preliminary title pattern matched a second franchise entry. Excluded it
from evaluation, verified its embedded track and empty retained history
separately and restricted the reruns to specific file IDs. Isolated Node
processes loaded working modules on Ubuntu, with the existing Gemma 26B
profile at temperature zero, reasoning off, eight-line System translation
and no queue or library writes. The live runs tested mapping and selected
translations. Provider response handling and queued handoff used fixtures.

### What failed and what helped

* The generated season contained nine people. A different season contained
  both combatants under longer names with their titles in the role field.
  The existing provider summary stored a count of 16, so the original
  upstream identities cannot be reconstructed from that count. The profile
  prompt deliberately limits output to relevant characters in sampled
  subtitles. The normalized cards also discard provider aliases.
* A second title had no profile. Promoting a repeated bracketed name
  exposed a failure mode. The mapper assigned that one person to unrelated
  dialogue, including the first three lines in a different clip. Rejected
  automatic enrollment from bracket frequency. Brackets can match known
  people. Do not infer gender from a label, actor or pitch.
* Additional prose about incomplete casts still produced unsupported
  answers. Ordinary arrays sometimes returned a row per turn instead of
  per line. Asking for an ownership summary produced empty evidence lists.
  A direct reminder about possessives sometimes changed the speaker but
  lost listeners. Late episode line numbers, short clips and complete
  windows gave different results. The two-person experiment uses local
  keys and restores original indices. Gemma used both tuples and objects.
  Reject duplicates and require same-scene evidence even for object replies.
* A preliminary full duel run still reversed the focal pair. A later run
  identified both people and Phase 1 corrected two linked verbs. One
  ordinary window then assigned a call to its own addressee. The final
  guard rejects that contradiction in both mapping formats. Nearby
  unlabelled turns can still be wrong.

### Checks by scene

* Duel, episode 4 at 14:06, embedded dialogue stream 4. With the saved
  season alone, neither combatant was selectable. The last whole-episode
  map contained 20 nonempty rows over 255 display units. Rebased the map
  to the same 13 units for translation. Of the 12 previously annotated
  turns, seven matched the intended pair, two were reversed (the adjacent
  spear and armor descriptions) and three had no pair. The opening unit
  remains unscored. These are manual dialogue judgments, not verified audio
  labels. The 13-unit map run alone had five correct pairs, one reversed
  pair and six incomplete turns on the same 12. A 6.59-second action gap
  splits the scene. Later calls outside the cut supply additional evidence
  in a full run. The second scene at 18:00 produced no pair.
* The full-map translation got the focal past action right after one
  individual retry. It still used the wrong gender on the later decision
  despite correct IDs, and the line about striking first was awkward.
  An earlier run got the decision right. Do not extrapolate from one run
  even with temperature zero. Test both mapping and translation variance.
* Additional isolated windows used the first 12 cues at 30:26 and 15:30
  in the live-action SDH track, 06:00 and 15:30 in the time-travel story,
  10:54 and 15:30 in the delivery story. These included new material.
  The comparison before final partial-pair and reversal guards found no
  complete pairs across those six windows. Two calls retained the correct
  delivery protagonist as listener. Earlier runs forced an unsupported
  second cast member across long exchanges. Some valid turns are now
  lost too. No independently scored speaker accuracy for those clips.
* S03E12 at 12:06–13:00, 15 cues and 21 units. Checked text and cached
  Japanese evidence both without voices and with 13 aligned voice cues.
  The final two runs preserved masculine self-reference and both address
  directions. Speech still changed discomfort to dislike. No full-episode
  translation, new ASR, or user-facing replacement was performed.

### Voice identity across episodes

Compared the existing cached timelines with ASS labels in two consecutive
episodes. Cluster 02 had four Jinshi labels and one other in episode 11,
then 21 Basen and four Jinshi in episode 12. Cluster 03 in episode 12 had
61 Jinshi labels and one Basen. Even within a file the clusters are mixed.
These counts compare timed overlaps, not verified speaker samples.

The [upstream diarization pipeline](https://github.com/pyannote/pyannote-audio/blob/develop/src/pyannote/audio/pipelines/speaker_diarization.py)
can expose cluster embeddings. Our service and cache carry no embeddings.
Do not persist numeric IDs or silently enroll predicted names. An opt-in
experiment would need a fixed model revision, same show and audio edition,
independently confirmed clean anchors, separate held-out episodes, a minimum
score and margin over competing voices, rejection of ambiguous samples,
deletion controls and an explicit false-match assessment. No embedding
comparison or persistent voice store was implemented.

## Specialist model comparison

Tested the [subtitle E4B GGUF](https://huggingface.co/17slever17/translate-gemma-4-sub-e4b-GGUF/tree/10d94e65ab684c0a6d22f3417604b6a7999aff3d)
against the existing 26B QAT profile on the same GPU. The
[author's evaluation](https://huggingface.co/17slever17/translate-gemma-4-sub-e4b)
includes smaller baselines, with no direct comparison to this 26B setup.
Use the [private replay procedure](dialogue-benchmark.md#native-specialist-replay).
This was a small manual diagnostic, not a blinded or statistically
representative preference study.

### Inputs and controls

Checked the queue, inference activity, 200 retained jobs, 100 events and
actual embedded stream metadata. Only embedded source dialogue was used.
The regression file had earlier translated sidecars, excluded throughout.
No retained translation jobs matched the three other files. Finite history
cannot establish provenance by itself. No reference translations, prior
application outputs or recognition transcripts went into either prompt.

| Scene | Cues / units | Mapping and evidence |
| --- | --- | --- |
| A · S03E12 conversation | 15 / 21 | Cached voices on 13 cues. Both directions of address recovered. |
| B · duel | 12 / 13 | Full 255-unit mapping. Of 12 annotated units, 9 correct pairs, 2 missing, 1 reversed this run. |
| C · family visit, new excerpt | 5 / 6 | A parent and child exchange jokes. Last two turns reversed by the mapper. |
| D · reunion, new excerpt | 6 / 6 | No assignments from the short clip. Tests agreement and a military rank. |

Ran each scene twice per identity condition. Automatic maps were generated
once by 26B and held fixed. The controls used manually assigned speakers
and listeners from scene context, leaving uncertain opening lines unassigned
and thoughts without listeners. These are human interpretations, not studio
annotations. Only the duel used a full episode map. The other scenes used
local windows. Repeats measure variation, not independent evidence.

The app used system context, up to eight units, the saved brief and normal
checks including isolated retries. E4B received complete cues, local name,
gender and directional rules where available, neutral style and up to
12 preceding source and self-translated cues. It had no full cast brief or
future text. No saved glossary terms matched these extracts. Both used
temperature zero. This compares practical workflows. The separate single
cue control removes history, future text and the brief from both.

### Observations

* Both workflows passed the three regression checks in all four core runs
  per model (self agreement and both directions of address). Both still
  leaned toward the literal reading of the courtship discussion. The smaller
  model sometimes intensified mild aversion into hatred. Name inflection
  varied on the larger model. Neither resolved all nuance.
* In every duel batch the larger model initially used the wrong listener
  agreement on the victory line. The existing isolated retry repaired all
  four drafts. E4B got that cue right immediately and used a valid neutral
  construction on the later decision. Neutral wording is no evidence of
  correct gender identification. E4B misspelled a combatant's name, rendered
  a realization as a conclusion and sometimes made the armor comparison
  unclear. The larger model's final comparison was cumbersome too.
* In the family scene E4B chose a drinking vessel for a slang reference to
  someone's face, lost the distinction between a sole and an additional
  reason for visiting in some variants, and missed female listener agreement
  twice even with checked identities. The 26B workflow retained the joke and
  agreement despite the poor automatic map.
* In the reunion, the smaller model rendered a rank as a medical occupation
  or generic leader. The next cue identified the rank, which the batched
  model could already see. The template's default thinking marker also
  coincided with the wrong agreement and an untranslated name. Turning it
  off fixed those two symptoms but left the rank error.
* With thinking disabled, across eight focal agreement checks per condition
  (A self, B exposure/victory/decision, C visit/travel/final reply, D injury),
  26B final outputs had zero clear conflicts and E4B had two, in both
  automatic and checked runs, repeated twice. Count only explicit conflicts.
  No whole cues were dropped in the 152 cue outputs per core workflow.
  One checked E4B variant lost a hesitation. Cue counts do not measure
  missing qualifiers, mistranslations or overstatement.
* Stronger rules explicitly linked second person to listener gender and
  pinned two names in the duel and one in the reunion. One additional
  four-scene pass per condition fixed both family conflicts with checked
  identities, only one with automatic identities. It improved the duel
  spelling. The rank and joke still failed. Repeated checked B–D trials
  agreed. This was a combined intervention, not an isolated spelling test.
* With no history, 11 checked cues repeated twice took 2.82 seconds on
  E4B and 6.78 seconds on 26B in total, excluding model loading. Both
  recognized the slang in isolation. E4B now gave two female listeners
  masculine wording in both repeats (exposure and injury), and still missed
  the rank. The larger model used polite neutral wording for injury.
  Removing history globally trades one failure for another.

### Resource measurements

| Workflow | Automatic first / repeat | Checked first / repeat | Peak device use |
| --- | --- | --- | --- |
| PolyStrata 26B | 8.55 / 6.33 s | 7.26 / 6.26 s | 13,379 MiB |
| E4B template default | 5.37 / 4.78 s | 4.86 / 4.76 s | 6,598 MiB |
| E4B thinking off | 5.07 / 4.66 s | 4.79 / 4.70 s | 6,744 MiB |

Times sum translation work over 38 cues, excluding speaker mapping. Each
repeat immediately followed its scene. App timing includes pipeline and
scratch output overhead over LAN, specialist timing sums loopback requests.
Peak values are whole-device samples every 200 ms, including desktop use
and mapping for the larger model. Standby was about 2,960 MiB. Model-only
allocations cannot be inferred exactly. The larger profile reserves a much
longer context and uses a draft model. E4B used 1,344 tokens with 43/43
layers on GPU. The longest measured core prompt was 459 tokens.

E4B process launch to healthy took 3.13–3.77 seconds. The first main cue
took another 0.23–0.37 seconds. The larger model started resident. Reload
from standby took 8.50–10.35 seconds across four restorations. These are
warm filesystem measurements, not a reboot. The runtimes, cache states,
output formats and context budgets differ. Do not extrapolate to full
episodes, identical-engine throughput or concurrent operation.

### Decision

Keep 26B and its constrained retries. E4B offers a smaller standalone
option for experiments. Its speed advantage on short clips does not repay
switching for isolated corrections. Disagreement would flag correct outputs
as well as real problems. The native task generates text and supplies no
calibrated verdict. No automatic replacement, voting, verification stage
or production integration is recommended from these results.

## Continuous audio context

**Decision** Keep episode notes experimental. Full-track recognition worked.
The pilot did not isolate a quality advantage over existing speech caches.

On v2.14.1, checked the 200 retained jobs, 100 events and embedded stream
origins. The first title had prior sidecar jobs and served as regression
material only. The second had no matching retained translation. Used original
embedded dialogue and Japanese audio, no app outputs or reference text.
Transcribed two complete tracks with Qwen3-ASR-1.7B on the GPU, without
subtitle boundaries. Each returned 55 nonempty intervals. A nonempty
interval can contain a song or recognition noise. From audio extraction
through model recovery the runs took approximately 212 and 189 seconds
for 1,415 and 1,429 seconds of audio, excluding duration measurement.

Translated four excerpts, not two complete episodes. The Apothecary Diaries
S03E12 at 726–781 and 1016–1099 seconds used cached voice timings and
per-cue speech. Fate/Zero S01E04 at 846–897 (first 12 events within the
range, 11 units) and 397–459 used subtitles without cached speech or voices.
The first scene per title was a regression, the second an additional probe.
Compared within each scene. Gemma 4 26B, system mode, temperature zero,
eight lines, reasoning off. Kept automatic maps fixed except in separate
remapping tests. Also tested checked identities in both regression clips.
Across 39 scene translations including repeats, 792 of 792 numbered units
returned without pipeline warnings. Only 75 distinct units were evaluated.

* A loose JSON request merged both scenes. Strict structured output fixed
  the shape. Asking for time ranges alone still placed unrelated events
  in the wrong scene. Repeating overlapping speech next to each request
  helped localize the topic but reversed whose strength was hard to control.
  Overviews invented episode numbers and even named the wrong series.
* Adding labelled source dialogue to full speech correctly attributed
  Basen's difficulty. With one fixed note and automatic identities, all
  three translations rendered discomfort instead of dislike. Three no-note
  controls overstated it. Reversed replay order on the last pair.
  Checked identities with that note still overstated it. Cached cue speech
  plus labelled dialogue yielded the same improvement in one automatic
  trial and the same failure with checked identities. The combined notes
  cost about 2.5 and 3.2 seconds per title. These timings exclude ASR.
* Jinshi's masculine self-reference and informal reply survived throughout.
  In the flashback, one of the three combined runs expanded earlier wording
  across an extra ID and lost an emphatic objection. The other two kept it.
  The missing role in the season cast remained a problem.
* With the original duel map, the targeted retry corrected the listener
  agreement. Remapping with audio notes removed the listener and the error
  survived. In the observer scene the combined note speculated beyond the
  requested interval and translation changed the rendering of a class name.
  Do not promote temporary notes to cast facts, glossary or address rules.

See [replay](dialogue-benchmark.md#full-audio-as-episode-context). These are
qualitative observations on selected scenes. A fixed note replay does not
measure the likelihood of generating the right note on another episode.

## Scene evidence and temperature

Follow-up to 9538d10 using the same model and two embedded sources. Rechecked
retained history, streams, queue and model. Reused private speech results.
No past translations as references. Isolated clips only. See the
[replay procedure](dialogue-benchmark.md#scene-evidence-controls).

### Scene controls

Five scenes, two passes in opposite order. In addition to the Jinshi
exchange, flashback and duel, sampled a political monologue at 285–318 s
and a greeting interrupted by a third party at 576–615 s. Fixed each
automatic map across arms. Some scenes lacked reliable labels. Regenerated
notes for each pass at zero temperature. No changes to speaker mapping.

* Compared no note, labelled source dialogue notes, the same with overlapping
  audio windows and the same with the full transcript. All ten full-track
  requests returned empty notes under this prompt. Count as fallbacks, not
  evidence for or against full speech. Shorter inputs produced notes, but
  one confused who made a promise and another described transcript quality.
  Even a correct note about discomfort failed to prevent stronger wording.
* Follow-up on the two court scenes compared complete source dialogue,
  the same dialogue paired with cached speech per cue, and a one-sentence
  distinction generated from the pairs. Both direct variants preserved
  discomfort in both runs each. Both generated distinctions were correct,
  yet neither corrected the translation. The next cue still sounded awkward.
  Dialogue alone here means the extra context. Translation retained speech.
* Replayed the duel with its fixed automatic map and the greeting with
  an empty map. Compared baseline, direct dialogue and dialogue grouped
  by original display lines. Both direct variants kept greeting, compliment
  and response in place twice. Baseline shifted the greeting and combined
  clauses later. The duel still showed inconsistent first-person agreement.
  No proof of a general benefit. Earlier whole-cue regressions still stand.

### Sampling controls

No generated notes. System mode, reasoning off, eight lines, top-p 0.95,
top-k 64. Three passes per temperature and scene, forward, reverse and
mixed order. Verified serialized first request sampling and identical
first message hashes within each scene. Later prompts can differ with
continuity and retries. Excluded preliminary court runs that mistakenly
used the duel map. Reran with explicit checks for speaker, listener and
directional rule. The greeting used no map. The duel used the same partial
automatic map as in the first experiment.

| Temperature | Discomfort preserved / 3 | Greeting and compliment at correct IDs / 3 | Wrong masculine address to female duelist on follow-up / 3 |
| --- | --- | --- | --- |
| 0 | 0 | 0 | 1 |
| 0.2 | 0 | 0 | 0 |
| 0.5 | 1 | 1 | 1 |
| 0.8 | 0 | 2 | 2 |
| 1 | 2 | 3 | 0 |

Counted trouble getting along as different from discomfort. Neutral
wording can avoid a visible agreement error. All 15 court trials kept
masculine self-reference and both address directions. The duel's separate
listener correction used temperature zero and returned correct agreement
in all 15. No temperature fixed the first-strike wording reliably. The nine
misaligned greeting runs also warned about a glossary term on a shifted
line. Higher sampling varied terminology and register. These three checks
are not overall translation scores.

At 0.2 tried caps of 4, 6, 10 and 12 twice in reverse order on the court
exchange and greeting. Actual batches can be smaller to keep cues together.
Discomfort was preserved 2/2, 2/2, 1/2 and 2/2 respectively. In the
greeting, four dropped a compliment, six dropped a reply, ten lost a
question, and twelve combined turns. One twelve-line run leaked a numbered
JSON field into subtitle text. All returned the expected number of IDs.
Prioritize a synthetic regression for leaked fields and shifted meaning.

Total across the four experiments was 125 accepted scene runs and 2,023
returned units including repetitions. Keep saved settings unchanged.
Prefer testing direct, bounded neighbouring dialogue with stable cue IDs
over adding a summary pass. Separate cue retention from fluency scoring.

## Surrounding dialogue implementation

Based on 7e6eddd. Rechecked the idle services, retained history and original
embedded tracks. Used an isolated Ubuntu process with local modules and
temporary output. Kept the saved model, temperature 1, eight-line cap and
reasoning off. No existing sidecar was an input. Each scene ran twice per
condition. The control disabled the extra block but shared retry logic.
These are selected observations from short scenes, not an accuracy estimate.

* Joining wrapped text into one string preserved a greeting but both trials
  assigned the wrong gender to its addressee. Retained display lines as an
  array per cue instead. Both grouped replays kept the greeting, compliment
  and reply at the expected positions without this error. One used a retry.
* In the court regression, both grouped trials preserved discomfort instead
  of dislike, masculine self-reference and informal address. Both controls
  overstated dislike. The flashback retained the objection, but one grouped
  replay changed gender between adjacent references to the same friend.
* The first duel retained the corrected listener agreement. First-strike
  wording remained ambiguous and a later line still had a gender error.
  In a new dance scene at 477–500 s, one grouped trial preserved the question
  about motive where both controls asked about identity instead.
* A new duel exchange at 1215–1260 s had no labels or wrapped cues. The
  client correctly omitted the block and the comparison prompts matched.
  The final retort reversed who strikes first. A separate forced-context
  probe also reversed it twice. Avoid adding repeated text to every request.

Early comparisons preceded additional rejection of out-of-range keys.
The live probes used temporary clips, so episode boundaries and nearby
material in an actual job may change the prompts. Test longer sequences
before inferring aggregate quality or changing sampling.

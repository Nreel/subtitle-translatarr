# Translation pipeline

This page covers how a media file becomes a translated subtitle sidecar: track probing and
selection, context/glossary, batching, backend requests, retries, live progress, and output.

## What happens to one translation

This describes the shipping app at [fe1cb3c](https://github.com/Nreel/subtitle-translatarr/tree/fe1cb3c).
The [controlled comparisons](../research/README.md) also test experimental methods.

1. **Wait for work and a model.** The media server keeps the queue on disk.
   Imports can accumulate while your PC is off. When a backend is available,
   one worker processes jobs in order, with any required season context first.
   A backend outage returns work to the queue. [Queue behavior](queue-and-backends.md)
2. **Choose the source.** A manual track choice wins. Otherwise the language
   profile and track preference select an eligible text track. Everyday use can
   include external subtitles. The research sample deliberately excludes them.
   The app can check the source language. It keeps timing and display lines
   separate and skips unsupported drawings and effects.
3. **Prepare clues.** A saved title or season brief can include the cast,
   relationships, glossary and terms to preserve. Optional speaker identification
   uses text. Voice matching and speech recognition require the companion.
   A transcript can disagree with the subtitle. Neither is a verified answer.
4. **Translate numbered lines.** A cue is one timed subtitle. A two-line cue
   usually uses two of the eight lines in the starting Gemma configuration.
   The app estimates available space before sending a batch. **Every prompt**
   supplies the brief without prior translation pairs. **Conversation** adds
   recent accepted pairs, subject to history length and scene resets.
   **No context** removes the brief and pairs. Nearby source dialogue and
   optional speech are separate inputs. See [modes](#6-context-modes).
5. **Check the reply.** The app checks numbering, missing text, copied input,
   suspicious repetition and some shifts across timestamps. It can retry and
   split a bad batch. A valid reply can still reverse a comparison or omit
   a condition. [Reply checks](#8-backend-client-behavior)
6. **Check known terms and people.** With context enabled, missing terms
   can prompt a targeted correction. Only affected lines that improve coverage
   without losing other required terms in the cue can change. Narrow checks
   cover some forms of address and gender agreement when the evidence permits.
   Unresolved cases can keep the draft and produce a warning in **Queue → History**.
   [Correction rules](#9-glossary-validation-and-retry)
7. **Save a new subtitle.** The app restores the output format and timestamps
   and writes a separate file without replacing an existing target.
   **Check existing target-language subtitles** samples the language of an
   existing track. It does not compare every line with the source.

There is no routine second translation, independent meaning score or general
editor pass. For example, a fluent translation that changes “at least six”
to “more than six” can pass the built-in checks. Review numbers, ownership
and important plot details against the original before trusting an output.

## 1. Title/file/track discovery

Titles and files arrive from Arr webhooks or Sonarr/Radarr API sync. Files are stored with
mapped container paths. Track probing (`src/core/tracks.js`, `src/core/ffmpeg.js`):

- Runs `ffprobe` to list embedded subtitle streams; classifies text formats
  (`srt`, `ass`, `ssa`, `vtt`) as translatable `embedded` tracks; image/bitmap subtitles
  are marked `image` and unsupported (no OCR); other codecs are `unsupported`.
- Scans sibling sidecar files (`.srt`, `.ass`, `.ssa`, `.vtt`) sharing the video base name;
  sidecar language token is parsed with extended language mappings.
- ASS dialogue detection inspects styles/events when `inspectDialogue` is enabled (full
  rescan); fast bulk/Bazarr scans skip dialogue extraction to avoid blocking webhooks.
- Optional track preview extracts only enough cues (or time/byte budget) for the UI.

Explicit Chinese script tags and CHS/CHT labels remain distinct when matching
the source priority list. A generic content guess for the same language does
not override the script tag. Unknown regions do not imply Simplified Chinese.
The broad Chinese entry accepts either script. Generic audio can match both.

### Subtitle types and flags

Tracks carry classification metadata used for auto-selection and UI badges:

- **Dialogue vs non-dialogue**:
  - Only the embedded track title or the sidecar suffix contributes hints.
    A word in the video title cannot classify every track. A leading `.hi`
    means Hindi, while a later `.hi` in `.en.hi.srt` indicates hearing-impaired
    subtitles. Short OP and ED style markers require token boundaries, so
    ordinary style names such as Red are not treated as credits.
  - Track labels with `dialogue`/`dialog` are dialogue; tokens `signs`, `sign`,
    `songs`, `song`, `karaoke`, `typesetting`, `typeset`, `forced`, `commentary`, `credits`,
    `credit`, `op`, `ed`, `ncop`, `nced` mark non-dialogue.
  - Embedded ASS tracks are also inspected by style (`Default`/dialog/main/talk/speech vs
    sign/song/karaoke/typeset/op/ed/title/credit/note), weighting dialogue vs non-dialogue
    by text length rather than event count, so tiny effects/karaoke fragments cannot
    outvote real dialogue.
- **FFprobe dispositions**: embedded subtitle streams record `default`, `forced`,
  `hearing_impaired` and `comment` flags. Forced/commentary dispositions force the track
  to non-dialogue.
- **SDH/HI**: detected from `hearing_impaired` disposition, track title tokens
  (`sdh`, `hi`, `cc`, `hearing`, `impaired`, `closed`, `captions`) or sidecar filename
  suffix tokens after the video base (e.g. `show.S01E01.en.sdh.srt`). The video's own
  basename is excluded from these hint tokens to avoid false positives.
- Title detail shows track badges: `DIALOGUE` / `NOT DIALOGUE` / `dialogue unknown`,
  plus `FORCED`, `SDH/HI`, `COMMENTARY` when detected. Manual radio selection overrides
  all automatic behavior for that file.

Track selection (`selectSourceTrack` in `src/core/tracks.js`):

1. Manual track selection (`file.manualTrackId`, set by queuing a track on the title page)
   wins if still translatable.
2. Otherwise choose the highest-priority source language from the profile with available
   translatable tracks. If that language only has non-dialogue (signs/songs/forced/
   commentary) tracks, keep the first such track as a last resort and try the next source
   language before falling back to it.
3. Apply the language profile's **Subtitle track preference**
   (`standard` default, `sdh`, `dialogue`, `first`):
   - `standard`: normal dialogue (non-SDH) → any dialogue → unknown non-SDH → unknown;
     forced/commentary/signs/song tracks are non-dialogue and act as last resort only
     when no source language has a dialogue/unknown track.
   - `sdh`: SDH/HI dialogue (not marked non-dialogue) → any dialogue → unknown.
   - `dialogue`: any dialogue (SDH equal to normal) → unknown.
   - `first`: first matching track in file order regardless of type.
4. Ties still select the first track in file order: embedded streams sorted by stream
   ordinal, then sidecar files sorted alphabetically by filename.
5. If no source track matches/available, the file gets no translation job and an
   explanatory selection reason. Scans also record a `library` notification event that
   appears in Queue → History and the status bar: `no-subtitle-tracks` when the episode
   has no subtitle tracks to translate from, or `no-matching-source-track` when tracks
   were detected but none match the current language profile.

Example with two English tracks: `English (SDH)` and plain `English (Default)`:
- `standard` selects the plain track (avoids SDH).
- `sdh` selects the SDH track.
- `dialogue` selects whichever appears first in file order.
- `first` selects the first matching English track regardless of forced/SDH/sign type.
A forced-only track is ignored when a normal dialogue track is available under
`standard`/`sdh`/`dialogue`, but is selected if it is the only matching track (or under
`first`). For manual control, select the radio button on the title page and queue it.
For automatic jobs, if the selected track has no readable subtitle lines (for example a
signs-only track whose title did not mark it), the worker retries the next auto-selected
source track in language-priority order. Manually selected tracks never fall back.

A target-language subtitle already present (embedded or sidecar, any supported format)
sets `hasTargetSub=true`, clears selection, and prevents/prunes automatic translation
jobs. The exception is an explicit per-file **Re-translate** request (`replaceTarget: true`
on `POST /api/titles/:id/files/:fileId/translate`): it queues a user-requested replacement
even though a target subtitle is present. When it runs, old target-language sidecars are
moved aside to `.replaced-<timestamp>[-n].bak` backups next to the video (never
overwritten), the new translation becomes the canonical target sidecar, embedded target
tracks are never modified (a sidecar is written alongside), and a fresh verification is
scheduled when target verification is enabled. Automatic/bulk missing-translation
queueing still skips files that already have a target subtitle.

When an existing file’s media is updated in place (upgrade/redownload detected via
changed Arr file id, mtime, or size at the same mapped path), the old target-language
sidecars are first moved aside to non-subtitle backup names next to the video
(`.stale-<timestamp>[-n].bak`), active jobs for that path are removed, and a
`file-updated` notification is recorded; the new media is then probed and a replacement
translation is queued when eligible. This keeps the old sidecar from falsely marking the
upgraded media as already translated while remaining non-destructive.

## 2. Subtitle parsing and output

Supported inputs are parsed into a neutral model:

```js
{ format, info, events: [{ start, end, style, lines: [...] }] }
```

- Markup (ASS override tags, HTML tags) is stripped for the model; ASS `\N` becomes
  multi-line split; empty lines are dropped.
- ASS parsing keeps the original script structure (`source.lines`, header, `[V4+ Styles]`,
  `[Fonts]`/`[Graphics]`, comments, drawings and effect events) so serialization can
  round-trip it and replace only translated text. Events that are not translatable stay in
  the file untouched and never become translation units:
  - comments; non-empty `Effect:` field; visual/animation styles (`Glow`, `FX`, `Effect`,
    `Particle`, `Spark`, `Sparkle`, `Flare`, `Beam`, `Ray`, `Dust`, `Orb`, `Shape`, `Mask`,
    `Drawing`, `Light`, `Flash`, `Blur`, `Smoke`, `Fire`, `Rain`, `Snow`, `Wind`, `Wave`,
    `Motion`, `Speed`, `Impact`, `Shake`, `Glitter`, `Overlay`, `Background`, `Texture`,
    `Pattern`, `Circle`, `Square`, `Triangle`, `Star`, `Heart`, `Bubble`, `Aura`, etc.,
    optionally numbered/prefixed);
  - karaoke/song/credit styles (`Karaoke`, `KFX`, `Song`, `Lyrics`, `OP`/`ED`,
    `Opening`/`Ending`, `Credits`, `Staff`, `NCOP`/`NCED`, `Insert`, `Romaji`,
    `Furigana`, etc.) and events using karaoke timing tags (`\k`, `\kf`, `\ko`, `\kt`).
    Real anime `Dialog - ENG` tracks can contain tens of thousands of per-syllable
    `ED - R` karaoke events; those stay raw in the output and never reach the LLM.
    Content heuristics also work for opaque style names across anime, TV/series and
    film tracks: a style is skipped when it has ≥100 events with ≥70% of them ≤4
    characters and average length ≤5 (karaoke syllables), or ≥30 vector-clip animated
    events averaging under 1 s (title/typesetting animation), or ≥50 events with ≥80%
    under 0.3 s and average under 0.3 s (flicker/frame animation). Individual events
    shorter than 60 ms are always ignored as unreadable animation frames;
  - vector drawings (`{\p1}...{\p0}`, `\p2`..`\p9`, in leading/middle/trailing blocks) and
    bare drawing-command lines (`m 0 0 l ...`);
  - symbol/icon font styles or inline `\fn` overrides (`Wingdings`, `Webdings`, `Symbol`,
    `Dingbats`, `FontAwesome`, `Material Icons`, emoji/bravura/stix font families, etc.);
  - lines containing private-use/control/replacement glyphs, music-only lines (`♪ ♪`),
    lines with no Unicode letter, and short whitespace-free Latin+Greek glyph-index
    strings (e.g. `1jβj?`) in non-dialogue (sign/typesetting/effect) styles;
  - pure tag lines (nothing left after stripping override blocks and HTML).
- Round-trip formatting preservation: leading and trailing override blocks are removed
  before translation and glued back verbatim around the translated text; whole-line
  `<i>/<b>/<u>/<font>` and `♪/♫` wrappers are peeled and restored; whole-line
  position/animation/alignment tags (`\an`, `\a`, `\q`, `\pos`, `\move`, `\org`, `\fad`,
  `\fade`, `\clip`, `\iclip`) found mid-line are hoisted to the front; `\N`/`\n` line
  breaks keep their original separators. Inline mid-line styling blocks are dropped (no
  reliable mapping across translated word order); unchanged/identical lines keep their
  raw formatting byte-exact. When converting SRT/VTT input to ASS, the minimal default
  header is still generated.
- ASS dialogue classification (`detectAssDialogue`) compares dialogue vs non-dialogue by
  text length, not raw event count, so tiny sign/karaoke fragments cannot outvote real
  dialogue.
- Research basis (SubtitleEdit): SubtitleEdit keeps ASS text raw with `Paragraph.Text` and
  header/footer strings (`AdvancedSubStationAlpha.LoadSubtitle`), strips leading/trailing
  override blocks and drawings with `AssaTagStripper`/`StrippedLine`, classifies
  nothing-to-translate lines and hoists global tags in `Formatting`, protects literal
  `\N`/`\n`/`\h` in `TranslationCueFormatter`, and removes drawing/tag blocks in
  `Utilities.RemoveSsaTags`/`RemoveDrawingTag`. SubtitleEdit has no built-in
  dialogue/sign/karaoke classifier or symbol-font/PUA garbage detector: its Formatting
  only no-translates blank/music-symbol/drawing lines, and its auto-translate music-line
  option is a simple ♪/♫ wrapper check, not a style classifier. The style/`\k` karaoke
  filtering here goes beyond SubtitleEdit and was added after an actual `Dialog - ENG`
  track contained 72,411 `ED - R` karaoke syllable events.
- Translation units are one per subtitle line (`toUnits`), so multi-line cues stay grouped
  and timing is preserved exactly when rebuilding (`fromUnits`).
- Output is written next to the video as `<base>.<lang-code>.<ass|srt>`; existing target
  files are never overwritten — duplicate runs get numeric suffixes. Writes use temp file +
  atomic rename. Embedded subtitle streams are not modified/replaced; output mode is
  always sidecar.
- Character counts use Unicode code points (`countChars`).

## 3. Context and glossary

Context/glossary is stored **per season** of a series (movies and files without a season
use the title-wide `default` key). Legacy single-title contexts migrate on load: a
single-season series gets it on that season, multi-season titles get a copy on each known
season so seasons can diverge independently. Translation and context generation use the
context belonging to the file's job season; new seasons get their own generated/edited
profile.

Season detection uses `file.seasonNumber` when present; series files whose metadata lacks
it fall back to parsing `relativePath`/`path` (`S01E02`, `Season 2`, `2x03`, bare `S02`)
on import and state load. Movies always use `default`. Context jobs store
`seasonNumber`/`seasonLabel`, sample only that season's files, pass title +
`seasonNumber`/`seasonLabel` metadata to the model (and season to metadata providers when
supported), and save under that season key. Translation jobs resolve the file's season the
same way and pass that season's profile, characters, glossary and no-translate terms to
the pipeline. A saved profile counts as present for the current target language only when
`profile.targetLang` matches `languageProfile.targetLang` (base-language comparison). A
profile whose `targetLang` differs from the current target is not applied to translation
(and is not sent to the translation LLM); auto context regenerates it, and the UI marks it
as stale for the current target.

Each season's optional context profile can be:

- Generated by an LLM context job for that season from selected metadata providers (season
  metadata when the provider supports it) + sampled subtitle lines from that season's
  files. Context jobs fetch metadata (best-effort; failure still allows subtitle-only
  generation), sample lines from source tracks, call the resolved backend's
  `generateContext()` with the backend's **Context / glossary** sampling settings
  (`contextSettings`, falling back to global `context`) and context generation prompt
  (`contextSystemPrompt`, see [Context generation prompt](#5-context-generation-prompt)),
  and save the normalized profile under `title.contexts[seasonKey]`.
- Edited, generated or regenerated per season in the title detail UI (per-season tabs in
  the Context & glossary card; tabs show current target, stale target, missing, queued or
  generating status).

The sampler spreads up to 400 distinct lines and 12,000 characters over up to 12
tracks throughout the season, sampling short exchanges across each track. Smaller model
windows can reduce this sample. AniList contributes up to 20 characters. TMDB and TVmaze
supply character names instead of performer names. Shared nicknames alone cannot merge
two characters. For a newly generated character with an unambiguous metadata match,
the provider's explicit gender takes priority. Manual edits remain authoritative.

Generation output is bounded (long output budget ~8192 tokens; schema limits synopsis
1200 etc. in the model prompt). Structured output is requested as JSON schema, degrading
to `json_object` then plain JSON when a server rejects/truncates the grammar; 502
structured-output failures degrade quickly instead of retrying the same grammar.

The profile includes story synopsis/genre/tone/setting/notes, characters (name, target,
gender, role, relations, speech, notes), glossary (`source`/`target`/`preserve`/
`caseSensitive`), no-translate terms, style (formality/register/profanity/keepLineBreaks/
maxLineChars), and window settings (neighbor lines, max chars, scene gap, reset at scene).

`effectiveGlossary()` merges explicit glossary entries, character names, and no-translate
terms (deduplicated by case-insensitive source; glossary wins over characters, then
no-translate). No-translate terms whose Unicode letter/number token sequence appears
contiguously inside a glossary or character source (e.g. `Subaru` inside
`Subaru Natsuki`, or `Fujinari` inside `Fujinari Academy`) are ignored in favor of the
glossary/character entry (characters only when they have a target). It is used both for
prompt context and post-translation terminology validation. `profileTermConflicts()`
detects no-translate terms covered by glossary or character sources with the same
token-containment rule (plain substring overlaps such as `Lia` inside `Emilia` are not
conflicts); `formatLLMContext()` suppresses those conflicting no-translate entries from
the prompt (glossary/characters win) without mutating the stored profile, and the Context
& glossary panel shows a warning banner telling the user to remove the conflicting
no-translate term. Generated context drafts are sanitized with the same rule before saving:
noTranslate terms covered by a glossary entry or a character with a target are dropped from
the draft, so generated profiles never store contradictions; manual edits still show the
warning banner.

`formatLLMContext()` builds the system-prompt brief with sections for translation brief,
characters, glossary, do-not-translate, style, notes, and (when requested) source lines
before/after the batch as context-only guidance; output is truncated line-aware to the
profile window `maxChars` (default 4000). When `maxChars` is tight, lower-priority
sections are dropped first: neighbor source lines (after the batch) and then neighbor
source lines (before the batch), followed by notes and then the story brief, then style.
Characters, glossary and do-not-translate terms are trimmed only after those sections are
gone.

## 4. System prompt

Each backend has an editable translation system-prompt template (`backend.systemPrompt`,
shown in **Settings → Backends → Translation → System prompt**). The built-in default is
sent when the field is blank:

```text
Translate each subtitle line from {{source}} to {{target}}. Preserve meaning, tone and style; do not censor; keep line breaks inside a line as they are. Follow the translation brief on every line: use character details (gender, relations, role, speech) to choose pronouns, gender agreement, forms of address and names, and use glossary and do-not-translate terms exactly as written. The user message is JSON: "history" is already-translated context to match (do not re-translate it), "lines" are the lines to translate now, each with number "n" and "text". Translate each line on its own; never move words between lines. Answer with ONLY a JSON object mapping every number to its translation, e.g. {"1":"...","2":"..."} - nothing else.
{{context}}
```

Placeholders are expanded per request:

- `{{source}}` — source language name, or `the source language` when unknown. The source
  language follows `languageProfile.sourceLangMode` (UI: **How the app sends source
  language to LLM**): `tag` (default) uses the selected subtitle track metadata/sidecar
  filename language; `guess` uses app language detection on the subtitle text (even if
  the tag says otherwise). When the chosen source is unavailable (missing tag or
  inconclusive guess), the other is used as fallback. An untagged track selected under
  `untaggedSubtitleMode: "guess"` (default; UI: **What action should be performed when
  a track's subtitle language is not tagged (undefined)**) is probed for its
  subtitle-content language, which drives selection/target detection and provides
  `{{source}}`; in `tag` mode this is app-level detection only and no LLM confirmation
  runs. `untaggedSubtitleMode: "skip"` leaves untagged tracks unselected so automatic
  work stops with `No source-language subtitle track available`.
  With `guess` mode and `languageProfile.sourceLangLlmConfirm` (**Use LLM for language
  checks — confirm source language before translation and verify target subtitles**)
  enabled (off by default; unlocked only in `guess` mode and normalized to `false` in
  `tag` mode), each translation job runs one LLM language-confirmation request
  immediately before translating a track: up to 10 dialogue lines (max 800 chars) from
  the loaded track are sent with `languageProfile.sourceLangLlmPrompt` (default exported
  as `promptDefaults.sourceLangLlmPrompt`; placeholders `{{tag}}` and `{{languages}}`)
  and a user JSON payload `{ track_tag, lines }`. The model must reply with JSON
  `{"language":"...","language_name":"..."}`; supported codes/names override the app
  guess for all translation batches, while an invalid/unusable reply falls back to the
  app guess. The same setting enables LLM identification for target-subtitle
  verification (see section 13). The prompt editor lives under **Settings → Language
  profile**, appears only for `guess` mode, and includes placeholder/JSON-contract
  guidance plus **Reset to default**. The stage reports progress (`phase: "language"`)
  and queue events `language-confirm-started`, `language-confirm-done`, and
  `language-confirm-failed` (`ok: false` with `error`) so it is visible in the active
  queue/status bar and Queue history; unusable-reply fallbacks also add a warning to the
  completed job. Completed translation jobs store `sourceLanguage` provenance (picked
  track/label, track language/tag, app detection, LLM attempt/result/fallback, final
  `sent` language and whether `app`, `llm`, or `track-tag` chose it) and Queue history
  renders it as a **Source track: …** line.
- `{{target}}` — target language name, or `the target language` when unknown.
- `{{context}}` — formatted translation brief/characters/glossary/no-translate/style/notes
  block from the file's season profile, preceded by
  `Translation brief and terminology rules (follow strictly; use character gender, relations, role and speech to choose pronouns, gender agreement and forms of address, and keep names, terms, register and style exactly as specified):`.
  In `none` context mode (or without a profile) it becomes empty and is trimmed.

The UI displays the full template, has **Reset to default**, and includes a **How to edit
the system prompt** help section explaining placeholders and warning that the JSON-reply
contract must be preserved because batch replies are validated as numbered JSON. If a
server rejects JSON response formats, the plain-text numbered-line fallback still uses its
built-in contract.

## 5. Context generation prompt

Each backend has an editable context/glossary generation system-prompt template
(`backend.contextSystemPrompt`, shown in **Settings → Backends → Context / glossary →
Context / glossary system prompt**). Empty or whitespace-only values use the built-in
default exported as `DEFAULT_CONTEXT_SYSTEM_PROMPT`; the settings snapshot exposes it as
`promptDefaults.contextSystemPrompt`. Values are normalized (CRLF → LF, trimmed) and capped
at 12,000 characters. The template is sent as the system message of the `generateContext()`
request, replacing the previous built-in context-drafting prompt while the context
sampling scope (`contextSettings`) stays unchanged.

Placeholders are expanded per request (case-insensitive, whitespace allowed inside braces):

- `{{source}}` — source language name, or `the source language` when unknown. Resolved by
  the same `languageProfile.sourceLangMode` rule as translation prompts: `tag` (default)
  uses track metadata/sidecar filename language, `guess` uses app language detection on
  subtitle text, with the other as fallback when the chosen source is unavailable.
- `{{target}}` — target language name, or `the target language` when unknown.
- `{{metadata}}` — dynamic metadata instructions paragraph. When title metadata is
  supplied (title/overview/genres/tags/characters with gender, age, role, aliases and
  description/creators/series-season-episode details, plus `seasonNumber`/`seasonLabel`),
  it instructs the model to use that metadata together with the subtitle lines, draft
  context for the specific season when a season number/label is present, include only
  glossary entries and characters that appear or are clearly relevant in the lines, give
  target-language (`{{target}}`) renderings, and leave fields empty when unsupported.
  Without metadata, it instructs the model to base everything only on the supplied lines
  and leave unsupported fields empty.

Metadata is **not** interpolated into the template; it is sent in the separate user message
JSON `{ source_language, target_language, lines, metadata? }` (the `metadata` key is omitted
when no metadata is available). The default template preserves the drafting instructions
and JSON reply contract: answer with only a JSON object with keys `synopsis`, `genre`,
`tone`, `setting`, `characters` (array of `{source, target, gender, role, relations,
speech, notes}`), `glossary` (array of `{source, target}`) and `noTranslate` (array of
strings); `relations` and `speech` are each one plain string; fields stay concise and within
schema bounds. Structured output is still requested app-side via JSON schema and falls back
to `json_object` then plain JSON when rejected; custom prompts must keep the JSON-only
instruction (no markdown/commentary) for detection and parsing to work.

The UI shows the full template with **Reset to default**, visible placeholder/JSON-shape
help, and an expandable **What corresponds to what in this prompt** guide; Reset or blank
restores the built-in prompt. The field is indexed by settings search under Backends →
Context / glossary.

## 6. Context modes

| Mode | Behavior |
| --- | --- |
| `system` — **Every prompt** (default) | Sends the formatted title brief/glossary/style rules in the system prompt on every batch, like re-sending instructions with each request; no continuity history pairs. Fastest/least tokens. |
| `window` — **Conversation** | Sends the brief first, then keeps up to `historyLines` recent source→target line pairs in the user JSON history as chat history to preserve names/formality/continuity. Batches run sequentially to preserve order. Resets history at scene gaps (> `sceneGapSeconds`, default 3s) when `resetContinuityAtScene` is true. |
| `none` — **No context** | Omits the title brief, speaker hints, glossary, style and conversation history. Enabled speech can still accompany subtitles. Glossary checks are skipped. |

Neighbor source lines (profile `previousLines`/`followingLines`) are sent as context-only
guidance per batch regardless of `window` history; they are not translated.

### Surrounding dialogue

When a batch or its neighbours contain speaker labels or wrapped dialogue,
the translator can also see complete source cues grouped by their original
display lines. Only the numbered lines in the request need translating.
Conflicting labels, different voices or separate dash-prefixed turns leave
the cue unlabelled. No generated summary or additional analysis call is needed.

This optional block accompanies the brief in context-enabled modes. It uses
up to six nearby lines on either side within the profile's neighbour limits,
stops extending at scene gaps and marks gaps inside packed batches. It skips
partial cues, requires at least two complete cues and applies only to original
batches of 2–24 lines. Its separate limit is 1,800 characters or the profile's
positive character limit if smaller. The client omits it when fewer than
2,048 estimated reply tokens would remain, on smaller split requests and on
individual corrections. On a first context overflow it retries without the
block. Existing brief, glossary, history and output numbering still apply.

## 7. Batching

`buildBatches()` + `OpenAICompatibleClient.batchLimits()` decide batches:

- `batchLimits({ context, history })` estimates prompt tokens (system prompt + context +
  history) and subtracts from the backend context budget (`contextTokens`, or client
  fallback 8192), leaving reply reserve. It caps lines by `maxLines` (default 8, max 50)
  and returns a byte cap (`lines * 320`, min 240) used by `chunkUnits`.
- **Scene gaps only split batches when continuity resets at scenes**: in `window` mode
  with `resetContinuityAtScene` true. In `system`/`none` modes, or window with scene reset
  disabled, lines pack continuously across scene gaps up to `maxLines`/byte budget. This
  prevents anime/live-action scene gaps from producing many tiny per-scene requests.
- A single line longer than the byte cap still gets its own batch.
- Batches run sequentially (`client.sequential` forced true by the worker; concurrency
  fixed 1 for LLM jobs).

## 8. Backend client behavior

`buildClient()` selects translation (top-level backend fields) or context
(`backend.contextSettings || global context`) sampling scope and constructs an
`OpenAIClient` (which extends `OpenAICompatibleClient`).

Request construction:

- Endpoint: `<normalized baseUrl>/chat/completions`; optional `Authorization: Bearer <key>`.
- Model, messages, `stream: false`.
- Sampling fields included only if finite/non-null: `temperature`, `top_p`, `top_k`,
  `min_p` (via extra JSON), `presence_penalty`, `frequency_penalty`, `seed`; invalid/unknown
  sampling fields rejected by the server are stripped and remembered for that client.
- `max_tokens` (or `max_completion_tokens` for servers that reject `max_tokens`) is bounded
  by remaining context room and a reply estimate (min 2048, max 16,384 for translation
  batches).
- `cache_prompt: true` requested unless server rejects it.
- Thinking: `reasoning: off` maps to `reasoning_effort: "none"` plus
  `chat_template_kwargs: { enable_thinking: false }`; unsupported fields are stripped and
  remembered. `low` maps low; `default` omits the parameter.
- `extraJson` is parsed as a JSON object (reserved fields rejected) and merged into the
  body after built-ins, so allowed extra fields can override.

Translation protocol:

- Primary reply shape: JSON schema requiring keys `"1".."n"` with string translations
  (`response_format: json_schema`); degrades to `json_object`, then plain numbered text on
  server rejection (400/422) or 502 invalid structured output; accepted shape is remembered.
- Input user message JSON has `{ history: [...], lines: [{ n, text }] }` plus optional [speaker and listener hints](#speaker-and-listener-hints).
- Reply parsing handles JSON keys by number, wrapped/fenced JSON, numbered text fallbacks.
- Guards reject missing or out-of-range numeric keys, numbered JSON fields
  leaking into dialogue, echoes, duplicates from different sources and empty
  placeholders. Checks across timed cues flag a question moving to a neighbour
  or a wrapped clause apparently spilling into the next sentence. Punctuation
  can move inside a single cue. These checks cannot detect every omission.
  Bad batches retry once, with warmer sampling for echoes, then split near
  the middle at cue boundaries when possible. A persistently unreadable
  single line raises an error.
- Before sending, prompt tokens are estimated; oversized prompts split or report
  `contextOverflow` without contacting the server. Request retries use backoff for
  retryable statuses (429/5xx) and abort cleanly on cancellation.

Context generation (`generateContext`) uses the backend's rendered context prompt
(`contextSystemPrompt`, falling back to the built-in default when empty) as the system
message plus a JSON user payload with `source_language`, `target_language`, `lines` and
optional `metadata`; max output budget 8192 tokens (clamped to context room), same
structured fallback and thinking/sampling behavior.

Source-language confirmation (`detectLanguage`) uses the language-profile confirmation
prompt (default exported as `DEFAULT_SOURCE_LANG_PROMPT` / `promptDefaults.sourceLangLlmPrompt`)
as the system message and a JSON user payload `{ track_tag, lines }`; it requests a JSON
schema reply `{ language, language_name }`, falling back to `json_object` then plain text
when rejected, and returns a supported code/name or `null` (which triggers the app-guess
fallback). It uses temperature 0 and a small output budget (512 tokens).

## 9. Glossary validation and retry

For LLM engines, after each batch (`contextMode !== 'none'`), any glossary/character/
no-translate term whose source appears in a line must also be represented in the
translation. Source occurrence is case-insensitive unless `caseSensitive` (preserve
entries still require exact target matching). For terms starting or ending with
Latin/Cyrillic letters or digits, source matching requires Unicode letter/digit word
boundaries on that edge, avoiding substring false positives such as `Lia` inside
`Emilia` or `API` inside `APIv2` while still matching standalone `Lia`, `API` in
`Use the API.`, and `Student Council` in `Student Council's`. Terms in scripts without
word spaces (e.g. CJK like `アリス`/`超光速`) keep plain substring matching.
Non-preserve, non-case-sensitive
glossary/character entries additionally tolerate inflections: if the exact target phrase
is absent, every Unicode letter/number token of the expected target must be represented by
a translated token (short tokens match exactly; longer tokens match tokens starting with
the expected stem and at most 3 characters longer). Preserve/no-translate terms never use
inflection tolerance.

When a name or term is missing, the app retries the batch once. Each affected
line carries its draft and missing terms in `termCorrection`. This keeps the
instructions with the right line even if the backend needs smaller requests
and numbering starts again at 1. The retry requests temperature zero where
supported. A split containing no flagged lines can reuse the draft.

The app keeps the first translation of every unflagged line. It accepts a
change only if it fixes at least one missing term on that line and introduces
no new terminology error in the same timed subtitle. This protects terms
that span a display break. Later address and gender edits use the same
check for lost terms. Only accepted wording goes into translation history.

If a single correction still cannot fit or returns no usable translation
after retries, the app keeps the draft. Cancellation and backend outages
still interrupt the job. Check **Queue → History** for unresolved terms.
Warnings (`track:warning`, phase `terms`) use line numbers from the whole
file and list only the remaining problems. A glossary match cannot verify
the meaning of the rest of the sentence.

When a character is recognized, each line can include `speakerName`,
`speakerGender` and `listenerGender` alongside its IDs. Use the speaker for
first-person agreement and the listener for direct address. When a known listener is addressed directly
in English, the hint can include their name even without a saved form of
address. If speech omits a subject, the model is asked to keep
the grammatical person in the subtitle.

For supported targets with context enabled, the pipeline checks common first-person
forms after glossary retries. Explicit labels
can trigger this check without the optional mapping pass. Unknown genders and quoted
speech are skipped. For a small set of first-person past verbs the app can
apply just the inflection without another model call. This needs an English
cue starting with “I”, a draft starting with its first-person equivalent, a unique explicit
speaker label matching the cast, and no glossary conflict. Quoted or mixed turns,
unknown speakers, inferred identities and second person cannot trigger
this direct edit. The corrected text goes into the preview, history and file.

For English source dialogue the listener check also recognizes a small set
of past actions in embedded clauses. It requires distinct cast IDs, a known
listener gender, a single display line and clear second-person evidence.
An omitted target pronoun requires a matching singular command and an
explicit source subject. A linked action with the same subject can be
checked in the same request. The app skips recognized quotations, groups,
marked thoughts, register exceptions and formal address for this check.
It cannot infer a missing listener or verify that an assigned ID is correct.
When the person whose gender would drive a retry is a tentative episode
match outside the saved cast, the app keeps the draft and records a
warning. Review the speaker and listener before updating the season cast.

For the remaining checks one targeted retry requests only the flagged line at temperature
zero, with the original text, draft and requested inflection. Only the expected change
is accepted, preserving punctuation and glossary terms. The request keeps
the brief, cast, applicable relationship rule and available line hints,
and omits translated history. Partial fixes and paraphrases are rejected.
Unresolved lines keep the
draft and produce a warning in Queue history. Backend outages follow normal requeue
rules. This limited check cannot verify every grammatical form, character identity
or relationship.

## 10. Live progress events

The pipeline emits per-track progress events consumed by `Worker`:

- `translate` — character progress `{ done, total, totalLines, batches }`.
- `line:start` — batch being requested: `{ from, to, totalLines, count, source, stage, lines }` (1-based
  line numbers of subtitle units).
- `lines:done` — translated results for that batch:
  `[{ line, source, target }, ...]`.
- `state`, `track:error`, `track:warning`, `track:done`, `step`, `done`.

The worker maps these to job progress and `progress.live` (every numbered source line in the actual request, including smaller retries, and all source/target pairs from the last completed batch). Note translation is batch-based: a batch's
lines return together; live results appear per completed batch, not token streaming.

## 11. Output and post-processing

After a track's batches complete:

1. Rebuild subtitle events with original times.
2. Serialize to configured format (`ass` or `srt`).
3. Atomically write sidecar beside the video with unique target name.
4. Reprobe file, mark `hasTargetSub=true`, clear selection. If target verification is
   enabled, schedule a language-check job for the resulting target tracks (the
   `mismatch`-repair path first moves mismatched target sidecars to
   `.mismatch-<timestamp>.bak` files, never overwriting them; `replaceTarget` jobs first
   move existing target sidecars to `.replaced-<timestamp>[-n].bak` files and leave
   embedded target tracks untouched, writing a sidecar alongside).
5. Trigger Bazarr `scan-disk` for the title if Bazarr API connection is configured
   (best-effort/coalesced; failures do not undo translation).
6. Job finishes `done` with `outputPath` and `sourceLanguage` provenance; history/queue
   updated.

## 12. Performance tuning

- Keep **Context mode = system** unless cross-batch continuity is required; `window` adds
  history tokens and serializes/resets at scenes.
- Keep **Thinking = off** unless quality demands it (reasoning roughly doubles tokens/time
  and does not fix dropped lines).
- Apply the **Gemma 4 model preset** for Gemma 4 backends (temperature 1.0, top_p 0.95,
  top_k 64) to avoid degenerate sampling/retry loops; verify the server actually stops
  thinking tokens when `reasoning` is off.
- Tune **Max lines per request**: start with 8. Larger batches can reduce overhead but
  may make the model confuse speakers or skip lines. Saved limits stay unchanged.
- **Context budget** in the app caps batching; for local servers the loaded model context
  (`n_ctx`) and its KV-cache memory largely determine speed. If memory/GPU constrained,
  relaunch the backend model with a smaller context (e.g. 16k–32k) and set the app budget
  accordingly.
- Scene-gap batch packing (system/none modes) substantially reduces request count on Anime
  episodes with frequent scene gaps.
- The app serializes LLM requests (one request per backend at a time) by design; running
  more than one job/model in parallel requires a backend that handles concurrency and a
  code change.

## 13. Target subtitle language verification

`languageProfile.verifyTargetSubtitles` (UI: **Check existing target-language
subtitles**, off by default) adds a third queue job type, `verify` (language check):

- **What it checks**: target-language subtitle tracks already present for eligible scanned
  files, including sidecars and embedded tracks matched by the current language profile.
  Eligibility follows `languageProfile.verifyTargetScope` (default `monitored`): only
  titles/files whose Sonarr/Radarr monitored flag is not `false` (missing flags count as
  monitored; independent of `library.monitorMode`), or `all` for every scanned file
  including unmonitored ones. Switching to `monitored` cancels/removes queued language
  checks for unmonitored files; newly monitored files are scheduled on evaluation/sync.
  It extracts a sample (sidecar text or streamed embedded preview) and compares the actual
  content language against the configured target language, not just the metadata tag.
- **Identification mode**: app-level `detectLanguage` across the full supported language
  list (`LM_TARGETS`) by default. When `languageProfile.sourceLangLlmConfirm` (**Use LLM
  for language checks**) is enabled, the LLM identifies the language from up to 10 lines
  and the result is cross-checked against app detection: an LLM reply naming the target
  while app detection points at another supported language becomes `ambiguous` instead of
  `verified`. Supported codes are normalized; extended-script languages are covered by
  app detection too.
- **Statuses/results**: per track `verified`, `mismatch`, `ambiguous`, or `unknown` (with
  `appDetected`, `llmDetected`, `detectedBy`, track label/tag, `error`); the file stores
  `targetVerification` with the overall status, summary, mode, target language, timestamp,
  and a signature of target language/mode/media mtime+size/target tracks+sidecar mtimes so
  unchanged inputs are not re-checked.
- **Triggers**: enabling the setting (profile reconciliation), startup reconciliation,
  webhook scans/upserts/rescans, Bazarr `rescan-path` target arrival, background/force
  file scans, title rescans, Arr sync, translation completion/recovery, and target
  language, LLM-mode, media, or target-track changes. Disabling verification or removing
  all target subtitles cancels/removes pending checks. Each file has at most one active
  language-check job; app-only checks run without requiring a backend, while LLM-mode
  checks wait for/requeue on backend availability like other LLM work.
- **Reporting**: Queue history job details (verification badge + summary) with its own
  **Language check jobs** filter category, episode card verification badge + summary and
  a **Queue mismatch translation** button for mismatches, and queue events
  `verify-verified` / `verify-mismatch` / `verify-ambiguous` / `verify-unknown` (the
  non-verified events carry `ok: false` + error and appear as status-bar notices and in
  History → Errors). The job target links to the episode card.
- **Mismatch repair queueing**: `POST /api/queue/mismatches` (Queue page **Queue
  language mismatches**; optional `{titleId, fileId}`) queues `translate` jobs marked
  `replaceMismatch` for files whose current-target verification status is `mismatch`.
  Mismatched target tracks are treated as their detected language when selecting a source
  track (including a mislabeled target track whose actual text is a configured source
  language, via `sourceLangOverride`). After a successful replacement, mismatched target
  sidecars are renamed to `.mismatch-<timestamp>[-n].bak` (embedded tracks are never
  modified; a correct sidecar is written alongside), the file is reprobed, and a fresh
  verification is scheduled.

## Dialogue boundaries and forms of address

The batcher keeps a timed cue together whenever it fits, with or without
speech recognition. At a request boundary it can move a preceding cue
alongside a nearby lowercase continuation or give a lone final line some
context. This keeps the original numbering, timing and byte and line caps.
A model context overflow can still split the request.

For sequential translation from English to a supported target in System and Window modes,
an anonymous exchange can get a short reminder of a consistent recent
form of address. The worker checks up to 12 preceding lines in the same scene.
Two distinct cues must agree. A conflict, recognized group, quote, marked
exception, identified participant in the current batch, or saved address
rules disable this suggestion. The reminder goes in the translation brief.
It does not establish an identity or trigger mandatory address corrections.
An unmarked speaker change can still make it wrong.

## Repeated terms in dialogue

In System and Window modes, the sequential translator can reuse a short
English question as a terminology hint in a later batch. For example,
“Secret passage?” followed by “Um, secret passage...” gives the second line
the earlier translation of “secret passage”. This requires a standalone
two-to-four-word question and a matching phrase within 16 lines of the same
scene. The app skips common personal questions. Hints expire at scene gaps
even when general history continues. No-context mode disables them.

The JSON request lists these under `repeatedTerms`, with request-local
`n`, `source` and `target`. The plain-text fallback uses `previousWording`.
These suggestions may be declined or adapted for case. The saved glossary
and directed address rules take priority. A consistent term can still
be a poor translation, so use the season glossary for known terminology.

## Preview the first translation request

[Inspect a track](audio-analysis.md#inspect-an-episode) before queueing it.
The preview uses the same history estimate, splitting, context settings,
message builder and speech checks as translation. A local client captures
the first request before transport. No backend probe, generated speaker
mapping, language confirmation, translation or output write takes place.

## Speaker and listener hints

ASS Name/Actor and single-voice WebVTT lines provide hints even without an extra model pass.
The app looks for an exact name first. If that fails, it can match a full
label to one saved character despite different spacing, hyphens or curly
apostrophes. This also works for recognized bracketed labels during speaker
identification. It keeps accents and all parts of the name. A shared
spelling stays unassigned. The fallback does not match a first name alone
to a full name or change how listeners are identified.
When a listener is missing, an explicitly labelled speaker can activate a
saved address rule with a direct English opening like “Basen, have
you ever…”. Both names must be unique in the cast. The check considers the
whole timed cue and only annotates parts addressing the listener. Conflicting
assignments, dialogue dashes, recognized group speech, quotations and
register exceptions prevent this recovery. A passing mention is insufficient.
With speaker identification enabled, the model reviews 24 lines at a time plus up to three
neighboring lines on each side. It can only assign IDs from the [episode cast](#episode-cast-matching). Missing evidence, duplicate
line assignments and conflicts with recognized labels are discarded. Dialogue alone may
leave identities unknown or yield mistakes. With saved address rules and known
speakers throughout the batch, the model focuses on identifying listeners.
A malformed batch gets one retry in smaller parts. The worker retains successful
batches and reports any remaining gaps. Text identification alone uses no audio.
[Optional audio analysis](audio-analysis.md) adds a per-episode `voice` hint.
The worker checks [saved voice timings](audio-analysis.md#saved-voice-timings)
before extraction and realigns hits to the current cues without uploading audio.
Where supported, agreement checks use the listener's gender for informal
singular address and leave plural or polite forms untouched.

With either audio option enabled, the worker [prepares up to four episodes](queue-and-backends.md#automatic-audio-groups)
in sequence before translation. Subtitle batches and dialogue history stay local to each file.

With [speech](audio-analysis.md#speech-for-translation)
enabled, single-line cues carry `transcript` and `speechLanguage` next to
`text`. Japanese retains the original `japanese` field. A wrapped cue
gets a single transcript in `cues` with the request-local line numbers it
covers. For example, this request still expects two numbered translations.

~~~json
{
  "cues": [{"lines": [1, 2], "japanese": "もう行かないと。"}],
  "history": [],
  "lines": [{"n": 1, "text": "We have to"}, {"n": 2, "text": "go now."}]
}
~~~

The model reads the cue as one utterance and distributes its meaning once
across the numbered lines. Each line keeps its own cast and address hints.
The subtitle text helps with line boundaries, ambiguity and unreliable recognition.
The batcher keeps these lines together when they fit. Context overflow and
malformed replies split at cue boundaries where possible. If a cue cannot fit
in one request, or a correction retries just one part, the individual parts
use subtitle text alone. Mixed voices also use subtitles. The plain-text
fallback carries the same shared cues alongside its hints. Translation history
omits transcripts. No-context mode retains source speech but excludes cast
and relationship hints. Subtitle language detection, timing and ASS formatting
are unchanged.

In context modes system and window the translation request may include a `speakers`
dictionary and optional `speaker`, `to` and unverified `label` on lines. History carries
the same hints. The plain fallback includes hints separately. Output remains numbered
translations only. No context mode omits speaker hints. For supported targets, case endings on short
words in multiword glossary entries are tolerated unless strict matching applies.
Within one batch, a non-strict term can move to an adjacent display line of the same
timed cue with the same explicit speaker label if that line does not also require it.

### Episode cast matching

After generating context, the server retains a small index of up to 24
provider characters with names, native spellings, aliases and character
gender. Older profiles have no index. Translation makes no new provider
requests. TMDB season responses can contribute guest character names,
prioritizing recurring guests within the existing 20-character provider
limit. Actor names and actor genders are excluded.

When identification is on, the worker looks for subtitle labels, bracketed
names and names used in direct address. Exact, unique provider spellings can
link a label to an existing card. A manually saved profile keeps its cast
membership. A generated cast can gain up to eight temporary candidates,
within the 100-character limit. Another season of the same title and target
can supply a matching name. A capitalized role at the start of a longer
role description is weaker evidence. It requires repeated calls in separate
cues and another qualifying role. It never acts as a speaker label.
The worker does not copy another season's relationships, forms of address,
translated names or speech instructions. Candidate matches do not write to
the profile. Explicitly regenerating context still replaces the profile.

The mapper checks evidence within each window, separating scenes at gaps
over three seconds. For unlabelled text with named participants, a unique
first name can narrow the choices. One name alone can support a listener
on a call but cannot establish both turns. Two locally supported people
without voice hints, labels or saved rules can use short request-local IDs
that map back to the original subtitle numbers. The usual mapping prompt
remains available for other windows. An explicit speaker and a clear
single-line question can also recover a missing listener. Unrecognized
speaker labels block guesses and voice propagation for the disputed cluster.
If someone in a voice group calls out to the very character that the app
would assign to that voice, the app drops the group's voice hints. This
also applies if the speaker check fails. A conflicting listener reported
by the model can block propagation after the check. Independent speaker
labels still apply.
Punctuation and roles are heuristics. Even an apparently complete pair can
be wrong. See [evaluation](scene-evaluation.md#episode-cast-and-dialogue-mapping).

### Forms of address

For supported targets the built-in context generator requests up to 40 well-supported directional
rules. Existing profiles start without rules. In the forms of address section of **Edit context**, choose a speaker, listener and form. The relationship field is optional.
For example, Jinshi can address Basen informally while Basen replies formally.
Rules belong to the saved season profile. Regenerating context replaces that profile,
including its rules. Review generated choices before relying on them.

With speaker identification or audio analysis enabled, matched lines carry
`listenerName`, `addressForm` and optionally `relationship`. These apply independently
of batch boundaries and history. No rule is inferred from rank alone. Unresolved
listeners and context-disabled translations receive no form. The dialogue pass can
mark group speech, quotations, sarcasm or deliberate changes of register as exceptions.
These judgments can be wrong.

For supported targets, the app checks common pronouns and possessives for
contradictions before publishing the live result. It skips ambiguous mixed forms and likely quotations
or plural audiences. A conflict triggers a single-line correction request at temperature
zero. For supported listener verb changes and a narrow formal address
case, the retry includes a proposed sentence. The model can confirm it or
keep the draft. This adds no separate review pass. The app accepts only
a narrow change to address and agreement with matching
word order, punctuation and protected terms. Otherwise it keeps the draft and records
a warning. This check cannot detect every verb-only or implied form of address.

## Concurrent changes during translation

The worker compares media and source identity and the set of tagged target
sidecars immediately before writing each translation. If they changed during
the request, it discards the draft and probes again. Check the new tracks
before retrying. The comparison uses file metadata, not a checksum of the
entire video. External writers are not locked. A manual re-translation
cannot silently switch to another source if its chosen track disappears.

Before translating, the worker rechecks prepared cue text, timings and audio
stream selection. It repeats affected stages when these change. Saved voice
intervals can still be realigned without processing unchanged audio again.
Inspection checks the media identity even when the selected source is a
sidecar. Request preview stays offline and cannot predict later live backend
selection, model-generated speakers or language confirmation.

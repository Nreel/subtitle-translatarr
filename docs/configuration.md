# Configuration

For a new installation, [follow the first-file walkthrough](../README.md#translate-one-file).
You can set everything needed for a first translation in the browser after
sign-in. Use this page to look up individual settings.

| I want to change… | Open in Settings |
| --- | --- |
| Which files get translated automatically | [Connections → Library monitor mode](#connections) |
| Which subtitle track to read and which language to write | [Language profile](#language-profile) |
| Which model translates and how many lines it sees | [Backends](#backends) |
| How the app finds cast information | [Metadata](#metadata-sources) |
| When the app builds character notes | [Queue](#queue) |
| Whether the app listens to audio | [Audio analysis](model-setup.md#4-connect-subtitle-translatarr-and-test-one-episode) |

The app saves settings in `DATA_DIR/settings.json`.
The **Search settings…** box on the Settings page searches every setting across all tabs
(including per-backend and metadata-provider fields); selecting a result switches to the
right tab, expands the relevant backend model tab, scrolls to the setting, and highlights it.
Secrets (backend API keys, Arr/Bazarr API keys, metadata credentials) are stored in that
file; the browser only receives redacted snapshots (`hasApiKey` flags, webhook URLs).

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `5760` | HTTP port the server listens on. |
| `HOST` | `0.0.0.0` | Bind address for the HTTP server. |
| `DATA_DIR` | `/data` in image; `./data` locally | Persistent data directory (`settings.json`, `state.json`). |
| `AUTH_USERNAME` | `admin` | Initial username seeded only when no stored credentials exist. |
| `AUTH_PASSWORD` | `admin` | Initial password seeded only when no stored credentials exist. |
| `TZ` | system timezone | Container timezone for logs/timestamps. |
| `FFMPEG_PATH` | PATH discovery | Optional explicit path to ffmpeg (ffprobe is resolved alongside it). |
| `COOKIE_SECURE` | unset | Set to `1` to always add `Secure` to the session cookie (TLS/reverse proxy). |

Changing `AUTH_USERNAME`/`AUTH_PASSWORD` after first load does not change stored
credentials; use **Settings → Account** or reset the data directory.

## Settings sections

### Language profile

- **Target language** — output language code. Required for
  translation/context generation.
- **Source languages** — ordered priority list used to auto-select a source subtitle track
  per file. Lower entries are fallbacks; if a higher-priority language only has
  non-dialogue (signs/songs/forced/commentary) tracks, selection falls back to the next
  language before using those as a last resort. When no configured language matches, an
  untagged subtitle track (missing/`und` language metadata, common in older and anime
  releases) is handled by `untaggedSubtitleMode`: with `guess` (default) its language is
  guessed from subtitle text and used for selection/target detection/translation; with
  `skip` it is not auto-selected and the file reports no source-language subtitle track.
  Empty list means only manually selected tracks can be queued.
  Simplified and Traditional Chinese are independent source priorities.
  Add generic Chinese last for tracks with no script specified. Put it first
  to accept either script in ordinary track order. Older releases saved only
  one of these choices. Add the missing choices again and rescan titles if
  the original labels were unrecognized. This distinction applies to subtitle
  selection. Audio pairing and existing target detection use the base language.
- **Subtitle track preference** (`languageProfile.trackPreference`, default `standard`) —
  decides among multiple tracks sharing the same source language:
  - `standard` — prefer normal dialogue; avoid SDH/HI when a standard dialogue track
    exists; forced/commentary/signs/songs/credits are treated as non-dialogue.
  - `sdh` — prefer hearing-impaired/SDH dialogue when available (falls back to other
    dialogue/unknown tracks).
  - `dialogue` — prefer any dialogue track, treating SDH and normal dialogue equally.
  - `first` — first matching track in file order, ignoring subtitle type (legacy
    `preferDialogue:false` migrates to `first`).
  Ties still pick the first track in file order: embedded streams ordered by stream
  ordinal, then sidecar files alphabetically. Manual track selection on a title page
  always overrides this setting.
- **How the app sends source language to LLM** (`languageProfile.sourceLangMode`,
  default `tag`) — choose which source language is sent to the LLM in translation
  prompts (`{{source}}`) and context generation:
  - `tag` — use the language from the selected subtitle track metadata or sidecar
    filename. This mode never performs LLM language guessing or LLM language checks;
    untagged tracks can still use app-level detection only (see below) or be skipped.
  - `guess` — use the app's language detection on the subtitle lines, even if the track
    tag says otherwise. Selecting this mode unlocks **Use LLM for language checks**.
  When the chosen source is unavailable (missing tag or inconclusive guess), the other
  is used as a fallback.
- **What action should be performed when a track's subtitle language is not tagged
  (undefined)** (`languageProfile.untaggedSubtitleMode`, default `guess`) — behavior
  for embedded tracks and sidecars with no usable language metadata (missing/`und` tag
  and no filename language token). `guess` runs app language detection on subtitle text
  (even while `sourceLangMode` is `tag`); the detected language participates in
  source-language priority matching and target-subtitle detection, so a guessed
  non-target track can be queued and a guessed target track is recognized as an existing
  target subtitle. When `sourceLangMode` is `tag`, this is **app-level detection only**
  and no LLM confirmation is called. If detection is inconclusive, the untagged track
  stays an unknown-language fallback. `skip` ignores untagged tracks for automatic
  selection, leaving the file with `selectionReason: "no-source-track"` and
  context/translation skip reason `No source-language subtitle track available`.
  Manual track selection on a title page still overrides this setting. In `guess`
  mode, untagged scans/probes sample a short subtitle preview; in `skip` mode untagged
  text detection is skipped.
- **Use LLM for language checks — confirm source language before translation and verify
  target subtitles** (`languageProfile.sourceLangLlmConfirm`, default `false`) —
  unlocked in **Settings → Language profile** only when **How the app sends source
  language to LLM** is `guess`; with `tag` it is hidden/disabled and normalizes to
  `false`. Off by default. When enabled, each translation job samples up to 10 dialogue
  lines (max 800 chars) from the selected track and asks the translation backend to
  identify the actual language immediately before translating that track; the validated
  language overrides the app's guess for the translation prompt, an unusable or
  unsupported reply falls back to the app guess, and a backend/request failure is handled
  like a translation backend failure. The same setting also makes target-subtitle
  verification use the LLM instead of app-level detection (LLM answers are cross-checked
  against app detection; see below). Source confirmation remains lazy per translation
  job: scans, queueing and context generation do not call the LLM for it.
- **Identify speakers and listeners before translation** (`languageProfile.identifySpeakers`,
  default `false`) — see [speaker identification](#speaker-identification) for the
  offline preparation, model pass and automatic agreement check where supported.
- **Check existing target-language subtitles** (`languageProfile.verifyTargetSubtitles`,
  default `false`) — when enabled, a `verify` (language-check) job runs for scanned files
  that already have target-language subtitle tracks (sidecars and/or embedded tracks).
  It reads the target track text and compares actual language against the configured
  target language: default identification is app-level detection across the full
  supported language list; when **Use LLM for language checks** is enabled, the LLM
  identifies the language and app-level detection cross-checks its answer (an LLM answer
  that claims the target language while app detection points at another language is
  reported `ambiguous`, not verified). Results (`verified`, `mismatch`, `ambiguous`,
  `unknown` with per-track `appDetected`/`llmDetected`/`detectedBy`) are stored on the
  file, shown on the episode card, reported as `verify-*` queue events in Queue history
  and the status bar, and linked to the episode. Verification runs when enabled, on
  scans/webhooks/Bazarr rescans/Arr sync/startup reconciliation, after target-language
  translation completion/recovery, and when target profile/mode/media/target-track inputs
  change; it is removed when disabled or when no target subtitle remains. Verified
  mismatches can be queued from **Queue → Queue language mismatches** or the episode
  card's **Queue mismatch translation** button; existing mismatched sidecars are moved
  aside to `.mismatch-<timestamp>.bak` after a successful replacement, never overwritten.
- **Target verification scope** (`languageProfile.verifyTargetScope`, default
  `monitored`) — when target verification is enabled, chooses which episodes are checked:
  `monitored` (UI: **Only monitored episodes**) checks only titles/files whose
  Sonarr/Radarr monitored flag is not `false` (missing monitored flags count as
  monitored; independent of `library.monitorMode`); `all` (UI: **All episodes**) checks
  every scanned file with target subtitles including unmonitored ones. Switching to
  `monitored` removes queued/running verification jobs for files outside scope; newly
  monitored files are scheduled on evaluation/sync. Invalid values normalize to
  `monitored`.
- **Language check prompt** (`languageProfile.sourceLangLlmPrompt`, default empty) —
  editable system-prompt template for the LLM language checks (source confirmation and
  target verification), capped at 12,000 chars (CRLF normalized, trimmed; empty uses the
  built-in default exposed as `promptDefaults.sourceLangLlmPrompt`). Placeholders:
  `{{tag}}` — the selected track's metadata/filename language tag or `unknown`;
  `{{languages}}` — supported language codes and names. The user message JSON is
  `{ "track_tag": "...", "lines": [...] }`; the expected reply is only
  `{"language":"<code or name>","language_name":"<English name>"}`. The app accepts
  supported codes/names; on invalid answers source confirmation falls back to the app
  guess and verification falls back to app detection. The UI shows **Reset to default**
  and the prompt help guide.
- **Output format** — `ass` (default) or `srt`; output is always a sidecar next to the
  video.
- **Track preview lines** — number of lines requested by the UI track preview (default
  100; `0` means all; bounded to 100,000).
- Saving a changed language profile records a `language-profile-changed` notification
  event and shows an inline **Requeue items** prompt in Settings → Language profile so
  existing work can be requeued for the new target language/profile (see
  [Queue actions](queue-and-backends.md#queue-actions)).

### Backends

Backends form an ordered priority list. Fields:

| Field | Meaning |
| --- | --- |
| `name` | Display name (default `Backend N`). |
| `baseUrl` | OpenAI-compatible API root; normalized (bare host gets `http://` for loopback, `https://` otherwise, empty path becomes `/v1`). |
| `apiKey` | Optional Bearer key. Empty/omitted keeps stored key; explicit empty clears. Never returned by snapshots. |
| `model` | Model ID; blank uses first chat model reported by the endpoint. |
| `enabled` | Disabled backends are skipped by the pool. |
| `contextMode` | `system` (default, **Every prompt**), `window` (**Conversation**), or `none` (**No context**) — see [Translation pipeline](translation-pipeline.md). |
| `historyLines` | 2–60 (default 12): previous source/target pairs retained in `window` mode. |
| `maxLines` | 1–50 (default 8): maximum subtitle lines per translation request. |
| `contextTokens` | `null` (auto) or 1024–1,000,000: app-side loaded context cap used for batch/context calculations. |
| `temperature` | `null` (model default) or 0–1. |
| `topP` | `null` or 0–1. |
| `topK` | `null` or 0–1000 integer (provider extension, dropped if rejected). |
| `presencePenalty`, `frequencyPenalty` | `null` or −2 to 2. |
| `seed` | `null` or 0–2147483647 integer. |
| `extraJson` | String up to 4,000 chars; JSON object merged into each `chat/completions` body. Reserved keys `messages`, `model`, `stream`, `response_format`, `max_tokens`, `max_completion_tokens` are rejected. |
| `systemPrompt` | Translation system-prompt template up to 12,000 chars. Empty uses the built-in default, which tells the model to follow the translation brief on every line (character details for pronouns, gender agreement, forms of address and names; glossary and do-not-translate terms exactly as written). Supports `{{source}}` (source language), `{{target}}` (target language) and `{{context}}` (formatted title/season brief, characters, glossary, style and notes; replaced with empty text when context mode is `none` or no profile exists, or when the profile's target language differs from the current target). The built-in default is returned as `promptDefaults.systemPrompt` in the settings snapshot and shown prefilled in the Translation tab. |
| `contextSystemPrompt` | Context/glossary generation system-prompt template up to 12,000 chars (CRLF normalized to LF and trimmed). Empty/whitespace-only uses the built-in default `DEFAULT_CONTEXT_SYSTEM_PROMPT`. Supports case-insensitive `{{source}}`, `{{target}}` and `{{metadata}}` placeholders (whitespace allowed inside braces). The default is returned as `promptDefaults.contextSystemPrompt` in the settings snapshot and shown prefilled in the Context / glossary tab. Does not change context sampling settings (`contextSettings`). |
| `reasoning` | `off` (default), `low`, or `default` (provider default). |
| `contextSettings` | Independent context/glossary sampling scope with the same sampling fields (`temperature`, `topP`, `topK`, `presencePenalty`, `frequencyPenalty`, `seed`, `extraJson`, `reasoning`); editable in the **Context / glossary** tab. |

The Backends UI shows shared runtime fields (Name, Base URL, API key, Model, Context mode,
History lines, Max lines per request, Context budget) and two model-settings tabs:

- **Translation** — edits the backend's top-level sampling fields and the **System prompt**
  template. The template is shown in an editable textarea with **Reset to default** and a
  **How to edit the system prompt** expandable guide. Placeholders: `{{source}}`, `{{target}}`,
  `{{context}}`. Including `{{context}}` makes the app prepend the strict brief label
  `Translation brief and terminology rules (follow strictly; use character gender, relations, role and speech to choose pronouns, gender agreement and forms of address, and keep names, terms, register and style exactly as specified):`
  with straight rules to use character details and keep glossary/no-translate terms
  exactly as written. Keep the JSON-reply contract (`"history"`/`"lines"` user JSON and
  `{"1":"..."}` reply) because replies are validated as numbered JSON; leave out
  `{{context}}` to send no context at all, and use Reset/blank to restore the built-in
  prompt. The plain-text fallback for servers that reject JSON response formats keeps its
  built-in numbered-line system contract.
- **Context / glossary** — edits `contextSettings` for context/glossary generation jobs
  and the backend's **Context / glossary system prompt** template (`contextSystemPrompt`).
  The template is shown in an editable textarea with **Reset to default**, visible
  placeholder help and an expandable **What corresponds to what in this prompt** guide.
  Placeholders: `{{source}}` (source language name, or `the source language`),
  `{{target}}` (target language name, or `the target language`) and `{{metadata}}` (dynamic
  metadata instructions paragraph — metadata-aware when title metadata is supplied,
  subtitle-lines-only otherwise; metadata itself and the sampled lines are sent separately
  in the user message JSON). Keep the JSON-only reply contract with keys `synopsis`,
  `genre`, `tone`, `setting`, `characters` (`{source, target, gender, role, relations,
  speech, notes}`), `glossary` (`{source, target}`) and `noTranslate` (array of strings);
  `relations` and `speech` are plain strings. The structured `response_format` and its
  fallbacks remain app-controlled. Reset/blank restores the built-in default; customising
  the prompt does not change `contextSettings`. Profiles whose `targetLang` differs from
  the current target language are marked stale in the title UI and are not sent to the
  translation LLM; auto context regenerates them.

Each tab provides:

- **Thinking** select (`Off — default (fastest)`, `Low — some deliberation`,
  `Provider default`).
- **Advanced sampling** details: Temperature (`Model's default` or 0–1), Top P, Top K,
  Presence penalty, Frequency penalty, Seed, Extra JSON.
- **Translation preset** / **Context/glossary preset** — sets temperature `0.2`, top_p
  `0.95`, clears top_k/penalties/seed/extra JSON; if the current model matches a built-in
  model preset (Gemma 4), the model preset is applied instead.
- **Apply model preset** — applies the built-in preset for the current model or shows an
  error toast if none matches.
- **Reset to model defaults** — clears sampling fields (model defaults), keeps thinking
  choice.

Model presets are defined once in `src/core/model-presets.js` and exposed to the browser
through the settings snapshot (`modelPresets`). Currently:

- **Gemma 4** (`/gemma[-_ ]?4(?![0-9])/i`): temperature `1.0`, top_p `0.95`, top_k `64`
  (Google's recommended sampling; keep thinking off).

On the first save of a new Gemma 4 connection, leaving **Translation →
Advanced sampling** blank applies these three values automatically.
A custom sampling value (including zero), seed, penalty or Extra JSON
skips the automatic preset. Saved backends, subsequent resets and
context generation are unaffected. Select the exact model ID before
saving so the app can recognize it.

Global `context` settings remain as a fallback when a backend has no `contextSettings`
object; per-backend values take precedence for context jobs.

Small **?** badges next to Context mode, History lines, Max lines per request and Extra
JSON explain these settings on hover/keyboard focus. The Translation **System prompt**
editor includes a plain-language placeholder guide and a **How to edit the system prompt**
expandable note; the **Context / glossary** prompt editor mirrors this with visible
placeholder help and a **What corresponds to what in this prompt** expandable guide.
Both prompts are indexed by **Search settings…** under Backends.

Note: the settings snapshot exposes the built-in prompt defaults as
`promptDefaults.systemPrompt`, `promptDefaults.contextSystemPrompt` and
`promptDefaults.sourceLangLlmPrompt`; per-backend snapshots include the normalized
`systemPrompt` and `contextSystemPrompt` fields (plus `contextSettings`) and round-trip
them through `PUT /api/settings`. The language-profile prompt/verification fields
(`sourceLangLlmConfirm`, `sourceLangLlmPrompt`, `verifyTargetSubtitles`) round-trip
through `languageProfile`.

**Backend online check interval** (UI: **Settings → Backends → Backend online check
interval (seconds)**, setting key `queue.backendCheckSeconds`) — 5–300 seconds, default
**60 seconds**. Used both for background idle backend availability probes and for
re-probing when all backends are unavailable and jobs are waiting; waiting jobs resume
automatically when a backend comes online. New queued jobs are tried immediately.
Legacy `retrySeconds` values migrate on load (clamped 5–300, fallback 60). The setting
key stays under `queue` in `settings.json` even though it is edited on the Backends tab.

### Queue

Automatic translation queueing has no separate toggle: it follows the
[library monitor mode](#connections) (`monitored`/`all` queue automatic work for eligible
items; `none` is manual-only). **Auto context** remains its own setting and still respects
monitor-mode eligibility.

- **Auto context** (`queue.autoContext`) — automatically queue context/glossary
  generation for every title and season that needs translation and lacks a saved profile
  for the **current target language** (no profile, `profile.targetLang` missing, or it
  differs from `languageProfile.targetLang`). Runs on title/file events, Arr sync and
  scans, startup reconciliation, and when the target language changes or auto context is
  enabled. Movies/unseasoned titles use the title-wide `default` profile. Seasons whose
  files are all excluded by the library monitor mode are not queued by auto context;
  manual context generation still works.
- **Queue actions** — **Clear queue** removes all active jobs; **Clear history** clears
  completed job history and the event feed while leaving the active queue, titles, and
  contexts untouched; **Requeue items** clears active jobs and queues missing translations
  for the current library monitor mode and current language profile (including an
  auto-context sweep when Auto context is enabled). Manual **Queue missing translations**
  / per-file queueing still work in `none` mode, and those manual bulk jobs
  (`userQueued`) are protected from monitor-mode pruning until cancelled, a target
  subtitle appears, or the file/title is deleted. See
  [Queue actions](queue-and-backends.md#queue-actions).
- **Concurrency** — fixed at `1`: one LLM job/request at a time.

### Status bar

- **Notification display duration** (`statusBar.notificationSeconds`) — 1–300 seconds,
  default **10 seconds**. Controls how long transient status-bar notifications stay visible:
  incoming webhooks, Bazarr `scan-disk` integration results, queue events, translation
  warnings, and UI action/error notifications. Each notification row shows a shrinking
  countdown bar and remaining seconds. Routine steps update the active job row. The latest
  result for a job replaces its previous success notice. Errors remain separate and
  Queue → History keeps detailed events. Persistent progress/status rows (running job, background file
  scan, per-title rescan, recovery, waiting/queued/idle states) are not affected by this
  duration setting. Scan start/completion/cancellation/failure events also feed the
  bottom-right status bar and Queue tab indicators.
- **Visibility toggles** (`statusBar.show`) — each defaults to `true`; turning one off
  hides that category in the bottom-right status bar (underlying events/jobs still exist
  and the duration setting still applies to transient notifications):
  - `jobs` — **Active job & recovery progress**
  - `scans` — **Disk scans** (background and per-title scans)
  - `status` — **Waiting / queued / idle status**
  - `webhooks` — **Webhook events**
  - `integrations` — **Integration events** (e.g. Bazarr `scan-disk`)
  - `queue` — **Queue events**
  - `notifications` — **App notifications** (e.g. `file-updated`,
    `language-profile-changed`, UI action/error notifications)
  
  Missing or invalid values load as `true`; existing settings files migrate with all
  categories enabled.

### Metadata sources

Select one or more providers for title metadata / context generation. With multiple providers, the app looks for matching titles and release years and combines up to three sources. For anime, AniList provides character details and TVmaze can add cast names.

| Provider | Credentials | Best for |
| --- | --- | --- |
| AniList | None | Anime synopsis, genres, tags, structured characters (gender/age/role/aliases/description). |
| Jikan (MyAnimeList) | None | Anime/manga synopsis, genres, themes, characters; rate-limited. |
| TMDB | API key or v4 read token | Movies/TV overview, genres, keywords, cast, episode details and guest characters when included in season data. |
| TVmaze | None | TV series/episode summaries, genres, cast. |
| OMDb (IMDb) | API key | Movie/series plot, genre, director/writers. |

Metadata credentials are stored per provider; UI credential fields are submitted as a
provider→field map and empty values clear that field. Multi-provider results merge into a
single combined metadata record for context generation.

**Availability monitoring.** Settings → Metadata has a **Check interval (seconds)** field
(`metadata.checkIntervalSeconds`, default `300`, `0` disables background checks, clamped
`60–86400`). Selected providers are pinged with lightweight requests (AniList tiny GraphQL
query, Jikan `/anime/1`, TMDB `/configuration`, TVmaze `/shows/1`, OMDb single-item
lookup). Each provider card shows an **Available / Unavailable / Not checked** badge, last
checked time, latency, next check time and any error, plus a **Test** button that uses
typed (unsaved) credentials or the saved credentials when blank
(`POST /api/metadata/test`). Safety guards: single-flight per provider, sequential probes
with a 150 ms gap, 8 s timeout, jitter, exponential failure backoff up to 24 h, and manual
Test limited to once per 5 s per provider.

### Connections

- **Library monitor mode** (`library.monitorMode`, select `arr-monitor-mode` in
  Settings → Connections, saved by `arr-monitor-mode-save`) — controls which
  Sonarr/Radarr items are eligible for automatic work. This replaces the former
  **Auto translate** toggle: automatic translation queueing now relies solely on this
  setting, while **Auto context** remains its own setting and also respects monitor-mode
  eligibility:
  - `monitored` (**Only items monitored in Sonarr/Radarr (default)**) — only titles and
    files marked monitored in Sonarr/Radarr are auto-queued. A title or file explicitly
    marked unmonitored is excluded; a missing/unknown monitored flag is treated as
    monitored for backward compatibility.
  - `all` (**All items in Sonarr/Radarr**) — every title/file is eligible regardless of
    the monitored flags.
  - `none` (**None — manual queueing only**) — automatic translation/auto context do not
    queue, and automatic active jobs for unmonitored work are pruned. Manual actions
    (per-file manual track queueing, **Queue missing translations**, title **Queue
    missing**, **Queue selected**, explicit context generation) still work in `none` mode.
  
  Webhooks and API sync carry `monitored` flags from Sonarr/Radarr. When a file or title
  becomes ineligible, automatic active translation jobs for its files are pruned (`File
  is not monitored`) while manual jobs and user-queued bulk jobs (`userQueued`) are
  protected from monitor-mode pruning until cancelled, a target subtitle appears, or the
  file/title is deleted. When an item becomes newly monitored/eligible, scanned files are
  auto-queued for translation (and auto context when enabled); unscanned files are
  fast-scanned first and then queued. Saving a new monitor mode reconciles all titles.
  `POST /api/queue/requeue` and the Queue page **Requeue items** honor the current mode
  and language profile. Automatic work also reacts to file updates/upgrades/redownloads
  and monitoring changes in both Sonarr and Radarr.
  Sonarr/Radarr webhook events cover adds, imports/upgrades, renames, and deletes; they
  do **not** emit a webhook for a monitored/unmonitored-only toggle or a Season Pass.
  While a Sonarr/Radarr API connection (URL + API key) is configured, the app therefore
  also runs a full library sync on `arr.checkIntervalSeconds` (UI:
  **Settings → Connections → Arr sync & availability check interval (seconds)**; the same
  interval as Arr health probes, no extra setting; `0` disables both). Each periodic sync
  pulls all series/movies and episode/movie file metadata from Sonarr/Radarr to pick up
  newly added titles, monitored/unmonitored changes (including new monitored
  series/seasons/episodes), file updates/renames/path changes, and upstream deletions;
  it then prunes automatic work for newly ineligible files and queues/fast-scans newly
  eligible files exactly like webhooks. Sync runs at the exact interval (no jitter),
  single-flight, and never overlaps an in-flight startup/manual sync. Each source sync
  that changes monitored state or gains/loses titles/files records a `monitor-sync`
  integration event; unchanged polls record nothing. Without an API connection, only
  webhook lifecycle events update monitored flags.
- **Sonarr/Radarr/Bazarr API connections** — URL + API key used for library sync
  (Sonarr/Radarr) and Bazarr `scan-disk` notifications; keys are stored separately from
  webhook tokens.
- **Webhook URLs/tokens** — per-source URLs (`/hooks/sonarr/<token>`, etc.) shown in the
  UI; **Regenerate** replaces one source token and invalidates the old URL immediately.
- **Path mappings** — `{ from, to }` prefix mappings applied to paths reported by the Arr
  stack. Longest matching `from` prefix wins; backslashes are normalized to `/`; mappings
  can map remote host paths to container paths (e.g. `/mnt/media/tv` → `/media`).
- **Arr sync & availability check interval (seconds)** (`arr.checkIntervalSeconds`,
  input `arr-check-interval`, saved by `arr-check-interval-save`) — one interval that
  governs two background jobs for the configured Arr API connections:
  1. **Availability monitoring and tests** — each API connection card shows **Alive /
     Unavailable / Not checked** health and a **Test** button that uses the typed
     (unsaved) URL/API key or the saved connection when blank
     (`POST /api/arr/test`). Sonarr/Radarr probe `GET /api/v3/system/status`; Bazarr
     probes `GET /api/series?start=0&length=1`. Background probes use the same anti-spam
     guards as metadata monitoring (single-flight, sequential 150 ms gap, jitter,
     failure backoff up to 24 h, manual Test cooldown 5 s).
  2. **Periodic full Sonarr/Radarr library sync** — runs only when a Sonarr/Radarr URL
     + API key are configured. It pulls all titles/files, newly added series/movies,
     monitored/unmonitored changes (including Season Pass and new monitored
     series/seasons/episodes), file updates/paths, and upstream deletions; it prunes
     automatic work for newly unmonitored items and auto-queues newly eligible scanned
     files (fast-scanning newly eligible unscanned files first). This is required because
     Sonarr/Radarr do **not** emit webhooks for monitored-state-only changes or Season
     Pass. Periodic sync runs at the exact interval (no jitter), single-flight, and
     never overlaps startup/manual sync; each source sync that changes monitored state
     or gains/removes titles/files records a `monitor-sync` integration event (unchanged
     polls record nothing).
  Default `120` seconds (2 min); values clamp to `60–86400`; `0` disables **both**
  availability probes and periodic sync. Changing the interval restarts both schedules.
  Startup sync, manual **Pull from Sonarr/Radarr**, and the periodic refresh all behave
  identically; without an API connection only webhooks update monitored flags.
- **Bazarr API test** — `POST /api/bazarr/test` also validates URL/key with
  `GET /api/series?start=0&length=1` and returns `{ ok, total, error }` (kept for
  compatibility).

### Account

Change username/password after verifying the current password. A username-only change
keeps the stored password hash; a password change re-hashes with a fresh salt and issues a
new session cookie.

## `settings.json` structure

Defaults (normalized on load/save):

```json
{
  "version": 2,
  "languageProfile": {
    "targetLang": null,
    "sourceLanguages": [],
    "preferDialogue": true,
    "trackPreference": "standard",
    "sourceLangMode": "tag",
    "untaggedSubtitleMode": "guess",
    "identifySpeakers": false,
    "audioSpeakers": false,
    "japaneseSpeech": false,
    "preferMatchingAudio": false,
    "audioMismatch": "analyze",
    "audioOffline": "text",
    "sourceLangLlmConfirm": false,
    "sourceLangLlmPrompt": "",
    "verifyTargetSubtitles": false,
    "verifyTargetScope": "monitored"
  },
  "output": { "format": "ass" },
  "preview": { "lines": 100 },
  "library": { "monitorMode": "monitored" },
  "statusBar": {
    "notificationSeconds": 10,
    "show": {
      "jobs": true,
      "scans": true,
      "status": true,
      "webhooks": true,
      "integrations": true,
      "queue": true,
      "notifications": true
    }
  },
  "queue": {
    "autoContext": true,
    "concurrency": 1,
    "backendCheckSeconds": 60
  },
  "context": {
    "temperature": 0.2,
    "topP": null,
    "topK": null,
    "presencePenalty": null,
    "frequencyPenalty": null,
    "seed": null,
    "extraJson": "",
    "reasoning": "off"
  },
  "backends": [],
  "metadata": { "providers": ["anilist"], "credentials": {}, "checkIntervalSeconds": 300 },
  "arr": {
    "checkIntervalSeconds": 120,
    "pathMappings": [],
    "tokens": { "sonarr": null, "radarr": null, "bazarr": null },
    "sonarr": { "url": null, "apiKey": "" },
    "radarr": { "url": null, "apiKey": "" },
    "bazarr": { "url": null, "apiKey": "" }
  },
  "auth": null,
  "sessionSecret": null,
  "ffmpegPath": null
}
```

Normalization rules include:

- Language codes uppercase; source languages de-duplicated and never equal to target;
  `languageProfile.sourceLangMode` allows `tag` (default) or `guess`, unknown/missing
  values normalize to `tag`. `languageProfile.untaggedSubtitleMode` allows `guess`
  (default) or `skip`, unknown/missing values normalize to `guess`.
  `sourceLangLlmConfirm` defaults to `false` (only `true` enables; normalized to
  `false` in `tag` mode); `sourceLangLlmPrompt` is CRLF-normalized, trimmed, capped at
  12,000 chars and defaults to empty; `verifyTargetSubtitles` defaults to `false` (only
  `true` enables); `verifyTargetScope` accepts `monitored` (default) or `all`, with any
  other value normalizing to `monitored`.
- Output format allowed `ass` or `srt`; preview lines clamped 0–100,000; status bar
  notification duration clamped 1–300 seconds (default 10); `statusBar.show` categories
  (`jobs`, `scans`, `status`, `webhooks`, `integrations`, `queue`, `notifications`) are
  booleans defaulting to `true` when missing/invalid.
- Library monitor mode allowed `monitored`, `all`, or `none`; unknown/invalid values
  normalize to `monitored`.
- Queue concurrency always 1; backend check interval clamped 5–300 seconds.
- Check intervals (`metadata.checkIntervalSeconds` and `arr.checkIntervalSeconds`,
  UI **Arr sync & availability check interval (seconds)**) default to 300 and 120 seconds respectively.
  Positive values clamp to 60–86400 seconds; `0` disables background checks. For
  `arr.checkIntervalSeconds`, `0` disables both Arr availability probes and the periodic
  full Sonarr/Radarr library sync (new titles, monitored/unmonitored state, file
  updates/deletions, prune/queue eligible work).
- Backends normalized/clamped per field; unknown fields ignored; existing API keys
  preserved when omitted from a settings update.
- Context sampling temperature 0–1 (default 0.2); penalties −2…2; seed integer
  0…2147483647; Extra JSON trimmed/capped 4,000 chars.
- Arr connection URLs normalized via `normalizeArrUrl`; invalid URLs reject the save.
- Metadata providers limited to known provider IDs, de-duplicated, fallback `anilist`.

## Context profile fields and limits

Generated or edited per season of a title (`title.contexts[seasonKey].profile`; season
keys `"1"`, `"2"`, `"0"` for specials, `"default"` for movies/unseasoned files; legacy
single-title `title.context` is migrated on load):

| Group | Fields / defaults / limits |
| --- | --- |
| Story | `synopsis` (2000 chars), `genre` (200), `tone` (200), `setting` (1000), `notes` (4000). |
| Characters | Up to 100: `source`, `target` (200 each), `gender` (60), `role` (150), `relations`, `speech`, `notes` (400 each). |
| Glossary | Up to 500: `source`, `target`, `preserve` (forces target = source), `caseSensitive`. |
| No-translate | Up to 200 unique terms (case-insensitive dedupe). |
| Style | `formality`: `default`/`formal`/`informal`; `register` (200); `profanity`: `default`/`keep`/`soften`; `keepLineBreaks` (default true); `maxLineChars` 20–500 or null. |
| Window | `previousLines` 0–30 (default 12), `followingLines` 0–30 (default 3), `maxChars` 0–20,000 (default 4,000), `sceneGapSeconds` 0.5–30 (default 3), `resetContinuityAtScene` (default true). When `maxChars` is tight, truncation drops neighbor source lines first, then notes/synopsis and the translation brief, then style, before trimming characters, glossary and do-not-translate terms. |
| Meta | `targetLang`, `updatedAt`. A profile whose `targetLang` differs from the current target language is not applied to translation (auto context regenerates it; the UI marks it stale). |

Context generation uses metadata + sampled subtitle lines; defaults to context sampling
temperature 0.2 and an 8192-token output budget, and degrades `json_schema` →
`json_object` → plain JSON if a backend rejects/truncates structured replies.

## Secret handling

- Backend/Arr/metadata API keys are stored plaintext in `settings.json` inside `DATA_DIR`
  (protect filesystem permissions/backups); snapshots only expose `hasApiKey`/`configured`.
- Webhook URLs/tokens are displayed to authenticated users and are equivalent to
  credentials; regenerate if leaked.
- The session signing secret is random per installation and cached in `settings.json`.
- `.env` and `data/` are gitignored; never commit runtime data or keys.

### Speaker identification

**Settings → Audio analysis** manages the pyannote service URL, masked token and
automatic health checks. The check interval defaults to 300 seconds, accepts 60–86400
and uses 0 to disable polling. Test connection checks the displayed address without
sending audio. The device badge shows the device used by Inference Server.

Set the subtitle server environment variable `AUDIO_ANALYSIS_REVISION` (default
`community-1`) to a new identifier after changing models or analysis options at
the same address. Restart the app to use the new [voice cache revision](audio-analysis.md#saved-voice-timings).

**Use speech for translation** (`languageProfile.japaneseSpeech`, default false)
uses [speech recognition on the audio service](audio-analysis.md#speech-for-translation).
The historical key is retained for compatibility. Subtitles supply timings.
The first supported tagged audio stream supplies speech. **Prefer matching audio
and subtitle languages** (`languageProfile.preferMatchingAudio`, default false)
prioritizes matching allowed subtitles and audio when speech is on.
Enabled independently of voice matching. The same `audioOffline` policy controls retries.
The subtitle server expects Qwen3-ASR-1.7B at revision
`7278e1e70fe206f11671096ffdd38061171dd6e5`. Set `AUDIO_SPEECH_MODEL` and
`AUDIO_SPEECH_REVISION` together for [another speech model](model-setup.md#change-the-speech-model).
Both identify cached transcripts even when Inference Server is offline.
The supplied Compose files pass these variables and `AUDIO_ANALYSIS_REVISION`
to the app. Recreate the container after editing its environment. An alternate
model with no matching revision configured locally falls back to text with a
warning because waiting cannot repair the local configuration. When a valid
configuration differs from the model currently served, the chosen offline
policy still applies.
Settings → Audio analysis shows the expected model. For `whisper-tiny`
the app skips Cantonese and sends no vocabulary hints.

**Use audio to identify speakers** (`languageProfile.audioSpeakers`, default false)
includes dialogue identification. Add the audio language to **Source languages**.
The app prefers matching subtitles among allowed languages. If none match,
`audioMismatch` defaults to `analyze` (usual subtitles with audio), with alternatives
`text` (usual subtitles only) and `skip` (skip automatic selection). When the service
is unavailable, `audioOffline` defaults to `text` or can be set to `wait`.
See [setup and limitations](audio-analysis.md) for the service URL and token.


In Settings → Language profile, **Identify speakers and listeners before translation**
(`languageProfile.identifySpeakers`, off by default) adds a dialogue pass to each queued
translation with an available cast and context enabled. The server can read subtitle
labels while your model is offline. The model receives text and [episode cast candidates](translation-pipeline.md#episode-cast-matching), no audio.
Open a character under **Edit context** to correct gender, relationships or how they speak.
Even with the extra pass off, a matching subtitle label can trigger speaker and listener
agreement checks for supported targets when context is enabled. The app requests one correction at temperature
zero for a flagged line and reports unresolved wording in Queue history.
Use **Keep original wording** for glossary terms that should stay unchanged.

Where supported, configure address preferences by season in **Edit context** under forms of address. Enable dialogue or audio identification and a context mode
that supplies the cast. [Address rules and exceptions](translation-pipeline.md#forms-of-address)
explain what is checked. Custom context prompts can return `addressRules` explicitly
in JSON. The default context prompt requests them automatically for supported targets.

# Changelog

Versions follow semver.

## 2.16.0

- New Gemma 4 connections get the tested translation preset when advanced sampling
  is blank. Existing settings and separate context generation settings stay intact.
- Glossary retries keep unrelated lines and accept a change only when terminology
  improves without losing another protected term in the same batch and cue.
- More reliable speaker matching handles spacing and punctuation in unique names
  and rejects contradictory voice assignments. Russian agreement checks keep
  the draft for tentative identities and report the uncertainty in History.
- The repository Compose template now requires AUTH_PASSWORD in .env. Your existing
  saved login stays unchanged. Keep your current Compose file if it already works.
- A shorter setup guide covers local Gemma, queued imports while your PC is offline,
  and a minimal Compose install. See the workflow guide for optional audio and automation.
- Includes the translation research through study 45. Experimental speech selection,
  automatic source replacement and general second-pass rewriting remain disabled.

## 2.15.3

- Scroll the Queue page to load older activity. Desktop column headings stay
  visible, and **Back to top** returns you to active jobs.
- Read history on phones without swiping sideways. The status bar wraps
  onto more lines, and Settings help bubbles stay within the screen.
- Preview Subtitle Translator and Inference Server in the README gallery.
  The updated setup guides include model folders, access tokens and a
  complete Docker Compose example.

## 2.15.2

- Run speech recognition on a CPU in Docker Compose with the new
  `compose.cpu-asr.yaml` file in `inference-server.zip`.
- Follow separate setup instructions for native Linux, Windows, Linux
  containers and Docker Desktop with WSL 2. The guide covers model mounts,
  connecting services on separate hosts, upgrades and rollback.
- Verified voice detection and transcription with a GPU in Docker Desktop
  using WSL 2. When Windows apps share the GPU, the container can report
  more free memory than is available. Check host GPU usage before loading
  models. The test ran with other models stopped.

Existing installations can keep their configuration. Download the updated
companion ZIP for the CPU Compose option. Translation behavior is unchanged
from v2.15.1.

## 2.15.1

- Save Simplified and Traditional Chinese as separate source priorities.
  Recognize more script labels and avoid false subtitle classifications
  from video titles, style names and language tags.
- Check for changed media, subtitles and audio selections before using
  prepared evidence or writing a translation. Improve interrupted repairs,
  verification retries and cancellation cleanup.
- Protect Arr sync from stale responses, handle shared episodes and missed
  file deletions, and avoid false upgrades when file ID types differ.
- Pass model and revision settings through Compose. Follow the new README
  diagrams to choose a text-only or audio-assisted workflow.

After upgrading, refresh the browser and re-add any source language dropped
by older versions. Rescan titles with previously unrecognized labels.
The v2.15.0 Inference Server remains compatible and needs no update.

## 2.15.0

- Share one GPU across voice analysis, speech recognition and translation.
  Choose Automatic, Memory saving, Performance or External in Inference Server.
  Existing setups keep Performance mode. Local PolyStrata control is opt-in.
- Support multilingual speech, optional matching audio and subtitle languages,
  and multilingual Whisper Tiny as an alternative to Qwen3-ASR.
- Inspect episode audio results and preview the first translation request.
  Choose whether to reuse or refresh analysis when retranslating.
- Show clearer live stages and a unified searchable event history.
- Give the translator surrounding dialogue and retry misplaced content.
- Handle subtitle windows past the end of audio and invalidate stale analysis
  when the media file is replaced.

Back up your data, wait for idle services and refresh browser tabs after
upgrading. Download `inference-server.zip` for the companion update.
Keep your model folders, configuration and credentials.

## 2.14.1

The v2.14.0 tag did not publish. This release includes its changes and
fixes a platform-dependent timestamp in the speech integration test.

- Reuse saved voice timings and transcripts across restarts and retranslations.
  Clear audio analysis for a single episode when needed.
- Add a standalone Inference Server with a web dashboard, task cancellation,
  Windows and Linux setup, and optional PolyStrata standby and recovery.
- Optionally use Japanese speech recognition alongside timed subtitles.
  Group queued episodes in bounded audio passes and show speech in Active jobs.
- Keep wrapped dialogue together when it fits and share one transcript per cue.
- Use episode evidence to recover missing cast members and improve speaker and
  listener matching while preserving saved context and relationship rules.
- Retry selected agreement conflicts individually in supported language pairs.
  Reject corrections that change unrelated wording.

## 2.13.0

- Check translation backends every 60 seconds and refresh Arr connections and
  libraries every 120 seconds by default. Saved intervals are preserved.
- Widen the desktop layout and give history messages more room on large screens.
- Add optional audio-assisted speaker identification with a separate pyannote
  service. Choose matching subtitles, set fallback behavior and check the
  service from Audio analysis settings. The header shows audio status and CPU
  or GPU mode when enabled. Audio identification defaults to off.
- Set forms of address where supported per speaker and listener in the season context.
  Check for conflicting pronouns and retry affected lines individually.
- Search up to 200 saved jobs and 100 events on the server. Scroll each History
  table independently to load older matches. Dialogue progress stays on the
  active job while History records milestones and errors.
- Include a Windows launcher and setup guide for running pyannote alongside
  Gemma in PolyStrata with an Ubuntu subtitle server.

## 2.12.0

- Show every numbered line in the current translation request, including smaller
  retries, and all source/translation pairs from the last completed batch. New
  backends default to eight lines per request. Saved limits stay unchanged.
- Use ASS and WebVTT speaker labels in translation. Optional **Identify speakers
  and listeners before translation** checks dialogue against the season cast when
  the model comes online. No audio processing is required.
- Retry common first-person gender mistakes on individual lines. Accept
  inflected short nouns and same-speaker line wrapping in glossary checks.
- Sample dialogue across the season, combine matching metadata providers and keep
  characters with shared nicknames distinct. Use character names from TMDB and TVmaze.
- Edit characters, relationships and glossary entries with labeled fields. Simplify
  settings help and group routine status messages while keeping detailed history.
- Re-translate individual files with automatic backups of existing target sidecars.

## 2.11.4

- **Recheck stale non-verified language results after detector fixes** — verification
  results now carry `detectorVersion` (currently `2`). Stored `ambiguous`, `mismatch`, and
  `unknown` results from an older detector are treated as stale during evaluation and are
  re-queued automatically, so previous false mismatches are rechecked after the v2.11.3 detector fix. Older `verified` results stay
  current. Added a regression test.

## 2.11.3

- **Fix false language mismatches** — shared function words could cause the detector to confuse related languages and incorrectly flag an otherwise verified track. Refined the word lists and added a regression test.

## 2.11.2

- **Target verification scope** — new `languageProfile.verifyTargetScope` setting (UI:
  **Target verification scope** under Language profile) controls which episodes get
  target-subtitle language checks: `monitored` (**Only monitored episodes**, default)
  checks only titles/files whose Sonarr/Radarr monitored flag is not `false` (missing
  flags count as monitored; independent of `library.monitorMode`), while `all` (**All
  episodes**) checks every scanned file including unmonitored ones. Switching to
  `monitored` prunes queued/running verification jobs for unmonitored files in one pass;
  newly monitored files are scheduled on evaluation/sync; queued verification rechecks
  scope before and after checking. Added config/trigger tests and settings search/UI.

## 2.11.1

- **Fix settings save hang on large libraries** — enabling or disabling target-subtitle
  verification (or saving changes that reconcile a large library) could block the HTTP
  settings save for a long time: every queued verification job synchronously rewrote the
  full `state.json`, and each file emitted its own queue event. Verification scheduling
  and removal now batch persistence, suppress per-file queued/skipped event floods, use
  an active-verify lookup map, and remove all verification jobs for a title in one pass
  when disabled. App-level persistence is deferred (one atomic state write) across
  `updateSettings`/reconciliation, startup reconciliation, background scans, Arr sync,
  and bulk queue actions. Enabling verification across 870 files now completes in tens of
  milliseconds with one state write instead of hanging the UI. Added a bulk-scheduling
  regression test.

## 2.11.0

- **Translation history source-language provenance** — completed translation jobs store
  `sourceLanguage` (picked track label/language/tag, app-detected language, LLM attempt
  and result/fallback, final `sent` language, and whether `app`, `llm`, or `track-tag`
  chose it). Queue history and active job cards render a **Source track:** line so users
  can see the picked track, detected language and detector, and the language sent to the
  LLM.
- **Target subtitle language verification job** — new `verify` (`Language check`) job type
  controlled by `languageProfile.verifyTargetSubtitles` (**Check existing target-language
  subtitles**), off by default. It checks target-language sidecars and embedded tracks
  already present against their actual text: app-level detection by default, LLM
  identification when **Use LLM for language checks** is enabled, with app detection
  cross-checking LLM answers (contradicting LLM target claims become `ambiguous`). Results
  (`verified`/`mismatch`/`ambiguous`/`unknown` with per-track detections) appear in Queue
  history (+ `Language check jobs` filter), status-bar `verify-*` events, and the episode
  card, with episode-card links. App-level detection was expanded to cover every language
  in `LM_TARGETS`, with an invariant test.
- **Verification triggers** — queues/cleans up checks on profile changes (enable/disable,
  target language, LLM mode), startup reconciliation, webhook scans/upserts/rescans,
  Bazarr `rescan-path` target arrival, background/force scans, title rescans, Arr sync,
  translation completion/recovery, and media/target-track changes; signature-based
  deduplication avoids rechecking unchanged inputs.
- **Queue language mismatches** — **Queue → Queue language mismatches** and the episode
  card's **Queue mismatch translation** action (`POST /api/queue/mismatches`) queue
  translations for verified mismatched targets. Mislabeled target tracks can supply their
  detected language as the translation source (`sourceLangOverride`). Mismatched target
  sidecars are moved aside to `.mismatch-<timestamp>.bak` after successful replacement
  (never overwritten); embedded tracks are not modified.
- **Renamed LLM language setting** — **Use LLM for language checks — confirm source
  language before translation and verify target subtitles**; the prompt/help/search/docs
  now describe both source confirmation and target verification.
- **Tests/docs** — added language-check, verification integration, mismatch queue,
  API route, detection coverage, pipeline provenance, and config tests; updated README
  and docs.

## 2.10.0

- **Language profile workflow clarity** — renamed the setting labels to **How the app
  sends source language to LLM** and **What action should be performed when a track's
  subtitle language is not tagged (undefined)**. Language-tag mode keeps untagged
  handling at app detection only or skip, hides/disables LLM confirmation, and normalizes
  the confirmation flag to `false`. Guess-from-subtitle-text mode unlocks **Guess using
  LLM — confirm the guessed source language before translation** and its prompt editor.
  The untagged guess option text updates dynamically to reflect whether LLM confirmation
  is available; settings search and docs were updated.
- **Scan source-issue notifications** — scans now record `library` notification events
  for episodes that cannot be translated: `no-subtitle-tracks` (`No subtitle tracks found
  to translate from — <title> — <episode>`) when no subtitle tracks exist, and
  `no-matching-source-track` (`App detected N subtitle track(s) but none match the
  current language profile — <title> — <episode>`) when tracks exist but none are usable
  under the current language profile. Both appear in Queue → History and as status-bar
  notifications with a title link, and are emitted by webhook scans, title rescans,
  background file scans, mapped-path rescans, and newly eligible/monitored sync scans.
- **Translation output state race fix** — after writing a subtitle, the worker now
  re-resolves the current title/file objects by path before reprobing and marking the
  file target-present. A concurrent Arr sync or webhook replacing the file object mid-job
  can no longer leave stale tracks/missing-target state behind; added a regression test.
- **Documentation/tests** — updated README, configuration, translation-pipeline,
  integrations, API reference, and queue docs; added coverage for scan source-issue
  events, LLM-confirmation gating, and the mid-job file replacement race.

## 2.9.0

- **Untagged subtitle language detection policy** — new
  `languageProfile.untaggedSubtitleMode` (`guess` default, `skip`; Settings → Language
  profile → **Subtitle language not tagged**). In `guess` mode, probing samples untagged
  embedded/sidecar subtitle text (even during fast probes) and stores the app-detected
  language (`track.guess`); that guess drives source-track selection, target-subtitle
  detection, translation/context source language, and the LLM source-language
  confirmation request. Untagged tracks whose guessed language matches the target count
  as an existing target subtitle; tracks without a confident guess still fall back to
  selection so LLM confirmation can identify the source language. `skip` ignores
  untagged tracks and reports `No source-language subtitle track available`; manual
  track selection still overrides. Title/track views show guessed languages with a
  `(guessed)` marker.
- **Accurate skip and selection reporting** — automatic context pruning now reports the
  actual season reason (`File is not monitored`, `Target-language subtitle is already
  present`, `No source-language subtitle track available`, `No target language
  configured`, `Media file is missing on disk`, or `No files need translation`) instead
  of always claiming a target subtitle is present; file selection reasons are shown as
  human-readable labels in the title file list.
- **Monitored-transition rescan and probe resilience** — when a title becomes monitored
  during Arr API sync or a webhook, its folder is rescanned from disk before queueing so
  existing target sidecars and newly added untagged tracks are detected first; transient
  probe failures preserve previously stored tracks when the media file is unchanged.
- **Arr sync documentation and setting label** — Settings → Connections now labels
  `arr.checkIntervalSeconds` as **Arr sync & availability check interval (seconds)** and
  documents that it drives both Arr availability probes and the periodic full
  Sonarr/Radarr library sync (new titles, monitored/unmonitored toggles, Season Pass,
  file updates/deletions, prune/queue eligibility). README and docs explain that
  Sonarr/Radarr do not emit webhooks for monitored-state-only changes or Season Pass,
  and describe startup, manual Pull, and periodic API sync behavior.
- **Tests** — added integration/unit coverage for untagged guessing with LLM
  confirmation, `skip` mode, newly monitored rescan during sync/webhook, unmonitor
  cancellation, language-profile normalization/UI, and embedded/sidecar probe guessing.

## 2.8.0

- **Source language sent to LLM: tag or app guess** — new
  `languageProfile.sourceLangMode` (`tag` default, `guess`) chooses whether translation
  prompts (`{{source}}`) and context generation use the selected track tag or the app's
  subtitle-text detection, falling back to the other when the preferred source is
  unavailable. If a higher-priority source language only has non-dialogue
  (signs/songs/forced/commentary) tracks, auto-selection now tries the next source
  language before using those as a last resort; automatic translation retries the next
  readable track when the chosen track has no readable lines.
- **LLM source-language confirmation before translation** — new
  `languageProfile.sourceLangLlmConfirm` (default `false`, shown only in `guess` mode)
  samples up to 10 dialogue lines (max 800 chars) from the selected track and asks the
  translation backend to identify the actual language immediately before translating that
  track. The validated language overrides the app guess; an unusable reply falls back to
  the app guess, while request/backend failures behave like translation failures. Scans,
  queueing and context generation make no extra calls. Editable
  `languageProfile.sourceLangLlmPrompt` supports `{{tag}}` and `{{languages}}`
  placeholders, with the built-in default exposed as `promptDefaults.sourceLangLlmPrompt`,
  **Reset to default**, placeholder/JSON-contract help and settings search.
- **Language confirmation lifecycle reporting** — active jobs show phase `language` and
  confirmation progress; queue events `language-confirm-started`,
  `language-confirm-done` and `language-confirm-failed` (`ok: false` with `error`) appear
  in the status bar and Queue → History, link to the job target, and appear under
  History → Errors when failed. Unusable-reply fallbacks also add a warning to the
  completed job.
- **Context generation cleanup** — generated context now drops `noTranslate` terms that
  are already covered by a glossary entry or a character with a target rendering, using
  the same token-containment precedence rule as the conflict checker.
- **Webhook and integration improvements** — webhook file upserts and SeriesAdd folder
  scans use the fast probe (`inspectDialogue: false`) without extracting ASS dialogue;
  webhook events keep their receipt timestamp even when processing is delayed; Bazarr
  `scan-disk` requests allow up to 10 minutes for large libraries; README notes not to
  enable Sonarr **On Import Complete** alongside **On Import** to avoid duplicate
  Download events.
- **Agent guidance** — `AGENTS.md` now requires new queued actions and long-running LLM
  stages to report progress, structured queue events, status-bar notices, and history
  errors like every other app action.

## 2.7.0

- **Editable context/glossary generation prompt** — new per-backend
  `contextSystemPrompt` template lets users customize the system prompt used by context
  and glossary generation jobs. Supports `{{source}}` (source language), `{{target}}`
  (target language) and `{{metadata}}` (instructions about metadata availability and
  use; the metadata itself stays in the user message JSON). Settings → Backends →
  **Context / glossary** now shows the editable prompt with **Reset to default**, inline
  placeholder help and a **What corresponds to what in this prompt** guide describing the
  user-message JSON and expected reply keys (`synopsis`, `genre`, `tone`, `setting`,
  `characters`, `glossary`, `noTranslate`). Empty/unchanged values use the built-in
  default exposed as `promptDefaults.contextSystemPrompt`; the field is capped at 12,000
  characters, included in settings snapshots/search, backend fingerprinting and API
  documentation, and does not change context sampling settings (`contextSettings`).

## 2.6.1

- **Queue History result column layout** — long error messages in the **Result** column
  now wrap within the table cell instead of overflowing off the right side, squishing the
  other columns and rows.

## 2.6.0

- **Library monitor mode** — new `library.monitorMode` setting (`monitored` default, `all`,
  `none`) controls which Sonarr/Radarr items are automatically monitored: only items
  marked monitored in Sonarr/Radarr, all items, or manual-only. Webhooks and Arr API sync
  persist `monitored` flags; periodic Arr monitor refresh (on `arr.checkIntervalSeconds`)
  detects monitored-state changes, queues newly monitored scanned files/context, prunes
  unmonitored automatic work, and records `monitor-sync` integration events. Manual and
  bulk user-queued jobs are protected from monitor pruning until cancelled, completed, or
  invalidated. The old `queue.autoTranslate` toggle was removed: automatic translation
  queueing now depends solely on monitor mode; `queue.autoContext` remains separate.
- **Media update/upgrade handling** — same-path media changes (new Arr file id, mtime, or
  size) move stale target sidecars aside to `.stale-*.bak`, cancel old jobs, emit a
  `file-updated` notification, reprobe, and requeue eligible work.
- **Queue actions and history** — Queue page adds **Clear queue**, **Requeue items
  (monitor mode & profile)**, and **Clear history**; `POST /api/queue/clear`,
  `POST /api/queue/requeue`, and `POST /api/queue/history/clear`. Requeue clears active
  jobs, queues monitored missing translations under the current language profile, and
  sweeps auto context when enabled. Language profile changes record a notification and
  show an inline requeue prompt in Settings → Language profile.
- **Disk scan visibility** — background scans and title rescans record start/completed/
  failed/cancelled events, expose `libraryScan.force` and active `titleScans`, show
  status-bar scan rows, and Titles page adds **Rescan all files** for a forced background
  rescan. **Clear history** removes completed job and event history without touching the
  active queue.
- **Status bar and event visibility** — Settings → Status bar adds per-category show
  toggles (`statusBar.show`: jobs, scans, status, webhooks, integrations, queue,
  notifications; all on by default). Overview returns all retained events (up to 100);
  Queue History adds an **Arr events** filter grouping all Sonarr/Radarr/Bazarr events;
  status bar renders every Arr event kind (webhooks, integrations, scans, notifications)
  and queues bursts without dropping them. Queue History **What happened** messages are
  selectable with a **Copy** button and clicking/dragging message text no longer follows
  the row link.
- **Backend check interval** — the backend online check interval moved from Settings →
  Queue to Settings → Backends and defaults to 300 seconds (range 5–300 s, config key
  `queue.backendCheckSeconds` unchanged).
- **Glossary/terminology fixes** — translation validation tolerates correct target-language
  inflections using token-based matching; preserve/no-translate terms use word-boundary
  source matching to avoid substring false positives (for example `Lia` inside `Emilia`);
  glossary/character translations take precedence over conflicting no-translate terms,
  including token-contained names (`Subaru` inside `Subaru Natsuki`), with a conflict
  banner in the title context panel; retry warnings report post-retry violations with
  episode-global line numbers.
- **Backend error classification** — content/response failures from a reachable LLM
  (unusable/empty context draft, guard failures) now fail the job instead of marking the
  backend unavailable/requeuing it as an outage, and context draft errors include the
  response finish reason when available.

## 2.5.1

- **Clickable queue jobs, history, events and status-bar notices** — active/queued/running
  translation and context jobs, completed/failed/cancelled/skipped history rows,
  job-linked queue events, and status-bar rows with a job target now navigate directly to
  the title card. Translation targets select the season and scroll/highlight the specific
  episode file card; context/glossary targets select the season and scroll/highlight the
  season glossary/context panel. Errors follow the same targets, deleted titles stay
  non-clickable, and rows are keyboard accessible (Enter/Space). Overview jobs and events
  expose the navigation metadata as `target` (`titleId`, `type`, `seasonKey`, `fileId`,
  `filePath`, `href`).

## 2.5.0

- **Complete event reporting** — Bazarr `scan-disk` outcomes (requested/skipped/failed) are
  now recorded as `kind: "integration"` events instead of being console-only; translation
  warnings (terminology not preserved), quarantined suspicious sidecars, recovery-check
  failures, unexpected job crashes, and unknown webhook actions are recorded/surfaced in
  Queue history. Done events and completed job details include translation warnings. Queue
  History adds an **Integrations** filter category.
- **Status bar notifications with configurable duration** — all webhook, integration, and
  queue/warning events plus UI action/error notifications appear as transient status-bar
  notifications with a shrinking countdown bar and remaining seconds. Notifications queue
  when more than three are active so bursts are not dropped; recent events already in the
  overview on page load within the window are shown, and overview polling failures surface
  as error notifications. Persistent progress/status rows (running jobs, scans, recovery,
  waiting/queued/idle) are unaffected. New **Settings → Status bar** setting
  `statusBar.notificationSeconds` (1–300 s, default 10 s), indexed by settings search and
  exposed in the settings snapshot and overview.

## 2.4.1

- **Queue History filters** — History now has category and event-type/status selectors with
  per-option counts: `All history`, `All events`, `Webhooks`, `Queue events`, `Errors`,
  `Translation jobs`, and `Context jobs`. The `Errors` category shows error/failed events
  (including webhook errors) and failed jobs, with `Error type` narrowing to error event
  types or `Failed jobs`; job categories expose status filtering.
- **Editable per-backend translation system prompt** — each backend's **Translation** tab
  now displays the full system prompt template with an editable textarea, **Reset to
  default**, placeholder guide and **How to edit the system prompt** explanation.
  Placeholders `{{source}}`, `{{target}}` and `{{context}}` expand per request; empty or
  unchanged values use the built-in default exposed as `promptDefaults.systemPrompt`.
  Settings search indexes the field. Docs cover the template and guards.
- **OpenAI-compatible naming cleanup** — removed legacy client branding from the client
  module, classes, tests, UI placeholders/help text and docs; the client core is now
  `src/core/openai-compatible.js` (`OpenAICompatibleClient`/`OpenAICompatibleError`) with
  `OpenAIClient` extending it, and test helpers use `mock-openai-compatible.js`.

## 2.4.0

- **Settings search** — the Settings page now has a global search box that indexes every
  setting across Language profile, Backends (including per-backend Translation and
  Context / glossary sampling fields), Queue, Metadata providers/credentials, Connections
  (webhooks, Arr API connections, path mappings), and Account. Results show section and
  context, support keyboard navigation, and jump to the right tab/model tab with the field
  focused and highlighted; drafts are collected before indexing so unsaved edits are kept.
- **Backend temperature control** — the fixed Sampling select was replaced by a numeric
  Temperature field (`0–1`, model default when blank) in the Advanced sampling panel for
  both Translation and Context / glossary tabs.
- **Crash/cancel recovery hardening** — interrupted translation/context jobs now carry
  recovery metadata on restart. The worker rechecks the last completed step before asking
  a backend: valid committed sidecars/embedded subtitles or context finish the job as
  `done`, changed media is reprobed so embeddings are not duplicated, and empty/unreadable
  target sidecars are quarantined as `*.suspect-*.bak` and redone. Sidecar/embed writes
  validate written data and check cancellation before commit; stale sidecar, embed,
  mux-probe, extraction-cache (`DATA_DIR/cache`), and atomic state/settings temp files are
  cleaned at startup and before output writes, and extraction temps can no longer be
  mistaken for subtitle tracks. Cancellation racing after a committed output/context now
  finishes the job properly instead of leaving untracked files.
- **Status bar recovery/activity states + queue history** — the status bar shows
  `Recovering` / `Redoing` / `Recovered` rows after an unexpected restart, plus transient
  rows for webhook triggers (source, event type, outcome, timestamp) and every queue
  transition (`queued`, `started`, `requeued`, `updated`, `cancelling`, `done`, `failed`,
  `cancelled`, `skipped`). Webhook summary events now include what they changed
  (title/file sync, queued/updated/stopped/removed jobs) and are listed with queue changes
  in a new **Queue → History → Webhooks & queue events** table; Connections recent events
  remains webhook-only.
- **Context/glossary layout polish** — the Story block now renders the synopsis full-width
  with a readable line cap and puts Genre/Tone/Setting/Notes in a balanced 4-column row
  (2 columns at ≤860px, stacked on mobile). Characters/Glossary tables wrap at word
  boundaries with comfortable line spacing and bold first-column terms.

## 2.3.0

- **Per-season context/glossary** — context profiles, characters, glossaries and
  no-translate terms are now stored per season (`title.contexts[seasonKey]`), generated
  from that season's episodes and metadata, queued/deduped/edited per season, and selected
  for translation by the file's season. Movies/unseasoned titles use the `default` key;
  legacy single-title context profiles migrate automatically on load. The title page uses
  per-season tabs (ready / missing / stale target / queued / generating status) to review,
  edit, generate or regenerate each season. Auto context now checks whether each season has
  a profile for the current target language, sweeps every show/season missing it (startup,
  target-language change, enabling auto context, and title/file events), and series files
  without `seasonNumber` are detected from `SxxEyy`, `Season N`, `NxNN` or folder patterns.
  Context generation includes season metadata in the prompt and translation jobs use the
  matching season's profile/glossary. Active/history translation queue items now show
  `Used context: <title> — <season>` (or `none`) linking directly to that season's context
  tab via `#/titles/<id>?season=<seasonKey>`. Title cards now list exactly which seasons
  have current-language context (`Context ready: Season 1, Season 2`) and flag stale
  target-language seasons.
- **Complex ASS handling and speedup** — ASS parsing/serialization now round-trips the
  original script: headers, `[V4+ Styles]`, fonts/graphics attachments, comments, drawing
  and effect events stay untouched, and only translated dialogue/sign text is replaced.
  Leading/trailing override blocks, whole-line HTML/music wrappers, line-global
  position/animation tags and `\N`/`\n` separators are preserved around translations.
  Non-dialogue events are filtered out of translation units: effect/animation styles,
  vector drawings in any position, karaoke/song/OP/ED/credit/insert/romaji styles and
  `\k`/`\kf`/`\ko`/`\kt` karaoke-timed events, symbol/icon fonts (including Segoe UI
  Symbol/Emoji and MDL2 Assets) and inline `\fn` overrides, PUA/control/replacement
  glyphs, music-only lines, no-letter lines and short Latin+Greek glyph-index garbage in
  sign/typesetting styles. Kanji/romaji ending-credit tracks with tens of thousands of
  per-syllable events are now kept raw instead of being sent to the model
  syllable-by-syllable; opaque karaoke style names are also detected by their volume of
  tiny syllable fragments. Generic content heuristics also skip clip-mask animation
  styles (many vector-clip events with sub-second durations), flicker/title-frame styles,
  and individual events shorter than 60 ms across anime, series and film tracks. Based on
  SubtitleEdit's raw-preserving ASS parser/`AssaTagStripper`/`Formatting` approach plus
  app-specific karaoke style/tag detection (SubtitleEdit itself only handles
  music-symbol wrappers and drawings).

## 2.2.8

- **Opaque bottom status bar** — the orange warning state background is now fully opaque
  (`color-mix(in srgb, var(--warning) 14%, var(--surface))` instead of blending the
  translucent warning background), so the state bar text stays readable when title cards
  or posters scroll behind it.

## 2.2.7

- **Grey static header backend state** — the top-right backend pill is now grey with a
  grey dot and static `No backend currently available` text when no enabled backend is
  healthy (no countdown or orange warning there). The orange bottom status bar keeps the
  live `Scanning for backend in Ns` countdown; the header tooltip explains that
  background availability checks run automatically.

## 2.2.6

- **Simpler header backend state** — the top-right backend pill now just reads
  `No backend currently online` (orange) whenever no enabled backend is healthy, instead
  of showing checking/countdown wording there. The live recheck countdown remains in the
  header tooltip and in the orange bottom status bar (`Scanning for backend in 9s` /
  `No backend available — rechecking backend availability in 9s`).

## 2.2.5

- **Idle backend availability monitoring with orange scanning state** — the existing
  `queue.backendCheckSeconds` interval (Settings → Queue, 5–300 s, default 10 s) now also
  probes enabled backends while the worker is idle, using sequential single-flight
  probes with the existing 8 s timeout. Health updates the header pill and bottom status
  bar without needing a queued job.
- **Bottom status bar no longer stays green when no backend is available** — when enabled
  backends are unavailable/unchecked (or none are configured), the bottom status bar and
  header pill switch to the orange warning state, show an orange dot, and display a live
  per-second countdown: `Scanning for backend in 9s` /
  `No backend available — rechecking backend availability in 9s` (header:
  `No backend — rechecking in 9s`). `GET /api/overview` exposes
  `backendHealthCheck: { intervalSeconds, running, nextCheckAt }`.
- Added tests for `BackendPool.refreshHealth` and App idle backend health monitoring.

## 2.2.4

- **Orange no-backend state with live retry countdown** — when no backend is available,
  the header backend status pill and bottom status bar switch to an orange warning state
  and show that backend availability is being rechecked with a per-second countdown to
  the next retry (`No backend — rechecking in 8s`). The bottom waiting row reads
  `No backend available — rechecking backend availability in 8s` and updates live from
  `worker.nextRetryAt`; the header tooltip also includes the next-check countdown.

## 2.2.3

- **Clearer Context mode descriptions** — Context mode select options now explain the
  behavior in plain language: **Every prompt** (title/glossary brief sent with each LLM
  request), **Conversation** (brief plus recent translated lines kept as chat history),
  and **No context** (translate each batch alone with no brief or history). The Context
  mode help panel and `?` tooltip use the same wording, with the internal
  `system` / `window` / `none` values shown in parentheses.

## 2.2.2

- **Settings help tooltip no longer overlaps open select menus** — help `?` tooltips
  (such as Context mode / History lines) are hidden while a `<select>` has focus, so a
  hovered tooltip cannot float over or obscure native dropdown options. Normal hover
  tooltips return as soon as the select loses focus.

## 2.2.1

- **Long track filenames no longer break episode cards** — the title-detail Files
  table now uses a fixed track layout with single-line ellipsized **Title / file** and
  **ID** cells. Hovering, focusing, clicking or pressing Enter on a truncated value opens
  a real popup showing the full filename/path; the popup text is selectable/copyable with
  the mouse or keyboard (`Ctrl+A`/`Ctrl+C`), stays open while interacting with it, and
  closes on Escape or click outside. Native non-selectable `title` tooltips are no longer
  used for these cells, and narrow viewports scroll the table inside its wrapper instead
  of stretching rows/cards.

## 2.2.0

- **Metadata source availability tests + background pings** — Settings → Metadata now
  shows an availability badge per provider (Available / Unavailable / Not checked), last
  checked time, latency, next check and error, plus a **Test** button that probes the
  provider's lightweight endpoint (`AniList` tiny GraphQL query, `Jikan /anime/1`,
  `TMDB /configuration`, `TVmaze /shows/1`, `OMDb` single-item lookup). Test uses
  credentials typed in the form without saving, or the saved credentials when blank.
  New `POST /api/metadata/test` route (`{ providerId, credentials? }`).
- **Sonarr / Radarr / Bazarr availability tests + background pings** — Settings →
  Connections shows **Alive / Unavailable / Not checked** badges and **Test** buttons for
  each API connection (uses typed URL/API key without saving, or saved values when
  blank). Sonarr/Radarr probe `GET /api/v3/system/status`; Bazarr probes
  `GET /api/series?start=0&length=1`. New `POST /api/arr/test` route
  (`{ source, url?, apiKey? }`); `/api/bazarr/test` remains for compatibility.
- **Configurable check intervals** — `metadata.checkIntervalSeconds` and
  `arr.checkIntervalSeconds` default to **300 s (5 min)**, allow **0 to disable**, and
  clamp to **60–86400 s**. Health is exposed as `metadata.health` / `arr.health` in the
  settings snapshot and `metadataHealth` / `arrHealth` in `/api/overview`; the settings
  page updates badges live through the existing 1.5s overview poll. Changing credentials
  or a connection URL clears that target's stale health; changing only the interval
  reschedules the monitor and keeps health.
- **Anti-spam / safety guards** — shared `AvailabilityMonitor`: single-flight per target,
  sequential target probes with a 150 ms gap, 8 s request timeout, 60 s minimum interval,
  jitter on scheduled checks/backoff, exponential failure backoff up to 24 h, manual
  **Test** rate-limited to once per 5 s per target (returns `{ throttled: true,
  retryAfterMs }`), and unref'd timers. Stopped cleanly with the app.

## 2.1.0

- **Bulk queue missing translations** — new **Queue missing translations** button on the
  Queue page and **Queue missing (N)** button on every title card enqueue translations
  for all scanned files missing a target-language subtitle. Unscanned files, files already
  having target subtitles, and files without a matching source track are skipped and
  reported in the result toast. Existing queued work is deduped/updated. New endpoints:
  `POST /api/queue/missing` (optional `{ titleId }`) and `POST /api/titles/:id/queue`
  for selected files. Title detail Files list now has per-file **Select** checkboxes,
  **Select all missing**, and **Queue selected (N)** using the language-profile/selected
  track per file.
- **Subtitle track preference setting** — Language profile now has **Subtitle track
  preference**: `standard` (prefer normal dialogue, avoid SDH/HI, forced, signs/songs,
  commentary), `sdh` (prefer hearing-impaired/SDH), `dialogue` (any dialogue, SDH equal),
  or `first` (first matching track in file order, ignore type). Ties still use file order
  (embedded streams by stream order, then sidecars alphabetically); manual selection on a
  title page always overrides.
- **Forced / SDH / commentary detection** — ffprobe subtitle disposition flags
  (`forced`, `hearing_impaired`, `comment`, `default`) plus track titles and sidecar name
  suffixes now mark tracks as FORCED / SDH-HI / COMMENTARY in title views. Forced and
  commentary tracks are treated as non-dialogue; SDH tracks are deprioritized under
  `standard` and preferred under `sdh`/`dialogue` as configured.

## 2.0.2

- **ASS visual-effect filtering (major speed fix)** — ASS particle/effect styles
  (`Glow`, `FX`, `Particle`, `Spark`, `Flare`, `Beam`, `Ray`, `Mask`, etc.) and vector
  drawing events (`\p1`…`\p9`) are no longer parsed as translatable subtitle lines.
  On the live Re:ZERO S03E04 "Full Subtitles [FLE]" track this removes 37,827 animated
  `Glow` digit events: translatable units drop from **39,046 to 1,219** (55,003 → 17,176
  chars), cutting model requests by ~32×. Dialogue track classification now weights
  dialogue/non-dialogue by text length instead of event count so thousands of tiny sign/
  karaoke fragments cannot outvote real dialogue. Inspired by SubtitleEdit's handling of
  ASS vector drawings/nothing-to-translate lines and `\p` drawing detection.
- **Settings Context mode documentation** — visible option descriptions in Backends
  settings plus expanded tooltip. Settings changes (backend/model/context/batching) apply
  to the next job picked from the queue (including already-waiting jobs); a currently
  running job finishes with the settings it started with.
- **GHCR/release packaging fixes** — image/repo references point to
  `ghcr.io/nreel/subtitle-translatarr` and `Nreel/subtitle-translatarr`.

## 2.0.1

- **Context mode guidance in Settings** — Backends settings now label `system`, `window`
  and `none` options with short meanings and show a visible **Context mode options** help
  panel explaining how each mode reaches the model, when to use it, and its speed/token
  tradeoffs; the Context mode `?` tooltip is expanded to match.
- **Release/docs packaging fixes** — GHCR image and repository references use
  `ghcr.io/nreel/subtitle-translatarr` and `Nreel/subtitle-translatarr`; image tag examples
  correctly use tags without the git `v` prefix (for example `2.0.1`).

## 2.0.0

Complete redesign from an Electron desktop app to a Docker-hosted web app driven by
Sonarr/Radarr/Bazarr webhooks.

- **Docker + web UI** — single-user login/password (scrypt hashed, signed session cookie),
  `DATA_DIR` storage (`settings.json`, `state.json`), bundled ffmpeg/ffprobe, healthcheck.
- **Webhook-driven library** — Sonarr (`SeriesAdd`, `SeriesDelete`, `Download`, `Rename`,
  `EpisodeFileDelete`, `Test`) and Radarr (`MovieAdded`, `MovieDelete`, `Download`,
  `Rename`, `MovieFileDelete`, `Test`) events create/remove titles and media files without
  manual folder scans. Optional Bazarr notification endpoint rescans reported paths.
- **Subtitle detection & track selection** — probes embedded subtitle streams and sibling
  sidecar files; language profile controls target language, ordered source languages,
  prefer-dialogue selection (ties pick the first track in file order), and output format
  (`.ass` default or `.srt`). Manual track selection + queue from the title page.
- **Durable adaptive queue** — context-generation and translation jobs with per-item
  progress, manual cancellation, and persistence across restarts. Series/file deletes
  remove queued work; target-language subtitles appearing (via Bazarr webhook or file
  check) drop queued/running translations. Output is always written next to the video.
- **Backend priority list** — ordered OpenAI-compatible backends (base URL, model, key,
  sampling/context settings). Unreachable backends fail over to the next; when all are
  offline jobs stay queued/waiting and start automatically when a backend comes online.
- **Backend online check interval setting** — explicit Settings → Queue control
  (`queue.backendCheckSeconds`, 5–300 s, default **10 s**) for how often waiting jobs
  re-test offline backends; legacy `retrySeconds` values migrate automatically. Waiting
  banners show the next check time.
- **Faster translation batching** — system/ignore-context LLM translation no longer splits
  batches at every subtitle scene gap; lines pack continuously up to the configured
  max-lines/budget caps, eliminating tiny per-scene requests (the main slowdown seen with
  Gemma 4 on long episodes). Window-mode continuity still resets at scene boundaries.
- **Live queue line monitor** — active translation jobs publish the current line/batch
  source text and latest translated line results to the Queue page and title progress
  cards.
- **Dynamic queue reconciliation** — Bazarr target-subtitle updates prune waiting/running
  translation jobs for that file and remove auto context jobs when no files need
  translation; Sonarr/Radarr webhooks and full API sync remove deleted series/movies/files
  and their queued work.
- **Removed obsolete DeepL engine code** — the web app is OpenAI-compatible backend-only;
  the unused DeepL client, context formatter, tests and language-map naming were removed.
- **Expanded per-backend model settings** — **Translation** and **Context / glossary**
  tabs store independent sampling scopes per backend, with Sampling, Thinking, Context
  budget, Advanced sampling (Top P, Top K, presence/frequency penalties, seed, Extra
  JSON), **Translation preset**, **Context/glossary preset**, **Apply model preset**
  (Gemma 4 recommendations exposed from the server), and **Reset to model defaults**.
  Small **?** badges explain Context mode, History lines, Max lines per request and Extra
  JSON on hover/focus.
- **Context & glossary per title** — auto-generated (when enabled) from selected metadata
  sources plus subtitle samples, viewable/editable in the UI, and manually queueable.
  Context drafting defaults to temperature 0.2 with an 8192-token output budget and
  degrades `json_schema` → `json_object` → plain JSON when a server rejects or truncates
  structured replies.
- **Serialized LLM requests** — queue concurrency is fixed at 1: context and translation
  never run in parallel and each backend receives one request at a time.
- **Full library titles/files from Sonarr/Radarr** — optional Sonarr/Radarr API connections
  list every series and movie plus their episode/movie file entries, with a manual
  **Pull from Sonarr/Radarr** button and startup sync; pulled files are listed as
  unscanned until **Rescan title** or webhooks probe their subtitle tracks; title cards
  show posters with search, filters and sorting.
- **Favicon** — SVG tab icon added.
- **SSH deployment script** — `deploy.sh` + `.env.example` (SSH config guide, compose
  overwrite toggle, remote compose/data paths, data erase toggle) and a server
  `deploy/compose.yaml` template.
- **Scan all files** button + background fast scan with progress; pulled files list subtitle
  tracks automatically; per-track subtitle previews stream embedded tracks only until the
  first cues arrive and persist across polling refreshes.
- **Activity bar** (bottom-right) expands to up to 4 concurrent task rows showing state,
  subtask/phase (extracting subtitles, translating, metadata, probing files), progress,
  elapsed time, model, queued count and cancel; file scan also appears in the Queue tab.
- **Default port changed to 5760**; webhook URLs/docs/Docker/deploy defaults updated.
- **Graceful deploy restarts** keep running queue jobs queued and resume them on startup.
- **Cancel library scan** from the Queue tab or activity bar via `POST /api/library/scan/cancel`;
  aborted probes leave files untouched/unscanned (cancelled force-rescans keep prior tracks),
  pending rescans are cleared on cancel, completed files are persisted, and interrupted
  cancel-requested queue jobs settle to cancelled/skipped history on restart instead of requeuing.
- **Scrollable track previews with configurable line count**: preview boxes scroll for long
  results, and Settings → Language profile → Track preview lines controls the requested
  count (0 = all lines, default 100). Preview caches are keyed by the configured limit.
- **Faster Bazarr webhook handling**: Bazarr Apprise payloads now drop redundant parent
  series-folder rescans when an episode file path is present, and Bazarr rescans use fast
  track probing without full ASS dialogue extraction so the webhook queue is not blocked.
- **Two-way Bazarr communication**: separate **Bazarr API connection** (URL + API key) in
  Settings → Connections with `POST /api/bazarr/test`; after a translation writes a sidecar
  the app calls Bazarr's `scan-disk` action for that series/movie so Bazarr indexes it
  immediately. Bazarr Apprise JSON notification URL now uses the per-source webhook path;
  `BazarrApi` errors are best-effort and never fail translation jobs.
- **Separate, regenerable webhook tokens**: Connections shows each source's webhook token
  separately from its URL and API keys, with a two-step **Regenerate** action calling
  `POST /api/arr/tokens/regenerate`; old URLs are rejected immediately and other sources'
  tokens are unchanged.
- **Restart resilience audit**: in-flight translation/context fetches are aborted cleanly and
  their jobs are requeued and resumed; sidecar writes are atomic (temp + rename) so a killed
  process cannot leave a truncated target subtitle; stale embed/sidecar/extraction temp files
  are cleaned on startup and excluded from media discovery; startup/data atomic temp files are
  removed; accepted webhook events drain briefly during shutdown; browser sessions and saved
  settings survive HTTP server restarts.
- **Published container releases** — `.github/workflows/release.yml` tests and publishes
  multi-arch images to `ghcr.io/nreel/subtitle-translatarr` on `v*` tags, creates GitHub
  releases with generated notes, and the root `docker-compose.yml` pulls the GHCR image
  (`docker compose pull && docker compose up -d`).
- **Comprehensive documentation** — `docs/` covers architecture, configuration, Arr
  integrations, translation pipeline, queue/backends, API reference, deployment, and
  development; root `AGENTS.md` gives coding agents repo-specific commands, boundaries,
  invariants, and validation guidance.
- Removed Electron desktop shell, manual folder workflow, DeepL UI, embed/folder output
  modes, and old Electron release workflow artifacts.

## 1.0.11

- **Fixed:** translation is no longer locked when the source-language priority list is empty.
  Manually selected tracks in Step 3 can be translated with any engine; only a target language
  and at least one selected track are required. Step 1 is complete once a target language is
  set, and its badge shows `manual tracks → <target>` while source languages are empty.

## 1.0.10

- **Generate context from title metadata, from multiple sources.** Step 3's collapsed
  **Generate context from title metadata** section now lets you tick several metadata
  sources in a checkbox list (each showing name, specialties and description; at least
  one is required to search). Providers are plugin-style and each selected provider that
  needs a key shows its own credential fields, **Save credentials** / **Clear
  credentials** buttons and saved-status text. Searches run across every checked
  provider in parallel and show combined checkbox cards with a source badge; the first
  result from each provider is auto-selected and any combination of results can be
  selected. Generation fetches every selected result, merges them into one combined
  metadata record, samples subtitle lines from the selected tracks, and produces the
  context profile with an OpenAI-compatible endpoint. Per-provider errors
  are reported as non-blocking warnings; generation fails only when every selected
  source failed.
  - **AniList** — anime/manga database; synopsis, genres, tags, characters with
    **gender, age, date of birth, role (MAIN/SUPPORTING/other), alternative names
    (aliases), native name and a cleaned description**; no API key; best structured
    free source for anime.
  - **Jikan (MyAnimeList)** — anime/manga synopsis, genres, themes, characters; no key;
    rate-limited.
  - **TMDB** — movies/TV overview, genres, keywords, cast (character name and role),
    episode details (v3 API key or v4 read access token); best all-round for live-action
    films and shows.
  - **TVmaze** — TV series/episode guide, summary, genres, cast (character role); no
    key; best for live-action TV.
  - **OMDb (IMDb)** — movies/series plot, genre, director, writers; no characters;
    needs an OMDb API key.
- **AniList character research.** AniList is the only free source among these with
  structured character gender, age, description and MAIN/SUPPORTING role plus
  alternative names; Jikan and Kitsu do not expose reliable gender or relationship data,
  TMDB and TVmaze only give cast/character role, OMDb has no characters, and AniDB
  character relations require client registration. The AniList character query now
  requests `name { full native alternative }`, `description(asHtml: false)`, `gender`,
  `age`, `dateOfBirth { year month day }` and the character edge `role` (perPage 16).
  Descriptions are stripped of HTML, markdown links are reduced to their link text,
  `**`/`__` markers are removed and whitespace is collapsed; aliases exclude the full
  and native names.
- **Merged metadata.** Selecting results from several providers merges them into one
  `combined` record: sources list, unique alternative titles, first non-null
  year/kind/episode fields (merging episode details), distinct overviews joined with a
  blank line (capped ~4000 chars), genre and tag unions (caps 20/40), creator union
  (cap 16), and up to 24 characters deduplicated by lowercase name or overlapping
  aliases, merging aliases, keeping the longer description, first non-empty gender/age,
  preferring MAIN/SUPPORTING roles and sorting MAIN first, then SUPPORTING, then others.
- **Richer character profile fields.** Context profile characters are now
  `{ source, target, gender, role, relations, speech, notes }` (limits: source/target
  200, gender 60, role 150, relations/speech/notes 400; up to 100 characters). Older
  profiles normalize missing fields to empty strings, the Step 3 character table exposes
  all fields (role/position, relationships, speech style/register), and the generated
  context prompt prioritizes character information: for every major or recurring
  character it asks for source and target-language name, gender, role/position,
  relationships to other named characters and how they address each other, speech
  style/register (formality, honorifics, pronouns, nicknames, catchphrases) and notes,
  combining metadata character records (gender, age, role, aliases, description) with
  the subtitle lines, preferring the more specific/detailed source when they conflict
  and keeping glossary entries to terms that appear or are relevant.
- **Structured generation robustness.** The context-drafting JSON schema is now strictly
  bounded (synopsis maxLength 1200, genre/tone 120, setting 600, characters maxItems 15,
  glossary maxItems 50, do-not-translate maxItems 40, character source/target 100,
  gender 40, role 120, relations/speech/notes 300, glossary source/target 100,
  do-not-translate item 100) and generation uses `maxTokens` 4096 instead of 6000. A 502
  structured-output/incomplete error is no longer retried in the chat retry loop, so
  generation falls back to `json_object` quickly instead of three slow retries; a 400
  format rejection also falls back, and the final error is readable. Prompts also state
  that `relations` and `speech` are single plain strings (never objects/lists), cap the
  requested character/glossary counts, and `draftText` flattens arrays/objects from
  non-strict fallbacks into readable text.
- **Gemma 4 sampling preset and OpenAI `top_k`.** Researched Google's Gemma 4 best
  practices: the standardized configuration across all use cases is temperature 1.0,
  `top_p` 0.95, `top_k` 64 with thinking disabled. PolyStrata does not include a Gemma 4
  model-card sampling block, so the app supplies these parameters per request when a
  Gemma 4 model id/name is selected. New `src/core/model-presets.js` defines the preset;
  translation and context generation auto-apply it when their sampling fields are
  untouched/default or only the old generic 0.2/0.95 translation preset (custom values
  are preserved), and **Apply model preset** applies it explicitly. **Translation preset**
  becomes model-aware (Gemma 4 preset for Gemma 4, generic 0.2/0.95 otherwise). The
  OpenAI-compatible panel gained the missing `openaiTopK` field/setting (0–1000 integer,
  sent as a provider extension and auto-stripped if rejected), and the OpenAI-compatible
  temperature menu gained `1`. In live Season 03 testing, temperature 0.2 caused a
  Gemma 4 token-loop degeneration during long context JSON; the official configuration
  completed in seconds.
- **Separate context-generation sampling scope.** Context generation no longer reuses the
  active engine's translation sampling. New settings/UI **Context generation sampling**
  controls (`contextTemperature`, `contextReasoning`, `contextTopP`, `contextTopK`,
  `contextRepeatPenalty`, `contextPresencePenalty`, `contextFrequencyPenalty`,
  `contextSeed`, `contextExtraJson`) apply to **Generate draft** and metadata-based
  generation for whichever `metadataEngine` is selected, independent of translation
  engine settings; both scopes auto-apply the Gemma 4 preset when untouched/default and
  have separate **Apply model preset** / **Reset context sampling** buttons.
- **Language profile is now Step 1.** New global language profile with an ordered
  **source language priority list** (add, remove, move up/down) and a single **target
  language**. Tracks are auto-selected per file from the highest-priority source language
  present (lower entries act as fallbacks), target language follows the profile, and
  **Auto-select from profile** re-applies the selection after manual edits. The profile
  summary appears as a badge (e.g. `source 1 > source 2 → target`); settings persist `sourceLanguages`
  and `targetLang` (`src/core/language-profile.js`, tests in
  `test/language-profile.test.js`). Other steps renumbered: Engine 2, Tracks 3, Context 4,
  Output 5, Format 6.
- **Max concurrent requests to model (default 1).** New Step 2 setting (`modelConcurrency`,
  1–8, default 1) controls how many translation batches an OpenAI-compatible
  model receives at once. System/ignore-context modes previously sent up to 3 concurrent
  batches, making single-model servers (PolyStrata, llama.cpp) queue requests
  and warn; continuity-window mode stays serial to preserve history order. OpenAI-compatible
  clients also serialize by default; invalid-JSON 502 replies from gateways enforcing
  `response_format` now degrade the reply shape immediately (JSON schema → JSON object →
  numbered text) instead of retrying the same grammar.
- **Per-track translation progress.** The translate progress bar now names the track
  being processed and shows its character progress and percent alongside overall run
  progress (e.g. `S03E16 #1 · 8.0k / 16.1k chars (50%) · overall 8.0k / 16.1k (50%)`).
- **Context application corrections (research-backed).** The three LLM context modes are
  kept but corrected and tightened: **System prompt** is the recommended default
  (stable brief/characters/glossary in the system message, neighbour lines at the end,
  source batch in the user message for prompt-cache-friendly ordering); **System prompt +
  continuity window** passes prior source/target pairs as the model's own hypotheses and
  now resets history at scene breaks by default (`window.resetContinuityAtScene`, with a
  checkbox in the window controls; can be disabled); **Ignore context** sends no brief,
  glossary or history and now skips glossary validation/retry/warnings because the
  glossary is not sent. Mode descriptions no longer compare LLM system prompts to
  DeepL's context parameter (DeepL's parameter is content-only; terms use glossaries and
  tone uses style rules/instructions/formality). README adds a comparison table of how
  Subtitle Edit advanced engines, GPT-Subtrans/llm-subs, Google Cloud Adaptive
  Translation (up to 5 reference pairs), DeepL, OpenAI prompt caching and Anthropic
  long-context prompting apply context, plus the EMNLP 2025 context-strategy findings.
- **Context progress and full-output visibility.** Context search/generation now emit
  `context:progress` events (metadata fetch `current/total`, subtitle sampling, model
  wait, done). Step 3 shows a progress bar with the live stage and elapsed seconds; the
  bottom state bar shows `searching metadata`, `generating context` (busy), failure, or
  `context generated`/`metadata search complete` instead of idle. A collapsed **All
  generated/edited context data (JSON)** viewer shows the complete stored profile so all
  generated characters (with role/relations/speech/notes), glossary, do-not-translate and
  other fields are visible even when the effective-context preview is capped by the
  max-context-chars budget. Character metadata is used in LLM prompts and target names
  feed glossary validation/DeepL glossary entries.
- Settings gained `metadataProviders` (array of selected provider ids, default
  `['anilist']`, unique and filtered to known providers; a legacy saved
  `metadataProvider` is migrated on load and the singular key is removed from the
  settings keys/sanitizer), alongside `metadataTitle`, `metadataYear`, `metadataSeason`,
  `metadataEpisode`, `metadataKind` (`auto`/`series`/`movie`/`anime`), `metadataEngine`
  (`openai`), `metadataCredentialStatus` and the encrypted/plain
  `metadataCredentials` map. Credentials are stored per provider, encrypted through the
  OS credential store when available (plain fallback otherwise); only the per-provider
  "saved" status is exposed to the renderer, never raw values.
- New IPC channels: `subtitle-translator:metadataSearch`,
  `subtitle-translator:metadataCredentialSave`,
  `subtitle-translator:metadataCredentialClear` and
  `subtitle-translator:metadataGenerateContext` (preload methods `metadataSearch`,
  `metadataCredentialSave`, `metadataCredentialClear`,
  `metadataGenerateContext`). `metadataSearch` accepts `{ providerIds, query, year?,
  kind? }` (legacy `providerId` still accepted) and returns `{ ok: true, results,
  errors }` where every result carries `providerId`/`providerName` and every error
  `{ providerId, providerName, error }`; `metadataGenerateContext` accepts
  `{ selections: [{ providerId, id, kind }], season?, episode?, engine?, targetLang,
  trackIds?, sourceLang? }` (legacy single `providerId`/`id`/`kind` accepted) and
  returns `{ ok: true, profile, metadata: { providerId: 'combined', providerName,
  title, originalTitle, year, kind, url, sources, episode, characters }, warnings }`;
  `contextDraft` now accepts an optional `engine` override.
- Metadata generation resolves the selected LLM client independently of the active
  translation engine, so it works even when DeepL is selected for translation; the LLM
  context generator accepts the normalized metadata object alongside the sampled
  subtitle lines and is told to prioritize characters (gender, role/position,
  relationships and forms of address, speech style/register) and keep only terms that
  actually appear or are relevant in the subtitles.
- **Engine tabs moved off the top bar.** The topbar no longer carries DeepL / OpenAI-compatible tabs; engine selection lives in Step 1 as a collapsed
  **Translation engine** picker (summary shows the active engine), keeping the same
  per-engine setup panels.
- **DeepL context simplified.** Per DeepL's documentation, the `context` parameter is
  for surrounding document content and ambiguity, not instructions; glossary and
  `formality` are the mechanisms for terminology and register. DeepL now receives only
  the neighbouring source lines (previous/following, line-aware truncated); synopsis,
  genre, tone, setting, characters, notes, style rules and glossary text are no longer
  sent as context, and the `Glossary: src = target` context fallback when the glossary
  API is unavailable was removed. If the glossary API is skipped a `glossarySkipped`
  warning is reported once per track. The pipeline no longer retries DeepL batches
  through a correction note; violations are only reported as warnings.
- The Step 3 UI hides LLM-only context fields (synopsis, genre, tone, setting,
  characters, style rules, notes, preview) when DeepL is active and shows a notice
  explaining what DeepL actually uses. Glossary, do-not-translate, formality, window
  controls, and the metadata box stay available.
- README documents multi-source metadata selection, merged metadata and character
  fields, AniList character research, credentials, DeepL simplification, engine picker,
  new settings keys, IPC and schema/fallback bounds; dev preview mock covers multi-source
  metadata search/credential/generation endpoints.

## 1.0.9

- Model settings now default to the model's own configuration: **Sampling** defaults to
  **Model's default** for OpenAI-compatible (the request omits
  `temperature`), and **Context budget** defaults to **Model's default (auto)**, using
  the model-reported context window when available. **Thinking** remains **Off** by
  default for both LLM engines.
- Step 3 was reworked from a single free-text box into a structured **context profile**:
  synopsis, genre, tone, setting, a character table (source/target name, gender, notes),
  a glossary (up to 500 `source = target` terms, optional case-sensitive and preserve
  flags), a do-not-translate list, style controls (formality, register, profanity,
  line-break preservation, maximum line length), notes, and window controls (previous /
  following source lines, max context characters, scene gap).
- Context profiles are stored **per folder** (all files in the folder share a series
  profile) with optional **per-file overrides** and a reset to the folder profile. A
  warning appears when a profile's target language differs from the current selection,
  and the live estimate shows rendered characters and approximate tokens.
- Glossary import/export: import `source = target` text, `.tsv`, `.csv` (quoted CSV,
  header detection, semicolon fallback) or `.txt`; export `glossary.tsv`. **Generate
  draft** asks OpenAI-compatible models to draft a profile from a sample of
  the selected tracks (DeepL reports that it needs an LLM engine). **Preview effective
  context** shows exactly what the active engine will receive.
- Engine-aware delivery: DeepL gets document-style context only (synopsis, genre/tone,
  setting, notes, previous/following source sentences), glossary terms through the
  DeepL glossary API with a compact `Glossary: src = target` fallback, and `formality`;
  OpenAI-compatible models get the full structured brief plus numbered
  lookahead, scene-based batch grouping, a continuity window, and a post-translation
  glossary check that retries a batch once with a correction note and reports remaining
  violations as warnings.
- Existing single-textbox context is migrated on load into the folder profile's notes
  field (without overwriting an existing profile); the legacy setting is preserved.
- Dev preview mock covers the new settings maps and context draft/preview endpoints.
- Step 1 gained a collapsed **Advanced sampling** section per LLM engine. OpenAI-compatible adds
  `top_p` (0–1), `top_k` (0–1000), `repeat_penalty` (0–2), `presence_penalty` (−2–2),
  `frequency_penalty` (−2–2), `seed` (0–2147483647) and Extra JSON; OpenAI-compatible
  adds `top_p`, presence/frequency penalties, `seed` and Extra JSON (provider extensions
  such as `top_k`, `min_p`, `repetition_penalty` go through Extra JSON). Everything
  defaults to **Model's default** (blank, omitted from the request); Extra JSON is
  validated as a plain object, capped at 4000 characters, and rejects reserved keys
  (`messages`, `model`, `stream`, `response_format`, `max_tokens`,
  `max_completion_tokens`) with an error, reverting to the last saved value. Each engine
  has **Translation preset** (temperature 0.2, `top_p` 0.95, other fields cleared) and
  **Reset to model defaults**. A provider 400 naming a sampling field now drops that
  field (and its extra JSON equivalent) for the session and retries without consuming
  the retry budget.

## 1.0.8

- Step 1 gained a third tab, **OpenAI-compatible**, for any server implementing the
  OpenAI chat completions API (OpenAI, OpenRouter, Together, Groq, Ollama, vLLM, and
  similar). Enter a base URL (default `https://api.openai.com/v1`; a bare local host
  defaults to `http://`, other hosts to `https://`, and `/v1` is appended only when no
  path is given). **Apply URL** probes `GET /models` and fills the model dropdown,
  enriching entries with `context_length` / `context_window` / `max_context_length`
  when the server reports them and filtering embedding models. The API key is optional
  for self-hosted endpoints, stored encrypted in its own slot when provided, and sent as
  `Authorization: Bearer …`; the model dropdown can also be refreshed on demand.
- The OpenAI-compatible engine uses the shared translation pipeline: the same
  JSON-schema → JSON → text batch contract, echo/shift/punctuation guards, retries and
  bisection, and the same context modes (**System prompt on every batch**,
  **System prompt + continuity window**, **Ignore context**). Sampling (0–1, default
  0.2), thinking mode (off / low / server default), and the context window token budget
  (default 16384, 1024–1000000) are configurable per engine. Compatibility fallbacks
  retry a 400 naming `max_tokens` with `max_completion_tokens` and drop `temperature`
  when a 400 names it; reasoning, prompt-cache, and chat-template fields degrade the
  same way as other OpenAI-compatible servers.
- System and ignore-context modes may run batches in parallel on OpenAI-compatible
  servers; continuity-window mode translates one batch at a time so history stays in
  order. Token totals are shown in the state bar instead of DeepL character billing.
- Settings and step 3 context controls follow the active LLM engine; the state bar and
  error reporting use the **OpenAI-compatible** label. Tests cover URL normalization,
  model listing/filtering, key storage, compatibility retries, and the OpenAI-compatible
  IPC handlers.

## 1.0.7

- OpenAI-compatible runs no longer ask the server for more tokens than the model's context
  window has left. The reply budget was scaled from the batch size (~2 tokens per
  character), so a batch could demand ~10k tokens against an 8192-token window and
  llama.cpp refused the whole request (`Context size has been exceeded`); every
  refusal paid the full prefill again and the batch was then retried and bisected.
  Now the prompt is charged first, the reply budget is what the window has left, a
  batch that cannot fit is split **before** anything is sent, and a refused batch is
  halved instead of sent again verbatim.
- Batches are capped by line count as well as bytes (`batchLimits`), so a track of
  short cues cannot turn into one huge numbered batch.
- OpenAI-compatible translation runs one batch at a time. Single-model server slots share the model and
  thrash on a CPU: three batches in flight each stalled past two minutes while a
  single batch finished in ten seconds.
- `cache_prompt` is sent to llama.cpp/OpenAI-compatible servers so batches reuse the shared system
  prompt in the KV cache (measured 200–280 tok/s per batch instead of ~37); a server
  that rejects the field is asked once without it.
- The thinking setting now sends the value the server actually advertises. Some server catalogues
  list `off`/`on` for Gemma-class models (`default: on`), so the previously sent
  `none` was ignored silently and the model kept writing reasoning prose; `off` now
  maps to `off`, a requested effort maps to `on`, and OpenAI-style servers keep
  `none`/`low`.
- A line the model refuses to translate is reported with the line quoted instead of
  a generic message.
- Embedded subtitles now render in the player. ffmpeg's interleave limit (default 100 s)
  holds text-subtitle packets back until the byte-copied video catches up, so every cue
  block was appended at the end of the container: the track appeared in the subtitle list
  but a player reading the file sequentially received the cues long after their time and
  dropped them as expired. The mux step passes `-max_interleave_delta 0`, so cue blocks
  are written beside the frames they belong to.
- Measured on `Season 01/S01E01` against `translate-gemma-4-sub-e4b` (8192 context):
  475 cues, 0 errors, 326 s instead of 431 s with an error. Wider batches (17 lines)
  were measured at 361 s with more prose-essay batches, so the 12-line batch cap stays.

## 1.0.6

- Step 1 is now two tabs: **DeepL** and **OpenAI-compatible**. The OpenAI-compatible tab needs no key:
  the app probes `http://localhost:1234`, `127.0.0.1:1234`, `localhost:1235` and
  `127.0.0.1:1235` for a server answering `/v1/models`, and picks the loaded chat model
  automatically. Both the address and the model can be pinned instead (a typed URL, or a
  model chosen from the server's list); **Detect & refresh** and **Reload models** re-read
  them. Badges report `connected to …`, `nothing answered`, `no chat model loaded`.
- OpenAI-compatible batches are sized to the loaded model's context window (read from `/v1/models`
  and an optional `/api/v1/models` catalogue) instead of DeepL's 96 KB request cap, so
  a bigger window means fewer, larger requests. Token totals replace quota in the state bar.
- Step 3 gained three context modes for this engine: **System prompt on every batch**
  (default, like DeepL's `context` parameter), **System prompt + continuity window** (the
  last 6/12/24 translated line pairs replayed as a conversation, batches serialized per
  track so the history stays in order) and **Ignore context**.
- **Sampling** (0–0.7) and **Thinking** (**Off** by default → `reasoning_effort: none` plus
  the `enable_thinking: false` chat-template flag, **Low**, **Server default**) per model;
  a server that rejects either parameter is asked once without it and then left alone.
- Local models are not trusted to keep a batch honest: a reply is used only when every line
  number came back and none of the guards fire — the line came back identical to the source,
  a shifted batch padded with a copy of an earlier translation, or a line reduced to
  punctuation. An invalid batch is retried once warmer, then split in half; a single line
  that still comes back untranslated is reported as an error rather than written into the
  output. Replies that wrap the JSON in prose or thinking text are read by scanning for the
  balanced object that answers the most requested numbers.
- The prompt was rewritten after measuring `translate-gemma-4-sub-e4b` against real episode
  subtitles: the persona-and-examples wording made the model write a thinking essay and run
  out of tokens before answering; the compact contract replies in JSON directly.
- Target languages for this engine are plain names sent in the prompt, with the scanned
  language tags mapped onto them.
- Tests: mock OpenAI-compatible server (`/v1/models`, `/api/v1/models`, `/v1/chat/completions`)
  covering autodetection, context modes, reply-shape fallbacks, echo/shift/punctuation
  guards, bisection, and thinking-parameter rejection.

## 1.0.5

- Linux: the app window now carries its own icon (`build/icon.png` is shipped
  next to the app), so taskbars and window lists show Subtitle Translator instead
  of a generic placeholder.
- CI: the release workflow no longer uses `actions/upload-artifact` /
  `actions/download-artifact` (those still run on the deprecated Node 20 runner runtime,
  which printed a deprecation warning on every release). It now creates a draft release,
  uploads the built files with the runner's `gh release upload`, and a finalize step
  publishes on success or deletes the draft when a build failed. Same artifacts as before.

## 1.0.3

- README now shows screenshots of every step in both themes (`docs/screenshots/`,
  full-window captures at the app's window size via `npm run preview`). The state bar was
  described as bottom-left; it is in the bottom-right, and the README now says so.
- Step 5's embedded-format report refreshes after a folder scan instead of staying at
  "no embedded subtitle streams seen yet".
- A track preview names a tagged language ("tagged FR · 66 chars") instead of claiming
  "language unclear"; untagged tracks still show the guess and the language picker.
- Elements hidden with the `hidden` attribute are hidden again: component rules such as
  `.row` and `.notice` set `display`, which overrode `hidden`, so the output-folder picker
  stayed visible for sidecar/embed modes.

## 1.0.2

- The theme default is **System**, not Light: the stylesheet follows
  `prefers-color-scheme` unless you picked Light or Dark, so a dark OS shows the dark
  palette from the first frame instead of flashing light before settings load.
- Step 2 gained a selection row: **Select all tracks**, one pill per language found in
  the scan (`EN 4`, `ZH-HANS 1`, ...) that ticks or unticks every track whose source
  language resolves to that code, and **Clear selection** once anything is ticked.
  Tracks with no usable language tag are left to their own language picker.
- The window no longer shows the Electron menu bar (File / Edit / View / Window); text
  fields keep their normal clipboard shortcuts.

## 1.0.1

- Subtitle timestamps stay exact across ffmpeg versions. ffmpeg <= 7.x rewrites
  text-subtitle start times by a few dozen milliseconds unless `-copy_ts` is passed,
  and ffmpeg 8 removed that option; Subtitle Translator probes `ffmpeg -h` and passes `-copy_ts`
  only where it exists. After muxing, the embedded track is read back and its cue times
  compared with the original track; if the ffmpeg build shifted them, the cue list is
  corrected and muxed again, so the player shows the subtitles at the same times.
- Embedding always muxes an SRT cue list: ffmpeg preserves subrip cue times exactly,
  while muxing a raw `.ass` or `.vtt` file loses per-cue durations (and shifts Matroska
  subtitle blocks by ~23 ms). The embedded track is therefore `.srt` / `mov_text`
  regardless of the chosen sidecar format, and the results list says so.
- API key storage now uses the OS credential store reliably (initialised after app
  startup, so encrypted storage is available).
- Language pickers stay on untagged tracks and show the current choice, so a picked
  language can be changed or cleared later.
- A cancelled folder scan no longer leaves a stale error row.
- CI: releases build with `--publish never`; the build workflow installs ffmpeg so the
  integration tests can run on GitHub runners; `actions/checkout`, `actions/setup-node`,
  `actions/upload-artifact` and `actions/download-artifact` moved to v5 (the v4 pair still
  declares Node 20, which GitHub now forces onto Node 24).

## 1.0.0

- Five-step workflow: DeepL API key (add/remove, live status, usage quota, low-quota
  warning), folder scan with per-track chips and text previews, translation context,
  output destination (mpv-style sidecar, muxed into the container, or a chosen folder),
  subtitle format (.ass / .srt) with the embedded format reported.
- Reads embedded text subtitle streams (ass, srt, webvtt, mov_text) and sidecar files;
  image subtitle streams (pgs, dvdsub) are listed as not translatable.
- Translation through DeepL `/v2/translate` with the optional `context` parameter,
  chunked requests, up to 3 concurrent requests, retries with backoff on 429/5xx.
- Embedding uses `ffmpeg -c copy`: audio and video are byte-copied, never re-rendered;
  the muxed file is verified before the original is replaced.
- Language handling: DeepL language list, ISO-639 tag mapping, text-based guessing for
  untagged tracks, manual per-track language choice.
- Always-on state bar (current activity, character totals, quota, settings-save time),
  progress bars per step, error rows per phase, light/dark/system themes, settings saved
  on every change.
- Windows: NSIS installer + portable exe. Linux: AppImage.

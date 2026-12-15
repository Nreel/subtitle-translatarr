# Configuration

Settings are managed in the web UI (**Settings**) and persisted in `DATA_DIR/settings.json`.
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

- **Target language** — output language code (`RU`, `EN`, `JA`, etc.). Required for
  translation/context generation.
- **Source languages** — ordered priority list used to auto-select a source subtitle track
  per file. Lower entries are fallbacks. Empty list means only manually selected tracks
  can be queued.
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
- **Output format** — `ass` (default) or `srt`; output is always a sidecar next to the
  video.
- **Track preview lines** — number of lines requested by the UI track preview (default
  100; `0` means all; bounded to 100,000).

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
| `maxLines` | 1–50 (default 12): maximum subtitle lines per translation request. |
| `contextTokens` | `null` (auto) or 1024–1,000,000: app-side loaded context cap used for batch/context calculations. |
| `temperature` | `null` (model default) or 0–1. |
| `topP` | `null` or 0–1. |
| `topK` | `null` or 0–1000 integer (provider extension, dropped if rejected). |
| `presencePenalty`, `frequencyPenalty` | `null` or −2 to 2. |
| `seed` | `null` or 0–2147483647 integer. |
| `extraJson` | String up to 4,000 chars; JSON object merged into each `chat/completions` body. Reserved keys `messages`, `model`, `stream`, `response_format`, `max_tokens`, `max_completion_tokens` are rejected. |
| `systemPrompt` | Translation system-prompt template up to 12,000 chars. Empty uses the built-in default. Supports `{{source}}` (source language), `{{target}}` (target language) and `{{context}}` (formatted title/season brief, characters, glossary, style and notes; replaced with empty text when context mode is `none` or no profile exists). The built-in default is returned as `promptDefaults.systemPrompt` in the settings snapshot and shown prefilled in the Translation tab. |
| `reasoning` | `off` (default), `low`, or `default` (provider default). |
| `contextSettings` | Independent context/glossary sampling scope with the same sampling fields (`temperature`, `topP`, `topK`, `presencePenalty`, `frequencyPenalty`, `seed`, `extraJson`, `reasoning`); editable in the **Context / glossary** tab. |

The Backends UI shows shared runtime fields (Name, Base URL, API key, Model, Context mode,
History lines, Max lines per request, Context budget) and two model-settings tabs:

- **Translation** — edits the backend's top-level sampling fields and the **System prompt**
  template. The template is shown in an editable textarea with **Reset to default** and a
  **How to edit the system prompt** expandable guide. Placeholders: `{{source}}`, `{{target}}`,
  `{{context}}`. Keep the JSON-reply contract (`"history"`/`"lines"` user JSON and
  `{"1":"..."}` reply) because replies are validated as numbered JSON; leave out
  `{{context}}` to omit the brief, and use Reset/blank to restore the built-in prompt.
  The plain-text fallback for servers that reject JSON response formats keeps its
  built-in numbered-line system contract.
- **Context / glossary** — edits `contextSettings` for context/glossary generation jobs.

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

- **Gemma 4** (`/gemma[-_ ]?4|gemma4/i`): temperature `1.0`, top_p `0.95`, top_k `64`
  (Google's recommended sampling; keep thinking off).

Global `context` settings remain as a fallback when a backend has no `contextSettings`
object; per-backend values take precedence for context jobs.

Small **?** badges next to Context mode, History lines, Max lines per request and Extra
JSON explain these settings on hover/keyboard focus. The System prompt editor includes a
plain-language placeholder guide and a **How to edit the system prompt** expandable note.

### Queue

- **Auto translate** — automatically queue translation for missing target-language
  subtitles on title/file events and scans (when enabled).
- **Auto context** — automatically queue context/glossary generation for every title and
  season that needs translation and lacks a saved profile for the **current target
  language** (no profile, `profile.targetLang` missing, or it differs from
  `languageProfile.targetLang`). Runs on title/file events and scans, startup
  reconciliation, and when the target language changes or auto context is enabled.
  Movies/unseasoned titles use the title-wide `default` profile.
- **Concurrency** — fixed at `1`: one LLM job/request at a time.
- **Backend online check interval** — `queue.backendCheckSeconds`, 5–300 seconds, default
  **10 seconds**. Used both for background idle backend availability probes and for
  re-probing when all backends are unavailable and jobs are waiting; waiting jobs resume
  automatically when a backend comes online. New queued jobs are tried immediately.
  Legacy `retrySeconds` values migrate on load.

### Status bar

- **Notification display duration** (`statusBar.notificationSeconds`) — 1–300 seconds,
  default **10 seconds**. Controls how long transient status-bar notifications stay visible:
  incoming webhooks, Bazarr `scan-disk` integration results, queue events, translation
  warnings, and UI action/error notifications. Each notification row shows a shrinking
  countdown bar and remaining seconds; bursts queue behind the visible rows instead of
  being dropped, and recent events already in the overview when the page loads within this
  duration are shown too. Persistent progress/status rows (running job, library scan,
  recovery, waiting/queued/idle states) are not affected by this setting.

### Metadata sources

Select one or more providers for title metadata / context generation:

| Provider | Credentials | Best for |
| --- | --- | --- |
| AniList | None | Anime synopsis, genres, tags, structured characters (gender/age/role/aliases/description). |
| Jikan (MyAnimeList) | None | Anime/manga synopsis, genres, themes, characters; rate-limited. |
| TMDB | API key or v4 read token | Movies/TV overview, genres, keywords, cast, episode details. |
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

- **Sonarr/Radarr/Bazarr API connections** — URL + API key used for library sync
  (Sonarr/Radarr) and Bazarr `scan-disk` notifications; keys are stored separately from
  webhook tokens.
- **Webhook URLs/tokens** — per-source URLs (`/hooks/sonarr/<token>`, etc.) shown in the
  UI; **Regenerate** replaces one source token and invalidates the old URL immediately.
- **Path mappings** — `{ from, to }` prefix mappings applied to paths reported by the Arr
  stack. Longest matching `from` prefix wins; backslashes are normalized to `/`; mappings
  can map remote host paths to container paths (e.g. `/mnt/media/tv` → `/media`).
- **Availability monitoring and tests** — each API connection card shows **Alive /
  Unavailable / Not checked** health and a **Test** button that uses the typed (unsaved)
  URL/API key or the saved connection when blank (`POST /api/arr/test`). Sonarr/Radarr
  probe `GET /api/v3/system/status`; Bazarr probes `GET /api/series?start=0&length=1`.
  Background checks use `arr.checkIntervalSeconds` (default `300`, `0` disables, clamped
  `60–86400`) with the same anti-spam guards as metadata monitoring (single-flight,
  sequential 150 ms gap, jitter, failure backoff up to 24 h, manual Test cooldown 5 s).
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
    "trackPreference": "standard"
  },
  "output": { "format": "ass" },
  "preview": { "lines": 100 },
  "statusBar": { "notificationSeconds": 10 },
  "queue": {
    "autoTranslate": true,
    "autoContext": true,
    "concurrency": 1,
    "backendCheckSeconds": 10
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
    "checkIntervalSeconds": 300,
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

- Language codes uppercase; source languages de-duplicated and never equal to target.
- Output format allowed `ass` or `srt`; preview lines clamped 0–100,000; status bar
  notification duration clamped 1–300 seconds (default 10).
- Queue concurrency always 1; backend check interval clamped 5–300 seconds.
- Availability check intervals (`metadata.checkIntervalSeconds` and
  `arr.checkIntervalSeconds`) default to 300 seconds; `0` disables background checks;
  positive values clamp to 60–86400 seconds.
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
| Window | `previousLines` 0–30 (default 12), `followingLines` 0–30 (default 3), `maxChars` 0–20,000 (default 4,000), `sceneGapSeconds` 0.5–30 (default 3), `resetContinuityAtScene` (default true). |
| Meta | `targetLang`, `updatedAt`. |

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

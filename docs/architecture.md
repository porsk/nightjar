# Nightjar - architecture

Status: **draft for review** (2026-11-26). Nothing built yet. Rationale: `decisions.md`.
Tooling, testing, delivery: `engineering.md`. Scope: `product.md`.

**Guiding rule: simplest thing that works well.** No layer, package, service or abstraction until something
concrete needs it. Things deliberately left out are listed in §12.

## 1. Shape of the system

One container for the app, one for Postgres.

```
 Phone / desktop browser (PWA)                      AI clients (Claude Desktop / Code, …)
        │ REST /api/v1 · SSE /api/v1/events                │ MCP /mcp (token)
        ▼                                                  ▼
 ┌──────────────────────────── nightjar (one Node process) ───────────────────────────┐
 │ Fastify: serves the built PWA, REST API, SSE, MCP                                   │
 │ pg-boss job handlers in the same process:                                           │
 │   transcode (ffmpeg child process) → transcribe (sherpa-onnx in a child process)   │
 │   → enrich (AI, if enabled) · photos (sharp)                                         │
 └──────────────┬───────────────────────────────────────────────┬────────────────────┘
                │                                               │
              Postgres 19                              /data volume: media/, models/
```

- Heavy work never blocks requests: ffmpeg runs as a child process, transcription runs in its own child process (started when work arrives, ended when the queue is empty so the OS takes all model memory back),
  jobs are queued in Postgres (pg-boss) so they survive restarts and retry on failure.

## 2. Repository layout

```
apps/
  server/                Fastify app + job handlers
    src/
      main.ts            entry point: config → db → migrations → app → jobs
      config.ts          env vars, validated with Zod
      db/                Drizzle schema + migrations
      modules/           one folder per feature: routes.ts, service.ts, *.test.ts
      lib/               small shared helpers (logger, metrics, storage paths, events)
    test/                integration tests (Testcontainers)
  web/                   React PWA
    src/
      routes/            pages
      features/          recorder, entries, timeline, search, settings, …
      components/        shared UI components
      lib/               api client, i18n setup
    e2e/                 Playwright tests + audio fixtures
packages/
  shared/                Zod API schemas + types, i18n catalogues (hu, en), prompt library
eval/                    transcription evaluation script (clips git-ignored)
docker/                  Dockerfile, compose files
docs/
```

Three workspaces, plain pnpm workspace scripts. Modules are folders, not packages; they are added as features
arrive (M1 starts with `auth`, `entries`, `recordings`, `transcription`, `search`, `settings`).

## 3. Where abstraction is worth it (and only there)

Two small interfaces, because each has several real implementations **and** a fake for tests:

```ts
interface Transcriber {
  readonly modelId: string // the engine id, stored on the transcript
  readonly input: 'wav' | 'original' // local engines get a 16 kHz WAV, cloud engines the stored file
  transcribe(audio: AudioFile, language: 'hu' | 'en' | 'auto', signal: AbortSignal): Promise<Transcript>
  dispose(): Promise<void> // frees the model; created when jobs start, disposed when the queue is empty
}
// Local: sherpa-onnx (Whisper large-v3-turbo int8 by default, D-20) + Fake.
// Cloud (spec 010): one CloudProvider module per vendor (Soniox, Gladia) behind one cloud transcriber.

interface CloudProvider {
  id; label; secrets: [{ id: 'apiKey' }]
  capabilities: { maxAudioMs | null; formats; languages }; pricePerHour
  checkKey(call); upload(call, file); start(call, copy, language); poll(call, copy); remove(call, copy)
}
// apps/server/src/modules/transcription/cloud/: provider.ts, soniox.ts, gladia.ts, registry.ts,
// cloud-transcriber.ts, split.ts, secrets.ts, key-store.ts, cleanup.ts. Adding a provider is one module and one registry line.

interface AiProvider {
  enrichEntry(text: string, language: 'hu' | 'en'): Promise<EntrySuggestions> // summary, tags, people, places. Zod-validated
}
// M3: Anthropic (official @anthropic-ai/sdk, structured outputs), Ollama, Fake.
```

Everything else is plain functions and modules: services call Drizzle directly (no repository layer),
files go to the local filesystem (no storage interface), events are an in-process emitter.

## 4. Data model

```
users          id, username, email (nullable), name, locale, time_zone, created_at     (+ auth library's session tables)
access_tokens  id, user_id, name, token_hash, can_write, last_used_at, revoked_at
journals       id, user_id, name, is_default, created_at
entries        id, journal_id, entry_date (date), time_zone, title, body_md, language,
               mood (1-5), is_favourite, search_text, created_at, updated_at
recordings     id, entry_id, file_path, mime_type, duration_ms, status, failure, created_at
transcripts    id, recording_id, model (engine id), language, text, word_times, is_user_edited, transcribed_at, updated_at
provider_secrets  provider_id, ciphertext (AES-256-GCM under the instance secret)     (spec 010, instance-wide)
cloud_copies   id, provider_id, user_id, recording_id, vendor_ref (jsonb ids)         (copies not yet deleted at a vendor)
photos         id, user_id, entry_id, width, height, size_bytes, created_at          (spec 018; files at media/<user>/photos/<id>.jpg + .thumb.webp)
               index (entry_id, created_at, id); no path columns, the keys come from ids
tags, entry_tags (entry_id, tag_id, source 'user'|'ai')
prompts        id, user_id, text, created_at (own questions only; the built-in library is code in packages/shared, spec 028)
suggestions    id, entry_id, provider, model, payload (jsonb), status, created_at
```

- `entry_date` + `time_zone` drive look-backs, so "on this day" is right regardless of server time zone.
- `suggestions.provider` doubles as the record of "this entry was sent to Claude" - no separate audit table.
- Delete is a real delete (with confirmation), including files. Files are removed after the database commit (entry, journal, photo); a crash in between leaves orphan files, which the start-up sweep of `media/<deleted user>` does not cover but is accepted.
- **Photos (spec 018):** uploaded one at a time to `POST /entries/:id/photos`, sniffed by bytes, then sharp (at most 2 at once, cache off) writes a 2560 px JPEG and a 480 px WebP thumbnail, auto-oriented, flattened on white and without any metadata (EXIF, GPS, XMP gone). The original is never kept. Uploads are limited to 30 per minute per user; the two image GET routes are outside the general API rate limit (the browser caches them for a year, immutable).
- **Photo upload queue (web):** one app-wide queue above the routes (`PhotoUploadsProvider`), one upload at a time, so uploads survive navigation and the Android back gesture; views show the part that belongs to their entry. Only a reload or closing the tab loses it, and the browser prompts then.
- **Word times (spec 019):** `transcripts.word_times integer[]` (`[start0, end0, ...]` ms, two per word of `text`, null = untimed, at most 50,000 words), written in the same statement as `text`. Soniox tokens and Gladia words are mapped onto our words by character position (`timesFromPieces`, shifted by each part's start for split recordings); the local Whisper child returns VAD segments and the parent estimates times by character length (`estimateWordTimes`). An edit re-aligns the times with a word diff. Times are only sent on the entry page (`GET /entries/:id/recordings`, the transcript PATCH and retranscribe).
- Every table that holds user data also has a `user_id` (see "Ready for many users"). The sketch above is the
  long-term shape; M1 builds only the subset below.

### M1 data model

The one place the M1 specs (`docs/specs/001` to `007`) take their tables from. Later milestones add columns and
tables with forward-only migrations.

```
users ─< entries ─< recordings ─── transcripts (0 or 1)
instance_settings (one row, no user)       pg-boss jobs { userId, recordingId }
```

| Table | Key columns | Notes |
|---|---|---|
| `users` (+ Better Auth `sessions`, `accounts`, `verifications`) | id, `username` (unique, lowercase, 3 to 32 of `a-z 0-9 . - _`), `email` (nullable, unique, unused until OAuth or a hosted version), `name` (what we call the user), `is_admin`, `ui_language` (`hu`/`en`, default `en`), `entry_language` (`hu`/`en`/`auto`, starts equal to `ui_language`), `time_zone` (IANA), `theme` (`system`/`light`/`dark`, default `system`), `current_journal_id` (null = all journals), `lookbacks_enabled` (default true; spec 027), `last_seen_version` (newest version whose notes the user saw, default `0.7.0`; spec 029), created_at | Per-user settings live on the user row. First account is the admin. More accounts are made by an admin (spec 012) |
| `instance_settings` | id (always 1), `transcription_enabled` (default false), `auth_secret`, `setup_code_hash`, updated_at | The only instance-wide table, so no `user_id`. `auth_secret` is made on first start and signs session cookies. `setup_code_hash` holds the hash of the current setup code until the first account exists |
| `journals` | id (uuid), user_id, `name` (1 to 40, unique per user ignoring case), `emoji` (nullable, one emoji), `is_default`, created_at, updated_at | Spec 015. One default journal per user, made in the transaction that makes the user. Unique `(id, user_id)` for the composite keys below |
| `entries` | id (uuid), user_id, `journal_id` (not null), `entry_date` (date), `body_md` (text, may be empty), `mood` (smallint, null or 1 to 5), `is_favourite` (default false), `search_text` (text: lower + unaccent of body and transcripts, kept by database triggers), created_at, updated_at | Many entries per day. `entry_date` is the day it is about, never recomputed |
| `recordings` | id (uuid), user_id, entry_id, `file_path` (relative), mime_type, size_bytes, duration_ms, `language` (`hu`/`en`/`auto`, what was asked), `status`, created_at, updated_at | `status`: `pending`, `transcribing`, `done`, `failed`, `skipped` (transcription was off) |
| `transcripts` | id (uuid), user_id, recording_id (unique), `model`, `language` (`hu`/`en`, detected), `text`, `is_user_edited`, created_at, updated_at | One per recording. User edits are never overwritten |

- Indexes: `entries (user_id, entry_date desc, created_at desc, id)`, `entries (user_id, journal_id, entry_date desc, created_at desc, id)`,
  partial `entries (user_id, entry_date desc, created_at desc, id) where is_favourite`, GIN `gin_trgm_ops` on `entries.search_text`,
  `recordings (entry_id)`, `recordings (status)`.
- Composite foreign keys keep journals private in the database: `entries (journal_id, user_id)` and `users (current_journal_id, id)` both point at `journals (id, user_id)`. The entry key is `NO ACTION`, so deleting a user still cascades through entries and journals in one statement; the user key is `ON DELETE SET NULL (current_journal_id)`. Deleting a journal that still has entries fails, so the API moves or deletes them first (one transaction, files removed after the commit).
- Every query filters by the signed-in user's `user_id`. Another user's row answers 404, never 403, so ids don't leak.
- `entries.search_text` is rebuilt by database triggers in the same transaction whenever the body of the entry changes, a transcript is created, edited or deleted, or a recording is deleted. The migration creates the `pg_trgm` extension and fills the column for existing rows.
- Files: `/data/media/<user_id>/recordings/<recording_id>.<ext>` (original upload, as is) and
  `/data/models/<model_id>/`. Only the storage module builds these paths.
- Live updates (SSE `/api/v1/events`, per user): `recording.updated { entryId, recordingId, status }`;
  admins also get `model.updated { state, downloadedBytes, totalBytes, activeModel, models }` (`models` is the whole
  list with the state of each model). Everyone gets `transcription.changed` when the engine or the on/off switch
  changes, so a basic user's "where transcription runs" line stays current. `account.changed` is not sent to the
  browser: the stream handler closes that user's open streams (role change, password change or reset, delete), and the
  browser reconnects and refetches `me`.
- Jobs: pg-boss queue `transcribe` (policy `short`, key = recording id, 2 retries), taken one at a time by `worker.ts`.
  The handler only works on recordings still `pending` or `transcribing`, so a duplicate job is a no-op, and a
  transcript the user edited is never overwritten. Job log lines carry `jobId` and the `requestId` that queued it.
- Live events are SSE frames named after the event (`event: recording.updated`, `event: model.updated`) fed by
  Postgres `NOTIFY` on channel `nightjar_events`; every web process `LISTEN`s and forwards to its own browsers.
- Uploads (spec 021): table `uploads` (id, user, declared size, part size, language, target `entry_id` or `entry_date` + `journal_id`, `status` receiving/joining/done/failed, `recording_id`, `error`, `created_at`); parts are files `media/<user_id>/uploads/<upload_id>/<n>`, no extension or name. pg-boss queue `upload-expire` holds one delayed job per upload (24 h after create, `startAfter`, key = upload id); its handler deletes the row and folder and throws for a `joining` row so pg-boss tries again in 10 minutes. A server start sets `joining` back to `receiving`.
- Audio index (spec 023): `recordings.seekable` is false for a webm without a seek index (Cues) and duration. On save the server remuxes a webm with ffmpeg stream copy (`-c copy -cues_to_front 1`) into a temp file and stores that instead (same audio packets); a failed remux stores the original with `seekable = false`. pg-boss queue `audio-backfill` (one job at every start, singleton key) remuxes the stored webm files with `seekable = false`, oldest first, one at a time, after a free disk space check: temp file, atomic rename over the stored key, then the row update scoped to the recording id (a file whose row vanished meanwhile is removed). Counter `nightjar_audio_remux_total{source,result}`.
- Web delivery (spec 023): `@fastify/compress` (br, gzip, over 1 KB, text types only; never the event stream, audio, photos, fonts or 206 answers). `/assets/*` are `public, max-age=31536000, immutable`, every other built file `no-cache`.
- Data folder: `media/<user_id>/recordings/<id>.<ext>` (original), `media/<user_id>/uploads/<upload_id>/<n>` (parts of an unfinished upload, at most 24 h), `models/<model_id>/` (model files),
  `models/<model_id>.<n>.part` (download in progress), `tmp/` (uploads and WAVs while a job runs, emptied after).
- `instance_settings` also holds `active_model` (id of the model new jobs use) and the download slot: `model_download_state` (idle, downloading, failed), `model_downloaded_bytes`, `model_download_id` (which model), `model_download_use` (switch when done) and `model_download_error` (`download_failed` / `disk_full`). Progress is saved about once a second and announced with `NOTIFY`, so any process can read it. One download at a time.
- Limits: uploads up to 200 MB and recordings up to 3 hours (one constant, `maxRecordingMs`), so a recording is never too big to hold in memory while it is transcribed. A job that runs longer than 5 times the audio length (at least 10 minutes) counts as stuck and is retried; on start, recordings left in `transcribing` are queued again.
- Not in M1: journals, title, mood, favourites, tags, photos, prompts, suggestions, access tokens, `entries.time_zone`
  (journals and title are open questions in `docs/specs/m1-summary.md`).

## 5. API

- REST + JSON under `/api/v1`. Zod schemas in `packages/shared` are used by Fastify for validation and by the
  web app for types - one source of truth, no code generation.
- Audio uploads (spec 021): `POST /api/v1/uploads` (create, 8 MiB parts chosen by the server), `PUT /api/v1/uploads/:id/parts/:n` (raw `application/octet-stream`, own parser, exact length, written to `<n>.<random>.tmp` then renamed to `<n>`), `GET /api/v1/uploads/:id` (which parts arrived, read from the folder), `POST /api/v1/uploads/:id/complete` (idempotent: `receiving` to `joining` by one `UPDATE`, join, sniff, measure, `saveRecording`, `done`; a refusal sets `failed` with the code, an unexpected error sets `receiving` again), `DELETE /api/v1/uploads/:id`. Create 30 per minute and parts 120 per minute per user plus 600 per minute per address; parts are outside the general per-address limit. The upload routes sit in their own Fastify scope, so only they accept `application/octet-stream`; the join writes through a file handle so a disk error is a 500, never a crash. Photos stay multipart in one request (the `@fastify/multipart` plugin is registered by the photo routes). `POST /api/v1/recordings` no longer exists. Files are always type-checked by content (magic bytes).
- Live updates: one SSE stream per logged-in browser (`/api/v1/events`): transcript ready, job failed, etc.
- Users (spec 012): `GET/POST /api/v1/admin/users`, `PATCH/DELETE /api/v1/admin/users/:id`, admin only, the flag read fresh from the database on every request. Better Auth's admin plugin is not used. Role changes and deletes run in one transaction under `pg_advisory_xact_lock`, so at least one admin always remains. A delete removes the user row (foreign keys remove the rest), then the `media/<user_id>/` folder; a server start removes folders of users that no longer exist. No route lets anyone read another user's content, admins included.
- Own account: `POST /api/v1/me/password` calls Better Auth's `changePassword` with `revokeOtherSessions`; its own HTTP route stays unexposed. `PATCH /api/v1/me/settings` also takes `theme`.
- Download: `GET /api/v1/recordings/:id/audio?download=1` adds `content-disposition: attachment; filename="nightjar-YYYY-MM-DD-HHMM.<ext>"` (saved time in the owner's time zone, stored extension). `recording.fileName` carries the same name.
- Journals (spec 015): `GET/POST /api/v1/journals`, `PATCH/DELETE /api/v1/journals/:id`, all scoped to the signed-in user (another user's id answers 404 `journal_not_found`, admins too). `journalId` on entries, timeline items, search results and new recordings; `currentJournalId` on `me` and `PATCH /api/v1/me/settings`.
- Look-backs (spec 027): `GET /api/v1/lookbacks?date=YYYY-MM-DD[&journal=id]` answers the first entry of the same day a month ago and 1, 2, … years ago for the signed-in user (`users.lookbacks_enabled` turns it off in settings).
- Favourites and filters (specs 016, 017): `isFavourite` on entries; `GET /api/v1/entries` takes `journal`, `from`, `to`, `mood=4,5`, `favourite=1`, `audio=1` and answers `total` only when a filter other than the journal is set; `POST /api/v1/search` takes the same as `journalId`, `from`, `to`, `mood[]`, `favourite`, `audio`. One server helper turns them into SQL conditions for both routes.
- Calendar (spec 026): `GET /api/v1/calendar?month=YYYY-MM[&journal=]` answers the marks per day (entries, rounded average mood), the month numbers (entries, active days, words, mood counts, longest run) and `hasEntries`; `GET /api/v1/calendar/year?year=YYYY[&journal=]` answers the entries per month for the month picker. Both are per-user and read-only.
- Errors: one consistent JSON shape `{ error: { code, message } }`; the UI maps `code` to an i18n key.

## 6. Transcription

1. Browser uploads the original recording (webm/opus or mp4/aac) → saved as-is, entry shows "Transcribing…".
2. Job: ffmpeg → temporary 16 kHz mono WAV.
3. Job: Silero VAD (built into sherpa-onnx; stops invented text on silence) → model → transcript → saved → temp WAV deleted → SSE event.
   Sherpa runs in its own child process, one at a time. It starts when a job needs it and ends when no job is
   waiting, so the OS gets all model memory back (about 1.8 GB peak, 130 MB idle). If the child dies, the waiting
   job fails and the next job starts a fresh child. Whisper is allowed 25 tokens per second of audio, because
   the default of 6 cuts Hungarian short.
4. If AI is enabled → enrichment job.

Transcription is off by default (D-23). When the admin turns it on in Settings, the model downloads
(checksum-verified, with progress) into `/data/models`, or is used as is if already there. Nothing is baked into the
image (hundreds of MB). A small JSON list in the repo names the supported models: Whisper large-v3-turbo int8 (default,
D-20), large-v3 int8 and turbo full precision for older CPUs (D-47, spec 009). The admin picks the active model in
Settings; downloaded models stay on disk until deleted. A job reads the active model when it starts; the transcribe job
drops the loaded transcriber before it creates one for another model, so only one model is in memory. Each transcript
stores the id of the model that wrote it, and "transcribe again" (`POST /api/v1/recordings/:id/retranscribe`) queues a
recording again with the active engine; the old transcript stays until the new one is saved. A confirmed replace of an edited transcript is kept in `recordings.replace_edited` (cleared when the job ends), so a restart that queues the recording again does not lose it.

### Cloud engines (spec 010)

The admin can make a cloud provider the one active engine (`instance_settings.active_engine` holds a local model id or a
provider id). Soniox and Gladia each live in one module; the job does not know which. For a cloud engine the job skips
the WAV step and hands the stored file over. The cloud transcriber:

1. deletes copies a stopped attempt of the same recording left (`cloud_copies`);
2. copies the audio with ffmpeg (stream copy) into a container the provider accepts (webm to ogg for Gladia) and, for a
   provider with a length limit, cuts it into parts in pauses (`silencedetect`);
3. per part: upload, start, poll every 3 s until done or the part deadline;
4. joins the texts, and in `finally` deletes every copy at the vendor. A copy that could not be deleted stays in
   `cloud_copies` and the `cloud-cleanup` job retries it (also queued at every start).

A bad key, no credit or rejected audio fail the recording at once (`recordings.failure`); an unreachable vendor or a
timeout follow the normal retries. Nothing falls back to another engine. API keys are write-only, encrypted with
AES-256-GCM (key from HKDF over the instance secret: `NIGHTJAR_SECRET_KEY`, else `secret.key` in the data folder),
never returned, never logged. A key that no longer decrypts shows as unreadable and the engine as `needs_key`.
Settings shows this month's use per provider (audio length of its transcripts times the list price, an estimate).

## 7. Search

Substring search (D-46): `entries.search_text` holds the lower-cased, unaccented text of the entry and all its transcripts, with a `pg_trgm` GIN index. `POST /api/v1/search` (words in the body, never in a URL) splits the query on whitespace, normalizes each word the same way, and ANDs one parameterized `LIKE '%word%'` per word (`\`, `%`, `_` escaped), so a word matches anywhere inside a word and accents and case do not matter. No stemming. Words under 3 characters cannot use the trigram index and scan the user's entries, which is fine at household scale. Results are one per entry, newest first, at most 50.
Snippets: the database cuts a 230 character window around the first match (typed text before transcripts) and returns it together with a per-character normalized copy, because `unaccent` can change lengths (ß becomes ss). The server finds every word in the normalized copy, maps each match back to the original characters through that per-character copy and marks them, so accents show as written. It escapes everything but `<mark>`.

## 8. AI and MCP (M3, opt-in)

- **Configured by the admin in Settings** (D-24): provider (`off` | `anthropic` | `ollama`), model (Claude default
  `claude-opus-5-5`), API key or Ollama URL. The key is stored encrypted in the database; each user opts in for their own entries.
- Enrichment sends entry text and transcripts only (never audio or photos), gets Zod-validated structured output of summary, tags, people and places, stores it as a
  suggestion the user accepts or dismisses, in the entry's language. Entries show "processed by …".
- MCP: official TypeScript SDK, Streamable HTTP at `/mcp`, bearer token (read-only unless `can_write`).
  Tools call the same services as the REST API.

## 9. Web app

React 19 + Vite, React Router, TanStack Query for server data, react-i18next, `vite-plugin-pwa` (installable,
app shell cached). Recorder: `MediaRecorder` + Web Audio level meter + Wake Lock (screen stays on).
WCAG 2.2 AA. The app follows the system light/dark theme unless the user picked Light or Dark (`users.theme`). The tokens live on `:root` (dark), `:root[data-theme="light"]` and the light media query for `:root:not([data-theme="dark"])`; a blocking `/theme-boot.js` sets `data-theme` from `localStorage` before first paint, and the saved theme wins once `/me` arrives. Settings has five tabs with their own URLs (`/settings/general`, `/journals`, `/transcription`, `/users`, `/account`); basic users get General, Journals and Account. The journal pill (header of Ma, Idővonal, Keresés) and the filter sheet are a bottom sheet on a phone and a popover on a wide screen; the applied filters live in the page URL (`when=week|month|year` or `from`/`to`, `mood`, `fav`, `audio`). Offline recording queue (IndexedDB) arrives in M4.

## 10. Security, privacy, operations

- Auth via Better Auth (MIT): username + password (Argon2id, username plugin), httpOnly SameSite cookies.
- `@fastify/helmet` (CSP, headers), `@fastify/rate-limit` on login/uploads.
- Non-root container; only `/data` writable. No telemetry; outbound traffic only for model downloads, opt-in AI and, while the admin has made a cloud transcription provider the active engine, the audio and language hint sent to that provider (deleted there after each job).
- pino logs with redaction - never log journal text, transcripts or file names.
- HTTPS required for the microphone (except `localhost`): docs show Caddy / Traefik / Tailscale setups.
- Config via env vars validated at startup. Migrations run automatically on start.

## 11. Observability

No extra services. Everything is in the app process.

| What | How |
|---|---|
| Logs | pino, JSON to stdout, with redaction (no journal text, transcripts or file names) |
| Request id | Every request gets a random UUID `reqId` (an incoming `x-request-id` is ignored). It is returned in the `x-request-id` response header and is on every log line of that request. Jobs will log their `jobId` and the `requestId` of the request that enqueued them |
| Health | `/healthz` (process is up), `/readyz` (database reachable, migrations done) |
| Metrics | Prometheus `/metrics` using `prom-client` on a separate internal port (`NIGHTJAR_METRICS_PORT`, not published by default): request latency, job duration, transcription speed (real-time factor), queue depth |

## 12. Deliberately not doing

| Left out | Why |
|---|---|
| Separate worker container | One process is enough for one household |
| Repository layer, storage interface, DI container | Drizzle + filesystem directly are clear and testable |
| Turborepo / Nx | 3 workspaces, pnpm scripts suffice |
| OpenAPI generation | Shared Zod types cover our own client |
| Storybook | Component tests + Playwright screenshots cover it |
| Rotating the instance secret | A changed secret makes the saved provider keys unreadable; they are entered again (spec 010) |
| Soft delete / trash | Confirmation dialog instead |
| More than one active transcription engine, per-user or per-recording engine choice | One engine for the whole installation (spec 010) |
| Event bus across processes | Single process → in-memory emitter |

## 13. M0 spikes

| Question | Check |
|---|---|
| Hungarian accuracy on the owner's voice | Eval harness, own clips |
| sherpa-onnx native addon on Node 26 / arm64 / slim image | Build the Docker image on both architectures |
| iOS PWA recording stops when the screen locks | Test on a real iPhone, report to the owner |
| CPU-only transcription speed | Measure in eval (real-time factor per model) |

## Ready for many users (not built yet)

The first version serves one person, but nothing should assume that. Later: family accounts on a homelab, OAuth
sign-in, maybe a hosted version.

| Rule | Why |
|---|---|
| Every table row (entries, audio, photos, tags, journals, jobs) has a `user_id`; every query filters by the signed-in user | Adding accounts later is a feature, not a rewrite |
| API tests check that one user can never read or change another user's data | Cheap now, critical later |
| Files live under per-user folders and are only touched through one storage module | Per-user quotas, backup or object storage later without hunting paths |
| Auth through Better Auth only; no hand-rolled sessions | OAuth providers are config + plugin, not new code |
| First account made in the setup wizard is the admin | Natural place for "invite people" later |
| Settings are per user (language, time zone); only server things (AI keys, models) are instance-wide | Each person keeps their own setup |
| Jobs carry the `user_id` and only need Postgres | Workers can move to their own process when a hosted version needs to scale |

## Ready to scale later (D-32)

No new services now. These rules keep a hosted version possible without a rewrite.

| Rule | Later it allows |
|---|---|
| Live events (e.g. "transcript ready") go through Postgres `LISTEN/NOTIFY`, never an in-process emitter | Several web containers behind a load balancer |
| Separate `web` and `worker` entry points in code; one process runs both today | Web and workers as separate containers from the same image |
| Every job is safe to retry or run twice | Many workers, crashes mid-job |
| Storage module takes keys, not file paths | Object storage (S3-style) instead of `/data` |
| No important state in process memory (login rate limit is the one exception) | Stateless web containers |
| Queue = pg-boss on Postgres, no broker | Swap is contained in one module if ever needed |

```
Today:   [ one container: web + worker ] ── Postgres ── /data
Later:   [ web ×N ] + [ worker ×M ] ── Postgres (queue + notify) ── object storage
```

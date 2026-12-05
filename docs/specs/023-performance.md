# 023 Performance

Status: done
Milestone: 0.7.2

## Why
The owner asked for a performance pass (D-111). Measured on 0.7.1 with 1,461 entries: the server and database
answer in under 50 ms everywhere and need no index changes, but the app gets slow on a phone. Going back to a
timeline with 330 cards takes 2.9 s (one 2.7 s long task), one live event refetches all 11 loaded pages, the app
starts with a three-step waterfall, nothing is compressed, and seeking to 7:30 in a recording on a slow link
downloads 6.5 MB and takes 13 s.

## Scope
In: seven fixes (F1 to F7) and a Playwright perf suite with budgets (D-113).
- **F1** cheap cards and lists.
- **F2** a query policy that doesn't refetch every loaded page (D-116).
- **F3** a shorter start: `/me` first, lists don't wait for `/journals`, the entry loads on tap.
- **F4** brotli / gzip and long-lived caching for the built files (D-115).
- **F5** audio: nothing downloads on open, recorded webm files get an index on save, and a backfill job for the
  ones already stored (D-114).
- **F6** loading indicators: built by spec 022, measured here.
- **F7** code splitting: lazy routes, a vendor chunk, one language at a time.

Out (not now): deferred transcript rendering (all words still render at once), list virtualization, server or
index changes for speed, browser caching of audio (stays `private, no-store`, owner's choice), a CDN or edge cache
inside the app, HTTP/2 push or preload hints, image changes (photos are already small WebP thumbnails).

## What was measured (0.7.1)
Scripts from the investigation become the perf suite below. Ranked by effect:

| # | Cause | Where | Fix |
|---|---|---|---|
| 1 | Render cost grows with every loaded page: no memo on cards, a new `Intl.DateTimeFormat` per card, 3 query subscriptions per card, every item re-renders, and the desktop entry view mounts a full second list before the entry fetch starts | `format.ts:40-41`, `dates.ts:14-15`, `entry-card.tsx:22`, `card-marks.tsx:10`, `timeline-list.tsx:73-85`, `routes/entry.tsx:296-305` | F1, F3 |
| 2 | Refetch storms: no `staleTime` on the timeline, refetch on focus and mount, the live events `open` handler invalidates the timeline every time; one live event refetches all 11 pages; app start fetches some data twice | `api.ts:149-166`, `main.tsx:17-19`, `use-live-updates.ts:17-21, 42-46` | F2 |
| 3 | Start waterfall: `/setup`, then `/me`, then data; lists also wait for `/journals` | `app.tsx:31, 45-47`, `journals.ts:32` | F3 |
| 4 | No compression; `/assets/*` served with `max-age=0` | `app.ts`, `app.ts:228-230` | F4 |
| 5 | `preload="metadata"` pulls 67 KB to 1 MB on open; MediaRecorder webm has no index (Cues) or duration, so a seek downloads up to the target | `recording-card.tsx:229-232` | F5 |
| 6 | Transcript renders every word at once, `splitWords` on every render | `recording-card.tsx:292` | not now |
| 7 | One 707 KB chunk, every route imported up front | `app.tsx:7-16` | F7 |

## Flows

```
Start (signed in)        before: /setup ─► /me ─► /journals ─► data
                         after:  /me ─► data (today's list, timeline page 1, journals in parallel)
Start (signed out)       /me 401 ─► /setup ─► setup wizard or login

Tap a card               click ─► prefetch entry + recordings + photos ─► route change ─► pane renders
                                                                          └─► desktop: row list renders after the pane

Timeline list (11 pages cached)
  back / mount, data < 60 s old ─► no request
  back / mount, data older     ─► page 1 only, merged on top ("head refresh")
  window focus                 ─► no request
  live event for entry X       ─► the one page holding X (page 1 if X isn't loaded) + X's entry queries
  live events reconnect        ─► head refresh + every other query refetched
  a change made on this device ─► full refetch, as today

Audio                    open ─► 0 bytes ─► play or seek ─► range requests near the target (the index is at the front)
```

## Data

Migration (the next free number when it is built), table `recordings`:

| Column | Type | Notes |
|---|---|---|
| `seekable` | boolean, not null, default true | false when the stored file is a webm without an index (Cues) and duration |

- The migration sets `seekable = false` for every existing row whose `file_path` ends in `.webm`. Other formats
  stay true (ogg, m4a, mp3, wav, flac files are stored as uploaded, as today).
- Drizzle schema gets the same column. No index: the backfill reads the few false rows once.

## Server behaviour

### F4 Compression and caching
- **Library:** `@fastify/compress` 9.3.1 (latest on npm, checked 2026-12-05, MIT; its compatibility table lists
  8.x and up for Fastify 5). No install script.
- Registered once for the whole app. Encodings in this order: `br`, then `gzip`, else none. Brotli quality 5 and
  gzip level 6, so compressing on the fly stays cheap on a Raspberry Pi. Threshold 1 KB.
- **Compressed:** JSON (`application/json`), HTML, CSS, JavaScript, SVG and the web manifest.
- **Never compressed:** the live events stream (`text/event-stream`, the route opts out so events are never
  buffered), audio, photos and thumbnails, fonts, and any `206` range answer. Compressed answers carry
  `vary: accept-encoding`.
- **Caching of the web app** (`@fastify/static` options and the not-found handler):

| What | `cache-control` |
|---|---|
| `/assets/*` (file names carry a content hash) | `public, max-age=31536000, immutable` |
| `index.html`, the SPA fallback for app routes, `sw.js`, the workbox file, manifest, icons, `theme-boot.js` | `no-cache` (the browser revalidates with ETag / Last-Modified) |
| API answers | unchanged |
| Audio | unchanged: `private, no-store` (owner's choice, D-114) |
| Photos and thumbnails | unchanged: `private, max-age=31536000, immutable` |

### F5 Audio index on save (remux)
- The upload complete step (both the recorder and the upload screen use it, D-103) checks the joined file and
  measures its length as today. When the file is webm, it then runs ffmpeg with stream copy (`-c copy`, no
  re-encode) and the Matroska option that puts the index (Cues) at the front, into a temp file next to it, and
  stores that file instead. ffmpeg also writes the duration into the header. The audio packets are the same bytes;
  only the container changes. `seekable` is true.
- Other formats are stored as they come (`seekable` true).
- If the remux fails (not expected: the file has just been decoded in full), the original is stored as today with
  `seekable` false, a warning `recording remux failed` is logged with the recording id only, and the backfill tries
  it again on the next start. The recording is never lost or refused because of the remux.
- The stored `size_bytes` is the size of the stored file.
- The ffmpeg call uses the same input rules as the other calls (`-protocol_whitelist file`, the format named
  explicitly).

### F5 Backfill job
- A pg-boss job `audio-backfill`, queued at every start with a singleton key (never two at once). The worker takes
  recordings with `seekable = false`, oldest first, one at a time:
  1. remux the stored file into a temp file, as above;
  2. rename the temp file over the stored key (atomic on the same disk);
  3. update `size_bytes` and `seekable = true`, scoped to the recording id; if the row is gone (deleted meanwhile),
     remove the new file.
- A failure leaves the row and file as they were, logs `audio backfill failed` with the recording id, and the job
  goes on with the next one. At the end it logs one line with the counts done and failed. No file names or paths
  in any log line.
- A player that is mid-playback on that exact file can hiccup once (its next range request reads the new file);
  the job runs right after an update, when that is unlikely. The transcription job reading the same file is not
  affected (it keeps its open file).
- Needs free disk space for one copy of the largest recording at a time.
- **Metric:** counter `nightjar_audio_remux_total` with labels `source` (`save`, `backfill`) and `result` (`ok`,
  `failed`).

## Web behaviour

### F1 Cheap cards and lists
- **Formatters:** one module-level cache of `Intl.DateTimeFormat` (and `Intl.NumberFormat` where used) keyed by
  locale, time zone and options. `formatTime`, `formatDate`, `hourIn`, the date helpers in `dates.ts` and the day
  headings all use it, so a list builds a handful of formatters, not one per card.
- **Cards take props, not queries:** `TimelineList` (and Ma's today list) read `me` and the journals once and pass
  each card its time zone, language and its journal (or nothing when the journal line is hidden). `EntryCard`,
  `CardJournal`, `CardPhotos` and `CardStar` have no `useQuery` or `useJournals` inside.
- **Memo:** `EntryCard` is wrapped in `React.memo`. Items keep their identity across refetches (TanStack Query's
  structural sharing, on by default) and every callback passed to a card is stable, so a refetch or a new page
  re-renders only the cards that changed.
- **Desktop split view:** the entry pane renders first; the row list beside it renders as a low-priority (deferred)
  render right after, so a tap never waits for 330 rows. Moving between entries in the split keeps the same list
  mounted (no remount, no scroll jump).

### F2 Query policy
- **Defaults** (`main.tsx`): `staleTime` 60 s for every query that doesn't set its own. Queries that set one keep
  it (`setup` never stale, `entry` 5 s, `search` and the filter match count 0). `refetchOnWindowFocus` stays on for
  the small single-request queries (it only refetches stale ones).
- **Timeline lists** (`['timeline', 'pages', …]`): no refetch on window focus. On mount they refetch in full only
  when a change made on this device invalidated them; otherwise, when their data is older than 60 s, they do a
  **head refresh**.
- **Head refresh:** fetch page 1 of that list (no cursor), then merge: the fresh page 1, followed by the cached
  items that sort after the last fresh item and aren't in it, kept in their pages. Page params and the last page's
  next cursor stay, so scrolling on loads the next page as before. Entries deleted from the top are gone; entries
  pushed down by new ones stay. Deeper pages are not refetched (they change only by edits, which this device
  refetches in full, or another device, which a reload picks up). The merge is a pure function with unit tests;
  the sort order is the server's (entry date newest first, then created newest first, then id).
- **Live events** (`use-live-updates.ts`):
  - first `open` of the stream: nothing is refetched (the screens just loaded their data);
  - `open` after a reconnect: a head refresh of each mounted timeline list, and every other query is invalidated
    (as today, but the timeline lists are left to the head refresh);
  - `recording.updated` for entry X: invalidate X's entry, recordings and photos queries and the day lists (Ma);
    for each mounted timeline list, refetch the one page that holds X (with that page's own cursor), or do a head
    refresh when X isn't loaded; lists that aren't mounted are marked stale (their data stays), so their next mount
    does a head refresh.
- **Changes made on this device** (create, edit, delete, move, star, mood, date, photos, journal changes) keep
  invalidating `['timeline']` as today: the mounted list refetches its pages, the others refetch in full on their
  next mount. The user caused the change, and the result is exact.

### F3 Start and the tap
- **`/me` first:** the signed-in app asks `/me` on start. 200: the app renders. 401: the app asks `/setup` once and
  goes to the setup wizard when it's needed, else to the login page (with `next` as today). With a session,
  `/setup` is never requested. The login and setup pages, opened directly, behave as today.
- **Lists don't wait for `/journals`:** the journal scope of a list comes from `me.currentJournalId` (the server
  clears it when that journal is deleted). The today list, timeline page 1 and `/journals` start together right
  after `/me`. If a list answers 404 `journal_not_found` (a long-open tab whose journal was deleted on another
  device), the app refetches `/me` and the list follows the new scope; no error shows.
- **Prefetch on tap:** pressing a card (its click, before the route changes) starts the entry, recordings and photos
  queries for that entry; the entry page then uses those requests (never a second request for the same URL).
- **No duplicates at start:** no URL is requested twice during start-up (the live events `open` no longer
  invalidates, see F2).

### F5 Audio in the browser
- The player's `<audio>` has `preload="none"`: opening an entry downloads no audio. The time label already uses
  `durationMs` from the API. Play or a seek on the progress bar starts loading; with the index at the front, a seek
  costs a small request for the header and index plus a range near the target.

### F6 Loading indicators
Built as spec 022 describes. This spec only checks them under the slow profile (AC-12).

### F7 Code splitting
- **Lazy routes:** settings (all tabs), upload, recorder, writer, setup and the entry page are loaded when first needed, each as its
  own chunk. Ma, Idővonal, search and login stay in the main chunk. (The entry page was first planned to stay there; moving it out
  took 30 KB off the first visit, which the 2.0 s budget of AC-8 needed. The warm-up fetches it, so a tap rarely waits.) While a route chunk loads, the
  page area shows the shared delayed loading block of spec 022 (nothing for 200 ms, then the hidden "Betöltés…"
  status and skeleton lines).
- **Warm-up:** once the first screen has shown and the browser is idle, it fetches the recorder, writer and entry chunks
  in the background (Ma's two main buttons and every card open them), so the first tap doesn't wait. The service worker already
  caches every chunk after the first visit.
- **Vendor chunk:** React, React DOM, React Router, TanStack Query, i18next and react-i18next go into one chunk
  that changes only when those packages update. Set with Vite 8's chunk-splitting option (check the current Vite /
  Rolldown docs for its exact name).
- **One language at a time:** the `hu` and `en` catalogues become separate chunks. Before the first render the app
  loads the browser's language; when `/me` names the other UI language, that catalogue loads and the app switches;
  changing the language in Settings loads it the same way. No fallback catalogue is loaded (the i18n completeness
  test keeps every key in both).

## Perf suite (D-113)

- **Where:** `e2e/perf/*.spec.ts` with its own `playwright.perf.config.ts` (the normal e2e config ignores the
  folder). Chromium only (CPU and network throttling use the Chrome DevTools Protocol). One worker.
- **Command:** `pnpm test:perf`. Not part of `pnpm verify`. It builds the Docker image (or takes `PERF_IMAGE`),
  starts it with Postgres 19 through `e2e/perf/compose.yaml`, runs the setup API, seeds the dataset, and runs the
  specs against the real image (so compression and caching headers are the real ones).
- **Dataset:** the investigation's `seed.sql`, moved to `e2e/perf/seed.sql`: 1,461 entries of the owner in two
  journals, with moods, favourites, photos and recordings, and one fixed 15-minute voice entry with a full
  transcript and word times. The 15-minute audio file is made in the app container with ffmpeg (Opus in webm,
  written to a pipe, which leaves out the index and duration the way MediaRecorder does). A second copy goes
  through the upload API, so both the remux on save and the backfill are measured.
- **Profiles:**

| Profile | CPU | Network | Viewport |
|---|---|---|---|
| phone | 4x slower | +100 ms RTT | 412 × 915, mobile, touch |
| slow | 6x slower | +200 ms RTT, 500 KB/s down | 412 × 915, mobile, touch |
| desktop | 2x slower | none added | 1280 × 800 |

- **Measuring:** a page init script records first content marks (MutationObserver on the card, entry body and
  transcript selectors) and long tasks (`PerformanceObserver` on `longtask`); request counts and bytes come from
  CDP network events. Each timing is the median of 3 runs. Results go to `perf-results/` (git-ignored) as JSON and
  a printed table.
- **Budgets:** the numbers in the ACs. With `NIGHTJAR_PERF_SLACK=1.5` (set in CI) time budgets are multiplied by
  1.5; request counts, bytes and headers stay exact. Locally every budget is enforced. In CI, request counts, bytes
  and headers block, while a missed time budget is only reported (`NIGHTJAR_PERF_TIMES=report`) until the runners have
  proven stable.
- **CI:** a `perf` job in `ci.yml` on pull requests and `main` when code changed, like the upgrade job: it builds the
  image with the shared cache and runs `pnpm test:perf` with the slack. Its counts, bytes and headers block like the other jobs;
  time budgets are reported only for now. A flaky budget is fixed at the root (D-45), not by raising the slack.
- **Locally:** run it before opening a PR that touches `apps/web` or `apps/server`, next to `pnpm verify`.

## Acceptance criteria

Budgets (perf suite, seeded dataset, profiles above)
- **AC-1** Given the timeline on the phone profile, when the user taps the 15-minute entry, then its transcript
  shows within 400 ms (700 ms on slow); with 330 cards loaded, within 500 ms on phone; in the desktop split view
  with 330 rows loaded, within 500 ms on desktop.
- **AC-2** Given 330 cards loaded on the phone profile, when the user taps a card, then the entry's API requests
  start within 50 ms of the tap.
- **AC-3** Given 330 cards loaded and an entry open, when the user goes back, then the cards show within 500 ms
  and no long task is over 200 ms.
- **AC-4** Given 300 cards loaded on the phone profile, when the next page loads, then no long task is over
  100 ms.
- **AC-5** Given 11 pages loaded on the timeline, then going back from an entry (nothing changed on this device),
  a window focus, or one `recording.updated` event each make at most 1 timeline request.
- **AC-6** Given a signed-in cold start, then no URL is requested twice during start-up, and the first data request
  starts after at most 1 earlier API round trip (`/me`).
- **AC-7** Given `accept-encoding: br, gzip`, then the 15-minute entry's recordings JSON is at most 20 KB on the
  wire and the main JS chunk at most 220 KB; `/assets/*` answers `public, max-age=31536000, immutable`.
- **AC-8** Given a first visit with no cache on the slow profile, then the timeline's first content shows within
  2.0 s.
- **AC-9** Given the 15-minute entry, when it opens and the user waits, then at most 16 KB of audio is downloaded
  before play.
- **AC-10** Given the 15-minute recording on the slow profile, when the user seeks to 7:30 and plays, then playback
  runs within 1.5 s and at most 500 KB of audio is downloaded; this holds for the file uploaded through the API and
  for the old cue-less file after the backfill.
- **AC-11** Given the seeded dataset and no throttling, then the server's p95 over 50 requests each is at most
  100 ms for `GET /api/v1/entries`, `GET /api/v1/entries/:id/recordings` (the 15-minute entry) and
  `POST /api/v1/search`.
- **AC-12** Given the slow profile, then Ma, Idővonal, the entry page, the writer of an existing entry, search and
  the Settings lists each show their loading placeholder while their data loads (after the 200 ms delay), and
  never a blank content area for more than 200 ms.

Behaviour
- **AC-13** Given entries on page 1 and 10 more cached pages, then the head-refresh merge puts new entries on top,
  keeps entries pushed down from page 1, drops entries deleted from page 1, leaves deeper pages, their order and
  the next cursor as they were, and never shows an entry twice.
- **AC-14** Given a mounted timeline list with data under 60 s old, then going back or focusing the window sends
  no request; with older data going back sends one page-1 request; after an edit made on this device the list
  refetches all its loaded pages.
- **AC-15** Given the live events stream, then its first `open` refetches nothing; a reconnect does one head
  refresh per mounted list and refetches the other queries; `recording.updated` for an entry on page 4 refetches
  page 4 only (with page 4's cursor) and that entry's queries, for an entry not loaded it refetches page 1 only, and
  a list that isn't mounted refetches nothing until its next mount.
- **AC-16** Given a session, then start-up requests `/me` and no `/setup`; given no session, `/me` answers 401, then
  `/setup` is requested once and the app shows the setup wizard (no account yet) or the login page.
- **AC-17** Given a saved current journal, then the timeline and today's list start right after `/me` without
  waiting for `/journals`; given a current journal deleted on another device and a stale `me`, then the list's 404
  `journal_not_found` makes the app refetch `/me` and show the list for all journals, with no error notice.
- **AC-18** Given a card, when it is pressed, then the entry, recordings and photos requests start before the entry
  page renders, and each of those URLs is requested once.
- **AC-19** Given `accept-encoding: br, gzip`, then a JSON answer over 1 KB, `index.html`, a JS and a CSS file come
  back with `content-encoding: br` and `vary: accept-encoding`; with only `gzip`, `gzip`; with none, uncompressed;
  the live events stream, an audio range answer, a photo and a font are never compressed, and the events stream
  delivers an event within 100 ms of publishing it.
- **AC-20** Given the built web app, then `/assets/*` files answer `public, max-age=31536000, immutable`;
  `index.html`, an app route like `/timeline` (the SPA fallback), `sw.js` and the manifest answer `no-cache`; audio
  still answers `private, no-store`.
- **AC-21** Given an entry with a recording, then its `<audio>` has `preload="none"`, the time label shows the
  length from the API before anything loads, and play and seek work.
- **AC-22** Given a webm without an index or duration (made by ffmpeg to a pipe), when it is uploaded and completed,
  then the stored file has Cues before the first Cluster and a Duration, its audio packets are byte-identical to the
  original's, its decoded length matches within 20 ms, `size_bytes` is the stored size and `seekable` is true; an
  m4a is stored byte for byte as uploaded; given ffmpeg failing the remux, the original is stored with `seekable`
  false, the upload still succeeds, and the warning holds the recording id and no file name.
- **AC-23** Given three stored webm recordings with `seekable = false` (one of them a broken file) and one deleted
  while the job runs, when the server starts, then the backfill remuxes the good ones (index at the front,
  `size_bytes` updated, `seekable` true), leaves the broken one as it was with a warning, leaves no file behind for
  the deleted one, logs the counts, counts `nightjar_audio_remux_total`, and a second start remuxes only the rows that failed before. A copy whose
  length differs from the recording's by more than 1 % (or 50 ms) is thrown away and the original stays, on save and
  in the backfill, and the copy is flushed to disk before it replaces the original. A row whose file is missing is
  skipped without a warning.
- **AC-24** Given the migration on a 0.7.1 database, then existing webm recordings have `seekable = false` and
  every other recording `true`.
- **AC-25** Given the production build, then settings, upload, recorder, writer, setup and the entry page are separate chunks not
  requested when Ma loads; a vendor chunk holds React, React Router, TanStack Query and i18next; a start in `hu`
  loads only the `hu` catalogue, and switching to English in Settings loads `en` then shows English text; after Ma
  has shown and the page is idle, the recorder, writer and entry chunks are fetched.

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | | | | perf: phone, slow, phone with 330 cards, desktop split with 330 rows | median of 3; scroll by `fetchNextPage` until 11 pages |
| AC-2 | | | | perf: CDP request timestamps vs the tap | |
| AC-3 | | | | perf: back, long tasks | `PerformanceObserver` `longtask` |
| AC-4 | | | | perf: next page at 300 cards | |
| AC-5 | | | | perf: request counts for back, focus (`page.evaluate` dispatching `visibilitychange` / `focus`), one event | the event from a re-transcribe of a seeded entry with the fake transcriber |
| AC-6 | | | | perf: start-up request log | |
| AC-7 | | | | perf: CDP `encodedDataLength`, headers | |
| AC-8 | | | | perf: first visit, cache disabled | fresh context, service worker blocked |
| AC-9 | | | | perf: audio bytes after open + 4 s idle | |
| AC-10 | | | | perf: seek to 450 s, play, bytes | both the uploaded and the backfilled file |
| AC-11 | | | | perf: 50 requests per route, p95 | no throttling |
| AC-12 | | | | perf: slow profile, each screen: placeholder or content at every 100 ms sample after 200 ms | |
| AC-13 | `mergeHead` (new on top, pushed down, deleted, no duplicates, cursor kept, empty cache) | | | | items built with the timeline item factory |
| AC-14 | | list with a fake clock: fresh, stale, invalidated | | e2e: request counts with `page.route` counters | |
| AC-15 | | live updates with a fake `EventSource` | | | events for page 1, page 4, not loaded, unmounted list |
| AC-16 | | app start with mocked `/me` 200 and 401, `/setup` needed or not | | signed in: no `/setup` request; signed out: login | |
| AC-17 | | list starts with `/journals` pending; 404 then `/me` refetch | | | |
| AC-18 | | card press calls prefetch for the three queries | | one request per URL when opening an entry | |
| AC-19 | | | encodings per type, `vary`, never-compressed list, SSE timing | | `inject` with `accept-encoding` headers; a test app with `webDir` pointing at a fixture folder |
| AC-20 | | | cache headers per file and the SPA fallback | | same fixture folder |
| AC-21 | | `preload`, time label | | play and seek on the entry page | |
| AC-22 | EBML check helper (Cues before the first Cluster, Duration present) | | upload webm (cue-less fixture made with ffmpeg to a pipe), m4a, a failing remux | | packet comparison with `ffprobe -show_packets` hashes; failing remux via a fake ffmpeg path in the test app |
| AC-23 | | | backfill job run on seeded rows and files, deleted row mid-run, broken file, second run | | job run directly through the worker handler; log capture for the absence of file names |
| AC-24 | | | migration on a seeded 0.7.1 schema | | also covered by the CI upgrade test |
| AC-25 | | | | build output check (manifest of chunks) and network log on Ma; language switch | `vite build` manifest read in a test |

Also covered: the perf suite's own helpers have unit tests (median, slack), the lazy route fallback has an axe
check, the i18n completeness test still sees every key once the catalogues are split, compression doesn't break
range requests (`206` with the right bytes).

## Docs
In the build PR:
- `docs/self-hosting.md`, a new section "Cloudflare: caching and speed" after section 5:
  - **Static files:** files under `/assets/` have a content hash in their name and are sent with a one-year
    `immutable` cache header. Cloudflare caches `.js` and `.css` by default and follows that header. For a clear rule,
    add a Cache Rule: URI path starts with `/assets/` → eligible for cache, edge TTL "use cache-control header from
    origin".
  - **Never cache `/api/*`:** journal data, photos and audio must never sit in Cloudflare's cache. Don't use a
    "Cache Everything" rule that matches it; if the zone has one, add a rule before it: URI path starts with `/api/`
    → bypass cache.
  - **Rocket Loader: off.** It rewrites the app's script tags, which breaks or slows the start.
  - **Auto Minify: off** if your dashboard still shows it (Cloudflare retired it in 2024). The files are minified
    already.
  - **Compression:** Nightjar sends brotli or gzip itself; Cloudflare's own compression settings can stay as they are.
  - **Client IP:** with Cloudflare + Traefik set `NIGHTJAR_TRUST_PROXY: '2'` (section 5), and trust Cloudflare's
    ranges in Traefik.
- `docs/engineering.md`: `pnpm test:perf` in the testing tables and the CI list, the perf suite's place and
  profiles, `@fastify/compress` 9.3 in the versions list.
- `CLAUDE.md` commands: `pnpm test:perf`.
- `docs/architecture.md`: the backfill job next to the other jobs, the `seekable` column.

## i18n
No new keys. The lazy route fallback uses `common.loading` from spec 022.

## Privacy & data
- Compression changes only how bytes travel. Audio stays `private, no-store` (never kept by the browser or a proxy).
- The remux copies the audio as it is; nothing is decoded into another file, nothing leaves the server, and the
  original webm is replaced by the remuxed one (same audio, no extra copy kept).
- Logs from the remux and the backfill carry recording ids and counts, never file names, paths or content.
- Compression and secrets (BREACH): an attacker would need the victim's browser to send chosen text with its
  session. The session cookie is `SameSite=Lax` (Better Auth's default) and sign-in checks the origin, so a
  cross-site request carries no session.

## Open questions
None. Decisions D-113 to D-116.

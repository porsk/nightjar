# 030 Public demo with temporary guests

Status: building
Milestone: 0.9

## Why
People who find Nightjar on GitHub can't try it without installing it. The owner wants a public demo on a second
container at `nightjar-demo.pkrisztian.com` where a visitor taps one button and gets a private, temporary journal to
play with, with limits that keep the cloud transcription bill small (S-21, D-155 to D-158, mockup 028).

## Scope
In (mockup `design/alkony/028-demo.html`, all screens, picked options O-51 to O-55 = A):
- **Demo mode** turned on by `NIGHTJAR_DEMO=true`. Off by default; an instance without it behaves exactly as today.
- **Try it:** the sign-in page shows "Kipróbálom" (`signIn`), the normal form behind "Bejelentkezés". Tapping opens the
  language popup (`lang`): Magyar or English, Cloudflare Turnstile in managed mode, the privacy line. A pick plus a
  passed check creates a guest (`starting`) and signs them in.
- **Guests:** a user with no password and an expiry 24 h after creation. The UI language, the entry language and the
  sample journal follow the pick. The time zone comes from the browser. Greeting name "Vendég" / "Guest".
- **Sample journal:** about 17 entries per language over the last 5 weeks plus a year back, in 3 journals, with moods,
  favourites, 4 photos, one voice entry with its transcript and word timings, and one daily-question answer. Dates
  move with the guest's creation day so look-backs and the calendar always have content.
- **Banner** (`banner`, A): a thin strip on every signed-in page: "Demó · 23 óra múlva törlődik · Újrakezdés".
- **Start over** (`restart`): deletes the guest and makes a new one in the same language, no new bot check.
- **Ended** (`ended`): a visitor whose guest is gone sees "A demód lejárt" with "Új demó".
- **Limits per guest**, checked by the server, shown by the UI (`recLimit`, `recLimitStop`, `limits`):
  recordings and uploads up to 1 minute and 10 MB, at most 5 new entries, 5 new recordings and 5 new photos on top
  of the sample journal (deleting frees room).
- **Caps for the whole demo** (env, raise without a release): new guests per day (default 100), cloud transcription
  minutes per day (default 60). Past the transcription cap recordings save and wait; they are transcribed when the
  next day's budget opens, if the guest still exists.
- **Guards:** Turnstile token checked on the server, 3 new guests per IP per hour, the daily guest cap. Failures show
  the `errors` states.
- **Guest settings** (`guestSettings`): tabs Általános, Naplók, Statisztika, Kérdések, Fiók, Névjegy. Fiók shows
  "Vendégfiók, 23 óra múlva törlődik" and Újrakezdés instead of name, username and password changes. No sign-out
  button (O-55).
- **Cleanup:** a job every 15 minutes and at startup deletes expired guests with everything they own (rows, audio,
  photos, sessions, cloud copies) and releases waiting transcriptions when the budget allows.
- **Admin Demó tab** (`adminDemo`, `adminGuests`), admins on a demo instance only: today (new guests vs cap, live
  guests, transcribed minutes vs cap, blocked tries), all-time totals (guests, recordings, transcribed minutes, text
  entries, photos, Magyar vs English), a 90-day chart of new guests per day with the cap line, and the guest list
  with counts only. The long-term numbers live in daily totals that survive guest cleanup.
- **Docs:** a demo section in `docs/self-hosting.md` (env, Turnstile setup, hostname, trust proxy, picking the caps).
- **README media script** moves to the shared sample journal (English set) so there is one copy of the content.

Out (not now): keeping a guest (turning it into a real account), demo caps edited in the UI, per-guest storage quotas
in bytes, other bot checks, email or analytics beyond the daily totals, a demo without a cloud engine guard (the cap
also applies to a local engine, it just costs nothing), AI features.

## Flows

```
signed out, demo on ─► GET /setup {needed:false, demo:{turnstileSiteKey}}
   ├─ localStorage "demoGuest" set? ─► "A demód lejárt" ─► Új demó ─► (clears flag) language popup
   └─ sign-in page A ─► Kipróbálom ─► popup: Magyar | English
                                        └─ pick ─► Turnstile (invisible, checkbox only when asked) ─► token
                                             └─ POST /demo/guests {language, timeZone, token}
                                                  ├─ bot check fails ─► 400 demo_bot_check_failed  ─► errors
                                                  ├─ >3 this hour from this IP ─► 429 too_many_attempts
                                                  ├─ today's guests ≥ cap ─► 429 demo_full
                                                  └─ ok ─► create guest + copy sample + session cookie ─► Ma + banner

guest records 0:50 ─► "Még 10 mp" ─► 1:00 auto-stop ─► upload ─► server: ≤ 60 s, ≤ 10 MB ─► saveRecording
   └─ schedule: today's transcribed + this ≤ cap? ─yes─► enqueue, add to today
                                                  └─no──► stays pending, card says "holnap folytatjuk"

every 15 min + startup ─► delete guests past expiry ─► release pending guest recordings within today's budget
```

## Config (env)

| Var | Default | Notes |
|---|---|---|
| `NIGHTJAR_DEMO` | `false` | `true` turns demo mode on |
| `NIGHTJAR_DEMO_GUESTS_PER_DAY` | `100` | new guests per day, whole instance |
| `NIGHTJAR_DEMO_TRANSCRIBE_MINUTES_PER_DAY` | `60` | audio minutes sent to transcription per day |
| `NIGHTJAR_TURNSTILE_SITE_KEY` | none | required when demo is on |
| `NIGHTJAR_TURNSTILE_SECRET` | none | required when demo is on, never logged or sent to the web |

`loadConfig` fails at start when demo is on and a Turnstile key is missing (message names the variable, not values).
"Day" for caps and daily totals is the calendar day in the time zone of the oldest admin account, so the owner's
"Ma" matches the numbers.

## Data

Migration (next free number), all additive:

| Table | Column / table | Notes |
|---|---|---|
| `users` | `guest_expires_at` timestamptz null | not null = guest. Index on it |
| `users` | `guest_language` text null (`hu`/`en`) | the sample set, for Start over and the list |
| new `demo_days` | `day` date pk, `guests`, `guests_hu`, `guests_en`, `blocked`, `recordings`, `text_entries`, `photos` int not null default 0, `transcribed_ms` bigint not null default 0 | one row per day, kept forever, never holds a user id |

- Guests get a `users` row with username `guest-<8 random hex>`, name `Vendég`/`Guest`, `isAdmin=false`,
  `introSeenAt=now` (no first-login intro), `lastSeenVersion=appVersion`, daily question on with the built-in list,
  `lookbacksEnabled=true`. No `accounts` row, so password sign-in can't work for a guest.
- The guest's session is created through better-auth's adapter like a sign-in, same cookie and flags, with
  `expiresAt = guest_expires_at`.
- `demo_days` counters go up in the same transaction as the event: guest created (+ language), blocked try, recording
  saved, text entry created (entry without a recording), photo added, transcription enqueued (`transcribed_ms` +=
  recording length, so the cap counts at enqueue time and can't overshoot). Sample copies don't count.
- The guest code in the admin list is `vendég-` / `guest-` plus the first 4 hex of the username's suffix.

### Sample journal

- Content moves to `apps/server/src/modules/demo/sample/` as plain data: `en.ts` (from `scripts/sample-journal`) and a
  new `hu.ts` with natural Hungarian entries of the same shape (owner reviews the wording in the PR), the 4 CC0 photos
  already processed (JPEG + thumb WebP, as the photo pipeline stores them), the two FLEURS clips stored as the
  recording pipeline stores audio, with transcript text and word timings. Sources and licences in a README next to it.
  The files ship in the Docker image.
- Copying uses the same storage helpers and table shapes as normal saves (fills `searchText`, `wordCount`), in one
  transaction with the guest creation; files are written before commit and removed on failure.
- Day offsets resolve against the guest's "today" in their time zone. Entries "today" get times before now.
- `scripts/readme-media.ts` imports the English set from the new place.

## API

| Route | Who | Body / result |
|---|---|---|
| `GET /api/v1/setup` | public | adds `demo: { turnstileSiteKey } \| null` |
| `POST /api/v1/demo/guests` | public, demo only (404 otherwise) | `{ language: 'hu'\|'en', timeZone, token }` → 201, sets the session cookie, returns `me`. Errors: 400 `demo_bot_check_failed`, 429 `too_many_attempts` (3/h per IP, own limiter), 429 `demo_full` |
| `POST /api/v1/demo/restart` | guest | deletes the caller, creates a new guest in the same language and time zone, new cookie. Counts as a new guest for the daily cap and the IP limit, no Turnstile |
| `GET /api/v1/demo/status` | guest | `{ expiresAt, limits: { maxRecordingMs: 60000, maxUploadBytes: 10485760, entries:{used,max}, recordings:{used,max}, photos:{used,max} }, transcriptionPaused, heldRecordingIds }` |
| `GET /api/v1/admin/demo` | admin, demo only | today (date, guests, guestCap, liveGuests, transcribedMs, transcribeCapMs, blocked), allTime (guests, hu, en, recordings, transcribedMs, textEntries, photos), last90 (day, guests)[] |
| `GET /api/v1/admin/demo/guests` | admin, demo only | `[{ code, language, createdAt, expiresAt, entries, recordings, recordedMs, photos }]`, newest first. Never text, titles, transcripts or file names |

- `me` gains `guestExpiresAt: string | null`.
- Guest limits on existing routes (demo only, guests only): `POST /entries` → 403 `demo_entry_limit`; upload create
  with `sizeBytes > 10 MB` → 413 `file_too_large`; upload complete with measured length > 61 s (one second of slack, the
  recorder stops at 59.5 s) → 413
  `recording_too_long`; a recording past the count → 403 `demo_recording_limit`; photos past the count → 403
  `demo_photo_limit`; change password, change username → 403 `demo_guest`. "Used" counts are the guest's rows minus
  the sample set's size for that kind.
- Turnstile: the server posts the token, the secret and the client IP to Cloudflare siteverify (timeout 5 s, a
  timeout or error counts as failed). The verifier is a dependency of `start()`; tests inject a fake.
- Client IP is Fastify's `request.ip` (trust proxy hops from `NIGHTJAR_TRUST_PROXY`), the same as the login limiter.
- CSP gets `script-src 'self' https://challenges.cloudflare.com` and `frame-src https://challenges.cloudflare.com`
  only when demo mode is on.

### Transcription cap and cleanup

- `transcription.schedule()` for a guest's recording: if today's `transcribed_ms` + length > cap, leave the recording
  `pending` without a job. `transcriptionPaused` in `/demo/status` is true while today's budget can't fit a 1-minute
  recording. "Transcribe again" goes through the same check.
- Demo job `demo-cleanup` (new queue, singleton, re-enqueues itself 15 min later with `startAfter`, also queued at
  startup): deletes every user with `guest_expires_at < now` through a `deleteUser` service pulled out of the admin
  delete route (same cascade, media folder removal, cloud cleanup), then enqueues pending guest recordings, oldest
  first, while today's budget fits.
- Guest sessions end at expiry even before the job runs (session `expiresAt`).

## Web behaviour

- **Sign-in** (`signIn`, `errors`): in demo mode the Login page shows the try block. "Bejelentkezés" reveals the normal
  form. Error lines under the button, one per code, with the mockup copy.
- **Popup** (`lang`, `starting`): the what's-new popup style. Turnstile's script loads only when the popup opens
  (`render` with `appearance: 'interaction-only'`), in the popup's box. A pick waits for the token, then posts.
  Loading bars while the guest is made. Escape and × close it and reset the widget.
- **Ended** (`ended`): after a guest starts, `localStorage.demoGuest = '1'`. Signed out in demo mode with the flag →
  the ended screen. "Új demó" clears it and opens the popup.
- **Banner** (`banner`): sticky strip at the top of every signed-in page for guests, hours left rounded down ("kevesebb
  mint 1 óra" under 1 h), "Újrakezdés" opens the `restart` confirm. Not on `/record` (the recorder needs the room;
  the time left shows in the recorder's privacy line instead).
- **Recorder** (`recLimit`, `recLimitStop`): for guests the max is 60 s, "Még 10 mp" from 0:50, auto-stop and save at
  1:00 with the note. Upload page checks length and size before sending (same messages).
- **Limits** (`limits`): when `entries.used ≥ max`, the new-entry buttons stay visible and show the entry-limit
  message on tap instead of navigating. Photo and recording limits the same on their buttons. A pending recording
  with `transcriptionPaused` and in `heldRecordingIds` shows "Ma már nem írunk le több hangot a demóban, holnap folytatjuk" instead of the
  waiting line.
- **Guest settings** (`guestSettings`): tabs as listed; Fiók as in the mockup; no sign-out.
- **Admin Demó tab** (`adminDemo`, `adminGuests`): after Felhasználók, only when demo is on and the user is admin.
  Tiles, the HU/EN bar, the 90-day bar chart in the stats tab style (cap as a dashed line, capped days in the error
  colour), "Vendégek" opens the list (table on desktop, rows on phone).

## Acceptance criteria

Config and sign-in
- **AC-1** Given `NIGHTJAR_DEMO` unset, when the app starts, then `/setup` has `demo: null`, the sign-in page has no
  try block, `/demo/*` routes answer 404 and the CSP has no Cloudflare host.
- **AC-2** Given `NIGHTJAR_DEMO=true` without `NIGHTJAR_TURNSTILE_SECRET`, when the config loads, then it fails naming
  the variable.
- **AC-3** Given demo mode, when a signed-out visitor opens the app, then the sign-in page shows "Kipróbálom" and the
  sign-in form appears only after "Bejelentkezés"; the admin can still sign in.
- **AC-4** Given demo mode, then the CSP allows `https://challenges.cloudflare.com` for scripts and frames.

Creating a guest
- **AC-5** Given the popup, when the visitor picks English and the check passes, then a guest is created with English
  UI and entry language, the browser time zone, name "Guest", the English sample journal, and lands on Ma signed in
  with the banner.
- **AC-6** Same with Magyar: Hungarian UI, the Hungarian sample journal, "Jó estét, Vendég!" style greeting.
- **AC-7** Given a failed bot check (fake verifier rejects, or siteverify times out), then 400
  `demo_bot_check_failed`, no user is created, the error line shows and `blocked` goes up.
- **AC-8** Given 3 guests from one IP in the last hour, when a 4th is asked, then 429 `too_many_attempts` and
  `blocked` goes up.
- **AC-9** Given today's guests equal the cap (set to 2 in the test), when another is asked, then 429 `demo_full` with
  the "full for today" line.
- **AC-10** Given a guest, then there is no `accounts` row, password sign-in with its username fails, and change
  password / username answer 403 `demo_guest`.

Sample journal
- **AC-11** Given a new guest, then the timeline holds the sample entries in 3 journals with moods, favourites and 4
  photos whose files load, the voice entry plays with word highlighting, and search finds a word from a sample entry.
- **AC-12** Given a new guest, then Ma shows a look-back from one month ago and one from one year ago, and the calendar
  of the current month shows mood faces; no sample entry is dated after now.
- **AC-13** Given a new guest, then the first-login intro and the what's-new popup don't show.

Guest limits
- **AC-14** Given a guest recording, when it reaches 0:50 then "Még 10 mp" shows, and at 1:00 it stops and saves on its
  own with the limit note.
- **AC-15** Given a guest, when an upload declares more than 10 MB, then 413 `file_too_large`; when the measured length
  is over 60 s, then 413 `recording_too_long` and nothing is saved.
- **AC-16** Given a guest with 5 new entries, when they tap a new-entry button, then the limit message shows, and
  `POST /entries` answers 403 `demo_entry_limit`.
- **AC-17** Given a guest with 5 new recordings, then a further recording answers 403 `demo_recording_limit`; given 5
  new photos, a further photo answers 403 `demo_photo_limit`; both show their message.
- **AC-18** Given the same actions by a normal user on a demo instance, then none of the guest limits apply.

Transcription cap
- **AC-19** Given today's transcribed time + a new recording's length is over the cap, when it saves, then it stays
  pending without a job, its card shows the "holnap folytatjuk" line and `transcriptionPaused` is true.
- **AC-20** Given a held recording and a new day with budget, when the demo job runs, then the recording is enqueued
  and transcribed, and `transcribed_ms` for the new day goes up by its length.
- **AC-21** Given recordings enqueued today, then `transcribed_ms` equals the sum of their lengths and never passes
  the cap.

Banner, start over, ended
- **AC-22** Given a guest, then every signed-in page except the recorder shows the banner with the hours left, in both
  languages.
- **AC-23** Given a guest, when they confirm Újrakezdés, then the old guest and its files are gone, a new guest with a
  fresh sample journal in the same language is signed in, and it counts as a new guest today.
- **AC-24** Given a browser whose guest has expired, when it opens the app, then "A demód lejárt" shows, and "Új demó"
  opens the language popup.
- **AC-25** Given a guest, then Settings shows only Általános, Naplók, Statisztika, Kérdések, Fiók, Névjegy; Fiók shows
  the guest line and Újrakezdés; there is no sign-out button.

Cleanup
- **AC-26** Given a guest past expiry, when the demo job runs, then the user, entries, recordings, transcripts, photos,
  sessions and the `media/<id>` folder are gone, and its earlier `demo_days` counts are unchanged.
- **AC-27** Given a guest past expiry with a still-valid cookie time, when it calls the API, then 401 (the session
  ends at expiry).
- **AC-28** Given the server starts, then the demo job is queued once, and it keeps running every 15 minutes.

Admin
- **AC-29** Given demo mode and an admin, then Settings has a Demó tab after Felhasználók showing today's guests vs
  cap, live guests, transcribed minutes vs cap, blocked tries, all-time totals with the HU/EN split and a 90-day chart;
  without demo mode, or for a normal user, the tab and `/admin/demo*` are absent (404 / 403).
- **AC-30** Given guests with entries, when the admin opens Vendégek, then each guest shows code, language, created,
  expires, entries, recordings, minutes and photos, newest first, and the response holds no entry text, transcript or
  file name.

Privacy and observability
- **AC-31** Given a guest's activity, then no log line holds entry text, transcripts, file names, the Turnstile token
  or secret, or the client IP.
- **AC-32** Given demo mode, then `/metrics` has `nightjar_demo_guests_created_total`,
  `nightjar_demo_blocked_total{reason}` and `nightjar_demo_transcribed_seconds_total`.

## Test plan

| AC | Unit | Component / UI | API (Testcontainers) | E2E (demo project) | Notes |
|---|---|---|---|---|---|
| 1, 2 | config | login without demo | 404s, CSP | | |
| 3, 4 | | login demo | CSP header | sign-in page | |
| 5, 6 | sample date resolver | popup | guest create | try in hu and en | fake verifier, Turnstile script routed to a stub |
| 7 to 9 | | error lines | each code + counters | bot fail line | caps set low by env in the test server |
| 10 | | | | | |
| 11 to 13 | | | rows + files | timeline, playback, search, Ma, calendar | |
| 14 | | recorder limit | | fake mic past 60 s | |
| 15 to 18 | | limit messages | each code, normal user | entry limit message | seed counts directly in the DB |
| 19 to 21 | budget check | paused line | hold, release (job run by hand), sums | | clock moved by the test |
| 22 to 25 | hours-left text | banner, settings | restart | banner, restart, ended | |
| 26 to 28 | | | cleanup job, expired session, startup queue | | |
| 29, 30 | | Demó tab, list | admin routes, no content fields | admin tab | |
| 31, 32 | | | logs captured, metrics | | |

E2E: a new Playwright project `demo` with its own server started by `test/support/e2e-server.ts` with
`NIGHTJAR_DEMO=true`, low caps and the fake verifier; `https://challenges.cloudflare.com/**` routed to a stub script
that calls the callback with `pass` (or `fail`). Both languages, phone and desktop, axe on the new screens, the layout
checks. Existing projects run without demo mode and must not change.

## i18n
New keys in `hu` and `en`: `demo.signIn.*`, `demo.lang.*`, `demo.starting`, `demo.banner.*`, `demo.restart.*`,
`demo.ended.*`, `demo.limits.*`, `demo.errors.*` (codes `demo_bot_check_failed`, `demo_full`, `demo_entry_limit`,
`demo_recording_limit`, `demo_photo_limit`, `demo_guest`), `demo.account.*`, `settings.tabs.demo`, `demo.admin.*`.
Copy as in mockup 028.

## Privacy & data
- Guests and everything they make are deleted 24 h after creation. The daily totals hold counts only, no user ids.
- Audio goes to the instance's active engine; on the owner's demo that is a cloud provider, and the popup says so.
- The client IP is used in memory for the rate limit and sent to Cloudflare with the token, never stored or logged.
- The admin sees counts per guest, never content.

## Release notes (0.9.0)
- hu: "**Demó mód.** Egy nyilvános próbapéldányon bárki kipróbálhatja a Nightjart regisztráció nélkül, 24 órás
  vendégfiókkal." (admin only)
- en: "**Demo mode.** A public try-out instance where anyone can try Nightjar without signing up, with a 24-hour guest
  account." (admin only)
- Plus a line for the UI fixes from issues #113, #114, #116 if they ship in the same release.

## Open questions
None. Decisions in D-155 to D-158.

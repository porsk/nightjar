# Roadmap

**Now:** 0.8.2 released 2026-12-09 (UI fixes #113, #114). Spec 030 (public demo, 0.9.0) is built in three PRs: chunk A (guests, sample journal, Turnstile, guards, cleanup) merged as #120, chunk B (limits, transcription cap, admin API) and chunk C (web) in review, and this last PR adds the admin Demo tab, the Playwright `demo` config (its own demo server, CI job `e2e-demo`), the self-hosting section and the 0.9.0 notes. 0.8.0 released 2026-12-08 (calendar and stats, look-backs, daily question, what's new; PRs #92, #93, #95, #96). 0.8.1 fixes from the owner's first look (issues #98 to #106): upload status line no longer spins as a whole, no empty box on the users list, the app ignores new fields in server answers so an old open tab keeps working after an update (D-150), card top line spans the card (D-151), what's new as a smaller centered popup (D-152), question source as two rows (D-153), admin tag spacing. 0.7.4 released 2026-12-06 (user stats: Settings stats tab, next-book progress, last sign-in and totals for admins; PR #86). 0.7.3 released 2026-12-06 (background glow reaches the bottom on screens without the tab bar). 0.7.2 released 2026-12-06 (polish, faster app, first-login intro; PR #78). 0.7.1 released (chunked, resumable audio uploads; default upload date from the file). 0.7.0 released (photos, "has photos" filter, word-highlight playback, calmer phone glow). 0.8 design approved 2026-12-07: calendar and stats, look-backs, prompts (mockups 019 to 021, D-126 to D-142) and what's new after an update (mockup 023, D-143). 0.8 specs 026 to 029 approved 2026-12-07 (D-148). 026 calendar (PR #93), 027 look-backs (PR #92) and 029 what's new (PR #95) are merged; 028 daily question (PR #96) is merged. All 0.8 features are on main; 0.8.0 not released yet.
0.7.2 notes: perf AC-8 (first visit, slow) sits at 1.95 to 2.2 s against 2 s locally (CI only reports times). Backup test not re-run after the review fixes (CI upgrade and perf jobs green).
**Next:** merge the spec 030 PRs in order, then release 0.9.0 with the owner's OK and set up the public demo (Turnstile keys, second container, see `docs/self-hosting.md` section 10). README refresh merged (PR #112, D-154). Owner tries Soniox and journals for a week (M1 done-when) and rotates the Soniox and Gladia keys shared in chat. Open: CI flakes in e2e 012 AC-5 (journals tab button not found within 5 s) and 029 AC-17 (update bar vs entry bar), seen on PR #112; local-only flakes in model-manager.test.ts and /readyz db_down. Later: a smaller main script (vendor chunk, lazy markdown) to give perf AC-8 margin.

Legend: `[ ]` todo, `[~]` in progress, `[x]` done. Each milestone ends with something usable.

## M0 Foundations
- [x] Name (Nightjar), license (AGPL-3.0), GitHub owner (`porsk`), Node 26 + pnpm 12 installed
- [x] Plan drafted (`plan-summary.md` + detailed docs)
- [x] High-level plan approved by owner
- [ ] Spikes, results go to the owner: transcription eval on the owner's own clips, sherpa-onnx in Docker (amd64 + arm64),
      Node type stripping (iPhone PWA recording moved to M4, D-28)
- [x] Repo setup: git, LICENSE, README, CONTRIBUTING, pnpm workspace, lint/format
- [x] Test harness before any feature: Vitest, Testcontainers, Playwright (fake-mic WAV fixtures, screenshots,
      traces, axe), `pnpm verify`, AC traceability check, each proven with a sample test
- [x] Docker image + compose files
- [x] CI: lint, typecheck, tests, e2e, publish `edge` to Docker Hub (`porsk/nightjar`)
- [ ] Follow-up: run e2e against the Docker image instead of `vite preview`
- [x] Design direction + M1 mockups approved
- [x] M1 specs approved

Done when: `docker compose up` shows a bilingual hello page, `edge` is on Docker Hub, the spikes are reported and M1 specs are approved.
Tests: a sample test per layer (unit, API, e2e with fake mic, screenshot, axe) passes in `pnpm verify` and in CI.

### M0 work packages

Task status lives in GitHub issues/milestones (`gh` CLI at `"/c/Program Files/GitHub CLI/gh.exe"`). This table is the summary.

| WP | Issue | What | Depends on | Needs from owner | Status |
|---|---|---|---|---|---|
| 1 | #1 | Repo skeleton + TS / type stripping spikes | - | - | done (TS 6.0, D-14) |
| 2 | #2 | Test harness: Vitest, Testcontainers, Playwright, `pnpm verify`, AC check | WP1 | - | done |
| 3 | #3 | Docker image + compose, CI, sherpa-onnx in Docker (amd64 + arm64) | WP1 | - (secrets added) | done (PR #28) |
| 4 | #4 | Speech eval (public clips first) | - | ~20 own clips in `eval/clips/own/` | round 2 done; own clips + Soniox next |
| 5 | #5 | Design directions | - | - | done: Alkony + M1 mockups approved (D-27) |
| 6 | #6 | iPhone recording test page | WP3 | A friend with an iPhone | moved to M4 (D-28) |
| 7 | #7 | M1 specs with test plans (main session) | WP5 | Approve specs | done (D-30) |

Parallel start: WP1, WP4, WP5. Then WP2 + WP3. Then WP6, WP7.

## M1 Speak and keep
- [x] 001 Setup wizard + login
- [x] 002 Text entries (write, edit, delete, entry date)
- [x] 003 Voice entries (record, upload an existing audio file, background transcription, live status, edit transcript)
- [x] 004 Timeline
- [x] 005 Search (Hungarian + English aware)
- [x] 006 Settings (UI language, default entry language, time zone) + HU/EN UI
- [x] 007 Logs, health, metrics
- [x] 008 Backup guide (docs only: `pg_dump` + `/data` volume)
- [x] CI upgrade test: previous release to new image on the same database (right after the first release, D-29)

Done when: the owner journals daily for a week on phone + desktop.
Tests: every AC has a unit, API or e2e test. E2E records a HU and an EN WAV through the fake mic and sees the transcript. `/readyz` and `/metrics` are tested.

## M2 Journaling

Shipped as smaller releases (D-66).

### 0.5 Accounts, mood, download
Mockups approved 2026-11-28 (`design/alkony/011-settings-users.html`, `012-mood.html`). Specs 011 to 014 approved 2026-11-28 (D-67, D-68).
- [x] 011 Settings tabs, appearance (System / Light / Dark), change own password
- [x] 012 Users and roles: admin creates, edits, deletes users; last-admin rules; no reading other users' entries; transcript label by role (D-68)
- [x] 013 Mood (faces, 1-5)
- [x] 014 Download a recording

### 0.6 Organise
Mockups approved 2026-11-29 (`design/alkony/015-journals.html`, `016-filters.html`, D-87). Specs 015 to 017 approved 2026-11-29 and built. Scope D-69, D-71. Tags are out of 0.6 (backlog).
- [x] 015 Journals (optional emoji, header pill, move, delete)
- [x] 016 Favourites
- [x] 017 Filters: journal, date range, mood, favourites, with a recording ("has photos" comes with 0.7)

### 0.7 Photos
Mockups approved 2026-12-04 (`design/alkony/017-photos.html`, `018-playback.html`, D-90). Specs 018 and 019 approved 2026-12-04 and built. Scope D-89.
- [x] 018 Photos (upload, grid, viewer, cards, delete) and the "has photos" filter
- [x] 019 Playback with word highlighting (S-11)
- [x] 020 Calmer phone background glow (fixed horizon, D-101)

### 0.7.1 Big uploads
Mockup `design/alkony/024-upload-resume.html` approved and spec 021 approved on 2026-12-04 (D-102 to D-110). Built.
- [x] 021 Chunked, resumable audio upload (8 MiB parts, retries, resume after a reload by picking the file again, 24 h expiry; the recorder uses it too; the upload screen's default day comes from the recording time in the file)

### 0.7.2 polish
Scope D-111 (owner, 2026-12-05). Mockups `design/alkony/025-polish.html`, `026-onboarding.html` approved 2026-12-05 (D-112). Specs 022, 023, 024 built and released as 0.7.2 on 2026-12-06.
- [x] Photo viewer fit: a portrait photo fits inside the screen on desktop, below the top bar
- [x] Tab bar: sits on the bottom edge (safe area, no fixed padding), proper pressed state instead of the blue tap box
- [x] Ma spacing: more room around the record button
- [x] Greeting question follows the time of day
- [x] Brand row only on Ma (phone)
- [x] Loading indicators: skeletons for Ma, timeline, entry page, writer, search and the Settings lists, inline spinner for actions, after 200 ms (spec 022)
- [x] Performance pass (spec 023): cheap cards, query policy, `/me` first, compression and caching, audio index on save + backfill, code splitting, `pnpm test:perf` suite and CI job
- [x] First-login intro (spec 024): 4 steps, journals from suggestions, "Bemutató" in Settings

### 0.7.4 User stats
Scope S-28, owner answers D-119 to D-124 (2026-12-06), data and rules D-125. Mockup `design/alkony/027-stats.html`, book list `docs/research/stats-comparisons.md`. Spec 025 approved and built on `feat/0.7.4`, waiting for CI, the PR and the release.
- [x] 025 Data: `users.last_sign_in_at`, stored word counts on entries and transcripts with a backfill job, `user_id` indexes on recordings, transcripts, photos
- [x] 025 API: `GET /api/v1/me/stats`, admin-only `GET /api/v1/admin/users/:id/stats`, `lastSignInAt` in the users list
- [x] 025 Settings › Statisztika: own totals and next-book progress (Hungarian or world classics by UI language), empty and transcription-off states
- [x] 025 Settings › Felhasználók: last sign-in in the list, "Áttekintés" totals in the edit dialog

### 0.8 Reflect
Owner answers on the round 1 mockups D-126 to D-135 (2026-12-07): the recommended option everywhere except the daily
question, which becomes Ma's greeting (B). Round 2 mockups approved with the recommended option on O-34 to O-39
(D-136 to D-142). What's new answers D-143. Specs 026 to 029 approved (D-148). Build: round 1 026, 027, 029 in parallel; round 2 028.
- [x] 026 Calendar + gentle stats (mood over time): calendar on Idővonal, mood faces, month stats (words) with a link to Settings › Statisztika
- [x] 027 Look-backs (on this day, 1 month / 1 year ago): on Ma, switch in Általános
- [x] 028 Prompts (HU + EN library, daily prompt, custom prompts): the question as the greeting, "Kérdések" settings tab
- [x] 029 What's new after an update: sheet once per user, Névjegy settings tab, "Új verzió érhető el" bar, notes for 0.5 to 0.8

Done when: the owner can attach photos, filter entries, switch journals and get a daily prompt.
Tests: API tests for filters, journals and look-back dates (fixed clock and time zone). E2E for photo upload, calendar and prompt flow.

## M3 AI and MCP
- [ ] Claude or Ollama enrichment suggestions (summary, tags, people, places)
- [ ] MCP server with access tokens (read, then write)

Done when: an entry gets suggestions the owner can accept, and Claude can search and read the journal over MCP with a token.
Tests: fake AI provider in normal tests, real providers in nightly. API tests for token scopes (read vs write). MCP client test against the running server.

## M4 Offline capture, then 1.0
- [ ] iPhone recording check on a real device (D-28)
- [ ] Offline recording queue
- [ ] Hardening
- [ ] 1.0 release

Done when: a recording made with no connection uploads and transcribes once the phone is back online, and 1.0 is published.
Tests: e2e with the network switched off and on, queue survives a reload. Full `pnpm verify` and the release smoke test are green on the release build.

## Backlog (not planned)
S-2, S-3, S-10, S-12, S-13, S-15 to S-18 in `decisions.md`: export zip and backups, imports, share target and widgets,
ask your journal, monthly summaries, passkeys, AI photo captions, Capacitor, GHCR. (Family accounts, S-14, moved into 0.5.)
Manual tags, tag filters and tag management (S-5) moved out of 0.6 (D-71).

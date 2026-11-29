# Roadmap

**Now:** 0.5 merged to main (PR #61, specs 011 to 014): settings tabs, appearance, change password, users and roles, mood, download. Waiting for the owner's OK to release 0.5. 0.4.0 is the latest release (cloud transcription: Soniox, Gladia; spec 010). Owner's server (i5-6500T, no VNNI) transcribes badly with local int8 Whisper; owner tries Soniox (7.9% WER on own clips vs 17.9% Gladia / local large-v3, 25.7% turbo).
**Next:** release 0.5 with the owner's OK. Local e2e now runs in parallel (half the cores; each test has its own user; tests that change instance-wide state or need the live fake mic are `@serial`, see engineering.md): 16.0 to 11.0 min, stable over 3 runs. The serial group is about 8 of those 11 minutes; making the transcription tests parallel-safe is the next step if more speed is wanted. CI stays at one worker. 0.6: specs 015 to 017 (journals, favourites, filters) are built on `design/0.6` and verified; next is the PR, then release 0.6 with the owner's OK. Owner switches to Soniox and journals for a week (M1 done-when). Owner rotates the Soniox and Gladia keys shared in chat. Open: local-only flakes in model-manager.test.ts and the /readyz db_down test under full-suite load (cause not found).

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
- [ ] Photos
- [ ] "Has photos" filter

### 0.8 Reflect
- [ ] Calendar + gentle stats (mood over time)
- [ ] Look-backs (on this day, 1 month / 1 year ago)
- [ ] Prompts (HU + EN library, daily prompt, custom prompts)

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
S-2, S-3, S-10 to S-13, S-15 to S-18 in `decisions.md`: export zip and backups, imports, share target and widgets, word-highlight playback,
ask your journal, monthly summaries, passkeys, AI photo captions, Capacitor, GHCR. (Family accounts, S-14, moved into 0.5.)
Manual tags, tag filters and tag management (S-5) moved out of 0.6 (D-71).

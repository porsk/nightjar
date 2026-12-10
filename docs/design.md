# Design plan

## Feel
Calm, private, evening-friendly. Dusk palette (deep blue/violet, warm amber accent), dark mode as good as light.
The app follows the system light/dark theme by default; each user can pick Light or Dark instead in Settings > General (D-62, spec 011).
Readable type for long entries. Big, obvious record button. Mobile first, works great on desktop.
Hungarian words are long, so layouts must handle long labels. WCAG 2.2 AA.

## Direction
**Alkony** (decision D-16). Mobile: `design/directions/1-alkony.html`. Desktop: `design/alkony/desktop.html`
(screenshots in `design/alkony/screenshots/`). Desktop layout: left sidebar instead of the tab bar, Home with today's
entries beside the record button, Entry as timeline list + reading pane side by side.

## Process
1. 2 or 3 visual directions as quick HTML mockups (home + recording + entry screen). Owner picks one.
2. Design tokens (colours, type, spacing, radius) from the chosen direction.
3. Clickable mockups of the M1 screens. Owner reviews.
4. Build the screens with those tokens. Playwright screenshots catch visual regressions.

Mockup screenshots are not committed (`design/alkony/screenshots/` is gitignored; the HTML mockups are the source).
Regenerate them with `pnpm design:shots` (all mockups) or `pnpm design:shots 011 012` (only those). Every screen at
390 and 1280 px, dark and light, into `design/alkony/screenshots/<number>/<screen>-<theme>-<width>.png`. Older
screenshots are still in git history.

## M1 screens
| Screen | Main content |
|---|---|
| Setup wizard (starts in English) | setup code + account; language + time zone; transcription now or later (download progress shows in Settings) |
| Login | username + password |
| Home / Today | record button, write button, today's entries |
| Recorder | timer, level meter, pause, stop, discard |
| Entry | date, text, recordings with transcript + player, status while transcribing |
| Timeline | entries grouped by day |
| Search | search box, results with highlighted matches |
| Settings | tabs General (UI language, appearance, default entry language, time zone), Transcription (admin), Users (admin), Account (name, username, sign out, change password) |

M1 mockups (all screens and states, 390 / 1280 / 1440, dark + light, screen switcher): `design/alkony/m1.html`
(screenshots in `design/alkony/screenshots/m1/`).

Spec 009 mockups (model list in Settings, recording menu with "Átírás újra", edited-transcript confirm, model label):
`design/alkony/009-transcription-models.html` (screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/009/`).

Spec 010 mockups (engine list with Local and Cloud groups, API key entry and check, monthly estimate, cloud / local
transcript label, failed cloud transcription; no privacy line outside Settings, D-60): `design/alkony/010-cloud-transcription.html`
(screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/010/`).

## 0.5 mockups (approved 2026-11-28)

| Mockup | What | Status |
|---|---|---|
| `design/alkony/011-settings-users.html` | Settings in tabs (General, Transcription, Users, Account; one URL per tab, tabs at the top on phone and desktop), "Megjelenés" theme switch on General (Rendszer / Világos / Sötét, per user, applied right away), user list, create / edit / delete user, last-admin locked state, change own password, a basic user's settings, "Letöltés" in the recording menu | approved 2026-11-28 (D-61 to D-63, D-65; specs 011, 012, 014) |
| `design/alkony/012-mood.html` | Mood, variant A (faces) on a 1-5 scale: while writing, right after a recording, on the entry, empty, and on the timeline. Variants B (colour scale) and C (words with sky icons) were dropped | approved 2026-11-28 (D-64, spec 013) |

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/011/` and `design/alkony/screenshots/012/`.

## 0.6 mockups (approved 2026-11-29)

Round 2, after the owner's answers (D-71), approved as they are on 2026-11-29 (D-87). Tags are out of 0.6. Specs 015 (journals), 016 (favourites), 017 (filters).

| Mockup | What | Status |
|---|---|---|
| `design/alkony/015-journals.html` | Journal pill in the header of Ma, Idővonal, Keresés (no switcher with one journal), Settings > Naplók (create, rename, delete), emoji picker (no emoji, 11 suggestions, any emoji in a one-emoji field, error for more than one), delete dialog (move the entries by default, or delete them after typing the name), journal line above the entry date, "…" menu with "Áthelyezés másik naplóba", where a new entry or recording goes, star in the reader and on favourite cards | approved 2026-11-29 (D-71, D-87; specs 015, 016) |
| `design/alkony/016-filters.html` | Filter sheet on the timeline and in search (date range with presets and own from / to, mood, favourites only, with a recording), active filter chips, "Összes törlése", empty results, no favourites yet, English text check | approved 2026-11-29 (D-71, D-87; spec 017) |

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/015/` and `016/`. Review page (git-ignored): `design/review/0.6-mockups.html`.

## 0.7 mockups (approved 2026-12-04)

Scope D-89. Research: `docs/research/0.7-photos-and-word-timing.md`. The owner picked option A on all eight questions and approved the designer's own calls (D-90). Specs 018 (photos), 019 (word playback).

| Mockup | What | Status |
|---|---|---|
| `design/alkony/017-photos.html` | Photos: add from the writer and the entry page (the phone's own picker), upload progress, errors (too big, not a photo, HEIC, dropped connection), the 20-photo limit, grid on the entry page (A) or a large first photo (B), full-screen viewer (swipe, download, delete), delete dialogs naming photos, cards with a side thumbnail (A), a strip (B) or a count (C), search results, "Csak fotóval" filter, chip and empty state | approved 2026-12-04: grid A, cards A (D-90; spec 018) |
| `design/alkony/018-playback.html` | Word-highlight playback (S-11): three highlight looks (A word, B karaoke, C sentence), tap a word to seek, paused mark, following a long transcript, no timings, edited transcript (A keep, B drop), two recordings, cloud transcript | approved 2026-12-04: highlight A, edit A (D-90; spec 019) |
| `design/alkony/022-horizon.html` | Calmer background glow on the phone (today it ends in a hard line): today next to A horizon (fixed on the tab bar, like desktop), B soft and free, C dusk haze; Ma, Ma scrolled, Ma empty, Idővonal empty with a filter, recorder | approved 2026-12-04: variant A, horizon (D-101; spec 020) |

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/017/` and `018/`. Review page (git-ignored): `design/review/0.7-mockups.html`.

## 0.7.1 mockups (waiting for the owner)

Chunked, resumable audio upload (D-102). Spec 021 (draft).

| Mockup | What | Status |
|---|---|---|
| `design/alkony/024-upload-resume.html` | Upload screen with a big file: MB progress, automatic retry line, cut off with "Folytatás", "Félbemaradt feltöltés" card after a reload (pick the file again), wrong file, server check, done, too big / too long before sending, expired, recorder retrying, English card | waiting for the owner |

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/024/`. Review page (git-ignored): `design/review/0.7.1-upload.html`.

## 0.7.2 mockups (approved 2026-12-05)

Polish from the owner's screenshots (D-111). The owner picked the recommended option on all six questions and approved the designer's own calls (D-112). Phone screens use an Android frame. Specs 022 (polish), 023 (performance), 024 (first-login intro).

| Mockup | What | Status |
|---|---|---|
| `design/alkony/025-polish.html` + `026-onboarding.html` | 025: today next to fixed for the tab bar (safe area, pressed state A cell / B pill), Ma spacing, greeting question by time of day, brand row only on Ma (Idővonal, Keresés, Beállítások; entry and writer already had none), photo viewer fit on desktop; loading states (Ma, timeline, entry, search, refining a search, inline spinner, app start). 026: first-login intro A (4 steps: welcome, journals from suggestions, tips, done; admin, admin-created and transcription-off versions) and B (card on Ma with a checklist, journals and tips sheets), "see it again" in Settings | approved 2026-12-05: greeting by time of day, brand only on Ma, pressed state A (whole cell), intro A (4 steps), five suggestions with emoji, new accounts only (D-112). Changed after review: existing journals sit on their own "Meglévő naplóid" line above the suggestions instead of a "megvan" chip |

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/025/` and `026/`. Review page (git-ignored): `design/review/0.7.2.html`.

## 0.7.4 mockups (owner answers 2026-12-06)

User stats and fun comparisons (S-28). The owner picked the Stats tab, last sign-in in the list with the numbers in the edit dialog, the next-book style, and written plus spoken words (D-119 to D-124). Spec 025.

| Mockup | What | Status |
|---|---|---|
| `design/alkony/027-stats.html` | Own stats in a Settings tab (A) or a card on Ma (B); admin numbers in the Users list (A) or in the edit dialog (B); book comparison as a multiplier (A), next book (B) or bars (C), at five journal sizes, Hungarian and English book lists; empty state for a new user; transcription off | owner picked: Stats tab A, admin B, next book B, words written + spoken (D-119 to D-124; spec 025) |

Book list and sources in `docs/research/stats-comparisons.md`.

## 0.8 mockups (approved 2026-12-07)

Round 1 (2026-11-30) had options. The owner picked the recommended option on all ten questions except the daily
question, which takes the greeting's place (B) instead of a card that repeated the record and write buttons
(D-126 to D-135). Round 2 (2026-12-07) keeps only the picked options and redraws them in the 0.7.4 look: Android
phone frame, fixed tab bar with the amber pressed state, horizon glow, no brand row outside Ma, Ma spacing and the
time-of-day greeting from 0.7.2, 0.7.2 loading bars, photo thumbnails on cards, the "Statisztika" settings tab.
Phone screens grow to show the whole page; a dashed line marks the end of the first screen where it matters. The
owner approved round 2 with the recommended option on O-34 to O-39 (D-136 to D-142). Specs 026 to 028.

| Mockup | What | Status |
|---|---|---|
| `design/alkony/019-calendar.html` | Month calendar on Idővonal behind a "Lista / Naptár" switch, follows the journal pill. Days marked with the day's mood face, a dot without mood. Tap a day for its entries. Month stats under it: entries, days with an entry, minutes recorded, mood per face, "longest run this year", a link to Settings › Statisztika. `calWords` shows words instead of minutes (O-35). Empty day, month picker, empty month, no mood yet, loading, error, English check | approved: `calA` with words as the third number (`calWords`, D-137); spec 026 |
| `design/alkony/020-lookbacks.html` | "Ezen a napon" on Ma after the buttons (1 month, 1 year, 2 years… ago, exact days), one card per distance with a photo thumbnail when the old entry has photos, "+1 további bejegyzés aznapról" opens the filtered Idővonal, one look-back, none (section hidden), loading, error, the switch in Általános, English check | approved (D-131, D-132, D-141); spec 027 |
| `design/alkony/021-prompts.html` | The daily question as Ma's greeting ("Jó estét, Dóra! A mai kérdés:"), morning version, back to the time-of-day question after "Kérdés nélkül" or an answer, everything on Ma at once, answering in writing (× in the writer) and by voice ("Kérdés nélkül" on the recorder), the saved entry, Settings › Kérdések after Statisztika, own questions (add, duplicate error, edit, delete), built-in list, loading, English check. Library: `docs/research/0.8-prompt-library.md` | approved (D-133 to D-135, D-138 to D-140); spec 028 |

Dropped in round 2: the "Naptár" tab, colour-tinted days, the "Áttekintés" view, the sentence stats, the one-card and
calendar-only look-backs, the prompt card under the buttons, the prompt settings under Általános.

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/019/` to `021/`. Review page with the open
items (git-ignored): `design/review/0.8-mockups.html`.

## What's new mockups (owner answers 2026-12-04)

S-27, 0.8. Background and owner answers: `docs/research/whats-new.md` (D-143). Spec 029.

| Mockup | What | Status |
|---|---|---|
| `design/alkony/023-whats-new.html` | What's new after an update. A: a sheet after the update ("Rendben"), B: a card on Ma under the greeting (× or "Mind"), C: quiet, a dot on Beállítások only. Notes of skipped versions combined, the "Újdonságok" page in Settings › Általános (every variant), a sixth "Névjegy" tab as the other option, the "Új verzió érhető el" bar for an open tab, English check, and the optional admin update check (not asked for, marked) | owner picked: sheet A, Névjegy tab, reload bar, notes from 0.5 on, no update check (D-143; spec 029) |

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/023/`. Review page with the owner questions (git-ignored): `design/review/whats-new.html`.

## Demo mockups (approved 2026-12-09)

S-21, a public demo instance (`NIGHTJAR_DEMO=true`, nightjar-demo.pkrisztian.com): a "Kipróbálom" button on the sign-in page,
a Magyar / English popup with a Cloudflare Turnstile check, then a temporary guest account with a sample journal in the
chosen language. Guests live 24 hours, then the guest and everything is deleted. Limits per guest: 1 minute per recording
or upload, 10 MB files, 5 new entries, 5 new recordings, 5 new photos (D-158). Daily caps for the whole demo: 100 new guests, 60 minutes of cloud
transcription (past it recordings save and the writing waits until tomorrow). Admin features are hidden for guests; the
owner signs in normally and gets a "Demó" tab in Settings. All numbers in the mockups are placeholders. Drawn in the 0.8.1
look (Android phone frame, fixed tab bar, horizon glow, centered popups like What's new).

| Mockup | What | Status |
|---|---|---|
| `design/alkony/028-demo.html` | Sign-in in demo mode (`signIn` A recommended, `signInB`), the language popup with the Turnstile checkbox and the privacy line (`lang`), the loading popup (`starting`), Ma as a guest with the sample journal (`banner` strip A recommended, `bannerB` foldable card), recorder at 0:50 and after the auto-stop (`recLimit`, `recLimitStop`), limit messages (`limits`), try-failed states (`errors`), expired demo (`ended`), start over dialog (`restart`), Settings as a guest (`guestSettings`), admin Settings › Demó with today, all time and 90 days of guests (`adminDemo`), the guest list with counts only (`adminGuests`), English check (`enSignIn`, `enLang`, `enBanner`, `enAdminDemo`) | approved, recommended option on O-51 to O-55 (D-157, D-158); spec 030 |

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/028/`. Review page with the open questions (git-ignored): `design/review/0.9-demo-mockups.html`.

## 0.9.1 mockups (approved 2026-12-10)

Two small fixes, no spec yet. Issue 127: on an Android phone the recorder pushes the stop, pause and discard buttons half off the screen. Issue 128: the What's new popup cuts every note after a few words and puts a big "Rendszergazdáknak" pill under each. Both drawn in the 0.9 look.

Recorder: the page fills exactly one screen and does not scroll. The controls sit at the bottom above the system bar. The question shows only when the recording was started from it ("Válasz hanggal"): small, 2 lines at most with an ellipsis, and no "Kérdés nélkül" button on the recorder. The timer scales with the free height, the hint line "Beszélj nyugodtan, nem sietünk." is dropped when a question shows, and the status pill is smaller. Desktop stays as it is, minus "Kérdés nélkül".

Notice: "✨ Frissült a Nightjar (0.9) · Mi az új? › ✕" in the same look and place as the update bar. "Mi az új?" opens Settings › Névjegy scrolled to the notes (full text, admin lines keep their small tag), the cross hides it. Both mark the version seen. It stays out of the recorder and the writer like the popup did, and it only shows when the user has notes to read (a basic user on a release with admin-only notes gets nothing).

| Mockup | What | Status |
|---|---|---|
| `design/alkony/029-recorder-notice.html` | Recorder on a 390 x 760 and a 360 x 640 phone (frames are the whole screen with the status and system bars, dashed red line = screen edge): `recQ` (from the question), `recPlain` (hint shown), `recPaused`, each also as `...s` for the small phone; `recBefore` and `recBeforeS` show today's layout with the buttons cut off; `recDesk` for 1280. Notice: `notice` on Ma, `noticeAbout` (Névjegy at the 0.9 notes), `noticeBoth` (update bar only, recommended) and `noticeBothB` (stacked), `noticeEn` | approved, recommended option on O-56 to O-59 (D-160) |

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/029/`. Review page with the open questions (git-ignored): `design/review/0.9.1-mockups.html`.

## Direction feedback

| Round | Feedback |
|---|---|
| 1 | Alkony favourite, Erdő also liked, Tinta (bold, graphic) dropped. Round 2: 3 more in the same calm family, one blends Alkony + Erdő |
| 2 | Owner picked Alkony (D-16). Desktop mockups added |

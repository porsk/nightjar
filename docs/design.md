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

## 0.8 mockups (draft, waiting for the owner)

Round 1 with options. Nothing approved yet; specs come after the owner's answers.

| Mockup | What | Status |
|---|---|---|
| `design/alkony/019-calendar.html` | Month calendar that follows the journal pill. Place A: "Lista / Naptár" switch on Idővonal, B: own "Naptár" tab. Days marked with the day's mood face (or B: mood colour). Tap a day for its entries. Stats A: month numbers and mood per face under the calendar, B: "Áttekintés" view with 12 weeks, C: a few sentences. "Longest run this year", no current streak. Empty, no mood, loading, error, month picker, English check | draft |
| `design/alkony/020-lookbacks.html` | "Ezen a napon" (1 month, 1 year, 2 years… ago, exact days). Place A: card row on Ma, B: one card plus "more", C: only in the calendar. Several entries that day, one, none (section hidden), loading, error, on / off switch, English check | draft |
| `design/alkony/021-prompts.html` | Daily question on Ma (A: card under the buttons, B: as the greeting), answering by voice or in writing, question saved with the entry, Settings "Kérdések" tab (A) or under Általános (B), own questions (add, edit, duplicate error, delete), built-in list, English check. Library draft: `docs/research/0.8-prompt-library.md` | draft |

Screenshots at 390 / 1280, dark + light in `design/alkony/screenshots/019/` to `021/`. Review page with the owner questions (git-ignored): `design/review/0.8-mockups.html`.

## Direction feedback

| Round | Feedback |
|---|---|
| 1 | Alkony favourite, Erdő also liked, Tinta (bold, graphic) dropped. Round 2: 3 more in the same calm family, one blends Alkony + Erdő |
| 2 | Owner picked Alkony (D-16). Desktop mockups added |

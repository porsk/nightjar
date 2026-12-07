# 026 Calendar and gentle stats

Status: draft
Milestone: 0.8

## Why
The owner wants to see the journal as a month: which days have something, how those days felt, and a few calm numbers
for the month (S-6). Owner answers D-126 to D-129, D-135 ("Írás erre a napra"), D-136, D-137.

## Scope
In (mockup `design/alkony/019-calendar.html`, screens `calA` with the `calWords` tiles, `calAall`, `dayEmpty`,
`monthPick`, `calEmpty`, `statsNoMood`, `calLoading`, `calError`, `calEn`):
- **Lista / Naptár switch** at the top of Idővonal (D-126). Same journal pill. The tab bar keeps its 4 tabs.
- **Month grid**, Monday first in both languages. A day with entries shows a small face for the rounded average mood of
  its entries, or a dot when none of them has a mood (D-127). No colour-only tint. Future days are off.
- **Day panel**: tap a day to see its entries as timeline cards. An empty day says so and offers "Írás erre a napra",
  which opens the writer with that date (D-135).
- **Month picker**: the month title opens a year view with entry counts per month.
- **Month stats** under the calendar, for the month on screen and the journal in the pill (D-128): entries, days with an
  entry, words written and spoken (D-137), mood per face, "longest run this year" (D-129), and a quiet link to Settings ›
  Statisztika (D-136).

Out (not now): a "Naptár" tab, colour-tinted days, an "Áttekintés" view, sentence stats, current streaks, recording
minutes in the month stats (D-137 replaced D-130), filters in the calendar view, week or year grids, any new data
column. Look-backs on Ma are spec 027, the daily question is 028, what's new is 029.

## Flows

```
Idővonal ─► [Lista] (default, as today)
         └► [Naptár] ─► month grid (today's month, today picked)
                         ├─ tap a day ─► day panel ─► card ─► entry page ─► back to the same month and day
                         │                └─ empty day ─► "Írás erre a napra" ─► /write?date=YYYY-MM-DD
                         ├─ ‹ › or "Ma" ─► other month
                         ├─ month title ─► "Ugrás hónapra" (year view) ─► pick a month
                         ├─ journal pill ─► grid, day and stats follow the pill
                         └─ stats ─► "Beállítások › Statisztika" ─► /settings/stats
Phone: grid, day panel, stats, top to bottom.  Desktop (≥ 900 px): grid and stats on the left, day panel on the right.
```

## Data
No migration. Everything comes from existing columns: `entries.entry_date`, `mood`, `journal_id`, `word_count`, and
`transcripts.word_count` through `recordings.entry_id`. Counting rules match spec 025 (D-136):

| Number | Rule |
|---|---|
| entries | entries of the scope with `entry_date` in the month. An entry counts once, by its entry date |
| days | distinct `entry_date` values among them |
| words | sum of `entries.word_count` plus `transcripts.word_count` of those entries' recordings. Null counts as 0 |
| moods | entries per mood value 1 to 5. Entries without a mood are left out |
| day mood | `round(avg(mood))` over the day's entries that have a mood, half up (2.5 → 3); null when none has one |
| longest run | the longest stretch of consecutive days with an entry, from 1 January of the current year to today, both in the user's saved time zone (server clock). A run that started last year counts only its days in this year. Ties: the later run. Null when this year has no entry |

Scope = the journal in the pill, or all the user's journals ("Minden napló", or a user with one journal).

## API

| Route | Answer |
|---|---|
| `GET /api/v1/calendar?month=YYYY-MM[&journal=id]` (new) | `calendarMonth` for the caller |
| `GET /api/v1/calendar/year?year=YYYY[&journal=id]` (new) | `calendarYear` for the caller |

Errors: 401 `unauthorized` without a session; 400 `invalid_request` for a missing or malformed `month` / `year` (month
`01` to `12`, year four digits); 404 `journal_not_found` for an unknown, malformed or someone else's journal (existing
`ownedJournal`). A future month or year is not an error: it answers with zeros. Rate limit: the global one.

Shared schemas, new `packages/shared/src/calendar.ts` (export `./calendar`), strict:

```ts
export const calendarDaySchema = z.strictObject({
  date: entryDateSchema,
  entries: z.number().int().positive(),
  mood: moodSchema.nullable(),          // day mood, rounded
})
export const calendarMonthSchema = z.strictObject({
  month: z.string(),                    // YYYY-MM
  days: z.array(calendarDaySchema),     // only days with entries, in date order
  entries: z.number().int(),
  activeDays: z.number().int(),
  words: z.number().int(),
  moods: z.array(z.number().int()).length(5),   // entries with mood 1..5
  longestRun: z.strictObject({ days: z.number().int(), start: entryDateSchema }).nullable(),
  hasEntries: z.boolean(),              // the scope has any entry at all (for calEmpty)
})
export const calendarYearSchema = z.strictObject({
  year: z.number().int(),
  months: z.array(z.number().int()).length(12), // entries per month, January first
})
```

- Server: new module `apps/server/src/modules/calendar/routes.ts`, `registerCalendarRoutes(app, { database, now })`.
  The month route is one SQL statement (CTEs: per-day aggregate over the month, the year's distinct dates for the run as
  gaps and islands, `exists` for `hasEntries`); the year route is one grouped count. Both filter on `user_id` (and
  `journal_id`) plus an `entry_date` range, so `entries_user_date_idx` / `entries_user_journal_date_idx` serve them;
  transcripts join through `recordings_entry_idx`. No new index.
- Nothing per entry, no text, titles, journal names or file names in either answer. Words are stored counts (spec
  025), never counted at read time. Budget: AC-6.

## Web behaviour

### Switch and URL
- Under the "Idővonal" title (phone: full width; desktop: right of the title) a `nav` "Nézet" with two links: "Lista"
  (`/timeline`) and "Naptár" (`/timeline?view=calendar`); the current one has `aria-current="page"`. The Idővonal tab
  opens the list, as today.
- Calendar state lives in the URL: `view=calendar&month=YYYY-MM&day=YYYY-MM-DD`. Picking a day or month replaces the
  URL entry; switching views pushes one. A missing, malformed or future `month` / `day` falls back to today's month and
  today. The list filters are not used in the calendar view and the "Naptár" link drops them. Below the switch only the
  journal pill shows (from the second journal on, as today), no filter button.
- **Today** is `todayIn(me.timeZone, new Date())`, the same as the date filter, never the browser's own zone.

### Month grid (`calA`, `calAall`)
- Header: ‹ "Előző hónap", the month title as a button (`monthTitle`, opens the picker, `aria-haspopup="dialog"`), and ›
  "Következő hónap", off (`aria-disabled`) on today's month. On any other month a "Ma" text button sits before › and
  goes to today's month with today picked.
- Weekday heads from `weekdayNames` (Monday first), hidden from screen readers. Leading blanks so day 1 sits under its
  weekday.
- Each day is a button inside a `role="group"` named by the month title. Its name: the date with weekday (Intl, UI
  language), then `calendar.entries` or `calendar.noEntries`, then `calendar.dayMood` when it has a day mood. The picked
  day has `aria-pressed="true"`, today has the ring. Future days: `aria-disabled`, dimmed, no mark, no action.
- Marks: `MoodFace` look `tint` for a day mood, a dot for a day with entries but no mood, nothing for no entries.
- Legend under the grid ("a nap hangulata (átlag)", "bejegyzés, hangulat nélkül") only when the month has entries.
- **Picked day after a month change** (arrows or picker): today on today's month, else the latest day with an entry in
  that month, else the 1st (see O-40).

### Day panel (`calA`, `calAall`, `dayEmpty`)
- Heading `h2` from `dayHeading` ("Ma, november 26.", "Hétfő, november 23."), with `calendar.entries` beside it when the
  day has entries.
- Cards: the existing `dayEntriesQuery(day, scope)` (`GET /api/v1/entries?date=`) and `EntryCard`, journal line on
  cards under the same rule as the list (`multiple` and "Minden napló"). A card opens the entry; back returns to the
  same month and day.
- **Empty day** (past day or today with no entries): calendar icon, "Ezen a napon nincs bejegyzés", the text, and the
  button "Írás erre a napra" → `/write?date=YYYY-MM-DD`.
- If only the day request fails: `error.generic` inside the panel; the grid and stats stay.

### Writer date
`/write?date=YYYY-MM-DD` starts a new entry on that day (the date button shows it and can still change it). A
malformed or future date is ignored (today). The journal is the usual one (`newEntryJournalId`). Editing
(`/entries/:id/edit`) ignores the parameter.

### Month stats (`calWords`, `calAall`, `statsNoMood`)
Shown when the month has at least one entry in scope (see O-41), under the grid (phone: after the day panel):
1. `h2` `calendar.stats.title` ("Novemberben" / "In November", month from `calendar.monthIn.N`).
2. Three tiles: entries, days with an entry, words "(leírt és elmondott)". Numbers with `Intl.NumberFormat` of the UI
   language ("2 160" / "2,160"), labels with i18next plurals.
3. Mood card: `h3` `calendar.mood.title`, the hint with the number of entries that have a mood, five bars as one
   `role="img"` named "Nehéz: 2, Borongós: 4, Rendben: 6, Jó: 5, Nagyszerű: 3" (labels from `mood.values`), the count
   above each bar, a face and word under each. Bar height relative to the largest count; a zero has no bar. **No mood
   in the month** (`statsNoMood`): instead of bars, a plain `MoodFace` 3 and `calendar.mood.empty`.
4. Run line (star icon), only when `longestRun.days` ≥ 3 (O-42): `calendar.run.text` with `when` = early / mid / late
   month of `longestRun.start` (day 1 to 10, 11 to 20, 21 and later). Same line on every month (O-43).
5. Link (chart icon, chevron) to `/settings/stats`: `calendar.statsLink.lead` + bold `calendar.statsLink.target`.

### Month picker (`monthPick`)
- A sheet on the phone, a dialog on desktop, titled "Ugrás hónapra", with close ×. Year row: ‹ "Előző év", the year,
  › "Következő év" (off on the current year). Opens on the year of the month on screen.
- Twelve buttons, short month names (Intl, "jan.", "febr." / "Jan", "Feb"), each with `calendar.entries` or
  `calendar.noEntries` from `GET /calendar/year`. The month on screen has `aria-current="true"`. Future months of the
  current year are `aria-disabled` and show no count. Picking a month goes there and closes.
- "Vissza a mai naphoz" goes to today's month with today picked and closes. Esc and × close; focus returns to the title.
- While the counts load the buttons work without counts; if they fail the buttons still work and one `error.generic`
  line shows under the grid.

### Empty, loading, error (`calEmpty`, `calLoading`, `calError`)
- **No entries at all in scope** (`hasEntries` false): grid without marks or legend, no stats, and instead of the day
  panel one block: calendar icon, "Itt fognak látszani a napjaid" and its text.
- **Loading:** the header, weekday heads, day numbers, today's ring and the picked day show at once (they need no data).
  Only if the month data is still missing after 200 ms (existing `Skeleton` / `useDelayed`), the marks become small
  bars, the stats become three tile bars, the day panel a heading bar and two card bars; one hidden "Betöltés…". Faster
  answers show no bars.
- **Error** (month request fails): the grid, day panel and stats are replaced by the app's alert (`role="alert"`) with
  `calendar.error.text` and a "Újra" button that refetches. The switch and pill stay.

### Freshness
Query keys sit under `timeline` (`['timeline', 'calendar', month, journal]`, `['timeline', 'year', year, journal]`), so
a journal change (`useJournals().choose`) refreshes them. Both use `staleTime: 0` (refetch on mount), so coming back
from the writer or an entry shows the new state. A `recording.updated` live event also invalidates
`['timeline', 'calendar']` (new transcript words, moods set later).

### Existing tests
Tests of the Idővonal header (spec 004 header, 015 pill placement, 017 filter tools) and their screenshots are updated
for the switch row. The list itself does not change.

## Acceptance criteria

Fixture **F** (API): user U, Europe/Budapest, fixed clock 2026-11-26T20:14Z. Journal A (default): 2026-11-01 mood 1
(7 words); 2026-11-03 mood 2 (10) and mood 3 (5); 2026-11-04 no mood (0 words, a recording with a 40-word transcript);
2026-10-31 mood 5; 2026-09-01 to 09-06 one a day; 2026-03-10 to 03-12; 2025-12-29 to 2026-01-02 one a day. Journal B:
2026-11-03 mood 5 (20 words, one recording with a 30-word transcript, one without); 2026-11-26 no mood (3 words).
Journal C: empty. User V: 2026-11-03 mood 4 with text.

API
- **AC-1** Given F, when U calls `GET /api/v1/calendar?month=2026-11`, then the answer has exactly the
  `calendarMonth` keys with days `11-01 {1, 1}`, `11-03 {3, 3}`, `11-04 {1, null}`, `11-26 {1, null}`, entries 6,
  activeDays 4, words 115, moods `[1,1,1,0,1]`, hasEntries true; with `journal=A`: days `11-01 {1,1}`, `11-03 {2, 3}`
  (2.5 rounds up), `11-04 {1, null}`, entries 4, activeDays 3, words 62, moods `[1,1,1,0,0]`. Nothing of V's and
  nothing from 10-31 counts.
- **AC-2** Given F, then `longestRun` is `{ days: 6, start: '2026-09-01' }` for all journals and for A, and
  `{ days: 1, start: '2026-11-26' }` for B (tie: the later run); the 2025 days of the year-crossing run never count;
  with C it is null; with the clock at 2026-12-31T23:30Z it is null for Europe/Budapest (already 2027) and still 6 days
  for UTC.
- **AC-3** Given F, when U calls `GET /api/v1/calendar/year?year=2026`, then `months` is
  `[2,0,3,0,0,0,0,0,6,1,6,0]`; `year=2025` gives 3 in December; `journal=B` with 2026 gives 2 in November only.
- **AC-4** Given the routes, then no session gives 401; `month` missing, `2026-13`, `2026-1` or `abc` and `year` `26`
  give 400 `invalid_request`; an unknown, malformed or V's journal id gives 404 `journal_not_found`; `month=2027-05`
  gives zeros and empty days; `journal=C` gives `hasEntries` false.
- **AC-5** Given both routes called with marker text in entry bodies, transcripts and journal names, then the marker
  appears nowhere in the captured logs and the route log lines hold no counts (route pattern, status and ids only).
- **AC-6** Given the perf suite's seeded dataset (spec 023), then the server p95 over 50 requests is at most 100 ms for
  each route, with and without `journal` (budgets as D-113: enforced locally, reported in CI).

Web (component tests mock the API with the mockup numbers; today 2026-11-26 21:14 Europe/Budapest)
- **AC-7** Given Idővonal, then a "Nézet" nav shows "Lista" (current) and "Naptár"; "Naptár" goes to
  `/timeline?view=calendar` with the pill and no filter button, and "Lista" goes back to the list as before; the tab bar
  still has 4 tabs; `?view=calendar&from=2026-11-01` shows the calendar with no filter in any request.
- **AC-8** Given the `calAall` days, then the grid shows "2026. november", weekday heads H to V, day 1 under V, a face
  on days with a day mood, a dot on 4 and 11, nothing on 6, a ring on 26, days 27 to 30 off with no mark, the legend,
  and day 23 is named "november 23., hétfő, 2 bejegyzés, hangulat: Borongós" (`en`: "Monday, November 23, 2 entries,
  mood: Low") and day 6 "november 6., péntek, nincs bejegyzés". Month edges: 2026-02 has 6 blanks and 28 days, 2026-03
  has 6 blanks, 31 days and 6 rows, 2028-02 has 1 blank and 29 days.
- **AC-9** Given `calA`, then 26 is picked and the panel shows "Ma, november 26." with "1 bejegyzés" and the card;
  tapping 23 in `calAall` gives "Hétfő, november 23.", "2 bejegyzés", two cards with their journal line, `aria-pressed`
  moves to 23 and the URL has `day=2026-11-23`; a card opens the entry and back shows November with 23 picked.
- **AC-10** Given a past day with no entries (`dayEmpty`, 24), then the panel shows "Ezen a napon nincs bejegyzés", the
  text and "Írás erre a napra"; the button opens `/write?date=2026-11-24` with the date button on that day; typing and
  "Kész" saves an entry dated 2026-11-24 in the pill's journal, and back on the calendar day 24 has a mark.
  `/write?date=2026-12-01` and `/write?date=nope` start on today.
- **AC-11** Given `calWords` (Személyes), then "Novemberben" shows tiles 15 "bejegyzés", 15 "napon volt bejegyzés",
  "2 160" "szó (leírt és elmondott)", "Hangulat novemberben" with "15 bejegyzésnél jelöltél hangulatot.", a bar image
  named "Nehéz: 0, Borongós: 3, Rendben: 5, Jó: 4, Nagyszerű: 3" with no bar for Nehéz, "Idén a leghosszabb sorozatod
  6 nap volt, szeptember elején.", and a link to `/settings/stats`; picking "Minden napló" in the pill changes them to
  25, 19, "3 480", "20 bejegyzésnél…" and bars 2, 4, 6, 5, 3.
- **AC-12** Given `statsNoMood` (2 entries on 25 and 26, no mood, run of 2 days), then tiles 2, 2 and the words show,
  the mood card shows "Ebben a hónapban még nem jelöltél hangulatot…" and no bars, and there is no run line; runs
  starting on the 10th, 11th, 20th and 21st read "elején", "közepén", "közepén", "végén" (`en` "in early", "in mid",
  "in late").
- **AC-13** Given the calendar on November 2026, then › is off and there is no "Ma" button; ‹ shows "2026. október",
  a "Ma" button and an active ›; with October data having entries on 3 and 17, 17 is picked; a month with no entries
  picks the 1st; "Ma" returns to November with 26 picked. Each step replaces the URL entry (one back leaves the calendar).
- **AC-14** Given the picker on 2026 with the `monthPick` counts, then it shows "Ugrás hónapra", "jan." with "9
  bejegyzés" … "nov." current with "15 bejegyzés", "dec." off with no count, "Következő év" off; "Előző év" shows 2025
  with its counts; picking "márc." in 2025 shows "2025. március" and closes; "Vissza a mai naphoz" returns to November
  with 26 picked; Esc closes and focus is back on the month title; with `/calendar/year` failing, the months still work
  and `error.generic` shows.
- **AC-15** Given `hasEntries` false (`calEmpty`), then the grid has no marks and no legend, there are no stats, and
  the block "Itt fognak látszani a napjaid" with its text replaces the day panel; given `hasEntries` true and an empty
  month, the grid has no marks, no legend and no stats, and the picked day shows the empty-day state.
- **AC-16** Given the month request answering after 150 ms, then no bar ever shows; held for 1 s, then the grid with
  numbers, ring and picked day shows at once, and from 200 ms the mark, tile and card bars and one hidden "Betöltés…"
  show, then the data replaces them.
- **AC-17** Given the month request failing, then the switch and pill show, the alert "A naptárat most nem sikerült
  betölteni. Ellenőrizd a kapcsolatot, és próbáld újra." with "Újra" replaces the rest, and "Újra" with the API back
  shows the calendar; given only the day request failing, the panel shows `error.generic` and the grid and stats stay.
- **AC-18** Given the saved time zone Pacific/Auckland, the browser in Europe/Budapest and the clock at
  2026-11-30T11:30Z, then the calendar opens on "2026. december" with 1 picked as "Ma, december 1.", 2 to 31 off and ›
  off; with the saved zone Europe/Budapest it opens on November with 30 as today; with America/Los_Angeles at
  2027-01-01T05:00Z it opens on December 2026 and the picker's "Következő év" is off on 2026.
- **AC-19** Given `en` (`calEn`), then the page reads "Timeline", "List", "Calendar", "All journals", "November 2026",
  heads Mon to Sun (`weekdayNames`), "Monday, November 23", "2 entries", "In November", "25 entries", "19 days with an entry", "3,480 words
  (written and spoken)", "Mood in November", "20 entries have a mood.", bars Rough to Great, "Your longest run this year
  was 6 days, in early September.", "All your numbers since your first entry: Settings › Stats"; every new key exists
  in `hu` and `en` (i18n completeness test).
- **AC-20** Given a `recording.updated` event while the calendar is open, then the month data is fetched again and the
  new words show; given a journal change in the pill, the month and year data refetch for the new scope.

Quality
- **AC-21** Given the screens `calA`, `calAall`, `calWords`, `dayEmpty`, `monthPick`, `calEmpty`, `statsNoMood`,
  `calLoading`, `calError` and `calEn` at 390 and 1280, light and dark, then axe reports no violations and the layout
  checks pass (no sideways scroll, the grid's 7 columns and the English tile labels fit at 390, the desktop shows grid
  and stats left and the day panel right).

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Visual | Notes |
|---|---|---|---|---|---|---|
| AC-1 | | | month, all and A | | | fixture F seeded through the DB; word counts set directly |
| AC-2 | | | run per scope, year cross, tie, two clocks | | | `now` injected into `buildTestApp` |
| AC-3 | | | year, two years, B | | | |
| AC-4 | | | table-driven errors, future month, C | | | |
| AC-5 | | | marker through both routes | | | spec 007 log capture helper |
| AC-6 | | | | perf suite (`pnpm test:perf`) | | not in `pnpm verify` (D-113) |
| AC-7 | | switch, links, filter params ignored | | list ↔ calendar on a real server | | |
| AC-8 | `monthCells` (2026-02, 2026-03, 2026-11, 2028-02) | marks, ring, off days, names hu + en | | | | |
| AC-9 | | day pick, URL | | pick a day, open an entry, back | | entries created via API with `entryDate` and `mood` |
| AC-10 | writer date param (valid, future, bad) | empty day block | | write for a past day, mark appears | | browser clock fixed, server real (Nov 2026 is past) |
| AC-11 | `runWhen` | tiles, bars, hint, run, link, pill switch | | | | numbers from the mockup |
| AC-12 | `runWhen` edges | no-mood card, run threshold | | | | |
| AC-13 | `defaultDay` | arrows, "Ma", URL replace | | | | |
| AC-14 | | picker states, focus, failure | | | | `page.route`-style mock fails the year call |
| AC-15 | | both empty states | | new user opens Naptár | | |
| AC-16 | | fake timers, 150 ms and 1 s | | | | |
| AC-17 | | error + retry, day failure | | | | |
| AC-18 | today per saved zone | | | three zones, fixed browser clock | | `timezoneId` differs from the saved zone |
| AC-19 | | `en` render | | | | i18n completeness test covers the keys |
| AC-20 | | live event, pill change | | | | fake event source as in spec 023 tests |
| AC-21 | | | | axe + `expectLayout` per screen | side-by-side review page (D-39) against mockup 019 | mocked API + `page.clock` like 025 visuals |

Also covered: both languages and both viewports for the main flow (AC-9, AC-21); a user with one journal (no pill,
scope all).

## i18n
New keys, in both `hu` and `en`. Counts have `_one` / `_other` forms.

| Key | hu | en |
|---|---|---|
| `timeline.view.label` / `.list` / `.calendar` | Nézet / Lista / Naptár | View / List / Calendar |
| `calendar.prevMonth` / `.nextMonth` / `.today` | Előző hónap / Következő hónap / Ma | Previous month / Next month / Today |
| `calendar.legend.mood` / `.noMood` | a nap hangulata (átlag) / bejegyzés, hangulat nélkül | mood of the day (average) / entry, no mood |
| `calendar.entries` | {{count}} bejegyzés | {{count}} entry / {{count}} entries |
| `calendar.noEntries` | nincs bejegyzés | no entries |
| `calendar.dayMood` | hangulat: {{mood}} | mood: {{mood}} |
| `calendar.day.empty.title` / `.text` / `.write` | Ezen a napon nincs bejegyzés / Ha eszedbe jutott valami erről a napról, most is leírhatod vagy elmondhatod. / Írás erre a napra | Nothing on this day / If something about this day comes back to you, you can still add it. / Write for this day |
| `calendar.empty.title` / `.text` | Itt fognak látszani a napjaid / Minden nap, amikor felveszel vagy írsz valamit, kap egy jelet a naptárban. A hangulatod is itt lesz. | Your days will show up here / Every day you record or write something gets a mark in the calendar. Your mood shows up here too. |
| `calendar.error.text` / `.retry` | A naptárat most nem sikerült betölteni. Ellenőrizd a kapcsolatot, és próbáld újra. / Újra | Couldn't load the calendar. Check your connection and try again. / Retry |
| `calendar.monthIn.1` … `.12` | januárban, februárban, márciusban, áprilisban, májusban, júniusban, júliusban, augusztusban, szeptemberben, októberben, novemberben, decemberben | January … December |
| `calendar.stats.title` | {{monthIn}} (first letter upper-cased in code) | In {{monthIn}} |
| `calendar.stats.entries` | bejegyzés | entry / entries |
| `calendar.stats.days` | napon volt bejegyzés | day with an entry / days with an entry |
| `calendar.stats.words` | szó (leírt és elmondott) | word (written and spoken) / words (written and spoken) |
| `calendar.mood.title` | Hangulat {{monthIn}} | Mood in {{monthIn}} |
| `calendar.mood.hint` | {{count}} bejegyzésnél jelöltél hangulatot. | {{count}} entry has a mood. / {{count}} entries have a mood. |
| `calendar.mood.empty` | Ebben a hónapban még nem jelöltél hangulatot. Írás közben vagy egy felvétel után választhatsz egy arcot. | No mood this month yet. You can pick a face while writing or after a recording. |
| `calendar.run.text` | Idén a leghosszabb sorozatod {{count}} nap volt, {{when}}. | Your longest run this year was {{count}} day, {{when}}. / … {{count}} days, {{when}}. |
| `calendar.run.early` / `.mid` / `.late` | {{month}} elején / {{month}} közepén / {{month}} végén | in early {{month}} / in mid {{month}} / in late {{month}} |
| `calendar.statsLink.lead` / `.target` | Minden számod, az első bejegyzéstől: / Beállítások › Statisztika | All your numbers since your first entry: / Settings › Stats |
| `calendar.picker.title` / `.prevYear` / `.nextYear` / `.back` / `.close` | Ugrás hónapra / Előző év / Következő év / Vissza a mai naphoz / Bezárás | Jump to a month / Previous year / Next year / Back to today / Close |

Month and weekday names, month titles and dates come from `Intl` (existing `dates.ts` helpers), not keys. Mood words
reuse `mood.values`.

## Accessibility
- Headings: `h1` Idővonal, `h2` the day heading and the stats title, `h3` the mood card; the picker is a dialog with an
  `h2` title.
- The switch is a `nav` with `aria-current="page"`; day buttons carry the full name (date, count, mood) and
  `aria-pressed`; off days use `aria-disabled`; faces, dots, weekday heads and icons are `aria-hidden`.
- The mood bars are one `role="img"` with every count in its name. Never colour alone: the faces differ by mouth and
  every bar has its word.

## Privacy & data
- Nothing new is stored. Nothing leaves the server.
- The routes return only the caller's own dates, counts and mood numbers, never text, titles, journal names or file
  names. There is no route for another user's calendar; admins see nothing new.
- Logs: route pattern, status and ids only, no counts. No new metrics with user labels.

## Depends on
- None of 027 to 029. Note for 028: it also changes the writer (question above the text); the `?date=` parameter here
  is independent and both should land without conflict. The calendar works out "today" on each render; a tab left open
  over midnight catches up on the next render (027 handles the midnight refetch for Ma only).

## Open questions
Not drawn or decided. The spec above uses the recommended option until the owner says otherwise.

| # | Question | Options | Recommendation |
|---|---|---|---|
| O-40 | Which day is picked after moving to another month? | A: the latest day with an entry, else the 1st. B: the same day number. C: none, the panel asks to pick a day | A: something useful shows at once |
| O-41 | A month with no entries for a user who has entries elsewhere | A: no stats, no legend (like `calEmpty`). B: tiles with zeros | A: no zero tiles, as in Statisztika |
| O-42 | When does the run line show? | A: from 3 days (matches `statsNoMood`, where a 2-day run has no line). B: from 2 days. C: always | A |
| O-43 | The run line on a month of an earlier year | A: always this year's run, as drawn. B: hide it on earlier years. C: that year's run ("2025-ben…") | A: one rule, matches D-129's "this year" |
| O-44 | Should the Idővonal tab remember the last view? | A: no, the tab always opens the list. B: remember it on this device | A: smallest change; the calendar URL still works with back |

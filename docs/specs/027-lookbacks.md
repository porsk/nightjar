# 027 Look-backs

Status: draft
Milestone: 0.8

## Why
The owner asked for Journiv-like look-backs: old entries from the same day a month and whole years ago, shown on Ma
so they come back on their own. Owner answers D-131 (place), D-132 (switch), D-141 (stays right after the buttons),
mockups approved as drawn (D-142).

## Scope
In (mockup `design/alkony/020-lookbacks.html`, screens `lbA`, `lbAall`, `lbMore`, `lbOne`, `lbNone`, `lbLoading`,
`lbError`, `lbSetting`, `lbEn`):
- **"Ezen a napon" on Ma**, right after the record / write / upload buttons, before "Mai bejegyzések". One card per
  distance: 1 month ago, then 1, 2, 3… years ago, exact days. Phone: one row that scrolls sideways; desktop: cards
  stacked at the top of the today column.
- **Card:** the distance and the date, the first entry of that day (text, photo thumbnail, time, length, mood, journal
  under "Minden napló"), and "+N további bejegyzés aznapról" when that day has more, which opens Idővonal (list)
  filtered to that one day.
- **Follows the journal pill**, like the rest of Ma.
- **One / none / loading / error** as drawn: one card is full width; none means no section at all.
- **Switch:** Settings › Általános, new "Ma oldal" group with "Visszatekintések", on by default (D-132).
- **Ma follows the date:** a Ma page left open past midnight (in the user's saved time zone) moves to the new day by
  itself: date line, today's entries and look-backs. Spec 028 reuses the same hook for the daily question.

Out (not now): other distances (a week, 6 months), look-backs in the calendar, notifications or emails, "hide this
memory", random memories, look-backs on other pages, any cap on the number of cards.

Depends on:
- **026**: the "+N" link opens `/timeline?from=D&to=D`, which is the list because 026 keeps the calendar in the URL
  (`view=calendar`). If 026's O-5 ends up remembering the last view, this URL must still open the list.
- **028**: reuses `useToday` from this spec. Both add a user flag (`me` field, settings patch field, column); whichever
  lands first takes the next migration number.

## Flows

```
Ma opens ─► switch off? ─► yes ─► no section, no request
                └─ no ─► GET /lookbacks?date=today[&journal] ─► [loading > 200 ms] ─► heading + 2 placeholders
                                                     ├─► [] ─► no section (Ma as in 0.7.2)
                                                     ├─► cards ─► card ─► /entries/:id
                                                     │           └─► "+N további…" ─► /timeline?from=D&to=D (one chip)
                                                     └─► error ─► one quiet line + "Újra"

Ma left open ─► focus / tab visible / 60 s tick ─► today changed? ─► new date ─► today list + look-backs refetch
```

## Date rule

`lookbackDays(today, firstEntryDate)` in `packages/shared/src/lookbacks.ts` (new subpath `@nightjar/shared/lookbacks`),
pure, used by the server and the unit tests:

- `today` is the day Ma shows: `todayIn(me.timeZone, now)`, the user's saved time zone, never the device's.
- **1 month ago:** same day number in the previous month (January goes to December of the year before).
- **N years ago:** same month and day, N = 1, 2, … while `today.year - N >= firstEntryDate.year`.
- **Exact days:** a day that doesn't exist is skipped, no rounding to the month's end. So on 31 March there is no
  1-month card, and 29 February entries come back only on 29 February.
- Order: month first, then years, nearest first. No entries at all: an empty list.

| Today | First entry | Days asked (unit, count) |
|---|---|---|
| 2026-11-26 | 2024-03-01 | 2026-10-26 (month), 2025-11-26 (1), 2024-11-26 (2) |
| 2026-11-26 | 2026-02-10 | 2026-10-26 (month) |
| 2027-01-10 | 2025-06-01 | 2026-12-10 (month), 2026-01-10 (1), 2025-01-10 (2) |
| 2027-03-31 | 2026-01-01 | 2026-03-31 (1); no month (Feb 31) |
| 2027-03-29 | 2026-01-01 | 2026-03-29 (1); no month (2027-02-29) |
| 2028-03-29 | 2027-01-01 | 2028-02-29 (month), 2027-03-29 (1) |
| 2028-02-29 | 2023-05-01 | 2028-01-29 (month), 2024-02-29 (4); 2027, 2026, 2025, 2023 skipped |
| 2026-05-31 | 2025-01-01 | 2025-05-31 (1); no month (Apr 31) |

## Data

Migration (the next free number when it is built, 0022 today):

| Change | Notes |
|---|---|
| `users.lookbacks_enabled` boolean not null default `true` | existing users get `true` too |

- Drizzle schema and the better-auth `additionalFields` (`lookbacksEnabled`, `input: false`) get the column.
- No new index: the query asks for exact days with `entry_date = ANY(...)`, which `entries_user_date_idx` and
  `entries_user_journal_date_idx` serve.

## API

| Route | Answer |
|---|---|
| `GET /api/v1/lookbacks?date=YYYY-MM-DD[&journal=<id>]` (new) | `lookbacksResponse` for the caller. 401 without a session, 400 `invalid_request` for a missing or bad date (`entryDateSchema`) or other params, 404 `journal_not_found` for an unknown or someone else's journal |
| `GET /api/v1/me`, `PATCH /api/v1/me/settings` (changed) | `me` gains `lookbacks: boolean`; the patch takes `lookbacks: boolean` |

```ts
export const lookbackSchema = z.strictObject({
  unit: z.enum(['month', 'year']),
  count: z.number().int().min(1),   // 1 for the month card
  date: entryDateSchema,
  entry: timelineItemSchema,        // the first entry of that day: earliest created_at, then id
  more: z.number().int().min(0),    // the other entries of that day in the same scope
})
export const lookbacksResponseSchema = z.strictObject({ lookbacks: z.array(lookbackSchema) })
```

- The client sends `date` (the day Ma shows), so the look-backs and today's list always agree, and e2e tests can fix
  the clock in the browser. Any real calendar day is taken; it only ever reads the caller's own entries.
- Two queries: `min(entry_date)` for the user (and journal), then one select with `entry_date = ANY($days)`,
  `row_number()` and `count(*)` over `entry_date`, keeping row 1 per day. The card fields come from the timeline's
  item building (`recordingsOf`, `photosOf`, `buildExcerpt`, `badgeFor`, exported from `timeline-query.ts`), so a
  look-back item equals the same entry's timeline item.
- Rate limit: the global one. The route logs only its pattern, status and ids.

## Web behaviour

### Ma (`lbA`, `lbAall`, `lbOne`, `lbNone`)
- `lookbacksQuery(date, journal)` in `api.ts`, key `['timeline', 'lookbacks', date, journal ?? null]`, so every
  existing `['timeline']` invalidation (entry saved, edited, moved, deleted, journal change) refreshes it too. The
  live `recording.updated` event also invalidates `['timeline', 'lookbacks']`. Not fetched while `me.lookbacks` is false.
- `HomePage` renders `<Lookbacks>` (new, `components/lookbacks.tsx`) first in `section.today`: on the phone that is
  right after the buttons, on desktop the top of the today column. Its own `section` labelled by the `h2`
  "Ezen a napon".
- `LookbackCard`: an `article` with one link to `/entries/:id` holding
  1. the "when" line: history icon, distance ("Egy hónapja", "Egy éve", "Két éve", "{{count}} éve") and
     "· {{date}}" from a new `lookbackDate(day, language)` in `dates.ts` ("2026. okt. 26., hétfő" / "Mon, Oct 26,
     2026", the app's usual `en` order);
  2. the excerpt, at most 3 lines, with the `EntryCard` fallbacks (`entry.photosNoText`, `entry.noText`), and
     `CardPhotos` beside it;
  3. the meta line: mic or pen icon, time (`formatTime`, user's time zone) plus " · {{length}}" for voice, mood
     face and word, and `CardJournal` when the pill is on "Minden napló" with more than one journal. No star, no badge
     (as drawn).
- Under the link, when `more > 0`: a link styled as a text button, "+{{count}} további bejegyzés aznapról", to
  `/timeline?from=D&to=D`. The journal stays as on Ma (it is the saved current journal).
- Phone: one row, cards 82% wide, scroll snap, first card lined up with the page padding, the next one peeks. One
  card: full width. Desktop (≥ 900 px, `useMediaQuery` like Ma): cards stacked, full width of the column.
- Empty answer: nothing renders, not even the heading.

### Loading and error (`lbLoading`, `lbError`)
- Loading: `Skeleton` (200 ms rule, one hidden `common.loading`) holding the heading and two placeholder cards. The
  rest of Ma works meanwhile. An answer before 200 ms shows straight away (or nothing when empty).
- Error: one muted line, `role="status"`, alert icon, "Az emlékeket most nem sikerült betölteni." and a text button
  "Újra" that refetches. No heading, nothing red, no `role="alert"`. `journal_not_found` is handled like today's list
  (`useRefreshMeWhenJournalGone`).

### Filtered day (`lbMore`)
- `rangeLabel` shows one day once when `from === to`: the chip reads "2024. nov. 26.", not "2024. nov. 26. – 2024.
  nov. 26.". Everything else on Idővonal (count line, clear, chips) is the 0.6 filter as it is.

### Switch (`lbSetting`)
- Általános: after the first group, before "Segítség": `h2` "Ma oldal", a group with one `trow` like the transcription
  switch: "Visszatekintések", hint "Régi bejegyzések ugyanerről a napról: egy hónapja, egy éve, két éve…", and a
  `role="switch"` button. Saves through the existing `GeneralSettings` mutation (optimistic, rolls back with
  `settings.saveFailed`).

### Ma follows the date
- `useToday()` in `apps/web/src/today.ts`: `todayIn(me.timeZone, new Date())`, checked again on `visibilitychange`
  (visible), window `focus` and every 60 s while mounted; it re-renders only when the day changes.
- `HomePage` and `TodayDate` use it. A new day changes the keys of today's list and the look-backs, so both refetch;
  the greeting is computed on that render too. A change of the saved time zone works the same way.

## Acceptance criteria

Fixture `lbA` (today Thursday 2026-11-26 21:14, Europe/Budapest, user Dóra, journals Személyes and Álmok):

| Day | Time | Kind | Mood | Journal | Photos | Text starts |
|---|---|---|---|---|---|---|
| 2026-10-26 | 08:30 | written | 3 Rendben | Személyes | 2 | "Első nap az új irodában." |
| 2025-11-26 | 21:05 | voice 1:12 | 4 Jó | Személyes | 0 | "Megvettük a vonatjegyeket" |
| 2024-11-26 | 07:10 | written | none | Álmok | 0 | "Álmomban a nagyapám kertjében" |
| 2024-11-26 | 19:40 | voice 0:45 | 5 Nagyszerű | Személyes | 0 | "Leesett az első hó." |

Plus noise: Dóra's entries on 2026-10-25, 2025-11-27 and 2026-11-26 (today), another user's entry on 2025-11-26.

Dates and API
- **AC-1** Given `lookbackDays`, then each row of the Date rule table gives exactly those days, units and counts, in
  that order, and no first entry gives `[]`.
- **AC-2** Given the fixture, when Dóra calls `GET /api/v1/lookbacks?date=2026-11-26`, then the answer has exactly
  the `lookbacksResponse` keys with three items: month 2026-10-26 (`more` 0, `photoCount` 2), year 1 2025-11-26
  (`hasRecordings`, `totalDurationMs` 72,000), year 2 2024-11-26 with the 07:10 entry and `more` 1; each `entry` equals
  that entry's item from `GET /api/v1/entries?date=…`; nothing from the noise days or the other user. With
  `journal=<Személyes>` the year 2 item is the 19:40 entry with `more` 0.
- **AC-3** Given the API, then no session gives 401; no `date`, `2026-02-30` or `26-11-2026` give 400
  `invalid_request`; another user's or a made-up journal gives 404 `journal_not_found`; a user with no entries gets
  `{ "lookbacks": [] }`; a user whose first entry is 2026-02-10 gets only the month item.
- **AC-4** Given entries on 2024-02-29, 2027-02-28 and 2028-01-29 (real Postgres), when asked for `date=2028-02-29`,
  then the items are month 2028-01-29 and year 4 2024-02-29; given an entry on 2027-02-28, `date=2027-03-31` and
  `date=2027-03-29` have no month item; `date=2027-01-10` with an entry on 2026-12-10 gives that month item.
- **AC-5** Given a new user and a user from before the migration, then `GET /api/v1/me` has `lookbacks: true` for
  both and exactly the existing `me` keys plus `lookbacks`; `PATCH /api/v1/me/settings {"lookbacks": false}` answers
  and stores `false`, a new sign-in still reads `false`; `{"lookbacks": "no"}` gives 400 `invalid_request`.
- **AC-6** Given entries with marker text in bodies, transcripts and journal names, when the look-back route is
  called, then the marker appears nowhere in the captured logs, and the route's log line holds only the route
  pattern, status and ids.

Ma
- **AC-7** Given the fixture with the pill on Személyes (`lbA`, phone), then "Ezen a napon" sits after the upload
  button and before "Mai bejegyzések", with three cards in this order: "Egy hónapja · 2026. okt. 26., hétfő" (text,
  thumbnail "+1", "8:30 · Rendben"), "Egy éve · 2025. nov. 26., szerda" ("21:05 · 1:12 · Jó"), "Két éve · 2024. nov.
  26., kedd" (the 19:40 entry, "Nagyszerű", no "+1"); no journal lines; pressing a card opens that entry.
- **AC-8** Given "Minden napló" (`lbAall`), then each card shows its journal, the "Két éve" card shows the 07:10
  Álmok entry with no mood and "+1 további bejegyzés aznapról"; pressing it opens Idővonal list at
  `/timeline?from=2024-11-26&to=2024-11-26` with one date chip "2024. nov. 26.", "2 bejegyzés", and the 19:40 and
  07:10 entries (`lbMore`).
- **AC-9** Given only the month look-back (`lbOne`), then one card fills the row's width and the row doesn't
  scroll; given no look-backs (`lbNone`), then Ma has no "Ezen a napon" heading, section or placeholder.
- **AC-10** Given the look-back request held back, then nothing shows for the first 200 ms, then the heading, two
  placeholder cards and one hidden "Betöltés…"; the record button and today's list work meanwhile; an empty answer
  after that removes the section. Given the request failing, then one `status` line "Az emlékeket most nem sikerült
  betölteni." with "Újra" and no heading or `alert`; "Újra" with the request now working shows the cards.
- **AC-11** Given Settings › Általános (`lbSetting`), then "Ma oldal" shows after the first group with the
  "Visszatekintések" switch on and its hint; switching it off sends `PATCH {"lookbacks": false}`, and Ma then shows
  no section and makes no request to `/api/v1/lookbacks`; switching it on brings the cards back; a failing save puts
  the switch back and shows `settings.saveFailed`.
- **AC-12** Given `en` (`lbEn`), then "On this day", "A month ago · Mon, Oct 26, 2026", "A year ago", "Two years ago",
  "+1 more from that day", the error line "Couldn't load your memories right now." with "Retry", and the switch
  "Today page" / "Look-backs" with its hint; given a 3-year look-back, "3 éve" / "3 years ago".

Date changes
- **AC-13** Given saved time zone Europe/Budapest, the device in America/New_York and the clock at
  2026-11-26T23:30:00Z (00:30 on the 27th in Budapest), when Ma opens, then it asks for `date=2026-11-27` and shows a
  2025-11-27 entry as "Egy éve", not the 2025-11-26 one.
- **AC-14** Given Ma open at 23:58 Budapest on 26 November with the `lbA` cards, when the clock runs past midnight,
  then within 60 s and without a reload the date line reads péntek, november 27., the "Egy éve" card is the
  2025-11-27 entry, and today's list shows "Ma még nincs bejegyzés."; given the tab hidden over midnight, when it is
  shown again, then the new day shows at once.
- **AC-15** Given Ma with the `lbA` cards, when the 2025-11-26 entry is deleted from its page and the user goes back
  to Ma, then the "Egy éve" card is gone without a reload.

Quality
- **AC-16** Given the screens `lbA`, `lbAall`, `lbMore`, `lbOne`, `lbLoading`, `lbError`, `lbSetting` and `lbEn` at
  390 and 1280, light and dark, then axe reports no violations and `expectLayout` passes; at 390 the row scrolls
  sideways inside itself (the page doesn't), the first card's left edge lines up with the greeting's, and the
  second card shows in part; at 1280 the cards are stacked above "Mai bejegyzések" in the today column; "+1…" and
  "Újra" are at least 44 px tall; Tab reaches the cards in order.
- **AC-17** Given the perf suite's seeded dataset (spec 023, two years of entries), then the server's p95 over 50
  requests of `GET /api/v1/lookbacks?date=2026-12-05` is at most 100 ms (enforced locally, reported in CI, D-113).

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes |
|---|---|---|---|---|---|
| AC-1 | `lookbackDays` table | | | | shared package |
| AC-2 | | | fixture, both scopes, item equals timeline item | | seed through the DB for exact times and durations |
| AC-3 | | | table-driven errors, empty, first year | | |
| AC-4 | | | leap day, month ends, year wrap | | |
| AC-5 | | | `me` keys, patch, sign-in again, bad value | | migration on a 0.7.4 schema; CI upgrade test |
| AC-6 | | | marker through the route | | spec 007 log capture helper |
| AC-7 | `lookbackDate` hu / en | cards, order, meta, link (`stubApi`) | | written entries on three dates, pill on one journal | fixed clock, `timezoneId: 'Europe/Budapest'` |
| AC-8 | `rangeLabel` with from = to | journal lines, "+1" target | | "+1" opens the filtered list | |
| AC-9 | | one card, none | | | |
| AC-10 | | delayed request, failure then retry | | | fake timers; `apiError` |
| AC-11 | | switch, no request when off, rollback | | switch off in Settings, Ma has no section | `stubApi` counts calls |
| AC-12 | | `en` texts, 3 years | | | |
| AC-13 | | | | device and saved time zones differ | `page.clock.setFixedTime` |
| AC-14 | `useToday` (tick, focus, visibility) | | | clock runs over midnight | `page.clock.install` + `runFor` |
| AC-15 | | | | delete, back to Ma | |
| AC-16 | | | | axe + `expectLayout` per screen | side-by-side review page (D-39) against mockup 020 |
| AC-17 | | | | perf suite (`pnpm test:perf`) | not in `pnpm verify` (D-113) |

Also covered: every new key in `hu` and `en` (i18n completeness test), a photo-only entry on a card
(`entry.photosNoText`), a voice entry with no transcript yet (`entry.noText`). Existing tests that check the exact
`me` keys, and the Ma tests in `home.test.tsx` (they get a look-backs stub), are updated.

## i18n

| Key | hu | en |
|---|---|---|
| `lookbacks.title` | Ezen a napon | On this day |
| `lookbacks.monthAgo` | Egy hónapja | A month ago |
| `lookbacks.yearAgo` | Egy éve | A year ago |
| `lookbacks.twoYearsAgo` | Két éve | Two years ago |
| `lookbacks.yearsAgo` | {{count}} éve | {{count}} years ago |
| `lookbacks.more` | +{{count}} további bejegyzés aznapról | +{{count}} more from that day |
| `lookbacks.error` | Az emlékeket most nem sikerült betölteni. | Couldn't load your memories right now. |
| `lookbacks.retry` | Újra | Retry |
| `settings.homePage` | Ma oldal | Today page |
| `settings.lookbacks` | Visszatekintések | Look-backs |
| `settings.lookbacksHint` | Régi bejegyzések ugyanerről a napról: egy hónapja, egy éve, két éve… | Old entries from this same day: a month ago, a year ago, two years ago… |

`yearsAgo` is used from 3 years on. The date on the card is `Intl`, not a key.

## Accessibility
- `section` labelled by the `h2`; each card an `article` with one link (its name is the when line, the text and the
  meta) and, when there is more, one separate link. Icons `aria-hidden`; the thumbnail keeps `photos.cardLabel`.
- The phone row is a scroll container of links, so it is reachable by Tab. The error line is `role="status"`.
- Mood is never colour alone: face plus word, as on timeline cards.

## Privacy & data
- New: one boolean per user. Nothing is copied or stored for look-backs.
- The route reads only the caller's own entries; another user's journal id is a 404.
- Logs: route pattern, status, ids. Never text, excerpts or journal names. Nothing leaves the server.

## Open questions
- **O-45 Days the calendar skips.** With exact days, entries from 29 to 31 January never get a 1-month card in a
  non-leap year (there is no 29 to 31 February to show them on), and 29 February entries come back only every four
  years. A: exact days, skip (the round 1 call, as specced). B: on the last day of a short month, also show the days
  it skips (28 February shows 28 to 31 January, and in a non-leap year 29 February of earlier years). **Recommend A**:
  it is the drawn "exact days", one day per card, and the loss is small.

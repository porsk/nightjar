# 017 Filters

Status: approved
Milestone: 0.6

## Why
With journals, moods and favourites in place, the owner wants to narrow the timeline and search to what they are
looking for: a time span, a mood, favourites, voice entries (S-5 without tags, D-71).

## Scope
In (mockup: `design/alkony/016-filters.html`, screens `fsheet`, `fcustom`, `factive`, `fmood`, `fempty`, `ffavempty`,
`fsearch`, `fsearchempty`, `fsheeten`; screenshots in `design/alkony/screenshots/016/`):
- **Where:** Idővonal and Keresés. The journal comes from the pill (spec 015); everything else is in the filter sheet,
  opened by "Szűrés" next to the pill (phone: bottom sheet; desktop: popover under the button). Ma has no filters.
- **Időszak** (date), on the entry date (the day the entry is about) in the user's time zone: presets "Bármikor"
  (none), "Ez a hét" (Monday to Sunday), "Ez a hónap", "Ez az év", plus "Ettől" / "Eddig" fields that open the
  existing date dialog. A preset fills the fields; picking a date in a field makes it an own range and unselects the
  preset. Either side may be empty (D-82).
- **Hangulat:** the five faces as checkboxes, "Egy vagy több hangulat."; an entry matches any checked face (D-71).
  Entries without a mood never match a mood filter.
- **Csak a kedvencek** (spec 016) and **Csak hangfelvétellel** (the entry has at least one recording, in any state,
  D-71) as switches.
- Filters of different kinds all narrow the list (AND); the journal pill narrows too.
- **Sheet buttons:** "{{count}} bejegyzés mutatása" applies and closes, with a live count; "Szűrők törlése" clears all
  and applies. Close (×) or Esc drops unapplied changes.
- **Active filters** (`factive`, `fmood`): a row of chips under the tools, one per kind: "Ez a hét" or "nov. 1. – nov.
  15.", "Hangulat: Jó, Nagyszerű" with the faces, "Kedvencek", "Hangfelvétellel", each with ×, then "Összes törlése".
  "Szűrés" shows a badge with the number of active kinds. A status line "{{count}} bejegyzés" above the list.
- **Empty results:** "Nincs ilyen bejegyzés" with "Szűrők törlése" (`fempty`); favourites alone: "Még nincs
  kedvenced" (`ffavempty`); search: "Nincs találat ezekkel a szűrőkkel" with the count without filters across all
  journals and "Keresés szűrők nélkül" (`fsearchempty`, D-86).
- **Search** (`fsearch`): the same pill, button, sheet and chips under the search box; the filters combine with the
  words. The search words stay out of the URL as today (spec 005).
- **State:** the applied filters live in the page URL, so reload, Back and Forward keep them; the tab bar opens the page
  without filters (D-81).
- API: filter parameters on `GET /api/v1/entries` and in the `POST /api/v1/search` body, and a `total` for filtered
  timeline pages.

Out (not now): tag filters (D-71), "has photos" (with photos in 0.7), filters on Ma, saved filters, sorting, a
calendar view (0.8), filtering by several journals at once, filter by time of day or length.

## Flows

```
Idővonal / Keresés
  [Minden napló ▾] [⚙ Szűrés 2]
  chips: [📅 Ez a hét ×] [🎤 Hangfelvétellel ×]  Összes törlése
  "4 bejegyzés"

Szűrés ──► sheet
  Időszak  (Bármikor) (Ez a hét) (Ez a hónap) (Ez az év)   [Ettől] – [Eddig] ──► date dialog
  Hangulat [x][ ][ ][x][x]
  Csak a kedvencek [ ]   Csak hangfelvétellel [x]
  [4 bejegyzés mutatása] ──► URL updated, list reloads, sheet closes
  [Szűrők törlése]       ──► everything cleared and applied
  × / Esc                ──► closed, nothing changes
```

## Server behaviour

- Shared `entryFiltersSchema` (`packages/shared`):
  `from` and `to` as `entryDateSchema` (optional; `from` after `to` answers 400 `invalid_range`), `mood` a set of
  1..5 (1 to 5 items), `favourite` true, `audio` true. One server helper turns it into SQL conditions for both routes:
  - `from` / `to`: `entry_date >= from`, `entry_date <= to` (inclusive, plain dates, so the time zone only matters
    for the presets on the client).
  - `mood`: `mood = ANY(...)`.
  - `favourite`: `is_favourite`.
  - `audio`: `EXISTS (SELECT 1 FROM recordings WHERE recordings.entry_id = entries.id AND recordings.user_id = entries.user_id)`.
  - `journal` (spec 015): `journal_id = ...`.
- **Timeline:** `GET /api/v1/entries` takes `from`, `to`, `mood` (`4,5`), `favourite=1`, `audio=1` next to `journal`,
  `before`, `limit` (and `date`). Bad values answer 400 `invalid_request` (`invalid_range` for the order). The keyset
  cursor and the order stay as spec 004; a page asks for `limit + 1` rows as today. When any filter other than
  `journal` is given, the page also has `total`: the number of matching entries (one `count(*)` with the same
  conditions); otherwise `total` is `null` and no count runs (D-83). `timelinePageSchema` gets
  `total: number | null`.
- **Search:** the body becomes `{ q, journalId?, from?, to?, mood?: number[], favourite?: true, audio?: true }`
  (strict). The conditions join the `hits` part, so `total` and the 50 results are both filtered. Words are still
  needed (spec 005).
- **Indexes:** `entries_user_date_idx` (spec 004) serves the date range; `entries_user_journal_date_idx` (spec 015)
  a journal; `entries_user_favourite_idx` (spec 016) favourites; `recordings_entry_idx` the audio check. Mood is a
  cheap row filter on top. No new migration.
- **Logs:** request logs keep only the route pattern (spec 007), so filter values never reach the logs.

## Web behaviour

- `useFilters()` reads and writes the URL search params of `/timeline` and `/search`:
  `when=week|month|year` for a preset (recomputed on every visit, so "Ez a hét" stays this week, D-81) or
  `from=YYYY-MM-DD` / `to=YYYY-MM-DD` for an own range, `mood=4,5`, `fav=1`, `audio=1`. Unknown or broken values are
  dropped. The tab bar links and the sidebar have no params.
- **Presets** use `todayIn(me.timeZone)`: week = that day's Monday to Sunday, month = first to last day of that month,
  year = 1 January to 31 December. They are sent to the API as `from` / `to`.
- **Sheet:** the existing `Dialog` (phone sheet) or a popover anchored to "Szűrés" (desktop), heading "Szűrés" with ×.
  - Időszak: hint "A bejegyzés napja szerint.", presets as a `radiogroup` of chips (checked one with a check icon),
    then two field buttons "Ettől" and "Eddig" (`aria-label` "Ettől: 2026. 11. 23." or "Ettől: nincs megadva") that
    open `DateDialog` (no days after today). A picked `from` after `to` swaps the two.
  - Hangulat: a `group` of five `checkbox` buttons (`MoodFace` + word), checked ones get a ring and a check badge.
  - Two switches (`role="switch"`) with star and mic icons.
  - The main button shows "{{count}} bejegyzés mutatása" from a live count: 300 ms after the last change it asks the
    timeline with `limit=1` (or the search route) and reads `total`; while it loads it keeps the last number; before
    the first number it says "Bejegyzések mutatása".
- **Chips row** (`role="group"`, label "Aktív szűrők"): chip texts as in Scope; dates as `hu` "nov. 1. – nov. 15."
  (`en` "Nov 1 – Nov 15"), with the year when it is not the current one, "nov. 1. –" or "– nov. 15." when one side
  is open. × is a button "Szűrő eltávolítása: {{label}}". The "Szűrés" badge has hidden text ", aktív szűrők:".
- **List:** filtered pages use the same infinite scroll; the query key includes the journal and filters. The count
  line is `role="status"`.
- **Empty states:** as Scope. "Szűrők törlése" clears the URL params. In search, when the filtered search is empty the
  page also asks once without filters and journal; if that finds something it shows "Szűrők nélkül, minden naplóban
  {{count}} találat van." and "Keresés szűrők nélkül", which clears the filters and sets the pill to "Minden napló";
  if that is empty too, the spec 005 "Nincs találat" state shows.

## Acceptance criteria

API
- **AC-1** Given entries on 2026-11-20, 11-23, 11-26 and 11-30, when the timeline is asked with `from=2026-11-23&to=2026-11-29`, then only the 11-23 and 11-26 entries come back (both ends inclusive) and `total` is 2; `from` alone and `to` alone work as open ranges; `from` after `to` answers 400 `invalid_range`.
- **AC-2** Given entries with moods 1, 4, 5 and none, when asked with `mood=4,5`, then only the 4 and 5 entries come back; `mood=0`, `6`, `a` or empty answer 400.
- **AC-3** Given favourites and entries with recordings (one `failed`, one `pending`, one `done`) and typed-only entries, then `favourite=1` returns only favourites and `audio=1` only entries with at least one recording, whatever its state.
- **AC-4** Given filters of several kinds together with `journal`, then only entries matching all of them come back; without any filter other than `journal`, `total` is `null`.
- **AC-5** Given 70 matching entries among 200, when the client pages with a filter, then it gets 30, 30 and 10 items with no duplicates or gaps, `total` 70 on every page, and `nextCursor` `null` at the end.
- **AC-6** Given `POST /api/v1/search` with words plus `journalId`, `from`, `to`, `mood`, `favourite` and `audio`, then results and `total` honour every filter; unknown keys answer 400.
- **AC-7** Given another user's entries that would match, then no filter, count or search ever returns or counts them.
- **AC-8** Given 20,000 entries for one user and 20,000 for another, after `ANALYZE`, then the query plans for a filtered timeline page with a journal, with favourites, and with a date range use an index on `entries` and no sequential scan of `entries`.

Presets and time zone
- **AC-9** Given the time zone Europe/Budapest and the instant 2026-11-29 23:30 UTC (already Monday 11-30, 00:30, in Budapest), then "Ez a hét" is 2026-11-30 to 2026-12-06, "Ez a hónap" 2026-11-01 to 2026-11-30, "Ez az év" 2026-01-01 to 2026-12-31; at 2026-11-29 12:00 UTC "Ez a hét" is 2026-11-23 to 2026-11-29.

Sheet
- **AC-10** Given Idővonal, when the user taps "Szűrés", then the sheet (phone) or popover (desktop) shows Időszak with the four presets and the two date fields, Hangulat with five faces, and the two switches, with nothing selected except "Bármikor".
- **AC-11** Given the sheet, when the user picks "Ez a hét", then the fields show its Monday and Sunday; when they then pick a date in "Ettől", the preset unselects and the range is own; a "Ettől" after "Eddig" swaps them; "Bármikor" empties both.
- **AC-12** Given changes in the sheet, then within a moment the main button shows the matching count ("4 bejegyzés mutatása"); pressing it closes the sheet, updates the URL and the list; × or Esc closes without changing the list or URL.
- **AC-13** Given the mood checkboxes, then they are a group named "Hangulat", each a checkbox named by its word, Space toggles, and two can be checked at once.

Active filters and results
- **AC-14** Given filters "Ez a hét" and "Csak hangfelvétellel", then the chips row shows "Ez a hét" and "Hangfelvétellel" chips and "Összes törlése", the button shows the badge 2, and the status line says "4 bejegyzés"; given mood 4 and 5, the chip says "Hangulat: Jó, Nagyszerű"; given an own range in the current year, "nov. 1. – nov. 15.".
- **AC-15** Given active chips, when the user presses a chip's ×, then only that filter goes and the list and count update; "Összes törlése" removes them all and the chips row and status line disappear.
- **AC-16** Given filters that match nothing, then "Nincs ilyen bejegyzés" with its text and "Szűrők törlése" shows; pressing it shows the full timeline; given only "Csak a kedvencek" and no favourites in scope, then "Még nincs kedvenced" with its text shows instead.
- **AC-17** Given more than 30 matching entries, when the user scrolls to the end, then the next filtered page loads and no unfiltered entry appears.
- **AC-18** Given applied filters, when the user reloads or goes Back and Forward, then the same filters and results show; a URL with `when=week` saved last week shows this week's range; the Idővonal tab link opens the timeline without filters.
- **AC-19** Given the pill on Álmok and a mood filter, then only Álmok's entries with that mood show.

Search
- **AC-20** Given Keresés with the words "költözés" and "Csak hangfelvétellel", then the chip shows under the search box, the results are only matching entries with recordings, the count says "2 találat", and the URL holds the filter but not the words.
- **AC-21** Given a search whose filters and journal leave nothing but which finds 3 entries without them, then "Nincs találat ezekkel a szűrőkkel" and "Szűrők nélkül, minden naplóban 3 találat van." show; "Keresés szűrők nélkül" clears the filters, sets the pill to "Minden napló" and shows the 3 results.

Look and access
- **AC-22** Given the screens `fsheet`, `fcustom`, `factive`, `fmood`, `fempty`, `ffavempty`, `fsearch`, `fsearchempty` in `hu` and `en` (`fsheeten`), at 390 and 1280, light and dark, then axe reports no violations and the layout checks pass ("Nagyszerű" fits in its checkbox at 390).

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | `entryFiltersSchema` range rule | | inclusive ends, open ranges, 400 | | |
| AC-2 | mood param parsing | | mood sets, 400 cases | | |
| AC-3 | | | favourite, audio over all recording states | | recordings seeded in each state |
| AC-4 | | | combined filters, `total` null without | | |
| AC-5 | | | paging 70 of 200 with cursor | | |
| AC-6 | | | search with every filter, strict body | | |
| AC-7 | | | two users, counts and search | | |
| AC-8 | | | `EXPLAIN` plans after `ANALYZE` | | 40,000 rows inserted with `generate_series` |
| AC-9 | preset ranges with fixed clock and time zones | | | | Europe/Budapest, America/New_York, UTC |
| AC-10 | | sheet sections, defaults | | open the sheet at 390 and 1280 | parallel-safe (`createAccount`) |
| AC-11 | | preset / own range / swap / clear | | | `DateDialog` |
| AC-12 | | debounced count, apply, discard | | apply "Ez a hét" + audio → list and URL | parallel-safe; seeded entries of the test's own user |
| AC-13 | | roles, names, keyboard | | | |
| AC-14 | chip label formatter (hu, en, year, open sides) | chips, badge, status line | | | |
| AC-15 | | remove one, clear all | | remove one chip → list widens | |
| AC-16 | | both empty states | | filters with no match → clear | |
| AC-17 | | | | 40 seeded matches, scroll loads the second page | `seedTimelineEntry` |
| AC-18 | URL ↔ filters round trip | | | reload and Back keep filters; tab link clears | |
| AC-19 | | | | pill Álmok + mood → only Álmok | spec 015 journals |
| AC-20 | | words not in URL | | search + audio filter | |
| AC-21 | | fallback count and button | | | |
| AC-22 | | | | axe + `expectLayout` per state | parallel-safe |

Also covered: both languages for every string, a failed count request keeps the last number and applying still works,
mood faces keep their words in the chips for screen readers.

## i18n
New keys, in both `hu` and `en`.

| Key | hu | en |
|---|---|---|
| `filters.open` | Szűrés | Filter |
| `filters.activeCount` | , aktív szűrők: {{count}} | , active filters: {{count}} |
| `filters.close` | Bezárás | Close |
| `filters.date` / `.dateHint` | Időszak / A bejegyzés napja szerint. | Date / By the day the entry is about. |
| `filters.presets.any` / `.week` / `.month` / `.year` | Bármikor / Ez a hét / Ez a hónap / Ez az év | Any time / This week / This month / This year |
| `filters.from` / `.to` / `.notSet` | Ettől / Eddig / nincs megadva | From / To / not set |
| `filters.mood` / `.moodHint` | Hangulat / Egy vagy több hangulat. | Mood / One or more moods. |
| `filters.favourites` | Csak a kedvencek | Favourites only |
| `filters.audio` | Csak hangfelvétellel | Only with a recording |
| `filters.show` | {{count}} bejegyzés mutatása | Show {{count}} entry / Show {{count}} entries (`_one` / `_other`) |
| `filters.showLoading` | Bejegyzések mutatása | Show entries |
| `filters.clear` | Szűrők törlése | Clear filters |
| `filters.active` | Aktív szűrők | Active filters |
| `filters.remove` | Szűrő eltávolítása: {{label}} | Remove filter: {{label}} |
| `filters.clearAll` | Összes törlése | Clear all |
| `filters.chips.mood` | Hangulat: {{moods}} | Mood: {{moods}} |
| `filters.chips.favourites` / `.audio` | Kedvencek / Hangfelvétellel | Favourites / With a recording |
| `filters.count` | {{count}} bejegyzés | {{count}} entry / {{count}} entries (`_one` / `_other`) |
| `filters.empty.title` / `.text` | Nincs ilyen bejegyzés / Ezekkel a szűrőkkel egy bejegyzés sem egyezik. Próbálj kevesebb szűrőt. | No such entries / No entry matches these filters. Try fewer filters. |
| `filters.noFavourites.title` / `.text` | Még nincs kedvenced / Egy bejegyzés tetején a csillaggal jelölheted meg, amit később gyorsan meg akarsz találni. | No favourites yet / Use the star at the top of an entry to mark what you want to find quickly later. |
| `filters.search.emptyTitle` / `.emptyText` / `.withoutFilters` | Nincs találat ezekkel a szűrőkkel / Szűrők nélkül, minden naplóban {{count}} találat van. / Keresés szűrők nélkül | No results with these filters / Without filters, across all journals, there are {{count}} results. / Search without filters |

## Privacy & data
- Nothing new is stored on the server. Applied filters live in the page URL of the user's browser.
- Filter values never reach the logs (route patterns only). Search words stay in the request body.
- Every condition runs inside the user's own scope; counts never include other users' entries.

## Open questions
None. The owner approved the mockups on 2026-11-29 (D-71); smaller calls are D-81 to D-83 and D-86.

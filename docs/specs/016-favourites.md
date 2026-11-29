# 016 Favourites

Status: approved
Milestone: 0.6

## Why
The owner wants to mark the entries worth coming back to and find them again quickly (S-7). The star shows on cards
only for favourites, so the list stays calm (D-71).

## Scope
In (mockups: `design/alkony/015-journals.html`, screens `eA`, `eplain`, `fAtimeline`, `jAtimeline`, and
`design/alkony/016-filters.html`, screen `ffavempty`; screenshots in `design/alkony/screenshots/015/` and `016/`):
- **Star on the entry page:** the first button of the top bar (before edit, delete and "…", spec 015). A toggle:
  outline star when not a favourite, filled amber star when it is. One tap stars or unstars at once.
- **Star on cards:** timeline cards, Ma cards, desktop list rows and search hits show a small filled star in the top
  right corner only when the entry is a favourite, with hidden text "Kedvenc". No star otherwise, and the card star
  is not a button.
- **The favourites filter** and its empty state are spec 017 (`ffavempty`).
- Favourites are per entry, so they are private like the entry (D-69).
- API: `isFavourite` on entries (read, update) and on timeline items and search results.

Out (not now): starring from a card, a separate favourites page or tab, favourite journals, counts of favourites,
sorting by favourite.

## Flows

```
Entry page  [☆] ──tap──► PATCH { isFavourite: true } ──► [★] filled, cards show ★
            [★] ──tap──► PATCH { isFavourite: false } ──► [☆], cards lose ★
```

## Server behaviour

- Migration `0015_entry_favourite`: `entries.is_favourite boolean NOT NULL DEFAULT false`, and a partial index for the
  favourites filter (spec 017): `CREATE INDEX entries_user_favourite_idx ON entries (user_id, entry_date DESC,
  created_at DESC, id) WHERE is_favourite`. Existing entries become not favourite.
- Shared schemas: `updateEntrySchema` accepts `isFavourite: z.boolean()`; `createEntrySchema` does not (a new entry
  is never a favourite); `entryResponseSchema`, `timelineItemSchema` and the search result get `isFavourite`.
- `PATCH /api/v1/entries/:id` with only `isFavourite` is valid. Ownership and 404 rules as spec 002 (admins too).
  Changing it does not change the entry date, text, mood, journal or search text (D-85).

## Web behaviour

- Star button: `icbtn star`, `aria-pressed` true / false, accessible name "Kedvenc" in both states, icon outline or
  filled (shape, not only colour). It updates at once (optimistic) and rolls back with `error.generic` when the save
  fails. The entry, timeline, day and search queries are updated or invalidated so cards follow without a reload.
- Card star: inside the meta row's corner, `aria-hidden` icon plus a visually hidden "Kedvenc"; the meta row keeps
  room for it so text never runs under it.
- Desktop list rows in the entry split view get the same star.

## Acceptance criteria

- **AC-1** Given an entry, when `PATCH /api/v1/entries/:id` sends `isFavourite: true`, then it is stored and returned by the entry, timeline and search routes; `false` clears it; `"yes"` or `1` answer 400 and change nothing; another user's entry answers 404, also for an admin.
- **AC-2** Given `POST /api/v1/entries` with `isFavourite`, then 400 `invalid_request`; a new entry is not a favourite; after the migration every existing entry is not a favourite.
- **AC-3** Given a favourite change, then the entry's `entry_date`, `body_md`, `mood`, `journal_id` and `search_text` are unchanged.
- **AC-4** Given an entry that is not a favourite, then the entry page shows an outline star button named "Kedvenc" with `aria-pressed="false"`; when the user taps it, then it turns filled with `aria-pressed="true"` and the entry is a favourite after a reload; tapping again undoes it.
- **AC-5** Given a failed save (server error), when the user taps the star, then it returns to its previous state and the error line shows.
- **AC-6** Given timeline entries of which two are favourites, then only those two cards (and desktop rows, Ma cards and search hits) show the filled star with the hidden text "Kedvenc", and the others show no star and no button.
- **AC-7** Given the user stars an entry on the entry page, when they go back to the timeline, then its card shows the star without a reload.
- **AC-8** Given the screens `eA`, `eplain`, `fAtimeline` in `hu` and `en`, at 390 and 1280, light and dark, then axe reports no violations, the layout checks pass, and the star has at least 3:1 contrast against its surface.

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | schema | | PATCH true / false / bad values, other user 404 as admin | | |
| AC-2 | schema | | POST 400, default false, migration default | | upgrade test DB from 0.5.0 |
| AC-3 | | | other columns unchanged | | |
| AC-4 | | star states, `aria-pressed`, name | | star → reload → still starred → unstar | parallel-safe (`createAccount`) |
| AC-5 | | rollback on a mocked 500 | | | |
| AC-6 | | `EntryCard` with and without, hidden text | timeline and search carry `isFavourite` | | |
| AC-7 | | | | star → back → card star | parallel-safe |
| AC-8 | contrast of the star token against `--surface` per theme | | | axe + `expectLayout` per state | |

Also covered: both languages, the star on a long entry title row does not overlap text at 390.

## i18n
New keys, in both `hu` and `en`.

| Key | hu | en |
|---|---|---|
| `favourite.label` | Kedvenc | Favourite |

## Privacy & data
- Stored: one boolean on the user's own entry. Deleted with the entry, its journal (spec 015) and the user (spec 012).
- Never logged, never sent anywhere.

## Open questions
None. The owner approved the mockups on 2026-11-29 (D-71).

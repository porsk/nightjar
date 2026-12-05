# 022 Polish

Status: approved
Milestone: 0.7.2

## Why
The owner went through the real app on his Android phone and on desktop (D-111): a portrait photo runs off the
screen in the desktop viewer, the phone tab bar floats above the bottom edge and flashes a blue box on tap, the
record button touches the greeting, the greeting asks in the past tense, the brand row eats room on every phone
page, and screens sit blank while their data loads.

## Scope
In (mockup `design/alkony/025-polish.html`, screens `tabsFix`, `pressA`, `maFix`, `maMorning`, `maDay`, `maEn`,
`idoFix`, `keresFix`, `beallFix`, `entryTop`, `writerTop`, `viewerFix`, `skMa`, `skIdo`, `skEntry`, `skSearch`,
`skSearchMore`, `spin`, `skStart`; owner answers D-112, designer calls approved with them):
- **Photo viewer:** a portrait photo fits inside the screen on desktop, under the top bar.
- **Tab bar (phone):** sits on the bottom edge (safe-area aware, no fixed padding), each tab fills its cell, a soft
  amber pressed state, and no browser tap highlight anywhere.
- **Ma spacing (phone):** more room around the record button.
- **Greeting:** the question follows the time of day.
- **Brand row:** only on Ma on the phone.
- **Loading indicators:** skeletons for Ma, Idővonal, the entry page, the writer of an existing entry, search and
  the Settings lists; an inline spinner on action buttons; a quiet start screen. All of them only after a delay.

Out (not now): pressed styles for anything but the tabs (record button and cards keep their look), a minimum time
on screen for skeletons, new loading looks for "load more" at the end of the timeline (it keeps today's bars),
anything that makes data arrive faster (spec 023), desktop layout changes beyond the viewer.

## Flows

```
Any screen with data
  request starts ──► 0-200 ms: nothing new (old content or empty space)
                 └─► after 200 ms, still waiting: skeleton (aria-busy, one hidden "Betöltés…")
  data arrives ──► content replaces the skeleton at once

Action button (save, delete, create…)
  press ──► disabled at once ──► after 200 ms: spinner + "Mentés…" ──► answer ──► normal / dialog closes

App start (cold)
  /me pending ──► 0-300 ms: background only ──► after 300 ms: bird + "Nightjar" fade in ──► app
```

## Data
None. No server change in this spec.

## Web behaviour

### Photo viewer (`viewerFix`)
- `.pv-stage` (`apps/web/src/photos.css`) gets a sized grid: one row and one column of `minmax(0, 1fr)`, so the
  image's `max-height: 100%` measures against the stage. The image keeps `object-fit: contain`, centred.
- A 1920 × 2560 photo at 1280 × 800 renders about 518 × 690 (today 1280 × 1707). Phone looks as it does today.

### Tab bar (`tabsFix`, `pressA`)
- `index.html` viewport meta adds `viewport-fit=cover`.
- The bar has no fixed height: padding `4px 6px max(6px, env(safe-area-inset-bottom))`, a 1 px top line. Its
  background runs to the bottom edge (under Android's gesture bar and the iPhone home bar).
- `--tabs-h` (used by page bottom padding and the glow of spec 020) becomes `calc(64px + env(safe-area-inset-bottom))`.
- Pages get `env(safe-area-inset-top)` on top and `env(safe-area-inset-left / right)` on the sides, so nothing sits
  under an iPhone notch now that the page covers the whole screen. Focused screens (entry, writer, recorder,
  upload) and bare pages (setup, login, intro) get the same top inset.
- Each tab link fills its cell: equal width (`flex: 1`), at least 56 px tall, 16 px corner radius. The whole cell
  is the tap target.
- **Pressed (option A):** while pressed (`:active`), the cell fills with the accent at 18 % over transparent, the
  label turns to the text colour and the icon scales to 0.92. The fill comes in at once and fades out over 150 ms
  on release. With `prefers-reduced-motion: reduce` the icon doesn't scale and there is no fade.
- `-webkit-tap-highlight-color: transparent` on `html`, so no element anywhere flashes the browser's blue box.
  Focus rings stay as they are.

### Ma spacing (`maFix`), phone only
| Gap | Today | New |
|---|---|---|
| Greeting to record button | 22 px (the 26 px ring overlaps the text) | 46 px (20 px clear of the ring) |
| Record button to its label | 34 px | 40 px |
| Label to "Inkább írok" | 20 px | 34 px |
| "Hangfájl feltöltése" to "Mai bejegyzések" | as today | 28 px |

Desktop Ma doesn't change (it already has 48 px above the button). The greeting keeps its `12ch` width.

### Greeting (`maFix`, `maMorning`, `maDay`, `maEn`)
- The periods stay as `greetingPeriod` has them, in the user's time zone: morning 5:00 to 9:59, afternoon 10:00 to
  17:59, evening 18:00 to 4:59.
- Only the question changes (see i18n). The greeting is worked out when Ma renders, as today.

### Brand row only on Ma (`idoFix`, `keresFix`, `beallFix`)
- On the phone the shell renders the page-head row (bird + "Nightjar", and the weekday or the journal pill) only on
  Ma (`/`). Idővonal, Keresés and every Beállítások tab start with their `h1`, 18 px below the top safe area.
- The entry page, writer, recorder and upload already have no brand row: no change. Desktop doesn't change (the
  brand is in the sidebar).
- Where the journal pill sits on Idővonal and Keresés (next to "Szűrés") doesn't change.

### Loading indicators
Shared rules:
- **Delay:** a placeholder shows only when the data is still missing 200 ms after the screen (or that part of it)
  needed it. No minimum time on screen: when the data arrives at 210 ms, the skeleton goes at 210 ms.
- **Skeleton look:** bars in the card colours (`--surface2` with a lighter band), 7 px radius, shaped like what
  will come (day line, card, row, text lines, player). A slow shimmer (2.4 s, ease-in-out, infinite); none with
  reduced motion.
- **Access:** the busy region has `aria-busy="true"` and holds one visually hidden `role="status"` with
  "Betöltés…", so a screen reader says it once. Every bar is `aria-hidden`.
- **One shared component** for skeleton blocks and one for the delay, so every screen behaves the same.

Per screen:

| Screen | Shows at once | Skeleton after 200 ms |
|---|---|---|
| Ma (`skMa`) | the whole hero: greeting, record button, "Inkább írok", upload, the "Mai bejegyzések" heading | today's list: 2 skeleton cards on the phone, 3 on desktop |
| Idővonal (`skIdo`) | title, journal pill, "Szűrés" | a day line, 2 cards, a day line, 2 cards. In the desktop split view (rows): a day line, 3 rows, a day line, 2 rows |
| Entry page (`skEntry`) | phone: the top bar with "Idővonal" back, star and "…". Desktop: the list stays, the reading pane's top bar is empty | journal line, date, mood chip, 4 text lines, a recording card with an empty player ("–:–– / –:––" and the play button as a bar) and 4 transcript lines |
| Writer of an existing entry (`/entries/:id/edit`) | the top bar ("Vissza", "Kész") | date chip, 6 text lines in the paper area |
| Keresés, first search (`skSearch`) | title, search box, tools | where the count goes: a small spinner and "Keresés…" (`role="status"`); 2 skeleton cards |
| Keresés, refining (`skSearchMore`) | the old results, at 50 % opacity, and a 16 px spinner inside the search box (`role="img"`, "Keresés folyamatban") | (no skeleton: the old list stays so it doesn't jump while typing) |
| Settings › Naplók, Felhasználók, Átírás | title and tabs | 3 skeleton rows in the list's shape |

- **Search** keeps the previous results while the new words load (TanStack `placeholderData` keeps the last data);
  the count and the results swap together when the new answer comes. The spinner in the box shows after the same
  200 ms delay. With an empty box nothing loads, as today.
- **Load more** at the end of the timeline keeps today's two bars and "További bejegyzések betöltése…".

### Inline spinner on action buttons (`spin`)
- A button that waits for the server is disabled at once when pressed (a second press sends nothing). After 200 ms
  its icon slot (or the space before the label) shows an 18 px ring (16 px on small buttons) and its label changes
  to the busy label; it gets `aria-busy="true"`. It keeps its width (the busy label sits in the same box, the
  button never shrinks or grows). With reduced motion the ring turns slowly (2.4 s a turn) instead of stopping.
- On the answer the button goes back to normal, or its dialog closes as today. Errors show as they do today.
- Buttons in scope:

| Where | Button | Busy label |
|---|---|---|
| Settings › Naplók: new journal, rename | Létrehozás / Mentés | Létrehozás… / Mentés… |
| Journal delete dialog | its confirm button (move or delete) | Törlés… |
| Settings › Felhasználók: new user, edit, delete | Létrehozás / Mentés / Törlés | Létrehozás… / Mentés… / Törlés… |
| Settings › Fiók: password | Jelszó módosítása | Mentés… |
| Settings › Átírás: cloud key save, check | Mentés / Ellenőrzés | Mentés… / Ellenőrzés… (exists) |
| Entry: delete dialog, move dialog, date dialog | Törlés / Áthelyezés / Mentés | Törlés… / Áthelyezés… / Mentés… |
| Recording card | Átírás újra | Átírás indítása… |
| Photo viewer delete dialog | Törlés | Törlés… |
| Login, setup wizard | Belépés / Fiók létrehozása | Belépés… / Létrehozás… |

### App start (`skStart`)
- While `/me` is pending (spec 023 asks it first), the page shows only the background. After 300 ms the bird
  (56 px, accent) and "Nightjar" fade in, centred, with a visually hidden `role="status"` "Betöltés…". With reduced
  motion they appear without the fade. When `/me` answers sooner, they never show.

## Acceptance criteria

Photo viewer
- **AC-1** Given a 1920 × 2560 photo at 1280 × 800, when the viewer opens, then the whole image is inside the
  viewport, below the viewer's top bar, at its own aspect ratio (about 518 × 690); a 4000 × 3000 photo fits by width
  inside the same area; at 390 × 844 both fit inside the screen as they do today.

Tab bar
- **AC-2** Given the phone layout (390 × 844, no safe-area inset), then the viewport meta has `viewport-fit=cover`,
  the tab bar's bottom edge is the viewport's bottom edge, its bottom padding is 6 px, the four tab links have equal
  widths that fill the bar and are at least 56 px tall; given a 34 px bottom inset, the bottom padding is 34 px and
  `--tabs-h` is 98 px, and the last card on Idővonal can scroll fully above the bar.
- **AC-3** Given the phone layout, when a tab is pressed and held, then the whole tab cell has the amber fill and the
  icon is scaled to 0.92; after release the fill is gone within 200 ms; with reduced motion the icon isn't scaled;
  `html` has `-webkit-tap-highlight-color: transparent`, so links, buttons and cards inherit it.

Ma and the greeting
- **AC-4** Given Ma at 390 px, then the gap from the greeting's bottom to the record button's top is 46 px, from the
  button to its label 40 px, from the label to "Inkább írok" 34 px, and from the upload button to "Mai bejegyzések"
  28 px (±1 px each); at 1280 px the desktop gaps are unchanged.
- **AC-5** Given a user named Dóra in Europe/Budapest and a fixed clock, then Ma greets at 05:00 and 09:59 with
  "Jó reggelt, Dóra! Mi vár ma rád?", at 10:00 and 17:59 with "Jó napot, Dóra! Mi jár a fejedben?", at 18:00 and
  04:59 with "Jó estét, Dóra! Milyen volt a napod?"; in English "Good morning, Dóra. What's ahead today?",
  "Good afternoon, Dóra. What's on your mind?" and "Good evening, Dóra. How was your day?".

Brand row
- **AC-6** Given the phone layout, then Ma shows the brand row (bird and "Nightjar") with the weekday, or with the
  journal pill when there are two journals; Idővonal, Keresés and each Beállítások tab have no brand row and their
  `h1` is the first thing on the page, 18 px below the top; the entry page and the writer still have none; at 1280 px
  the sidebar brand shows on every page as today.

Loading
- **AC-7** Given Idővonal whose entries answer after 150 ms, then no skeleton ever shows; given one that answers
  after 1 s, then no skeleton shows before 200 ms, the skeleton shows from 200 ms until the data arrives and then
  goes at once; while it shows, the region has `aria-busy="true"`, exactly one `role="status"` "Betöltés…" and all
  bars are `aria-hidden`; the shimmer runs, and with reduced motion it doesn't.
- **AC-8** Given Ma whose today list answers after 1 s, then the greeting, record button, "Inkább írok", upload and
  "Mai bejegyzések" show at once, and 2 skeleton cards (3 at 1280 px) show under the heading until the list comes.
- **AC-9** Given an entry whose data answers after 1 s, then on the phone the top bar with "Idővonal" shows at once
  and the entry skeleton (journal line, date, mood chip, text lines, a recording card with "–:–– / –:––") shows
  after 200 ms; at 1280 px the row list stays as it was and only the reading pane shows the skeleton, without the
  star and "…"; given the writer of an existing entry, its top bar shows at once and the text skeleton after
  200 ms.
- **AC-10** Given a search that answers after 1 s, then the first search shows a spinner with "Keresés…" where the
  count goes and 2 skeleton cards; when the words then change and the new answer takes 1 s, the old results stay
  in place at 50 % opacity with a spinner named "Keresés folyamatban" in the search box, and the count and results
  swap together when the answer comes.
- **AC-11** Given Settings › Naplók, Felhasználók and Átírás whose lists answer after 1 s, then each shows 3
  skeleton rows after 200 ms with the same busy and status rules.
- **AC-12** Given the new journal sheet and a create request that answers after 1 s, when the user presses
  "Létrehozás" twice, then one request is sent, the button is disabled at once, and after 200 ms shows the spinner
  and "Létrehozás…" with `aria-busy="true"` at the same width as before; when the answer comes the sheet closes;
  the same holds for every button in the table (busy label per row).
- **AC-13** Given a cold start whose `/me` answers after 1 s, then the page shows only the background before
  300 ms, then the bird and "Nightjar" with a hidden "Betöltés…" status, then the app; given `/me` answering in
  100 ms, the bird never shows.

Look and access
- **AC-14** Given the screens `tabsFix`, `pressA`, `maFix`, `maEn`, `idoFix`, `keresFix`, `beallFix`, `viewerFix`,
  `skMa`, `skIdo`, `skEntry`, `skSearch`, `skSearchMore`, `spin`, `skStart` and the writer and Settings skeletons,
  in `hu` (and `maEn` in `en`), at 390 and 1280, light and dark, then axe reports no violations and the layout checks
  pass.

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | | | | viewer box vs viewport at 1280 × 800 and 390 × 844 | portrait and landscape photos seeded with `seedPhoto` (fixtures made with sharp) |
| AC-2 | | | | bar geometry, padding, `--tabs-h`, viewport meta | the 34 px inset through Chromium's CDP safe-area override (`Emulation.setSafeAreaInsetsOverride`), chromium project only for that part; if the bundled Chromium lacks it, check the computed rule instead |
| AC-3 | | | | hold `mouse.down()` on a tab, read computed styles; `emulateMedia({ reducedMotion })` | |
| AC-4 | | | | box distances on Ma at 390 and 1280 | |
| AC-5 | `greetingPeriod` edges (4:59, 5:00, 9:59, 10:00, 17:59, 18:00) | Ma greeting text in hu and en | | | fixed clock via `vi.setSystemTime`, time zone from `me` |
| AC-6 | | shell renders the brand only on `/` | | phone pages: first element is the `h1`, 18 px top; desktop sidebar brand | |
| AC-7 | delay hook (fake timers: 150 ms and 1 s) | skeleton region, status, `aria-hidden` bars | | Idővonal with the entries route held by `page.route` | reduced motion via `emulateMedia` |
| AC-8 | | Ma with the day query pending | | | |
| AC-9 | | entry and writer skeletons | | desktop split: list stays, pane skeleton | `page.route` delays `GET /entries/:id` |
| AC-10 | | first search and refine states | | type, then change the words with a held route | |
| AC-11 | | Settings lists pending | | | |
| AC-12 | | busy button (disabled at once, label after 200 ms, width kept, `aria-busy`) for each table row | | new journal sheet, double press, one request | width compared with `getBoundingClientRect` before and while busy |
| AC-13 | | | | cold start with `/me` held 1 s and 100 ms | |
| AC-14 | | | | axe + `expectLayout` per state | parallel-safe (`createAccount`) |

Also covered: both languages for every new string (i18n completeness test), skeletons never show on error (the
error notice shows instead), the old-results state in search clears when the box is emptied.

## i18n
New or changed keys, in both `hu` and `en`.

| Key | hu | en |
|---|---|---|
| `home.greeting.morning` (changed) | Jó reggelt, {{name}}! Mi vár ma rád? | Good morning, {{name}}. What's ahead today? |
| `home.greeting.afternoon` (changed) | Jó napot, {{name}}! Mi jár a fejedben? | Good afternoon, {{name}}. What's on your mind? |
| `home.greeting.evening` (changed) | Jó estét, {{name}}! Milyen volt a napod? | Good evening, {{name}}. How was your day? |
| `common.loading` | Betöltés… | Loading… |
| `search.searching` | Keresés… | Searching… |
| `search.busy` | Keresés folyamatban | Searching |
| `busy.creating` | Létrehozás… | Creating… |
| `busy.saving` | Mentés… | Saving… |
| `busy.deleting` | Törlés… | Deleting… |
| `busy.moving` | Áthelyezés… | Moving… |
| `busy.signingIn` | Belépés… | Signing in… |
| `busy.transcribeAgain` | Átírás indítása… | Starting… |

## Privacy & data
Nothing stored, nothing new leaves the server.

## Open questions
None. Owner answers in D-112; the writer and Settings skeletons and the busy-button timing in D-118.

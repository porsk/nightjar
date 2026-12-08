# 029 What's new after an update

Status: done
Milestone: 0.8

## Why
When the admin pulls a new image, nobody notices what changed, and an open tab keeps running the old app until it
reloads at a random moment (which can cut off a recording). The owner wants short hu / en notes shown once per user
after an update, a "Névjegy" Settings tab with the version and the history, and a bar that offers the reload instead
of doing it (S-27, D-143, research `docs/research/whats-new.md`).

## Scope
In (mockup `design/alkony/023-whats-new.html`, screens `aSheet`, `aSkip`, `aEn`, `aboutB`, `reload`; owner answers
D-143):
- **Popup after the update** (variant A, look changed by D-152): a small popup in the middle of the screen with the page
  dimmed, on phone and desktop, one line per note, "Rendben" closes it. Once per
  user, on whichever device opens first (seen state on the server). Skipped versions come together, newest first.
  Admin-only lines show only to admins.
- **New users skip the history:** accounts start with the running version as seen.
- **Settings › Névjegy** (`/settings/about`), last tab, every user: version, source code, licence, the "Bemutató" row
  (moved from Általános, D-112) and the Újdonságok history.
- **"Új verzió érhető el" bar** with "Frissítés" when a tab runs an older app than the server. The app never reloads
  by itself. The bar waits while the recorder is open.
- **Notes as code:** one typed file of hu + en notes, notes for 0.5 to 0.8 (drafted below), a unit test that fails a
  minor or major release without notes, the version bumped by release-please.

Out (not now): variants B (card on Ma) and C (dot), an "Újdonságok" row in Általános or a separate history page, the
admin update check on GitHub (answer 6), notes before 0.5, notes as i18n keys, any push or email about updates.

## Flows

```
admin pulls the image ─► server restarts ─► SSE drops ─► open tab reconnects ─► registration.update()
                                                          └─► new sw.js activates ─► onNeedReload
                                                               └─► bar "Új verzió érhető el" (hidden on /record)
                                                                    └─► Frissítés ─► location.reload()

app start (new bundle) ─► GET /me ─► lastSeenVersion < appVersion? ─no─► nothing
                                       └─yes─► load sheet chunk ─► unseen items for this user? ─no─► nothing
                                                                    └─yes─► sheet (not on /intro, /record, /write, /upload)
                                                                             └─ Rendben / Escape ─► POST /me/whats-new/seen

Settings ─► Névjegy ─► version, source, licence ─► Súgó › Bemutató ─► Újdonságok (all versions ≤ appVersion)
```

## Data

Migration (the next free number when it is built), table `users`:

| Column | Type | Notes |
|---|---|---|
| `last_seen_version` | text, not null, default `'0.7.0'` | newest version whose notes this user has seen |

- Existing users get `'0.7.0'` from the default, so everyone sees the 0.8 notes once.
- The setup wizard (`POST /api/v1/setup`) and `POST /api/v1/admin/users` set it to `appVersion`, so new users see no
  history. The default only covers rows made elsewhere (test helpers).
- Drizzle schema gets the column; better-auth `additionalFields` gets `lastSeenVersion` (`input: false`) so the session
  user carries it.

### Notes and version (shared package)

| File | Holds |
|---|---|
| `packages/shared/src/version.ts` | `export const appVersion = '0.7.4' // x-release-please-version`, `compareVersions(a, b)` (numeric `x.y.z`, so 0.10.0 > 0.9.0), `versionPattern` |
| `packages/shared/src/release-notes.ts` | `releaseNotes: ReleaseNote[]` (newest first), `unseenNotes(...)`, `missingNotes(...)`; export path `@nightjar/shared/release-notes` |

```ts
export type NoteIcon = 'smile' | 'sun' | 'dl' | 'key' | 'users' | 'user' | 'book' | 'star' | 'filter' | 'move'
  | 'photo' | 'hl' | 'upload' | 'chart' | 'cal' | 'hist' | 'bulb' | 'pen' | 'spark'
export interface ReleaseNoteItem { id: string; icon: NoteIcon; admins?: true; hu: string; en: string }
export interface ReleaseNote { version: string; date: string /* YYYY-MM-DD */; items: ReleaseNoteItem[] }

/** Entries with lastSeen < version <= appVersion, newest first; admin lines only for admins; empty entries dropped. */
export function unseenNotes(notes: ReleaseNote[], lastSeen: string, appVersion: string, isAdmin: boolean): ReleaseNote[]
/** True when appVersion is x.y.0 and has no entry. */
export function missingNotes(notes: ReleaseNote[], appVersion: string): boolean
```

- Item text is plain text with one optional `**bold lead**`; the web renders the bold part as `<b>`, no HTML or other
  markdown. Text never changes after it ships.
- An entry may sit above `appVersion` (notes written before the release); it shows only once the version is bumped.
- Entries are keyed by version. Minor and major releases must have one; a patch may have one when it ships a change
  worth mentioning (D-148), otherwise it shows nothing. The past 0.7 patches stay inside the 0.7 entry.
- `appVersion` lives in its own tiny file so the main web bundle can import it without the notes.

### Release tooling
- `release-please-config.json`, package `"."`: `"extra-files": ["packages/shared/src/version.ts"]` (generic updater,
  `x-release-please-version` marker), so the server, the web bundle and the tag always agree.
- Routine (written into `docs/engineering.md` by the build PR): when release-please opens a minor or major release PR,
  Claude adds the notes entry to that PR (for a patch only when it has a change worth mentioning) (3 to 5 lines per language, user-facing, drafted from its changelog section)
  and sets its date; the owner reads them before merging. The pushed commit starts CI on the release PR (release-please
  PRs alone don't, `docs/engineering.md`).

## API

| Route | Body | Answer |
|---|---|---|
| `GET /api/v1/me` (changed) | | adds `lastSeenVersion: string` |
| `POST /api/v1/me/whats-new/seen` (new) | `{ version: "x.y.z" }` (strict) | 204. Stores `min(version, appVersion)` only when it is higher than the stored value: never lowered, never past the server. 400 `invalid_request` for a missing or malformed version, 401 without a session. General rate limit |

- One atomic update, for example `... where id = $me and string_to_array(last_seen_version, '.')::int[] <
  string_to_array($capped, '.')::int[]`.
- The server learns its version only from `appVersion` (no new endpoint, no env var).

## Web behaviour

### The sheet (`aSheet`, `aSkip`, `aEn`)
- **When:** in the signed-in shell, once `me` is loaded, `me.introSeen` is true, the path is not `/intro`, `/record`,
  `/write`, `/entries/:id/edit` or `/upload` (capturing), and `unseenNotes(releaseNotes, me.lastSeenVersion, appVersion, me.isAdmin)` is not empty.
  It waits on those pages and shows once the user leaves them. The sheet and the notes are a lazy chunk, loaded only
  when `compareVersions(me.lastSeenVersion, appVersion) < 0`.
- **Look:** the `Dialog` component (`role="dialog"`, modal, no ×) as a popup in the middle of the screen, page dimmed
  behind it, at most 460 px wide and about 70% of the viewport tall (scrolls inside). Header: spark icon,
  "Újdonságok" (`h2`), a version badge per shown version, oldest to newest ("0.8" for `0.8.0`, full text for a patch),
  each with a hidden "Verzió " prefix.
- **One version:** "A Nightjar frissült. Ezek az újak:" and its item list. **Several:** "Mióta legutóbb itt jártál,
  {{count}} frissítés is volt." and one group per version, newest first, each with an `h3` (version + long date).
- **Items:** icon in a 32 px tile (`aria-hidden`), the text in the UI language with its bold lead, cut to one line with
  an ellipsis (the full text stays in the DOM; Névjegy shows it in full); admin lines carry a "Rendszergazdáknak" tag
  with the shield icon on its own row under the text, aligned with the text's left edge, with a small gap above.
- "Rendben" (primary, full width, gets focus), then "Később is megtalálod: Beállítások › Névjegy".
- **Closing:** "Rendben" or Escape. Both set `lastSeenVersion = appVersion` in the cached `me` at once and send
  `POST /me/whats-new/seen { version: appVersion }`. If the call fails the user carries on; the sheet shows again on the
  next start. The versions shown are kept in memory for the session (for the "Új" mark in Névjegy).

### Settings › Névjegy (`aboutB`)
- Tab "Névjegy" / "About" at `/settings/about`, always last. With spec 028's Kérdések (D-140): admins Általános,
  Naplók, Statisztika, Kérdések, Átírás, Felhasználók, Fiók, Névjegy; basic users Általános, Naplók, Statisztika,
  Kérdések, Fiók, Névjegy. The row scrolls with the fade on the phone (`stabs fade`).
- Top to bottom:
  1. Group: "Verzió" with "Nightjar {{version}}" (`appVersion`); "Forráskód" with the link
     `github.com/porsk/nightjar` and the external icon (`href="https://github.com/porsk/nightjar"`, `target="_blank"`,
     `rel="noopener noreferrer"`); "Licenc" with "AGPL-3.0".
  2. "Súgó" (`h2`) and the "Bemutató" row, moved unchanged from Általános (spec 024). Általános loses its Súgó block.
  3. "Újdonságok" (`h2`), then a card per entry with `version <= appVersion`, newest first: version (`h3`), long date in
     the UI language, an "Új" badge when the sheet showed that version this session, the item list. Admin lines only
     for admins, with the tag.
- The intro opened from here: × goes back to `/settings/about` (was `/settings/general`).

### The update bar (`reload`)
- `apps/web/src/app-update.ts` holds a small store: `updateReady` (false), the SW registration, `checkForUpdate()`.
  `main.tsx` calls `registerSW({ immediate: true, onNeedReload: markUpdateReady, onRegisteredSW: (_, r) =>
  rememberRegistration(r) })`. With `onNeedReload` set, vite-plugin-pwa no longer reloads by itself (`registerType:
  'autoUpdate'`, `skipWaiting`, `clientsClaim` stay).
- `use-live-updates.ts`: when the stream opens again after a drop (`connectedBefore`), it also calls
  `checkForUpdate()` (`registration.update()`), so the new `sw.js` is fetched right after a server restart. Not on the
  first open.
- When `updateReady`, the shell shows the bar (`role="status"`): spark icon, "Új verzió érhető el.", on desktop a second
  line "Frissíts, és már az újat használod.", and the button "Frissítés" (retry icon) which calls `location.reload()`.
  Phone: floating above the tab bar (above the bottom edge on pages without it); desktop: bottom of the main column.
  No close button; it stays until the reload.
- Hidden while the path is `/record`; it shows once the recorder is left (after Stop it moves on to the entry).
- A reload during photo uploads still meets the existing leave warning (spec 018). The existing one-time reload for a
  missing chunk (`preload-error.ts`) stays: it only fires when a page's code is gone and can't open otherwise.

### Tests that sign in, existing tests
- New accounts get `appVersion`, so other e2e specs never see the sheet. A new e2e helper
  `setLastSeenVersion(version, username?)` writes the column (like `markIntroSeen`).
- The web tests' fake `me` gets `lastSeenVersion: appVersion`.
- Updated: tab order checks (specs 011, 015, 025), spec 024 AC-12 (the Bemutató row now in Névjegy, × back to Névjegy),
  `/me` key checks.

## Acceptance criteria

Data and API
- **AC-1** Given a 0.7.4 database with users, when the migration runs, then every user has `last_seen_version`
  `'0.7.0'`; given the setup wizard and an admin creating a basic and an admin user, those three have `appVersion`;
  `GET /me` returns `lastSeenVersion` matching the row.
- **AC-2** Given server `appVersion` 0.8.0 (injected) and a user at 0.7.0, when `POST /me/whats-new/seen` sends 0.8.0,
  then 204 and the row is 0.8.0; then 0.6.0 leaves 0.8.0 (never lowered); 0.9.0 stores at most 0.8.0 (capped); given
  a user at 0.9.0 (after a downgrade) any call leaves 0.9.0; `"0.8"`, `"v0.8.0"`, an extra key or no body give 400
  `invalid_request`; another user's row doesn't change; without a session, 401.

Notes and release
- **AC-3** Given `releaseNotes`, then versions match `x.y.z`, are unique and newest first; every entry has a
  `YYYY-MM-DD` date, 3 to 5 items, ids unique in the entry (kebab-case), non-empty `hu` and `en` with at most one
  `**bold**` part, and icons from `NoteIcon`; entries 0.8.0, 0.7.0, 0.6.0 and 0.5.0 exist with the text in this spec;
  `missingNotes(releaseNotes, appVersion)` is false, and on a fixture it is true for 0.9.0 and 1.0.0 without entries
  and false for 0.9.1.
- **AC-4** Given the repo, then `appVersion` equals the root `package.json` version, its line carries
  `x-release-please-version`, and `release-please-config.json` lists `packages/shared/src/version.ts` in
  `extra-files`; every `NoteIcon` exists in the web `Icon` set.
- **AC-5** Given `unseenNotes` and `compareVersions`, then (fixture of 0.5.0 to 0.8.0, basic user unless said):

  | lastSeen | appVersion | Result |
  |---|---|---|
  | 0.7.0 | 0.8.0 | [0.8.0] |
  | 0.5.0 | 0.8.0 | [0.8.0, 0.7.0, 0.6.0], 0.6.0 without `new-user-language` |
  | same, admin | 0.8.0 | admin lines kept |
  | 0.8.0 | 0.8.1 | [] (patch, no entry) |
  | 0.8.0 | 0.8.1, with a 0.8.1 entry | [0.8.1] |
  | 0.9.0 | 0.8.0 | [] (downgrade) |
  | 0.7.0 | 0.7.4 | [] |
  | an entry with only admin lines, basic user | | that entry is dropped |

  and `compareVersions('0.10.0', '0.9.0') > 0`, `compareVersions('1.0.0', '0.99.9') > 0`, equal gives 0.

The sheet
- **AC-6** Given a user at 0.7.0 and `appVersion` 0.8.0, when Ma opens, then the popup in the middle of the screen shows
  "Újdonságok", the badge "0.8", "A Nightjar frissült. Ezek az újak:", the five 0.8 items with their bold leads, each on
  one line, "Rendben" with focus and the
  "Később is megtalálod: Beállítások › Névjegy" line; "Rendben" closes it and sends `{ version: "0.8.0" }`; a reload
  shows no sheet; a second browser signed in as the same user opens Ma without the sheet.
- **AC-7** Given a basic user at 0.6.0 and `appVersion` 0.8.0, then the sheet says "Mióta legutóbb itt jártál, 2
  frissítés is volt.", badges "0.7", "0.8" in that order, groups 0.8 then 0.7 each with an `h3` and the date ("2026.
  december 4." for 0.7), and no admin line; given an admin at 0.6.0, the 0.7 admin line shows with "Rendszergazdáknak".
- **AC-8** Given a user with unseen notes, when the app opens on `/record` (or `/write`, `/upload`), then no sheet
  shows there; once the user is on Ma, it shows. Given a new account (setup wizard, then an admin-made user) going
  through the intro, then neither sees the sheet on `/intro` nor on Ma afterwards.
- **AC-9** Given the sheet, then Escape closes it and marks it seen like "Rendben"; with the seen call failing (500),
  it closes and shows again after a restart; given `lastSeenVersion` equal to `appVersion`, then
  no sheet, no sheet chunk request and no seen call; given a patch above it with no entry, then no sheet and no
  seen call (the small sheet chunk may load).

Névjegy
- **AC-10** Given a basic user and an admin, then the tab rows end with "Névjegy" in the D-140 order; `/settings/about`
  shows "Verzió" "Nightjar 0.8.0", "Forráskód" linking to `https://github.com/porsk/nightjar` (new tab, `noopener
  noreferrer`) and "Licenc" "AGPL-3.0".
- **AC-11** Given `appVersion` 0.7.4 and an entry for 0.8.0 in the file, then the history shows cards 0.7, 0.6, 0.5
  (newest first, no 0.8), each with an `h3`, the long date in the UI language and its items; admin lines and their tag
  only for an admin; after the sheet showed 0.7 this session, the 0.7 card has "Új" and the others don't; without a
  sheet, no "Új".
- **AC-12** Given Settings › Általános, then it has no Súgó block; Névjegy has "Súgó" with "Bemutató"; pressing it opens
  intro step 1, × goes back to `/settings/about`, and `intro_seen_at` is unchanged.

Update bar
- **AC-13** Given `onNeedReload` fired, then the bar shows on Idővonal with "Új verzió érhető el." (desktop also
  "Frissíts, és már az újat használod.") and "Frissítés"; pressing it calls the reload; nothing reloads before the press
  (registerSW gets `onNeedReload`, no `location.reload` call from the update path).
- **AC-14** Given the recorder open, when `onNeedReload` fires, then no bar shows on `/record`; after Stop the entry page
  shows the bar.
- **AC-15** Given the live stream drops and opens again, then `registration.update()` is called once per reopen and not
  on the first open; in Chromium against the image, given a changed `sw.js` and a dropped stream, the bar shows on its
  own, "Frissítés" reloads, the bar is gone and Ma works.

Quality
- **AC-16** Given the UI in `en`, then the sheet (`aEn`), Névjegy and the bar are in English ("What's new", "Got it",
  "You can find this later in Settings › About", "About", "A new version is available.", "Reload") and the items use
  their `en` text; every new key exists in `hu` and `en`.
- **AC-17** Given `aSheet`, `aSkip`, `aEn`, `aboutB` (basic and admin, hu and en) and `reload` at 390 and 1280, light and
  dark, then axe reports no violations and the layout checks pass (eight tabs scroll with the fade, the skipped-version
  popup is centered, at most 70% of the viewport tall and scrolls inside at 390, the "Rendszergazdáknak" tag lines up
  with its note text and has a gap above it, the bar doesn't cover the tab bar); focus returns to where it was after
  the sheet closes.
- **AC-18** Given the server starts, then its start log line (`listening`) carries `version` equal to `appVersion`, once.
- **AC-19** Given an app built before a server update, when an answer has fields the app doesn't know, then the app shows the data as usual (unknown fields are ignored); request bodies with unknown fields are still refused with 400.

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | | | migration on seeded users, setup, admin creates two, `/me` | | CI upgrade test covers the real upgrade |
| AC-2 | | | the table of calls | | `appVersion` injected into the app factory |
| AC-3 | notes rules, `missingNotes` fixture | | | | shared package |
| AC-4 | version vs `package.json`, marker, release config, icons | | | | reads the files from disk |
| AC-5 | `unseenNotes`, `compareVersions` tables | | | | shared package |
| AC-6 | | sheet single version, POST body | | sheet once, second context sees none | e2e computes the expected entry from the notes file and the image's `appVersion`, sets the user just below it with `setLastSeenVersion` |
| AC-7 | | skipped versions, basic vs admin | | | |
| AC-8 | | focused paths, intro | | new user through the intro sees no sheet | `@serial` for the setup wizard case |
| AC-9 | | Escape, failing POST, no chunk when up to date | | | `page.route` / MSW-style fetch fake |
| AC-10 | | tab order per role, details group | | basic user opens Névjegy | |
| AC-11 | | history cards, "Új" after the sheet | | | injected `appVersion` 0.7.4 |
| AC-12 | | Általános without Súgó | | Bemutató from Névjegy, × back, flag read through the DB | replaces spec 024 AC-12's path |
| AC-13 | `app-update` store | bar text phone / desktop, reload fake | | | `virtual:pwa-register` stays in `main.tsx`; the store is tested alone |
| AC-14 | | bar hidden on `/record`, shown after | | | |
| AC-15 | reconnect calls `checkForUpdate` | | | Chromium only: `context.route` serves `sw.js` + a comment, the events route fails once | skipped on webkit like spec 006 AC-14 |
| AC-16 | | en screens | | | i18n completeness test |
| AC-17 | | | | axe + `expectLayout` per screen | side-by-side review page (D-39) against mockup 023 |
| AC-18 | | | server start test: one log line with `version` | | the existing start log (`listening`) gains `version` |
| AC-19 | every answer schema the web parses: extra top-level and nested fields pass, a missing field fails, none is strict | | request body with an unknown field answers 400 | | the schemas are listed from what `apps/web/src` parses |

Also covered: a user whose only unseen entry has admin lines only (basic: no sheet, no call), the UI language switched
while the sheet is open (text follows), the main-script budget of spec 023 still holds (sheet is a lazy chunk).

## i18n
New keys, in both `hu` and `en`. Note text is data in `release-notes.ts`, not keys.

| Key | hu | en |
|---|---|---|
| `whatsNew.title` | Újdonságok | What's new |
| `whatsNew.versionPrefix` | Verzió | Version |
| `whatsNew.updated` | A Nightjar frissült. Ezek az újak: | Nightjar has been updated. Here's what's new: |
| `whatsNew.updates_one` / `_other` | Mióta legutóbb itt jártál, {{count}} frissítés is volt. | There was {{count}} update since you were last here. / There were {{count}} updates since you were last here. |
| `whatsNew.ok` | Rendben | Got it |
| `whatsNew.later` | Később is megtalálod: Beállítások › Névjegy | You can find this later in Settings › About |
| `whatsNew.forAdmins` | Rendszergazdáknak | For admins |
| `whatsNew.new` | Új | New |
| `settings.tabs.about` | Névjegy | About |
| `about.version` / `.versionValue` | Verzió / Nightjar {{version}} | Version / Nightjar {{version}} |
| `about.source` / `.licence` | Forráskód / Licenc | Source code / Licence |
| `update.available` | Új verzió érhető el. | A new version is available. |
| `update.hint` | Frissíts, és már az újat használod. | Reload to start using it. |
| `update.reload` | Frissítés | Reload |

`settings.help.*` move with the row unchanged. "AGPL-3.0" and the repo address are not translated.

## Accessibility
- Sheet: `role="dialog"`, `aria-modal`, named by its `h2`; focus on "Rendben", Tab stays inside, Escape closes, focus
  goes back. Items are a `ul`; icons `aria-hidden`; the admin tag is text, not colour.
- Névjegy: `h1` Settings, `h2` per section, `h3` per version; the "Új" badge is text. External link says where it goes.
- Bar: `role="status"` (announced politely), the button is at least 44 px; never colour alone.

## Performance
- `appVersion` is a few bytes in the main bundle; the sheet and notes load only when the seen version is behind.
  Névjegy is in the existing Settings chunk.
- One extra `registration.update()` per stream reconnect; no polling, no new endpoint, no job.

## Privacy & data
- Stored: one version string per user. Nothing about which notes were read beyond that.
- Nothing leaves the server; the app makes no call to GitHub (the source link is a plain link the user may follow).
- Logs: the seen route logs the route pattern and status only.

## Release notes (the file's content)
Dates for 0.5 to 0.7 from `CHANGELOG.md`; 0.8's date is set in the release PR. The 0.7 entry also covers 0.7.1 to
0.7.4. `[admin]` marks `admins: true`.

**0.8.0** (date set in the release PR)

| id | icon | hu | en |
|---|---|---|---|
| `calendar` | cal | **Naptár** az Idővonalon: a napok hangulata egy pillantásra, alatta a hónap számai. | **Calendar** on Timeline: each day's mood at a glance, with the month's numbers below. |
| `look-backs` | hist | **Ezen a napon:** a Ma oldal megmutatja, mit írtál egy hónapja vagy egy éve. Az Általános fülön kikapcsolható. | **On this day:** Today shows what you wrote a month or a year ago. Turn it off on the General tab. |
| `daily-question` | bulb | **Napi kérdés:** a Ma oldal egy kérdéssel köszönt, és válaszolhatsz hanggal vagy írásban. | **Daily question:** Today greets you with a question you can answer by voice or in writing. |
| `own-questions` | pen | **Saját kérdések** a Beállítások új Kérdések fülén. | **Your own questions** on the new Questions tab in Settings. |
| `about` | spark | **Névjegy:** a Beállításokban megnézheted a verziót és ezeket az újdonságokat. | **About:** see the version and these notes in Settings. |

**0.7.0** (2026-12-04)

| id | icon | hu | en |
|---|---|---|---|
| `photos` | photo | **Fotók** a bejegyzésekben, telefonról vagy gépről, és egy szűrő a fotós bejegyzésekhez. | **Photos** in your entries, from your phone or computer, and a filter for entries with photos. |
| `word-highlight` | hl | **Szókiemelés:** visszahallgatáskor látod, melyik szónál tart a felvétel; egy szóra koppintva onnan szól. | **Word highlight:** see which word is playing as you listen back; tap a word to play from there. |
| `long-uploads` | upload | **Hosszú hangfájlok:** egy másfél órás felvétel is feltölthető, és a megszakadt feltöltés folytatható. | **Long audio files:** even a 1.5 hour recording uploads, and a dropped upload can carry on. |
| `stats` | chart | **Statisztika:** a Beállításokban látod a számaidat, és hogy melyik könyvet érted utol. | **Stats:** see your numbers in Settings, and which book you've caught up with. |
| `user-stats` [admin] | users | **Felhasználók:** látod, ki mikor lépett be utoljára, és az összesített számaikat. A bejegyzéseiket nem. | **Users:** see when each person last signed in and their totals. Never their entries. |

**0.6.0** (2026-11-29)

| id | icon | hu | en |
|---|---|---|---|
| `journals` | book | **Több napló:** külön az álmoknak, a munkának, bárminek. Közöttük a Ma oldal tetején váltasz. | **More journals:** one for dreams, one for work, anything. Switch at the top of Today. |
| `move` | move | **Áthelyezés:** egy bejegyzést átrakhatsz egy másik naplóba. | **Move** an entry to another journal. |
| `favourites` | star | **Kedvencek:** csillagozd meg, amit gyorsan meg akarsz találni. | **Favourites:** star what you want to find again fast. |
| `filters` | filter | **Szűrők** az Idővonalon és a Keresésben: napló, időszak, hangulat, kedvencek. | **Filters** on Timeline and Search: journal, dates, mood, favourites. |
| `new-user-language` [admin] | user | **Új felhasználónál** a nyelvét is megadhatod. | **New users** get the language you pick for them. |

**0.5.0** (2026-11-28)

| id | icon | hu | en |
|---|---|---|---|
| `mood` | smile | **Hangulat:** egy arccal jelölheted, milyen napod volt. | **Mood:** pick a face for how your day was. |
| `appearance` | sun | **Világos vagy sötét** megjelenés az Általános fülön. | **Light or dark** look, on the General tab. |
| `download` | dl | **Letöltés:** egy felvételt a menüjéből elmenthetsz. | **Download** a recording from its menu. |
| `password` | key | **Jelszócsere** a Fiók fülön. | **Change your password** on the Account tab. |
| `users` [admin] | users | **Több felhasználó:** fiókot nyithatsz a családnak. Egymás bejegyzéseit senki sem látja. | **More users:** make accounts for your family. Nobody sees anyone else's entries. |

The 0.8 lines follow specs 026 to 028; if their final wording (tab names, switch place) changes, these lines follow.

## Open questions
None. Answered by the owner (D-148): O-49 B, a patch may get notes when it ships a change worth mentioning (like
0.7.2 and 0.7.4 did); O-50 A, the version is logged once at start (AC-18).

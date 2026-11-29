# 015 Journals

Status: done
Milestone: 0.6

## Why
The owner wants to keep separate notebooks, like "Álmok" next to the everyday journal (S-7). An entry belongs to
exactly one journal (D-69). Each journal can have one emoji, and the journal is picked from a pill in the header
(D-71).

## Scope
In (mockup: `design/alkony/015-journals.html`, screens `jAone`, `jAhome`, `jAtimeline`, `jAopen`, `mone`, `mlist`,
`mcreate`, `medit`, `memoji`, `memojinone`, `memojibad`, `meditdef`, `mdelete`, `mdeleteall`, `mdelempty`, `ewrite`,
`erec`, `eA`, `emenu`, `emove`, `eplain`; screenshots in `design/alkony/screenshots/015/`):
- **Journals per user.** Every user has at least one journal, the default one, named "Napló" (or "Journal", D-73).
  A user can add more, rename them, give each an optional emoji and delete them. Journals are private: nobody else,
  admins included, sees them.
- **Every entry is in exactly one journal.** The migration puts every existing entry into its owner's default journal.
- **Journal pill** (`jAhome`, `jAtimeline`, `jAopen`): on Ma, Idővonal and Keresés, a pill with the current journal's
  emoji (or the book icon) and name. It opens a list: "Minden napló" with the total, a divider, every journal with its
  entry count, and "Naplók kezelése". Phone: a bottom sheet; desktop: a popover under the pill. The choice is the
  user's **current journal** (D-76): Ma shows today's entries of it, Idővonal and Keresés show only its entries.
  "Minden napló" shows all, and then each card names its journal.
- **Only one journal** (`jAone`, `mone`): no pill, no journal line, no "…" menu, no journal on cards. Everything looks
  like 0.5.
- **New entries** go to the current journal; with "Minden napló" selected, to the default journal (D-71). The writer
  shows a journal chip next to the date chip to pick another one for a new entry (`ewrite`, D-80). The recorder shows
  "Az Álmok naplóba kerül" under the state (`erec`). Uploads use the same rule.
- **Entry page** (`eA`, `emenu`, `emove`): a quiet line above the date with the journal's emoji (or book icon) and
  name. A new "…" button in the top bar opens a menu with "Áthelyezés másik naplóba" ("Most itt van: Személyes"); it
  opens the journal list (current one disabled, "Most itt van") with "Áthelyezés" and "Mégse". The entry moves with its
  recordings.
- **Settings > Naplók** (`/settings/journals`, every user; tab after Általános): the line "A naplóidat és a
  kedvenceidet csak te látod, a rendszergazda sem.", "Új napló", the list (emoji or book icon, name, "Alapértelmezett"
  chip on the default, entry count), and the rule line about where new entries go. With one journal the line says the
  switcher appears once a second journal exists.
- **Create and edit dialog:** name, and "Jel (nem kötelező)": "Nincs" plus 11 suggested emojis, and "Vagy bármilyen
  emoji" with a small field that takes exactly one emoji (D-75). Edit also has "Napló törlése". The default journal's
  delete is disabled with the reason.
- **Delete dialog** (`mdelete`, `mdeleteall`, `mdelempty`): with entries, two choices, "Áthelyezés másik naplóba" with
  a journal picker (default) or "Törlés a naplóval együtt", which needs the journal name typed before "Végleges
  törlés" unlocks. An empty journal gets a short confirm.
- API: `GET/POST /api/v1/journals`, `PATCH/DELETE /api/v1/journals/:id`; `journalId` on entries, timeline items,
  search results and new recordings; `currentJournalId` on `me` and in settings.

Out (not now): tags (D-71), sharing a journal with another user, an entry in several journals, colours, reordering
journals, archiving, per-journal settings, journals in the bottom tab bar or sidebar, changing which journal is the
default, a journal chip in the writer for existing entries, a journal line on the upload screen.

## Flows

```
Header pill (2+ journals)
  [🌙 Álmok ▾] ──► sheet / popover: Minden napló · Személyes · Álmok · Munka · …   [Naplók kezelése]
     pick ──► PATCH /me/settings { currentJournalId }, list closes, Ma / Idővonal / Keresés show that journal

New entry
  Írás ──► writer chip [🌙 Álmok ▾] (current journal, or the default with "Minden napló") ──► POST { journalId }
  Felvétel ──► "Az Álmok naplóba kerül" ──► POST /recordings { journalId }

Entry page  … ──► Áthelyezés másik naplóba ──► list ──Áthelyezés──► PATCH { journalId }, line shows the new journal

Settings > Naplók
  Új napló ──► dialog [név] [jel] ──Létrehozás──► row added
  row ──► dialog [név] [jel] [Napló törlése] ──Mentés──► saved
          Napló törlése ──► empty: confirm ──► gone
                            has entries: (•) move to [Személyes ▾]  ( ) delete with it [type the name]
                                         ──► moved or deleted, journal gone
```

## Server behaviour

Migration `0014_journals` (D-72):

```sql
CREATE TABLE journals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  emoji text,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT journals_id_user UNIQUE (id, user_id)
);
CREATE UNIQUE INDEX journals_one_default ON journals (user_id) WHERE is_default;
CREATE UNIQUE INDEX journals_user_name ON journals (user_id, lower(name));
INSERT INTO journals (user_id, name, is_default)
  SELECT id, CASE ui_language WHEN 'hu' THEN 'Napló' ELSE 'Journal' END, true FROM users;
ALTER TABLE entries ADD COLUMN journal_id uuid;
UPDATE entries SET journal_id = journals.id FROM journals
  WHERE journals.user_id = entries.user_id AND journals.is_default;
ALTER TABLE entries ALTER COLUMN journal_id SET NOT NULL;
ALTER TABLE entries ADD CONSTRAINT entries_journal_owner
  FOREIGN KEY (journal_id, user_id) REFERENCES journals (id, user_id);   -- NO ACTION, see below
CREATE INDEX entries_user_journal_date_idx ON entries (user_id, journal_id, entry_date DESC, created_at DESC, id);
ALTER TABLE users ADD COLUMN current_journal_id uuid;
ALTER TABLE users ADD CONSTRAINT users_current_journal
  FOREIGN KEY (current_journal_id, id) REFERENCES journals (id, user_id) ON DELETE SET NULL (current_journal_id);
```

- The composite keys make sure an entry's journal and a user's current journal belong to that same user, in the
  database, not only in code.
- `entries_journal_owner` is `NO ACTION` (checked at the end of the statement), so deleting a user still cascades
  through entries and journals in one statement (spec 012 AC-17). Deleting a journal that still has entries fails;
  the API moves or deletes them first.
- The backfill `UPDATE` changes only `journal_id`: the search trigger fires on `body_md` only and `updated_at` is set
  by the app, so neither changes.
- Drizzle schema gets the same table, columns and constraints.

Every new user gets a default journal in the same transaction that creates the user: setup (spec 001) and admin
create (spec 012). Its name follows the user's UI language at that moment: `hu` "Napló", `en` "Journal" (D-73).

Routes (session needed, 401 without; everything scoped by `request.me.id`; another user's or a made-up id answers 404
`journal_not_found`, the same for admins):

| Route | Body | Answer |
|---|---|---|
| `GET /api/v1/journals` | | `{ journals: [{ id, name, emoji, isDefault, entryCount, recordingCount, createdAt }], total }`, default first, then oldest first (D-77); `total` = all the user's entries |
| `POST /api/v1/journals` | `{ name, emoji? }` | 201 with the journal. 409 `journal_name_taken` |
| `PATCH /api/v1/journals/:id` | any of `{ name, emoji }` (`emoji: null` clears) | 200 with the journal. 409 `journal_name_taken` |
| `DELETE /api/v1/journals/:id` | `{ mode: 'move', targetJournalId }` or `{ mode: 'delete', confirmName }` | 204. 409 `default_journal`; 400 `confirmation_mismatch`; 400 `invalid_target` (itself); 404 `journal_not_found` (also for a target that isn't the user's) |

- Validation (`packages/shared`): `journalNameSchema` trimmed, 1 to 40 characters (D-74); names are unique per user
  ignoring case (`lower`). `journalEmojiSchema` (D-75): at most 32 UTF-16 units, exactly one grapheme
  (`Intl.Segmenter`), which matches `/^\p{RGI_Emoji}$/v` or `/^\p{Extended_Pictographic}️?$/u`; stored as sent.
  Strict objects, unknown keys 400 `invalid_request`.
- **Delete, move:** one transaction: lock the journal row, `UPDATE entries SET journal_id = target` for its entries,
  delete the journal. A user whose `current_journal_id` pointed at it gets `null` (the foreign key).
- **Delete, delete:** `confirmName` must equal the name (both trimmed and lowercased) or 400. One transaction: lock the
  journal, collect the storage keys of its entries' recordings, delete its entries (recordings and transcripts follow
  by foreign key; `cloud_copies` are set to null so the spec 010 cleanup still deletes vendor copies), delete the
  journal. After the commit, remove the collected files (D-84). Queued transcription jobs of those recordings end as a
  no-op (spec 012).
- **Entries:** `createEntrySchema` gets `journalId: z.uuid().optional()`; without it the entry goes to the default
  journal. `updateEntrySchema` accepts `journalId` (moving). A `journalId` that isn't the user's answers 404
  `journal_not_found` and changes nothing. Moving changes nothing else: entry date, text, mood, recordings and search
  text stay. `entryResponseSchema` and `timelineItemSchema` get `journalId`; search results get `journalId`.
- **Recordings:** the multipart field `journalId` is allowed with `entryDate` (a new entry) and goes into that entry;
  with `entryId` it answers 400 `invalid_request`. Without it, the default journal.
- **Scope by journal:** `GET /api/v1/entries` takes `journal=<id>` (both the page and the `date` form, so Ma uses it);
  `POST /api/v1/search` takes `journalId`. A foreign id answers 404 `journal_not_found`. Without it: every journal.
- **Current journal:** `meResponseSchema` gets `currentJournalId: string | null` (`null` = "Minden napló");
  `settingsPatchSchema` accepts `currentJournalId: z.uuid().nullable()`; a foreign id answers 404. The server never
  uses it to pick a journal for a new entry: the web sends `journalId` (D-76).

## Web behaviour

- `journalsQuery` (`GET /api/v1/journals`) feeds the pill, the cards, the entry line, the writer chip and Settings.
  After any journal change or move the app invalidates journals, timeline, day and search queries. Other devices pick
  changes up on their next refetch (window focus, navigation); no new live event (D-79).
- `JournalMark`: the emoji in an emoji font, else the book icon; always next to the name, never alone, and hidden
  from screen readers (the name carries the meaning).
- **Pill** (2+ journals only): a button with `aria-haspopup="dialog"`, `aria-expanded`, accessible name "Napló:
  {{name}}. Másik napló választása", name truncated with an ellipsis (full name in the list). Phone: in the Ma header
  next to the brand (the day moves above the greeting, `jAhome`), and in a tools row under the Idővonal title and under the
  Keresés search box, next to the filter button (spec 017). Desktop: in the Ma hero under the date, and in the same tools row.
- **List:** `role="radiogroup"` named "Napló", items `role="radio"` with name and count (`12 bejegyzés`, `Üres` for
  0), "Minden napló" first with the total, a check on the chosen one. Picking saves `currentJournalId`, closes and
  refreshes. "Naplók kezelése" goes to `/settings/journals`. Phone: the existing `Dialog` as a sheet; desktop: a
  popover that closes on Esc and outside clicks and returns focus to the pill.
- **Cards** (Idővonal, Ma, desktop rows, search hits): with "Minden napló" and 2+ journals, the meta row adds the
  journal mark and name with a hidden "Napló:" prefix.
- **Entry page:** the journal line (`p`, hidden "Napló:" prefix) above the date when the user has 2+ journals. The top
  bar is: star (spec 016), edit, delete, "…" (`aria-haspopup="menu"`, label "További műveletek", only with 2+
  journals). The menu item opens the move dialog (radio list without "Minden napló"; the current journal is
  `aria-disabled` with "Most itt van"; the first other journal is preselected).
- **Writer (new entry):** a chip after the date chip with the mark, name and a chevron (`aria-label` "Napló:
  {{name}}. Másik napló választása") that opens the same list without "Minden napló". Its value starts as the
  current journal, or the default one with "Minden napló", and travels with the first `POST`. Hidden with one
  journal.
- **Recorder:** under the state pill, "{{Az}} {{name}} naplóba kerül" with the mark, 2+ journals only; the upload
  sends that `journalId`. Upload uses the same `journalId` rule.
- **Hungarian article:** `hu` strings that put "a"/"az" before a journal name use `huArticle(name)`: "az" when the
  name starts with a vowel letter (a á e é i í o ó ö ő u ú ü ű, any case), else "a" (D-78).
- **Settings > Naplók:** tabs become Általános, Naplók, Átírás, Felhasználók, Fiók (basic users: Általános, Naplók,
  Fiók). The phone tab row scrolls sideways with a fade at the end when it doesn't fit. List rows like the users list:
  the name is a button "{{name}} szerkesztése" whose `::after` covers the row; phone a card row, desktop a grid with
  column heads "Név" and "Bejegyzések".
- **Create / edit dialog:** name field (`maxlength` 40, errors `field.error.required`, `error.journal_name_taken`
  under the field). "Jel" is a `radiogroup`: "Nincs" plus the 11 suggestions (accessible names Levél, Hold,
  Aktatáska, Mackó, Repülő, Ház, Szív, Paletta, Könyvek, Jóga, Főzés), 6 per row. "Vagy bármilyen emoji": a text input
  about 76 px wide, `aria-describedby` the hint "Telefonon az emoji-billentyűzettel. Gépen: Windows + pont, Macen
  Control + Command + Szóköz.". Typing a valid emoji clears the grid choice; picking in the grid clears the field;
  anything that isn't exactly one emoji shows "Csak egy emojit írj ide." under it and "Mentés" / "Létrehozás" stay
  disabled until it is fixed or emptied. Same check as the server (shared helper).
- **Default journal:** its delete button is `aria-disabled` with the lock note "Az alapértelmezett napló nem
  törölhető. Ide kerülnek az új bejegyzések, ha a „Minden napló” van kiválasztva."
- **Delete dialog** (`alertdialog`): title "Törlöd {{az}} {{name}} naplót?". Empty: "A napló üres, nincs mit
  áthelyezni." and "Napló törlése". With entries: "A naplóban {{count}} bejegyzés van, {{recordings}}
  hangfelvétellel. Mi legyen velük?" (`…van. Mi legyen velük?` when there are no recordings), a radio group with two
  cards: "Áthelyezés másik naplóba" / "A bejegyzések megmaradnak." with "Ide kerülnek:" and a select of the other
  journals (default journal preselected), checked by default; "Törlés a naplóval együtt" / "A {{count}} bejegyzés és
  a {{recordings}} hangfelvétel végleg törlődik. Nem lehet visszavonni." in the danger colour. Choosing it shows "A
  megerősítéshez írd be a napló nevét: {{name}}" with a field; "Végleges törlés" stays `aria-disabled` until the field
  matches (trimmed, any case). On success the dialog closes, the list refreshes, and if it was the current journal the
  pill shows "Minden napló".

## Acceptance criteria

Data and migration
- **AC-1** Given a 0.5 database with two users (one `hu`, one `en`) who have entries, when the server starts with this release, then each user has exactly one journal, the default, named "Napló" for the `hu` user and "Journal" for the `en` user, every entry is in its owner's default journal, and the entries' `entry_date`, `body_md`, `search_text`, `mood` and `updated_at` are unchanged.
- **AC-2** Given setup creates the first account in `hu`, or an admin creates a user and picks their language (spec 012 AC-26), then that user has one default journal named "Napló" (`hu`) or "Journal" (`en`), following the language the admin picked.
- **AC-3** Given the database, when something tries to put an entry into another user's journal, or to set a user's current journal to another user's journal, then the database rejects it; when a user with journals, entries and recordings is deleted, then everything of theirs is gone as in spec 012 AC-17.

API
- **AC-4** Given a user with journals A (default), B and C created in that order, when they call `GET /api/v1/journals`, then they get A, B, C with `name`, `emoji`, `isDefault`, `entryCount`, `recordingCount`, `createdAt`, and `total` equal to all their entries; nothing of another user.
- **AC-5** Given `POST /api/v1/journals` with name " Álmok " and emoji "🌙", then 201 and the journal is stored as "Álmok" with "🌙"; "álmok" again answers 409 `journal_name_taken`; an empty or 41-character name answers 400.
- **AC-6** Given emoji values, then "🦉", "❤️", "❤", "👩‍👩‍👧", "🇭🇺" and "1️⃣" are accepted, and "ab", "1", "🦉🦉", "🦉a", " " and a 33-unit string answer 400 and change nothing; `PATCH { emoji: null }` clears it.
- **AC-7** Given another user's journal id, or a made-up one, then `GET`-scoped calls (`?journal=`, search `journalId`), `PATCH`, `DELETE`, `currentJournalId`, an entry's `journalId` and a recording's `journalId` answer 404 `journal_not_found` and change nothing, also when the caller is an admin.
- **AC-8** Given `POST /api/v1/entries` without `journalId`, then the entry is in the default journal; with B's id, in B; given a recording upload with `entryDate` and B's id, then the new entry is in B; with `entryId` and `journalId`, 400.
- **AC-9** Given an entry in A with mood and recordings, when `PATCH { journalId: B }`, then it is in B, and its date, text, mood, recordings and search text are unchanged.
- **AC-10** Given entries in A and B, when the timeline is asked with `journal=B` (page and `date` form) or search with `journalId: B`, then only B's entries come back; without it, both.

Delete
- **AC-11** Given B with 12 entries, when `DELETE` with `{ mode: 'move', targetJournalId: A }`, then 204, the 12 entries are in A, B is gone, and a user whose current journal was B now has `currentJournalId: null`.
- **AC-12** Given B with entries and recordings (files on disk), when `DELETE` with `{ mode: 'delete', confirmName: " álmok " }` for "Álmok", then 204, B, its entries, recordings and transcripts are gone, their files are removed, their `cloud_copies` rows are cleaned up as in spec 010, A is untouched; with `confirmName: "Álm"`, 400 `confirmation_mismatch` and nothing changes.
- **AC-13** Given the default journal, then `DELETE` answers 409 `default_journal`; given `targetJournalId` equal to the journal itself, 400 `invalid_target`.

Pill and scope
- **AC-14** Given a user with only the default journal, then Ma, Idővonal and Keresés show no pill, cards show no journal, the entry page shows no journal line and no "…" button, the writer shows no journal chip and the recorder no destination line.
- **AC-15** Given journals Személyes (default), Álmok and Munka, when the user picks Álmok in the pill on Idővonal (phone sheet and desktop popover), then the list closes, the timeline shows only Álmok's entries, Ma shows only today's Álmok entries, Keresés searches only Álmok, and after a reload or on another device the pill still says Álmok.
- **AC-16** Given "Minden napló", then the timeline, Ma and search show every journal's entries and each card names its journal with its emoji, or the book icon for a journal without one.
- **AC-17** Given the pill list, then it is a radio group named "Napló" with "Minden napló" and its total first, each journal with "{{count}} bejegyzés" or "Üres", the current one checked; Esc closes it and focus returns to the pill; "Naplók kezelése" opens `/settings/journals`.

New entries and moving
- **AC-18** Given the current journal Álmok, when the user writes a new entry, then the writer chip shows Álmok and the entry is saved in Álmok; when they change the chip to Munka first, then in Munka; given "Minden napló", the chip starts on the default journal.
- **AC-19** Given the current journal Álmok, when the user records or uploads a new entry, then the recorder shows "Az Álmok naplóba kerül" and the entry ends up in Álmok; for a journal named "Munka" the line reads "A Munka naplóba kerül".
- **AC-20** Given an entry in Személyes and 2+ journals, then the entry page shows the "Személyes" line above the date; when the user opens "…", picks "Áthelyezés másik naplóba", chooses Álmok and presses "Áthelyezés", then the line shows Álmok, the entry is gone from a timeline scoped to Személyes and shows in Álmok, without a reload.

Settings > Naplók
- **AC-21** Given a basic user, then Settings shows the tabs Általános, Naplók, Fiók; an admin sees Általános, Naplók, Átírás, Felhasználók, Fiók; `/settings/journals` lists the journals with emoji or book icon, name, "Alapértelmezett" on the default and the entry count, the privacy line and the rule line (with one journal: the line about the switcher).
- **AC-22** Given "Új napló", when the user types "Utazások", picks ✈️ and presses "Létrehozás", then the journal appears in the list and in the pill; a taken name shows "Ez a név már foglalt." under the field.
- **AC-23** Given the edit dialog, when the user types "🦉" in "Vagy bármilyen emoji", then the grid choice clears and saving stores 🦉; picking a suggestion clears the field; choosing "Nincs" saves no emoji and the journal shows the book icon; typing "ab" shows "Csak egy emojit írj ide." and "Mentés" stays disabled.
- **AC-24** Given the default journal's dialog, then "Napló törlése" is disabled with the lock note; renaming it works.
- **AC-25** Given a journal with entries, when the user opens "Napló törlése", then "Áthelyezés másik naplóba" is checked with the default journal preselected; "Napló törlése" moves the entries and removes the journal; choosing "Törlés a naplóval együtt" shows the name field and "Végleges törlés" stays disabled until the name is typed (any case), then deletes both; given an empty journal, the dialog says "A napló üres, nincs mit áthelyezni.".

Privacy, look, access
- **AC-26** Given admin A and user U, then A's journal list, pill, counts and Settings show nothing of U's journals, and every journal route with U's ids answers 404 as in AC-7.
- **AC-27** Given journal create, rename, emoji change, move and both deletes run with marker text in names, then the marker appears nowhere in the captured logs; log lines name journals and entries by id only.
- **AC-28** Given the screens `jAone`, `jAhome`, `jAtimeline`, `jAopen`, `mone`, `mlist`, `mcreate`, `memoji`, `memojibad`, `meditdef`, `mdelete`, `mdeleteall`, `eA`, `emenu`, `emove`, `ewrite`, `erec` in `hu` and `en`, at 390 and 1280, light and dark, then axe reports no violations and the layout checks pass (the name "Gyereknevelési megfigyelések" wraps in lists and truncates in the pill).

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | | | migrate a 0.5 schema with seeded rows, compare columns before / after | | also in the upgrade test (D-29): entries from the 0.5.0 image end up in the default journal |
| AC-2 | | | setup in `hu`, admin create | | |
| AC-3 | | | raw SQL inserts with foreign ids fail; user delete passes | | |
| AC-4 | order and count query | | list, counts, total, other user's rows absent | | |
| AC-5 | `journalNameSchema` | | 201, 409 any case, 400 | | |
| AC-6 | `journalEmojiSchema` table of cases | | 400 cases, null clears | | |
| AC-7 | | | table-driven over every route and field with foreign / made-up ids, as admin too | | |
| AC-8 | | | entries POST, recordings POST multipart | | fake transcriber |
| AC-9 | | | PATCH journalId, other columns unchanged | | |
| AC-10 | | | timeline page + `date` form, search | | |
| AC-11 | | | move delete, current journal reset | | |
| AC-12 | `confirmsName` | | delete mode: rows, files, cloud copies, A untouched; mismatch 400 | | real storage dir, spec 010 provider fixture |
| AC-13 | | | 409, 400 | | |
| AC-14 | | pill, line, menu, chip hidden with one journal | | fresh user: Ma, Idővonal, entry, writer, recorder screens | parallel-safe (`createAccount`) |
| AC-15 | | pill list picks, closes | settings PATCH stores it | pick Álmok → timeline, Ma, search scoped → reload keeps it | parallel-safe |
| AC-16 | | `EntryCard` with journal mark, book icon | | Minden napló shows mixed cards | |
| AC-17 | | roles, names, Esc, focus return | | | Testing Library keyboard |
| AC-18 | | chip default by current journal | | write in Álmok, change chip to Munka | parallel-safe |
| AC-19 | `huArticle` cases | destination line | | upload (`setInputFiles`) into Álmok lands in Álmok | upload, not the live fake mic, so parallel-safe |
| AC-20 | | menu, dialog, disabled current | | move an entry, check both scoped timelines | parallel-safe |
| AC-21 | | tabs per role, list rendering | | basic and admin users see the tab | parallel-safe: the test's own users |
| AC-22 | | create dialog, name error | | create Utazások ✈️ → in list and pill | |
| AC-23 | `isSingleEmoji` shared with the form | grid / field exclusivity, error, disabled save | | type 🦉 → saved | Playwright `fill` with the emoji |
| AC-24 | | locked delete with note | | | |
| AC-25 | | both modes, disabled until typed | | move-delete and delete-delete flows | parallel-safe |
| AC-26 | | | admin sees no other user's journals | | |
| AC-27 | | | marker through all journal routes, log capture | | spec 007 helper |
| AC-28 | | | | axe + `expectLayout` per state | parallel-safe |

Also covered: both languages for every string, a failed save keeps the dialog open with `error.generic`, the phone
tab row scrolls without sideways page scroll.

## i18n
New keys, in both `hu` and `en`.

| Key | hu | en |
|---|---|---|
| `journal.label` | Napló | Journal |
| `journal.prefix` | Napló: | Journal: |
| `journal.all` | Minden napló | All journals |
| `journal.defaultName` | Napló | Journal |
| `journal.pickerLabel` | Napló: {{name}}. Másik napló választása | Journal: {{name}}. Choose another journal |
| `journal.manage` | Naplók kezelése | Manage journals |
| `journal.count` | {{count}} bejegyzés | {{count}} entry / {{count}} entries (`_one` / `_other`) |
| `journal.empty` | Üres | Empty |
| `journal.destination` | {{article}} {{name}} naplóba kerül | Goes into {{name}} |
| `journal.more` | További műveletek | More actions |
| `journal.move.action` / `.current` | Áthelyezés másik naplóba / Most itt van: {{name}} | Move to another journal / Now in: {{name}} |
| `journal.move.title` / `.text` / `.here` / `.submit` | Áthelyezés másik naplóba / A bejegyzés a hangfelvételeivel együtt költözik. / Most itt van / Áthelyezés | Move to another journal / The entry moves together with its recordings. / It's here now / Move |
| `settings.tabs.journals` | Naplók | Journals |
| `journals.intro` | A naplóidat és a kedvenceidet csak te látod, a rendszergazda sem. | Only you see your journals and favourites, admins don't either. |
| `journals.new` | Új napló | New journal |
| `journals.columns.name` / `.entries` | Név / Bejegyzések | Name / Entries |
| `journals.default` | Alapértelmezett | Default |
| `journals.edit` | {{name}} szerkesztése | Edit {{name}} |
| `journals.rule` | Az új bejegyzés abba a naplóba kerül, amelyik épp ki van választva. A „Minden napló” nézetből az alapértelmezettbe. | New entries go into the journal that is selected. From "All journals", into the default one. |
| `journals.oneRule` | Ha létrehozol egy második naplót, a Ma, az Idővonal és a Keresés tetején megjelenik a naplóválasztó. | Once you create a second journal, a journal picker shows at the top of Today, Timeline and Search. |
| `journals.create.title` / `.submit` | Új napló / Létrehozás | New journal / Create |
| `journals.editTitle` | Napló szerkesztése | Edit journal |
| `journals.name` | Név | Name |
| `journals.emoji.label` / `.optional` | Jel / (nem kötelező) | Icon / (optional) |
| `journals.emoji.none` | Nincs | None |
| `journals.emoji.names.leaf` … `.cooking` | Levél / Hold / Aktatáska / Mackó / Repülő / Ház / Szív / Paletta / Könyvek / Jóga / Főzés | Leaf / Moon / Briefcase / Teddy bear / Plane / House / Heart / Palette / Books / Yoga / Cooking |
| `journals.emoji.any` | Vagy bármilyen emoji | Or any emoji |
| `journals.emoji.hint` | Telefonon az emoji-billentyűzettel. Gépen: Windows + pont, Macen Control + Command + Szóköz. | On a phone, use the emoji keyboard. On a computer: Windows + period, on a Mac Control + Command + Space. |
| `journals.emoji.error` | Csak egy emojit írj ide. | Enter just one emoji here. |
| `journals.delete` | Napló törlése | Delete journal |
| `journals.defaultLocked` | Az alapértelmezett napló nem törölhető. Ide kerülnek az új bejegyzések, ha a „Minden napló” van kiválasztva. | The default journal can't be deleted. New entries go here while "All journals" is selected. |
| `journals.deleteTitle` | Törlöd {{article}} {{name}} naplót? | Delete the journal {{name}}? |
| `journals.deleteEmpty` | A napló üres, nincs mit áthelyezni. | The journal is empty, there is nothing to move. |
| `journals.deleteHas` / `.deleteHasRecordings` | A naplóban {{count}} bejegyzés van. Mi legyen velük? / A naplóban {{count}} bejegyzés van, {{recordings}} hangfelvétellel. Mi legyen velük? | This journal has {{count}} entries. What should happen to them? / This journal has {{count}} entries with {{recordings}} recordings. What should happen to them? |
| `journals.deleteMove` / `.deleteMoveText` / `.deleteMoveTo` | Áthelyezés másik naplóba / A bejegyzések megmaradnak. / Ide kerülnek: | Move them to another journal / The entries are kept. / Move them to: |
| `journals.deleteAll` / `.deleteAllText` | Törlés a naplóval együtt / A {{count}} bejegyzés és a {{recordings}} hangfelvétel végleg törlődik. Nem lehet visszavonni. | Delete them with the journal / The {{count}} entries and {{recordings}} recordings are deleted for good. This can't be undone. |
| `journals.deleteConfirmLabel` | A megerősítéshez írd be a napló nevét: {{name}} | To confirm, type the journal's name: {{name}} |
| `journals.deleteSubmit` / `.deleteForGood` | Napló törlése / Végleges törlés | Delete journal / Delete for good |
| `error.journal_name_taken` | Ez a név már foglalt. | This name is taken. |

## Privacy & data
- Stored: journals (name, optional emoji, default flag) per user, `entries.journal_id`, `users.current_journal_id`.
- Only the owner sees them. Admins get the same 404 as for a made-up id; user lists show no journal counts.
- Deleting a journal with "Törlés a naplóval együtt" is a hard delete of its entries, recordings, transcripts and
  files, plus vendor copies through the spec 010 cleanup. Backups made before still hold the data (spec 008).
- Journal names and emojis are never logged; logs use ids. Nothing leaves the server.

## Open questions
None. The owner approved the mockups on 2026-11-29 (D-71); smaller calls are D-72 to D-80 and D-84.

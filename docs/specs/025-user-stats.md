# 025 User stats

Status: draft
Milestone: 0.7.4

## Why
The owner wants to see basic numbers about each user as an admin (last sign-in, journals, entries, recording time,
words), and everyone should see the same about themselves, plus something fun: how their words and recordings
compare with well-known books (S-28). Owner answers D-119 to D-124, data and rules D-125.

## Scope
In (mockup `design/alkony/027-stats.html`, screens `meA`, `meAen`, `adminB`, `adminBen`, `funBsmall`, `funBbig`,
`funLevels`, `funLevelsEn`, `emptyNew`, `noTr`):
- **Settings › Statisztika** (`/settings/stats`), a new tab for every user, between Naplók and Átírás (D-119): your
  own totals, then the books in the "next book" style (D-122), then a line on what an admin can see.
- **Settings › Felhasználók** (admin): the list gains "last sign-in"; the numbers sit in an "Áttekintés" block at the
  top of the user's edit dialog (D-120).
- **What an admin sees about a user** (D-121): member since, last sign-in, journals, entries (voice / written),
  recording time, words. Totals only.
- **Words** for the books are written and spoken words together (D-123). Recording time is compared with audiobooks.
- **Book lists** follow the UI language: Hungarian UI mixes Hungarian and world classics, English UI uses world
  classics only (S-28). Approximate counts, kept in code as data.
- Data: `users.last_sign_in_at`, stored word counts on entries and transcripts with a backfill, three indexes.

Out (not now): stats on Ma (option B of O-28), numbers in the Users list itself (option A of O-29), the multiplier and
bar styles (O-31 A and C), per-journal numbers, time ranges, charts or streaks (the 0.8 calendar stats are their own
spec), instance-wide totals, storage use per user, photos and favourites for admins, book progress for admins, export,
any change to who can read entries.

This changes spec 012's "no counts or activity of other users" rule: admins now see the totals above for every user,
never entry text, transcripts, titles, journal names or file names (D-121). Spec 012 has a note where it changed.

## Flows

```
Settings ─► Statisztika ─► [entries = 0] ─► account lines + empty block + first book + privacy line
                       └─► [entries > 0] ─► account lines ─► Számokban (tiles) ─► Könyvekben mérve ─► privacy line

Settings ─► Felhasználók (admin) ─► list: role + last sign-in per user
                                    row ─► edit dialog: Áttekintés (numbers) ─► name, role, password, delete as today
```

## Data

Migration (the next free number when it is built, 0021 today):

| Change | Notes |
|---|---|
| `users.last_sign_in_at` timestamptz, null | null = no sign-in known |
| `entries.word_count` integer, null | words in `body_md`; null = not counted yet |
| `transcripts.word_count` integer, null | words in `text`; null = not counted yet |
| index `recordings_user_idx` on `recordings (user_id)` | stats sums; today recordings have no `user_id` index |
| index `transcripts_user_idx` on `transcripts (user_id)` | same |
| index `photos_user_idx` on `photos (user_id)` | same |

- **Last sign-in backfill:** the migration sets `last_sign_in_at` to the newest `sessions.created_at` of each user.
  Users with no session row stay null.
- **Last sign-in from now on:** set to `now()` after a successful `POST /api/v1/auth/sign-in/username` (2xx) and after
  the setup wizard signs the first admin in. A failed sign-in, a password change (its new session), `get-session` and
  ordinary requests leave it as it is.
- **Word counts from now on:** the server sets `entries.word_count` on every write of `body_md` (create, edit) and
  `transcripts.word_count` on every write of `text` (engine result, hand edit, transcribe again, cloud result).
- **Word count backfill:** a pg-boss job `word-count-backfill`, sent once at every start (singleton, like
  `audio-backfill`, D-114), fills rows where `word_count` is null in batches of 500, entries first, then transcripts,
  with the same `countWords`. It logs only row counts. Until it is done, totals can be low; nothing else waits for it.
- Drizzle schema gets the same columns and indexes. `entries` and `journals` already have indexes that start with
  `user_id`, so they need none.

### Counting words
One function, `countWords(text)` in `packages/shared`, used by the server writes, the backfill and the tests. Same rule
for Hungarian and English, on purpose kept simple:
- split on whitespace (`/\s+/u`);
- count the pieces that hold at least one letter or digit (`/[\p{L}\p{N}]/u`).

So "Duna-parton" is one word, "2026" is one, "ő" is one, "**jó**" is one, a URL is one, and "–", "-", "#", "**" or
"…" alone are none. Markdown is not parsed. Hungarian glues endings onto words, so a Hungarian text has fewer words
than its English translation; the UI says "kb." / "about" everywhere, which covers it.

## API

| Route | Who | Answer |
|---|---|---|
| `GET /api/v1/me/stats` (new) | any signed-in user | `ownStats` for the caller. Takes no id. 401 without a session |
| `GET /api/v1/admin/users/:id/stats` (new) | admin | `userStats` for that user (the admin's own id works too). 401 without a session, 403 `forbidden` for a basic user (also for their own id), 404 `user_not_found` for an unknown or malformed id |
| `GET /api/v1/admin/users` (changed) | admin | each item adds `lastSignInAt` (ISO string or null) |

Shared schemas (`packages/shared`), strict so nothing else slips in:

```ts
export const userStatsSchema = z.strictObject({
  memberSince: z.string(),          // users.created_at
  lastSignInAt: z.string().nullable(),
  journals: z.number().int(),
  entries: z.number().int(),
  voiceEntries: z.number().int(),   // entries with at least one recording
  writtenEntries: z.number().int(), // entries - voiceEntries
  recordings: z.number().int(),
  recordingMs: z.number().int(),    // sum of recordings.duration_ms
  wordsWritten: z.number().int(),   // sum of entries.word_count
  wordsSpoken: z.number().int(),    // sum of transcripts.word_count
})
export const ownStatsSchema = userStatsSchema.extend({
  photos: z.number().int(),
  favourites: z.number().int(),
})
```

- Every number covers all of the user's journals. Null word counts (backfill not done yet) count as 0.
- One query per call, built from per-table aggregates filtered by `user_id` (no join of entries with transcripts).
- **Auth:** the admin route uses the existing admin guard (session, then `is_admin` read fresh, spec 012). A basic
  user has no route that takes another user's id, so they can never read anyone else's numbers. Neither route returns
  text, titles, journal names, file names, dates of entries or anything per entry.
- Rate limits: the global limit.

## Web behaviour

### Stats tab (`meA`, `meAen`, `funBsmall`, `funBbig`)
- Tab "Statisztika" / "Stats" at `/settings/stats`, between Naplók and Átírás. Basic users: Általános, Naplók,
  Statisztika, Fiók. Admins: Általános, Naplók, Statisztika, Átírás, Felhasználók, Fiók.
- Reads `GET /me/stats` every time the tab opens (`refetchOnMount: 'always'`), and `GET /api/v1/transcription` for
  the availability state. Loading uses the delayed loading block of the other Settings lists (spec 022, 200 ms rule).
  On failure: `error.generic` with the usual retry.
- Top to bottom:
  1. Lead: "Minden naplód együtt, az első bejegyzésedtől máig."
  2. Account group: "Tag vagy" with "{{date}} óta" (long date, `formatDate` without the weekday), "Utolsó belépés"
     with the sign-in label below.
  3. "Számokban": a hero tile with the entry count and a voice / written bar ("{{n}} hanggal", "{{n}} írásban"), then
     tiles: journals; recording time ("hangfelvétel összesen", short duration) with "{{n}} felvétel"; words written;
     words spoken with "a leiratok alapján"; photos; favourites.
  4. "Könyvekben mérve": the hint line, the words card, then the sound card (only when `recordingMs > 0`).
  5. Privacy line with the lock icon: "A rendszergazda csak ilyen összesített számokat lát rólad. A bejegyzéseidet és
     a naplóid nevét soha."
- **Empty (`emptyNew`):** when `entries` is 0, the account group stays, then one block with the book icon: "Itt fogod
  látni, mennyit meséltél", the line under it, and "Az első könyv a listán: {{title}}, {{size}}." (the shortest book by
  words in the UI language), then the privacy line. No zero tiles, no book cards.
- **Transcription off (`noTr`):** when the availability state is `off` and `wordsSpoken` is 0, the words-spoken tile
  shows "–" with "Az átírás ki van kapcsolva" instead of the number, and the books hint reads "Most csak a leírt
  szavaid számítanak, mert az átírás ki van kapcsolva ezen a szerveren. A felvételeid hossza így is beszámít." If old
  transcripts exist (`wordsSpoken` > 0), the number shows as usual.

### Next-book cards (`funBsmall`, `funBbig`, `funLevels`, `funLevelsEn`)
One card for words (total = `wordsWritten + wordsSpoken`), one for sound (total = recording minutes). Each uses the
books of the UI language that have that measure, shortest first.
- Header: "Szavakban" with the total ("{{n}} szó"), or "Hangban" with the total duration.
- **Passed:** books with a length at or under the total, as check chips, under "Már túl vagy rajtuk:" (words) or "A
  felvételeid már hosszabbak, mint ezek a hangoskönyvek:" (sound). Left out when none.
- **Next:** the first book longer than the total: "Következő" + title (sound: "{{title}}, hangoskönyv"), the percent,
  a progress bar, and "{{size}} · {{toGo}}".
  - percent = `floor(total / book × 100)`, so it never shows 100% before the book is passed;
  - size: words rounded to the nearest 1,000 ("kb. 42 000 szó"); audio rounded to 5 minutes ("kb. 8 óra 25 perc");
  - to go, words: rounded to the nearest 100, at least 100 ("még kb. 1 300 szó");
  - to go, sound: at least 120 minutes left shows whole hours ("még kb. 3 óra"), less shows 5-minute steps, at least
    5 ("még kb. 35 perc").
- **Past the whole list:** instead of "next", the star line "Az egész listán túl vagy. Most ott tartasz: {{x}} ×
  {{title}}." with one decimal of the longest book (sound: the audiobook title).
- The book logic is a pure function (`bookProgress(total, books)`), tested on its own.

### Book list
In code as data (`apps/web/src/stats/books.ts` or next to the stats page), picked by the UI language. Titles are
proper names stored with the list, not i18n keys; the list is checked by its own unit test. Lengths from
`docs/research/stats-comparisons.md`. Never any text from the books.

| Hungarian UI | Words | Audio (min) |
|---|---|---|
| Toldi | 11,000 | |
| A kis herceg | 16,000 | 120 |
| A Pál utcai fiúk | 41,700 | |
| Harry Potter és a bölcsek köve | 77,000 | 505 |
| A hobbit | 95,000 | 625 |
| Egri csillagok | 131,700 | 1,050 |
| A Gyűrűk Ura | 481,000 | 3,900 |

| English UI | Words | Audio (min) |
|---|---|---|
| The Little Prince | 16,000 | 120 |
| Alice's Adventures in Wonderland | 26,500 | |
| Harry Potter and the Philosopher's Stone | 77,000 | 505 |
| The Hobbit | 95,000 | 625 |
| Pride and Prejudice | 122,000 | |
| The Lord of the Rings | 481,000 | 3,900 |

### Users list (`adminB`, `adminBen`)
- Phone: under the username, the role pill and "Belépett: {{when}}" (or "Még nem lépett be" in a muted style).
- Desktop columns: Név, Felhasználónév, Szerep, Utolsó belépés. The created date leaves the list; it shows as "Tag"
  in the dialog.
- First rule line changes to: "Itt csak összesített számok látszanak. Mások bejegyzéseit és naplóik nevét a
  rendszergazdák sem látják."
- **When labels** (in the viewer's time zone and UI language, times with the existing `formatTime`): today "ma,
  8:12"; yesterday "tegnap, 21:40"; earlier this year "október 30."; an earlier year "2025. október 30."; null "Még nem
  lépett be". English: "today, 8:12 AM", "yesterday, 9:40 PM", "October 30", "October 30, 2025", "Hasn't signed in
  yet". The Stats tab and the dialog use the same labels.

### Edit dialog overview (`adminB` dialog)
- An "Áttekintés" block (chart icon) at the top of the dialog, above the name field, as a `dl`: Tag ("{{date}} óta"),
  Utolsó belépés, Naplók, Bejegyzések (with "{{voice}} hanggal, {{written}} írásban"), Hangfelvétel (long duration,
  with "{{n}} felvétel"), Szavak (written + spoken, with "{{written}} leírt, {{spoken}} elmondott"), then the hint
  "Csak összesített számok. A bejegyzéseit és a naplói nevét nem látod."
- Loads `GET /admin/users/:id/stats` each time the dialog opens; the rest of the dialog works while it loads (delayed
  loading block inside the block) or if it fails (`error.generic` inside the block).
- Same for the admin's own row.

### Formats
- Numbers with `Intl.NumberFormat` of the UI language ("58 400" / "58,400"); one decimal for the multiplier ("1,2" /
  "1.2").
- Durations from `recordingMs`, in whole minutes (rounded, at least 1 when above 0). Short (tiles, card header):
  "41 ó 20 p", "38 perc" / "41 h 20 min", "38 min". Long (dialog, book sizes): "41 óra 20 perc" / "41 h 20 min".
- Count labels use i18next plurals.

### Existing tests
Existing tests that check the Settings tab list (spec 011, 015), the Users list columns or the created date in the
list (spec 012 AC-3), or the exact keys of `GET /admin/users` (spec 012 AC-4) are updated to the new state.

## Acceptance criteria

Data
- **AC-1** Given `countWords`, then "" and "  " give 0; "Ma reggel korán keltem." gives 4; "Duna-parton 2026-ban ő
  is ott volt" gives 6; "# Cím\n\n- **jó** nap – tényleg" gives 4; "https://example.com/a?b=1 link" gives 2.
- **AC-2** Given a 0.7.3 database with two users (one with two sessions, one with none), entries with text and
  transcripts, when the migration runs and the server starts, then the first user's `last_sign_in_at` is their newest
  session's `created_at`, the second's is null, the three indexes exist, and once `word-count-backfill` finishes every
  entry and transcript has `word_count = countWords(...)` of its text; a second start finds nothing to do.
- **AC-3** Given a user, when they create an entry, edit its text, get a transcript from the fake engine, edit the
  transcript by hand and transcribe it again, then after each step the stored `word_count` equals `countWords` of the
  stored text.
- **AC-4** Given a user, when they sign in, then `last_sign_in_at` is the sign-in time (fixed clock); a wrong password,
  `get-session`, other requests and a password change leave it unchanged; given the setup wizard, the new admin has it
  set; `GET /api/v1/admin/users` items have exactly `id`, `name`, `username`, `isAdmin`, `createdAt`, `lastSignInAt`.

API
- **AC-5** Given user U with 2 journals, 5 entries (3 with recordings, one of them with two), 4 recordings of 60, 90,
  30 and 1,200 s, written words 10 + 25 + 0 + 0 + 7, transcripts of 100 + 50 + 0 words (one recording without a
  transcript), 3 photos and 2 favourites, and user V with their own data, when U calls `GET /api/v1/me/stats`, then the
  answer has exactly the `ownStats` keys with journals 2, entries 5, voiceEntries 3, writtenEntries 2, recordings 4,
  recordingMs 1,380,000, wordsWritten 42, wordsSpoken 150, photos 3, favourites 2, `memberSince` and `lastSignInAt`
  from U's row; nothing of V's counts. Without a session, 401.
- **AC-6** Given the same users and an admin A, when A calls `GET /api/v1/admin/users/{U}/stats`, then the answer
  has exactly the `userStats` keys (no photos, favourites or anything else) with U's numbers; A's own id gives A's
  numbers; an unknown or malformed id gives 404 `user_not_found`; U calling it for V or for U gives 403 `forbidden`;
  no session gives 401; an admin demoted a moment ago gets 403 with the old session.
- **AC-7** Given the stats routes and the backfill run with marker text in entry bodies, transcripts, journal names
  and the user's name, then the marker appears nowhere in the captured logs, and the stats routes' log lines hold no
  stats numbers (route pattern, status and ids only).

Stats tab
- **AC-8** Given a basic user, then Settings shows the tabs Általános, Naplók, Statisztika, Fiók in that order; given an
  admin, Általános, Naplók, Statisztika, Átírás, Felhasználók, Fiók; `/settings/stats` shows the lead, "Tag vagy" with
  "2026. március 14. óta", "Utolsó belépés" with "ma, 8:12", the hero tile 312 with "198 hanggal" and "114 írásban",
  journals 4, "41 ó 20 p" with "231 felvétel", "58 400" words written, "309 800" words spoken, photos 86, favourites
  23, and the privacy line (the `meA` numbers, fixed clock).
- **AC-9** Given these totals in `hu`, then the cards show (words: Toldi 11,000 … A Gyűrűk Ura 481,000; sound:
  A kis herceg 120 min … A Gyűrűk Ura 3,900 min):

  | Card | Total | Passed | Next | % | Under the bar |
  |---|---|---|---|---|---|
  | words | 1,200 | none | Toldi | 10 | kb. 11 000 szó · még kb. 9 800 szó |
  | words | 5,850 | none | Toldi | 53 | kb. 11 000 szó · még kb. 5 200 szó |
  | words | 48,000 | Toldi, A kis herceg, A Pál utcai fiúk | Harry Potter és a bölcsek köve | 62 | kb. 77 000 szó · még kb. 29 000 szó |
  | words | 368,200 | the first six | A Gyűrűk Ura | 76 | kb. 481 000 szó · még kb. 112 800 szó |
  | words | 600,000 | all seven | (star line) "Az egész listán túl vagy. Most ott tartasz: 1,2 × A Gyűrűk Ura." | | |
  | sound | 38 min | none | A kis herceg, hangoskönyv | 31 | kb. 2 óra · még kb. 80 perc |
  | sound | 2,480 min | A kis herceg, Harry Potter…, A hobbit, Egri csillagok | A Gyűrűk Ura, hangoskönyv | 63 | kb. 65 óra · még kb. 24 óra |

  A total equal to a book's length counts it as passed. In `en` the lists hold no Toldi, A Pál utcai fiúk or Egri
  csillagok, and 1,200 words shows next The Little Prince, 7%. With `recordingMs` 0 there is no sound card.
- **AC-10** Given a new user with no entries who signed in today at 21:05, then the tab shows the account group
  (member since today's date, "ma, 21:05"), the block "Itt fogod látni, mennyit meséltél", "Az első könyv a listán: Toldi, kb. 11 000 szó."
  (`en`: "First book on the list: The Little Prince, about 16,000 words."), the privacy line, and no tiles or book
  cards.
- **AC-11** Given transcription `off` and `wordsSpoken` 0, then the words-spoken tile shows "–" with "Az átírás ki van
  kapcsolva", the hint is the "off" text and the words card counts written words; the sound card still shows; given
  `off` with `wordsSpoken` 4,700, the tile shows "4 700" and the normal hint.

Admin
- **AC-12** Given four users signed in today at 8:12, yesterday at 21:40, on 30 October this year, and never (fixed
  clock and time zone), then the Users list shows "Belépett: ma, 8:12", "Belépett: tegnap, 21:40", "Belépett: október
  30." and "Még nem lépett be" on the phone, and the "Utolsó belépés" column on desktop with no created date column;
  in `en` "Signed in today, 8:12 AM", "Signed in yesterday, 9:40 PM", "Signed in October 30", "Hasn't signed in yet";
  the first rule line is the new totals text.
- **AC-13** Given an admin opening Anna's row (the `adminB` fixture), then the dialog starts with "Áttekintés": Tag
  "2026. november 3. óta", Utolsó belépés "tegnap, 21:40", Naplók 1, Bejegyzések 9 with "5 hanggal, 4 írásban",
  Hangfelvétel "38 perc" with "6 felvétel", Szavak "5 850" with "1 150 leírt, 4 700 elmondott", and the hint; the name,
  role, password and delete controls below work as in spec 012; with the stats request failing, the block shows
  `error.generic` and saving the name still works.

Quality
- **AC-14** Given the screens `meA`, `meAen`, `funBsmall`, `funBbig`, `emptyNew`, `noTr`, `adminB` (list and dialog)
  and `adminBen` at 390 and 1280, light and dark, then axe reports no violations, the layout checks pass (six tabs fit
  with the fade, the English tiles and the longest book title fit at 390), each progress bar is a `progressbar` with
  `aria-valuenow`, min 0, max 100 and the book title as its name, and the voice / written bar is an image named "198
  hanggal, 114 írásban".
- **AC-15** Given the perf suite's seeded dataset (spec 023), then the server's p95 over 50 requests is at most 100 ms
  for `GET /api/v1/me/stats` and `GET /api/v1/admin/users/:id/stats` (time budgets as D-113: enforced locally, reported
  in CI).

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Visual | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|---|
| AC-1 | `countWords` table | | | | | shared package |
| AC-2 | | | migration on a seeded 0.7.3 schema, backfill job run twice | | | CI upgrade test covers the real upgrade |
| AC-3 | | | each write path, fake engine | | | hand edit and transcribe again from spec 009 helpers |
| AC-4 | | | sign-in, wrong password, password change, setup, list keys | | | fixed clock; `@serial` for setup |
| AC-5 | | | exact keys and numbers, second user, 401 | | | seed through the DB for exact durations |
| AC-6 | | | admin, own id, 404, 403 both ways, 401, demoted admin | | | table-driven |
| AC-7 | | | marker through writes, backfill and both stats routes | | | spec 007 log capture helper |
| AC-8 | duration and number formats | tab order per role, tab content | | basic user opens Statisztika and sees their numbers | | fixture = `meA` numbers |
| AC-9 | `bookProgress` table (five sizes × hu/en × words/sound, equal length, past the list); book list sorted, values match research | words and sound cards render | | | | |
| AC-10 | | empty block hu + en | | new user's tab | | |
| AC-11 | | off with 0 and with 4,700 | | | | availability mocked |
| AC-12 | when-label (today, yesterday, this year, other year, null; time zone) | list rows phone + desktop, hu + en | | admin sees "Még nem lépett be" for a fresh user | | fixed clock |
| AC-13 | | overview block, failure inside the block | | admin opens a row and sees the overview | | `page.route` fails the stats call |
| AC-14 | | | | axe + `expectLayout` per screen | side-by-side review page (D-39) against mockup 027 | parallel-safe |
| AC-15 | | | | perf suite (`pnpm test:perf`) | | not in `pnpm verify` (D-113) |

Also covered: every new string in `hu` and `en` (i18n completeness test), the stats request failing on the tab, a
user with only recordings and no transcripts (words card at 0, next = first book).

## i18n
New keys, in both `hu` and `en`. Count labels have `_one` / `_other` forms.

| Key | hu | en |
|---|---|---|
| `settings.tabs.stats` | Statisztika | Stats |
| `stats.lead` | Minden naplód együtt, az első bejegyzésedtől máig. | All your journals together, from your first entry to today. |
| `stats.memberSince` / `.since` | Tag vagy / {{date}} óta | Member since / {{date}} |
| `stats.lastSignIn` | Utolsó belépés | Last sign-in |
| `stats.inNumbers` | Számokban | In numbers |
| `stats.entries` | bejegyzés | entries |
| `stats.withVoice` / `.written` | {{count}} hanggal / {{count}} írásban | {{count}} with voice / {{count}} written |
| `stats.voiceWrittenLabel` | {{voice}} hanggal, {{written}} írásban | {{voice}} with voice, {{written}} written |
| `stats.journals` | napló | journals |
| `stats.recorded` / `.recordings` | hangfelvétel összesen / {{count}} felvétel | recorded in total / {{count}} recordings |
| `stats.wordsWritten` | leírt szó | words written |
| `stats.wordsSpoken` / `.fromTranscripts` | elmondott szó / a leiratok alapján | words spoken / from transcripts |
| `stats.transcriptionOff` | Az átírás ki van kapcsolva | Transcription is off |
| `stats.photos` / `.favourites` | fotó / kedvenc | photos / favourites |
| `stats.privacy` | A rendszergazda csak ilyen összesített számokat lát rólad. A bejegyzéseidet és a naplóid nevét soha. | An admin sees only totals like these about you. Never your entries or journal names. |
| `stats.empty.title` | Itt fogod látni, mennyit meséltél | This is where your story adds up |
| `stats.empty.text` | Az első felvételed vagy írásod után itt jelennek meg a számaid, és az is, melyik könyvet érted utol. | After your first recording or written entry, your numbers show up here, and which book you've caught up with. |
| `stats.empty.firstBook` | Az első könyv a listán: {{title}}, {{size}}. | First book on the list: {{title}}, {{size}}. |
| `stats.books.title` | Könyvekben mérve | Measured in books |
| `stats.books.hint` | Leírt és elmondott szavaid együtt. A könyvek hossza kerekített. | Your written and spoken words together. Book lengths are rounded. |
| `stats.books.hintOff` | Most csak a leírt szavaid számítanak, mert az átírás ki van kapcsolva ezen a szerveren. A felvételeid hossza így is beszámít. | Only your written words count for now, because transcription is off on this server. Your recording time still counts. |
| `stats.books.inWords` / `.inSound` | Szavakban / Hangban | In words / In sound |
| `stats.books.words` | {{count}} szó | {{count}} words |
| `stats.books.passedWords` | Már túl vagy rajtuk: | You've already passed: |
| `stats.books.passedSound` | A felvételeid már hosszabbak, mint ezek a hangoskönyvek: | Your recordings are already longer than these audiobooks: |
| `stats.books.next` | Következő | Next up |
| `stats.books.audiobook` | {{title}}, hangoskönyv | {{title}}, audiobook |
| `stats.books.aboutWords` / `.aboutTime` | kb. {{count}} szó / kb. {{time}} | about {{count}} words / about {{time}} |
| `stats.books.wordsToGo` / `.timeToGo` | még kb. {{count}} szó / még kb. {{time}} | about {{count}} words to go / about {{time}} to go |
| `stats.books.pastAll` | Az egész listán túl vagy. Most ott tartasz: {{times}} × {{title}}. | You're past the whole list. Right now: {{times}} × {{title}}. |
| `stats.duration.short` / `.shortHours` / `.shortMinutes` | {{h}} ó {{m}} p / {{h}} ó / {{m}} perc | {{h}} h {{m}} min / {{h}} h / {{m}} min |
| `stats.duration.long` / `.longHours` / `.longMinutes` | {{h}} óra {{m}} perc / {{h}} óra / {{m}} perc | {{h}} h {{m}} min / {{h}} h / {{m}} min |
| `stats.when.today` / `.yesterday` | ma, {{time}} / tegnap, {{time}} | today, {{time}} / yesterday, {{time}} |
| `stats.when.never` | Még nem lépett be | Hasn't signed in yet |
| `users.columns.lastSignIn` | Utolsó belépés | Last sign-in |
| `users.signedIn` | Belépett: {{when}} | Signed in {{when}} |
| `users.rules.private` (changed) | Itt csak összesített számok látszanak. Mások bejegyzéseit és naplóik nevét a rendszergazdák sem látják. | Only totals show here. Admins can't see other people's entries or journal names either. |
| `users.overview.title` / `.memberSince` | Áttekintés / Tag | Overview / Member since |
| `users.overview.journals` / `.entries` / `.recorded` / `.words` | Naplók / Bejegyzések / Hangfelvétel / Szavak | Journals / Entries / Recorded / Words |
| `users.overview.wordsSplit` | {{written}} leírt, {{spoken}} elmondott | {{written}} written, {{spoken}} spoken |
| `users.overview.hint` | Csak összesített számok. A bejegyzéseit és a naplói nevét nem látod. | Totals only. You can't see their entries or journal names. |

`users.columns.created` and `users.createdOn` are no longer used in the list and are removed. Book titles are data
(see Book list), not keys.

## Accessibility
- Headings: `h1` Settings, `h2` "Számokban" and "Könyvekben mérve", `h3` per book card; the dialog block is an `h3`.
- Each tile reads as value then label in one element; the voice / written bar is `role="img"` with
  `stats.voiceWrittenLabel`; the "–" is `aria-hidden` and the tile's text says why.
- Progress bars: `role="progressbar"`, `aria-valuenow`, `aria-valuemin="0"`, `aria-valuemax="100"`, named by the book
  title (sound: the audiobook title). Passed books are a list. Icons are `aria-hidden`.
- The overview is a `dl`. Never colour alone: the "never signed in" state is text.

## Performance
- One SQL query per stats call, aggregates per table filtered by `user_id`; the three new indexes keep the
  recordings, transcripts and photos parts off a full table scan as the instance grows. Entries and journals use their
  existing `user_id`-first indexes.
- Word counts are stored, never computed at read time. The backfill runs in batches of 500 in the job worker.
- Budget: AC-15.

## Privacy & data
- New: one timestamp per user and one number per entry and transcript. No text is copied anywhere.
- Admins see per user only the `userStats` totals. Never entry text, transcripts, titles, journal names, file names,
  photos, favourites, per-entry dates or book progress. No route lets a basic user see anyone else's numbers.
- Nothing is logged: the stats routes log only the route pattern, status and ids; the backfill logs only row counts.
  No new metrics with user labels.
- Nothing leaves the server.

## Open questions
None. Owner answers D-119 to D-124; data and rules D-125.

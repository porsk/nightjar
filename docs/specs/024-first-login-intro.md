# 024 First-login intro

Status: approved
Milestone: 0.7.2

## Why
A new user lands on Ma with one journal and no idea that journals, mood, photos, search, filters or settings exist.
The owner wants a short intro after the first login: make a few journals from suggestions, learn what's there,
skip any step, see it once, open it again later (D-111). He picked the 4-step version (D-112).

## Scope
In (mockup `design/alkony/026-onboarding.html`, screens `aWelcome`, `aJournals`, `aTips`, `aDone`, `aAdmin`,
`aCreated`, `aOff`, `aEn`, `aTipsEn`, `againGeneral`; owner answers D-112, designer calls approved with them):
- **4 steps** right after the first login, on a page of their own: welcome, journals, tips, done. Ma doesn't change.
- **Who:** accounts made from 0.7.2 on. The admin right after the setup wizard (step 3 has admin tips); users an
  admin creates (step 1 has a note about changing the starting password). Existing accounts are marked seen by the
  migration.
- **Journals step** with five suggestions (Munka 💼, Álmok 🌙, Hála 🙏, Utazás ✈️, Család 🏡) plus "Saját", none
  ticked at the start. The journals the user already has sit on their own line above the suggestions ("Meglévő
  naplóid: 🌿 Napló") and are never offered as chips (owner's change, D-112).
- **Seen once per user,** on the server, so other devices don't show it again.
- **"Bemutató"** in Settings › Általános, under a "Súgó" heading, opens it again.

Out (not now): variant B (the card on Ma), a language, theme or time zone step (the setup wizard and the admin
already set those), a privacy note in the intro (D-60), emoji for own journals in the intro (Settings › Naplók can
add one later), the "Névjegy" tab (0.8 moves the row there), a tour with highlights over the real screens, showing the
intro to existing accounts.

## Flows

```
first sign-in (or right after the setup wizard)
  any signed-in page ──(introSeen false)──► /intro  (replace)

  1 Üdv ──Kezdjük──► 2 Naplók ──Létrehozom (n)──► 3 Tippek ──Tovább──► 4 Kész ──Első felvétel──► /record
  │                  │  └─Kihagyom most──────────►│ └─Kihagyom most──►│      └─Körülnézek────► Ma
  └─Kihagyom most──► Ma (ends)                                       └─ marked seen when step 4 shows
  × on steps 1-3 ──► ends: Ma (first run) or Settings › Általános (opened from there)

Settings › Általános › Súgó › Bemutató ──► /intro step 1 (seen stays as it was)
```

"Ends" means: `POST /api/v1/me/intro/seen` (on the first run), then go on.

## Data

Migration (the next free number when it is built), table `users`:

| Column | Type | Notes |
|---|---|---|
| `intro_seen_at` | timestamptz, null | when the intro first ended; null = not seen yet |
| `created_by_admin` | boolean, not null, default false | true for accounts made in Settings › Felhasználók |

- The migration sets `intro_seen_at = now()` for every existing user, so nobody who used the app before 0.7.2 sees
  the intro. `created_by_admin` stays false for them (they won't see the intro, so it doesn't matter).
- The setup wizard leaves both as they are (null, false). `POST /api/v1/users` sets `created_by_admin = true`.
- Drizzle schema gets the same columns.

## API

| Route | Body | Answer |
|---|---|---|
| `GET /api/v1/me` (changed) | | adds `introSeen: boolean` and `createdByAdmin: boolean` |
| `POST /api/v1/me/intro/seen` (new) | none | 204. Sets `intro_seen_at = now()` only when it is null, so a second call keeps the first time. Session needed (401 without). Under the general rate limit |

No other server change. Journals are made with the existing `POST /api/v1/journals` (name and optional emoji),
one call per ticked chip. The tips read the existing `GET /api/v1/transcription` (its availability state).

## Web behaviour

### Where it shows
- A new route `/intro`, a bare page like login and setup (no tab bar, no sidebar); on desktop a centred 540 px card
  on the background. It is a lazy chunk (spec 023, F7).
- When `me.introSeen` is false, every signed-in route redirects to `/intro` (replace). On the first run the login
  page's `next` is dropped: after the intro the user goes where the step says.
- Steps are page state, not separate URLs: the address stays `/intro`, Back leaves the intro, a reload starts at step 1
  again (journals made meanwhile then show on the "Meglévő naplóid" line).
- Top of every step: 4 progress dots (`aria-hidden`), the text "{{n}} / 4", and × "Bemutató bezárása" on steps 1 to 3
  (not on step 4). When the step changes, focus moves to its heading (`h1`, `tabindex="-1"`).
- Under the buttons on steps 1 and 4: "A bemutatót később a Beállításokban újra megnézheted."

### Ending and the seen flag
- On the first run (`me.introSeen` false) the intro ends, and is marked seen, when step 4 shows, on "Kihagyom most" in
  step 1, or on × in steps 1 to 3. The app sets `introSeen` in its cached `me` at once and sends
  `POST /me/intro/seen`; if that call fails, the user carries on and sees the intro again on the next start.
- Opened again from Settings, nothing is sent: `intro_seen_at` keeps its first time.
- Where it goes: step 1 "Kihagyom most" and × go to Ma on the first run, back to Settings › Általános when opened from
  there. Step 4 buttons go where they say.

### Step 1, welcome (`aWelcome`, `aCreated`)
- The bird mark, "Üdv a Nightjarban, {{name}}!" (the name from `me`), the lead text.
- When `me.createdByAdmin` is true, a note with the key icon: "A fiókodat a rendszergazda hozta létre. A kapott
  jelszót a Beállítások › Fiók alatt lecserélheted." (for admins made by an admin too).
- "Kezdjük" (primary) goes to step 2. "Kihagyom most" ends the intro.

### Step 2, journals (`aJournals`, `aEn`)
- Title "Miről vezetnél naplót?" and the lead text.
- **Existing line:** "Meglévő naplóid:" followed by every journal the user has, each with its emoji or the book icon
  (`JournalMark`), in the order of the journals list. Plain text, not buttons.
- **"Javaslatok"** heads a `role="group"` of chips. The five suggestions in the UI language with their emoji, in
  this order: Munka 💼, Álmok 🌙, Hála 🙏, Utazás ✈️, Család 🏡 (English: Work, Dreams, Gratitude, Travel, Family). A
  suggestion is left out when the user already has a journal with that name (ignoring case and spaces at the ends).
  Each chip is a `role="checkbox"` with `aria-checked`; a tick shows on ticked ones. None is ticked at the start.
- **"Saját"** (dashed chip, `aria-expanded`) opens a name field ("A saját napló neve", at most 40 characters) and
  "Hozzáadás". "Hozzáadás" (or Enter) adds the trimmed name as a ticked chip with the book icon, after the
  suggestions, and empties the field. Empty names do nothing ("Hozzáadás" is disabled). A name that matches an
  existing journal shows "Ez a név már foglalt." under the field; one that matches a suggestion or an own chip ticks
  that chip instead of adding a second.
- **Primary button:** "Létrehozom ({{count}})" with the number of ticked chips; disabled with the label "Létrehozom"
  while none is ticked. Pressed: it makes each ticked journal in chip order with `POST /api/v1/journals` (emoji for
  suggestions, none for own ones), one after the other, with the inline spinner of spec 022 ("Létrehozás…"). Then
  the journals query is refreshed and step 3 shows.
  - A 409 `journal_name_taken` (made on another device meanwhile) counts as already there: not an error, not listed
    as made.
  - Any other failure stops there and stays on step 2 with an alert (`role="alert"`): "Nem sikerült létrehozni:
    {{names}}. Próbáld újra." The ones already made move to the existing line and leave the chips; the rest stay
    ticked.
- **"Kihagyom most"** goes to step 3 and makes nothing.

### Step 3, tips (`aTips`, `aAdmin`, `aOff`, `aTipsEn`)
Title "Amit érdemes tudni" and a list of tips, each an icon, a bold line and one short line. Which tips depends on
the user and on `GET /api/v1/transcription` (its availability state):

| User | Transcription `off` | Transcription `not_ready` or `ready` |
|---|---|---|
| Basic user | recordings kept (off), mood, photos, search and filters, settings | recordings turn into text, mood, photos, search and filters, settings |
| Admin | transcription still off (admin), family accounts (admin), mood and photos, search and filters | recordings turn into text, family accounts (admin), mood and photos, search and filters |

- Admin tips carry the small "rendszergazda" tag. Admins get no settings tip (they went through the setup wizard or
  were given their settings by an admin).
- While availability loads, the list shows after it (it's one small request, started when the intro opens); if it
  fails, the "on" column is used.
- "Tovább" (primary) and "Kihagyom most" both go to step 4.

### Step 4, done (`aDone`)
- The check mark, "Kész is vagy".
- When this run made journals: "Létrehoztuk ezeket a naplókat:", the made journals as chips (emoji or book icon, not
  buttons), and "Közöttük a Ma oldal tetején váltasz." When it made none, those three are left out.
- "Első felvétel" (primary, mic icon) goes to the recorder; "Körülnézek" goes to Ma.
- No × on this step. Showing it marks the intro seen (first run).

### See it again (`againGeneral`)
- Settings › Általános gets a "Súgó" heading at the bottom and one row under it: "Bemutató" with the sparkle icon,
  the line "Az első belépéskor látott rövid bevezető", and a chevron. It is a link to `/intro`.
- It runs the same 4 steps for the same user. Nothing is made twice: journals the user has are on the existing line
  and not offered.
- In 0.8 the row moves to the planned "Névjegy" tab, next to "Újdonságok" (the what's new spec moves it).

### Later: What's new (0.8)
Requirements for the what's new spec, so the two don't collide:
- The what's new sheet never shows while `me.introSeen` is false or on `/intro`.
- New accounts start with the running version as seen (as the research proposes), so a new user goes from the intro
  to Ma without a what's new sheet.
- Existing accounts were marked seen here, so they get the 0.8 sheet as planned.

### Tests that sign in
Every account made by the e2e helpers (`createAccount`, the global setup's first admin, `freshAccount`) and by the
perf suite's seeding gets its intro marked seen through `POST /me/intro/seen` right after it is made, so the other
specs keep landing on their pages. The spec 024 tests make their accounts with the intro left unseen. Existing tests
that run the setup wizard or a first sign-in through the UI (specs 001, 012) now see the intro first: they press ×
and then check what they checked before. The web unit
tests' fake `me` has `introSeen: true` and `createdByAdmin: false` unless a test sets them.

## Acceptance criteria

Data and API
- **AC-1** Given a 0.7.1 database with users, when the migration runs, then every existing user has `intro_seen_at`
  set and `created_by_admin` false; given the setup wizard, the first account has `intro_seen_at` null and
  `created_by_admin` false; given an admin creating a user (basic or admin), that user has `created_by_admin` true;
  `GET /me` returns `introSeen` and `createdByAdmin` matching the row.
- **AC-2** Given a user whose intro isn't seen, when `POST /api/v1/me/intro/seen`, then 204 and `introSeen` is true;
  a second call answers 204 and keeps the first `intro_seen_at`; another user's flag doesn't change; without a
  session, 401.

Where and when
- **AC-3** Given a new user signing in for the first time, when any signed-in page opens (`/`, `/timeline`,
  `/entries/:id`), then the app shows `/intro` step 1; once it ended on one device, a second browser signed in as
  the same user opens Ma directly.
- **AC-4** Given the setup wizard just finished, then the admin lands on intro step 1 (no password note), and step 3
  shows the admin tips with the "rendszergazda" tag: "Az átírás még ki van kapcsolva" first while transcription is
  off, "A felvételből szöveg lesz" first when it is on, then "Fiók a családnak", "Hangulat és fotók", "Keresés és
  szűrők".
- **AC-5** Given a basic user an admin made with the `hu` language, then the intro is in Hungarian, step 1 shows the
  password note, and step 3 shows "A felvételből szöveg lesz", "Hangulat", "Fotók", "Keresés és szűrők",
  "Beállítások" (with transcription off: "Felvételek" with its "kept" text first instead); given an admin made by an
  admin, step 1 has the note and step 3 the admin tips.

Steps
- **AC-6** Given step 1, then "Kezdjük" shows step 2 with focus on its heading; "Kihagyom most" goes to Ma and marks
  the intro seen; × "Bemutató bezárása" on steps 1, 2 and 3 goes to Ma and marks it seen; step 4 has no ×.
- **AC-7** Given a new Hungarian user (default journal "Napló"), then step 2 shows "Meglévő naplóid:" with "Napló"
  and its mark on its own line, and five unticked chips Munka, Álmok, Hála, Utazás, Család with their emoji; the
  primary button is disabled and reads "Létrehozom"; ticking Munka and Álmok makes it "Létrehozom (2)"; given a user
  who already has "munka" and "Utazás", those two are on the existing line and only Álmok, Hála and Család are chips.
- **AC-8** Given step 2, when the user opens "Saját", types " Edzés " and presses "Hozzáadás", then a ticked chip
  "Edzés" with the book icon follows the suggestions and the field empties; "Hozzáadás" is disabled while the field is
  empty; typing "napló" (an existing journal) shows "Ez a név már foglalt."; typing "hála" ticks the Hála chip and
  adds nothing.
- **AC-9** Given Munka, Álmok and Edzés ticked, when "Létrehozom (3)" is pressed, then three `POST /api/v1/journals`
  calls go out in that order (`💼`, `🌙`, no emoji), step 3 shows, and the journals exist in Settings › Naplók;
  given the second call failing with a 500, then step 2 stays with the alert "Nem sikerült létrehozni: Álmok, Edzés.
  Próbáld újra.", Munka is on the existing line and not a chip, Álmok and Edzés stay ticked; given a 409
  `journal_name_taken` for Álmok, it counts as there and step 3 shows.
- **AC-10** Given step 2, when "Kihagyom most" is pressed, then step 3 shows and no journal is made; given step 3,
  "Tovább" and "Kihagyom most" both show step 4.
- **AC-11** Given step 4 after making Munka, Álmok and Edzés, then "Kész is vagy", "Létrehoztuk ezeket a naplókat:"
  with the three, and "Közöttük a Ma oldal tetején váltasz." show, and the intro is marked seen; given a run that made
  none, those lines are left out; "Első felvétel" opens the recorder and "Körülnézek" opens Ma; a reload of Ma then
  doesn't show the intro.
- **AC-12** Given a user who ended the intro, when they open Settings › Általános, then a "Súgó" heading with the row
  "Bemutató" / "Az első belépéskor látott rövid bevezető" sits at the bottom; pressing it shows step 1; the journals
  made the first time are on the existing line and not offered; × goes back to Settings › Általános; `intro_seen_at`
  is unchanged afterwards.

Look and access
- **AC-13** Given the screens `aWelcome`, `aJournals` (with the existing line and a ticked own chip), `aTips`,
  `aDone`, `aAdmin`, `aCreated`, `aOff` and `againGeneral` in `hu`, and steps 2 and 3 in `en`, at 390 and 1280, light
  and dark, then axe reports no violations, the layout checks pass ("Létrehozom (5)" and the English step 2 fit at
  390), the chips are checkboxes in a group named "Javaslatok", and the desktop intro is a centred card.

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | | | migration on seeded users, setup, admin creates basic and admin users, `/me` fields | | upgrade from 0.7.1 is also covered by the CI upgrade test |
| AC-2 | | | seen twice (time kept), two users, 401 | | fixed clock |
| AC-3 | | redirect while `introSeen` false | | first sign-in lands on the intro; second context after it ended opens Ma | the 024 tests make their accounts with the intro unseen |
| AC-4 | tips picker (user kind × availability) | step 3 admin lists | | setup wizard → intro step 1 | `@serial` (setup wizard); availability mocked for the "on" case |
| AC-5 | | step 1 note; step 3 basic and off lists | | admin-made `hu` user | |
| AC-6 | | step changes, focus, × per step, step 4 without × | | skip on step 1 lands on Ma, seen call sent | |
| AC-7 | suggestion filter (case, spaces, language) | existing line, chips, button label and disabled state | | | journals seeded with `seedJournal` |
| AC-8 | own name rules (trim, existing, matches a suggestion or own chip) | Saját field and errors | | | |
| AC-9 | | create sequence, 409 and 500 handling, spinner | | create three, see them in Settings › Naplók | `page.route` fails the second create for the 500 case |
| AC-10 | | skip on steps 2 and 3 | | | |
| AC-11 | | done step with and without made journals | | record button opens `/record`; reload of Ma after | |
| AC-12 | | Súgó row | | open again from Settings, × back, flag unchanged (read through the API) | |
| AC-13 | | | | axe + `expectLayout` per state | parallel-safe except the setup-wizard state (`@serial`) |

Also covered: both languages for every string (i18n completeness test), the seen call failing (the user carries on,
the intro shows on the next start), a user with 12 journals (the existing line wraps, no sideways scroll).

## i18n
New keys, in both `hu` and `en`.

| Key | hu | en |
|---|---|---|
| `intro.step` | {{n}} / 4 | {{n}} / 4 |
| `intro.close` | Bemutató bezárása | Close the intro |
| `intro.skipNow` | Kihagyom most | Skip for now |
| `intro.later` | A bemutatót később a Beállításokban újra megnézheted. | You can see this intro again later in Settings. |
| `intro.welcome.title` | Üdv a Nightjarban, {{name}}! | Welcome to Nightjar, {{name}}! |
| `intro.welcome.text` | Ez a te naplód. Mondd el vagy írd le, ami foglalkoztat, és később könnyen visszatalálsz hozzá. Három rövid lépés, bármikor kihagyhatod. | This is your journal. Say it or write it down, and find it again later. Three short steps, skip them any time. |
| `intro.welcome.created` | A fiókodat a rendszergazda hozta létre. A kapott jelszót a Beállítások › Fiók alatt lecserélheted. | An admin made this account for you. You can change the password you got in Settings › Account. |
| `intro.welcome.start` | Kezdjük | Let's start |
| `intro.journals.title` | Miről vezetnél naplót? | What would you like to keep a journal about? |
| `intro.journals.text` | A naplók külön polcok, például a munkának vagy az álmoknak. Jelöld be, amelyiket kéred. Később átnevezheted vagy törölheted őket. | Journals are separate shelves, say one for work and one for dreams. Tick the ones you want. You can rename or delete them later. |
| `intro.journals.existing` | Meglévő naplóid: | Your journals: |
| `intro.journals.suggestions` | Javaslatok | Suggestions |
| `intro.journals.names.work` / `.dreams` / `.gratitude` / `.travel` / `.family` | Munka / Álmok / Hála / Utazás / Család | Work / Dreams / Gratitude / Travel / Family |
| `intro.journals.own` | Saját | Your own |
| `intro.journals.ownName` | A saját napló neve | Name of your own journal |
| `intro.journals.add` | Hozzáadás | Add |
| `intro.journals.create` | Létrehozom ({{count}}) | Create {{count}} |
| `intro.journals.createNone` | Létrehozom | Create |
| `intro.journals.failed` | Nem sikerült létrehozni: {{names}}. Próbáld újra. | Couldn't create: {{names}}. Try again. |
| `intro.tips.title` | Amit érdemes tudni | Good to know |
| `intro.tips.adminTag` | rendszergazda | admin |
| `intro.tips.recordings` / `.recordingsText` | A felvételből szöveg lesz / Mondd el, a Nightjar leírja, és később rá is kereshetsz. | Recordings turn into text / Say it, Nightjar writes it down, and you can search it later. |
| `intro.tips.recordingsOff` / `.recordingsOffText` | Felvételek / A felvételeid megmaradnak. Ha a rendszergazda bekapcsolja az átírást, szöveg is lesz belőlük. | Recordings / Your recordings are kept. Once an admin turns on transcription, they turn into text too. |
| `intro.tips.mood` / `.moodText` | Hangulat / Egy arccal jelölheted, milyen napod volt. | Mood / Mark how your day was with a face. |
| `intro.tips.photos` / `.photosText` | Fotók / Tegyél képeket a bejegyzéseidhez. | Photos / Add photos to your entries. |
| `intro.tips.search` / `.searchText` | Keresés és szűrők / Keress egy szóra, vagy szűrj napra, hangulatra, kedvencekre. | Search and filters / Search for a word, or filter by day, mood or favourites. |
| `intro.tips.settings` / `.settingsText` | Beállítások / Nyelv, világos vagy sötét megjelenés, időzóna: érdemes körülnézni. | Settings / Language, light or dark look, time zone: worth a look. |
| `intro.tips.adminOff` / `.adminOffText` | Az átírás még ki van kapcsolva / Beállítások › Átírás: itt kapcsolod be, és itt választasz helyi modellt vagy felhős szolgáltatót. | Transcription is still off / Settings › Transcription: turn it on there and pick a local model or a cloud service. |
| `intro.tips.family` / `.familyText` | Fiók a családnak / Beállítások › Felhasználók. Egymás bejegyzéseit senki sem látja, te sem. | Accounts for your family / Settings › Users. Nobody sees anyone else's entries, you neither. |
| `intro.tips.moodPhotos` / `.moodPhotosText` | Hangulat és fotók / Egy arccal jelölheted a napodat, és képeket tehetsz a bejegyzésekhez. | Mood and photos / Mark your day with a face and add photos to entries. |
| `intro.done.title` | Kész is vagy | You're all set |
| `intro.done.made` | Létrehoztuk ezeket a naplókat: | We made these journals: |
| `intro.done.switch` | Közöttük a Ma oldal tetején váltasz. | Switch between them at the top of the Today page. |
| `intro.done.record` | Első felvétel | First recording |
| `intro.done.lookAround` | Körülnézek | I'll look around |
| `settings.help.title` | Súgó | Help |
| `settings.help.intro` / `.introText` | Bemutató / Az első belépéskor látott rövid bevezető | Intro / The short intro from your first sign-in |

"Tovább" uses `common.next`; the name error uses `error.journal_name_taken` ("Ez a név már foglalt.").

## Privacy & data
- Stored: one time (`intro_seen_at`) and one flag (`created_by_admin`) per user. The journals the user ticks are
  ordinary journals.
- Nothing leaves the server; the intro calls only the app's own API.
- No journal names in logs (the journals route already logs only the route pattern).

## Open questions
None. Owner answers in D-112; data and flow details in D-117.

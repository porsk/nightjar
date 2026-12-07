# 028 Prompts (daily question)

Status: draft
Milestone: 0.8

## Why
Some days you open Nightjar and don't know where to start. A daily question takes the place of Ma's time-of-day
question and the big buttons answer it. People can add their own questions too. Owner answers D-133 to D-135,
D-138 to D-140, D-142; builds on the 0.7.2 greeting (D-112).

## Scope
In (mockup `design/alkony/021-prompts.html`, screens `pB`, `pBmorning`, `pBback`, `pFull`, `pWrite`, `pRec`,
`pEntry`, `pSet`, `pSetEmpty`, `pAdd`, `pAddErr`, `pEdit`, `pDel`, `pLib`, `pLoading`, `pEn`, `pSetEn`):
- **Ma greeting** (D-133, D-138): the hello keeps the time of day and the name, the daily question replaces only the
  question ("Jó estét, Dóra! A mai kérdés:" then the question). Buttons read "Válasz hanggal" / "Válasz írásban";
  "Másik kérdés" and "Kérdés nélkül" sit under the question. "Hangfájl feltöltése" stays as it is.
- **Back to the 0.7.2 greeting** for the rest of the day after "Kérdés nélkül" or once an entry answered it; always
  when the daily question is off (D-138).
- **Which entries carry it** (D-139): only entries started from Ma's record and write buttons while the question
  shows. The writer's × and "Kérdés nélkül" on the recorder drop it. Uploads never carry it.
- **Saved with the entry** as text: the entry page shows it as a quiet line above the text. Timeline cards, search,
  word counts and stats ignore it.
- **Settings › Kérdések** (`/settings/prompts`, D-134, D-140), for every user, after Statisztika: the on/off switch,
  "Honnan jöjjenek a kérdések?" ("Beépített és saját" / "Csak a saját", D-135), the built-in list (read only), own
  questions (add, edit, delete; up to 200 characters; no duplicates, any case).
- **Library**: 30 Hungarian and 30 English questions in five themes, from `docs/research/0.8-prompt-library.md`,
  shown in the UI language.

Out (not now): a question card (D-133 A), questions on timeline cards, searching by question, scheduling own questions
("hetente", "egy hónap múlva"), sharing questions between users, admin-managed questions, a question history page,
AI-made questions, the offline queue (M4; the API already takes the text with the entry for it).

Not here: Ma following the date while open (spec 027's `useToday()`, reused here: the question query is keyed by the
date, so a new day refetches it); "Ezen a napon" on Ma (027); the Névjegy tab (029).

## Flows

```
Ma ─► GET /me/prompt?date=D ─┬─ { text } ─► "Jó estét, Dóra! A mai kérdés:" + question
                             │              ├─ Válasz írásban ─► /write (question) ─► first save carries it ─► answered
                             │              ├─ Válasz hanggal ─► /record (question) ─► upload carries it ──► answered
                             │              ├─ Másik kérdés ──► POST /me/prompt/next ─► next question, kept for D
                             │              ├─ Kérdés nélkül ─► POST /me/prompt/dismiss ─► 0.7.2 greeting for D
                             │              └─ Hangfájl feltöltése ─► /upload (never a question)
                             └─ { text: null } (off, dismissed, answered, stale day) or error ─► 0.7.2 greeting
/write: × ─► no question (already saved: PATCH promptText null ─► Ma shows the question again)
/record: Kérdés nélkül ─► upload without it
```

## Data

Migration (the next free number when built; 0022 today, 026 and 027 may take one first):

| Change | Notes |
|---|---|
| `prompts` table: `id` uuid pk, `user_id` uuid not null → `users` on delete cascade, `text` text not null, `created_at`, `updated_at` | own questions only; built-ins are never in the DB |
| unique index `prompts_user_text` on `prompts (user_id, lower(text))` | duplicates any case, same rule as journal names (spec 015) |
| `users.daily_prompt` boolean not null default true | the switch; existing users get it on (O-46) |
| `users.prompt_source` text not null default `'all'`, check in (`all`, `own`) | "Beépített és saját" / "Csak a saját" |
| `users.prompt_date` date null, `users.prompt_ref` text null, `users.prompt_dismissed` boolean not null default false | today's pick: the day, the question's ref, "Kérdés nélkül" |
| `entries.prompt_text` text null | the question as shown; never part of `search_text` or `word_count` |
| `uploads.prompt_text` text null | carried to the new entry when the upload completes |

Refs: a built-in question is `hu-01` … `hu-30` / `en-01` … `en-30`; an own question is `own:<uuid>`.

### Library
`packages/shared/src/prompts.ts` (export `@nightjar/shared/prompts`): `promptLibrary: Record<Language, {theme:
PromptTheme; items: { id: string; text: string }[] }[]>` with the themes `today`, `you`, `people`, `lookingBack`,
`ahead` and the texts of the research doc, word for word. The questions are content, not i18n keys (the two lists are
written separately, so they can't be key pairs); theme headings are i18n keys. Ids never change once shipped; a text
can be reworded later without touching old entries, which keep their own copy.

### The daily pick
One pure function, `nextPromptRef(userId, pool, lastRef)` in `apps/server/src/modules/prompts/pick.ts`:
- **Pool:** own refs plus the built-in refs of the user's `ui_language`; with `prompt_source = 'own'` and at least one
  own question, own refs only.
- **Order:** each user has a fixed cycle: refs sorted by `sha256("<userId>:<ref>")` (then by ref). `next` is the first
  ref after `lastRef`'s place in the cycle, wrapping round; with no `lastRef`, the first in the cycle. So no question
  repeats before the whole pool came up, every user gets a different order, and adding or removing a question only
  slots it in or out of the cycle.
- **Kept for the day:** the first read of day D with `prompt_date ≠ D` stores `prompt_date = D`,
  `prompt_ref = next(pool, prompt_ref)`, `prompt_dismissed = false` (a conditional update, so two tabs can't pick
  twice). Later reads of D return the stored ref, so adding an own question mid-day never changes today's question.
- **Still valid?** A stored ref that is no longer in the pool (own question deleted, UI language or source switched)
  is replaced with `next(pool, ref)` on the next read. An edited own question shows its new text.

## API

| Route | Answer |
|---|---|
| `GET /api/v1/me/prompt?date=D` (new) | `{ text }`: today's question, or `text: null` when the switch is off, D is dismissed, D is answered (the user has an entry with `entry_date = D` and `prompt_text` set, any journal), or D is before the stored `prompt_date` (a stale tab; nothing is written). 400 `invalid_request` for a bad or future date (user's time zone). 401 without a session |
| `POST /api/v1/me/prompt/next` `{ date }` (new) | `{ text }`: stores and returns `next(pool, current)`. On an off, dismissed, answered or stale day: `{ text: null }`, nothing changes. With one question in the pool, the same one |
| `POST /api/v1/me/prompt/dismiss` `{ date }` (new) | 204; sets `prompt_date = D`, `prompt_dismissed = true`. A stale day changes nothing |
| `GET /api/v1/prompts` (new) | `{ prompts: [{ id, text, createdAt }] }`, the caller's own, oldest first |
| `POST /api/v1/prompts` `{ text }` (new) | 201 with the prompt. Text trimmed, 1 to 200 characters, else 400 `invalid_request`; a duplicate of an own question (any case) 409 `prompt_taken` |
| `PATCH /api/v1/prompts/:id` `{ text }` (new) | 200; same rules (a case-only change of the same row is fine); another user's, unknown or malformed id 404 `prompt_not_found` |
| `DELETE /api/v1/prompts/:id` (new) | 204; 404 as above. Entries keep their `prompt_text` |
| `POST /api/v1/entries` (changed) | takes `promptText` (trimmed, 1 to 200) |
| `PATCH /api/v1/entries/:id` (changed) | takes `promptText: null` only (the writer's ×); a string is 400 |
| `GET /api/v1/entries/:id` and other entry answers (changed) | add `promptText` (string or null). Timeline items don't change |
| `POST /api/v1/uploads` (changed) | takes `promptText` with `entryDate` (new entry) only; with `entryId` 400 `invalid_request`. `complete` writes it to the new entry |
| `GET /api/v1/me`, `PATCH /api/v1/me/settings` (changed) | `dailyPrompt` boolean, `promptSource` `'all' \| 'own'` |

- Shared schemas in `packages/shared`: `promptMaxLength = 200`, `promptTextSchema`, `promptSourceSchema`,
  `ownPromptSchema`, `ownPromptsResponseSchema`, `savePromptSchema`, `dailyPromptSchema` (`z.strictObject({ text:
  z.string().nullable() })`), `promptDaySchema` (`{ date: entryDateSchema }`); `createEntrySchema`,
  `updateEntrySchema`, `entryResponseSchema`, `createUploadSchema`, `meResponseSchema`, `settingsPatchSchema` extended.
- The server never checks that `promptText` is one of the user's questions: it is the user's own text, and the later
  offline queue must be able to send it as is.
- Rate limits: the global limit.

## Web behaviour

### Ma (`pB`, `pBmorning`, `pBback`, `pFull`, `pEn`)
- `promptQuery(today)` (key `['prompt', date]`, `today` from 027's `useToday()`) runs when `me.dailyPrompt`; `app-client.ts` starts it with Ma's other
  start-up queries after `/me` (spec 023 AC-6 still holds). Off: no request.
- **Question shows:** `p.pgreet-l` with the bulb icon and `home.prompt.hello.<period>` (same `greetingPeriod` as
  today), then `h1.greet` with the question, then "Másik kérdés" (shuffle icon) and "Kérdés nélkül" (× icon) as text
  buttons, then the record button and label `home.prompt.record`, the write button `home.prompt.write`, upload as
  today. Phone: left aligned; desktop: centred in the hero (`pB` desktop).
- **No question** (`text: null`, off, or the request failed): the 0.7.2 greeting and labels, exactly as today. A
  failure shows nothing red.
- **Loading:** until the answer is there, the greeting's place holds one `Skeleton` bar (200 ms rule, spec 022) and the
  buttons keep their 0.7.2 labels.
- **Másik kérdés:** `BusyButton`; success swaps the question in place (the greeting block is `aria-live="polite"`,
  focus stays on the button). **Kérdés nélkül:** `BusyButton`; success shows the 0.7.2 greeting and moves focus to
  its `h1` (`tabIndex={-1}`). On failure of either: the question stays and `error.generic` shows under the buttons.
- Record and write pass the question in router state (`{ prompt: text }`) to `/record` and `/write`. Nothing else
  passes it: "Inkább írok"/"Felvétel indítása" in the 0.7.2 greeting, the desktop "Új felvétel", `/record?entry=`,
  `/upload`, editing from the entry page. A reload of `/write` or `/record` drops it.
- After an entry is saved with a question, after × removes one, and after a settings change of `dailyPrompt` or
  `promptSource`, the client invalidates `['prompt']`.

### Writer (`pWrite`)
- Shows `.pline` above the paper when it opened with a question, or the entry already has `promptText`: "A mai
  kérdés", the text, and an × button named "Kérdés eltávolítása".
- The first save (spec 002 autosave, or a photo) sends `promptText`. × before that: nothing is sent. × after that:
  `PATCH promptText: null`. Either way the line goes and does not come back in this writer.

### Recorder (`pRec`)
- With a question: `.precq` above the timer: "A mai kérdés", the text, and a "Kérdés nélkül" text button (enabled while
  recording or paused). The upload sends `promptText` with the new entry unless "Kérdés nélkül" was pressed, which hides
  the block.

### Entry page (`pEntry`)
- `p.pask` with the bulb icon above the body: a visually hidden "Kérdés: " then the text. No question: nothing.

### Settings › Kérdések (`pSet`, `pSetEmpty`, `pAdd`, `pAddErr`, `pEdit`, `pDel`, `pLib`, `pLoading`, `pSetEn`)
- Tabs: `['general', 'journals', 'stats', 'prompts', 'transcription', 'users', 'account']` (029 appends `about`).
  Basic users: Általános, Naplók, Statisztika, Kérdések, Fiók. The row scrolls with the fade on the phone (existing
  `stabs fade`).
- Group 1: switch "Napi kérdés a Ma oldalon" with its text (`role="switch"`, saves `dailyPrompt` at once, same save and
  rollback as General). Group row 2: "Honnan jöjjenek a kérdések?" `Segmented` (`all` / `own`), the hint (`pSetEmpty`
  text when `own` and no own questions, else the "30 magyar és 30 angol" text), and the "Beépített kérdések
  megnézése" button. Both rows stay usable while the switch is off.
- "Saját kérdések" header with its line and "Új kérdés". Rows are buttons named "Kérdés szerkesztése: {{text}}"; they
  open the edit dialog. Empty: the bulb block "Még nincs saját kérdésed". Loading: `RowsSkeleton` (200 ms rule).
  Failure: `error.generic` with retry, like the journals list.
- **New / edit dialog** (`Dialog`, wide): textarea "Kérdés" with `maxLength` 200 and a live counter "{{count}} / 200";
  Mentés (`BusyButton`), Mégse. Empty after trim: `field.error.required`; 409: `error.prompt_taken` on the field
  (`aria-invalid`, `aria-describedby`). Edit adds "Kérdés törlése" (danger line) above the actions.
- **Delete** (`Dialog role="alertdialog"`): "Törlöd ezt a kérdést?", the question in quotes, the keep line, Törlés /
  Mégse. Success closes both dialogs and refreshes the list.
- **Built-in list** (`Dialog`, wide, × close): title, "30 kérdés. …" line, then the five themes as `h3` with a `ul`
  each, all 30 of the UI language.

### Existing tests
E2E helpers `createAdmin` and `createAccount` get `dailyPrompt = false` (like `introSeen`), so the 0.7.2 greeting and
button names other specs use stay; 028 tests turn it on. A DB helper `setTodayPrompt(username, date, ref)` fixes the
pick. The web `me` fixture gets `dailyPrompt: false, promptSource: 'all'`. Tests that list Settings tabs (spec 011,
015, 025 AC-8) and the exact keys of `/me` or entries are updated.

## Acceptance criteria

Library and pick
- **AC-1** Given `promptLibrary`, then each language has 30 questions in the five themes in the research doc's order,
  ids `hu-01` … `hu-30` and `en-01` … `en-30` are unique, every text is at most 80 characters and equals the research
  doc's line.
- **AC-2** Given `nextPromptRef` with a fixed user id, then walking a 30-ref pool from no ref gives all 30 refs before
  the first repeats; the same inputs give the same ref; two user ids give different cycles; adding a ref to the pool
  keeps `next(pool, r)` the same for every `r` whose successor isn't the new ref; a ref missing from the pool still
  gets a successor; a one-ref pool returns that ref.

API (real Postgres, fixed clock, user time zone Europe/Budapest)
- **AC-3** Given a `hu` user, when they call `GET /me/prompt` for D at 07:40 and at 21:14, then both give the same
  `hu-` question; D+1 gives a different one; an `en` user gets an `en-` question; a future date or "2026-02-30" gives
  400; a date before the stored day gives `text: null` and changes nothing; no session gives 401.
- **AC-4** Given today's question was read, when the user adds an own question, then today's question doesn't change;
  given `promptSource: 'own'` and two own questions, then every day's question is one of them; with `own` and none, a
  built-in one; when today's question is an own question that gets deleted, the next read gives another; when it gets
  edited, the new text; when the UI language switches, a question of the new language.
- **AC-5** Given a pool of at least 2, when the user calls `POST /me/prompt/next`, then the answer differs from the
  question before and `GET` returns it for the rest of D; on a dismissed or answered day it gives `text: null` and
  the stored state is unchanged.
- **AC-6** Given `POST /me/prompt/dismiss` for D, then `GET` for D gives `text: null` and D+1 gives a question;
  given `dailyPrompt: false`, `GET` gives `text: null`.
- **AC-7** Given today's question, when the user creates an entry for D with `promptText`, then the entry answer has
  it, `GET /me/prompt` for D gives `text: null`, the timeline item has no question, search for a word that is only in
  the question finds nothing and `word_count` counts only the body; `PATCH promptText: null` removes it and the
  question is back; `POST` with an empty `promptText` or 201 characters, and `PATCH` with a string, give 400.
- **AC-8** Given `POST /uploads` with `entryDate` and `promptText`, when it completes, then the new entry has the
  text and D counts as answered; with `entryId` and `promptText`, 400; without `promptText`, the entry has none.
- **AC-9** Given user U and user V, then U's `GET /prompts` lists only U's own, oldest first; `POST` trims and gives
  201; "mire voltam ma büszke a munkában?" next to "Mire voltam ma büszke a munkában?" gives 409 `prompt_taken`; 200
  characters pass, 201 and "  " give 400; `PATCH` to another own question's text (any case) gives 409, a case-only
  change of the same one 200; `PATCH`/`DELETE` of V's id, an unknown or malformed id give 404 `prompt_not_found`;
  after `DELETE`, U's entry with that question still has its `promptText`; no session gives 401.
- **AC-10** Given a 0.7.4 database with a user, when the migration runs, then `/me` gives `dailyPrompt: true` and
  `promptSource: 'all'`; `PATCH /me/settings` saves both; `promptSource: 'mine'` gives 400.
- **AC-11** Given a marker in an own question and in `promptText` through every route above, then the marker appears
  nowhere in the captured logs.

Ma (fixed clock Thursday 2026-11-26, Europe/Budapest, today's pick `hu-02`)
- **AC-12** Given 21:14 and a user named Dóra, then Ma shows "Jó estét, Dóra! A mai kérdés:", the `h1` "Mi volt ma a
  legjobb öt perc?", "Másik kérdés", "Kérdés nélkül", the record button named "Válasz hanggal", "Válasz írásban" and
  "Hangfájl feltöltése"; at 07:40 "Jó reggelt, Dóra! A mai kérdés:" with the same question; at 13:00 "Jó napot,
  Dóra! A mai kérdés:"; given the question dismissed and Ma open at 23:58, when the clock passes midnight, then the
  new day's question shows.
- **AC-13** Given the question shows, when the user presses "Kérdés nélkül", then Ma shows "Jó estét, Dóra! Milyen
  volt a napod?" with "Felvétel indítása" and "Inkább írok", focus is on the `h1`, and a reload shows the same; given
  the switch off, Ma shows the 0.7.2 greeting and makes no `/me/prompt` request.
- **AC-14** Given the question shows, when the user presses "Másik kérdés", then another question replaces it and a
  reload keeps the new one; when the request fails, the old question stays and `error.generic` shows; when
  `/me/prompt` fails, Ma shows the 0.7.2 greeting and no error; while it is pending past 200 ms, a `Skeleton` bar holds
  the greeting's place.

Answering
- **AC-15** Given the question shows, when the user presses "Válasz írásban", then the writer shows "A mai kérdés" with
  the question and the × "Kérdés eltávolítása"; after typing and "Kész", the entry page shows the question line above
  the text (accessible text "Kérdés: Mi volt ma a legjobb öt perc?"), the timeline card shows no question, and Ma shows
  the 0.7.2 greeting.
- **AC-16** Given the writer opened with the question, when the user presses × before typing, then the saved entry has
  no question and Ma still shows it; when they press × after the first save, then `promptText` is cleared, the entry
  page has no line and Ma shows the question again; given "Inkább írok" (0.7.2 greeting) or editing an entry without
  a question, the writer shows no line.
- **AC-17** Given the question shows and the fake mic, when the user presses "Válasz hanggal" and stops after 3 s, then
  the recorder showed "A mai kérdés" with the question and "Kérdés nélkül", the new entry's page shows the question
  line, and Ma shows the 0.7.2 greeting.
- **AC-18** Given the recorder opened with the question, when the user presses "Kérdés nélkül" and stops, then the
  block is gone, the upload request has no `promptText`, the entry has no question and Ma still shows it; given
  `/record?entry=…`, no block shows.
- **AC-19** Given the question shows, when the user uploads a file from "Hangfájl feltöltése", then the upload request
  has no `promptText`, the entry has no question and Ma still shows it.

Settings
- **AC-20** Given a basic user, then the Settings tabs are Általános, Naplók, Statisztika, Kérdések, Fiók; given an
  admin, Általános, Naplók, Statisztika, Kérdések, Átírás, Felhasználók, Fiók; `/settings/prompts` shows the switch
  on, "Beépített és saját" picked, the "30 magyar és 30 angol" hint, the library button, and the own questions in
  order (the `pSet` fixture).
- **AC-21** Given the Kérdések tab, when the user turns the switch off, then `dailyPrompt` is saved and Ma shows the
  0.7.2 greeting; when it fails, the switch goes back and `settings.saveFailed` shows; given "Csak a saját" and no own
  questions, the hint reads "Amíg nincs saját kérdésed, a beépítettekből kapsz." and the empty block shows (`pSetEmpty`).
- **AC-22** Given "Új kérdés", when the user types 42 characters, then the counter reads "42 / 200" and the field
  takes no more than 200; Mentés adds the row; "mire voltam ma büszke a munkában?" next to the existing one shows "Ez a
  kérdés már szerepel a saját kérdéseid között." on the field with `aria-invalid`; only spaces shows
  `field.error.required`.
- **AC-23** Given an own question, when the user opens its row, edits and saves, then the row shows the new text; when
  they press "Kérdés törlése", then the alert dialog shows "Törlöd ezt a kérdést?", the question in quotes and "A
  korábbi bejegyzéseknél, amelyek erre válaszoltak, a kérdés megmarad."; Törlés removes the row, and an entry that
  answered it still shows the question on its page.
- **AC-24** Given "Beépített kérdések megnézése", then the dialog lists 30 questions under "A mai nap", "Te magad",
  "Emberek", "Visszanézve", "Előre" in `hu`, and the English list under the English headings in `en`; × closes it.
- **AC-25** Given the own questions request pending past 200 ms, then the list shows `RowsSkeleton` with `aria-busy`
  and one hidden "Betöltés…" (`pLoading`); given it fails, `error.generic` with retry.

Quality
- **AC-26** Given `en` (`pEn`, `pSetEn`), then Ma shows "Good evening, Dóra. Today's question:", "Another question",
  "No question", "Answer by voice", "Answer in writing", and Settings shows "Questions", "Daily question on Today",
  "Built-in and my own" / "Only my own", "My questions", "New question"; every new key exists in `hu` and `en`.
- **AC-27** Given `pB`, `pBmorning`, `pBback`, `pWrite`, `pRec`, `pEntry`, `pSet`, `pSetEmpty`, `pAdd`, `pAddErr`,
  `pEdit`, `pDel`, `pLib`, `pLoading`, `pEn`, `pSetEn` (and `pFull` once 027 is in) at 390 and 1280, light and dark,
  then axe reports no violations and the layout checks pass: the tab row scrolls with the fade at 390, and an 80- and
  a 200-character question wrap inside Ma's hero, the writer line and the recorder without overflow.

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | library shape and text vs research doc | | | | shared package; the test reads the research doc |
| AC-2 | `nextPromptRef` table | | | | fixed user ids |
| AC-3 | | | morning/evening/next day, hu/en, bad and future dates, stale day, 401 | | `now` injected |
| AC-4 | | | add mid-day, own only, own with none, delete, edit, language switch | | |
| AC-5 | | | next, dismissed and answered days | | |
| AC-6 | | | dismiss, next day, off | | |
| AC-7 | `createEntrySchema`, `updateEntrySchema` cases | | create, answered, timeline, search, word count, PATCH null and 400s | | |
| AC-8 | `createUploadSchema` cases | | upload with/without, with `entryId` | | spec 021 upload helpers |
| AC-9 | `promptTextSchema` | | CRUD, 409 any case, 404 cross-user, delete keeps entry text | | table-driven |
| AC-10 | | | migration on a seeded 0.7.4 schema, settings PATCH | | CI upgrade test covers the real upgrade |
| AC-11 | | | marker through all routes | | spec 007 log capture helper |
| AC-12 | hello keys per period | greeting with a mocked prompt, three periods | | evening on the phone; over midnight | `page.clock` + `setTodayPrompt`; 027's `runFor` pattern |
| AC-13 | | dismiss, off makes no request | | dismiss, reload | |
| AC-14 | | next, next fails, prompt fails, pending | | next, reload | `page.route` for failures |
| AC-15 | | writer line from router state | | write, Kész, entry page, timeline, Ma | |
| AC-16 | | × before and after the first save | | × after save, Ma shows it again | |
| AC-17 | | recorder block | | fake mic, entry line, Ma | `fake-mic` spec |
| AC-18 | | "Kérdés nélkül" hides the block, `?entry=` | | request body has no `promptText` | `page.waitForRequest` |
| AC-19 | | | | upload request body, entry, Ma | spec 021 fixture file |
| AC-20 | | tab order per role, tab content | | basic user opens Kérdések | |
| AC-21 | | switch save and rollback, empty hint | | switch off, Ma greeting | |
| AC-22 | | counter, maxLength, 409, required | | add, duplicate | |
| AC-23 | | edit, delete dialog | | delete keeps the entry's question | |
| AC-24 | | library hu and en | | | |
| AC-25 | | skeleton, failure | | | |
| AC-26 | | | | en Ma and Settings | i18n completeness test |
| AC-27 | | | | axe + `expectLayout` per screen; side-by-side review page against mockup 021 | parallel-safe |

Also covered: both languages, phone and desktop, a pool of one ("Másik kérdés" returns the same), two tabs reading a
new day at once (one pick), an entry moved to another date after answering (D counts as not answered again).

## i18n
New keys, in both `hu` and `en`. Questions and their ids are library data, not keys.

| Key | hu | en |
|---|---|---|
| `home.prompt.hello.morning` / `.afternoon` / `.evening` | Jó reggelt, {{name}}! A mai kérdés: / Jó napot, {{name}}! A mai kérdés: / Jó estét, {{name}}! A mai kérdés: | Good morning, {{name}}. Today's question: / Good afternoon, {{name}}. Today's question: / Good evening, {{name}}. Today's question: |
| `home.prompt.record` / `.write` | Válasz hanggal / Válasz írásban | Answer by voice / Answer in writing |
| `home.prompt.another` / `.skip` | Másik kérdés / Kérdés nélkül | Another question / No question |
| `prompt.today` | A mai kérdés | Today's question |
| `prompt.remove` | Kérdés eltávolítása | Remove the question |
| `prompt.entryLabel` | Kérdés: | Question: |
| `settings.tabs.prompts` | Kérdések | Questions |
| `prompts.daily` / `.dailyText` | Napi kérdés a Ma oldalon / Minden nap egy kérdés, ha nem tudod, hol kezdd. A köszönés kérdése helyett jön. | Daily question on Today / One question a day, in case you don't know where to start. It takes the place of the greeting's question. |
| `prompts.source` / `.sourceAll` / `.sourceOwn` | Honnan jöjjenek a kérdések? / Beépített és saját / Csak a saját | Where do questions come from? / Built-in and my own / Only my own |
| `prompts.sourceHint` / `.sourceHintEmpty` | A beépített kérdések a felület nyelvén jönnek: 30 magyar és 30 angol. / Amíg nincs saját kérdésed, a beépítettekből kapsz. | Built-in questions come in the app language: 30 in English and 30 in Hungarian. / Until you have one of your own, you get built-in ones. |
| `prompts.seeLibrary` | Beépített kérdések megnézése | See the built-in questions |
| `prompts.own` / `.ownText` | Saját kérdések / Csak te látod őket. Ugyanúgy jönnek, mint a beépítettek. | My questions / Only you can see them. They come up just like the built-in ones. |
| `prompts.new` / `.editLabel` | Új kérdés / Kérdés szerkesztése: {{text}} | New question / Edit question: {{text}} |
| `prompts.empty.title` / `.text` | Még nincs saját kérdésed / Írj olyat, amit szívesen kérdeznél magadtól. Hetente egyszer, egy hónap múlva, bármikor. | No questions of your own yet / Write one you'd like to ask yourself. Once a week, a month from now, any time. |
| `prompts.field` / `.counter` | Kérdés / {{count}} / {{max}} | Question / {{count}} / {{max}} |
| `prompts.editTitle` / `.delete` | Kérdés szerkesztése / Kérdés törlése | Edit question / Delete question |
| `prompts.deleteTitle` / `.deleteQuote` / `.deleteKeep` | Törlöd ezt a kérdést? / „{{text}}” / A korábbi bejegyzéseknél, amelyek erre válaszoltak, a kérdés megmarad. | Delete this question? / "{{text}}" / Entries that answered it keep the question. |
| `prompts.deleteConfirm` | Törlés | Delete |
| `prompts.library.title` / `.lead` / `.close` | Beépített kérdések / {{count}} kérdés. A napi kérdés ezek és a saját kérdéseid közül jön. / Bezárás | Built-in questions / {{count}} questions. The daily question comes from these and your own. / Close |
| `prompts.themes.today` / `.you` / `.people` / `.lookingBack` / `.ahead` | A mai nap / Te magad / Emberek / Visszanézve / Előre | Today / You / People / Looking back / Ahead |
| `error.prompt_taken` | Ez a kérdés már szerepel a saját kérdéseid között. | This question is already in your list. |

`home.greeting.*`, `home.record` and `home.write` stay for the 0.7.2 greeting.

## Accessibility
- Ma: the question is the page's `h1`; the hello line is a `p` before it; icons `aria-hidden`; the greeting block is
  `aria-live="polite"`. Focus rules as in Web behaviour.
- The writer's × and the recorder's "Kérdés nélkül" are real buttons with text names. The entry page line reads
  "Kérdés: …" to a screen reader.
- The switch is `role="switch"` with `aria-checked`, named by its title. The counter is tied to the field with
  `aria-describedby`; errors use the existing field error pattern.

## Privacy & data
- New: own questions (per user, never shown to anyone else, admins included; deleted with the user), a copy of the
  question on entries and pending uploads, and today's pick on the user row.
- Own questions and `promptText` are journal text: never logged (routes log the pattern, status and ids only), not in
  metrics, not in stats, not in search.
- Nothing leaves the server. The built-in library ships in the image.

## Open questions
- **O-46 Default for the switch.** The mockups draw it on; no answer says the default. A: on for everyone, existing
  users too (they see the question after the update). B: on for new accounts, off for existing ones. **Recommend A**,
  like the look-backs switch (D-132); the 0.8 what's-new notes (029) can mention it.
- **O-47 The library text.** `docs/research/0.8-prompt-library.md` is marked "draft for the owner". A: ship the 30 + 30
  as written. B: the owner edits the lists first. **Recommend A**; wording can change later without touching old
  entries (they keep their own copy), ids stay.
- **O-48 Cap on own questions (suggestion, not drawn).** A: no cap, the global rate limit is enough. B: a cap (for
  example 500) with an error message. **Recommend A** for a personal app.

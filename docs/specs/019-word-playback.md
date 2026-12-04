# 019 Word-highlight playback

Status: done
Milestone: 0.7

## Why
While a recording plays, the owner wants to see which word is being spoken, and tap a word to jump there (S-11,
D-89). Reading along makes long voice entries easier to check and fix.

## Scope
In (mockup: `design/alkony/018-playback.html`, screens `hlA`, `seek`, `paused`, `follow`, `notimings`, `editA`,
`two`, `cloud`; screenshots in `design/alkony/screenshots/018/`; owner answers D-90):
- **Word times are stored** with every new transcript: start and end of each word of the text.
  - Soniox: real times from its tokens, joined into words.
  - Gladia: real times from its words, shifted by the part's start when a long recording was split.
  - Local Whisper: estimated inside each VAD phrase (sherpa-onnx gives no word times for Whisper).
- **Highlight:** on the entry page, while a recording plays, a mark sits on the current word only (look `hlA`).
  When paused, a thin line stays under the word where it stopped (`paused`).
- **Tap a word** to seek there and play (`seek`). On desktop, hovering a word shows its time.
- **Follow:** the page keeps the spoken word in view until the user scrolls; then a "Vissza a lejátszáshoz" pill
  brings it back (`follow`).
- **One recording plays at a time** (`two`): starting one pauses the others, which keep their place and mark.
- **Edits keep the highlight** (`editA`): saving an edited transcript re-aligns the times with a word diff.
- **No timings** (`notimings`): transcripts from before 0.7 (and very long ones) play as today, with no mark and no
  tapping; the recording menu says "Átírás újra" adds them. No backfill.
- **Cloud transcripts** look the same (`cloud`).

Out (not now): highlight looks B and C (karaoke, sentence tint), timings for old transcripts without transcribing
again, a forced aligner or a second model for local timing, word times on the timeline, Ma or search, playback
speed, a mini player that keeps playing across pages, highlighting while editing, speaker labels, confidence colours.

## Flows

```
Transcribe job ──► engine ──► { text, wordTimes | null } ──► transcripts.text + word_times (together)

Entry page  [▶ ───●──── 1:17 / 1:48 ⋯]
            Ma reggel korán keltem, … megnéztük a [lakást] a Duna-parton …
               tap "költözés" ──► seek 0:09 and play
               user scrolls away ──► [↓ Vissza a lejátszáshoz] ──► scroll back, follow again

Edit transcript ──Mentés──► PATCH text ──► server diffs old words vs new ──► new word_times
⋯ menu (no timings) ──► "Átírás újra" · "Az új átiratban a lejátszás a szavakat is követi."
```

## Data

Migration `0017_word_times` (the next free number when it is built):

| Change | Notes |
|---|---|
| `transcripts.word_times integer[]`, nullable, no default | `null` = no timings. Existing rows stay `null`; nothing backfills them |

**Format** (D-97): a flat list of milliseconds from the start of the recording, two per word: `[start0, end0, start1,
end1, …]`. The words are the transcript `text` split on whitespace (shared helper `splitWords` in `packages/shared`,
the same on server and web; punctuation stays on its word). Rules the server keeps every time it writes:
- the length is exactly twice the number of words, or the value is `null`;
- every value is between 0 and the recording's duration; each start ≤ its end; starts never go down;
- at most 50,000 words (100,000 numbers); a longer transcript stores `null`. A 3 hour recording is about 25,000
  words, about 400 KB of JSON.
- an empty text stores `null`.

`text` and `word_times` are always written in the same statement, so they can't drift apart.

## Server behaviour

### Engines
`TranscriptResult` gets `wordTimes: number[] | null` next to `text`. The job writes both into `transcripts` in its
existing insert / upsert; the `setWhere` that protects edited text protects the times too, and `replaceEdited`
replaces both.

A shared server helper, **`timesFromPieces(text, pieces)`**, turns timed pieces of text from a vendor into our word
times by character position (D-98): it walks the text's words and the pieces' characters with all whitespace left
out; a word gets the start of the first piece character inside it and the end of the last one. Words it can't place
(the vendor's text differs, a piece has no times) get times spread between their placed neighbours by character
length (the same fill rule as re-alignment). If no word can be placed, the result is `null`.

- **Soniox** (`stt-async-v6`): `GET /transcriptions/{id}/transcript` already gives `tokens[]` with `text`,
  `start_ms`, `end_ms`. The tokens are sub-word pieces ("Hel", "lo") with their own leading spaces. `poll` returns
  them as pieces; tokens without numeric times are skipped. The text stays Soniox's `text` as today.
- **Gladia** (`solaria-1`): `result.transcription.utterances[].words[]` with `word`, `start`, `end` in seconds.
  `poll` returns them as pieces (seconds × 1000, rounded). The text stays `full_transcript`.
  <!-- assumption: Gladia's words, joined without whitespace, match full_transcript without whitespace apart from rare normalisation; the fill rule covers the rest -->
- **Split recordings** (any provider with `maxAudioMs`, today Gladia over 135 min): `makeParts` also returns each
  part's `startMs` (the cut time it already computes). The cloud transcriber shifts every piece of part N by that
  start before joining, so the parts' pieces line up with the joined text.
- **`PollResult`** `done` gets optional `pieces: { text, startMs, endMs }[]`. A provider that sends none gives
  `wordTimes: null`.
- **Local Whisper (sherpa-onnx):** the child process already splits clips over 25 s at VAD pauses and decodes each
  segment. It now also returns, per segment, its start and end in ms (from the VAD segment's `start` sample and its
  length) and the segment's text. Clips of 25 s or less are still decoded whole, and the VAD runs over them only to
  find where speech is. The parent estimates the times with a pure function **`estimateWordTimes`** (D-98):
  - long clips: each segment's words share that segment's span by character length (each word gets at least one
    character's share, so "," or "–" can't get zero time);
  - short clips: the speech spans the VAD found are laid end to end with the pauses cut out, the whole text is
    spread over that speech time by character length, and the result is mapped back to real time; with no speech
    found, over the whole clip;
  - segments with empty text are skipped; the joined text is exactly what is stored today.
  Expected error: a few hundred ms per word. Unverified on the owner's clips.
- **Fake transcriber** (tests): `FakeTranscriberOptions` gets `wordTimes?: number[] | null`. By default the fake
  spreads its words evenly over the audio's `durationMs` (deterministic). `null` returns no timings; an array is
  returned as is. The cloud test server (`test/support/cloud-server.ts`) gives Soniox tokens `start_ms` / `end_ms`
  and Gladia `utterances[].words[]`, spread evenly over the part, with a behaviour switch to leave them out.
- Seeding: `seedRecording` in `e2e/support/server.ts` takes `transcript.wordTimes`.

### Re-alignment on edit
`PATCH /api/v1/recordings/:id/transcript` keeps its body (`{ text }`) and now also writes `word_times` in the same
update (D-99):
- The old text's words and the new text's words are diffed as word lists (exact string match), with the `diff`
  package (jsdiff 9.0.0, BSD-3-Clause, AGPL-compatible, checked 2026-12-04; `diffArrays` with `maxEditLength`).
  <!-- assumption: diffArrays honours maxEditLength and returns undefined past it, as the other jsdiff functions do -->
- Unchanged words keep their exact times. A run of removed old words replaced by a run of new words: the new words
  share the removed run's span (first start to last end) by character length. Pure insertions share the gap
  between the end of the word before and the start of the word after (0 and the recording's duration at the
  edges). Removed words drop out with their times.
- If the old `word_times` is `null`, the new one stays `null`. The diff also gets 300 ms (jsdiff 9.0.0 has a `timeout` option next to `maxEditLength` for `diffArrays`; it returns `undefined` when it runs out): the diff runs on the server's event loop, so a PATCH must never hold it up for seconds, and the times become `null` as for the cutoff. If the edit changes more than 2,000 words (the diff
  gives up), the times become `null`: the transcript keeps no highlight until it is transcribed again.
- The answer (`transcriptSchema`) includes the new `wordTimes`.

### API
- `transcriptSchema` (shared) gets `wordTimes: z.array(z.number().int().nonnegative()).nullable()`. It is part of
  every transcript the recordings routes return: `GET /api/v1/entries/:id/recordings` (the entry page),
  `PATCH …/transcript` and `POST …/retranscribe`. All three are entry-page calls.
- Timeline, day, search, journals and the live events never carry word times (none of them carries a transcript
  today; this stays so). Authorization is unchanged (another user's recording is 404).
- Response size: the times are sent as plain numbers; the 50,000-word cap keeps one transcript's times under
  about 1 MB of JSON.

### Logs
No change: transcripts and word times are never logged; vendor bodies are never read into errors (spec 010).

## Web behaviour

- **Words:** the transcript paragraph (`p.tr`) renders the text as word spans split with the shared `splitWords`,
  with the original whitespace between them kept as text, so the paragraph's text and line breaks are exactly what
  they are today. The spans are built once per transcript text (memoised); moving the mark never re-renders them.
- **Timed or not:** a transcript is timed when `wordTimes` is not `null`. Untimed transcripts render as plain text,
  with no spans, no click handling, no pointer cursor.
- **Current word:** the last word whose start is at or before `currentTime` (binary search over the starts). It
  stays current through pauses until the next word starts, and has none before the first word.
  - While playing: updated on every animation frame (`requestAnimationFrame`, stopped while paused).
  - While paused: updated on `seeked` and `timeupdate` (so the slider and tests can move it).
  - Only the old and new spans change their class (refs into the memoised list).
- **Look** (`hlA`, `paused`): playing, the current word gets the amber mark (background, rounded, text keeps at
  least 4.5:1 contrast in both themes). Paused mid-way, the mark turns into a thin amber line under that word. At
  the end of the recording, and before the first play, no mark.
- **Screen readers** (D-100): the mark is visual only (a class; no `aria-current`, no live region), so a screen
  reader reads the paragraph as the plain transcript and isn't interrupted every word. Words are not Tab stops; the
  player's play button and slider stay the keyboard way to play and seek.
- **Tap / click a word** (`seek`): seeks to the word's start and plays (also from paused, and also on a recording
  that wasn't playing). A click that ends a text selection (non-empty selection inside the paragraph) doesn't seek.
  A small time bubble ("0:09") shows above the tapped word for about a second (hidden from screen readers).
- **Hover** (desktop, `(hover: hover)` only): a soft bubble with the word's start time over the hovered word, hidden
  from screen readers, and a pointer cursor on timed words.
- **One at a time** (`two`): a `play` listener on the document (capture phase) pauses every other `<audio>` on the
  page. The paused one keeps its position and its thin line.
- **Follow** (`follow`): while a recording plays and following is on, when the current word leaves the visible
  part of the scroll area (the page on phone, the reading pane on desktop, minus the sticky header and the bottom
  tab bar), the area scrolls so the word sits about a third from the top; smooth, or instant with
  `prefers-reduced-motion`. A user scroll turns following off: a `wheel`, `touchmove`, or a scroll key (arrows, Page
  Up/Down, Home, End, Space outside buttons and fields) during playback. Scrolls the app makes itself don't count.
- **"Vissza a lejátszáshoz"** pill: a button fixed at the bottom centre of the scroll area (above the tab bar),
  shown while following is off, the recording is playing, and the current word is out of view. Pressing it
  scrolls back to the word and turns following on again. It hides when the word comes back into view by itself,
  when playback pauses or ends, or when the user taps a word (which turns following on). It never takes focus by
  itself.
- **No timings** (`notimings`): the player works as today. In the recording "⋯" menu, "Átírás újra" gets a second
  line "Az új átiratban a lejátszás a szavakat is követi." when the recording has a transcript whose `wordTimes`
  is `null` (shown under the existing reasons the item may be disabled). An edited transcript still asks the
  existing "Felülírjuk a javításaidat?" confirm.
- **After an edit** (`editA`): when the edit is saved, the card uses the `wordTimes` from the PATCH answer, so the
  fixed words highlight right away. While the edit box is open there is no highlight.
- **While transcribing again** the old text (`tr old`) keeps its old times until the new transcript arrives.

## Acceptance criteria

Storing times (engines)
- **AC-1** Given the fake transcriber and a 10 s recording, when the job finishes, then `transcripts.word_times` has two numbers per word of the stored text, all between 0 and 10,000, starts never going down, each start ≤ its end; given the fake told `wordTimes: null`, then `word_times` is `null`.
- **AC-2** Given Soniox tokens " Ma", " reg", "gel", " ko", "rán", " kel", "tem." with times, when they are turned into word times for "Ma reggel korán keltem.", then "reggel" starts at " reg"'s start and ends at "gel"'s end, and every word follows its tokens; a token without times is skipped and its word still gets a time between its neighbours.
- **AC-3** Given Gladia words in seconds, then the word times are their ms values; given a recording split in two parts with the cut at 4 s, then the second part's first word starts at 4,000 ms plus its own start, and the joined times line up with the joined text.
- **AC-4** Given VAD segments (0–2,000 ms "Ma reggel", 3,000–6,000 ms "korán keltem.") of a long clip, then "Ma" and "reggel" lie inside 0–2,000 with "reggel" longer than "Ma", and the other two inside 3,000–6,000; given a short clip with speech at 0–2,000 and 3,000–6,000 and the text of both, then no word starts inside the 2,000–3,000 pause; with no speech found, the words spread over the whole clip.
- **AC-5** Given vendor pieces whose text differs from the stored text (an extra space, a changed punctuation mark), then every word still gets a time and the rules of the format hold; given no pieces at all, then `null`.
- **AC-6** Given a transcript of 50,001 words, then `word_times` is `null`; with 50,000 words it holds 100,000 numbers.
- **AC-7** Given a 0.6 database with transcripts, when the server starts with this release, then every existing transcript has `word_times` `null`, their text is unchanged, and no transcription job is queued.
- **AC-8** Given a recording with text and times, when it is transcribed again, then text and times are both replaced; given an edited transcript transcribed again without `replaceEdited`, then both stay as they were; given a failed retry, both stay.

Re-alignment
- **AC-9** Given "Ma reggel korán keltem a lakásban" with times, when the text is saved as "Ma reggel nagyon korán keltem a Duna-parton", then "Ma", "reggel", "korán", "keltem" and "a" keep their exact times, "nagyon" lies between "reggel" and "korán", "Duna-parton" takes "lakásban"'s span, and the answer's `wordTimes` matches what is stored.
- **AC-10** Given a transcript with `word_times` `null`, then saving an edit keeps it `null`; given a timed transcript, then saving an empty text stores `null`; given an edit that changes more than 2,000 words, then `null`.

API
- **AC-11** Given an entry with a timed and an untimed recording, then `GET /api/v1/entries/:id/recordings` gives `wordTimes` as an array and as `null`; timeline, day, search responses and the live `recording.updated` event contain no word times; another user's recording answers 404 as before.

Highlight and seek (web)
- **AC-12** Given a timed transcript, when the recording plays and `currentTime` is inside the 5th word, then the 5th word, and only it, has the mark; when time moves into the 6th word, the mark moves; at the end of the recording no word is marked.
- **AC-13** Given the recording paused at the 5th word, then the 5th word shows the thin line; when the paused recording is moved to the 9th word with the slider, then the line moves to the 9th word.
- **AC-14** Given a timed transcript, when the user taps the word "költözés" (start 9.2 s), then `currentTime` is 9.2 s, the recording plays, and the word is marked; tapping a word while paused also plays; a click that ends a text selection doesn't seek; on desktop, hovering a word shows its start time.
- **AC-15** Given two recordings on an entry, when the second starts while the first plays, then the first pauses, keeps its position and shows the thin line where it stopped.
- **AC-16** Given a long timed transcript playing, when the current word goes below the visible area, then the page scrolls it into view; when the user scrolls up with the wheel or a touch, then following stops and "Vissza a lejátszáshoz" shows; pressing it scrolls the current word back into view, hides the pill and following goes on; the pill hides when playback pauses; with reduced motion the scroll is instant.
- **AC-17** Given a transcript without times, then playing shows no mark, words aren't clickable (a click doesn't seek, no pointer cursor), and the recording menu shows "Átírás újra" with "Az új átiratban a lejátszás a szavakat is követi."; given a timed transcript, the menu has no such line.
- **AC-18** Given a timed transcript, when the user edits a word and saves, then without a reload the new word highlights while its time plays and the unchanged words keep theirs.

Keyboard, screen readers, size
- **AC-19** Given a timed transcript, then no word is a Tab stop, the paragraph's text content equals the transcript text (line breaks kept), no live region or `aria-current` changes while playing, and the pill is a button reachable with Tab that doesn't take focus when it shows.
- **AC-20** Given a 3 hour recording whose transcript has 25,000 words with times, then its recordings response is under 700 KB, the entry page shows it, and while playing the word list renders once (moving the mark doesn't re-render it).

Look and access
- **AC-21** Given the screens `hlA`, `seek`, `paused`, `follow`, `notimings` (menu open), `editA`, `two`, `cloud` in `hu`, and `hlA` in `en`, at 390 and 1280, light and dark, then axe reports no violations (the marked word included) and the layout checks pass.

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | fake transcriber default and `null` | | job stores times with the fake | fake-mic flow shows a mark | `createFakeTranscriber`; the e2e server keeps its default fake, so recordings made in e2e are timed |
| AC-2 | `timesFromPieces` with Soniox tokens | | Soniox through the cloud test server | | |
| AC-3 | Gladia mapping, part offsets | | split recording through the cloud test server | | `maxAudioMs` lowered in the test, as in spec 010 |
| AC-4 | `estimateWordTimes` long / short / no speech | | | | pure function; the sherpa child's segment output is covered by the existing child test with the fake child |
| AC-5 | mismatched pieces, empty pieces | | | | |
| AC-6 | cap at 50,000 words | | | | |
| AC-7 | | | migration over a 0.6 snapshot | | `test/support/migrations.ts` |
| AC-8 | | | retranscribe, edited without replace, failed retry | | |
| AC-9 | re-align rules | | PATCH stores and answers the same times | | |
| AC-10 | null in, empty text, 2,000-word cap | | | | |
| AC-11 | | | recordings list, timeline, day, search, SSE event | | |
| AC-12 | current word by binary search (edges: before first, gaps, end) | mark moves with a fake audio element | | play a seeded timed recording, check the mark | jsdom: set `currentTime`, fire events; e2e sets `currentTime` through `page.evaluate` instead of waiting |
| AC-13 | | paused line, slider seek | | | |
| AC-14 | | tap seeks and plays, selection doesn't, hover bubble | | tap a word on 390 and 1280 | `HTMLMediaElement.play` stubbed in jsdom |
| AC-15 | | | | two seeded recordings | parallel-safe (`createAccount`) |
| AC-16 | | follow on / off, pill, reduced motion | | long seeded transcript, `mouse.wheel`, pill | 2,000 words over the WAV fixture |
| AC-17 | | untimed: no spans, menu line | | seeded transcript without times | |
| AC-18 | | | | edit, save, mark on the new word | |
| AC-19 | | tab order, text content, no live region | | | |
| AC-20 | split / search speed on 25,000 words | render count with React Profiler | response size | | seeded transcript; size measured on the JSON body |
| AC-21 | | | | axe + `expectLayout` per state | marked word visible while the screenshot is taken (paused at a word) |

<!-- assumption: headless Chromium and WebKit play the WAV fixtures in e2e; the AC-12 and AC-16 checks move currentTime themselves, so they don't depend on real playback speed -->

Also covered: both languages, a recording deleted while it plays, a transcript of one word, words with only
punctuation, two recordings with the same text.

## i18n
New keys, in both `hu` and `en`.

| Key | hu | en |
|---|---|---|
| `playback.backToPlayback` | Vissza a lejátszáshoz | Back to playback |
| `recording.againAddsTimings` | Az új átiratban a lejátszás a szavakat is követi. | In the new transcript, playback follows the words too. |

The time bubbles use the existing duration format ("0:09").

## Privacy & data
- New data: the start and end of each transcript word, stored next to the text it belongs to, deleted with it.
- Word times come from the same vendor answer as the text (Soniox, Gladia); nothing new is sent out.
- Word times are only sent on the entry page, never on lists, search or live events, and never logged.

## Open questions
None. Owner answers in D-90; smaller calls in D-97 to D-100.

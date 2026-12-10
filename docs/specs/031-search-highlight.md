# 031 Highlight the search words in the opened entry

Status: building
Milestone: 0.10

## Why
Search finds the entry, but when it opens, the owner has to find the word again with the browser's or phone's find
(issue #131). The entry should open at the first match with every match marked (D-161).

## Scope
In:
- An entry opened from a search result marks every match of the search words in the entry text and in every
  transcript, with the same rules as search (spec 005): anywhere inside a word, case and accents ignored, every word of
  the query marked, accents shown as written.
- The page scrolls to the first match: text first, then the transcripts in their order on the page.
- A chip at the top of the entry, "Kiemelés: *költöz*" with ✕, clears the marks. It shows only when there is at least
  one match.
- The marks use the same look as the marks in search snippets.
- Tapping a marked word in a transcript plays from that word, like any other word (spec 019). Nothing new to build,
  the marks must not break it.
- The words travel in the router's navigation state, never in the URL, a log or storage (spec 005 keeps them out of
  URLs on purpose).

Out (not now): a stepper between matches ("1/3 ‹ ›"), marks when the entry is opened any other way, marks in edit mode,
marks in titles of other pages, server changes.

## Flows

```
Search ─ type "koltoz" ─► results ─ tap a card ─► entry route with navigation state { highlight: 'koltoz' }
   entry page ─► text + transcripts render ─► mark every match ─► scroll the first into view (center)
                 └─ chip "Kiemelés: koltoz ✕" ─ ✕ ─► marks gone, chip gone (state replaced without highlight)
   Back ─► search results as before
```

## Matching (web, shared helper)
- `findMatches(text, query)` in `packages/shared/src/search-match.ts`: splits the query into words like the server does
  (spec 005, at least `searchMinLength` characters per query, double quotes ignored), folds text and words to lower
  case without diacritics (`NFD`, combining marks removed, plus `ő ű` → `o u` which NFD already covers, letters NFD keeps whole but the server's `unaccent` folds, like `ß` → `ss`, `ł` → `l`, `ø` → `o`, `đ` → `d`, `æ` → `ae`, `œ` → `oe`), and returns `[start, end)` ranges in the original text, merged when they overlap.
- Ranges map back to the original characters, so "első" stays "első" inside the mark.
- Unit tests share the AC-1, AC-2, AC-14, AC-15, AC-16 examples of spec 005 so web and server agree.

## Web behaviour
- **Search result link** (`routes/search.tsx`): passes `{ highlight: query }` as navigation state.
- **Entry text** (rendered Markdown): marks are applied to text nodes after rendering, never by changing the Markdown
  source, so links, lists and code stay intact. A match never crosses an element boundary.
- **Transcripts**: words are spans for playback; a match inside a word marks that part of the word span (a `<mark>`
  inside the span), so the word stays tappable and the playback highlight still works on top. Transcript marks are an
  accent underline and bold (no background), so they stay apart from the spoken-word mark, which wins when both apply.
- **Scroll**: once the text and the transcripts are loaded, the first mark scrolls to the middle of the screen
  (`behavior: 'smooth'`, or `'auto'` with reduced motion). Only once per opening.
- **Chip**: above the date line, the filter chip style, "Kiemelés: {{words}}" / "Highlight: {{words}}" with an ✕
  (aria-label "Kiemelés törlése" / "Clear highlight"). ✕ clears the marks and replaces the history entry's state
  without `highlight`, so Back / Forward don't bring them back.
- **Edit mode**: no marks while editing the text or a transcript; leaving edit mode doesn't bring them back.
- No match on the page (for example the hit was in a transcript that was edited since): no chip, no scroll.

## Acceptance criteria
- **AC-1** Given an entry whose text contains "költözésről", when the user searches "koltoz" and opens the result, then
  "költöz" inside "költözésről" is marked with its accents as written, and the chip shows "Kiemelés: koltoz".
- **AC-2** Given a match only in a transcript, then the transcript word holding it is marked and the page is scrolled
  so the first mark is inside the viewport.
- **AC-3** Given matches in the text and in two transcripts, then all of them are marked and the first one in page
  order (text before transcripts) is the one scrolled to.
- **AC-4** Given a query of several words, then each word is marked wherever it appears, in any order.
- **AC-5** Given marks in a transcript, when the user taps a marked word, then playback starts from that word (spec 019
  behaviour unchanged).
- **AC-6** Given the chip, when the user presses ✕, then all marks and the chip disappear, and going Back and Forward
  doesn't bring them back.
- **AC-7** Given an entry opened from the timeline, Ma, the calendar or a link, then there are no marks and no chip.
- **AC-8** Given the entry text with Markdown (a link, a list, bold), when a word inside them matches, then it is marked
  and the link, list and bold still render and work.
- **AC-9** Given the text or a transcript in edit mode, then no marks are in the editor, and after saving no marks come
  back.
- **AC-10** Given a search, then the opened entry's URL holds no search words, and nothing with the words is written to
  localStorage, sessionStorage or the server logs.
- **AC-11** Given `findMatches`, then it returns the same matches as spec 005's examples (AC-1, AC-2, AC-14, AC-15,
  AC-16 of spec 005), merges overlapping ranges and ignores words shorter than the search minimum.
- **AC-12** Given marks and the chip, then axe finds no violations, in hu and en, light and dark, phone and desktop.

## Test plan

| AC | Unit | Component / UI | API | E2E | Notes |
|---|---|---|---|---|---|
| AC-1 | findMatches accents | entry with state | | search → open → mark + chip | hu fixture |
| AC-2 | | transcript word mark | | transcript-only hit, mark in viewport | fake transcriber text |
| AC-3 | | order of first mark | | | |
| AC-4 | multi-word | | | | |
| AC-5 | | tap marked word calls seek | | fake-mic entry, tap mark, audio time moves | existing 019 helpers |
| AC-6 | | ✕ clears, history state replaced | | back/forward | |
| AC-7 | | no state → no marks | | open from timeline | |
| AC-8 | Markdown text nodes | link still a link | | | |
| AC-9 | | edit mode | | | |
| AC-10 | | | | URL check + storage check + log capture | marker word |
| AC-11 | spec 005 examples | | | | |
| AC-12 | | | | axe 4 combos | |

## i18n
`entry.highlight.label` ("Kiemelés: {{words}}" / "Highlight: {{words}}"), `entry.highlight.clear` ("Kiemelés törlése" /
"Clear highlight").

## Privacy & data
The search words stay out of the URL, localStorage, sessionStorage, logs and requests. The browser keeps them in this
tab's history state, like other navigation state, so they can come back after a reload until the user clears the chip
or leaves. Nothing new is stored by the app or sent.

## Release notes (0.10.0)
- hu: "**Kiemelt találatok.** A keresésből megnyitott bejegyzés a találathoz görget, és kiemeli a keresett szavakat."
- en: "**Highlighted matches.** An entry opened from search scrolls to the match and highlights the words you searched
  for."
- Two more lines for what users notice from 0.9.1 (it shipped without notes, D-149): the recorder that fits one
  screen, and the what's-new notice. The notes file needs 3 to 5 items per version.

## Open questions
None. Decisions in D-161.

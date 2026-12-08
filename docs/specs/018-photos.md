# 018 Photos

Status: done
Milestone: 0.7

## Why
The owner wants to attach photos to entries (a requirement since the start) and find entries that have them (the
"has photos" filter, D-89). Photos must never leak where they were taken, and the timeline must stay fast with
pictures on the cards.

## Scope
In (mockup: `design/alkony/017-photos.html`, screens `wempty`, `wpick`, `wupload`, `werrors`, `wlimit`, `eA`, `enone`,
`ebroken`, `viewer`, `vswipe`, `vdelete`, `edelete`, `cA`, `search`, `fsheet`, `factive`, `fempty`, `fsheeten`;
screenshots in `design/alkony/screenshots/017/`; owner answers D-90):
- **Add photos** from the writer (new and existing entries) and from the entry page. The button opens the phone's
  own picker (library, camera, files) or the desktop file dialog; several photos at once.
- **Formats:** JPEG, PNG and WebP, checked by their bytes, never by name or declared type. HEIC/HEIF is refused with
  its own message (the picker lists JPEG first, so an iPhone converts on its own). Anything else is "not a photo".
- **What we keep:** one JPEG of at most 2560 px on the long side plus a 480 px WebP thumbnail. The original is
  dropped. Every photo is auto-oriented and re-encoded, so all metadata goes: EXIF, GPS, XMP, camera data.
- **Limits:** 25 MB per photo, 100 megapixels, 20 photos per entry.
- **Uploads** go one at a time and are processed in the request: when the upload answers, the photo is ready.
  Photos keep the order they were added in. No captions, no reordering. Photo-only entries (no text) are fine.
- **Entry page:** a square grid between the text and the recordings, with a "Fotó" tile to add more; a tap opens
  a full-screen viewer (swipe or arrows, "Letöltés", delete with a confirm).
- **Writer:** the same grid under the text; × on a finished tile deletes it at once.
- **Cards and search results:** one side thumbnail of the first photo, with "+N" for the rest.
- **Delete:** deleting a photo, an entry, a journal with its entries, or a user removes the files too. The entry
  and journal delete dialogs name how many photos go.
- **"Csak fotóval" filter** (extends spec 017): a switch in the filter sheet, a "Fotóval" chip, `photo=1` in the URL.

Out (not now): HEIC decoding, keeping originals, captions, reordering, moving a photo to another entry, AI photo
captions (S-16), video, the date taken, photos on the Ma "today" list beyond what cards already show, sharing,
a photo gallery page, editing (crop, rotate), uploads from the recorder or the audio upload screen.

## Flows

```
Writer / entry page
  [Fotó hozzáadása] ──► phone picker / file dialog (several)
     new entry without an id ──► POST /entries (empty text is fine) ──► URL /entries/:id/edit
     each file, one at a time ──► POST /entries/:id/photos ──► tile: Várakozik → 64% → photo
        too big / not a photo / HEIC ──► alert with the file name and why (no tile)
        connection lost ──► tile "Nem sikerült" [Újra]
  writer tile × ──► DELETE /photos/:id (no confirm)

Entry page grid ──tap──► viewer "2 / 5"  [×] [Letöltés] [Törlés]
                                ← → / swipe
                    Törlés ──► "Törlöd ezt a fotót?" ──Törlés──► next photo (or previous, or closes)

Idővonal / Keresés card  [text ……………… [thumb +4]]
Szűrés ──► [Csak fotóval ●] ──► chip [Fotóval ×], URL photo=1
```

## Data

Migration `0016_photos` (the next free number when it is built), new table `photos`:

| Column | Type | Notes |
|---|---|---|
| `id` | uuid, primary key | random |
| `user_id` | uuid, not null | references `users`, on delete cascade |
| `entry_id` | uuid, not null | references `entries`, on delete cascade |
| `width`, `height` | integer, not null | of the stored JPEG, after orientation |
| `size_bytes` | integer, not null | of the stored JPEG |
| `created_at` | timestamptz, not null, default now | the order photos show in |

- Index `photos_entry_idx` on `(entry_id, created_at, id)`: the entry's list, the card summary and the filter.
- No path columns: the files live at fixed keys next to `recordingKey` in `storage.ts`:
  `media/<user_id>/photos/<photo_id>.jpg` and `media/<user_id>/photos/<photo_id>.thumb.webp` (D-91).
- Drizzle schema gets the same table and index.

## Server behaviour

### Processing
- **Library:** sharp 0.35.6 (latest on npm, checked 2026-12-04). sharp is Apache-2.0 and its prebuilt libvips
  (`@img/sharp-libvips-*` 1.3.5) is LGPL-3.0-or-later, both fine under AGPL-3.0. The prebuilt binaries cover
  linux x64 and arm64 on glibc (our Debian trixie image). It has no install script, so `allowBuilds` doesn't change.
  `engineering.md` already lists sharp 0.35.
- **Sniffing** (shared helper `sniffPhoto` in `packages/shared`, used by the server and the web; first 32 bytes):
  JPEG `FF D8 FF`; PNG `89 50 4E 47 0D 0A 1A 0A`; WebP `RIFF` + 4 bytes + `WEBP`; HEIC/HEIF an `ftyp` box at byte
  4 whose major brand is `heic`, `heix`, `hevc`, `hevx`, `heim`, `heis`, `mif1` or `msf1`. Everything else
  (GIF, AVIF, PDF, video…) is not a photo.
  <!-- assumption: iPhone and camera HEIC files carry one of these as the major brand; AVIF files have `avif` and stay "not a photo" -->
- **Steps**, in the upload request: stream the file part to `storage.tempFile` while counting bytes and keeping the
  first 32; refuse by size or kind; then sharp reads the temp file with `limitInputPixels` 100,000,000, the default
  `failOn: 'warning'`, `autoOrient: true` and the first frame only (animated PNG and WebP keep frame one). Both
  outputs are flattened onto white (transparency) and written without metadata (sharp's default; never
  `withMetadata`, `keepExif` or similar):
  - image: fit inside 2560 × 2560 without enlarging, JPEG quality 85;
  - thumbnail: fit inside 480 × 480 without enlarging, WebP quality 75.
- Both outputs go to temp files, then `adopt` to their keys, then the row is inserted. If anything fails after
  `adopt`, both keys are removed (the recordings pattern). The temp files are always removed.
- At most 2 photos are processed at the same time on the server; more wait their turn in memory. sharp's cache is
  off (`sharp.cache(false)`) to keep memory flat (D-93).
- A sharp error on decode (broken file with good magic bytes) answers 415 `unsupported_photo`; the pixel limit
  answers 413 `photo_too_many_pixels`.
- **Metric:** histogram `nightjar_photo_processing_seconds` (sharp work only, no labels), next to the job metrics of
  spec 007.

### Routes
Session needed (401 without). Everything is scoped by `request.me.id`; another user's entry or photo, a made-up id
or one that isn't a UUID answers 404, the same for admins.

| Route | Body / query | Answer |
|---|---|---|
| `POST /api/v1/entries/:id/photos` | multipart, one file part (any field name), nothing else | 201 with the photo. 404 `entry_not_found`; 413 `photo_too_large`, `photo_too_many_pixels`; 415 `unsupported_photo`, `heic_not_supported`; 409 `photo_limit`; 400 `invalid_request` (not multipart, no file, more than one file) |
| `GET /api/v1/entries/:id/photos` | | `[{ id, entryId, width, height, createdAt }]` in the order added (`created_at`, `id`). 404 `entry_not_found` |
| `GET /api/v1/photos/:id` | `download=1` optional | the JPEG. 404 `photo_not_found` |
| `GET /api/v1/photos/:id/thumb` | | the WebP thumbnail. 404 `photo_not_found` |
| `DELETE /api/v1/photos/:id` | | 204. 404 `photo_not_found` |

- **Upload:** the multipart limit for this route is 25 MB and one file (per-request limits, so the 200 MB audio
  limit of spec 003 stays as it is). A truncated part answers 413 `photo_too_large`. The part's file name and
  declared type are never read or stored. The entry check and the limit check run in one transaction that locks
  the entry row (`FOR UPDATE`), counts its photos and inserts, so two parallel uploads can't make 21 (a quick count
  before processing answers 409 early; the locked count is the one that decides).
- **Serving:** `content-type` `image/jpeg` or `image/webp`, `content-length`,
  `cache-control: private, max-age=31536000, immutable` (a photo id never changes its bytes). No range requests.
  If the file is missing on disk, 404 `photo_not_found` (the web shows the broken placeholder).
- **Download:** `download=1` adds `content-disposition: attachment; filename="nightjar-YYYY-MM-DD-HHMM-N.jpg"`:
  the photo's upload time in the owner's time zone (the spec 014 helper) and N, its position in the entry from 1
  (D-95).
- **Rate limits:** uploads have their own limit, 30 per minute per signed-in user (keyed by user id), answering 429
  `too_many_attempts`. The two file `GET` routes are left out of the general 300-per-minute API limit, since one
  timeline screen loads up to 30 thumbnails and the browser caches them for good. `DELETE` and the list stay under
  the general limit (D-93).
  <!-- assumption: 30 uploads per minute leaves room for a full entry of 20 in one go -->
- **Delete one photo:** in a transaction, delete the row (scoped by user); after the commit remove both files
  (`Promise.allSettled`, a crash in between leaves orphan files, as accepted in D-84).

### Deleting entries, journals and users

| What is deleted | Rows | Files |
|---|---|---|
| One photo | the row | both files, after the commit |
| Entry | cascade from `entries` | the route collects recording and photo keys inside its transaction and removes them **after the commit** (D-92; today it removes recording files before the delete) |
| Journal with its entries (`mode: 'delete'`) | cascade | the route already collects recording keys and removes them after the commit (D-84); add both keys of every photo of those entries |
| Journal, `mode: 'move'` | photos stay with their entries | none |
| User | cascade from `users` | `removeFolder('media/<user_id>')` already covers `photos/`; so does the start-up orphan sweep |

The vendor cleanup of spec 010 doesn't apply: photos never leave the server.

### Entries, timeline, search, journals
- `timelineItemSchema` and `searchResultSchema` get `photoCount: number` and `firstPhotoId: string | null` (the
  first photo added). They come from one extra query per page over the page's entry ids, grouped by entry, like
  `recordingsOf` (never one query per entry). Search uses the same helper for its 50 results.
- A photo-only entry has `excerpt: null` and `hasRecordings: false`, as a text-less entry does today.
- `GET /api/v1/journals` items get `photoCount` (next to `recordingCount`), for the delete dialog.
- **Filter:** `entryFilterFields` gets `photo: z.literal(true).optional()`; the timeline query takes `photo=1`; the
  search body takes `photo: true`. `filterConditions` adds `EXISTS (photos of this entry and this user)`, which
  uses `photos_entry_idx`. `hasFilters` and `pickFilters` include it, so a filtered page counts `total` (D-83).
  Bad values (`photo=0`, `photo=yes`) answer 400 `invalid_request`.

### Logs and privacy
- File names never reach the server: the web sends every photo under the fixed name `photo` (D-94), and the server
  ignores the part's name anyway. Request logs keep only the route pattern (spec 007). Errors log the code, never
  a file name, path or image bytes.
- No EXIF, GPS, XMP or camera data is ever stored; the original upload is deleted with the temp file.

## Web behaviour

- **API helpers:** `entryPhotosQuery(entryId)` (`['entries', id, 'photos']`), `uploadPhoto` (XMLHttpRequest for
  progress, like `uploadRecording`; the file is appended as `photo`), `deletePhoto`, `photoUrl(id)`,
  `thumbUrl(id)`, `photoDownloadUrl(id)`. After an upload or delete the app invalidates the entry's photos,
  the timeline, day, search and journals queries. Other devices pick changes up on their next refetch (D-79).
- **Picker:** a hidden `<input type="file" accept="image/jpeg,image/png,image/webp" multiple>` (JPEG first, no
  `capture`, so phones offer library, camera and files). The visible control is a button.
- **Before upload (client checks):** each picked file is checked for size (over 25 MB) and kind (`sniffPhoto` on
  its first 32 bytes, read locally). Failing files never upload and get an alert. Only as many files as fit under
  20 are queued; the rest are dropped and the limit note shows.
- **Queue:** one upload at a time, in pick order. A tile per queued file in the grid: a local preview (object URL,
  revoked when done; HEIC never gets this far), "Várakozik" while waiting, a percent and a progress bar
  (`role="progressbar"`, name "Feltöltés") while uploading, the photo when done. The section label shows
  "2 / 4 feltöltve" while the queue runs, then "{{count}} fotó".
- **Errors:** too big, too many pixels, not a photo and HEIC show one alert each in a list under the grid
  (`role="alert"`): bold "{{name}}: …" with the reason, and a × "Üzenet bezárása". The file name shown is the local
  one. A network error, a 5xx or a 429 leaves the tile in "Nem sikerült" with "Újra", which puts it back in the queue.
- **Writer** (`wempty`, `wupload`, `werrors`, `wlimit`): a "Fotók" section under the text and above the mood.
  Without photos it holds one "Fotó hozzáadása" tile. For a new entry that has no id yet, the first photo first
  runs the writer's save queue with an entry create that allows empty text, then uploads to that id (D-91); the URL
  becomes `/entries/:id/edit` as it does after the first text save, and the upload queue carries on through that
  change as the typed text does today. Text typed meanwhile is saved to the same entry. A done tile has × "Fotó eltávolítása", which deletes at once (no confirm). Tapping a done tile opens the viewer.
- **Uploads outlive the page:** the upload queue is app-wide (a provider above the routes), so uploads go on whatever the user does: "Kész" and Back go to the entry at once, a tab or the browser or Android back gesture leaves the page, and the photos keep uploading. Back on the entry (writer or entry page) the tiles still uploading show their progress, and a failed one shows "Nem sikerült" with "Újra". A new entry with photos and no text is made when the user presses "Kész", so the photos have an entry to go to. A reload or closing the tab (which would lose the queue) gets the browser's own prompt while photos wait. Nothing else asks.
- **Limit** (`wlimit`): with 20 photos the add tile goes away and a note shows: "Egy bejegyzésben legfeljebb 20
  fotó lehet. Ha újat tennél be, előbb törölj egyet." A 409 `photo_limit` from the server shows the same note.
- **Entry page** (`eA`, `enone`, `ebroken`): with photos, a `section` named "Fotók" between the text and
  "Hangfelvételek": the label "Fotók" with "{{count}} fotó", a square grid (3 columns on phone, 4 in the desktop
  reading pane; tiles crop the thumbnail with `object-fit: cover`), then a "Fotó" add tile while under 20. Each
  tile is a button "{{n}}. fotó megnyitása". Without photos, no section, and "Fotó hozzáadása" joins the add row
  after "Hangfájl feltöltése". A thumbnail that fails to load becomes a quiet placeholder with the broken-image
  icon and "Nem tölthető be" (`role="img"`, name "A fotó nem tölthető be"), still opening the viewer.
- **Viewer** (`viewer`, `vswipe`, `vdelete`): a full-screen `dialog` (`aria-modal`, name "Fotó {{n}} / {{total}}")
  over everything, dark in both themes. Top bar: × "Bezárás", the counter "2 / 5" (hidden from screen readers, the
  name carries it), "Letöltés" and "Fotó törlése". The image (`alt` "{{n}}. fotó") fits the screen. Desktop:
  "Előző fotó" / "Következő fotó" buttons at the sides and the ← → keys, hint "Nyilakkal vagy a ← → billentyűkkel
  lapozhatsz". Phone: horizontal swipe (pointer events, a move over 50 px or a fast flick), hint "Húzd oldalra a
  következőhöz", and dots. No wrap-around at the ends. Esc or × closes; focus starts on ×, is trapped inside, and
  returns to the tile that opened it. "Letöltés" is a link to `photoDownloadUrl`. The next and previous images
  are preloaded.
- **Delete in the viewer:** an `alertdialog` "Törlöd ezt a fotót?" / "A fotó végleg törlődik a szerverről. Ezt nem
  lehet visszavonni." with "Törlés" (danger) and "Mégse" (focused). After deleting, the viewer shows the next photo,
  or the previous one if it was the last, or closes (focus to the section's add tile, or the add row) when none
  are left.
- **Entry delete dialog** (`edelete`): when the entry has photos, the text names both counts: "A bejegyzés
  {{items}} együtt végleg törlődik a szerverről. Ezt nem lehet visszavonni.", where items are "1 hangfelvétellel"
  and "5 fotóval" joined with " és " (the recording part only when there are recordings). Without photos the text
  stays as today. The writer's delete (existing entries) uses the same counts (it loads the entry's recordings and
  photos lists).
- **Journal delete dialog** (spec 015): when the journal's entries have photos, "A naplóban {{count}} bejegyzés
  van, {{items}}. Mi legyen velük?" and, for the delete choice, "A {{count}} bejegyzés {{items}} együtt végleg
  törlődik. Nem lehet visszavonni.", with the same items. Without photos, unchanged.
- **Cards** (`cA`; Ma, Idővonal, desktop rows) and **search results** (`search`): when `photoCount > 0`, one square
  thumbnail at the right of the card (56 px phone, 64 px desktop), an `<img>` with `loading="lazy"`,
  `decoding="async"` and fixed width and height, wrapped in `role="img"` named "{{count}} fotó"; for more than one
  photo, "+{{n}}" over it (hidden from screen readers). The text wraps beside it. The thumbnail sits under the top line, next to the text; the top line (time, length, mood, star) spans the whole card (D-151). A photo-only entry without
  recordings shows "{{count}} fotó, szöveg nélkül" in the muted style instead of "Hangfelvétel, szöveg nélkül".
- **Filter** (`fsheet`, `factive`, `fempty`, `fsheeten`): "Csak fotóval" with the photo icon is the third switch,
  under "Csak hangfelvétellel". `useFilters()` reads and writes `photo=1`. The chip is "Fotóval" with the photo
  icon and × "Szűrő eltávolítása: Fotóval". It counts as one kind for the "Szűrés" badge. When the photo filter is
  the only filter and nothing matches: "Még nincs fotós bejegyzésed" / "Egy bejegyzéshez a „Fotó hozzáadása”
  gombbal tehetsz képeket." with "Szűrők törlése" (like the favourites-only state); with other filters too, the
  generic "Nincs ilyen bejegyzés".

## Acceptance criteria

Upload and processing (API)
- **AC-1** Given a 4000 × 3000 JPEG, when it is uploaded to the user's entry, then 201 with `id`, `entryId`, `width` 2560, `height` 1920 and `createdAt`; `media/<user>/photos/<id>.jpg` is a JPEG of that size and `<id>.thumb.webp` a WebP of 480 × 360; an 800 × 600 photo is stored at 800 × 600 (not enlarged) with a 480 × 360 thumbnail.
- **AC-2** Given a JPEG fixture with EXIF GPS coordinates, camera make and model, a date taken, XMP and orientation 6 (stored sideways), when it is uploaded, then the stored JPEG and the thumbnail have no EXIF, no GPS, no XMP and no orientation tag (sharp metadata), neither file contains the bytes `Exif` or the fixture's GPS values, and the stored image is upright (its height is larger than its width, and the fixture's marked corner is at the top left).
- **AC-3** Given a PNG named `photo.jpg`, a JPEG named `photo.png` and a WebP, then each is accepted and stored as JPEG; a PNG with transparency comes out white where it was transparent; an animated WebP is stored as its first frame.
- **AC-4** Given a PDF named `photo.jpg`, a GIF, an AVIF and a file with JPEG magic bytes but a broken body, then each answers 415 `unsupported_photo`; given HEIC and HEIF files (brands `heic`, `mif1`), under any name, then 415 `heic_not_supported`; in every case no row is added, no file is left under `media/` and the temp folder holds nothing from the request.
- **AC-5** Given a file of 25 MB + 1 byte, then 413 `photo_too_large`; given an image over 100 megapixels (under 25 MB), then 413 `photo_too_many_pixels`; nothing is stored in either case.
- **AC-6** Given an entry with 20 photos, then another upload answers 409 `photo_limit`; given an entry with 19 photos and two uploads sent at the same time, then exactly one answers 201 and the other 409 `photo_limit`, and the entry has 20.
- **AC-7** Given photos uploaded in the order A, B, C to an entry, then `GET /api/v1/entries/:id/photos` lists A, B, C; given an entry with no text and two photos, then it is valid and shows on the timeline with `excerpt: null`, `photoCount` 2.

Serving, authorization, limits
- **AC-8** Given a photo, then `GET /api/v1/photos/:id` answers `image/jpeg` and `/thumb` answers `image/webp`, both with `cache-control: private, max-age=31536000, immutable`; with `download=1`, `content-disposition: attachment; filename="nightjar-2026-11-21-1932-2.jpg"` for the second photo of an entry, uploaded at 18:32 UTC by a Europe/Budapest user.
- **AC-9** Given no session, then every photo route answers 401; given another user's photo id, then image, thumb, download and `DELETE` answer 404 `photo_not_found` and change nothing, also for an admin; given another user's entry, upload and list answer 404 `entry_not_found`; a non-UUID id answers 404.
- **AC-10** Given one user, then the 31st upload within a minute answers 429 `too_many_attempts` while another user's upload still answers 201; given 400 thumbnail requests within a minute from one address, then all answer 200.

Delete and cascade
- **AC-11** Given an entry with photos A, B, C, when `DELETE /api/v1/photos/B`, then 204, B's row and both files are gone, A and C keep their order, and a second delete answers 404.
- **AC-12** Given an entry with 2 recordings and 3 photos (files on disk), when the entry is deleted, then its rows and all 2 + 6 files are gone; given a journal deleted with `mode: 'delete'`, then the photo files of its entries are gone too; with `mode: 'move'`, the photos and their files stay with the moved entries; given a user deleted by an admin, then `media/<user>/photos` is gone.

Lists, filter, journals
- **AC-13** Given entries with 0, 1 and 5 photos, then timeline items and search results carry `photoCount` 0, 1, 5 and `firstPhotoId` null or the first photo added; after the first photo is deleted, `firstPhotoId` is the next one.
- **AC-14** Given entries with and without photos, then the timeline with `photo=1` returns only entries with at least one photo and `total`; combined with `audio=1` and a journal, only entries matching all; the search body with `photo: true` filters results and `total`; `photo=0` and `photo=yes` answer 400; another user's photos never make an entry match.
- **AC-15** Given a journal whose entries have 4 photos, then `GET /api/v1/journals` gives it `photoCount` 4.
- **AC-16** Given 30 entries on a timeline page with 20 photos each and 20,000 photos of another user, after `ANALYZE`, then a page (with and without `photo=1`) runs one photo query for the whole page, and the plans for that query and for the filter use `photos_entry_idx` with no sequential scan of `photos`.

Privacy and observability
- **AC-17** Given uploads whose multipart part is named `IMG_secret-name.jpg`, one that succeeds and one that fails (PDF), then no log line contains `secret-name`, and `nightjar_photo_processing_seconds` on `/metrics` has counted the successful one.

Writer and upload queue
- **AC-18** Given the writer of a new entry, then "Fotó hozzáadása" shows under the text, and its file input accepts `image/jpeg,image/png,image/webp` (in that order), allows several files and has no `capture`.
- **AC-19** Given a new entry with no text, when the user picks 2 photos, then one `POST /api/v1/entries` runs, both photos upload to that entry, the URL becomes `/entries/:id/edit`, and text typed afterwards is saved to the same entry (no second entry).
- **AC-20** Given 4 picked photos, then they upload one at a time in pick order; tiles show "Várakozik", then a percent with a progress bar, then the photo; the label shows "2 / 4 feltöltve" midway and "4 fotó" at the end; every upload request carries the file part named `photo`, whatever the picked file is called.
- **AC-21** Given a finished tile in the writer, when the user presses its × "Fotó eltávolítása", then the photo is deleted at once (no dialog) and the tile goes.
- **AC-22** Given picked files `DSC_0192.jpg` of 31 MB, `jegyzet.pdf` and `IMG_2041.HEIC` (HEIC bytes), then none is uploaded and three alerts show "DSC_0192.jpg: túl nagy (31 MB)" / "Egy fotó legfeljebb 25 MB lehet.", "jegyzet.pdf: ez nem fotó" / "JPEG, PNG vagy WebP képet tölthetsz fel." and "IMG_2041.HEIC: ezt a formátumot nem tudjuk megnyitni" / "Mentsd el JPEG-ként. iPhone-ról, a Nightjarból feltöltve magától JPEG lesz."; × closes one alert.
- **AC-23** Given an upload whose connection drops, then its tile shows "Nem sikerült" with "Újra"; pressing "Újra" uploads it again and the tile shows the photo; the rest of the queue goes on meanwhile.
- **AC-24** Given an entry with 18 photos, when the user picks 5, then 2 upload, the add tile goes away and the note "Egy bejegyzésben legfeljebb 20 fotó lehet. Ha újat tennél be, előbb törölj egyet." shows; given 20 photos on opening, no add tile and the note.

Entry page and viewer
- **AC-25** Given an entry with text, 5 photos and a recording, then a "Fotók" section with "5 fotó" sits between the text and "Hangfelvételek", with 5 square tiles named "1. fotó megnyitása" … and a "Fotó" add tile; given an entry without photos, no section and "Fotó hozzáadása" in the add row; given a photo whose thumbnail fails to load, its tile shows "Nem tölthető be" and is named "A fotó nem tölthető be".
- **AC-26** Given the grid, when the user opens the 2nd tile, then a full-screen dialog named "Fotó 2 / 5" shows that photo with focus on "Bezárás"; "Következő fotó" and → show 3 / 5, "Előző fotó" and ← go back, there is no wrap at 1 and 5; on the phone a swipe left shows the next; Esc closes and focus returns to the 2nd tile.
- **AC-27** Given the viewer on photo 2 of an entry, when the user presses "Letöltés", then a file named `nightjar-YYYY-MM-DD-HHMM-2.jpg` downloads and it is a JPEG.
- **AC-28** Given the viewer, when the user presses "Fotó törlése", then "Törlöd ezt a fotót?" asks with "Mégse" focused; "Mégse" keeps it; "Törlés" deletes it and shows the next photo; deleting the last one shows the previous; deleting the only one closes the viewer, the section goes and "Fotó hozzáadása" is in the add row.
- **AC-29** Given an entry with 1 recording and 5 photos, when the user asks to delete it, then the dialog says "A bejegyzés 1 hangfelvétellel és 5 fotóval együtt végleg törlődik a szerverről. Ezt nem lehet visszavonni."; with photos only, "A bejegyzés 5 fotóval együtt …"; without photos, today's text; given a journal with 3 recordings and 4 photos in its entries, the journal delete dialog says "A naplóban 12 bejegyzés van, 3 hangfelvétellel és 4 fotóval. Mi legyen velük?".

Cards and filter
- **AC-30** Given entries with 5 photos, 1 photo and none, then their cards on Idővonal, Ma, the desktop rows and search results show one thumbnail named "5 fotó" with "+4", one named "1 fotó" without "+N", and none; the thumbnails are lazy images with width and height set; a photo-only entry's card says "3 fotó, szöveg nélkül".
- **AC-31** Given the filter sheet, then "Csak fotóval" is a switch under "Csak hangfelvétellel"; turning it on and applying shows the "Fotóval" chip, the badge counts it, the URL has `photo=1`, only entries with photos show, and a reload keeps it; the chip's × removes it.
- **AC-32** Given no entry with photos, when only "Csak fotóval" is applied, then "Még nincs fotós bejegyzésed" with its text and "Szűrők törlése" shows; with a mood filter as well, "Nincs ilyen bejegyzés".

Look and access
- **AC-33** Given the screens `wempty`, `wupload`, `werrors`, `wlimit`, `eA`, `enone`, `ebroken`, `viewer`, `vdelete`, `edelete`, `cA`, `search`, `fsheet`, `factive`, `fempty` in `hu` and `fsheeten` in `en`, at 390 and 1280, light and dark, then axe reports no violations and the layout checks pass ("Fotó hozzáadása" and "Csak fotóval" fit at 390).
- **AC-34** Given photos that are still uploading, when the user presses "Kész", the browser Back button or a tab (the writer or the entry page), then the app goes there at once, every photo still ends up on the entry, and coming back shows the tiles still uploading with their progress; a failed upload shows "Nem sikerült" with "Újra" there; given a new entry with photos and no text, "Kész" makes the entry and the photos go to it; the browser asks before a reload or closing the tab only while photos wait.

## Test plan

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | resize targets (long edge, no enlarging) | | 4000 × 3000 and 800 × 600 uploads, files on disk | | fixtures made with sharp in the test |
| AC-2 | | | EXIF / GPS / XMP gone, upright | | committed fixture `e2e/fixtures/photo-gps.jpg` (made with sharp `withExif`, IFD3 GPS, orientation 6, a red top-left corner); check with sharp `metadata()` and a byte search |
| AC-3 | `sniffPhoto` (every kind, short input) | | PNG/JPEG swapped names, WebP, transparency, animated WebP | | pixel check of a transparent corner |
| AC-4 | `sniffPhoto` HEIC brands, AVIF, GIF, PDF | | each refusal, nothing left on disk | | HEIC test files are just an `ftyp` header plus padding; the temp folder listed before and after |
| AC-5 | | | 25 MB + 1, 100 MP | | the 100 MP image is a one-colour PNG made in the test (small file) |
| AC-6 | | | 20 + 1, parallel at 19 | | `Promise.all` of two injects |
| AC-7 | | | order, photo-only entry on the timeline | | |
| AC-8 | download file name (time zone, position) | | headers, file name | | fixed clock |
| AC-9 | | | 401, two users, admin, bad ids | | |
| AC-10 | | | per-user upload limit, thumbs outside the general limit | | app built with the real limits, `uniqueIp` style addresses |
| AC-11 | | | delete one, order kept | | |
| AC-12 | | | entry, journal (both modes), user cascades with files | | files checked on disk |
| AC-13 | | | `photoCount`, `firstPhotoId` on timeline and search | | |
| AC-14 | filter schema `photo` | | filter with others, search, 400s, two users | | |
| AC-15 | | | `photoCount` on journals | | |
| AC-16 | | | one query per page (query log), `EXPLAIN` after `ANALYZE` | | 600 + 20,000 rows inserted with `generate_series` |
| AC-17 | | | log capture, `/metrics` | | `test/support/log-capture.ts` |
| AC-18 | | input attributes | | | |
| AC-19 | | save queue creates once | | pick 2 photos in a new writer → one entry | parallel-safe (`createAccount`) |
| AC-20 | | queue states and label | | 4 photos, request part names | slow the route with `page.route` to see the states |
| AC-21 | | × deletes without dialog | | | |
| AC-22 | client checks | alerts and close | | three bad files | 31 MB file made on the fly in the test |
| AC-23 | | | | `page.route` aborts the first try, "Újra" | |
| AC-24 | | limit note, only 2 queued | | | 18 photos seeded |
| AC-25 | | section, tiles, add row, broken placeholder | | grid on the entry page | broken: route the thumb to 404 |
| AC-26 | | keys, no wrap, focus return | | open, arrows, swipe on `webkit-mobile`, Esc | |
| AC-27 | | | | download name and type | `page.waitForEvent('download')` |
| AC-28 | | | | delete next / last / only | |
| AC-29 | delete text builder (hu, en, counts) | entry and journal dialogs | | | |
| AC-30 | | cards, rows, search hits, photo-only text | | timeline with seeded photos | `seedPhoto` helper (copies fixture files, inserts the row) |
| AC-31 | URL ↔ filters with `photo` | switch, chip, badge | | apply, reload, remove chip | |
| AC-32 | | photo-only empty state vs generic | | | |
| AC-33 | | | | axe + `expectLayout` per state | parallel-safe |
| AC-34 | | uploads go on when the user leaves, failures and retry on return, `beforeunload` | leave with `page.goBack()` and with "Kész" mid-upload, every photo is on the entry afterwards | uploads held in the page with an init script |

Also covered: both languages for every string (i18n completeness test), a thumbnail 404 on the cards keeps the card
usable, the viewer's preload doesn't block opening, deleting a photo while the viewer is open on another device
shows the broken placeholder after a refetch.

## i18n
New keys, in both `hu` and `en`.

| Key | hu | en |
|---|---|---|
| `photos.section` | Fotók | Photos |
| `photos.count` | {{count}} fotó | {{count}} photo / {{count}} photos (`_one` / `_other`) |
| `photos.uploaded` | {{done}} / {{total}} feltöltve | {{done}} of {{total}} uploaded |
| `photos.add` / `.addShort` | Fotó hozzáadása / Fotó | Add photos / Photo |
| `photos.open` | {{n}}. fotó megnyitása | Open photo {{n}} |
| `photos.remove` | Fotó eltávolítása ({{n}}.) | Remove photo {{n}} |
| `photos.removeFailed` | A fotót nem sikerült eltávolítani. | The photo couldn't be removed. |
| `photos.waiting` / `.uploading` / `.failed` | Várakozik / Feltöltés / Nem sikerült | Waiting / Uploading / Failed |
| `photos.broken` / `.brokenLabel` | Nem tölthető be / A fotó nem tölthető be | Can't be loaded / The photo can't be loaded |
| `photos.limit` | Egy bejegyzésben legfeljebb 20 fotó lehet. Ha újat tennél be, előbb törölj egyet. | An entry can hold up to 20 photos. To add a new one, delete one first. |
| `photos.errors.tooLarge` / `.tooLargeText` | {{name}}: túl nagy ({{size}}) / Egy fotó legfeljebb 25 MB lehet. | {{name}}: too big ({{size}}) / A photo can be up to 25 MB. |
| `photos.errors.tooManyPixels` / `.tooManyPixelsText` | {{name}}: túl nagy a felbontása / Egy fotó legfeljebb 100 megapixeles lehet. | {{name}}: the resolution is too high / A photo can be up to 100 megapixels. |
| `photos.errors.notPhoto` / `.notPhotoText` | {{name}}: ez nem fotó / JPEG, PNG vagy WebP képet tölthetsz fel. | {{name}}: this isn't a photo / You can upload JPEG, PNG or WebP images. |
| `photos.errors.heic` / `.heicText` | {{name}}: ezt a formátumot nem tudjuk megnyitni / Mentsd el JPEG-ként. iPhone-ról, a Nightjarból feltöltve magától JPEG lesz. | {{name}}: we can't open this format / Save it as JPEG. Picked on an iPhone in Nightjar, it turns into a JPEG by itself. |
| `photos.errors.close` | Üzenet bezárása | Close message |
| `photos.viewer.label` | Fotó {{n}} / {{total}} | Photo {{n}} of {{total}} |
| `photos.viewer.alt` | {{n}}. fotó | Photo {{n}} |
| `photos.viewer.close` / `.download` / `.delete` | Bezárás / Letöltés / Fotó törlése | Close / Download / Delete photo |
| `photos.viewer.prev` / `.next` | Előző fotó / Következő fotó | Previous photo / Next photo |
| `photos.viewer.hintSwipe` / `.hintKeys` | Húzd oldalra a következőhöz / Nyilakkal vagy a ← → billentyűkkel lapozhatsz | Swipe for the next one / Use the arrows or the ← → keys |
| `photos.deleteTitle` / `.deleteText` | Törlöd ezt a fotót? / A fotó végleg törlődik a szerverről. Ezt nem lehet visszavonni. | Delete this photo? / The photo is deleted from the server for good. This can't be undone. |
| `entry.photosNoText` | {{count}} fotó, szöveg nélkül | {{count}} photo, no text / {{count}} photos, no text (`_one` / `_other`) |
| `deleteDialog.withMedia` | A bejegyzés {{items}} együtt végleg törlődik a szerverről. Ezt nem lehet visszavonni. | The entry is deleted from the server for good, together with {{items}}. This can't be undone. |
| `deleteDialog.recordings` / `.photos` / `.and` | {{count}} hangfelvétellel / {{count}} fotóval / " és " | {{count}} recording(s) / {{count}} photo(s) (`_one` / `_other`) / " and " |
| `journals.deleteHasMedia` | A naplóban {{count}} bejegyzés van, {{items}}. Mi legyen velük? | This journal has {{count}} entries with {{items}}. What should happen to them? |
| `journals.deleteAllTextMedia` | A {{count}} bejegyzés {{items}} együtt végleg törlődik. Nem lehet visszavonni. | The {{count}} entries and their {{items}} are deleted for good. This can't be undone. |
| `filters.photo` | Csak fotóval | Only with photos |
| `filters.chips.photo` | Fotóval | With photos |
| `filters.noPhotos.title` / `.text` | Még nincs fotós bejegyzésed / Egy bejegyzéshez a „Fotó hozzáadása” gombbal tehetsz képeket. | No entries with photos yet / Use "Add photos" on an entry to attach pictures. |
| `error.photo_not_found` | A fotó nem található. | Photo not found. |
| `error.photo_limit` | Egy bejegyzésben legfeljebb 20 fotó lehet. | An entry can hold up to 20 photos. |

The `{{size}}` in `tooLarge` is formatted like other sizes in the app ("31 MB").

## Privacy & data
- Stored: one re-encoded JPEG and one WebP thumbnail per photo under `media/<user>/photos/`, and a row with sizes
  and the upload time. No EXIF, GPS, XMP, camera data or date taken; the original upload is deleted with its temp
  file. Backups already cover `media/` (`docs/backup.md` drops "photos later" when this ships).
- Nothing leaves the server: photos are never sent to a transcription or AI vendor.
- File names never leave the browser (the part is named `photo`) and are never logged.
- Photos are served only to their owner, through signed-in routes; another user (admins too) gets 404.
- Browser caches keep thumbnails and images (`private`, immutable), like any page the owner has opened.

## Open questions
None. Owner answers in D-90; smaller calls in D-91 to D-96.

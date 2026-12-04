# 021 Chunked, resumable audio upload

Status: done
Milestone: 0.7.1

## Why
The owner wants to upload a 1.5 hour, 150 MB recording. Today an audio file goes up in one request, and reverse
proxies cap request bodies (Cloudflare's free plan at 100 MB, nginx at 1 MB by default), so it fails before it reaches
Nightjar. Phones also drop connections during long uploads, and today a drop means starting again from zero.
The owner picked our own small chunked endpoint over tus (D-102).

## Scope
In (mockup: `design/alkony/024-upload-resume.html`, screens `big`, `uploading`, `retrying`, `cutoff`, `resume`,
`wrongfile`, `finishing`, `done`, `toolarge`, `toolong`, `expired`, `recorder`, `resumeen`; screenshots in
`design/alkony/screenshots/024/`):
- **New upload API** under `/api/v1/uploads`: create, send parts, ask which parts arrived, complete, cancel.
- **One path** (D-103): the upload screen and the recorder both upload through it. The old single-request
  `POST /api/v1/recordings` is removed.
- **Parts of 8 MiB** (8,388,608 bytes), chosen by the server and returned on create; the browser sends one part at a
  time (D-104).
- **Limits stay as they are** (D-40): 200 MB per file and 3 hours per recording, enforced across the parts (D-107).
- **Automatic retries** for a failed part, then a "cut off" state with "Folytatás" that sends only the missing parts.
- **Resume after a reload** by picking the same file again (D-105).
- **Unfinished uploads expire** 24 hours after they were created (D-106).
- The upload screen shows the progress in MB; otherwise it stays as it is today.
- **Better default day** (D-110): the upload screen proposes the day from the recording time stored in the file (mp4/m4a `mvhd` creation time, then the `©day` tag), then a date in the file name, then the last-modified time. The user can still change it.

Out (not now): tus; parallel parts; part checksums; resuming after a reload without picking the file again (a copy
of the file in IndexedDB, or the File System Access API); the recorder resuming after a reload (the recording lives
only in the page until the M4 offline queue keeps it); photos (25 MB in one request, unchanged); asking before
leaving the page during an upload; a list of unfinished uploads on Home; pausing an upload by hand.

## Flows

```
Upload screen
  pick file ──► size > 200 MB or length > 3 h (when the browser can read it) ──► alert, no "Feltöltés"
  [Feltöltés] ──► POST /uploads {size, language, entryDate | entryId, journalId}  ──► {id, partSize, partCount}
                  remember {uploadId, name, size, ...} in localStorage
             ──► for each missing part, in order: PUT /uploads/:id/parts/:n  (8 MiB, one at a time)
                    fails ──► "Megszakadt a kapcsolat. Újrapróbáljuk… (n. próba)", waits, tries again
                    8 tries fail ──► cut off: [Folytatás] ──► GET /uploads/:id ──► send the missing parts
             ──► POST /uploads/:id/complete ──► "Ellenőrzés a szerveren…" ──► 201 recording ──► entry page
                    response lost / 5xx / 409 upload_busy ──► GET /uploads/:id every 2 s until done or failed
                    back to receiving after a 5xx, 3 times ──► cut off ("Folytatás")
  [Mégse] ──► abort, DELETE /uploads/:id, forget the record

Reload / reopen, then the upload screen
  record in localStorage ──► GET /uploads/:id
     receiving ──► card "Félbemaradt feltöltés" [Fájl kiválasztása és folytatás] [Elvetés]
                     same name and size ──► send the missing parts ──► complete
                     another file       ──► "Ez nem ugyanaz a fájl…", nothing sent
     done      ──► open its entry          failed ──► its error          404 ──► "…lejárt…"

Recorder  [Leállítás] ──► same create / parts / complete with the recording in memory
            tries run out ──► today's error + "Újrapróbálás" ──► same upload id, missing parts only

Server, complete
  receiving ─(all parts)─► joining ─► join parts ─► sniff ─► entry still there? ─► measure length ─► adopt + rows ─► done
                                          refused (415, 413, 404) ─► failed, parts removed
                                          crash or 500 ─► receiving again, parts kept
  24 h after create: upload-expire job ─► row and parts folder gone
```

## Data

Migration `0018_uploads` (the next free number when it is built), new table `uploads`:

| Column | Type | Notes |
|---|---|---|
| `id` | uuid, primary key | random |
| `user_id` | uuid, not null | references `users`, on delete cascade |
| `size_bytes` | integer, not null | the size declared on create, 1 to 200 MB |
| `part_size` | integer, not null | the part size when it was created, so a later change can't break it |
| `language` | text, not null | `hu`, `en` or `auto` |
| `entry_id` | uuid, null | add to this entry. No foreign key: complete checks it again |
| `entry_date` | date, null | or make a new entry for this day |
| `journal_id` | uuid, null | the new entry's journal (only with `entry_date`) |
| `status` | text, not null, default `receiving` | `receiving`, `joining`, `done`, `failed` |
| `recording_id` | uuid, null | set when done. No foreign key: the user may delete the recording later |
| `error` | text, null | the error code when failed |
| `created_at` | timestamptz, not null, default now | expiry is `created_at` + 24 h |

- Check constraint: exactly one of `entry_id` and `entry_date` is set.
- No index besides the primary key: every query is by id (and user), and the start-up reset reads a table of a few rows.
- Parts are files, not rows: `media/<user_id>/uploads/<upload_id>/<n>` with `n` the part index from 0, no
  extension, no file name. A part in progress is `<n>.<random>.tmp` in the same folder. Which parts arrived is read
  from the folder (D-104). `storage.ts` gets `uploadFolderKey(userId, uploadId)` and `uploadPartKey(userId, uploadId, n)`.
- Being under `media/<user_id>/`, parts go with the user delete and the start-up orphan sweep without new code.
- Drizzle schema gets the same table.

## Server behaviour

### Routes
Session needed (401 without). Everything is scoped by `request.me.id`; another user's upload, a made-up id or one
that isn't a UUID answers 404 `upload_not_found`, the same for admins.

| Route | Body | Answer |
|---|---|---|
| `POST /api/v1/uploads` | JSON `{ size, language, entryId? , entryDate?, journalId? }` | 201 with the upload state. 413 `file_too_large`; 400 `invalid_request`, `invalid_entry_date`; 404 `entry_not_found`, `journal_not_found` |
| `PUT /api/v1/uploads/:id/parts/:n` | `application/octet-stream`, the part's bytes | 204. 404 `upload_not_found`; 409 `upload_closed`; 400 `invalid_part`, `part_size_mismatch`; 415 `unsupported_audio` (part 0) |
| `GET /api/v1/uploads/:id` | | 200 with the upload state. 404 `upload_not_found` |
| `POST /api/v1/uploads/:id/complete` | empty | 201 with the recording (200 if it was already done). 409 `parts_missing`, `upload_busy`; 415 `unsupported_audio`; 413 `recording_too_long`; 404 `upload_not_found`, `entry_not_found`, `journal_not_found` |
| `DELETE /api/v1/uploads/:id` | | 204. 404 `upload_not_found`; 409 `upload_busy` |

Upload state (`uploadSchema` in `packages/shared/recordings`):
`{ id, size, partSize, partCount, received: number[], status, recordingId: string | null, entryId: string | null, error: string | null, expiresAt }`.
`received` is sorted; `entryId` is the recording's entry once done.

- **Create:** the fields follow today's upload rules: `language` required; exactly one of `entryId` and `entryDate`;
  `journalId` only with `entryDate`; `entryDate` not after today in the user's time zone; the entry and the journal
  must be the user's. `size` is an integer from 1; over `maxUploadBytes` (200 MB) answers 413 `file_too_large`
  before any byte is sent. It inserts the row, makes the parts folder and queues the expiry job (below).
  `partCount` is `ceil(size / partSize)`.
- **Parts:** part `n` holds bytes `n × partSize` up to `min((n + 1) × partSize, size)`, so every part has one exact
  length. The route has its own `application/octet-stream` parser that hands over the raw stream: nothing is
  buffered in memory and Fastify's 1 MiB body limit doesn't apply.
  - `n` must be an integer from 0 to `partCount - 1`, else 400 `invalid_part`. A status other than `receiving`
    answers 409 `upload_closed`.
  - A `content-length` that isn't the part's length answers 400 `part_size_mismatch` before reading. The stream is
    counted anyway; reading stops after one byte too many, and a body that is shorter or longer answers
    400 `part_size_mismatch`. The temp file is always removed in `finally`.
  - The body streams to `<n>.<random>.tmp`, then is renamed to `<n>`. A rename is atomic and replaces an earlier copy,
    so a part sent twice (a retry after a lost answer) ends up as one whole copy, two requests never write into the
    same file, and the order parts arrive in doesn't matter (D-104).
  - Part 0: its first 16 bytes go through `sniffAudio`. Not audio answers 415 `unsupported_audio`; the upload
    becomes `failed` with that error and its folder is removed, so a wrong file stops after 8 MB, not 150.
- **Get:** the row plus the part files in the folder (temp files ignored).
- **Complete** (D-106):
  - `done`: 200 with the recording (`toRecording`), or 404 `recording_not_found` if the user deleted it since.
  - `failed`: the stored error again, with its status code.
  - `joining`: 409 `upload_busy`.
  - `receiving` with parts missing: 409 `parts_missing`.
  - `receiving` with every part: `UPDATE … SET status = 'joining' WHERE status = 'receiving'`; only one request
    wins, a parallel one gets 409 `upload_busy`. Then, in the request:
    1. join the parts in index order into `storage.tempFile`, checking each part's length again;
    2. sniff the joined file (415 `unsupported_audio`);
    3. check the entry (404 `entry_not_found`) or the journal (404 `journal_not_found`) again, since time passed;
    4. measure the length with ffmpeg (415 `unsupported_audio` if unreadable, 413 `recording_too_long` over 3 h);
    5. `adopt` to `recordingKey`; one transaction makes the entry if needed, inserts the recording and sets the
       upload `done` with `recording_id`;
    6. remove the parts folder, announce the status and schedule transcription, as today; answer 201.
  - A refusal in steps 2 to 4 sets the upload `failed` with the error code, removes the parts folder and answers
    the error. Anything else (a crash, disk full, a 500) sets it back to `receiving` and keeps the parts, so the
    browser can ask again. The temp file is always removed; an adopted file is removed if the transaction fails
    (today's pattern).
  - The steps after the upload are today's `POST /recordings` code, moved into one `saveRecording` function used
    by complete.
- **Delete:** removes the row and the folder. 409 `upload_busy` while joining.
- **Start-up:** `UPDATE uploads SET status = 'receiving' WHERE status = 'joining'`, next to the orphan sweep. A crash
  mid-join leaves the parts, so the next complete works.

### Expiry (D-106)
- New pg-boss queue `upload-expire` (`retryLimit: 3`, `retryDelay: 600`), created in `jobs.start()` like the others.
- Create queues one job per upload: data `{ userId, uploadId }`, `startAfter` 24 hours (86,400 s), `singletonKey`
  the upload id. pg-boss keeps delayed jobs in Postgres, so they survive restarts; no scheduler is needed (the
  instance runs pg-boss with `schedule: false`).
- The handler deletes the row in any status but `joining` and removes `uploadFolderKey` (a folder that is already gone
  is fine). For a `joining` row it throws, so pg-boss tries again in 10 minutes.
- A `done` or `failed` row lives until then only so a repeated complete gets the same answer.

### Limits (D-107)
| What | Where | Answer |
|---|---|---|
| Declared size over 200 MB | create | 413 `file_too_large`, nothing made |
| Real bytes | every part, exact length | 400 `part_size_mismatch`; the sum of the parts can never be more than the declared size |
| Format | part 0 (first 16 bytes) and the joined file | 415 `unsupported_audio` |
| Length over 3 h | the joined file, ffmpeg | 413 `recording_too_long` |

### Rate limits (D-107)
- Create: 30 per minute per user (keyed by user id), like photo uploads.
- Parts: 120 per minute per user, and left out of the general 300-per-minute API limit, so a 200 MB file (25 parts)
  plus retries never runs into it, and two people behind one address don't share it.
- A part also counts against 600 per minute per address (everyone behind it), next to the per-user limit.
- A part sender that goes quiet for 60 s is dropped; a body that ends early answers 400 `part_size_mismatch` (a warning in the log, not an error).
- Get, complete and delete stay under the general limit.
- 429 answers `too_many_attempts` with `retry-after`.

### Other changes
- `POST /api/v1/recordings` is removed (D-103). The `@fastify/multipart` registration moves to the photo routes,
  its only remaining user, with the photo limits it already passes per request.
- The test app options get `uploadPartBytes` next to `maxUploadBytes`, so API tests can use small parts.
- Logs: request logs keep the route pattern only (spec 007), so upload ids and part numbers don't reach them either.
  No new metric: the HTTP metrics already count each route pattern.

## Web behaviour

- **API helper** `uploadAudio(blob, target, { onProgress, onRetrying, signal, uploadId? })` replaces
  `uploadRecording`, used by the upload screen and the recorder. It resolves to `{ recordingId, entryId }`.
  1. Without `uploadId`: create. With one: `GET` it first (404 means gone).
  2. Send the missing parts in order, one at a time, with XMLHttpRequest (progress) and `blob.slice`. The body is
     `application/octet-stream`; no file name is ever sent.
  3. Complete. 409 `parts_missing`: `GET` and send what's missing, then complete again. A lost answer, a 5xx (a proxy
     timeout too) or 409 `upload_busy`: `GET` every 2 s, for up to 10 minutes, until `done` (resolve), `failed`
     (reject with its error) or `receiving` (complete again, after a server restart). After 3 rounds of a failed complete
     followed by `receiving` it rejects with `UploadInterrupted`, so the user gets "Folytatás" instead of a loop.
     `finishUpload(uploadId)` does the same without the file, for a page reloaded while every part was already up.
- **Retries** (D-108): a network error, a 5xx, a 429 or a part with no upload progress for 30 s counts as a failed
  try. Waits between tries: 1, 2, 4, 8, 15, 30, 30, 30 s (8 tries, about 2 minutes); a part that gets through
  resets the count. `onRetrying(attempt)` drives the retry line. After the last try it rejects with
  `UploadInterrupted { uploadId }`. Any other 4xx rejects with its `ApiError` at once.
- **Progress:** bytes of the parts already up plus the loaded bytes of the part in flight, over the size.
  `upload.progress` shows "Feltöltés: 64,2 MB / 148,3 MB · 43%" (`formatSize` for both numbers).
- **Pending record** (upload screen only, D-105): `localStorage` key `nightjar.upload.<userId>` holds
  `{ uploadId, name, size, language, entryDate, entryId }`. Written after create; removed when the upload is done,
  refused, cancelled or discarded, when it is gone (404), and on sign-out (every `nightjar.upload.*` key). Reads and
  writes are wrapped in try/catch: without storage the upload still works, only the reload resume is missing.
  The file name stays on the device.
- **Upload screen** (`uploading`, `retrying`, `cutoff`, `resume`, `wrongfile`, `finishing`, `toolarge`, `toolong`,
  `expired`):
  - **Pick:** a file over 200 MB shows the alert `error.file_too_large`; a length over 3 h (when the `<audio>`
    probe reads one) shows `error.recording_too_long`. In both, "Feltöltés" is hidden and "Csere" stays. Nothing is
    sent.
  - **Uploading:** the file card with the MB line and the progress bar, then the hint "Ha megszakad a kapcsolat,
    onnan folytatjuk, ahol abbamaradt." Language and date are locked, "Mégse" stays.
  - **Retrying:** the bar stays where it was (muted), and under it a `role="status"` line "Megszakadt a kapcsolat.
    Újrapróbáljuk… (2. próba)" with a turning icon (still with reduced motion). No button.
  - **Cut off:** an alert "A feltöltés megszakadt. Ami már felért (64,2 MB), megmarad. Ha újra van internet,
    folytasd.", the card says "Megszakadt: 64,2 MB / 148,3 MB", and "Folytatás" (primary) carries on with the same
    file and upload id.
  - **Finishing:** after the last part, "Ellenőrzés a szerveren…" with a full bar; "Mégse" goes away (the server is
    already joining).
  - **Done:** the entry page opens (`replace`), as today.
  - **Refused** after the upload (415, 413 `recording_too_long`, 404): the same alerts as today, the record is cleared.
  - **Mégse** while uploading, retrying or cut off: abort the request, `DELETE` the upload (errors ignored), clear
    the record, back to the ready state with the file still picked.
- **After a reload** (opening `/upload` with a record of this user): `GET` the upload first.
  - `joining`, or `receiving` with every part: no card. The screen shows the file name with a full bar and "Ellenőrzés a szerveren…", finishes the upload by itself and opens the entry (cut off: the card below).
  - `receiving`: instead of the drop zone, a card (`section` named "Félbemaradt feltöltés") with the file name,
    "64,2 MB / 148,3 MB a szerveren", the language and the date, a muted bar, the text "A böngésző nem emlékszik a
    fájlra, ezért válaszd ki újra. Csak a hiányzó részt küldjük el. 24 órán belül folytathatod.", and the buttons
    "Fájl kiválasztása és folytatás" (opens the picker) and "Elvetés" (`DELETE`, clear, drop zone).
  - The picked file must have the same name and size. If it does, the missing parts go up and it completes. If not:
    the alert "Ez nem ugyanaz a fájl. Ezt válaszd: {{name}} ({{size}})." and nothing is sent.
  - `done`: open its entry and clear the record. `failed`: its error alert, clear. 404: the note "A félbemaradt
    feltöltés lejárt (24 óra után töröljük). Válaszd ki újra a fájlt." above the drop zone, clear.
- **Recorder** (`recorder`): "Leállítás" uploads the recording with `uploadAudio`; the saving line shows the same MB
  progress and, during retries, the same retry line. When the tries run out, today's error and "Újrapróbálás" stay
  (spec 003 AC-6); "Újrapróbálás" passes the same `uploadId`, so only missing parts go up (a 404 starts a new upload).
  No pending record: after a reload the recording is gone, as today.
- **M4 offline queue:** it will keep the recording (IndexedDB) with its target and upload id and call the same
  `uploadAudio(blob, target, { uploadId })`. The server needs nothing new for it.

## Acceptance criteria

Create, parts and limits (API)
- **AC-1** Given a signed-in user, when `POST /api/v1/uploads` with `size` 157,286,400, `language` `hu` and an `entryDate`, then 201 with `id`, `partSize` 8,388,608, `partCount` 19, `received` `[]`, `status` `receiving`, `recordingId` null and `expiresAt` 24 hours after the row's `created_at`; the folder `media/<user>/uploads/<id>/` exists and is empty, and one `upload-expire` job for it is queued to start 24 hours after `created_at`.
- **AC-2** Given a `size` of 200 MB + 1 byte, then 413 `file_too_large`; given `size` 0, -1 or 1.5, no `language`, both `entryId` and `entryDate`, neither, or `journalId` with `entryId`, then 400 `invalid_request`; given a future `entryDate`, 400 `invalid_entry_date`; given another user's entry or journal, 404 `entry_not_found` or `journal_not_found`; in every case no row, no folder and no job.
- **AC-3** Given an upload of 150 KiB with 64 KiB parts (3 parts), when the parts are sent in the order 2, 0, 1, then each answers 204, `GET` shows `received` `[0, 1, 2]`, and after complete the stored recording is byte for byte the original file.
- **AC-4** Given that upload, when a part is one byte short, one byte long, or has a `content-length` that doesn't match, then 400 `part_size_mismatch`, the part is not in `received` and no temp file is left in the folder; given `n` of 3, -1 or `x`, then 400 `invalid_part`.
- **AC-5** Given a part sent twice, then both answer 204 and it is listed once; given two parallel `PUT`s of the same part, one all `0x41` and one all `0x42`, then the stored part is entirely one of the two, never a mix.
- **AC-6** Given part 0 that starts with PDF or JPEG bytes, then 415 `unsupported_audio`, the upload's folder is gone, `GET` shows `status` `failed` and `error` `unsupported_audio`, and a further `PUT` answers 409 `upload_closed`.

Complete (API)
- **AC-7** Given every part of the English WAV fixture, when complete, then 201 with the recording (`mimeType` `audio/wav`, `durationMs` measured on the server, status `pending` or `skipped` as today), the file is at `media/<user>/recordings/<id>.wav`, the parts folder is gone, `tmp/` holds nothing from it, and `GET` shows `done` with the `recordingId` and `entryId`; a second complete answers 200 with the same recording and no second recording or entry exists.
- **AC-8** Given an upload with a part missing, then complete answers 409 `parts_missing` and the status stays `receiving`; given two completes at the same time, then exactly one recording is made and the other answer is 409 `upload_busy` or 200 with that recording.
- **AC-9** Given parts whose joined file is over 3 hours (the 10,900 s silent WAV of spec 003), then complete answers 413 `recording_too_long`; given audio magic bytes followed by garbage, 415 `unsupported_audio`; given an `entryId` whose entry was deleted after create, 404 `entry_not_found`; in each case no recording row, no file under `media/<user>/recordings/`, the parts folder is gone, `GET` shows `failed` with that error, and a repeated complete answers the same error.
- **AC-10** Given a complete that fails with an unexpected error (the join made to throw), then it answers 500, the status is `receiving` again and the parts are still there, and the next complete answers 201; given a row left in `joining` with its parts (a stopped server), when the server starts, then it is `receiving` and complete answers 201.

Delete, expiry, ownership, rate limits (API)
- **AC-11** Given an upload with 2 parts, when `DELETE`, then 204, the row and the folder are gone and `GET` answers 404; given an upload in `joining`, `DELETE` answers 409 `upload_busy`.
- **AC-12** Given uploads in `receiving` (with parts), `done` and `failed`, when their `upload-expire` jobs run, then their rows and folders are gone; given one in `joining`, the handler throws and the row stays; given a job whose upload was already deleted, it finishes without error; given a user deleted by an admin, their upload rows and `media/<user>` are gone.
- **AC-13** Given user A's upload, when user B (also as an admin) calls `GET`, `PUT` a part, complete or `DELETE` on it, then 404 `upload_not_found` and nothing changes; a non-UUID id answers 404; without a session every upload route answers 401.
- **AC-14** Given one user, then the 31st create within a minute answers 429 `too_many_attempts`, and the 121st part within a minute answers 429 while another user's part still answers 204; given an app whose general limit is 5 per minute, 10 parts in a row still answer 204.
- **AC-15** Given the new server, then `POST /api/v1/recordings` answers 404, and a photo upload (multipart) still answers 201.
- **AC-16** Given the flows of this spec (a full upload, a refused part 0, a failed complete) run in the browser with the marker file name `ZQX-PRIVATE-7781.m4a`, then no request URL or body under `/api/v1/` holds the marker, no captured log line holds it, and the parts on disk are named by their index only.

Upload screen (web)
- **AC-17** Given a 20 MB WAV picked on the upload screen and a Playwright route that answers 413 to any request body over 9 MB (the proxy cap, a test constant), when the user presses "Feltöltés", then the entry page opens with the recording, every request body under `/api/v1/` was at most 8 MiB, at least 3 part `PUT`s were sent, and no request went to `POST /api/v1/recordings`.
- **AC-18** Given an upload in progress, then the file card shows "Feltöltés: {{done}} / {{total}} · {{pct}}%" with both sizes as `formatSize` gives them, the progress bar's `aria-valuenow` matches, the hint "Ha megszakad a kapcsolat, onnan folytatjuk, ahol abbamaradt." shows, and language and date can't be changed.
- **AC-19** Given the second part's request fails once (aborted by the route), then "Megszakadt a kapcsolat. Újrapróbáljuk… (1. próba)" shows as a status, the part is sent again by itself, part 0 is not sent again, and the entry page opens.
- **AC-20** Given every part request fails after the first part, then after 8 tries with waits of 1, 2, 4, 8, 15, 30, 30 and 30 s the screen shows "A feltöltés megszakadt. Ami már felért (8,4 MB), megmarad. …" with "Folytatás"; when the network works again and the user presses it, then one `GET` runs, only the missing parts are sent, and it completes; a part with no progress for 30 s counts as a failed try.
- **AC-21** Given 2 of 3 parts on the server and the page reloaded, when the upload screen opens, then the card "Félbemaradt feltöltés" shows the file name and "16,8 MB / 20,0 MB a szerveren"; when the user presses "Fájl kiválasztása és folytatás" and picks the same file, then only the last part and the complete are sent and the entry page opens.
- **AC-22** Given that card, when the user picks a file with another name or size, then "Ez nem ugyanaz a fájl. Ezt válaszd: {{name}} ({{size}})." shows and no part is sent; when the user presses "Elvetés", then `DELETE` runs, the record is gone and the drop zone shows.
- **AC-23** Given a record whose upload answers 404, when the upload screen opens, then "A félbemaradt feltöltés lejárt (24 óra után töröljük). Válaszd ki újra a fájlt." shows above the drop zone and the record is gone; given a record whose upload is `done`, the entry page of its recording opens.
- **AC-24** Given an upload in progress, when the user presses "Mégse", then the part request is aborted, `DELETE` runs for the upload, the record is gone, the screen is back in the ready state, and no recording or entry was made.
- **AC-25** Given a picked file over 200 MB, then the alert "A fájl túl nagy (legfeljebb 200 MB)." shows, there is no "Feltöltés" and no request is sent; given a file whose length the browser reads as over 3 hours, then "A felvétel hosszabb 3 óránál." the same way; given the server refuses after the upload (415 or 413 `recording_too_long`), then today's alert shows and the record is gone.
- **AC-26** Given the last part is up, then "Ellenőrzés a szerveren…" shows with a full bar and no "Mégse"; given the complete answer is lost (the route aborts it once), then the page asks `GET /uploads/:id` until `done` and opens the entry, and only one recording exists.
- **AC-32** Given a reload while the server holds every part (`joining`, or `receiving` with all parts), then the upload screen finishes it by itself, with no card to pick the file, and opens the entry; given a complete that keeps failing with a 5xx and a `receiving` upload, then after 3 rounds the upload is cut off.
- **AC-27** Given a stored record, when the user signs out, then no `nightjar.upload.*` key is left in `localStorage`; given `localStorage` that throws, an upload still works.

Recorder (web)
- **AC-28** Given a recording stopped with "Leállítás", then it is uploaded with create, parts and complete and the entry page opens (spec 003 AC-3 still passes); given its first part fails once, it is sent again by itself with the retry line showing; given the tries run out, then "Újrapróbálás" (spec 003 AC-6) sends only the missing parts of the same upload, with no second create, and starts a new upload if the old one answers 404.

Default day (web)
- **AC-30** Given an mp4/m4a file, then the recording time is read from the `mvhd` box (version 0 or 1, seconds since 1904) with only the header bytes and the `moov` box read, whether `moov` is at the start or the end; a `©day` tag is used when `mvhd` has no plausible time; 0, the 1904 epoch, a time before 2000 and a time in the future are ignored; other formats give nothing; a file name with `20261120_101500`, `2026-11-20 10.15.00` or `Recording_20261120` gives that day only when it is a real day that is not in the future; the day is the calendar day in the user's time zone (23:30 UTC is the next day in Budapest).
- **AC-31** Given a file picked on the upload screen, then the day is taken from the file name when the file has no recording time, and from the last-modified time when it has neither; the user can still change it with the date dialog.

Look and access
- **AC-29** Given the upload screen states `big`, `uploading`, `retrying`, `cutoff`, `resume`, `wrongfile`, `finishing`, `toolarge`, `toolong`, `expired` and the recorder retrying, in `hu`, and `resume` in `en`, at 390 and 1280, light and dark, then axe reports no violations and the layout checks pass ("Fájl kiválasztása és folytatás" fits at 390); the retry and finishing lines are `role="status"` and the errors `role="alert"`.

## Test plan

API tests build the app with `uploadPartBytes` 64 KiB unless the AC needs the real 8 MiB, and use a harness helper
`uploadAudio(app, user, fields, file)` (create, parts, complete) that replaces today's multipart `upload` helper in
`voice-harness.ts`, so the spec 003, 009, 010 and 019 tests keep running on the new path. E2E uses the real part size.

| AC | Unit | Component / UI | API (integration) | E2E | Notes (fixtures, fakes, edge cases) |
|---|---|---|---|---|---|
| AC-1 | `partCount`, part ranges | | row, folder, job `start_after` | | job read with `boss.getJobById` |
| AC-2 | create body schema | | each refusal, nothing left | | |
| AC-3 | | | out of order, bytes equal | | random bytes after a WAV header |
| AC-4 | | | short, long, wrong `content-length`, bad `n`, no temp left | | folder listed after each |
| AC-5 | | | twice, parallel different bodies | | `Promise.all` of two injects |
| AC-6 | | | 415 on part 0, folder gone, 409 after | | PDF and JPEG headers |
| AC-7 | | | full complete, idempotent second complete | | `en-sample.wav`, fake transcriber |
| AC-8 | | | missing part, two parallel completes | | |
| AC-9 | | | too long, garbage, entry deleted, repeated answer | | long WAV made with ffmpeg as in spec 003 |
| AC-10 | | | 500 keeps parts, start-up reset | | join stubbed to throw once; row set to `joining` by SQL, then `start` |
| AC-11 | | | delete, busy | | |
| AC-12 | | | handler on each status, missing upload, user delete | | handler called with the job data |
| AC-13 | | | two users, admin, bad id, 401 | | |
| AC-14 | | | create and part limits per user, outside the general limit | | app built with the real limits, `rateLimitMax: 5` for the last case |
| AC-15 | | | old route 404, photo 201 | | |
| AC-16 | | | log capture with the marker | request URLs and bodies scanned for the marker | `test/support/log-capture.ts`; e2e via `page.on('request')` |
| AC-17 | | | | 20 MB WAV through the 9 MB cap | WAV written to `testInfo.outputPath` (header + silence); `page.route` with `postDataBuffer()` |
| AC-18 | progress fraction from parts | MB line, bar value, hint, locked fields | | | `formatSize` in `hu` and `en` |
| AC-19 | | retry line | | route aborts part 1 once | count `PUT`s per part |
| AC-20 | wait schedule, stall rule | give up, "Folytatás" sends only missing | | | fake timers, mocked XHR |
| AC-21 | | | | reload with part 2 held, pick again | file picked from disk (same name and size) |
| AC-22 | name + size match | wrong file alert, discard | | | |
| AC-23 | | expired note, done opens entry | | | mocked `GET` 404 / `done` |
| AC-24 | | | | cancel mid-upload, `DELETE` seen, no entry | route slows parts down |
| AC-25 | pre-check rules | size and length alerts, server refusals | | | `File` with a fake size; probe mocked to 3 h 12 min |
| AC-26 | | finishing state | | route aborts complete once | entry count checked through the API |
| AC-27 | | sign-out clears; throwing storage | | | `localStorage` stubbed to throw |
| AC-28 | | recorder retry, resume with the same id, 404 starts over | | fake mic → entry page (existing spec 003 tests) | |
| AC-29 | | | | axe + `expectLayout` per state | states reached with `page.route` holds and `page.clock`; parallel-safe. The recorder retry state is part of the same test |
| AC-32 | `maxCompleteRounds` with fake timers, `finishUpload` | finishing view, cut-off card | | | `src/021-upload-client.test.ts`, `src/021-upload-screen.test.tsx` |
| AC-30 | m4a fixtures built in the test (moov first and last, versions 0 and 1), implausible values, file name patterns, time zone edge | | | | `src/021-upload-date.test.ts` |
| AC-31 | | name wins over last-modified, user can change it | | | `src/021-upload-screen.test.tsx` |

Also covered: both languages for every new string (i18n completeness test), a 1-byte file (one part), a file of
exactly 8 MiB (one part) and 8 MiB + 1 (two parts), and the spec 003 AC-8 / AC-9 tests moved to the new path.

## i18n
New or changed keys, in both `hu` and `en`. Errors reuse `error.file_too_large`, `error.recording_too_long`,
`error.unsupported_audio`, `error.entry_not_found`, `error.generic`. The new server codes (`upload_not_found`,
`upload_closed`, `upload_busy`, `parts_missing`, `invalid_part`, `part_size_mismatch`) are handled by the client and
never shown, so they get no text.

| Key | hu | en |
|---|---|---|
| `upload.progress` (changed) | Feltöltés: {{done}} / {{total}} · {{pct}}% | Uploading: {{done}} / {{total}} · {{pct}}% |
| `upload.resumeHint` | Ha megszakad a kapcsolat, onnan folytatjuk, ahol abbamaradt. | If the connection drops, we carry on where it stopped. |
| `upload.retrying` | Megszakadt a kapcsolat. Újrapróbáljuk… ({{attempt}}. próba) | Connection lost. Trying again… (attempt {{attempt}}) |
| `upload.cutOff` / `.cutOffText` | A feltöltés megszakadt. / Ami már felért ({{done}}), megmarad. Ha újra van internet, folytasd. | The upload was cut off. / What's already up ({{done}}) is kept. Continue when you're back online. |
| `upload.cutOffShort` | Megszakadt: {{done}} / {{total}} | Cut off: {{done}} / {{total}} |
| `upload.continue` | Folytatás | Continue |
| `upload.finishing` | Ellenőrzés a szerveren… | Checking on the server… |
| `upload.unfinished` | Félbemaradt feltöltés | Unfinished upload |
| `upload.unfinishedSize` | {{done}} / {{total}} a szerveren | {{done}} / {{total}} on the server |
| `upload.unfinishedText` | A böngésző nem emlékszik a fájlra, ezért válaszd ki újra. Csak a hiányzó részt küldjük el. 24 órán belül folytathatod. | Your browser doesn't remember the file, so pick it again. We only send the missing part. You can continue within 24 hours. |
| `upload.pickAndContinue` / `.discard` | Fájl kiválasztása és folytatás / Elvetés | Pick the file and continue / Discard |
| `upload.wrongFile` | Ez nem ugyanaz a fájl. Ezt válaszd: {{name}} ({{size}}). | That's not the same file. Pick this one: {{name}} ({{size}}). |
| `upload.expired` | A félbemaradt feltöltés lejárt (24 óra után töröljük). Válaszd ki újra a fájlt. | The unfinished upload expired (we delete them after 24 hours). Pick the file again. |

The recorder's saving line uses the changed `upload.progress` too.

## Privacy & data
- Stored: the `uploads` row (sizes, language, target entry or date, status, ids) and the parts as files named by
  index under `media/<user>/uploads/<id>/`, for at most 24 hours. After a successful complete the parts are removed
  at once; after a refusal too.
- The browser never sends the file name (the old multipart field `filename` is gone). It keeps the name in its own
  `localStorage` for the resume card, only for the signed-in user, and clears it on sign-out.
- Nothing new is logged: request logs keep the route pattern only (spec 007).
- Nothing leaves the server.

## Docs to update when built
- `docs/specs/003-voice-entries.md`: the upload API line points to this spec; AC-8 and AC-9 stay, tested on the new path.
- `docs/architecture.md`: data folder (`media/<user>/uploads/`), the `uploads` table, the `upload-expire` queue, API uploads line.
- `docs/self-hosting.md` "Limits": audio goes up in 8 MiB parts, so Cloudflare's 100 MB cap no longer matters; behind
  nginx set `client_max_body_size 30m` (photos are up to 25 MB in one request).

## Open questions
None for the build. Owner answers needed for the mockup (see the review page); decisions D-103 to D-108.

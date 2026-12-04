# Decisions

Newest at the bottom. To change a decision, add a new entry that replaces the old one.

## Open (need the owner)

| # | Question | Options |
|---|---|---|
| O-6 | Model folders of a model that a later release removes from `models.json` stay on disk with no Delete button | Leave, or list and delete unknown folders in Settings. Decide when a model is first dropped |
| O-8 | After a timeout the cloud job gives up on a copy it could not delete, and cleanup retries stop after about 7 minutes. The copy stays at the vendor until the next restart (the start-up cleanup deletes it) | Leave (rare), or add a daily cleanup run. Decide if it ever shows up |
| O-5 | Speech recognition approach | Round 2 done (150 FLEURS sentences/lang, fairer scoring, `eval/reports/public-round2-2026-11-26.md`): Whisper turbo HU 15.5% / EN 5.2% WER at RTF 0.39; large-v3 13.6% and BuzzASR 12.4% HU but ~6x slower (RTF 2.2, 5 GB RAM); Canary 16.3%; Parakeet 30.9%. Lean: turbo. Owner decides after own clips + Soniox yardstick |

## Requirements the owner asked for

Voice + typed entries · Hungarian and English recordings · offline transcription · HU/EN UI · Journiv-like
look-backs and prompts · photos attached to entries · AI via Claude first and local models to tag, extract
metadata and summarize transcribed entries · MCP server · self-hosted, Docker, pipeline publishing to Docker Hub ·
open source on GitHub · designed UI · automated tests (unit, UI, e2e) with a test plan in every spec ·
secure, current packages, observable, measurable.

Needed to make those work: login, list of entries (timeline), edit/delete, transcription model download,
language setting.

## Suggested features

Owner's answer (2026-11-26): **in scope** S-1, S-4, S-5, S-6, S-7, S-8, S-9. **Backlog:** the rest.

| # | Feature | Status |
|---|---|---|
| S-1 | Search (Hungarian-aware) | in scope |
| S-2 | Export zip + backup guide | backlog |
| S-3 | Import from Day One / Journiv / Markdown | backlog |
| S-4 | Mood | in scope, 0.5 (D-64, spec 013) |
| S-5 | Manual tags + filters (AI tags exist either way) | filters in 0.6; manual tags and tag management back to backlog (D-71) |
| S-6 | Calendar view + gentle stats | in scope |
| S-7 | Multiple journals, favourites | in scope, 0.6 (D-66) |
| S-8 | Upload an existing audio file | in scope |
| S-9 | Offline recording queue | in scope |
| S-10 | Share target, iOS Shortcut / Android widget | backlog |
| S-11 | Playback with word highlighting | in scope, 0.7 (D-89) |
| S-12 | Ask your journal (semantic search + answers) | backlog |
| S-13 | Monthly summaries | backlog |
| S-14 | More users per instance (family) | in scope, 0.5 (D-63, spec 012) |
| S-15 | Passkeys | backlog |
| S-16 | AI photo captions | backlog |
| S-17 | Native app wrapper (Capacitor) | backlog |
| S-18 | Also publish images to GHCR | backlog |
| S-19 | Keyboard shortcuts (desktop): R record, N new, / search, Ctrl+Enter save, Esc, J/K, ? | suggested, not M1 |
| S-20 | Plugins to extend the app (like Wealthfolio) | backlog, later milestone. Keep `Transcriber` / `AiProvider` as clean seams |
| S-21 | Public demo instance: log in and try it, sample data, reset on a schedule | backlog. Keep sample data as a seed script and allow a demo flag later |
| S-22 | Ready-made Grafana dashboard file in the repo | backlog (owner: good for later) |
| S-23 | Admin "System" page: queue length, transcription speed, recent errors | backlog (owner: good for later) |
| S-24 | Transcribe all recordings again in bulk (for example after switching to Large-v3) | suggested (not in spec 009) |
| S-25 | Check the host's free RAM and warn before switching to a heavy model like Large-v3 | suggested (not in spec 009) |
| S-26 | Cloud providers for the AI features (M3), reusing the provider registry and the encrypted key store | suggested (not in spec 010) |

## Decided

| # | Date | Decision | Why |
|---|---|---|---|
| D-01 | 11-24 | TypeScript everywhere, pnpm workspace (`server`, `web`, `shared`) | Owner is a TS dev. Python only for one-off tooling |
| D-02 | 11-24 | AGPL-3.0, DCO sign-off | Blocks closed SaaS forks, still fully open source |
| D-03 | 11-26 | GitHub `porsk/nightjar`, public | Owner created it |
| D-04 | 11-24 | Latest stable of everything (Node 26 LTS, pnpm 12) | Owner's rule. Check registries, Dependabot keeps it fresh |
| D-05 | 11-26 | Name: **Nightjar** | Bird that sings at dusk, plus a jar to keep things |
| D-06 | 11-26 | Keep it simple: no layer or tool until something needs it | Owner's rule |
| D-07 | 11-26 | Scope: asked-for features + S-1, S-4 to S-9. Rest is backlog | Owner's answer |
| D-08 | 11-26 | Dev: Postgres in Docker, Node + Vite on the host. Prod and e2e in Docker | Fast reloads on Windows |
| D-09 | 11-26 | Transcripts stored separately from entry text, tied to their audio | Keeps audio and text linked |
| D-10 | 11-26 | Images published to Docker Hub as `porsk/nightjar` only | Owner's Docker Hub account. GHCR not asked for |
| D-11 | 11-26 | Short backup guide (docs only) in M1. Export zip stays in backlog | Owner picked option A |
| D-12 | 11-26 | High-level plan approved. Speech recognition stays open until the eval | Owner |
| D-13 | 11-26 | Task tracking in GitHub: milestones M0 to M4, issues per WP / spec, labels. Docs keep decisions, requirements, specs | Owner asked for GitHub tracking |
| D-14 | 11-26 | TypeScript 6 (latest 6.x) everywhere for now. Move to TS 7 once typescript-eslint supports it | typescript-eslint refuses TS 7. Owner picked A |
| D-15 | 11-26 | Build for one user now, but architect for many: every row and file belongs to a user, every query scoped to the signed-in user, auth via Better Auth so OAuth providers can be added by config, no single-user shortcuts. Hosted (SaaS) version may come later, same code. Nothing of this is built before it is planned | Owner: family accounts on a homelab, OAuth and a hosted paid version later |
| D-16 | 11-26 | Design direction: **1 Alkony** (dusk: indigo night, amber glow, round amber record button). Desktop views next | Owner pick |
| D-17 | 11-26 | Speech eval round 2: fairer scoring, bigger sample, Whisper turbo vs large-v3 vs BuzzASR HU fine-tune vs Canary-1B-v2. Owner clips later | Owner: 20% WER not good enough |
| D-18 | 11-26 | Fast follow after round 2: Soniox as a cloud yardstick in the eval, piloted once the owner has an account | Owner |
| D-19 | 11-26 | CI checks PR titles are conventional commits. CodeQL runs as a workflow file, not the one-click setup | Owner OK |
| D-20 | 11-26 | Default speech model: Whisper large-v3-turbo (int8, sherpa-onnx). Final pick after owner clips + Soniox yardstick | Best speed/accuracy trade-off. Owner homelab: old 4-core i5, no GPU, 8 GB RAM shared with other services |
| D-21 | 11-26 | Hardware target = owner homelab (4 cores, 8 GB shared). Transcribe one job at a time; load the model only while jobs run | Turbo peaks ~2.5 GB RAM; must not starve other services |
| D-22 | 11-26 | Desktop: the sidebar record button is hidden on Home (big button is there) and while recording | Owner |
| D-23 | 11-26 | Transcription is optional, off by default. Admin turns it on in Settings: the model downloads to /data/models with progress (or is used as is if already there), then new recordings are transcribed, with an option to also transcribe recordings that were never transcribed. Off: voice entries keep audio only. Nothing baked into the image | Owner: plug and play, ship without it if not wanted |
| D-24 | 11-26 | AI is off by default. When it comes (M3), the admin sets the provider and API key in the Settings screen (stored encrypted); each user opts in for their own entries. Not planned before M3 | Owner: settings are easier; leave Claude out for now |
| D-25 | 11-26 | No keyboard shortcuts in M1; S-19 stays a suggestion | Owner OK |
| D-26 | 11-26 | Owner runs Nightjar behind a reverse proxy on an own (sub)domain with https. The iPhone test (WP6) uses that setup | Owner |
| D-27 | 11-26 | M1 mockups approved (`design/alkony/m1.html`): upload button on Home and entry, log out in Settings > Fiók, plain Markdown textarea (rendered when reading, no toolbar), 3-step wizard with download progress in Settings, mobile primary button at the bottom | Owner |
| D-28 | 11-26 | iPhone recording test moves to a later phase (owner has no iPhone; a friend may test when the app is close to ready) | Owner |
| D-29 | 11-26 | CI upgrade test, added right after the first release: start the previous release, save sample data, start the new image on the same database, check migrations ran and the data is intact | Owner: pulling a new version must just work |
| D-30 | 11-26 | M1 specs approved with these answers (m1-summary open questions): 1 B setup code from container log, 2 A, 3 A, 4 A, 5 A, 6 A, 7 B confirm discard, 8 A, 9 A, 10 C /metrics on a separate internal port not exposed by default, 11 A, 12 A installable PWA in M1, 13 A several entries per day | Owner: all looks good |
| D-31 | 11-26 | English is the default UI language: setup wizard starts in English (Hungarian can be picked), new users default to English. Default recording language follows the UI language picked | Owner: makes more sense for a shared project |
| D-32 | 11-26 | Scale-ready from day one, no new services: live events go through Postgres LISTEN/NOTIFY (no in-process emitter for cross-request events); code has separate web and worker entry points, one process runs both for now; every job is safe to retry or run twice; storage module works with keys, not paths; no important state in process memory (login rate limit is the one accepted exception). No message broker | Owner: keep a later SaaS possible without a rewrite |
| D-33 | 11-26 | Before sign-in the UI follows the browser language (hu browser gets Hungarian), English otherwise | Owner |
| D-34 | 11-26 | First release 0.1.0 (release-please PR) once specs 001 + 002 are merged: you can log in and write. The CI upgrade test (D-29) starts from there. Claude may merge reviewed, green PRs; releases need the owner OK | Owner |
| D-35 | 11-26 | M1 build order with parallel rounds: 001, then a small fix so each e2e run picks its own free ports, then 002 ∥ 006, 003 ∥ 004, 005 ∥ 008. Each spec its own worktree, PR, review, merge | Owner OK |
| D-36 | 11-26 | Spec 001 engineering calls: auth secret generated on first start and stored in `instance_settings`; `NIGHTJAR_TRUST_PROXY` is a hop count for reverse proxies (the proxy must keep the Host header); global 300/min per-IP limit, 10/min on sign-in and setup; fonts bundled; only sign-in, sign-out and get-session exposed, sign-up off; setup code stored as a hash in `instance_settings`; the wizard's transcription-on saves the flag, the download comes with 003 | Orchestrator, owner informed |
| D-37 | 11-26 | Logo: the minimalist mockup bird (option A), `design/logo/nightjar.svg` | Owner pick |
| D-46 | 11-27 | Search matches anywhere inside words (`pg_trgm`), no stemming; owner chose B over word-start matching on 2026-11-27. Replaces the full-text part of P-04 | Owner: "egy" found but not highlighted, "beje" found nothing in 0.2.0 |
| D-47 | 11-27 | Second transcription model: Whisper large-v3 int8 (sherpa-onnx) next to turbo; turbo stays the default. Instance-wide, admin-only model list in Settings > Transcription: download, use, delete. Picking a model that is not downloaded downloads it, then makes it active; downloaded models are kept when switching; the active one can't be deleted. A job uses the model active when it starts, switching never interrupts a running job, one model in memory at a time. A third model, Turbo full precision (fp32, 3,2 GB, about 4 GB RAM), is for older CPUs without int8 acceleration (owner's i5-6500T, no VNNI); no loop guard for them. Spec 009 | Owner's 4-core / 8 GB box, own Hungarian clips: large-v3 ~18% WER vs turbo ~26%, but RTF ~2.7 vs 0.4 and peak RAM ~4.7 GB vs 2.1 GB |
| D-48 | 11-27 | "Transcribe again" per recording (entry owner, recording menu) with the active model: confirm first if the transcript was edited by hand, the old transcript stays until the new one arrives and stays on failure. Every transcript keeps the id of the model that wrote it and the card shows it quietly (existing transcripts are turbo). Bulk re-transcribe and RAM checks are not in scope (S-24, S-25). Spec 009 | Owner: redo old recordings with the better model and compare |
| D-49 | 11-28 | Cloud transcription is an instance-wide admin setting, not per recording. Local models (spec 009) and cloud providers are all "engines" in one list; exactly one is active for the whole installation. Switching follows spec 009: a running job finishes on the engine it started with. Spec 010 | Owner. Own Hungarian clips: Soniox 7.9% WER, Gladia 17.9%, local large-v3 17.9%, turbo 25.7% |
| D-50 | 11-28 | Providers now: Soniox (`stt-async-v6`) and Gladia (`solaria-1`). Plug and play: one module per provider declaring id, label, secret fields (API key), capabilities (max audio length, accepted formats, languages) and price per hour; a registry; the job pipeline is provider-agnostic | Owner |
| D-51 | 11-28 | Settings > Transcription: one engine list grouped Local (chip icon) and Cloud (cloud icon). A cloud engine needs an API key before it can be used. Key entry is write-only (masked "saved" state, replace, remove), encrypted at rest, never returned by the API, never logged or put in error messages. A "check key" button tests a key with one cheap authenticated call, no audio sent (ok / invalid key / can't reach) | Owner (check key moved into scope on 11-28) |
| D-52 | 11-28 | Cloud vs local icon in the engine list and on the transcript label (cloud icon + "Soniox"); while a cloud engine is active the record screen (and desktop sidebar) say the recording is transcribed in the cloud | Owner |
| D-53 | 11-28 | After every job attempt the audio and the transcript are deleted at the provider; a failed delete is logged without content and retried by a cleanup job. No text, file names or keys in logs. The transcript keeps the id of the engine that made it | Owner |
| D-54 | 11-28 | Recordings longer than a provider's max (Gladia 135 min) are split with ffmpeg (stream copy, cut in a pause) into parts under the limit, transcribed one by one and joined. Generic for any provider with a max. A container the provider doesn't accept is remuxed with stream copy (webm/opus to ogg for Gladia), driven by the provider's accepted formats | Owner |
| D-55 | 11-28 | The entry language is passed as a hint; `auto` uses the provider's detection (Soniox hints `hu`, `en`) | Owner |
| D-56 | 11-28 | Cloud failures (bad key, no credit, provider down, timeout) put the recording in `failed` with a plain-words reason; "transcribe again" works; no automatic fallback to local (it would silently change where audio goes). Retries follow the pg-boss settings, except permanent errors fail at once; job expiry becomes at least 30 min for every job | Owner |
| D-57 | 11-28 | Cost: not on the recording screen. Each cloud engine row in Settings shows "This month: X h, about $Y (estimate)" = audio length of transcripts made by that engine this month x the provider's declared price | Owner |
| D-58 | 11-28 | The owner's Soniox account is US region; fine for now. No provider region choice | Owner |
| D-59 | 11-28 | Provider API keys are encrypted under an instance secret: `NIGHTJAR_SECRET_KEY` (64 hex characters, `openssl rand -hex 32`) when set, else a `secret.key` file the server makes on first start in the data folder. Back the file up with the database (the existing data-folder backup has it); without it the provider keys must be entered again. Better Auth's `auth_secret` is not used (same database as the keys). Spec 010 | Owner picked A with an env override |
| D-60 | 11-28 | Privacy notes only in Settings. No "your voice stays on your server" or "transcribed in the cloud" note anywhere else: the existing sidebar and record-screen note goes away. The cloud / local icon on the transcript label stays. Replaces the record-screen hint of D-52. Spec 010 | Owner |
| D-61 | 11-28 | Settings in tabs: Általános (General), Átírás (Transcription, admin), Felhasználók (Users, admin), Fiók (Account). One URL per tab (`/settings/general`, `/transcription`, `/users`, `/account`; `/settings` opens General). Tabs sit at the top of the page on phone and desktop, so they don't clash with the bottom tab bar or the sidebar. A basic user sees General and Account only. Mockup `design/alkony/011-settings-users.html`, spec 011 | Owner approved the mockups |
| D-62 | 11-28 | Appearance switch in General: Rendszer (System, default) / Világos (Light) / Sötét (Dark), saved per user like the UI language, applied at once without a reload and with no flash on load. Replaces "no theme setting" (design.md, spec 006 AC-9). Spec 011 | Owner |
| D-63 | 11-28 | Several users per instance (S-14). No public sign-up: an admin creates accounts in Settings > Users (name, username, role user/admin, a starting password the admin sets, not forced to change). Admins edit name and role and set a new password; delete removes the user with all their entries, recordings, transcripts and files, confirmed by typing the username. There is always at least one admin. Admins can't read other users' entries anywhere (no "view as"). Every user changes their own password in Account (current password needed). Specs 011, 012 | Owner approved the mockups |
| D-64 | 11-28 | Mood: variant A (faces). One optional mood per entry on a 1-5 scale (Nehéz, Borongós, Rendben, Jó, Nagyszerű / Rough, Low, Okay, Good, Great), cool blue to warm amber, no red, always with its word. Picked in the writer and on the entry (one-time card after a recording), shown as a chip on the entry and in the timeline card. Stored as 1-5 so 0.8 can chart it. B (colour scale) and C (words) dropped. Spec 013 | Owner pick |
| D-65 | 11-28 | Download a recording from the recording card's "…" menu ("Letöltés", next to "Átírás újra"), file named `nightjar-YYYY-MM-DD-HHMM.<ext>`. Spec 014 | Owner |
| D-66 | 11-28 | M2 ships as smaller releases: 0.5 settings tabs, appearance, users, mood, download; 0.6 journals, tags, favourites; 0.7 photos; 0.8 calendar and stats, look-backs, prompts. Mood moves from M2's list into 0.5 | Owner |
| D-67 | 11-28 | 0.5 open questions answered as recommended (replaces O-9 to O-15): usernames are fixed; an admin can't delete themselves from Users and can drop their own admin role only while another admin exists; editing yourself in Users links to Account for the password; a password change (own or admin reset) signs that user out on other devices (own change keeps this device); downloads keep the stored file type; basic users see one read-only line in General with where transcription runs (provider named); mood picker under the text plus a one-time card after a recording. Specs 011 to 014 approved | Owner |
| D-68 | 11-28 | Transcript label by role: admins see the engine on the recording card (model or provider name, as specs 009, 010); basic users see only "Helyi" / "Felhő" (Local / Cloud) with the icon, since provider names mean little to them. Settings > General still names the provider for basic users. Display only. Spec 012 | Owner |
| D-69 | 11-28 | An entry belongs to exactly one journal (journals are folders, not labels); tags cover the "several" case. Journals, tags and favourites are private to each user; admins can't see them | Owner |
| D-70 | 11-28 | In scope for 0.6, next to journals, manual tags, filters and favourites: an emoji or colour per journal, mood as a filter on the timeline and in search, and tag management (rename, merge, delete a tag everywhere). Open details in O-17, O-24, O-25. Mockups `design/alkony/015-journals-tags.html`, `016-filters.html` | Owner |
| D-71 | 11-29 | 0.6 mockup answers (replace O-16 to O-26 and the tag parts of D-70): **tags are out of 0.6** (manual tags, tag filters, tag management go back to the backlog, S-5). Journal switcher A: a journal pill in the header of Ma, Idővonal and Keresés, hidden while there is only the default journal. Journal look: one optional emoji, any emoji, picked from 11 suggestions or typed in a field that takes exactly one emoji; no colour; no emoji shows the book icon. Deleting a journal with entries: one dialog, move the entries to another journal (default) or delete them with their recordings after typing the journal name. New entries from "Minden napló" go to the default journal, which can be renamed but not deleted. The journal shows as a quiet line above the entry date; moving is in the entry's "…" menu. The star shows on timeline cards only for favourites. Filters: journal (the pill), date range (Bármikor, Ez a hét, Ez a hónap, Ez az év, or own from / to, by entry date), mood (several faces, any matches), favourites only, with a recording; every filter narrows. A "has photos" filter waits for photos in 0.7. Mockups `design/alkony/015-journals.html`, `016-filters.html` | Owner |
| D-72 | 11-29 | Journals are a `journals` table (name, optional emoji, default flag) with `entries.journal_id` not null. Composite foreign keys make sure an entry's journal and a user's current journal belong to that user; the entry key is `NO ACTION` so a user delete still cascades. Migration `0014_journals` puts every existing entry into its owner's new default journal. Spec 015 | Proposed by Claude (owner approved the design, D-71) |
| D-73 | 11-29 | The default journal is named by the user's UI language when it is made: "Napló" (`hu`) or "Journal" (`en`); the migration uses each user's current UI language. Renaming works as for any journal. Spec 015 | Proposed by Claude |
| D-74 | 11-29 | Journal names: trimmed, 1 to 40 characters, unique per user ignoring case. Spec 015 | Proposed by Claude |
| D-75 | 11-29 | A journal emoji is exactly one grapheme that is an RGI emoji, or one pictographic character with an optional VS16; at most 32 UTF-16 units; checked by the same shared helper in the form and on the server; stored as typed. Spec 015 | Proposed by Claude |
| D-76 | 11-29 | The current journal (the pill) is a per-user setting on the server (`users.current_journal_id`, `null` = "Minden napló"), so it survives reloads and follows the user to other devices. The web sends `journalId` for new entries and recordings; an API call without it puts the entry into the default journal. Spec 015 | Proposed by Claude |
| D-77 | 11-29 | Journal lists (pill, move dialog, Settings) show the default journal first, then the others oldest first, each with its entry count. Spec 015 | Proposed by Claude |
| D-78 | 11-29 | Hungarian strings that put "a" / "az" before a journal name pick "az" when the name starts with a vowel letter, else "a" (names starting with a number or emoji may read slightly off; accepted). Spec 015 | Proposed by Claude |
| D-79 | 11-29 | Journal changes reach a user's other open devices on their next refetch (window focus, navigation); no new live event. Spec 015 | Proposed by Claude |
| D-80 | 11-29 | The writer's journal chip is only on new entries; an existing entry moves through the "…" menu. The upload screen shows no destination line but uses the same journal rule as the recorder. Spec 015 | Proposed by Claude |
| D-81 | 11-29 | Applied filters live in the page URL of Idővonal and Keresés (presets by name, so "Ez a hét" stays relative), so reload, Back and Forward keep them; the tab bar opens the page without filters; search words stay out of the URL. Spec 017 | Proposed by Claude |
| D-82 | 11-29 | Date filter: on the entry date, presets from today in the user's time zone, week Monday to Sunday (owner OK'd, D-71); an own range may be open on one side, a "from" after "to" is swapped, own dates can't be after today (the existing date dialog). Spec 017 | Proposed by Claude |
| D-83 | 11-29 | A timeline page carries `total` only when a filter other than the journal is set, so the plain timeline runs no count. Filters use the indexes from specs 004, 015 and 016; no extra index. Spec 017 | Proposed by Claude |
| D-84 | 11-29 | Deleting a journal together with its entries removes the rows in one transaction and the audio files after the commit; a crash in between leaves orphan files in the user's media folder (accepted, rare). Spec 015 | Proposed by Claude |
| D-85 | 11-29 | Favourite is a flag on the entry; a new entry is never a favourite; starring changes nothing else (date, text, mood, journal, search text). Spec 016 | Proposed by Claude |
| D-86 | 11-29 | When a search with filters finds nothing, the page counts the same words without filters across all journals; "Keresés szűrők nélkül" clears the filters and sets the pill to "Minden napló". Spec 017 | Proposed by Claude |
| D-87 | 11-29 | 0.6 round-2 mockups approved as they are (`design/alkony/015-journals.html`, `016-filters.html`), including: the date range filters on the entry date with the week Monday to Sunday, "has audio" means at least one recording, the journal filter is the header pill, the default journal is named "Napló" (D-73 names it "Journal" for an English UI). Specs 015, 016, 017 written and approved for build | Owner |
| D-88 | 11-29 | Admin picks the new user's language when creating them (defaults to the admin's own); it sets their UI language and default journal name | Owner |
| D-89 | 11-30 | S-11 word-highlight playback and 0.7/0.8 scope picked by the owner (2026-11-30): 0.7 is photos on entries, the "has photos" filter and playback with word highlighting (while a recording plays, the spoken word is marked in its transcript; tapping a word seeks there). 0.8 stays calendar and stats, look-backs, prompts. Mockups first: `design/alkony/017-photos.html`, `018-playback.html`, research `docs/research/0.7-photos-and-word-timing.md` | Owner |
| D-90 | 12-04 | 0.7 mockup answers (replace the open "0.7 Q1 to Q8"), option A on all eight: HEIC is refused with a clear message (the picker lists JPEG first, so an iPhone converts); we keep one JPEG of at most 2560 px on the long side plus a thumbnail, the original is dropped, EXIF (GPS included) is stripped and the photo auto-oriented; cards and search show one side thumbnail with "+N"; the entry page shows a square grid and a tap opens a full-screen viewer; local Whisper gets word times estimated inside VAD phrases, Soniox and Gladia use their real word times; an edited transcript keeps the highlight by re-aligning times with a word diff on save; the highlight is a mark on the current word only; limits are 25 MB per photo and 20 photos per entry. The designer's own calls in the research doc are approved too (JPEG, PNG, WebP checked by bytes; processing in the upload request; order as added, no captions; photo-only entries; download in the viewer; delete dialogs name the photo count; "Fotóval" filter with `photo=1`; one recording plays at a time; tap a word to seek and play; follow the word until the user scrolls, then "Vissza a lejátszáshoz"; with no timings the menu hints that "Átírás újra" adds them). Mockups `design/alkony/017-photos.html`, `018-playback.html` approved. Specs 018, 019 | Owner |
| D-91 | 12-04 | A photo always belongs to an existing entry (`POST /entries/:id/photos`); the writer creates a new entry, even with no text, before its first photo. Files sit at fixed keys by photo id (`media/<user>/photos/<id>.jpg`, `.thumb.webp`), no path column. Spec 018 | Proposed by Claude |
| D-92 | 12-04 | Deleting an entry removes its recording and photo files after the commit, like the journal delete (D-84), instead of before the row delete. Spec 018 | Proposed by Claude |
| D-93 | 12-04 | Photo uploads: own rate limit of 30 per minute per user; at most 2 photos processed at once on the server; the photo and thumbnail `GET`s are outside the general API rate limit (one timeline screen loads up to 30 thumbnails). Spec 018 | Proposed by Claude |
| D-94 | 12-04 | The browser uploads every photo under the fixed name `photo`; original file names stay on the device (shown only in error messages there). Spec 018 | Proposed by Claude |
| D-95 | 12-04 | Photo processing with sharp 0.35 (Apache-2.0, libvips LGPL-3.0): 100 MP input limit with its own error, first frame only, transparency on white, JPEG quality 85, WebP thumbnail 480 px quality 75. Download name `nightjar-YYYY-MM-DD-HHMM-N.jpg` (upload time in the owner's time zone, N = position in the entry). Spec 018 | Proposed by Claude |
| D-96 | 12-04 | "Csak fotóval" alone with no match shows its own empty state ("Még nincs fotós bejegyzésed"), like favourites only; a photo-only card says "{{count}} fotó, szöveg nélkül". Spec 018 | Proposed by Claude |
| D-97 | 12-04 | Word times are `transcripts.word_times`, a flat integer list of start/end ms per whitespace-split word of the text, written together with the text; at most 50,000 words, else `null`; sent only with the entry page's recordings, never on lists, search or live events. Spec 019 | Proposed by Claude |
| D-98 | 12-04 | Vendor timings (Soniox tokens, Gladia words) are mapped onto our words by character position, with split parts shifted by their start; local times are spread by character length inside each VAD segment (short clips: over the VAD speech with pauses cut out). Spec 019 | Proposed by Claude |
| D-99 | 12-04 | Re-alignment on edit diffs old and new words with the `diff` package (BSD-3-Clause): unchanged words keep their times, replaced words take the old span, inserted words share the gap. Over 2,000 changed words the times are dropped (`null`) until the next "Átírás újra". Spec 019 The diff gives up after 300 ms (jsdiff `timeout`) so it cannot block the event loop; the times then become null, like past the 2,000-word cutoff. | Proposed by Claude |
| D-100 | 12-04 | The playing-word mark is visual only (no `aria-current`, no live region) so screen readers aren't interrupted; the mark stays on the last started word through pauses; a tap seeks to the word's start. Spec 019 | Proposed by Claude |
| D-101 | 12-04 | Phone background glow becomes a fixed horizon at the bottom above the tab bar, like desktop (owner picked variant A, 2026-12-04). Spec 020 | Owner |
| D-102 | 12-04 | Chunked, resumable audio upload with our own small endpoint (`/api/v1/uploads`: create, parts, which parts arrived, complete), not tus. Release 0.7.1. Spec 021, mockup `design/alkony/024-upload-resume.html` | Owner (option A). Proxies cap request bodies (Cloudflare free 100 MB, nginx 1 MB by default) and phones drop long uploads; the owner has a 1.5 h / 150 MB recording |
| D-103 | 12-04 | One upload path: the upload screen and the recorder both use `/api/v1/uploads`; the single-request `POST /api/v1/recordings` is removed (the multipart plugin moves to the photo routes). Spec 021 | Proposed by Claude. A long recording from the recorder hits the same proxy caps (3 h of webm/opus is up to about 170 MB), and its retry gets better (only missing parts) |
| D-104 | 12-04 | Parts are 8 MiB, chosen by the server and returned on create; the browser sends one at a time. Each part has one exact length, is written to a temp name and renamed to its index under `media/<user>/uploads/<id>/`, so a part is always one whole copy and arrival order doesn't matter. Which parts arrived is read from the folder, no parts table. Spec 021 | Proposed by Claude |
| D-105 | 12-04 | Resume: within the page the file is still in memory, so retries and "Folytatás" need nothing. After a reload the browser can't read the file again, so the upload screen keeps a small record (upload id, file name, size, language, date) in `localStorage` and asks the user to pick the file again, matched by name and size. No file copy in IndexedDB (doubles storage on the phone, can fail on iPhone) and no File System Access API (Chromium desktop only). The recorder resumes only within the page until the M4 offline queue keeps recordings. Sign-out clears the record. Spec 021 | Proposed by Claude |
| D-106 | 12-04 | Unfinished uploads expire 24 h after create through one delayed pg-boss job per upload (`startAfter`), no scheduler. Complete is idempotent: the row stays `done` (with the recording id) or `failed` (with the error) until then, and the browser recovers a lost complete answer with `GET`. A server start puts uploads left `joining` back to `receiving`; parts are removed after a successful complete or a refusal. Spec 021 | Proposed by Claude. Joining and measuring a long file can take a while, and Cloudflare cuts a response after 100 s |
| D-107 | 12-04 | Limits across parts: declared size checked on create (413), every part exact length, part 0 sniffed (415 after 8 MB, not 150), the joined file sniffed and measured (415, 413 `recording_too_long`). The browser also refuses a file over 200 MB, or over 3 h when it can read the length, before sending anything. Rate limits: 30 creates and 120 parts per minute per user; parts are outside the general per-address limit. Spec 021 | Proposed by Claude |
| D-108 | 12-04 | A failed part is retried by itself 8 times, waiting 1, 2, 4, 8, 15, 30, 30, 30 s (about 2 minutes); a part with no progress for 30 s counts as failed. Then the "cut off" state with "Folytatás". Spec 021 | Proposed by Claude |
| D-45 | 11-27 | Faster CI: skip CI for docs-only changes, split verify into parallel jobs (checks + unit, API, e2e per browser), open a PR only when the branch is verified locally and review fixes are in, fix flaky tests at the root. Parallel e2e within one browser later | Owner |
| D-44 | 11-27 | M1 round 2 screens approved as they are (small differences from the mockups accepted). Claude may open and merge the pre-0.2.0 PRs and the 0.2.0 release PR once smoke test and CI are green | Owner |
| D-43 | 11-27 | Sign in with username + password instead of email (no email can be sent). Setup asks for a username, a name ("What should we call you?") and a password; the name is used in the greeting and can be changed in Settings. Email is not collected for now; it can be added later for OAuth or a hosted version. Breaking DB change is fine: nobody has installed 0.1.0 | Owner |
| D-40 | 11-27 | Maximum recording length 3 hours (recorder and uploads), file size limit stays 200 MB. Keeps transcription RAM around 3 GB peak on an 8 GB box. Behind Cloudflare proxy, uploads above 100 MB fail at Cloudflare | Owner has a 1.5 h recording |
| D-41 | 11-27 | No real-model accuracy check in nightly for now (Hungarian: one short clip is too noisy; English dropped too). The real model is exercised by the release smoke test | Owner |
| D-42 | 11-27 | Release 0.2.0 (voice + search) after a smoke test of the real image | Owner OK |
| D-38 | 11-26 | Visual checks: a side-by-side page (mockup vs real app, phone + desktop, dark + light, with a list of differences) for the owner after each round of screens; once the owner approves the real screens, Playwright reference screenshots (toHaveScreenshot) guard them against unintended changes | Owner |
| D-39 | 11-26 | Replaces the reference-screenshot part of D-38: no pixel reference images (too much churn while the UI grows). Instead, e2e has automatic layout checks (no sideways scroll, nothing clipped or overlapping) at phone and desktop width, and the owner reviews the side-by-side page after each round of screens | Owner |

## Proposed (approved together with the plan)

| # | Decision | Why |
|---|---|---|
| P-01 | One Node process (Fastify + pg-boss jobs) + Postgres 19, one Docker image | Simplest thing that works for a household. Heavy work runs in a child process |
| P-02 | Fastify + Zod, schemas shared with the web app | Light, fast, one source of truth for types |
| P-03 | React + Vite PWA, React Router, TanStack Query | No SSR needed behind a login, PWA is simpler as an SPA |
| P-04 | Postgres search with `pg_trgm` + `unaccent` (substring matching, D-46) | No extra search service |
| P-05 | Speech recognition: decided after the M0 eval (O-5). Leading candidate: sherpa-onnx in Node (free, offline) | Avoids Python at runtime. Not locked in until the owner picks
| P-06 | Drizzle ORM, Better Auth | Typed SQL without magic; auth we don't write ourselves |
| P-07 | AI: Claude (default `claude-opus-5-5`), Ollama, or off. The admin sets provider and API key in Settings, the key is stored encrypted (D-24) | Easier than env vars for the owner |
| P-08 | MCP server built in, token auth, read-only unless allowed | Owner uses Claude; one data path with the REST API |
| P-09 | Spec first, test first. Vitest, Testcontainers, Playwright | Owner's rule |
| P-10 | Docker Hub, amd64 + arm64, release-please | Easy install and upgrades, incl. Raspberry Pi |
| P-11 | Design as HTML mockups for review, no Figma or Storybook | No Figma access, keeps tooling small |
| P-12 | Server runs `.ts` directly with Node type stripping | No build step or tsx. Checked in the M0 spike, result goes to the owner |
| P-13 | Observability: pino JSON logs, `/healthz` + `/readyz`, Prometheus `/metrics` (request latency, job duration, transcription speed, queue depth) | Owner wants observable + measurable. No extra service |

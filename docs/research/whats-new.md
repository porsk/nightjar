# What's new after an update

Owner asked on 2026-12-04, target 0.8. Suggested feature S-27. Mockups: `design/alkony/023-whats-new.html`.
Nothing here is decided yet.

## What "new version" means

The admin pulled a new image, so this instance now runs a newer version. Each user gets "what's new" once, on
whichever device they open first. The seen state lives on the server, so other devices don't show it again.

## Where the notes come from

The release-please `CHANGELOG.md` is developer English ("feat: journals, favourites and filters (#65)"), so it's
not for users. Instead, one typed file with short, user-facing notes, bundled in the app:

```ts
// packages/shared/src/release-notes.ts (newest first)
export const appVersion = '0.8.0' // x-release-please-version
export const releaseNotes: ReleaseNote[] = [
  { version: '0.7.0', date: '2026-12-07', items: [
    { id: 'photos', icon: 'photo', hu: '**Fotók** a bejegyzésekben…', en: '**Photos** in your entries…' },
    { id: 'new-user-language', icon: 'user', admins: true, hu: '…', en: '…' },
  ] },
]
```

- The type makes `hu` and `en` required, so a note can't ship in one language only. These are not i18n keys: they
  never change once shipped and would only clutter the catalogues. Stable ids give React keys and test anchors.
- `appVersion` sits in the same shared package. release-please bumps it through `extra-files` (the
  `x-release-please-version` marker), so the server and the web bundle always agree with the tag. Today the server
  doesn't know its own version at all (the root `package.json` isn't copied into the image).
- **Writing them at release time:** when release-please opens the release PR, Claude adds 3 to 5 lines per language
  to that PR, drafted from its changelog section; the owner reads them before merging. A unit test fails when
  `appVersion` is a minor or major release without a notes entry, so it can't be forgotten. Patch releases (fixes)
  need no notes and show nothing.

## Per-user state

- `users.last_seen_version` (text, not null).
- **Existing users:** the migration sets `0.7.0` (the version before this feature), so everyone sees the 0.8 notes once.
- **New users** (setup wizard, admin creates one): set to the running version. They don't get the history thrown at
  them; the Újdonságok page in Settings still has it.
- **Skipped versions:** unseen = every notes entry with `last_seen < version <= appVersion`, combined, grouped by
  version, newest first.
- **Admin-only lines** (for example "new users get a language") show only to admins.
- `me` gets `lastSeenVersion`. `POST /api/v1/me/whats-new/seen { version }` stores the version the user was shown,
  capped at the server's `appVersion` and never lowered. So an old tab can't mark newer notes as seen, and a
  downgrade shows nothing.
- Cost: one column, one small route, one shared file. No job, no new service.

## An open tab when the server updates

**Today (checked in the code):** `vite-plugin-pwa` with `registerType: 'autoUpdate'`, `skipWaiting`, `clientsClaim`,
and `registerSW({ immediate: true })` in `apps/web/src/main.tsx`. When a new service worker activates, the page
reloads itself without asking. But the browser only looks for a new service worker on a full page load (route
changes in the app don't count) or after about 24 hours. So an open tab keeps running the old bundle against the
new server for up to a day, then reloads at a random moment, which can cut off a recording in progress or a photo
upload (typed text autosaves after 1 s, so that's mostly safe). There's no version endpoint (`/healthz` and
`/readyz` only say ok) and nothing shows "Új verzió érhető el". So: it half exists, and the half that exists is
silent.

**Proposal (web only, about 20 lines, no new endpoint):**
1. An update always restarts the server, which drops the live events stream (SSE). `use-live-updates.ts` already
   reconnects; on reconnect it also calls `registration.update()`, so the browser fetches the new `sw.js` right away.
2. `registerSW` gets an `onNeedReload` callback: instead of reloading, it shows the bar "Új verzió érhető el." with
   "Frissítés", which reloads. The bar waits while the recorder is open and shows after Stop.
3. Works for `edge` images too, since `sw.js` changes with every build.

## Optional extra: admin "update available" (owner decides)

The server asks `api.github.com/repos/porsk/nightjar/releases/latest` once a day, compares with `appVersion`, and
shows admins a note in Settings with the `docker compose pull` hint.

| For | Against |
|---|---|
| Admins learn about fixes without watching GitHub | First call the app makes on its own. GitHub sees the server's IP and the time of each check, so it can tell a Nightjar instance runs there |
| Small: one daily job, one setting | Product principle 1 says no external calls unless the owner turns them on: must be opt-in, off by default, text says what goes out |
| | New failure modes (offline homelab, GitHub rate limit of 60 calls an hour per IP) and tests for them |

No-code alternatives exist: "Watch → Releases" on the GitHub repo, or Diun / Watchtower on the host. **Lean: don't
build it now.**

## Recommendation

Variant **B** (a card on Ma, × or "Mind") plus the Újdonságok page in Settings › Általános and the reload bar.
A modal (A) is what "popup" literally means, but it stands between the user and the record button right when they
open the app to say something, which goes against "seconds to capture" and "calm". C is calm but easy to miss.

## Owner answers (2026-12-04)

1. A: a sheet after the update (B felt too packed).
2. B: a proper "Névjegy" settings tab, with the version, the Újdonságok history and the other details from the mockup.
3. A: the "Új verzió érhető el" bar with "Frissítés"; the app never reloads by itself.
4. A: Claude drafts the hu and en notes in the release PR, the owner reads them; a test fails a minor release with no notes.
5. A: write short notes for 0.5 to 0.7 too.
6. No admin update check. Skipped.

The mockup screens for these choices are approved; the rest of the variants are dropped. Target: 0.8.

# Nightjar: engineering plan

How we build, test and ship. Status: draft for review (2026-11-26).

## Versions (checked against the registries on 2026-11-26)

We use the latest stable release of everything. Before adding or bumping a dependency, check the registry,
don't go from memory. Dependabot keeps us current after that.

| What | Version |
|---|---|
| Node | 26.13 LTS (managed with nvm, pinned in `.nvmrc`) |
| pnpm | 12.23 (pinned with `packageManager` in `package.json`) |
| TypeScript | 6.0 (latest 6.x; typescript-eslint does not support 7 yet, see D-14) |
| Postgres | 19 (`postgres:19` image) |
| Docker base image | `node:26` slim, Debian trixie |
| Server | Fastify 5.12, Zod 4.6, Drizzle ORM 0.45 + drizzle-kit 0.31, pg-boss 12.40, Better Auth 1.7 (+ @node-rs/argon2 2.2 for Argon2id), pino 10, prom-client 15.1 |
| Server plugins | @fastify/helmet 13, @fastify/rate-limit 11, @fastify/multipart 10, @fastify/static 10, @fastify/compress 9.3 (MIT) |
| Media / speech | sherpa-onnx-node 2.0, sharp 0.35.6 (prebuilt libvips for linux x64 / arm64 glibc, no install script), ffmpeg (Debian package) |
| Text | diff 9.0.0 (jsdiff, BSD-3-Clause), used to re-align word times after a transcript edit |
| AI / MCP | @anthropic-ai/sdk 1.14, @modelcontextprotocol/sdk 1.32 |
| Web | React 19.3, Vite 8.3, React Router 8.5, TanStack Query 5.108, i18next 27 + react-i18next 18, vite-plugin-pwa 2.0 |
| Tests | Vitest 5.1, Testing Library (React 16, jest-dom 8, user-event 14), jsdom 31, Playwright 1.65, Testcontainers 12.2, @axe-core/playwright 4.14 |
| Lint / format | ESLint 10 + typescript-eslint 8.74 + react-hooks plugin, Prettier 3.10 |

All licenses are MIT / Apache-2.0 / ISC / MPL-2.0 (test-only), which are fine with AGPL-3.0.

## Repo basics

- pnpm workspace with `apps/server`, `apps/web`, `packages/shared`. Root scripts run things across all of them
  (`pnpm -r`). No Turborepo.
- ESM only, TypeScript strict, `erasableSyntaxOnly` (no enums or other TS-only runtime syntax).
- **The server runs TypeScript directly with Node** (built-in type stripping, on by default in Node 26). No `tsx`,
  no build step for the server, fast restarts with `node --watch`. Type checking is a separate `tsc --noEmit` step.
  Confirmed in the M0 spike.
- The web app is built by Vite. In production Fastify serves the built files.

## Code style

- Code should read on its own: clear names, small functions, early returns. Comments only where the logic is
  genuinely tricky. Short doc comments on exported functions are fine. No ticket numbers, decision references
  or history in code.
- Named exports, no default exports (except where a tool needs one, like config files).
- Validate at the edges with Zod (HTTP input, env vars, AI output). Inside, trust the types.
- Errors: throw an `AppError` with a stable `code`, one Fastify error handler turns it into
  `{ error: { code, message } }`.
- File names in kebab-case. Tests next to the code (`entries.service.test.ts`), integration tests in `test/`.
- Prettier formats, ESLint (typescript-eslint `strictTypeChecked`) catches real problems. Format on save in the editor;
  CI enforces both. No git hooks to start with.

## How a feature gets built

1. **Spec.** Write `docs/specs/NNN-name.md` from the template: why, scope, acceptance criteria (`AC-1`…), test
   plan, i18n keys, privacy notes. The owner approves it (`Status: approved`).
2. **Tests first.** One or more failing tests per acceptance criterion, named after it:
   `it('AC-2: shows the transcript when the job finishes', …)`.
   The PR that adds the tests sets `Status: building`.
3. **Code** until green, then tidy up. Set `Status: done` when the PR is ready to merge.
4. **PR** links the spec. CI must pass. `pnpm check:acs` checks that every AC in a `building` or `done` spec has at least one test.
5. Update `roadmap.md` (and `decisions.md` if a decision was made) in the same PR.

Planning and specs are done with the strongest model (Opus). Implementing an approved spec is handed to a
cheaper model (Sonnet) with the spec as the brief, then reviewed.

## Testing

| Layer | Tool | What it covers |
|---|---|---|
| Unit | Vitest | Pure logic, services with fakes, React components (Testing Library + jsdom), i18n completeness (every key in both `hu` and `en`) |
| Integration | Vitest + Testcontainers | API routes through `fastify.inject()` against a real Postgres 19 container. One container per test run, tables truncated between tests |
| End-to-end | Playwright | The production Docker image + Postgres via compose. Chromium with a fake microphone fed from WAV fixtures (Hungarian and English). Accessibility checks with axe on key pages |
| Nightly | Vitest | Backup and restore against the built image. The real model is exercised by the release smoke test, not nightly |

- Transcription and AI use fakes in normal tests (`NIGHTJAR_TRANSCRIBER=fake` returns fixture text), so tests are fast
  and don't need models.
- Coverage gates in CI: 90% lines for `apps/server` and `packages/shared`, 80% for `apps/web`. We don't chase 100%.

### Every plan has a test plan

- Every spec has a test plan table: each AC mapped to unit / UI / API / e2e tests. Nothing is "check manually".
- Every milestone lists its test deliverables in `roadmap.md`.
- UI is tested three ways: component tests (behaviour), Playwright e2e (real flows on mobile + desktop viewports,
  both languages), Playwright screenshot comparisons for key screens (visual regressions).

### Self-check loop (so Claude can verify and fix without the owner testing by hand)

```
 write test ─► run ─► read result ─► fix ─► run again ─► all green ─► PR ─► CI runs it all again
                         ▲
        clear text output, Playwright traces + screenshots on failure, server logs
```

| Need | How |
|---|---|
| One command for everything | `pnpm verify` = format check + lint + typecheck + unit (with coverage) + API + AC check + e2e. Runs every step, prints a PASS/FAIL summary, non-zero exit if any failed |
| Fast inner loop | One file or one AC: `pnpm --filter @nightjar/server exec vitest run --config vitest.api.config.ts test/012-users-roles.test.ts`, `pnpm test:e2e e2e/013-mood.spec.ts --project=chromium` (add `--project=chromium-serial` if the file has `@serial` tests), `pnpm test:e2e --grep AC-3`. Use this while building and fixing; the full `pnpm verify` runs once, after review fixes |
| See what the UI looks like | Playwright saves screenshots, videos and traces on failure into `test-results/` and an HTML report into `playwright-report/`. Both are gitignored, readable by Claude. Coverage HTML is in `coverage/` of each workspace |
| Try the running app | `pnpm dev` or the compose stack, plus the Playwright MCP browser for exploring a flow |
| Deterministic runs | Fake transcriber + fake AI, seeded test data, fixed clock and time zone in tests, WAV fixtures for the fake mic |
| Trust the gate | CI runs exactly the same `pnpm verify` inside the same Docker setup |

### Test layout and conventions

- **Uploads in tests:** the API harness `upload(user, fields, file)` in `apps/server/test/support/voice-harness.ts` runs create, every part and complete, and answers the first refusal or the complete answer. The test app uses 64 KiB parts (`uploadPartBytes`) unless a test passes the real 8 MiB. Web unit tests answer upload routes with `uploadRoutes()` and parts through the XHR fake (`answerPart`); retry timing is tested with fake timers in `src/021-upload-client.test.ts`. E2E helpers for big files are in `e2e/support/uploads.ts`.

| Layer | Where | Run with |
|---|---|---|
| Unit | `src/**/*.test.ts(x)` next to the code, in `packages/shared`, `apps/server`, `apps/web` (jsdom + Testing Library) | `pnpm test` (per-workspace coverage gate: 90% / 90% / 80% lines) |
| API | `apps/server/test/*.test.ts`, Testcontainers starts `postgres:19` (needs Docker and the `docker` CLI on the PATH, some tests stop and start the container) | `pnpm test:api` |
| E2E | `e2e/*.spec.ts`, config in `playwright.config.ts`. Playwright starts the server (with its own Postgres container from Testcontainers) and the built web app via `vite preview`, on free ports picked per run, so two runs in different worktrees do not clash. Projects: `chromium` and `webkit-mobile` (iPhone 15) for the parallel tests, `chromium-serial` and `webkit-mobile-serial` for the `@serial` ones (see "E2E isolation"). Will target the Docker image once it exists | `pnpm test:e2e` |

- **Perf suite (spec 023):** `pnpm test:perf` (`e2e/perf/run.ts`, `playwright.perf.config.ts`, Chromium only, one worker; not part of `pnpm verify`). It builds the Docker image (or takes `PERF_IMAGE`), starts it with Postgres 19 from `e2e/perf/compose.yaml`, makes the owner through the setup API, seeds 1,461 entries (`e2e/perf/seed.sql`), makes a 15-minute cue-less webm in the container with ffmpeg (once seeded for the backfill, once uploaded through the API for the remux on save), restarts the app so the backfill runs, and then runs the specs against the real image. Profiles: phone (CPU 4x, +100 ms), slow (6x, +200 ms, 500 KB/s), desktop (2x). Timings are the median of 3 runs. `NIGHTJAR_PERF_SLACK` multiplies time budgets; `NIGHTJAR_PERF_TIMES=report` only reports missed time budgets. Results: `perf-results/` (git-ignored). `PERF_KEEP=1` leaves the stack running. Run it before a PR that touches `apps/web` or `apps/server`.
- **Compression:** `@fastify/compress` runs for the whole app (br quality 5, gzip 6, over 1 KB, text types). Tests send `accept-encoding` to `inject`.
- **First-login intro in e2e:** accounts made by `createAccount`, `createAdmin` and the global setup are marked seen in the database; `signInAs` presses × when a user who has not seen it lands on the intro. Pass `false` as the last argument of `createAccount` / `createAdmin` to test the intro itself.
- **E2E isolation (parallel runs):** one app server and one database serve every worker, so tests must not share state.
  - `e2e/support/global-setup.ts` resets the instance once per run and makes the first admin (`owner`) through the setup API.
  - A parallel test calls `createAccount(language)` in its `beforeEach`: that makes a fresh admin user through the admin API
    (unique username) and sets `account.username`. Sign in with `account.username` and the shared `password`. The seed and read
    helpers in `e2e/support/server.ts` (`seedEntry`, `seedTimelineEntry`, `readEntries`, `countRecordings`, ...) act on that user only,
    so assert on your own rows, never on counts across the whole database. Other users in the test need `uniqueUsername('anna')`.
  - Every test sets its own `x-forwarded-for` (`uniqueIp()`), so the per-address rate limits (login 10/min, user writes 30/min,
    password 10/min) are per test and no limit is raised for e2e.
  - **Serial tests:** a test that changes instance-wide state (transcription flag, model, engine, provider keys, the setup wizard,
    the users list, anything that calls `resetDatabase()`) or needs the live fake microphone (its audio stalls when the CPU is
    saturated) is marked `@serial`: `serial.describe(...)` or `serial.test(...)` from `e2e/support/server.ts`. Those run after
    all parallel tests, one worker, in the `*-serial` projects, on a clean instance: call `freshAccount(testInfo, headers)` (it
    resets and runs the setup wizard API for serial tests and makes a user for the others) or `resetDatabase()` + `createAdmin(headers)`.
  - **Adding a test:** use `createAccount`, do not call `resetDatabase()`, and wait for a save (`waitForResponse`) before a reload
    or a navigation that depends on it. Tests that only read global state (transcription off) and mock the rest are parallel-safe.
  - Locally the workers are half the cores; CI uses one worker and runs `--project=<browser> --project=<browser>-serial`.
  - A project filter that leaves out the `-serial` project skips the serial tests, so pass both when you want them.
- **Layout checks:** every UI spec calls `expectLayout(page, 'screen name')` from `e2e/support/layout.ts` on each screen state at 390 and 1280 px width. It fails on sideways scroll, visible content outside the viewport, and overlapping buttons, links or inputs.
- **Side-by-side review:** after each round of screens, take Hungarian screenshots from the Docker image, write the differences in `design/review-notes/<round>.json` and run `node scripts/review-page.ts <notes> <mockup-dir> <real-dir>`. It builds `design/review/<round>.html` (git-ignored, too big to commit) for the owner.
- **Upgrade test (D-29):** `docker build -f docker/Dockerfile -t nightjar-local:test . && node scripts/upgrade-test.ts nightjar-local:test`.
  The script seeds data through the *previous release* API. When a PR changes setup or login, keep the seeding on the old shape until that change is released, then update the script right after the release (or CI on `main` goes red).
  It needs Docker and the `gh` CLI (finds the latest release). Pass a second argument to use a specific previous image. Logs land in `upgrade-logs/` on failure.
- **Backup test (spec 008):** `docker build -f docker/Dockerfile -t nightjar-backup:test . && BACKUP_TEST_IMAGE=nightjar-backup:test pnpm --filter @nightjar/server test:backup`.
  It runs the `sh backup` and `sh restore` blocks of `docs/backup.md` as written against a copy of `docker/compose.yaml`, so the guide and the test cannot drift.
- **Fake mic:** each language has its own spec (`e2e/fake-mic.hu.spec.ts`, `e2e/fake-mic.en.spec.ts`) because Chromium
  launch args are per worker. They use `fakeMic('<clip>.wav')` from `e2e/support/fake-mic.ts` and only run in
  Chromium. Fixtures and their CC-BY-4.0 attribution are in `e2e/fixtures/`. Never use private recordings there.
- **Linking tests to a spec:** the spec file is `docs/specs/NNN-name.md`. The test file has a top-level
  `describe('NNN-name: short title', ...)`, and inside it `it('AC-2: ...')` (or `test(...)`).
  `pnpm check:acs` fails if a spec has an `**AC-n**` with no matching test in a file linked to that spec.
  `_template.md` is skipped, and so is any spec that is not `building` or `done` (status flow: `draft` → `approved` →
  `building` → `done`), so CI stays green until the spec's PR adds its tests.

Definition of done for any task: `pnpm verify` green locally, AC traceability check green, docs updated.

## Dev setup

- `docker compose -f docker/compose.dev.yaml up -d` starts Postgres.
- `pnpm dev` runs the server (`node --watch`) and Vite (hot reload) on your machine.
- Integration tests start their own Postgres through Testcontainers. E2E runs against the real image in Docker (for now: the dev server + built web app, until the image exists).
- Production runs in Docker only.

Node stays on the host for dev because file watching through bind mounts on Windows is slow. Everything that
ships or gets tested end-to-end runs in Docker.

## Observability

| What | How |
|---|---|
| Logs | pino, JSON to stdout, redaction on (no journal text, transcripts or file names) |
| Health | `/healthz` (up), `/readyz` (database reachable, migrations done) |
| Metrics | Prometheus `/metrics` via `prom-client` 15.1 (Apache-2.0): request latency and Node process metrics now; job duration, transcription speed (real-time factor) and queue depth arrive with the jobs (spec 003) |

`/metrics` is served on its own internal port (`NIGHTJAR_METRICS_PORT`, default 9464), not on the app port, and
`docker/compose.yaml` does not publish it. To scrape it, run Prometheus on the same compose network and add:

```yaml
scrape_configs:
  - job_name: nightjar
    static_configs:
      - targets: ['nightjar:9464']
```

Only publish the port (`ports: ['9464:9464']`) if Prometheus runs elsewhere, and keep it off the internet.

Log lines carry `level`, `time`, `msg` and, inside a request, `reqId`. Request lines hold only method, route
template, status and duration. Tests check log output with `apps/server/test/support/log-capture.ts` (capture logs,
assert a marker is absent).

### Configuration

Environment variables, validated with Zod at startup. A bad value stops the server with a message that names the
variable and never prints its value.

| Variable | Default | What |
|---|---|---|
| `DATABASE_URL` | required | Postgres connection string |
| `PORT` | `3000` | App port |
| `NIGHTJAR_METRICS_PORT` | `9464` | Internal metrics port |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug` or `trace` |
| `NIGHTJAR_WEB_DIR` | unset | Built web app to serve (the image sets it) |
| `NIGHTJAR_DATA_DIR` | `/data` | Folder for files (recordings, later models). The image has it as a volume |
| `NIGHTJAR_SECRET_KEY` | unset | Instance secret for the saved cloud provider keys: 64 hex characters (`openssl rand -hex 32`). Any other value stops the start. Unset: the app makes `secret.key` in `NIGHTJAR_DATA_DIR` on first start |
| `NIGHTJAR_TRANSCRIBER` | `sherpa` | `sherpa` runs the real model, `fake` returns fixed text per language (tests) |
| `NIGHTJAR_TRUST_PROXY` | `0` | Number of reverse proxies in front of the server (`1` behind one). 0 ignores `X-Forwarded-*`. With 1 the client IP (login rate limit) and https (Secure cookie) come from what that proxy added; a client-set leftmost `X-Forwarded-For` is never trusted. The proxy must keep the original `Host` header |
| `NIGHTJAR_DEMO` | `false` | `true` turns on demo mode: a public try-out with 24 hour guest accounts (spec 030). Needs both Turnstile keys |
| `NIGHTJAR_DEMO_GUESTS_PER_DAY` | `100` | Demo only. New guests per day for the whole instance |
| `NIGHTJAR_DEMO_TRANSCRIBE_MINUTES_PER_DAY` | `60` | Demo only. Minutes of audio sent to transcription per day |
| `NIGHTJAR_TURNSTILE_SITE_KEY` | none | Demo only, required with demo on. The public Cloudflare Turnstile site key |
| `NIGHTJAR_TURNSTILE_SECRET` | none | Demo only, required with demo on. Never logged or sent to the browser |

Code layout: `apps/server/src/web.ts` (HTTP) and `worker.ts` (background jobs) are separate entry points that one
process starts together (`start.ts`). SQL migrations live in `apps/server/migrations` (made with
`pnpm --filter @nightjar/server db:generate`) and run in one transaction on start. `/api/v1` answers 503 until
they are done.

No extra services. Tests cover redaction, both health endpoints and the metrics output.

## Docker image

- Multi-stage build (`docker/Dockerfile`): install and build web → separate `pnpm install --prod` for the server
  (only runtime deps) → runtime stage on `node:26-trixie-slim` + ffmpeg. The server's `.ts` files are copied in as they are.
- Not `pnpm deploy`: it copies workspace packages into `node_modules`, and Node refuses to strip types there.
  A normal prod install keeps `@nightjar/shared` as a symlink, so type stripping works.
- Fastify serves the built web app when `NIGHTJAR_WEB_DIR` is set (the image sets it).
- Every response carries a strict Content-Security-Policy (`@fastify/helmet`: own origin only, no inline scripts or styles, images from own origin, `data:` and `blob:`), so an image in an entry's Markdown can never call another site.
- Runs as a non-root user, only `/data` writable, `HEALTHCHECK` on `/healthz`, OCI labels.
- No models inside the image, they download to `/data/models` on first start.
- Built for `linux/amd64` and `linux/arm64` (Raspberry Pi 5, ARM NAS boxes). Built with buildx + QEMU in one job.
- `docker/compose.yaml` for users: `nightjar` + `db` (Postgres 19), one `.env` file (`POSTGRES_PASSWORD`).
  The app runs its migrations on start and reports ready when they are done. It has no tables yet.

## CI/CD (GitHub Actions)

| Workflow | When | What |
|---|---|---|
| `ci.yml` | every PR and push to `main` | A `changes` job looks at the changed files. Docs-only changes (`docs/**`, `design/**`, `*.md`) skip everything except the PR title check; docs that tests read (`docs/specs/**`, `docs/backup.md`, `docs/engineering.md`, `README.md`) run only `checks`. Then these jobs run in parallel (see the table below), and the image builds after all of them (amd64 on PRs; on `main` amd64 + arm64, push `edge`). On `main` the Docker Hub description syncs when the code or `README.md` changed. The e2e jobs upload blob reports and `e2e-report` merges them; traces and screenshots upload on failure |
| `ci.yml` `upgrade` job | every PR and push to `main` | `scripts/upgrade-test.ts`: starts Postgres and the latest released image, sets up an account, writes two entries, then starts the image built from this commit on the same database and checks `/readyz` and that the entries are unchanged. Container logs upload on failure |
| `release.yml` | push to `main` | release-please keeps a release PR up to date (version + changelog from conventional commits). When that PR is merged: build and push `X.Y.Z`, `X.Y`, `latest` with SBOM + provenance |
| `codeql.yml` | PRs, `main` (not docs-only changes), weekly | CodeQL for JavaScript/TypeScript |
| `nightly.yml` | nightly (schedule only) | `backup-restore` builds the image and runs the backup test above |

| CI job | Local command | Notes |
|---|---|---|
| `checks` | `pnpm format:check`, `lint`, `typecheck`, `test`, `check:acs` | unit tests with coverage |
| `api` | `pnpm test:api` | needs Docker (Testcontainers) |
| `e2e-chromium-1` to `-3` | `pnpm exec playwright test --project=chromium --shard=1/3` | three shards, each with its own server and database. Only this browser is installed and cached |
| `e2e-chromium-serial` | `pnpm exec playwright test --project=chromium-serial --no-deps` | the `@serial` tests wipe the whole instance, so they run alone in their own job |
| `e2e-webkit` | `pnpm exec playwright test --project=webkit-mobile --project=webkit-mobile-serial` | only WebKit is installed and cached. One job, about 6 minutes |
| `e2e-report` | `pnpm exec playwright merge-reports --reporter=html` | merges the blob reports of the e2e jobs into one HTML report artifact |
| `perf` | `pnpm test:perf` | builds the image with the shared cache. Request counts, bytes and headers block; time budgets run with `NIGHTJAR_PERF_SLACK=1.5` and are only reported (`NIGHTJAR_PERF_TIMES=report`) until the runners have proven stable |

`pnpm verify` still runs all of it in one go locally. The `setup` composite action (`.github/actions/setup`) does the
shared pnpm + Node install with the pnpm store cached.

- PRs opened by release-please use the default token, so they do not trigger `ci.yml` by themselves. Close and reopen
  the release PR (or switch to a PAT) if the checks do not show up.
- The repo setting "Allow GitHub Actions to create and approve pull requests" must be on for release-please (it is on now).
- PR titles are checked against the conventional commit format (`pr-title` job in `ci.yml`), since squash merge uses the title.
- E2E still runs against `vite preview`. Switching it to the built image is a follow-up.

### Release notes ("What's new")

The notes users see after an update live in `packages/shared/src/release-notes.ts` (hu + en, newest first). The
version comes from `packages/shared/src/version.ts`, which release-please bumps through the `x-release-please-version`
marker (`extra-files` in `release-please-config.json`).

- When release-please opens a **minor or major** release PR, add the notes entry to that PR: 3 to 5 user-facing lines
  per language drafted from the changelog section, `**bold lead**` first, and the release date. The owner reads them
  before merging. A unit test fails the release if a minor or major has no entry.
- For a **patch**, add an entry only when it ships a change worth mentioning. Otherwise users see nothing.
- Pushing the commit starts CI on the release PR (release-please PRs alone don't).
- Text never changes after it ships. Admin-only lines get `admins: true`.

- Images go to **Docker Hub** only: `porsk/nightjar`. Secrets needed: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN`.
- Dependabot for npm, Docker and Actions, weekly, grouped. CodeQL runs from `codeql.yml` (do not also enable default setup).
- Versioning: SemVer, `0.x` until 1.0. Database migrations only move forward and run on startup.

## iOS and phone layout rules

- The document is the only vertical scroller on a phone page. Dialogs and popups may scroll inside, with `overscroll-behavior: contain`.
- Bars that must stay on screen (tab bar, update bar, follow pill) are `position: fixed`, never `sticky`, and the page gets bottom padding so nothing hides behind them.
- No `100vh`. Use `dvh` or `svh`, or no height at all. `pnpm check:css` fails on it.
- A sideways strip sets `overflow-x: auto` and `overflow-y: hidden` in the same rule, `overscroll-behavior-x: contain`, and nothing inside is taller than the strip (watch negative margins, outlines, underlines). `pnpm check:css` checks the `overflow-y` part.
- Fixed bottom things add `env(safe-area-inset-bottom)` to their padding or offset.
- Do not turn off `overscroll-behavior` on `html`: it kills pull to refresh.
- The e2e test "phone layout on every page" runs at 390 px on `chromium` and `webkit-mobile`. Run changed layout against `webkit-mobile`, since that is the closest to iOS Safari.
- Scrolling physics (bounce, momentum, address bar) only shows on a real iPhone, so check there before a release.

## Git workflow

- `main` is always releasable and protected. Short-lived branches, PRs, squash merge.
- Every bug the owner reports gets a GitHub issue (label `bug`). The fix PR ends with "Fixes #n", so merging closes it.
- Conventional commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), checked in CI. They feed the changelog.
- DCO sign-off on commits (`git commit -s`), checked by the DCO GitHub app.

## M0 spikes (small throwaway checks before we commit to details)

1. **Transcription eval**: 20 or so own clips (Hungarian and English, quiet and noisy, short and long) with
   hand-written reference text. Script measures word error rate and speed for Parakeet v3 and Whisper turbo
   (incl. a Hungarian fine-tune). Reports results to the owner, who picks the default model.
2. **sherpa-onnx in Docker**: done (2026-11-26). `sherpa-onnx-node` 2.0.3 on `node:26-trixie-slim`, Whisper tiny.en int8
   (model downloaded at run time, 3 test clips).

   | | amd64 (native) | arm64 (QEMU on an amd64 PC) |
   |---|---|---|
   | Native addon loads, transcribes correctly | yes | yes |
   | Module load | 15 ms | 137 ms |
   | Real-time factor (tiny.en, 2 threads) | 0.04 to 0.05 | 4.0 to 4.7 (emulated, not meaningful) |

   Gotchas: no build tools needed (prebuilt per-platform packages, 33 MB on amd64). No `LD_LIBRARY_PATH` needed. The
   arm64 RTF only shows that it runs; real numbers need an actual ARM box (Pi 5). Image size with ffmpeg and the app:
   see the Docker image note below.
   Image size (Docker Desktop, uncompressed): 1.02 GB for the app image. Debian's ffmpeg pulls in many libraries
   (about 450 MB in `/usr/lib`); a smaller ffmpeg is a possible later optimisation.
3. **TypeScript**: done. TS 7 is blocked by typescript-eslint, so we use TS 6.0 (D-14). Revisit when typescript-eslint supports 7.
4. **Node type stripping**: done. The server runs from `.ts` files in dev and in the image (amd64 and arm64), including
   the shared package, as long as workspace packages stay symlinked (no `pnpm deploy`).
5. **iPhone recording**: PWA recording on a real iPhone, what happens when the screen locks.

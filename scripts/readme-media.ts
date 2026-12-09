// Makes the README screenshots and the walkthrough animation from the sample journal in scripts/sample-journal/.
// It starts a throwaway Nightjar (real Postgres in Docker, fake transcriber), seeds the journal through the API,
// drives it with Playwright and writes into docs/media/. Needs Docker, ffmpeg on the PATH for the recorder, and
// Docker again for the animated WebP.
// Usage: pnpm readme:media              everything
//        pnpm readme:media home search   only the named shots ("walkthrough" is one of them)
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import {
  chromium,
  request as playwrightRequest,
  type APIRequestContext,
  type Browser,
  type Page,
} from '@playwright/test'
import { Client } from 'pg'
import { appVersion } from '../packages/shared/src/version.ts'
import sharp from '../apps/server/node_modules/sharp/dist/index.mjs'
import { loadConfig } from '../apps/server/src/config.ts'
import { createLogger } from '../apps/server/src/logger.ts'
import { createFakeTranscriber } from '../apps/server/src/modules/transcription/fake-transcriber.ts'
import { evenWordTimes } from '../apps/server/src/modules/transcription/word-times.ts'
import { start } from '../apps/server/src/start.ts'
import { freePort, startPostgres } from '../apps/server/test/support/postgres.ts'
import { startModelServer } from '../apps/server/test/support/model-server.ts'
import { fakeMic } from '../e2e/support/fake-mic.ts'
import {
  sampleEntries,
  sampleJournals,
  sampleUser,
  sampleVoiceTranscript,
  type SampleDay,
} from './sample-journal/entries.ts'

const root = path.join(import.meta.dirname, '..')
const mediaDir = path.join(root, 'docs', 'media')
const photoDir = path.join(import.meta.dirname, 'sample-journal', 'photos')
const timeZone = 'Europe/Budapest'
const workDir = mkdtempSync(path.join(tmpdir(), 'nightjar-readme-media-'))
// the e2e helpers read where the instance keeps its files from these
process.env['NIGHTJAR_E2E_DIR'] = workDir
const serverPort = await freePort()
process.env['NIGHTJAR_E2E_WEB_PORT'] = String(serverPort)

const { e2eServerFiles } = await import('../e2e/support/server-files.ts')
const { account, seedRecording, setLastSeenVersion, setTodayPrompt, turnTranscriptionOn } =
  await import('../e2e/support/server.ts')

const baseURL = `http://localhost:${String(serverPort)}`
const clientHeaders = { 'x-forwarded-for': '10.20.30.40' }
const desktop = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }
const phone = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
}
const devices = { desktop, phone }
type Device = keyof typeof devices

// ---------------------------------------------------------------- the instance

function buildWebApp() {
  const result = spawnSync('pnpm --filter @nightjar/web build', {
    cwd: root,
    stdio: 'inherit',
    shell: true,
  })
  if (result.status !== 0) throw new Error('the web app did not build')
}

async function startInstance() {
  const postgres = await startPostgres()
  writeFileSync(e2eServerFiles.databaseUrl, postgres.getConnectionUri())
  const models = await startModelServer()
  let log = ''
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      log += chunk.toString()
      done()
    },
  })
  const config = loadConfig({
    DATABASE_URL: postgres.getConnectionUri(),
    PORT: String(serverPort),
    NIGHTJAR_METRICS_PORT: String(await freePort()),
    NIGHTJAR_DATA_DIR: e2eServerFiles.dataDir,
    NIGHTJAR_WEB_DIR: path.join(root, 'apps', 'web', 'dist'),
    NIGHTJAR_TRUST_PROXY: '1',
  })
  const instance = await start({
    config,
    logger: createLogger({ level: 'info', stream }),
    migrationsFolder: path.join(root, 'apps', 'server', 'migrations'),
    exit: (code) => {
      throw new Error(`the server wanted to exit with ${String(code)}`)
    },
    models: models.list,
    transcriber: createFakeTranscriber({ delayMs: 1500, text: sampleVoiceTranscript }).factory,
    jobs: { pollingIntervalSeconds: 0.5, retryDelaySeconds: 1 },
  })
  await instance.ready
  const setupCode = /"setupCode":"([A-Z0-9]{8})"/.exec(log)?.[1]
  if (!setupCode) throw new Error('no setup code in the server log')
  return {
    setupCode,
    databaseUrl: postgres.getConnectionUri(),
    stop: async () => {
      await instance.close()
      await models.close()
      await postgres.stop()
    },
  }
}

// ---------------------------------------------------------------- the sample journal

const pad = (value: number) => String(value).padStart(2, '0')

/** Today in the sample user's time zone, as `YYYY-MM-DD`. */
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(new Date())

function resolveDay(day: SampleDay, base: string): string {
  const [year = 0, month = 1, dayOfMonth = 1] = base.split('-').map(Number)
  const yearsAgo = 'yearsAgo' in day ? day.yearsAgo : 0
  const monthsAgo = 'monthsAgo' in day ? (day.monthsAgo ?? 0) : 0
  const daysAgo = 'daysAgo' in day ? (day.daysAgo ?? 0) : 0
  const date = new Date(Date.UTC(year - yearsAgo, month - 1 - monthsAgo, 1))
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(dayOfMonth, lastDay) - daysAgo)
  return `${String(date.getUTCFullYear())}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

/** The moment a wall clock time on a day happens in a time zone. */
function zonedInstant(date: string, time: string, zone: string): Date {
  const guess = new Date(`${date}T${time}:00Z`)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(guess)
  const part = (type: string) => Number(parts.find((candidate) => candidate.type === type)?.value)
  const shown = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  )
  return new Date(guess.getTime() - (shown - guess.getTime()))
}

async function post(api: APIRequestContext, url: string, data: object, expected = 201) {
  const response = await api.post(url, { headers: clientHeaders, data })
  if (response.status() !== expected) {
    throw new Error(`POST ${url} answered ${String(response.status())}`)
  }
  return (await response.json()) as { id: string }
}

async function signedInApi(instance: { setupCode: string }) {
  const anonymous = await playwrightRequest.newContext({ baseURL, extraHTTPHeaders: clientHeaders })
  const setup = await anonymous.post('/api/v1/setup', {
    data: {
      setupCode: instance.setupCode,
      username: sampleUser.username,
      name: sampleUser.name,
      password: sampleUser.password,
      uiLanguage: 'en',
      timeZone,
      transcriptionEnabled: false,
    },
  })
  if (!setup.ok()) throw new Error(`setup answered ${String(setup.status())}`)
  await anonymous.dispose()
  const api = await playwrightRequest.newContext({ baseURL, extraHTTPHeaders: clientHeaders })
  const response = await api.post('/api/v1/auth/sign-in/username', {
    data: { username: sampleUser.username, password: sampleUser.password },
  })
  if (!response.ok()) throw new Error(`sign-in answered ${String(response.status())}`)
  return api
}

async function seedSampleJournal(api: APIRequestContext, databaseUrl: string) {
  account.username = sampleUser.username
  const db = new Client({ connectionString: databaseUrl })
  await db.connect()
  try {
    await db.query('update users set intro_seen_at = now() where username = $1', [
      sampleUser.username,
    ])
    await setLastSeenVersion(appVersion)
    await turnTranscriptionOn()

    const journals = (await (await api.get('/api/v1/journals')).json()) as {
      journals: { id: string; name: string; isDefault: boolean }[]
    }
    const journalIds = new Map<string, string>()
    journalIds.set('Journal', journals.journals.find((journal) => journal.isDefault)?.id ?? '')
    for (const journal of sampleJournals) {
      journalIds.set(journal.name, (await post(api, '/api/v1/journals', journal)).id)
    }

    const base = today()
    for (const sample of sampleEntries) {
      const entryDate = resolveDay(sample.day, base)
      const entry = await post(api, '/api/v1/entries', {
        bodyMd: sample.body,
        entryDate,
        journalId: journalIds.get(sample.journal),
        ...(sample.mood ? { mood: sample.mood } : {}),
        ...(sample.question ? { promptText: sample.question } : {}),
      })
      if (sample.favourite) {
        await api.patch(`/api/v1/entries/${entry.id}`, { data: { isFavourite: true } })
      }
      if (sample.photo) {
        const response = await api.post(`/api/v1/entries/${entry.id}/photos`, {
          headers: clientHeaders,
          multipart: {
            photo: {
              name: `${sample.photo}.jpg`,
              mimeType: 'image/jpeg',
              buffer: readFileSync(path.join(photoDir, `${sample.photo}.jpg`)),
            },
          },
        })
        if (response.status() !== 201)
          throw new Error(`photo upload answered ${String(response.status())}`)
      }
      if (sample.voice) {
        const { id } = await seedRecording({
          entryId: entry.id,
          status: 'done',
          clip: sample.voice.clip,
          transcript: { text: sample.voice.transcript, language: 'en' },
        })
        const durationMs = Number(
          (
            await db.query<{ ms: number }>(
              'select duration_ms as ms from recordings where id = $1',
              [id],
            )
          ).rows[0]?.ms,
        )
        await db.query(
          'update transcripts set word_times = $1, word_count = $2 where recording_id = $3',
          [
            evenWordTimes(sample.voice.transcript, durationMs),
            sample.voice.transcript.split(/\s+/).length,
            id,
          ],
        )
      }
      const createdAt = zonedInstant(entryDate, sample.time, timeZone)
      await db.query('update entries set created_at = $1, updated_at = $1 where id = $2', [
        createdAt,
        entry.id,
      ])
    }
    await api.patch('/api/v1/me/settings', { data: { theme: 'dark', currentJournalId: null } })
    await setTodayPrompt(sampleUser.username, base, 'en-08')
  } finally {
    await db.end()
  }
}

// ---------------------------------------------------------------- capturing

interface Shot {
  name: string
  /** Devices to shoot; every shot runs on both by default. */
  devices?: Device[]
  theme?: 'dark' | 'light'
  run: (page: Page, device: Device) => Promise<void>
}

const settle = (page: Page, ms = 700) => page.waitForTimeout(ms)

async function openContext(
  browser: Browser,
  storageState: Awaited<ReturnType<APIRequestContext['storageState']>>,
  device: Device,
  theme: 'dark' | 'light',
  extra: { recordVideo?: { dir: string; size: { width: number; height: number } } } = {},
) {
  const context = await browser.newContext({
    ...devices[device],
    ...extra,
    baseURL,
    storageState,
    locale: 'en-US',
    timezoneId: timeZone,
    colorScheme: theme,
    permissions: ['microphone'],
    serviceWorkers: 'block',
    extraHTTPHeaders: clientHeaders,
  })
  await context.addInitScript((value) => {
    localStorage.setItem('nightjar.theme', value)
  }, theme)
  await context.clock.setFixedTime(zonedInstant(today(), '21:20', timeZone))
  return context
}

async function save(page: Page, name: string, device: Device) {
  mkdirSync(mediaDir, { recursive: true })
  const png = await page.screenshot({ type: 'png' })
  const target = path.join(mediaDir, `${name}-${device}.webp`)
  await sharp(png).webp({ quality: 82, effort: 6 }).toFile(target)
  console.log(
    `${path.relative(root, target)}  ${String(Math.round(statSync(target).size / 1024))} KB`,
  )
}

const picturesLoaded = (page: Page) =>
  page.waitForFunction(() =>
    [...document.images].every((image) => image.complete && image.naturalWidth > 0),
  )

const openHome = async (page: Page) => {
  await page.goto('/')
  await page.getByRole('link', { name: /Start recording|Answer by voice/ }).waitFor()
  await picturesLoaded(page)
  await settle(page, 1200)
}

const openTimeline = async (page: Page) => {
  await page.goto('/timeline')
  await page.getByRole('link', { name: /Coffee on the balcony/ }).waitFor()
  await picturesLoaded(page)
  await settle(page)
}

/** The browser here cannot always play audio, so play is a stand-in and the shot moves the time itself. */
const standInForPlayback = (page: Page) =>
  page.addInitScript(() => {
    const paused = new WeakMap<object, boolean>()
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
      get(this: HTMLMediaElement) {
        return paused.get(this) ?? true
      },
      configurable: true,
    })
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      paused.set(this, false)
      this.dispatchEvent(new Event('play'))
      return Promise.resolve()
    }
  })

const shots: Shot[] = [
  { name: 'home', run: openHome },
  {
    name: 'lookbacks',
    devices: ['phone'],
    run: async (page, device) => {
      await openHome(page)
      const region = page.getByRole('region', { name: 'On this day' })
      if (device === 'phone') {
        await region.evaluate((element) => {
          element.scrollIntoView({ block: 'start' })
        })
      }
      await settle(page)
    },
  },
  {
    name: 'voice-entry',
    run: async (page) => {
      await standInForPlayback(page)
      await openTimeline(page)
      await page.getByRole('link', { name: /Salt dough stars/ }).click()
      await page.getByTestId('transcript').waitFor()
      await page.getByRole('button', { name: 'Play' }).click()
      await page.evaluate(() => {
        const audio = document.querySelector('audio')
        if (!audio) return
        audio.currentTime = 2.9
        audio.dispatchEvent(new Event('seeked'))
      })
      await settle(page)
    },
  },
  {
    name: 'timeline',
    run: async (page) => {
      await openTimeline(page)
      await page.getByText('Sunday, December 6').evaluate((heading) => {
        heading.scrollIntoView({ block: 'start' })
        window.scrollBy(0, -24)
      })
      await settle(page)
    },
  },
  {
    name: 'calendar',
    run: async (page) => {
      await openTimeline(page)
      await page
        .getByRole('navigation', { name: 'View' })
        .getByRole('link', { name: 'Calendar' })
        .click()
      await page.getByRole('button', { name: 'Previous month' }).click()
      const day = resolveDay({ daysAgo: 14 }, today())
      const label = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        weekday: 'long',
        month: 'long',
        day: 'numeric',
      }).format(new Date(`${day}T12:00:00Z`))
      await page.getByRole('button', { name: new RegExp(`^${label}`) }).click()
      await picturesLoaded(page)
      await settle(page, 1200)
    },
  },
  {
    name: 'search',
    run: async (page) => {
      await page.goto('/search')
      await page.getByRole('searchbox', { name: 'Search' }).fill('long')
      await page.locator('a.hit').first().waitFor()
      await picturesLoaded(page)
      await settle(page)
    },
  },
  {
    name: 'record',
    run: async (page) => {
      await page.goto('/record')
      await page.getByText('Recording', { exact: true }).waitFor()
      await page
        .getByRole('timer', { name: 'Elapsed time' })
        .filter({ hasText: /00:0[3-9]/ })
        .waitFor()
    },
  },
  { name: 'home-light', theme: 'light', run: openHome },
  { name: 'timeline-light', theme: 'light', run: openTimeline },
]

async function takeShots(browser: Browser, api: APIRequestContext, only: string[]) {
  const storageState = await api.storageState()
  for (const shot of shots.filter((s) => only.length === 0 || only.includes(s.name))) {
    for (const device of shot.devices ?? (['desktop', 'phone'] as Device[])) {
      const theme = shot.theme ?? 'dark'
      await api.patch('/api/v1/me/settings', { data: { theme } })
      console.log(`shot ${shot.name} ${device}`)
      const context = await openContext(browser, storageState, device, theme)
      const page = await context.newPage()
      try {
        await shot.run(page, device)
        await save(page, shot.name, device)
      } finally {
        await context.close()
      }
    }
  }
}

// ---------------------------------------------------------------- walkthrough

const walkthroughWidth = 360
const walkthroughFps = 10

const pause = (page: Page, seconds: number) => page.waitForTimeout(seconds * 1000)

/** Records one pass through the app on a phone: record, transcript, timeline, calendar, look-backs. */
async function recordWalkthrough(browser: Browser, api: APIRequestContext) {
  const videoDir = path.join(workDir, 'video')
  await api.patch('/api/v1/me/settings', { data: { theme: 'dark' } })
  const context = await openContext(browser, await api.storageState(), 'phone', 'dark', {
    recordVideo: { dir: videoDir, size: phone.viewport },
  })
  const page = await context.newPage()
  const tabs = page.locator('nav.tabs')
  await page.goto('/')
  await page.getByRole('link', { name: /Start recording|Answer by voice/ }).waitFor()
  await picturesLoaded(page)
  await pause(page, 0.6)

  await pause(page, 1.8)
  await page.getByRole('link', { name: /Start recording|Answer by voice/ }).click()
  await page
    .getByRole('timer', { name: 'Elapsed time' })
    .filter({ hasText: /00:0[5-9]/ })
    .waitFor()
  await pause(page, 0.4)
  await page.getByRole('button', { name: 'Stop' }).click()
  await page.getByTestId('transcript').filter({ hasText: sampleVoiceTranscript }).waitFor({
    timeout: 30_000,
  })
  await pause(page, 2)
  await page
    .getByRole('region', { name: 'How are you feeling?' })
    .getByRole('radio', { name: 'Great' })
    .click({ force: true })
  await pause(page, 1.5)

  await page.getByRole('link', { name: 'Back' }).click()
  await pause(page, 1)
  await tabs.getByRole('link', { name: 'Timeline' }).click()
  await page.getByRole('link', { name: /Salt dough stars/ }).waitFor()
  await picturesLoaded(page)
  await pause(page, 2.2)
  await page
    .getByRole('navigation', { name: 'View' })
    .getByRole('link', { name: 'Calendar' })
    .click()
  await pause(page, 1.8)
  await page.getByRole('button', { name: 'Previous month' }).click()
  await pause(page, 2.2)

  await tabs.getByRole('link', { name: 'Today' }).click()
  await page.getByRole('region', { name: 'On this day' }).waitFor()
  await picturesLoaded(page)
  await pause(page, 0.8)
  await page.getByRole('region', { name: 'On this day' }).evaluate((element) => {
    element.scrollIntoView({ block: 'start', behavior: 'smooth' })
  })
  await pause(page, 3)

  const video = page.video()
  await context.close()
  const recorded = await video?.path()
  if (!recorded) throw new Error('no video was recorded')
  return recorded
}

/** ffmpeg runs in Docker, so the machine needs nothing but Docker. */
function toAnimatedWebp(recorded: string) {
  const convertDir = path.join(workDir, 'convert')
  mkdirSync(convertDir, { recursive: true })
  copyFileSync(recorded, path.join(convertDir, 'walkthrough.webm'))
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '-v',
      `${convertDir}:/work`,
      'linuxserver/ffmpeg',
      '-loglevel',
      'error',
      '-y',
      '-i',
      '/work/walkthrough.webm',
      '-vf',
      `fps=${String(walkthroughFps)},scale=${String(walkthroughWidth)}:-1:flags=lanczos`,
      '-c:v',
      'libwebp',
      '-quality',
      '48',
      '-compression_level',
      '6',
      '-loop',
      '0',
      '-an',
      '/work/walkthrough.webp',
    ],
    { stdio: 'inherit' },
  )
  if (result.status !== 0) throw new Error('ffmpeg in Docker failed')
  mkdirSync(mediaDir, { recursive: true })
  const target = path.join(mediaDir, 'walkthrough.webp')
  copyFileSync(path.join(convertDir, 'walkthrough.webp'), target)
  console.log(
    `${path.relative(root, target)}  ${String(Math.round(statSync(target).size / 1024))} KB`,
  )
}

// ---------------------------------------------------------------- main

const only = process.argv.slice(2)
buildWebApp()
const instance = await startInstance()
const failure: { error?: unknown } = {}
let browser: Browser | undefined
let api: APIRequestContext | undefined
try {
  api = await signedInApi(instance)
  await seedSampleJournal(api, instance.databaseUrl)
  const mic = fakeMic('en-sample.wav')
  browser = await chromium.launch({ args: mic.launchOptions.args })
  await takeShots(browser, api, only)
  if (only.length === 0 || only.includes('walkthrough')) {
    const recorded = await recordWalkthrough(browser, api)
    toAnimatedWebp(recorded)
  }
} catch (error) {
  failure.error = error
} finally {
  await browser?.close()
  await api?.dispose()
  await instance.stop()
  try {
    rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  } catch {
    console.warn(`could not remove ${workDir}`)
  }
}
if (failure.error) {
  console.error(failure.error)
  process.exit(1)
}
process.exit(0)

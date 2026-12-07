import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type PlaywrightTestArgs,
  type PlaywrightTestOptions,
  type PlaywrightWorkerArgs,
  type PlaywrightWorkerOptions,
  type TestInfo,
} from '@playwright/test'
import { Client } from 'pg'
import sharp from '../../apps/server/node_modules/sharp/dist/index.mjs'
import { modelFilesOf, testModelId } from '../../apps/server/test/support/model-server.ts'
import { e2eServerFiles } from './server-files.ts'

export const password = 'correct horse battery'
export const adminUsername = 'owner'
export const adminName = 'Örs'

/** Tests with this tag change instance-wide state, so the serial projects run them one at a time on a clean instance. */
export const serialTag = '@serial'

type TestBody = (
  args: PlaywrightTestArgs & PlaywrightTestOptions & PlaywrightWorkerArgs & PlaywrightWorkerOptions,
  testInfo: TestInfo,
) => Promise<void> | void

/** `test` and `test.describe` for what needs the serial projects. */
export const serial = {
  describe: (title: string, body: () => void) => {
    test.describe(title, { tag: serialTag }, body)
  },
  test: (title: string, body: TestBody) => {
    test(title, { tag: serialTag }, body)
  },
}

/** Who the seed and read helpers act for: the account the running test made last. One test runs at a time per worker. */
export const account = { username: adminUsername }

/** The setup code the server printed at start. It stays valid whenever the database is empty. */
export function setupCodeFromLog() {
  const match = /"setupCode":"([A-Z0-9]{8})"/.exec(readFileSync(e2eServerFiles.log, 'utf8'))
  if (!match?.[1]) throw new Error('no setup code in the server log')
  return match[1]
}

/** Back to a fresh install: no accounts, transcription off, the logged setup code valid again. */
export async function resetDatabase() {
  const client = new Client({ connectionString: readFileSync(e2eServerFiles.databaseUrl, 'utf8') })
  await client.connect()
  try {
    await client.query('truncate users cascade')
    await client.query('delete from provider_secrets')
    await client.query('delete from cloud_copies')
    await client.query(
      `update instance_settings set transcription_enabled = false, setup_code_hash = $1,
         active_engine = $2, model_download_state = 'idle', model_downloaded_bytes = 0,
         model_download_id = null, model_download_use = false, model_download_error = null`,
      [createHash('sha256').update(setupCodeFromLog()).digest('hex'), testModelId],
    )
  } finally {
    await client.end()
  }
  await cloudServer('reset')
  rmSync(path.join(e2eServerFiles.dataDir, 'models'), { recursive: true, force: true })
  rmSync(path.join(e2eServerFiles.dataDir, 'media'), { recursive: true, force: true })
}

const cloudOrigin = () => readFileSync(e2eServerFiles.cloudUrl, 'utf8')

/** Talks to the vendor fixture server of the e2e server: reset it, change how it answers, or read what it got. */
export async function cloudServer(action: 'reset'): Promise<void>
export async function cloudServer(action: 'behaviour', body: object): Promise<void>
export async function cloudServer(
  action: 'requests',
): Promise<{ vendor: string; method: string; path: string; auth: string; fileName?: string }[]>
export async function cloudServer(action: string, body: object = {}): Promise<unknown> {
  const response = await fetch(`${cloudOrigin()}/control/${action}`, {
    method: action === 'requests' ? 'GET' : 'POST',
    ...(action === 'behaviour' ? { body: JSON.stringify(body) } : {}),
  })
  return action === 'requests' ? ((await response.json()) as unknown) : undefined
}

export async function readTranscriptionFlag() {
  const client = new Client({ connectionString: readFileSync(e2eServerFiles.databaseUrl, 'utf8') })
  await client.connect()
  try {
    const result = await client.query<{ transcription_enabled: boolean }>(
      'select transcription_enabled from instance_settings',
    )
    return result.rows[0]?.transcription_enabled
  } finally {
    await client.end()
  }
}

/** Creates the admin through the API with its own client, so no test client holds the session cookie. */
export async function createAdmin(
  headers: Record<string, string>,
  uiLanguage: 'hu' | 'en' = 'en',
  transcriptionEnabled = false,
  introSeen = true,
  dailyPrompt = false,
) {
  const api = await playwrightRequest.newContext({
    baseURL: `http://localhost:${process.env['NIGHTJAR_E2E_WEB_PORT'] ?? ''}`,
    extraHTTPHeaders: headers,
  })
  try {
    const response = await api.post('/api/v1/setup', {
      data: {
        setupCode: setupCodeFromLog(),
        username: adminUsername,
        name: adminName,
        password,
        uiLanguage,
        timeZone: 'Europe/Budapest',
        transcriptionEnabled,
      },
    })
    if (!response.ok()) throw new Error(`setup failed with ${String(response.status())}`)
  } finally {
    await api.dispose()
  }
  account.username = adminUsername
  if (introSeen) await markIntroSeen(adminUsername)
  await setDailyPromptSwitch(adminUsername, dailyPrompt)
}

/** When an account's intro first ended, as text, or null while it has not. */
export async function readIntroSeenAt(username = account.username) {
  return withDatabase(async (client) => {
    const result = await client.query<{ at: string | null }>(
      'select intro_seen_at::text as at from users where username = $1',
      [username],
    )
    return result.rows[0]?.at ?? null
  })
}

/** Sets the newest version whose notes an account has seen, to put it behind the running app. */
export async function setLastSeenVersion(version: string, username = account.username) {
  await withDatabase((client) =>
    client.query('update users set last_seen_version = $1 where username = $2', [
      version,
      username,
    ]),
  )
}

/** The newest version whose notes an account has seen. */
export async function readLastSeenVersion(username = account.username) {
  return withDatabase(async (client) => {
    const result = await client.query<{ version: string }>(
      'select last_seen_version as version from users where username = $1',
      [username],
    )
    return result.rows[0]?.version
  })
}

/** Most tests are not about the intro, so the accounts they sign in with have already seen it. */
async function markIntroSeen(username: string) {
  await withDatabase((client) =>
    client.query('update users set intro_seen_at = now() where username = $1', [username]),
  )
}

/** Most tests are not about the daily question, so their accounts have it off and Ma shows the plain greeting. */
export async function setDailyPromptSwitch(username: string, on: boolean) {
  await withDatabase((client) =>
    client.query('update users set daily_prompt = $1 where username = $2', [on, username]),
  )
}

/** Turns the daily question on and fixes today's pick: a day as `YYYY-MM-DD` and a ref such as `hu-02`. */
export async function setTodayPrompt(username: string, date: string, ref: string) {
  await withDatabase((client) =>
    client.query(
      `update users set daily_prompt = true, prompt_date = $1, prompt_ref = $2, prompt_dismissed = false
       where username = $3`,
      [date, ref, username],
    ),
  )
}

let bootstrapAdmin: Promise<APIRequestContext> | undefined

/** The admin the global setup made, signed in once per worker. */
function signedInBootstrapAdmin() {
  bootstrapAdmin ??= (async () => {
    const api = await playwrightRequest.newContext({
      baseURL: `http://localhost:${process.env['NIGHTJAR_E2E_WEB_PORT'] ?? ''}`,
    })
    const response = await api.post('/api/v1/auth/sign-in/username', {
      headers: { 'x-forwarded-for': uniqueIp() },
      data: { username: adminUsername, password },
    })
    if (!response.ok()) {
      throw new Error(`bootstrap admin sign-in failed with ${String(response.status())}`)
    }
    return api
  })()
  return bootstrapAdmin
}

/** A user of its own on the shared instance, so tests do not see each other's entries. An admin, like the first user. */
export async function createAccount(
  uiLanguage: 'hu' | 'en' = 'en',
  introSeen = true,
  dailyPrompt = false,
) {
  const username = uniqueUsername('user')
  const admin = await signedInBootstrapAdmin()
  const response = await admin.post('/api/v1/admin/users', {
    headers: { 'x-forwarded-for': uniqueIp() },
    data: { name: adminName, username, isAdmin: true, password, uiLanguage },
  })
  if (response.status() !== 201) {
    throw new Error(`user was not created: ${String(response.status())}`)
  }
  if (uiLanguage !== 'en') {
    await withDatabase((client) =>
      client.query('update users set entry_language = $1 where username = $2', [
        uiLanguage,
        username,
      ]),
    )
  }
  account.username = username
  if (introSeen) await markIntroSeen(username)
  await setDailyPromptSwitch(username, dailyPrompt)
}

/**
 * The account a test signs in with. A test tagged serial gets a clean instance with the first admin made through
 * the setup API. Every other test gets its own user next to everyone else's.
 */
export async function freshAccount(
  testInfo: TestInfo,
  headers: Record<string, string>,
  language: 'hu' | 'en' = 'en',
  transcriptionEnabled = false,
) {
  if (testInfo.tags.includes(serialTag)) {
    await resetDatabase()
    await createAdmin(headers, language, transcriptionEnabled)
  } else {
    await createAccount(language)
  }
}

/** A clean instance with the first admin, made once per run before any test. */
export async function prepareInstance() {
  await resetDatabase()
  await createAdmin({ 'x-forwarded-for': uniqueIp() })
}

async function withDatabase<T>(run: (client: Client) => Promise<T>) {
  const client = new Client({ connectionString: readFileSync(e2eServerFiles.databaseUrl, 'utf8') })
  await client.connect()
  try {
    return await run(client)
  } finally {
    await client.end()
  }
}

/** The id of a journal of the current account's user, the default one unless a journal is given. */
async function journalIdOf(client: Client, userId: string, journalId?: string) {
  if (journalId) return journalId
  const result = await client.query<{ id: string }>(
    'select id from journals where user_id = $1 and is_default',
    [userId],
  )
  const id = result.rows[0]?.id
  if (!id) throw new Error('the user has no default journal')
  return id
}

/** Another journal for the current account's user. */
export async function seedJournal(options: { name: string; emoji?: string }) {
  return withDatabase(async (client) => {
    const user = await client.query<{ id: string }>('select id from users where username = $1', [
      account.username,
    ])
    const result = await client.query<{ id: string }>(
      'insert into journals (user_id, name, emoji) values ($1, $2, $3) returning id',
      [user.rows[0]?.id, options.name, options.emoji ?? null],
    )
    const id = result.rows[0]?.id
    if (!id) throw new Error('journal was not created')
    return id
  })
}

/** An entry of the first user, with audio files on disk and rows for them, like a voice entry. */
export async function seedEntry(options: {
  bodyMd: string
  entryDate: string
  recordingNames?: string[]
  /** The owner, when it is not the admin. */
  username?: string
  journalId?: string
  isFavourite?: boolean
  mood?: number
}) {
  return withDatabase(async (client) => {
    const user = await client.query<{ id: string }>('select id from users where username = $1', [
      options.username ?? account.username,
    ])
    const userId = user.rows[0]?.id
    if (!userId) throw new Error('no user to seed an entry for')
    const entry = await client.query<{ id: string }>(
      `insert into entries (user_id, journal_id, entry_date, body_md, is_favourite, mood)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [
        userId,
        await journalIdOf(client, userId, options.journalId),
        options.entryDate,
        options.bodyMd,
        options.isFavourite ?? false,
        options.mood ?? null,
      ],
    )
    const entryId = entry.rows[0]?.id
    if (!entryId) throw new Error('entry was not created')
    const keys: string[] = []
    for (const name of options.recordingNames ?? []) {
      const key = `media/${userId}/recordings/${name}.webm`
      mkdirSync(path.dirname(path.join(e2eServerFiles.dataDir, key)), { recursive: true })
      writeFileSync(path.join(e2eServerFiles.dataDir, key), 'audio')
      await client.query(
        `insert into recordings (user_id, entry_id, file_path, mime_type, size_bytes, duration_ms, language, status)
         values ($1, $2, $3, 'audio/webm', 5, 1000, 'en', 'done')`,
        [userId, entryId, key],
      )
      keys.push(key)
    }
    return { entryId, keys }
  })
}

export interface SeededRecording {
  status: 'pending' | 'transcribing' | 'done' | 'failed' | 'skipped'
  durationMs: number
  transcript?: string
}

/** An entry of the first user with a fixed creation time and recording rows, for timeline screens. */
export async function seedTimelineEntry(options: {
  bodyMd: string
  entryDate: string
  createdAt: string
  recordings?: SeededRecording[]
  mood?: number
  journalId?: string
  isFavourite?: boolean
}) {
  return withDatabase(async (client) => {
    const user = await client.query<{ id: string }>('select id from users where username = $1', [
      account.username,
    ])
    const userId = user.rows[0]?.id
    if (!userId) throw new Error('no user to seed an entry for')
    const entry = await client.query<{ id: string }>(
      `insert into entries (user_id, journal_id, entry_date, body_md, created_at, mood, is_favourite)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [
        userId,
        await journalIdOf(client, userId, options.journalId),
        options.entryDate,
        options.bodyMd,
        options.createdAt,
        options.mood ?? null,
        options.isFavourite ?? false,
      ],
    )
    const entryId = entry.rows[0]?.id
    if (!entryId) throw new Error('entry was not created')
    for (const recording of options.recordings ?? []) {
      const row = await client.query<{ id: string }>(
        `insert into recordings (user_id, entry_id, file_path, mime_type, size_bytes, duration_ms, language, status)
         values ($1, $2, $3, 'audio/webm', 5, $4, 'en', $5) returning id`,
        [
          userId,
          entryId,
          `media/${userId}/recordings/${crypto.randomUUID()}.webm`,
          recording.durationMs,
          recording.status,
        ],
      )
      if (recording.transcript !== undefined) {
        await client.query(
          `insert into transcripts (user_id, recording_id, model, language, text) values ($1, $2, 'fake', 'en', $3)`,
          [userId, row.rows[0]?.id, recording.transcript],
        )
      }
    }
    return entryId
  })
}

/** Many text entries for the first user, one per minute counting back from `latest`, numbered from 1 (oldest). */
export async function seedBulkEntries(
  count: number,
  latest: string,
  options: { isFavourite?: boolean; mood?: number; journalId?: string } = {},
) {
  return withDatabase(async (client) => {
    const user = await client.query<{ id: string }>('select id from users where username = $1', [
      account.username,
    ])
    const userId = user.rows[0]?.id
    if (!userId) throw new Error('no user to seed entries for')
    await client.query(
      `insert into entries (user_id, journal_id, entry_date, body_md, created_at, is_favourite, mood)
       select $1, $4, ($2::timestamptz - n * interval '1 hour')::date, 'Bulk entry ' || (${String(count)} - n),
              $2::timestamptz - n * interval '1 hour', $5, $6
       from generate_series(0, $3 - 1) as n`,
      [
        userId,
        latest,
        count,
        await journalIdOf(client, userId, options.journalId),
        options.isFavourite ?? false,
        options.mood ?? null,
      ],
    )
  })
}

export async function readEntries() {
  return withDatabase(async (client) => {
    const result = await client.query<{ id: string; entry_date: string; body_md: string }>(
      `select e.id, to_char(e.entry_date, 'YYYY-MM-DD') as entry_date, e.body_md from entries e
       join users u on u.id = e.user_id where u.username = $1 order by e.created_at`,
      [account.username],
    )
    return result.rows
  })
}

export async function countRecordings() {
  return withDatabase(async (client) => {
    const result = await client.query<{ total: string }>(
      `select count(*) as total from recordings r join users u on u.id = r.user_id where u.username = $1`,
      [account.username],
    )
    return Number(result.rows[0]?.total)
  })
}

export const fileExists = (key: string) => existsSync(path.join(e2eServerFiles.dataDir, key))

/** One client address per test. The e2e server trusts one proxy hop, so a single entry is the client. */
export const uniqueIp = () =>
  `10.${String(Math.floor(Math.random() * 250))}.${String(Math.floor(Math.random() * 250))}.${String(1 + Math.floor(Math.random() * 250))}`

/** A username nobody else uses on the instance. */
export const uniqueUsername = (base: string) => `${base}-${randomUUID().slice(0, 8)}`

const fixtureFolder = path.join(import.meta.dirname, '..', 'fixtures')

/** Puts files of the right size where the model is expected, so transcription counts as ready. */
export function seedModelFiles(modelId = testModelId) {
  const folder = path.join(e2eServerFiles.dataDir, 'models', modelId)
  mkdirSync(folder, { recursive: true })
  for (const [name, data] of Object.entries(modelFilesOf[modelId] ?? {})) {
    writeFileSync(path.join(folder, name), Buffer.alloc(data.length))
  }
}

export const modelFolderExists = () =>
  existsSync(path.join(e2eServerFiles.dataDir, 'models', testModelId, 'test-encoder.onnx'))

export async function setTranscriptionFlag(enabled: boolean) {
  await withDatabase((client) =>
    client.query('update instance_settings set transcription_enabled = $1', [enabled]),
  )
}

/** Transcription on with the model already on disk, like a server that was set up earlier. */
export async function turnTranscriptionOn() {
  seedModelFiles()
  await setTranscriptionFlag(true)
}

export async function setEntryLanguage(language: 'hu' | 'en' | 'auto') {
  await withDatabase((client) =>
    client.query('update users set entry_language = $1 where username = $2', [
      language,
      account.username,
    ]),
  )
}

/** A recording of the first user with a real audio file, in the given state. */
export async function seedRecording(options: {
  entryId: string
  status: 'pending' | 'transcribing' | 'done' | 'failed' | 'skipped'
  language?: 'hu' | 'en' | 'auto'
  transcript?: {
    text: string
    language: 'hu' | 'en'
    isUserEdited?: boolean
    model?: string
    /** `[start0, end0, ...]` in ms, two per word. */
    wordTimes?: number[]
  }
  clip?: 'en-sample.wav' | 'hu-sample.wav'
  failure?:
    'api_key_invalid' | 'quota_exceeded' | 'provider_unavailable' | 'timeout' | 'audio_rejected'
  /** The owner, when it is not the admin. */
  username?: string
}) {
  return withDatabase(async (client) => {
    const user = await client.query<{ id: string }>('select id from users where username = $1', [
      options.username ?? account.username,
    ])
    const userId = user.rows[0]?.id
    if (!userId) throw new Error('no user to seed a recording for')
    const id = randomUUID()
    const key = `media/${userId}/recordings/${id}.wav`
    const target = path.join(e2eServerFiles.dataDir, key)
    mkdirSync(path.dirname(target), { recursive: true })
    const clip = options.clip ?? 'en-sample.wav'
    copyFileSync(path.join(fixtureFolder, clip), target)
    const size = readFileSync(target).length
    await client.query(
      `insert into recordings (id, user_id, entry_id, file_path, mime_type, size_bytes, duration_ms, language, status, failure)
       values ($1, $2, $3, $4, 'audio/wav', $5, $6, $7, $8, $9)`,
      [
        id,
        userId,
        options.entryId,
        key,
        size,
        Math.round(((size - 44) / 32000) * 1000),
        options.language ?? 'en',
        options.status,
        options.failure ?? null,
      ],
    )
    if (options.transcript) {
      await client.query(
        `insert into transcripts (user_id, recording_id, model, language, text, is_user_edited, word_times)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          userId,
          id,
          options.transcript.model ?? 'fake',
          options.transcript.language,
          options.transcript.text,
          options.transcript.isUserEdited ?? false,
          options.transcript.wordTimes ?? null,
        ],
      )
    }
    return { id, key }
  })
}

/** Photos for an entry of the first user: a row and both files, copied from the sample fixtures. Oldest first. */
export async function seedPhotos(entryId: string, count = 1, username?: string) {
  return withDatabase(async (client) => {
    const user = await client.query<{ id: string }>('select id from users where username = $1', [
      username ?? account.username,
    ])
    const userId = user.rows[0]?.id
    if (!userId) throw new Error('no user to seed photos for')
    const ids: string[] = []
    for (let index = 0; index < count; index++) {
      const id = randomUUID()
      const folder = path.join(e2eServerFiles.dataDir, 'media', userId, 'photos')
      mkdirSync(folder, { recursive: true })
      copyFileSync(path.join(fixtureFolder, 'photo-sample.jpg'), path.join(folder, `${id}.jpg`))
      copyFileSync(
        path.join(fixtureFolder, 'photo-sample.thumb.webp'),
        path.join(folder, `${id}.thumb.webp`),
      )
      await client.query(
        `insert into photos (id, user_id, entry_id, width, height, size_bytes, created_at)
         values ($1, $2, $3, 800, 600, 1000, now() + $4 * interval '1 second')`,
        [id, userId, entryId, index],
      )
      ids.push(id)
    }
    return ids
  })
}

/** One photo of the given size, made with sharp (the server's own dependency), with a thumbnail. */
export async function seedSizedPhoto(entryId: string, width: number, height: number) {
  return withDatabase(async (client) => {
    const user = await client.query<{ id: string }>('select id from users where username = $1', [
      account.username,
    ])
    const userId = user.rows[0]?.id
    if (!userId) throw new Error('no user to seed a photo for')
    const id = randomUUID()
    const folder = path.join(e2eServerFiles.dataDir, 'media', userId, 'photos')
    mkdirSync(folder, { recursive: true })
    const picture = sharp({
      create: { width, height, channels: 3, background: { r: 200, g: 120, b: 60 } },
    })
    writeFileSync(path.join(folder, `${id}.jpg`), await picture.clone().jpeg().toBuffer())
    writeFileSync(
      path.join(folder, `${id}.thumb.webp`),
      await picture.clone().resize({ width: 320, height: 320, fit: 'inside' }).webp().toBuffer(),
    )
    await client.query(
      'insert into photos (id, user_id, entry_id, width, height, size_bytes) values ($1, $2, $3, $4, $5, 1000)',
      [id, userId, entryId, width, height],
    )
    return id
  })
}

export async function readPhotoCount(entryId: string) {
  return withDatabase(async (client) => {
    const result = await client.query<{ total: string }>(
      'select count(*) as total from photos where entry_id = $1',
      [entryId],
    )
    return Number(result.rows[0]?.total)
  })
}

export async function readRecordings() {
  return withDatabase(async (client) => {
    const result = await client.query<{
      id: string
      status: string
      language: string
      duration_ms: number
      entry_id: string
    }>(
      `select r.id, r.status, r.language, r.duration_ms, r.entry_id from recordings r
       join users u on u.id = r.user_id where u.username = $1 order by r.created_at`,
      [account.username],
    )
    return result.rows
  })
}

export async function readTranscripts() {
  return withDatabase(async (client) => {
    const result = await client.query<{
      text: string
      language: string
      is_user_edited: boolean
      model: string
    }>(
      `select t.text, t.language, t.is_user_edited, t.model from transcripts t
       join users u on u.id = t.user_id where u.username = $1 order by t.created_at`,
      [account.username],
    )
    return result.rows
  })
}

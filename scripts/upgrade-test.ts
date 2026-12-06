import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const newImage = process.argv[2] ?? 'porsk/nightjar:edge'
const run = `upgrade-${String(process.pid)}`
const network = run
const volumes = { data: `${run}-data`, db: `${run}-db` }
const port = process.env.UPGRADE_TEST_PORT ?? '3999'
const origin = `http://localhost:${port}`
const dbPassword = 'upgrade-test'
const password = 'upgrade-test-password'
const account = { username: 'upgrade', name: 'upgrade', password }
const fixtures = [
  {
    entryDate: '2026-01-05',
    bodyMd: 'First upgrade test entry, with a line.\n\nAnd a second paragraph.',
  },
  { entryDate: '2026-01-06', bodyMd: 'Second entry: Árvíztűrő tükörfúrógép.' },
]

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** Newest tag that does not point at the commit under test (its image may not be published yet). */
function pickPreviousTag(
  tagsNewestFirst: string[],
  commitOf: (tag: string) => string,
  commit: string,
) {
  const tag = tagsNewestFirst.find((name) => commitOf(name) !== commit)
  if (!tag) throw new Error('no previous release found')
  return tag
}

function previousImage() {
  if (process.argv[3]) return process.argv[3]
  const releases = JSON.parse(
    execFileSync(
      'gh',
      ['release', 'list', '--repo', 'porsk/nightjar', '--limit', '10', '--json', 'tagName'],
      { encoding: 'utf8' },
    ),
  ) as { tagName: string }[]
  const tag = pickPreviousTag(
    releases.map((release) => release.tagName),
    (name) =>
      execFileSync('gh', ['api', `repos/porsk/nightjar/commits/${name}`, '--jq', '.sha'], {
        encoding: 'utf8',
      }).trim(),
    process.env.GITHUB_SHA ?? git('rev-parse', 'HEAD'),
  )
  console.log(`previous release: ${tag}`)
  return `porsk/nightjar:${tag.slice(tag.lastIndexOf('v') + 1)}`
}

function startApp(name: string, image: string) {
  docker(
    'run',
    '-d',
    '--name',
    name,
    '--network',
    network,
    '-p',
    `127.0.0.1:${port}:3000`,
    '-e',
    `DATABASE_URL=postgres://nightjar:${dbPassword}@${run}-db:5432/nightjar`,
    '-v',
    `${volumes.data}:/data`,
    image,
  )
}

async function waitFor(what: string, check: () => boolean | Promise<boolean>) {
  for (let attempt = 0; attempt < 90; attempt++) {
    if (
      await Promise.resolve()
        .then(check)
        .catch(() => false)
    )
      return
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error(`timed out waiting for ${what}`)
}

const ready = async () => (await fetch(`${origin}/readyz`)).status === 200

async function api(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      origin,
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  })
  if (!response.ok)
    throw new Error(`${init.method ?? 'GET'} ${path} returned ${String(response.status)}`)
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
  return { cookie, json: (response.status === 204 ? undefined : await response.json()) as unknown }
}

const signIn = async () =>
  (
    await api('/api/v1/auth/sign-in/username', {
      method: 'POST',
      body: { username: account.username, password },
    })
  ).cookie

type Entry = { id: string; entryDate: string; bodyMd: string; createdAt: string }
async function listEntries(cookie: string) {
  const page = (await api('/api/v1/entries', { cookie })).json as { items: { id: string }[] }
  const entries: Entry[] = []
  for (const { id } of page.items) {
    const { entryDate, bodyMd, createdAt } = (await api(`/api/v1/entries/${id}`, { cookie }))
      .json as Entry
    entries.push({ id, entryDate, bodyMd, createdAt })
  }
  return entries.sort((a, b) => a.entryDate.localeCompare(b.entryDate))
}

const containers = [`${run}-old`, `${run}-new`, `${run}-db`]

function saveLogs() {
  mkdirSync('upgrade-logs', { recursive: true })
  for (const name of containers) {
    const { stdout, stderr } = spawnSync('docker', ['logs', name], { encoding: 'utf8' })
    writeFileSync(`upgrade-logs/${name}.log`, stdout + stderr)
  }
}

function cleanup() {
  for (const name of containers) spawnSync('docker', ['rm', '-f', name])
  spawnSync('docker', ['network', 'rm', network])
  spawnSync('docker', ['volume', 'rm', volumes.data, volumes.db])
}

const oldImage = previousImage()
console.log(`upgrading ${oldImage} -> ${newImage}`)
try {
  docker('network', 'create', network)
  docker(
    'run',
    '-d',
    '--name',
    `${run}-db`,
    '--network',
    network,
    '-e',
    'POSTGRES_USER=nightjar',
    '-e',
    `POSTGRES_PASSWORD=${dbPassword}`,
    '-e',
    'POSTGRES_DB=nightjar',
    '-v',
    `${volumes.db}:/var/lib/postgresql`,
    '--health-cmd',
    'pg_isready -U nightjar',
    '--health-interval',
    '2s',
    'postgres:19',
  )
  await waitFor(
    'postgres',
    () => docker('inspect', '-f', '{{.State.Health.Status}}', `${run}-db`) === 'healthy',
  )

  startApp(`${run}-old`, oldImage)
  await waitFor('the previous release to be ready', ready)
  const code = /"setupCode":"([A-Z0-9]{8})"/.exec(docker('logs', `${run}-old`))?.[1]
  if (!code) throw new Error('no setup code in the previous release log')
  await api('/api/v1/setup', {
    method: 'POST',
    body: {
      setupCode: code,
      ...account,
      uiLanguage: 'en',
      timeZone: 'UTC',
      transcriptionEnabled: false,
    },
  })
  const oldCookie = await signIn()
  for (const fixture of fixtures) {
    await api('/api/v1/entries', { method: 'POST', body: fixture, cookie: oldCookie })
  }
  // a release with the first-login intro starts this account on it; older ones mark it seen in the migration
  await api('/api/v1/me/intro/seen', { method: 'POST', cookie: oldCookie }).catch(() => undefined)
  const before = await listEntries(oldCookie)
  if (before.length !== fixtures.length) {
    throw new Error(`expected ${String(fixtures.length)} entries, got ${String(before.length)}`)
  }
  const firstEntry = before[0]?.id
  if (!firstEntry) throw new Error('no entry to attach a transcript to')
  docker(
    'exec',
    `${run}-db`,
    'psql',
    '-U',
    'nightjar',
    '-d',
    'nightjar',
    '-c',
    `with r as (
      insert into recordings (user_id, entry_id, file_path, mime_type, size_bytes, duration_ms, language, status)
      select user_id, id, 'media/old/recordings/old.webm', 'audio/webm', 5, 4000, 'en', 'done'
      from entries where id = '${firstEntry}' returning id, user_id)
    insert into transcripts (user_id, recording_id, model, language, text)
    select user_id, id, 'fake', 'en', 'An old transcript from before word times' from r`,
  )
  // a release that already has the seek-index column made this row seekable by default; the migration did not
  docker(
    'exec',
    `${run}-db`,
    'psql',
    '-U',
    'nightjar',
    '-d',
    'nightjar',
    '-c',
    `do $$ begin
      if exists (select 1 from information_schema.columns where table_name = 'recordings' and column_name = 'seekable')
      then update recordings set seekable = false where file_path = 'media/old/recordings/old.webm';
      end if;
    end $$`,
  )
  docker('rm', '-f', `${run}-old`)

  startApp(`${run}-new`, newImage)
  await waitFor('the new image to be ready (migrations)', ready)
  const upgradedCookie = await signIn()
  const me = (await api('/api/v1/me', { cookie: upgradedCookie })).json as {
    username: string
    name: string
    theme?: string
    introSeen?: boolean
    createdByAdmin?: boolean
  }
  if (me.introSeen !== true || me.createdByAdmin !== false) {
    throw new Error(`the intro flags after the upgrade are ${JSON.stringify(me)}`)
  }
  const seekable = docker(
    'exec',
    `${run}-db`,
    'psql',
    '-U',
    'nightjar',
    '-d',
    'nightjar',
    '-tA',
    '-c',
    'select seekable from recordings',
  )
  if (seekable !== 'f')
    throw new Error(`an old webm recording is seekable after the upgrade: ${seekable}`)
  if (me.theme !== 'system') throw new Error(`theme after the upgrade is ${String(me.theme)}`)
  if (me.username !== account.username || me.name !== account.name) {
    throw new Error('the existing account changed by the upgrade')
  }
  const after = await listEntries(upgradedCookie)
  if (JSON.stringify(after) !== JSON.stringify(before)) {
    throw new Error(
      `entries changed by the upgrade\nbefore: ${JSON.stringify(before)}\nafter: ${JSON.stringify(after)}`,
    )
  }
  for (const { id } of after) {
    const { mood } = (await api(`/api/v1/entries/${id}`, { cookie: upgradedCookie })).json as {
      mood?: number | null
    }
    if (mood !== null) throw new Error(`entry mood after the upgrade is ${String(mood)}`)
  }
  const { journals } = (await api('/api/v1/journals', { cookie: upgradedCookie })).json as {
    journals: { id: string; name: string; isDefault: boolean; entryCount: number }[]
  }
  const [defaultJournal] = journals
  if (
    journals.length !== 1 ||
    !defaultJournal?.isDefault ||
    defaultJournal.name !== 'Journal' ||
    defaultJournal.entryCount !== after.length
  ) {
    throw new Error(`journals after the upgrade are wrong: ${JSON.stringify(journals)}`)
  }
  for (const { id } of after) {
    const entry = (await api(`/api/v1/entries/${id}`, { cookie: upgradedCookie })).json as {
      journalId?: string
      isFavourite?: boolean
    }
    if (entry.journalId !== defaultJournal.id || entry.isFavourite !== false) {
      throw new Error(
        `entry ${id} is not in the default journal, or is a favourite, after the upgrade`,
      )
    }
  }
  const recordings = (
    await api(`/api/v1/entries/${firstEntry}/recordings`, { cookie: upgradedCookie })
  ).json as { transcript: { text: string; wordTimes: number[] | null } | null }[]
  const oldTranscript = recordings[0]?.transcript
  if (
    recordings.length !== 1 ||
    oldTranscript?.wordTimes !== null ||
    oldTranscript.text !== 'An old transcript from before word times'
  ) {
    throw new Error(`old transcript after the upgrade is wrong: ${JSON.stringify(recordings)}`)
  }
  for (const { id } of after) {
    const photos = (await api(`/api/v1/entries/${id}/photos`, { cookie: upgradedCookie })).json
    if (!Array.isArray(photos) || photos.length !== 0) {
      throw new Error(`entry ${id} has photos after the upgrade`)
    }
  }
  const timeline = (await api('/api/v1/entries', { cookie: upgradedCookie })).json as {
    items: { photoCount: number; firstPhotoId: string | null }[]
  }
  if (timeline.items.some((item) => item.photoCount !== 0 || item.firstPhotoId !== null)) {
    throw new Error('the timeline shows photos after the upgrade')
  }
  const upload = await api('/api/v1/uploads', {
    method: 'POST',
    body: { size: 1000, language: 'en', entryId: firstEntry },
    cookie: upgradedCookie,
  })
  const { id: uploadId, status: uploadStatus } = upload.json as { id: string; status: string }
  if (uploadStatus !== 'receiving') throw new Error('a new upload did not start after the upgrade')
  await api(`/api/v1/uploads/${uploadId}`, { method: 'DELETE', cookie: upgradedCookie })
  const found = (
    await api('/api/v1/search', { method: 'POST', body: { q: 'zturo' }, cookie: upgradedCookie })
  ).json as { total: number; results: { snippet: string }[] }
  if (found.total !== 1 || !found.results[0]?.snippet.includes('<mark>ztűrő</mark>')) {
    throw new Error(`search after the upgrade did not find the old entry: ${JSON.stringify(found)}`)
  }
  const transcription = (await api('/api/v1/admin/transcription', { cookie: upgradedCookie }))
    .json as {
    activeEngine: string
    models: { id: string }[]
    providers: { id: string; configured: boolean }[]
  }
  if (
    transcription.activeEngine !== 'whisper-large-v3-turbo-int8' ||
    transcription.models.length < 2 ||
    transcription.providers.length < 2 ||
    transcription.providers.some((provider) => provider.configured)
  ) {
    throw new Error(`model settings after the upgrade are wrong: ${JSON.stringify(transcription)}`)
  }
  console.log(`ok: ${String(after.length)} entries intact and searchable after the upgrade`)
} catch (error) {
  console.error(error)
  saveLogs()
  process.exitCode = 1
} finally {
  cleanup()
}

import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..', '..')
const resultsDir = path.join(root, 'perf-results')
const compose = path.join(import.meta.dirname, 'compose.yaml')
const port = process.env['PERF_PORT'] ?? '3300'
const base = `http://localhost:${port}`
const image = process.env['PERF_IMAGE'] ?? 'nightjar-perf:local'
const account = { username: 'owner', password: 'correct horse battery' }
const longEntry = '11111111-1111-4111-8111-111111111111'
const longRecording = '22222222-2222-4222-8222-222222222222'

const docker = (args: string[], options: { input?: string | Buffer; binary?: boolean } = {}) => {
  const result = spawnSync('docker', args, {
    cwd: root,
    env: { ...process.env, PERF_IMAGE: image, PERF_PORT: port },
    input: options.input,
    maxBuffer: 512 * 1024 * 1024,
    encoding: options.binary ? 'buffer' : 'utf8',
  })
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed: ${String(result.stderr)}`)
  }
  return result.stdout as string & Buffer
}

const composeRun = (args: string[], options?: Parameters<typeof docker>[1]) =>
  docker(['compose', '-f', compose, ...args], options)

const psql = (sql: string) =>
  composeRun([
    'exec',
    '-T',
    'db',
    'psql',
    '-U',
    'nightjar',
    '-d',
    'nightjar',
    '-tA',
    '-c',
    sql,
  ]).trim()

async function until<T>(
  what: string,
  check: () => Promise<T | undefined> | T | undefined,
  seconds = 120,
) {
  const deadline = Date.now() + seconds * 1000
  for (;;) {
    try {
      const value = await check()
      if (value !== undefined) return value
    } catch {
      // not there yet
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

/** 15 minutes of Opus in webm written to a pipe, so it has no index and no duration, like MediaRecorder output. */
const longAudioArgs = [
  '-v',
  'error',
  '-nostdin',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=330:duration=900:sample_rate=48000',
  '-c:a',
  'libopus',
  '-b:a',
  '32k',
  '-f',
  'webm',
  'pipe:1',
]

async function api(route: string, init: RequestInit & { cookie?: string } = {}) {
  const { cookie, ...rest } = init
  return fetch(`${base}${route}`, {
    ...rest,
    headers: {
      origin: base,
      ...(cookie ? { cookie } : {}),
      ...(rest.headers as Record<string, string>),
    },
  })
}

async function main() {
  rmSync(resultsDir, { recursive: true, force: true })
  mkdirSync(resultsDir, { recursive: true })
  if (!process.env['PERF_IMAGE']) {
    console.log(`building ${image}`)
    docker(['build', '-f', 'docker/Dockerfile', '-t', image, '.'])
  }
  composeRun(['down', '-v', '--remove-orphans'])
  composeRun(['up', '-d', '--wait'])
  await until('the app to be ready', async () => ((await api('/readyz')).ok ? true : undefined))

  const logs = composeRun(['logs', 'nightjar'])
  const code = /"setupCode":"([A-Z0-9]{8})"/.exec(logs)?.[1]
  if (!code) throw new Error('no setup code in the log')
  const setup = await api('/api/v1/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      setupCode: code,
      ...account,
      name: 'Örs',
      uiLanguage: 'hu',
      timeZone: 'Europe/Budapest',
      transcriptionEnabled: false,
    }),
  })
  if (setup.status !== 201) throw new Error(`setup answered ${String(setup.status)}`)
  const setCookie = setup.headers.getSetCookie().find((line) => line.includes('session_token'))
  const [pair] = (setCookie ?? '').split(';')
  const [name, ...rest] = (pair ?? '').split('=')
  if (!name) throw new Error('no session cookie')
  const cookie = { name, value: rest.join('=') }
  const cookieHeader = `${cookie.name}=${cookie.value}`
  psql("update users set intro_seen_at = now() where username = 'owner'")

  console.log('seeding')
  composeRun(['exec', '-T', 'db', 'psql', '-U', 'nightjar', '-d', 'nightjar', '-q'], {
    input: readFileSync(path.join(import.meta.dirname, 'seed.sql')),
  })
  const userId = psql("select id from users where username = 'owner'")

  console.log('making the 15-minute recordings')
  const audio = composeRun(['exec', '-T', 'nightjar', 'ffmpeg', ...longAudioArgs], { binary: true })
  const folder = `/data/media/${userId}/recordings`
  composeRun(['exec', '-T', 'nightjar', 'mkdir', '-p', folder])
  composeRun(['exec', '-T', 'nightjar', 'sh', '-c', `cat > ${folder}/${longRecording}.webm`], {
    input: audio,
  })
  psql(
    `update recordings set seekable = false, size_bytes = ${String(audio.length)} where id = '${longRecording}'`,
  )

  // the same audio through the upload API, so the remux on save is measured too
  const created = await api('/api/v1/uploads', {
    method: 'POST',
    cookie: cookieHeader,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ size: audio.length, language: 'hu', entryDate: '2026-12-03' }),
  })
  const upload = (await created.json()) as { id: string; partSize: number; partCount: number }
  for (let part = 0; part < upload.partCount; part++) {
    const sent = await api(`/api/v1/uploads/${upload.id}/parts/${String(part)}`, {
      method: 'PUT',
      cookie: cookieHeader,
      headers: { 'content-type': 'application/octet-stream' },
      body: new Uint8Array(audio.subarray(part * upload.partSize, (part + 1) * upload.partSize)),
    })
    if (sent.status !== 204) throw new Error(`part answered ${String(sent.status)}`)
  }
  const completed = await api(`/api/v1/uploads/${upload.id}/complete`, {
    method: 'POST',
    cookie: cookieHeader,
  })
  if (completed.status !== 201) throw new Error(`complete answered ${String(completed.status)}`)
  const uploaded = (await completed.json()) as { id: string; entryId: string }
  // the transcript text of the uploaded copy comes from the seeded long entry, so both pages look alike
  psql(
    `insert into transcripts (user_id, recording_id, model, language, text, word_times) select user_id, '${uploaded.id}', model, language, text, word_times from transcripts where recording_id = '${longRecording}'`,
  )
  psql(`update recordings set status = 'done' where id = '${uploaded.id}'`)

  const failed = psql(
    "select entry_id || ' ' || id from recordings where status = 'failed' order by created_at desc limit 1",
  ).split(' ')
  if (!failed[0] || !failed[1]) throw new Error('the seed has no failed recording')

  console.log('restarting so the backfill runs')
  composeRun(['restart', 'nightjar'])
  await until('the app to be ready again', async () =>
    (await api('/readyz')).ok ? true : undefined,
  )
  await until(
    'the backfill',
    () =>
      psql(`select seekable from recordings where id = '${longRecording}'`) === 't'
        ? true
        : undefined,
    300,
  )

  writeFileSync(
    path.join(resultsDir, 'env.json'),
    JSON.stringify({
      base,
      cookie,
      longEntryId: longEntry,
      longRecordingId: longRecording,
      uploadedEntryId: uploaded.entryId,
      uploadedRecordingId: uploaded.id,
      failedEntryId: failed[0],
      failedRecordingId: failed[1],
    }),
  )

  const run = spawnSync(
    'npx',
    ['playwright', 'test', '--config', 'playwright.perf.config.ts', ...process.argv.slice(2)],
    {
      cwd: root,
      stdio: 'inherit',
      shell: true,
    },
  )
  printTable()
  return run.status ?? 1
}

function printTable() {
  try {
    const lines = readFileSync(path.join(resultsDir, 'results.jsonl'), 'utf8').trim().split('\n')
    console.log('\nperf results')
    for (const line of lines) {
      const r = JSON.parse(line) as {
        ac: string
        what: string
        value: number
        budget: number
        unit: string
        ok: boolean
      }
      console.log(
        `${r.ok ? 'ok    ' : 'MISSED'} ${r.ac.padEnd(6)} ${r.what.padEnd(52)} ${String(Math.round(r.value * 10) / 10).padStart(8)} ${r.unit} / ${String(Math.round(r.budget))}`,
      )
    }
  } catch {
    console.log('no perf results were written')
  }
}

let code: number
try {
  code = await main()
} finally {
  if (process.env['PERF_KEEP'] !== '1') {
    try {
      composeRun(['down', '-v', '--remove-orphans'])
    } catch {
      // the stack is already gone
    }
  }
}
process.exit(code)

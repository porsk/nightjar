import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildTestApp } from '../test/support/test-app.ts'

const longText = (word: string) => `${word} `.repeat(600)
const immutable = 'public, max-age=31536000, immutable'

const publicRoute = { config: { public: true } }

let app: Awaited<ReturnType<typeof buildTestApp>>['app']

beforeAll(async () => {
  const webDir = mkdtempSync(join(tmpdir(), 'nightjar-web-'))
  mkdirSync(join(webDir, 'assets'))
  writeFileSync(join(webDir, 'index.html'), `<h1>${longText('home')}</h1>`)
  writeFileSync(join(webDir, 'sw.js'), `/* ${longText('sw')} */`)
  writeFileSync(join(webDir, 'manifest.webmanifest'), JSON.stringify({ name: longText('n') }))
  writeFileSync(join(webDir, 'assets', 'index-abc123.js'), `/* ${longText('js')} */`)
  writeFileSync(join(webDir, 'assets', 'index-abc123.css'), `/* ${longText('css')} */`)
  writeFileSync(join(webDir, 'assets', 'font-abc123.woff2'), Buffer.alloc(4000, 7))
  const built = await buildTestApp({ webDir })
  app = built.app
  built.readiness.markMigrated()
  app.get('/api/v1/big', publicRoute, () => ({
    items: Array.from({ length: 200 }, (_, n) => `item ${String(n)}`),
  }))
  app.get('/api/v1/small', publicRoute, () => ({ ok: true }))
  app.get('/api/v1/audio', publicRoute, (request, reply) => {
    reply.header('content-type', 'audio/webm').header('accept-ranges', 'bytes')
    if (request.headers.range) {
      return reply
        .code(206)
        .header('content-range', 'bytes 0-1999/4000')
        .send(Buffer.alloc(2000, 1))
    }
    return reply.send(Buffer.alloc(4000, 1))
  })
  app.get('/api/v1/photo', publicRoute, (_request, reply) =>
    reply.header('content-type', 'image/webp').send(Buffer.alloc(4000, 2)),
  )
})

const get = (url: string, encoding: string | undefined, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'GET',
    url,
    headers: { ...(encoding === undefined ? {} : { 'accept-encoding': encoding }), ...headers },
  })

describe('023-performance: compression', () => {
  it.each([
    ['a JSON answer', '/api/v1/big'],
    ['index.html', '/index.html'],
    ['a JS file', '/assets/index-abc123.js'],
    ['a CSS file', '/assets/index-abc123.css'],
  ])(
    'AC-19: %s is sent with brotli, gzip or nothing, as the client accepts',
    async (_name, url) => {
      const plain = (await get(url, undefined)).rawPayload
      const br = await get(url, 'br, gzip')
      expect(br.headers['content-encoding']).toBe('br')
      expect(br.headers.vary).toContain('accept-encoding')
      expect(brotliDecompressSync(br.rawPayload).equals(plain)).toBe(true)
      expect(br.rawPayload.length).toBeLessThan(plain.length / 2)
      const gzip = await get(url, 'gzip')
      expect(gzip.headers['content-encoding']).toBe('gzip')
      expect(gunzipSync(gzip.rawPayload).equals(plain)).toBe(true)
      expect((await get(url, undefined)).headers['content-encoding']).toBeUndefined()
    },
  )

  it('AC-19: the manifest is compressed too', async () => {
    expect((await get('/manifest.webmanifest', 'br')).headers['content-encoding']).toBe('br')
  })

  it('AC-19: answers under 1 KB are left alone', async () => {
    expect((await get('/api/v1/small', 'br, gzip')).headers['content-encoding']).toBeUndefined()
  })

  it('AC-19: audio ranges, photos and fonts are never compressed', async () => {
    const range = await get('/api/v1/audio', 'br, gzip', { range: 'bytes=0-1999' })
    expect(range.statusCode).toBe(206)
    expect(range.headers['content-encoding']).toBeUndefined()
    expect(range.rawPayload.length).toBe(2000)
    expect((await get('/api/v1/audio', 'br, gzip')).headers['content-encoding']).toBeUndefined()
    expect((await get('/api/v1/photo', 'br, gzip')).headers['content-encoding']).toBeUndefined()
    expect(
      (await get('/assets/font-abc123.woff2', 'br, gzip')).headers['content-encoding'],
    ).toBeUndefined()
  })
})

describe('023-performance: caching of the web app', () => {
  it('AC-20: files under /assets/ are cached for a year and never revalidated', async () => {
    for (const url of [
      '/assets/index-abc123.js',
      '/assets/index-abc123.css',
      '/assets/font-abc123.woff2',
    ]) {
      expect((await get(url, undefined)).headers['cache-control']).toBe(immutable)
    }
  })

  it('AC-20: index.html, the SPA fallback, sw.js and the manifest are revalidated', async () => {
    for (const url of [
      '/index.html',
      '/',
      '/timeline',
      '/entries/abc',
      '/sw.js',
      '/manifest.webmanifest',
    ]) {
      const response = await get(url, undefined)
      expect(response.statusCode, url).toBe(200)
      expect(response.headers['cache-control'], url).toBe('no-cache')
    }
  })
})

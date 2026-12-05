import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

interface ManifestChunk {
  file: string
  src?: string
  isEntry?: boolean
  isDynamicEntry?: boolean
  imports?: string[]
  dynamicImports?: string[]
}

const webRoot = join(import.meta.dirname, '..')

describe('023-performance: the production build', () => {
  let outDir = ''
  let manifest: Record<string, ManifestChunk> = {}

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'nightjar-chunks-'))
    // not minified, so rolldown keeps a "region" comment with the path of every module in each chunk
    await build({
      root: webRoot,
      configFile: join(webRoot, 'vite.config.ts'),
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true, manifest: true, minify: false },
    })
    manifest = JSON.parse(
      readFileSync(join(outDir, '.vite', 'manifest.json'), 'utf8'),
    ) as typeof manifest
  }, 120_000)

  afterAll(() => {
    rmSync(outDir, { recursive: true, force: true })
  })

  const entry = () => Object.values(manifest).find((chunk) => chunk.isEntry)
  const byFile = (file: string) => Object.values(manifest).find((chunk) => chunk.file === file)

  /** Every chunk the page loads before any route is opened: the entry and its static imports. */
  const loadedAtStart = () => {
    const files = new Set<string>()
    const visit = (key: string) => {
      const chunk = manifest[key]
      if (!chunk || files.has(chunk.file)) return
      files.add(chunk.file)
      chunk.imports?.forEach(visit)
    }
    const start = Object.entries(manifest).find(([, chunk]) => chunk.isEntry)?.[0]
    if (start) visit(start)
    return files
  }

  const text = (file: string) => readFileSync(join(outDir, file), 'utf8')

  it.each(['settings', 'upload', 'recorder', 'writer', 'setup', 'entry'])(
    'AC-25: the %s route is its own chunk that Ma does not load',
    (name) => {
      const chunk = manifest[`src/routes/${name}.tsx`]
      expect(chunk?.isDynamicEntry, `${name} is a dynamic entry`).toBe(true)
      expect(loadedAtStart().has(chunk?.file ?? '')).toBe(false)
    },
  )

  it('AC-25: the main routes stay in what Ma loads', () => {
    const start = [...loadedAtStart()].map(text).join('\n')
    for (const name of ['home', 'timeline', 'search', 'login']) {
      expect(start, name).toContain(`src/routes/${name}.tsx`)
    }
  })

  it('AC-25: one vendor chunk holds React, React Router, TanStack Query and i18next', () => {
    const vendor = [...loadedAtStart()].find((file) => /vendor/.test(file))
    expect(vendor).toBeDefined()
    const code = text(vendor ?? '')
    for (const name of [
      'react-dom',
      'react-router',
      '@tanstack/query-core',
      'i18next',
      'react-i18next',
    ]) {
      expect(code, name).toContain(`node_modules/${name}/`)
    }
    const others = [...loadedAtStart()]
      .filter((file) => file !== vendor)
      .map(text)
      .join('\n')
    for (const name of ['react-dom', 'react-router', '@tanstack/query-core', 'i18next']) {
      expect(others, name).not.toContain(`node_modules/${name}/`)
    }
  })

  it('AC-25: the hu and en catalogues are separate chunks that Ma does not load together', () => {
    const catalogues = Object.entries(manifest).filter(([key]) =>
      /^src\/i18n\/(hu|en)\.ts$/.test(key),
    )
    expect(catalogues.map(([key]) => key).sort()).toEqual(['src/i18n/en.ts', 'src/i18n/hu.ts'])
    for (const [, chunk] of catalogues) {
      expect(chunk.isDynamicEntry).toBe(true)
      expect(loadedAtStart().has(chunk.file)).toBe(false)
    }
    expect(byFile(entry()?.file ?? '')).toBeDefined()
  })
})

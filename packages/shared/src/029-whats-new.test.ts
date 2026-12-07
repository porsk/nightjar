import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  missingNotes,
  releaseNotes,
  unseenNotes,
  type NoteIcon,
  type ReleaseNote,
} from './release-notes.ts'
import { appVersion, compareVersions, versionPattern } from './version.ts'

const root = join(import.meta.dirname, '../../..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

const noteIcons: NoteIcon[] = [
  'smile',
  'sun',
  'dl',
  'key',
  'users',
  'user',
  'book',
  'star',
  'filter',
  'move',
  'photo',
  'hl',
  'upload',
  'chart',
  'cal',
  'hist',
  'bulb',
  'pen',
  'spark',
]

const entry = (
  version: string,
  items: ReleaseNote['items'] = [{ id: 'a', icon: 'spark', hu: 'a', en: 'a' }],
) => ({ version, date: '2026-01-01', items }) satisfies ReleaseNote

const adminOnly = { id: 'only-admins', icon: 'users', admins: true, hu: 'a', en: 'a' } as const
const fixture: ReleaseNote[] = [
  entry('0.8.0'),
  entry('0.7.0', [
    { id: 'a', icon: 'spark', hu: 'a', en: 'a' },
    { id: 'b', icon: 'users', admins: true, hu: 'b', en: 'b' },
  ]),
  entry('0.6.0', [
    { id: 'a', icon: 'spark', hu: 'a', en: 'a' },
    { id: 'new-user-language', icon: 'user', admins: true, hu: 'b', en: 'b' },
  ]),
  entry('0.5.0'),
]

const versionsOf = (notes: ReleaseNote[]) => notes.map((note) => note.version)

describe('029-whats-new: release notes and versions', () => {
  it('AC-3: the notes follow the rules', () => {
    const versions = versionsOf(releaseNotes)
    expect(versions.every((version) => versionPattern.test(version))).toBe(true)
    expect(new Set(versions).size).toBe(versions.length)
    expect(versions).toEqual([...versions].sort((a, b) => compareVersions(b, a)))
    for (const note of releaseNotes) {
      expect(note.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(note.items.length).toBeGreaterThanOrEqual(3)
      expect(note.items.length).toBeLessThanOrEqual(5)
      const ids = note.items.map((item) => item.id)
      expect(new Set(ids).size).toBe(ids.length)
      for (const item of note.items) {
        expect(item.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
        expect(noteIcons).toContain(item.icon)
        for (const text of [item.hu, item.en]) {
          expect(text.trim()).not.toBe('')
          expect(text.match(/\*\*/g)?.length ?? 0).toBeLessThanOrEqual(2)
          expect(text.match(/\*\*[^*]+\*\*/g)?.length ?? 0).toBeLessThanOrEqual(1)
        }
      }
    }
  })

  it('AC-3: entries 0.8.0, 0.7.0, 0.6.0 and 0.5.0 exist with their lines', () => {
    const idsOf = (version: string) =>
      releaseNotes.find((note) => note.version === version)?.items.map((item) => item.id)
    expect(idsOf('0.8.0')).toEqual([
      'calendar',
      'look-backs',
      'daily-question',
      'own-questions',
      'about',
    ])
    expect(idsOf('0.7.0')).toEqual([
      'photos',
      'word-highlight',
      'long-uploads',
      'stats',
      'user-stats',
    ])
    expect(idsOf('0.6.0')).toEqual([
      'journals',
      'move',
      'favourites',
      'filters',
      'new-user-language',
    ])
    expect(idsOf('0.5.0')).toEqual(['mood', 'appearance', 'download', 'password', 'users'])
    expect(releaseNotes.find((note) => note.version === '0.7.0')?.date).toBe('2026-12-04')
  })

  it('AC-3: the lines are the ones written in the spec', () => {
    const spec = read('docs/specs/029-whats-new.md')
    const specLines = new Map<string, ReleaseNote['items']>()
    let version = ''
    for (const line of spec.split(/\r?\n/)) {
      const heading = /^\*\*(\d+\.\d+\.\d+)\*\*/.exec(line)
      if (heading) {
        version = heading[1] ?? ''
        specLines.set(version, [])
        continue
      }
      const row = /^\| `([a-z0-9-]+)`( \[admin\])? \| (\w+) \| (.+) \| (.+) \|$/.exec(line)
      if (!row || !version) continue
      const [, id = '', admin, icon = '', hu = '', en = ''] = row
      specLines.get(version)?.push({
        id,
        icon: icon as NoteIcon,
        ...(admin ? { admins: true as const } : {}),
        hu,
        en,
      })
    }
    expect([...specLines.keys()]).toEqual(['0.8.0', '0.7.0', '0.6.0', '0.5.0'])
    for (const [specVersion, items] of specLines) {
      expect(releaseNotes.find((note) => note.version === specVersion)?.items).toEqual(items)
    }
  })

  it('AC-3: missingNotes is false for the running version and true for a minor or major without an entry', () => {
    expect(missingNotes(releaseNotes, appVersion)).toBe(false)
    expect(missingNotes(fixture, '0.9.0')).toBe(true)
    expect(missingNotes(fixture, '1.0.0')).toBe(true)
    expect(missingNotes(fixture, '0.9.1')).toBe(false)
    expect(missingNotes(fixture, '0.8.0')).toBe(false)
  })

  it('AC-4: appVersion is the package version, marked for release-please and listed in its config', () => {
    const packageJson = JSON.parse(read('package.json')) as { version: string }
    expect(appVersion).toBe(packageJson.version)
    expect(read('packages/shared/src/version.ts')).toMatch(
      /^export const appVersion = '[^']+' \/\/ x-release-please-version$/m,
    )
    const config = JSON.parse(read('release-please-config.json')) as {
      packages: Record<string, { 'extra-files'?: string[] }>
    }
    expect(config.packages['.']?.['extra-files']).toContain('packages/shared/src/version.ts')
  })

  it('AC-5: unseenNotes picks the entries between the seen and the running version', () => {
    expect(versionsOf(unseenNotes(fixture, '0.7.0', '0.8.0', false))).toEqual(['0.8.0'])
    expect(versionsOf(unseenNotes(fixture, '0.7.0', '0.7.4', false))).toEqual([])
    expect(versionsOf(unseenNotes(fixture, '0.8.0', '0.8.1', false))).toEqual([])
    expect(versionsOf(unseenNotes(fixture, '0.9.0', '0.8.0', false))).toEqual([])
    const withPatch = [entry('0.8.1'), ...fixture]
    expect(versionsOf(unseenNotes(withPatch, '0.8.0', '0.8.1', false))).toEqual(['0.8.1'])
    expect(versionsOf(unseenNotes(withPatch, '0.8.0', '0.8.0', false))).toEqual([])
  })

  it('AC-5: skipped versions come newest first and admin lines only for admins', () => {
    const basic = unseenNotes(fixture, '0.5.0', '0.8.0', false)
    expect(versionsOf(basic)).toEqual(['0.8.0', '0.7.0', '0.6.0'])
    expect(basic[2]?.items.map((item) => item.id)).toEqual(['a'])
    const admin = unseenNotes(fixture, '0.5.0', '0.8.0', true)
    expect(admin[1]?.items.map((item) => item.id)).toEqual(['a', 'b'])
    expect(admin[2]?.items.map((item) => item.id)).toEqual(['a', 'new-user-language'])
  })

  it('AC-5: an entry with only admin lines is dropped for a basic user', () => {
    const notes = [entry('0.8.0', [adminOnly]), entry('0.7.0')]
    expect(versionsOf(unseenNotes(notes, '0.6.0', '0.8.0', false))).toEqual(['0.7.0'])
    expect(versionsOf(unseenNotes(notes, '0.6.0', '0.8.0', true))).toEqual(['0.8.0', '0.7.0'])
  })

  it('AC-5: it does not change the notes it was given', () => {
    const before = JSON.stringify(fixture)
    unseenNotes(fixture, '0.5.0', '0.8.0', false)
    expect(JSON.stringify(fixture)).toBe(before)
  })

  it('AC-5: compareVersions compares numbers, not text', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '0.99.9')).toBeGreaterThan(0)
    expect(compareVersions('0.8.0', '0.8.1')).toBeLessThan(0)
    expect(compareVersions('0.8.0', '0.8.0')).toBe(0)
  })
})

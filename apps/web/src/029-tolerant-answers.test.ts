import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import * as shared from '@nightjar/shared'
import * as calendar from '@nightjar/shared/calendar'
import * as journals from '@nightjar/shared/journals'
import * as lookbacks from '@nightjar/shared/lookbacks'
import * as photos from '@nightjar/shared/photos'
import * as prompts from '@nightjar/shared/prompts'
import * as recordings from '@nightjar/shared/recordings'
import * as search from '@nightjar/shared/search'
import * as stats from '@nightjar/shared/stats'
import { describe, expect, it } from 'vitest'

interface Schema {
  _zod: { def: { type: string } }
  safeParse(value: unknown): { success: boolean; data?: unknown }
}

const exported: Record<string, unknown> = {
  ...shared,
  ...calendar,
  ...journals,
  ...lookbacks,
  ...photos,
  ...prompts,
  ...recordings,
  ...search,
  ...stats,
}

const sourceFiles = readdirSync(import.meta.dirname).filter(
  (name) => /\.tsx?$/.test(name) && !/\.test\./.test(name),
)

/** Every schema the app hands to `parse(...)`, plus the live events and error answers it checks. */
function answerSchemaNames(): string[] {
  const names = new Set(['liveEventSchema', 'errorResponseSchema'])
  for (const file of sourceFiles) {
    const source = readFileSync(join(import.meta.dirname, file), 'utf8')
    for (const match of source.matchAll(/\bparse\(\s*(\w+Schema)\b/g)) names.add(match[1] ?? '')
  }
  return [...names].sort()
}

function isSchema(value: unknown): value is Schema {
  return typeof value === 'object' && value !== null && '_zod' in value
}

function strictObjectsIn(value: unknown, path: string, seen = new Set<unknown>()): string[] {
  if (seen.has(value)) return []
  seen.add(value)
  if (isSchema(value)) {
    const def = value._zod.def as unknown as Record<string, unknown>
    const catchall = def['catchall']
    const own = isSchema(catchall) && catchall._zod.def.type === 'never' ? [path] : []
    return [...own, ...strictObjectsIn(def, path, seen)]
  }
  if (Array.isArray(value)) return value.flatMap((item) => strictObjectsIn(item, path, seen))
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap((item) => strictObjectsIn(item, path, seen))
  }
  return []
}

const adminUser = {
  id: '1',
  name: 'A',
  username: 'a',
  isAdmin: false,
  createdAt: 'x',
  lastSignInAt: null,
}
const journal = {
  id: '1',
  name: 'J',
  emoji: null,
  isDefault: true,
  entryCount: 0,
  recordingCount: 0,
  photoCount: 0,
  createdAt: 'x',
}
const prompt = { id: '1', text: 'Q', createdAt: 'x' }
const userStats = {
  memberSince: 'x',
  lastSignInAt: null,
  journals: 1,
  entries: 2,
  voiceEntries: 1,
  writtenEntries: 1,
  recordings: 1,
  recordingMs: 10,
  wordsWritten: 3,
  wordsSpoken: 4,
}

const fixtures: { name: string; schema: Schema; answer: object; required: string }[] = [
  {
    name: 'adminUser',
    schema: shared.adminUserSchema,
    answer: adminUser,
    required: 'lastSignInAt',
  },
  {
    name: 'adminUsersResponse',
    schema: shared.adminUsersResponseSchema,
    answer: { users: [adminUser] },
    required: 'users',
  },
  {
    name: 'journalsResponse',
    schema: journals.journalsResponseSchema,
    answer: { journals: [journal], total: 1 },
    required: 'total',
  },
  { name: 'journal', schema: journals.journalSchema, answer: journal, required: 'photoCount' },
  {
    name: 'ownPromptsResponse',
    schema: prompts.ownPromptsResponseSchema,
    answer: { prompts: [prompt] },
    required: 'prompts',
  },
  {
    name: 'dailyPrompt',
    schema: prompts.dailyPromptSchema,
    answer: { text: null },
    required: 'text',
  },
  { name: 'userStats', schema: stats.userStatsSchema, answer: userStats, required: 'wordsSpoken' },
  {
    name: 'calendarYear',
    schema: calendar.calendarYearSchema,
    answer: { year: 2026, months: Array.from({ length: 12 }, () => 0) },
    required: 'year',
  },
  {
    name: 'calendarMonth',
    schema: calendar.calendarMonthSchema,
    answer: {
      month: '2026-12',
      days: [{ date: '2026-12-01', entries: 1, mood: null }],
      entries: 1,
      activeDays: 1,
      words: 3,
      moods: [0, 0, 0, 0, 0],
      longestRun: { days: 1, start: '2026-12-01' },
      hasEntries: true,
    },
    required: 'hasEntries',
  },
]

function withExtras(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withExtras)
  if (typeof value === 'object' && value !== null) {
    const copy: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) copy[key] = withExtras(item)
    return { ...copy, addedByALaterServer: 1 }
  }
  return value
}

describe('029-whats-new: answers the app parses', () => {
  it('AC-19: no schema the app parses answers with is strict, at any depth', () => {
    const names = answerSchemaNames()
    expect(names.length).toBeGreaterThan(20)
    for (const name of names) {
      const schema = exported[name]
      expect(isSchema(schema), `${name} is exported by a shared module`).toBe(true)
      expect(strictObjectsIn(schema, name), `${name} must not be strict`).toEqual([])
    }
  })

  it.each(fixtures)(
    'AC-19: $name ignores unknown fields, top level and nested, and still needs its own',
    ({ schema, answer, required }) => {
      expect(schema.safeParse(answer).success).toBe(true)
      const parsed = schema.safeParse(withExtras(answer))
      expect(parsed.success).toBe(true)
      expect(parsed.data).toEqual(answer)
      const without = Object.fromEntries(Object.entries(answer).filter(([key]) => key !== required))
      expect(schema.safeParse(without).success).toBe(false)
    },
  )
})

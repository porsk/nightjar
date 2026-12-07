import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createEntrySchema, settingsPatchSchema, updateEntrySchema } from './index.ts'
import { promptLibrary, promptMaxLength, promptTextSchema, promptThemes } from './prompts.ts'
import { createUploadSchema } from './recordings.ts'

const researchDoc = readFileSync(
  join(import.meta.dirname, '../../../docs/research/0.8-prompt-library.md'),
  'utf8',
)

/** The numbered lines under one language heading of the research doc, grouped by its themes. */
const questionsIn = (heading: string) => {
  const section = researchDoc.split(/^## /m).find((part) => part.startsWith(heading)) ?? ''
  return section
    .split(/^### /m)
    .slice(1)
    .map((part) => [...part.matchAll(/^\d+\. (.+)$/gm)].map((match) => match[1]))
}

const entryId = '5f1d2c1e-3b2a-4c9d-8e7f-0a1b2c3d4e5f'

describe('028-prompts: the library and the shared schemas', () => {
  it.each([
    ['hu', 'Magyar'],
    ['en', 'English'],
  ] as const)(
    'AC-1: the %s library has 30 questions in five themes, as in the research doc',
    (language, heading) => {
      const themes = promptLibrary[language]
      expect(themes.map((theme) => theme.theme)).toEqual([...promptThemes])
      const items = themes.flatMap((theme) => theme.items)
      expect(items).toHaveLength(30)
      expect(items.map((item) => item.id)).toEqual(
        Array.from(
          { length: 30 },
          (_, index) => `${language}-${String(index + 1).padStart(2, '0')}`,
        ),
      )
      for (const item of items) expect(item.text.length).toBeLessThanOrEqual(80)
      expect(themes.map((theme) => theme.items.map((item) => item.text))).toEqual(
        questionsIn(heading),
      )
    },
  )

  it('AC-1: the ids are unique across both languages', () => {
    const ids = Object.values(promptLibrary).flatMap((themes) =>
      themes.flatMap((theme) => theme.items.map((item) => item.id)),
    )
    expect(new Set(ids).size).toBe(60)
  })

  it('AC-7: an entry takes a trimmed question of 1 to 200 characters and only a null on update', () => {
    expect(createEntrySchema.parse({ promptText: '  Mi lepett meg ma?  ' }).promptText).toBe(
      'Mi lepett meg ma?',
    )
    expect(createEntrySchema.safeParse({ promptText: 'x'.repeat(promptMaxLength) }).success).toBe(
      true,
    )
    for (const promptText of ['', '   ', 'x'.repeat(promptMaxLength + 1), null, 5]) {
      expect(createEntrySchema.safeParse({ promptText }).success, String(promptText)).toBe(false)
    }
    expect(updateEntrySchema.safeParse({ promptText: null }).success).toBe(true)
    expect(updateEntrySchema.safeParse({ bodyMd: 'x' }).success).toBe(true)
    expect(updateEntrySchema.safeParse({ promptText: 'a question' }).success).toBe(false)
  })

  it('AC-8: an upload takes a question with a date and never with an entry', () => {
    const ok = {
      size: 10,
      language: 'hu',
      entryDate: '2026-11-26',
      promptText: 'Mi lepett meg ma?',
    }
    expect(createUploadSchema.safeParse(ok).success).toBe(true)
    expect(createUploadSchema.safeParse({ ...ok, promptText: '' }).success).toBe(false)
    expect(
      createUploadSchema.safeParse({
        size: 10,
        language: 'hu',
        entryId,
        promptText: 'Mi lepett meg ma?',
      }).success,
    ).toBe(false)
    expect(createUploadSchema.safeParse({ size: 10, language: 'hu', entryId }).success).toBe(true)
  })

  it('AC-9: a question is trimmed, at least one and at most 200 characters', () => {
    expect(promptTextSchema.parse(`  ${'x'.repeat(200)}  `)).toHaveLength(200)
    expect(promptTextSchema.safeParse('x'.repeat(201)).success).toBe(false)
    expect(promptTextSchema.safeParse('  ').success).toBe(false)
    expect(promptTextSchema.safeParse('').success).toBe(false)
  })

  it('AC-10: the settings take the switch and one of the two sources', () => {
    expect(settingsPatchSchema.safeParse({ dailyPrompt: false, promptSource: 'own' }).success).toBe(
      true,
    )
    expect(settingsPatchSchema.safeParse({ promptSource: 'mine' }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ dailyPrompt: 'yes' }).success).toBe(false)
  })
})

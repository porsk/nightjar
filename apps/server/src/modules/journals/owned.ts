import type { Language } from '@nightjar/shared'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Database } from '../../database.ts'
import { journals } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'

type Reader = Pick<Database['db'], 'select'>
type Writer = Pick<Database['db'], 'insert'>

const idSchema = z.uuid()

export const journalNotFound = () => new AppError(404, 'journal_not_found')

/** The user's own journal, or a 404 for someone else's or a made-up id. */
export async function ownedJournal(db: Reader, userId: string, id: string) {
  if (!idSchema.safeParse(id).success) throw journalNotFound()
  const [row] = await db
    .select()
    .from(journals)
    .where(and(eq(journals.id, id), eq(journals.userId, userId)))
  if (!row) throw journalNotFound()
  return row
}

export async function defaultJournalId(db: Reader, userId: string) {
  const [row] = await db
    .select({ id: journals.id })
    .from(journals)
    .where(and(eq(journals.userId, userId), eq(journals.isDefault, true)))
  if (!row) throw new Error('user has no default journal')
  return row.id
}

const defaultNames: Record<Language, string> = { hu: 'Napló', en: 'Journal' }

/** Every user has one. It is made in the transaction that makes the user. */
export async function createDefaultJournal(db: Writer, userId: string, language: Language) {
  await db.insert(journals).values({ userId, name: defaultNames[language], isDefault: true })
}

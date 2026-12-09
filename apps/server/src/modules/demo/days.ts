import { todayIn } from '@nightjar/shared'
import { asc, eq, sql } from 'drizzle-orm'
import type { Database } from '../../database.ts'
import { demoDays, users } from '../../db/schema.ts'

type Reader = Pick<Database['db'], 'select'>
type Writer = Pick<Database['db'], 'insert'>

/** The demo's "today": the calendar day in the time zone of the oldest admin, so the owner's Ma matches the numbers. */
export async function demoDayFor(db: Reader, now: Date): Promise<string> {
  const [admin] = await db
    .select({ timeZone: users.timeZone })
    .from(users)
    .where(eq(users.isAdmin, true))
    .orderBy(asc(users.createdAt), asc(users.id))
    .limit(1)
  return todayIn(admin?.timeZone ?? 'UTC', now)
}

export interface DayCounts {
  guests?: number
  guestsHu?: number
  guestsEn?: number
  blocked?: number
  recordings?: number
  textEntries?: number
  photos?: number
  transcribedMs?: number
}

const counterColumns = {
  guests: demoDays.guests,
  guestsHu: demoDays.guestsHu,
  guestsEn: demoDays.guestsEn,
  blocked: demoDays.blocked,
  recordings: demoDays.recordings,
  textEntries: demoDays.textEntries,
  photos: demoDays.photos,
  transcribedMs: demoDays.transcribedMs,
} as const

/** Adds to a day's counters, making the day's row when it is the first event of the day. */
export async function addToDay(db: Writer, day: string, counts: DayCounts) {
  const added = Object.entries(counts).filter(([, amount]) => amount !== undefined && amount !== 0)
  if (added.length === 0) return
  const names = added.map(([name]) => name as keyof typeof counterColumns)
  const amountOf = (name: keyof typeof counterColumns) => counts[name] ?? 0
  await db
    .insert(demoDays)
    .values({ day, ...Object.fromEntries(names.map((name) => [name, amountOf(name)])) })
    .onConflictDoUpdate({
      target: demoDays.day,
      set: Object.fromEntries(
        names.map((name) => [name, sql`${counterColumns[name]} + ${amountOf(name)}`]),
      ),
    })
}

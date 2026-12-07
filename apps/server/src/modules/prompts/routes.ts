import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { entryDateSchema, todayIn } from '@nightjar/shared'
import {
  dailyPromptSchema,
  ownPromptSchema,
  ownPromptsResponseSchema,
  promptDaySchema,
  promptLibrary,
  savePromptSchema,
  type DailyPrompt,
} from '@nightjar/shared/prompts'
import { and, asc, eq, isNotNull, isNull, lte, or } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../database.ts'
import { entries, prompts, users } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Logger } from '../../logger.ts'
import { nextPromptRef } from './pick.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>
type PromptRow = typeof prompts.$inferSelect

const promptsPath = '/api/v1/prompts'
const idSchema = z.uuid()
const ownPrefix = 'own:'

const isUniqueViolation = (error: unknown) => {
  const failure = error as { code?: unknown; cause?: { code?: unknown } }
  return failure.code === '23505' || failure.cause?.code === '23505'
}

const toOwnPrompt = (row: PromptRow) =>
  ownPromptSchema.parse({ id: row.id, text: row.text, createdAt: row.createdAt.toISOString() })

const builtInTexts = new Map(
  Object.values(promptLibrary).flatMap((themes) =>
    themes.flatMap((theme) => theme.items.map((item) => [item.id, item.text] as const)),
  ),
)

interface QuestionState {
  answered: boolean
  pool: string[]
  textOf: (ref: string) => string | null
  /** Today's ref, picking one first when the day has none or its question is gone (deleted, other language). */
  todaysRef: () => Promise<string>
  setPick: (ref: string) => Promise<string>
}

export function registerPromptRoutes(
  app: App,
  { database, now }: { database: Database; now: () => Date },
) {
  const { db } = database

  const me = (request: FastifyRequest) => {
    if (!request.me) throw new AppError(401, 'unauthorized')
    return request.me
  }

  /** A day that is a real date and not after today in the user's time zone. */
  const checkedDay = (value: unknown, timeZone: string) => {
    const parsed = entryDateSchema.safeParse(value)
    if (!parsed.success || parsed.data > todayIn(timeZone, now())) {
      throw new AppError(400, 'invalid_request')
    }
    return parsed.data
  }

  const ownedPrompt = async (userId: string, params: unknown) => {
    const id = idSchema.safeParse((params as { id?: unknown }).id)
    if (!id.success) throw new AppError(404, 'prompt_not_found')
    const [row] = await db
      .select()
      .from(prompts)
      .where(and(eq(prompts.id, id.data), eq(prompts.userId, userId)))
    if (!row) throw new AppError(404, 'prompt_not_found')
    return row
  }

  /**
   * Runs `work` with the user's row locked, so two tabs reading a new day pick only once. The answer is
   * `text: null` without calling `work` when the switch is off or the day is dismissed or older than the stored one.
   */
  const withQuestionState = (
    userId: string,
    day: string,
    work: (state: QuestionState) => Promise<DailyPrompt>,
  ): Promise<DailyPrompt> =>
    db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update')
      if (!user) throw new AppError(401, 'unauthorized')
      const stale = user.promptDate !== null && day < user.promptDate
      const dismissed = user.promptDate === day && user.promptDismissed
      if (!user.dailyPrompt || stale || dismissed) return { text: null }

      const own = await tx
        .select({ id: prompts.id, text: prompts.text })
        .from(prompts)
        .where(eq(prompts.userId, userId))
      const ownTexts = new Map(own.map((row) => [`${ownPrefix}${row.id}`, row.text]))
      const builtIn = promptLibrary[user.uiLanguage].flatMap((theme) =>
        theme.items.map((item) => item.id),
      )
      const everything = [...ownTexts.keys(), ...builtIn]
      const pool = user.promptSource === 'own' && own.length > 0 ? [...ownTexts.keys()] : everything

      const setPick = async (ref: string) => {
        await tx
          .update(users)
          .set({ promptDate: day, promptRef: ref, promptDismissed: false })
          .where(eq(users.id, userId))
        return ref
      }
      const todaysRef = async () => {
        const kept = user.promptDate === day && user.promptRef !== null ? user.promptRef : null
        if (kept !== null && everything.includes(kept)) return kept
        return setPick(nextPromptRef(userId, pool, user.promptRef))
      }
      const [answered] = await tx
        .select({ id: entries.id })
        .from(entries)
        .where(
          and(
            eq(entries.userId, userId),
            eq(entries.entryDate, day),
            isNotNull(entries.promptText),
          ),
        )
        .limit(1)
      return work({
        answered: answered !== undefined,
        pool,
        textOf: (ref) => ownTexts.get(ref) ?? builtInTexts.get(ref) ?? null,
        todaysRef,
        setPick,
      })
    })

  app.get('/api/v1/me/prompt', async (request) => {
    const user = me(request)
    const day = checkedDay((request.query as { date?: unknown }).date, user.timeZone)
    const result = await withQuestionState(user.id, day, async (state) => {
      const ref = await state.todaysRef()
      return { text: state.answered ? null : state.textOf(ref) }
    })
    return dailyPromptSchema.parse(result)
  })

  app.post('/api/v1/me/prompt/next', async (request) => {
    const user = me(request)
    const parsed = promptDaySchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const day = checkedDay(parsed.data.date, user.timeZone)
    const result = await withQuestionState(user.id, day, async (state) => {
      if (state.answered) return { text: null }
      const next = await state.setPick(nextPromptRef(user.id, state.pool, await state.todaysRef()))
      return { text: state.textOf(next) }
    })
    return dailyPromptSchema.parse(result)
  })

  app.post('/api/v1/me/prompt/dismiss', async (request, reply) => {
    const user = me(request)
    const parsed = promptDaySchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const day = checkedDay(parsed.data.date, user.timeZone)
    await db
      .update(users)
      .set({ promptDate: day, promptDismissed: true })
      .where(and(eq(users.id, user.id), or(isNull(users.promptDate), lte(users.promptDate, day))))
    return reply.code(204).send()
  })

  app.get(promptsPath, async (request) => {
    const user = me(request)
    const rows = await db
      .select()
      .from(prompts)
      .where(eq(prompts.userId, user.id))
      .orderBy(asc(prompts.createdAt), asc(prompts.id))
    return ownPromptsResponseSchema.parse({ prompts: rows.map(toOwnPrompt) })
  })

  app.post(promptsPath, async (request, reply) => {
    const user = me(request)
    const parsed = savePromptSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    try {
      const [row] = await db
        .insert(prompts)
        .values({ userId: user.id, text: parsed.data.text })
        .returning()
      if (!row) throw new Error('prompt was not created')
      return await reply.code(201).send(toOwnPrompt(row))
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError(409, 'prompt_taken')
      throw error
    }
  })

  app.patch(`${promptsPath}/:id`, async (request) => {
    const user = me(request)
    const row = await ownedPrompt(user.id, request.params)
    const parsed = savePromptSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    try {
      const [updated] = await db
        .update(prompts)
        .set({ text: parsed.data.text, updatedAt: new Date() })
        .where(and(eq(prompts.id, row.id), eq(prompts.userId, user.id)))
        .returning()
      if (!updated) throw new AppError(404, 'prompt_not_found')
      return toOwnPrompt(updated)
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError(409, 'prompt_taken')
      throw error
    }
  })

  app.delete(`${promptsPath}/:id`, async (request, reply) => {
    const user = me(request)
    const row = await ownedPrompt(user.id, request.params)
    await db.delete(prompts).where(and(eq(prompts.id, row.id), eq(prompts.userId, user.id)))
    return reply.code(204).send()
  })
}

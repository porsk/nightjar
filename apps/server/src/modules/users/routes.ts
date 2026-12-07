import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import {
  adminUserSchema,
  adminUsersResponseSchema,
  confirmsUsername,
  createUserSchema,
  deleteUserSchema,
  updateUserSchema,
  type AdminUser,
} from '@nightjar/shared'
import { and, asc, count, eq, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../database.ts'
import { accounts, sessions, users } from '../../db/schema.ts'
import { AppError } from '../../errors.ts'
import type { Events } from '../../events.ts'
import type { Logger } from '../../logger.ts'
import type { Storage } from '../../storage.ts'
import { createDefaultJournal } from '../journals/owned.ts'
import { hashPassword } from '../auth/password.ts'

type App = FastifyInstance<Server, IncomingMessage, ServerResponse, Logger>

const usersPath = '/api/v1/admin/users'
const idSchema = z.uuid()

type UserRow = typeof users.$inferSelect

const toAdminUser = (row: UserRow): AdminUser =>
  adminUserSchema.parse({
    id: row.id,
    name: row.name,
    username: row.username,
    isAdmin: row.isAdmin,
    createdAt: row.createdAt.toISOString(),
    lastSignInAt: row.lastSignInAt?.toISOString() ?? null,
  })

const isUniqueViolation = (error: unknown) => {
  const failure = error as { code?: unknown; cause?: { code?: unknown } }
  return failure.code === '23505' || failure.cause?.code === '23505'
}

export const usersLockKey = 7_281_979

export const userMediaKey = (userId: string) => `media/${userId}`

export function registerUserRoutes(
  app: App,
  {
    database,
    storage,
    events,
    queueCloudCleanup,
    appVersion,
  }: {
    database: Database
    storage: Pick<Storage, 'removeFolder'>
    events: Pick<Events, 'publishToUser'>
    queueCloudCleanup?: (() => Promise<void>) | undefined
    appVersion: string
  },
) {
  const { db } = database

  /** One bucket per address for all three write routes. */
  const writeLimit = app.createRateLimit({ max: 30, timeWindow: '1 minute' })
  const limitWrites = async (request: FastifyRequest) => {
    const result = await writeLimit(request)
    if (!result.isAllowed && result.isExceeded) throw new AppError(429, 'too_many_attempts')
  }

  const admin = (request: FastifyRequest) => {
    if (!request.me) throw new AppError(401, 'unauthorized')
    if (!request.me.isAdmin) throw new AppError(403, 'forbidden')
    return request.me
  }

  const targetId = (request: FastifyRequest) => {
    const parsed = idSchema.safeParse((request.params as { id?: unknown }).id)
    if (!parsed.success) throw new AppError(404, 'user_not_found')
    return parsed.data
  }

  const lockAndCountAdmins = async (
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
    callerId: string,
  ) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${usersLockKey})`)
    const [still] = await tx
      .select({ isAdmin: users.isAdmin })
      .from(users)
      .where(eq(users.id, callerId))
    const [row] = await tx.select({ total: count() }).from(users).where(eq(users.isAdmin, true))
    return { admins: row?.total ?? 0, callerIsAdmin: still?.isAdmin === true }
  }

  app.get(usersPath, async (request) => {
    admin(request)
    const rows = await db.select().from(users).orderBy(asc(users.createdAt), asc(users.id))
    return adminUsersResponseSchema.parse({ users: rows.map(toAdminUser) })
  })

  app.post(usersPath, async (request, reply) => {
    const caller = admin(request)
    await limitWrites(request)
    const parsed = createUserSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const input = parsed.data
    const password = await hashPassword(input.password)
    try {
      const created = await db.transaction(async (tx) => {
        const [taken] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.username, input.username))
        if (taken) throw new AppError(409, 'username_taken')
        const [row] = await tx
          .insert(users)
          .values({
            username: input.username,
            name: input.name,
            isAdmin: input.isAdmin,
            uiLanguage: input.uiLanguage ?? caller.uiLanguage,
            entryLanguage: 'en',
            timeZone: caller.timeZone,
            theme: 'system',
            createdByAdmin: true,
            lastSeenVersion: appVersion,
          })
          .returning()
        if (!row) throw new Error('user was not created')
        await tx
          .insert(accounts)
          .values({ userId: row.id, accountId: row.id, providerId: 'credential', password })
        await createDefaultJournal(tx, row.id, row.uiLanguage)
        return row
      })
      return await reply.code(201).send(toAdminUser(created))
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError(409, 'username_taken')
      throw error
    }
  })

  app.patch(`${usersPath}/:id`, async (request) => {
    const caller = admin(request)
    await limitWrites(request)
    const id = targetId(request)
    const parsed = updateUserSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')
    const { name, isAdmin, password } = parsed.data
    if (password !== undefined && id === caller.id) throw new AppError(400, 'use_account_password')
    const passwordHash = password === undefined ? undefined : await hashPassword(password)

    const { updated, accountChanged } = await db.transaction(async (tx) => {
      const { admins, callerIsAdmin } = await lockAndCountAdmins(tx, caller.id)
      const [target] = await tx.select().from(users).where(eq(users.id, id)).for('update')
      if (!target) throw new AppError(404, 'user_not_found')
      if (isAdmin === false && target.isAdmin && admins <= 1) {
        throw new AppError(409, 'last_admin')
      }
      if (!callerIsAdmin) throw new AppError(403, 'forbidden')
      const changes = {
        ...(name === undefined ? {} : { name }),
        ...(isAdmin === undefined ? {} : { isAdmin }),
      }
      const [row] =
        Object.keys(changes).length === 0
          ? [target]
          : await tx.update(users).set(changes).where(eq(users.id, id)).returning()
      if (!row) throw new AppError(404, 'user_not_found')
      if (passwordHash !== undefined) {
        await tx
          .update(accounts)
          .set({ password: passwordHash })
          .where(and(eq(accounts.userId, id), eq(accounts.providerId, 'credential')))
        await tx.delete(sessions).where(eq(sessions.userId, id))
      }
      return {
        updated: row,
        accountChanged:
          passwordHash !== undefined || (isAdmin !== undefined && isAdmin !== target.isAdmin),
      }
    })
    if (accountChanged) await events.publishToUser(id, { type: 'account.changed' })
    return toAdminUser(updated)
  })

  app.delete(`${usersPath}/:id`, async (request, reply) => {
    const caller = admin(request)
    await limitWrites(request)
    const id = targetId(request)
    const parsed = deleteUserSchema.safeParse(request.body)
    if (!parsed.success) throw new AppError(400, 'invalid_request')

    await db.transaction(async (tx) => {
      const { admins, callerIsAdmin } = await lockAndCountAdmins(tx, caller.id)
      const [target] = await tx.select().from(users).where(eq(users.id, id)).for('update')
      if (!target) throw new AppError(404, 'user_not_found')
      if (target.id === caller.id) throw new AppError(409, 'cannot_delete_self')
      if (!confirmsUsername(parsed.data.confirmUsername, target.username ?? '')) {
        throw new AppError(400, 'confirmation_mismatch')
      }
      if (target.isAdmin && admins <= 1) throw new AppError(409, 'last_admin')
      if (!callerIsAdmin) throw new AppError(403, 'forbidden')
      await tx.delete(users).where(eq(users.id, id))
    })
    try {
      await events.publishToUser(id, { type: 'account.changed' })
      await queueCloudCleanup?.()
    } finally {
      await storage.removeFolder(userMediaKey(id))
    }
    return reply.code(204).send()
  })
}

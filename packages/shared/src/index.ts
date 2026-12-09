import './zod-config.ts'
import { z } from 'zod'
import { versionPattern } from './version.ts'

export * from './demo.ts'

export const healthResponseSchema = z.object({ status: z.literal('ok') })

export type HealthResponse = z.infer<typeof healthResponseSchema>

export const readyResponseSchema = z.object({ status: z.enum(['ok', 'starting', 'db_down']) })

export type ReadyResponse = z.infer<typeof readyResponseSchema>

export const languageSchema = z.enum(['hu', 'en'])
export type Language = z.infer<typeof languageSchema>

export const passwordMinLength = 8
export const passwordMaxLength = 128

export const passwordSchema = z.string().min(passwordMinLength).max(passwordMaxLength)

export const themeSchema = z.enum(['system', 'light', 'dark'])
export type Theme = z.infer<typeof themeSchema>

export const entryLanguageSchema = z.enum(['hu', 'en', 'auto'])
export type EntryLanguage = z.infer<typeof entryLanguageSchema>

export const isTimeZone = (value: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export const timeZoneSchema = z.string().refine(isTimeZone)

export const usernameMinLength = 3
export const usernameMaxLength = 32
export const nameMaxLength = 60

export const usernamePattern = /^[a-z0-9._-]+$/

/** Lowercase letters, digits, dot, dash and underscore. Typed capitals are folded to lowercase. */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(usernameMinLength)
  .max(usernameMaxLength)
  .regex(usernamePattern)

export const nameSchema = z.string().trim().min(1).max(nameMaxLength)

export const setupAccountSchema = z.object({
  setupCode: z.string().trim().min(1),
  username: usernameSchema,
  name: nameSchema,
  password: passwordSchema,
})

export const setupRequestSchema = setupAccountSchema.extend({
  uiLanguage: languageSchema,
  timeZone: timeZoneSchema,
  transcriptionEnabled: z.boolean(),
})
export type SetupRequest = z.infer<typeof setupRequestSchema>

export const setupStatusSchema = z.object({
  needed: z.boolean(),
  /** Set on a demo instance. Null everywhere else. */
  demo: z.object({ turnstileSiteKey: z.string() }).nullable().default(null),
})
export type SetupStatus = z.infer<typeof setupStatusSchema>

export const demoGuestRequestSchema = z.strictObject({
  language: languageSchema,
  timeZone: timeZoneSchema,
  token: z.string().min(1),
})
export type DemoGuestRequest = z.infer<typeof demoGuestRequestSchema>

export const demoLimitSchema = z.object({ used: z.number(), max: z.number() })

export const demoStatusSchema = z.object({
  expiresAt: z.string(),
  limits: z.object({
    maxRecordingMs: z.number(),
    maxUploadBytes: z.number(),
    entries: demoLimitSchema,
    recordings: demoLimitSchema,
    photos: demoLimitSchema,
  }),
  /** True while today's transcription budget cannot fit a recording of the longest allowed length. */
  transcriptionPaused: z.boolean(),
  /** The guest's recordings that wait for the day's transcription budget. */
  heldRecordingIds: z.array(z.string()).catch([]),
})
export type DemoStatus = z.infer<typeof demoStatusSchema>

export const promptMaxLength = 200

/** A question as written, at most `promptMaxLength` characters. */
export const promptTextSchema = z.string().trim().min(1).max(promptMaxLength)

export const promptSourceSchema = z.enum(['all', 'own'])
export type PromptSource = z.infer<typeof promptSourceSchema>

export const meResponseSchema = z.object({
  id: z.string(),
  username: z.string().nullable(),
  name: z.string(),
  isAdmin: z.boolean(),
  uiLanguage: languageSchema,
  entryLanguage: entryLanguageSchema,
  timeZone: z.string(),
  theme: themeSchema,
  currentJournalId: z.string().nullable(),
  /** False until the first-login intro has ended once. */
  introSeen: z.boolean(),
  createdByAdmin: z.boolean(),
  lookbacks: z.boolean(),
  /** The newest version whose release notes this user has seen. */
  lastSeenVersion: z.string(),
  dailyPrompt: z.boolean(),
  promptSource: promptSourceSchema,
  /** When a demo guest and everything it owns is deleted. Null for real accounts. */
  guestExpiresAt: z.string().nullable().default(null),
})
export type Me = z.infer<typeof meResponseSchema>

export const whatsNewSeenSchema = z.strictObject({ version: z.string().regex(versionPattern) })

/** The time zone is checked by the route, which answers `invalid_time_zone` for it. */
export const settingsPatchSchema = z
  .strictObject({
    uiLanguage: languageSchema,
    entryLanguage: entryLanguageSchema,
    timeZone: z.string(),
    name: nameSchema,
    theme: themeSchema,
    currentJournalId: z.uuid().nullable(),
    lookbacks: z.boolean(),
    dailyPrompt: z.boolean(),
    promptSource: promptSourceSchema,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0)
export type SettingsPatch = z.infer<typeof settingsPatchSchema>

export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
})
export type ChangePassword = z.infer<typeof changePasswordSchema>

export const adminUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  username: z.string(),
  isAdmin: z.boolean(),
  createdAt: z.string(),
  lastSignInAt: z.string().nullable(),
})
export type AdminUser = z.infer<typeof adminUserSchema>

export const adminUsersResponseSchema = z.object({ users: z.array(adminUserSchema) })

export const createUserSchema = z.strictObject({
  name: nameSchema,
  username: usernameSchema,
  isAdmin: z.boolean(),
  password: passwordSchema,
  uiLanguage: languageSchema.optional(),
})
export type CreateUser = z.infer<typeof createUserSchema>

export const updateUserSchema = z
  .strictObject({ name: nameSchema, isAdmin: z.boolean(), password: passwordSchema })
  .partial()
  .refine((value) => Object.keys(value).length > 0)
export type UpdateUser = z.infer<typeof updateUserSchema>

export const deleteUserSchema = z.strictObject({ confirmUsername: z.string() })

/** Whether what was typed names the user, ignoring spaces around it and capitals. */
export const confirmsUsername = (typed: string, username: string) =>
  typed.trim().toLowerCase() === username

export const errorResponseSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
})

export const bodyMaxLength = 100_000

const isCalendarDay = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

/** A calendar day as `YYYY-MM-DD`. Such strings compare in date order. */
export const entryDateSchema = z.string().refine(isCalendarDay)

export const moodSchema = z.number().int().min(1).max(5)
export type Mood = z.infer<typeof moodSchema>
export const moods = [1, 2, 3, 4, 5] as const

export const createEntrySchema = z.strictObject({
  bodyMd: z.string().max(bodyMaxLength).optional(),
  entryDate: entryDateSchema.optional(),
  mood: moodSchema.nullable().optional(),
  journalId: z.uuid().optional(),
  promptText: promptTextSchema.optional(),
})
export type CreateEntry = z.infer<typeof createEntrySchema>

/** A question can only be taken off an entry, never added to one that exists. */
export const updateEntrySchema = createEntrySchema.omit({ promptText: true }).extend({
  isFavourite: z.boolean().optional(),
  promptText: z.null().optional(),
})
export type UpdateEntry = z.infer<typeof updateEntrySchema>

export const entryResponseSchema = z.object({
  id: z.string(),
  entryDate: entryDateSchema,
  bodyMd: z.string(),
  mood: moodSchema.nullable(),
  journalId: z.string(),
  isFavourite: z.boolean(),
  promptText: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Entry = z.infer<typeof entryResponseSchema>

export const timelineBadgeSchema = z.enum(['working', 'off', 'failed'])
export type TimelineBadge = z.infer<typeof timelineBadgeSchema>

export const timelineItemSchema = z.object({
  id: z.string(),
  entryDate: entryDateSchema,
  createdAt: z.string(),
  excerpt: z.string().nullable(),
  hasRecordings: z.boolean(),
  totalDurationMs: z.number().int().nonnegative(),
  badge: timelineBadgeSchema.nullable(),
  mood: moodSchema.nullable(),
  journalId: z.string(),
  isFavourite: z.boolean(),
  photoCount: z.number().int().nonnegative(),
  firstPhotoId: z.string().nullable(),
})
export type TimelineItem = z.infer<typeof timelineItemSchema>

export const timelinePageSchema = z.object({
  items: z.array(timelineItemSchema),
  nextCursor: z.string().nullable(),
  /** The number of matching entries, only when a filter other than the journal is set. */
  total: z.number().int().nonnegative().nullable(),
})
export type TimelinePage = z.infer<typeof timelinePageSchema>

export const timelinePageSize = 30

/** What narrows a list of entries. The journal comes separately. */
export const entryFilterFields = {
  from: entryDateSchema.optional(),
  to: entryDateSchema.optional(),
  mood: z.array(moodSchema).min(1).max(5).optional(),
  favourite: z.literal(true).optional(),
  audio: z.literal(true).optional(),
  photo: z.literal(true).optional(),
}
export type EntryFilters = z.infer<z.ZodObject<typeof entryFilterFields>>

/** Whether the range has its ends in order. Plain dates compare in date order. */
export const hasValidRange = ({
  from,
  to,
}: {
  from?: string | undefined
  to?: string | undefined
}) => from === undefined || to === undefined || from <= to

const moodListParam = z
  .string()
  .regex(/^[1-5](,[1-5])*$/)
  .transform((value) => [...new Set(value.split(',').map(Number))])
  .pipe(entryFilterFields.mood.unwrap())

const flagParam = z.literal('1').transform(() => true as const)

/** Either one page of the timeline (`before`, `limit`) or every entry of one day (`date`), narrowed by filters. */
export const timelineQuerySchema = z
  .strictObject({
    before: z.string().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(timelinePageSize),
    date: entryDateSchema.optional(),
    journal: z.string().optional(),
    from: entryDateSchema.optional(),
    to: entryDateSchema.optional(),
    mood: moodListParam.optional(),
    favourite: flagParam.optional(),
    audio: flagParam.optional(),
    photo: flagParam.optional(),
  })
  .refine((query) => query.before === undefined || query.date === undefined)
export type TimelineQuery = z.infer<typeof timelineQuerySchema>

/** The calendar day it is right now in the given time zone. */
export function todayIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

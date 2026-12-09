import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    username: text('username').unique(),
    email: text('email').unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    isAdmin: boolean('is_admin').notNull().default(false),
    uiLanguage: text('ui_language', { enum: ['hu', 'en'] })
      .notNull()
      .default('en'),
    entryLanguage: text('entry_language', { enum: ['hu', 'en', 'auto'] })
      .notNull()
      .default('en'),
    timeZone: text('time_zone').notNull().default('UTC'),
    theme: text('theme', { enum: ['system', 'light', 'dark'] })
      .notNull()
      .default('system'),
    currentJournalId: uuid('current_journal_id'),
    /** When the first-login intro first ended. Null until then. */
    introSeenAt: timestamp('intro_seen_at', { withTimezone: true }),
    /** The newest version whose release notes this user has seen. */
    lastSeenVersion: text('last_seen_version').notNull().default('0.7.0'),
    /** True for accounts an admin made in Settings. */
    createdByAdmin: boolean('created_by_admin').notNull().default(false),
    lookbacksEnabled: boolean('lookbacks_enabled').notNull().default(true),
    dailyPrompt: boolean('daily_prompt').notNull().default(true),
    promptSource: text('prompt_source', { enum: ['all', 'own'] })
      .notNull()
      .default('all'),
    /** The day of today's question, its ref and whether the user chose none. */
    promptDate: date('prompt_date', { mode: 'string' }),
    promptRef: text('prompt_ref'),
    promptDismissed: boolean('prompt_dismissed').notNull().default(false),
    /** Set by a successful sign-in. Null when none is known. */
    lastSignInAt: timestamp('last_sign_in_at', { withTimezone: true }),
    /** Demo guests only: when the guest and everything it owns is deleted. Null for real accounts. */
    guestExpiresAt: timestamp('guest_expires_at', { withTimezone: true }),
    /** Demo guests only: the language of the sample journal the guest got. */
    guestLanguage: text('guest_language', { enum: ['hu', 'en'] }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index('users_guest_expires_idx').on(table.guestExpiresAt),
    check('users_username_lowercase', sql`${table.username} = lower(${table.username})`),
    check('users_prompt_source', sql`${table.promptSource} in ('all', 'own')`),
    // the migration narrows SET NULL to current_journal_id, which drizzle cannot express
    foreignKey({
      name: 'users_current_journal',
      columns: [table.currentJournalId, table.id],
      foreignColumns: [journals.id, journals.userId],
    }).onDelete('set null'),
  ],
)

export const prompts = pgTable(
  'prompts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex('prompts_user_text').on(table.userId, sql`lower(${table.text})`)],
)

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const verifications = pgTable('verifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const instanceSettings = pgTable('instance_settings', {
  id: integer('id').primaryKey().default(1),
  transcriptionEnabled: boolean('transcription_enabled').notNull().default(false),
  modelDownloadState: text('model_download_state', { enum: ['idle', 'downloading', 'failed'] })
    .notNull()
    .default('idle'),
  modelDownloadedBytes: bigint('model_downloaded_bytes', { mode: 'number' }).notNull().default(0),
  activeEngine: text('active_engine').notNull().default('whisper-large-v3-turbo-int8'),
  modelDownloadId: text('model_download_id'),
  modelDownloadUse: boolean('model_download_use').notNull().default(false),
  modelDownloadError: text('model_download_error', { enum: ['download_failed', 'disk_full'] }),
  authSecret: text('auth_secret').notNull(),
  setupCodeHash: text('setup_code_hash'),
  updatedAt: updatedAt(),
})

export const journals = pgTable(
  'journals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    emoji: text('emoji'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique('journals_id_user').on(table.id, table.userId),
    uniqueIndex('journals_one_default')
      .on(table.userId)
      .where(sql`${table.isDefault}`),
    uniqueIndex('journals_user_name').on(table.userId, sql`lower(${table.name})`),
  ],
)

export const entries = pgTable(
  'entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    entryDate: date('entry_date', { mode: 'string' }).notNull(),
    bodyMd: text('body_md').notNull().default(''),
    searchText: text('search_text').notNull().default(''),
    mood: smallint('mood'),
    journalId: uuid('journal_id').notNull(),
    isFavourite: boolean('is_favourite').notNull().default(false),
    /** Words in `body_md`. Null until counted. */
    wordCount: integer('word_count'),
    /** The question the entry answered, as it was shown. Not part of the body, search or word count. */
    promptText: text('prompt_text'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index('entries_user_date_idx').on(
      table.userId,
      table.entryDate.desc(),
      table.createdAt.desc(),
      table.id,
    ),
    index('entries_user_journal_date_idx').on(
      table.userId,
      table.journalId,
      table.entryDate.desc(),
      table.createdAt.desc(),
      table.id,
    ),
    index('entries_user_favourite_idx')
      .on(table.userId, table.entryDate.desc(), table.createdAt.desc(), table.id)
      .where(sql`${table.isFavourite}`),
    foreignKey({
      name: 'entries_journal_owner',
      columns: [table.journalId, table.userId],
      foreignColumns: [journals.id, journals.userId],
    }),
    check('entries_mood_range', sql`${table.mood} between 1 and 5`),
    index('entries_search_idx').using('gin', table.searchText.op('gin_trgm_ops')),
  ],
)

export const recordings = pgTable(
  'recordings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    filePath: text('file_path').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    durationMs: integer('duration_ms').notNull(),
    language: text('language', { enum: ['hu', 'en', 'auto'] }).notNull(),
    status: text('status', {
      enum: ['pending', 'transcribing', 'done', 'failed', 'skipped'],
    }).notNull(),
    /** False for a webm without a seek index and duration, until the backfill has fixed it. */
    seekable: boolean('seekable').notNull().default(true),
    /** A confirmed "transcribe again" replaces a transcript the user edited. Kept here so a restart does not lose it. */
    replaceEdited: boolean('replace_edited').notNull().default(false),
    /** Why the last attempt failed, when a cloud provider caused it. Set together with `failed`. */
    failure: text('failure', {
      enum: [
        'api_key_invalid',
        'quota_exceeded',
        'provider_unavailable',
        'timeout',
        'audio_rejected',
      ],
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index('recordings_entry_idx').on(table.entryId),
    index('recordings_status_idx').on(table.status),
    index('recordings_user_idx').on(table.userId),
  ],
)

export const transcripts = pgTable(
  'transcripts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recordingId: uuid('recording_id')
      .notNull()
      .unique()
      .references(() => recordings.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    language: text('language', { enum: ['hu', 'en'] }).notNull(),
    text: text('text').notNull(),
    /** `[start0, end0, start1, end1, ...]` in ms, two per word of `text`. `null` means no timings. */
    wordTimes: integer('word_times').array(),
    isUserEdited: boolean('is_user_edited').notNull().default(false),
    /** Words in `text`. Null until counted. */
    wordCount: integer('word_count'),
    /** When the engine wrote the text. Hand edits do not change it. */
    transcribedAt: timestamp('transcribed_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index('transcripts_model_time_idx').on(table.model, table.transcribedAt),
    index('transcripts_user_idx').on(table.userId),
  ],
)

export const photos = pgTable(
  'photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index('photos_entry_idx').on(table.entryId, table.createdAt, table.id),
    index('photos_user_idx').on(table.userId),
  ],
)

/** An audio upload in parts. The parts are files under `media/<user>/uploads/<id>/`, not rows. */
export const uploads = pgTable(
  'uploads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sizeBytes: integer('size_bytes').notNull(),
    partSize: integer('part_size').notNull(),
    language: text('language', { enum: ['hu', 'en', 'auto'] }).notNull(),
    /** Add to this entry. No foreign key: complete checks it again. */
    entryId: uuid('entry_id'),
    entryDate: date('entry_date', { mode: 'string' }),
    journalId: uuid('journal_id'),
    /** The question a new entry made from this upload answers. */
    promptText: text('prompt_text'),
    status: text('status', { enum: ['receiving', 'joining', 'done', 'failed'] })
      .notNull()
      .default('receiving'),
    /** Set when done. No foreign key: the user may delete the recording later. */
    recordingId: uuid('recording_id'),
    error: text('error'),
    createdAt: createdAt(),
  },
  (table) => [
    check('uploads_one_target', sql`(${table.entryId} IS NULL) <> (${table.entryDate} IS NULL)`),
  ],
)

/** One row per provider that has a saved key. Instance-wide, like `instance_settings`. */
export const providerSecrets = pgTable('provider_secrets', {
  providerId: text('provider_id').primaryKey(),
  ciphertext: text('ciphertext').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** A copy of a recording that may still exist at a provider. Ids only, never content. */
export const cloudCopies = pgTable('cloud_copies', {
  id: uuid('id').primaryKey().defaultRandom(),
  providerId: text('provider_id').notNull(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  recordingId: uuid('recording_id').references(() => recordings.id, { onDelete: 'set null' }),
  vendorRef: jsonb('vendor_ref').$type<Record<string, string>>().notNull(),
  createdAt: createdAt(),
})

/** One row per day of demo numbers. Counts only, never a user id, so it outlives the guests. */
export const demoDays = pgTable('demo_days', {
  day: date('day', { mode: 'string' }).primaryKey(),
  guests: integer('guests').notNull().default(0),
  guestsHu: integer('guests_hu').notNull().default(0),
  guestsEn: integer('guests_en').notNull().default(0),
  blocked: integer('blocked').notNull().default(0),
  recordings: integer('recordings').notNull().default(0),
  textEntries: integer('text_entries').notNull().default(0),
  photos: integer('photos').notNull().default(0),
  transcribedMs: bigint('transcribed_ms', { mode: 'number' }).notNull().default(0),
})

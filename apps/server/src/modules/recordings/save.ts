import { randomUUID } from 'node:crypto'
import { todayIn } from '@nightjar/shared'
import type { AudioKind } from '../../audio/sniff.ts'
import type { Database } from '../../database.ts'
import { entries, recordings } from '../../db/schema.ts'
import type { Events } from '../../events.ts'
import { recordingKey, type Storage } from '../../storage.ts'
import { defaultJournalId } from '../journals/owned.ts'
import { remuxToTemp, type RemuxDependencies } from './remux.ts'
import type { TranscriptionService } from '../transcription/service.ts'

export interface SaveDependencies extends RemuxDependencies {
  database: Database
  storage: Pick<Storage, 'adopt' | 'remove' | 'tempFile'>
  events: Pick<Events, 'publishToUser'>
  transcription: Pick<TranscriptionService, 'initialStatus' | 'schedule'>
  now: () => Date
}

type Transaction = Parameters<Parameters<Database['db']['transaction']>[0]>[0]

export interface SaveRequest {
  user: { id: string; timeZone: string }
  /** A finished file in the data folder. It is moved into place. */
  tempPath: string
  kind: AudioKind
  sizeBytes: number
  durationMs: number
  language: 'hu' | 'en' | 'auto'
  entryId?: string | null | undefined
  entryDate?: string | null | undefined
  journalId?: string | null | undefined
  /** The question a newly made entry answers. */
  promptText?: string | null | undefined
  requestId: string
  /** Runs in the same transaction, before anything is inserted. */
  beforeInsert?: (tx: Transaction) => Promise<void>
  /** Runs in the same transaction as the recording insert. */
  inTransaction?: (tx: Transaction, recordingId: string) => Promise<void>
}

/** Stores a checked audio file as a recording of an entry, announces it and schedules its transcription. */
export async function saveRecording(dependencies: SaveDependencies, request: SaveRequest) {
  const { database, storage, events, transcription, now } = dependencies
  const remuxing = dependencies
  const { user, kind } = request
  const recordingId = randomUUID()
  const key = recordingKey(user.id, recordingId, kind.extension)
  const seekableCopy =
    kind.extension === 'webm'
      ? await remuxToTemp(remuxing, 'save', request.tempPath, recordingId, request.durationMs)
      : undefined
  const sizeBytes = seekableCopy?.sizeBytes ?? request.sizeBytes
  const seekable = kind.extension !== 'webm' || seekableCopy !== undefined
  try {
    await storage.adopt(seekableCopy?.path ?? request.tempPath, key)
  } catch (error) {
    await seekableCopy?.remove()
    throw error
  }
  let stored = true
  try {
    const status = await transcription.initialStatus()
    const row = await database.db.transaction(async (tx) => {
      await request.beforeInsert?.(tx)
      let targetEntry = request.entryId ?? undefined
      if (targetEntry === undefined) {
        const journalId = request.journalId ?? (await defaultJournalId(tx, user.id))
        const [created] = await tx
          .insert(entries)
          .values({
            userId: user.id,
            journalId,
            entryDate: request.entryDate ?? todayIn(user.timeZone, now()),
            wordCount: 0,
            promptText: request.promptText ?? null,
          })
          .returning({ id: entries.id })
        if (!created) throw new Error('entry was not created')
        targetEntry = created.id
      }
      const [saved] = await tx
        .insert(recordings)
        .values({
          id: recordingId,
          userId: user.id,
          entryId: targetEntry,
          filePath: key,
          mimeType: kind.mimeType,
          sizeBytes,
          seekable,
          durationMs: request.durationMs,
          language: request.language,
          status,
        })
        .returning()
      if (!saved) throw new Error('recording was not saved')
      await request.inTransaction?.(tx, saved.id)
      return saved
    })
    stored = false
    await events.publishToUser(row.userId, {
      type: 'recording.updated',
      entryId: row.entryId,
      recordingId: row.id,
      status,
    })
    await transcription.schedule(row, request.requestId)
    return row
  } finally {
    if (stored) await storage.remove(key)
  }
}

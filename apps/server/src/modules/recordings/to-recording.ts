import { recordingSchema, type Recording, type Transcript } from '@nightjar/shared/recordings'
import type { recordings, transcripts } from '../../db/schema.ts'
import { recordingFileName } from './file-name.ts'

type RecordingRow = typeof recordings.$inferSelect
type TranscriptRow = typeof transcripts.$inferSelect

export const toTranscript = (row: TranscriptRow): Transcript => ({
  text: row.text,
  language: row.language,
  model: row.model,
  isUserEdited: row.isUserEdited,
  wordTimes: row.wordTimes,
  updatedAt: row.updatedAt.toISOString(),
})

export const toRecording = (
  row: RecordingRow,
  transcript: TranscriptRow | null | undefined,
  timeZone: string,
): Recording =>
  recordingSchema.parse({
    id: row.id,
    entryId: row.entryId,
    status: row.status,
    durationMs: row.durationMs,
    mimeType: row.mimeType,
    fileName: recordingFileName(row.createdAt, timeZone, row.filePath),
    language: row.language,
    failure: row.failure,
    createdAt: row.createdAt.toISOString(),
    transcript: transcript ? toTranscript(transcript) : null,
  })

/** What a guest may do on top of the sample journal. */
export const guestLimits = {
  maxRecordingMs: 60_000,
  maxUploadBytes: 10 * 1024 * 1024,
  entries: 5,
  recordings: 5,
  photos: 5,
} as const

/** How many of each kind a guest made itself: its rows minus the ones the sample journal brought. */
export const usedOf = (rows: number, sampleRows: number) => Math.max(0, rows - sampleRows)

/** Audio milliseconds left in a day's transcription budget. */
export const remainingBudgetMs = (usedMs: number, capMs: number) => Math.max(0, capMs - usedMs)

/** Whether a recording of this length still fits into the day's transcription budget. */
export const fitsBudget = (usedMs: number, lengthMs: number, capMs: number) =>
  usedMs + lengthMs <= capMs

/** True when the day's budget can no longer take a recording of the longest allowed length. */
export const isTranscriptionPaused = (usedMs: number, capMs: number) =>
  remainingBudgetMs(usedMs, capMs) < guestLimits.maxRecordingMs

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

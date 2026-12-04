/** `YYYY-MM-DD-HHMM` of a moment in the owner's time zone. */
function fileStamp(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at)
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}-${part('hour')}${part('minute')}`
}

/** The name a downloaded recording gets: when it was saved in the owner's time zone, and the stored extension. */
export function recordingFileName(createdAt: Date, timeZone: string, filePath: string) {
  const extension = filePath.slice(filePath.lastIndexOf('.') + 1)
  return `nightjar-${fileStamp(createdAt, timeZone)}.${extension}`
}

/** The name a downloaded photo gets: its upload time in the owner's time zone and its place in the entry, from 1. */
export const photoFileName = (createdAt: Date, timeZone: string, position: number) =>
  `nightjar-${fileStamp(createdAt, timeZone)}-${String(position)}.jpg`

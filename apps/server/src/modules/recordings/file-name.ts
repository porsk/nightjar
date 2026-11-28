/** The name a downloaded recording gets: when it was saved in the owner's time zone, and the stored extension. */
export function recordingFileName(createdAt: Date, timeZone: string, filePath: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(createdAt)
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value ?? ''
  const extension = filePath.slice(filePath.lastIndexOf('.') + 1)
  return `nightjar-${part('year')}-${part('month')}-${part('day')}-${part('hour')}${part('minute')}.${extension}`
}

import { describe, expect, it } from 'vitest'
import { photoFileName } from '../recordings/file-name.ts'
import { createLimiter } from './process.ts'

describe('018-photos: server helpers', () => {
  it('AC-8: a download is named by the upload time in the owner time zone and the place in the entry', () => {
    const uploaded = new Date('2026-11-21T18:32:00Z')
    expect(photoFileName(uploaded, 'Europe/Budapest', 2)).toBe('nightjar-2026-11-21-1932-2.jpg')
    expect(photoFileName(uploaded, 'America/New_York', 11)).toBe('nightjar-2026-11-21-1332-11.jpg')
  })

  it('AC-1: at most two jobs run at the same time and the rest wait their turn in order', async () => {
    const limited = createLimiter(2)
    let running = 0
    let peak = 0
    const started: number[] = []
    const releases: (() => void)[] = []
    const jobs = [0, 1, 2, 3, 4].map((index) =>
      limited(async () => {
        running++
        peak = Math.max(peak, running)
        started.push(index)
        await new Promise<void>((resolve) => releases.push(resolve))
        running--
        return index
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(started).toEqual([0, 1])
    while (releases.length > 0 || running > 0) {
      releases.shift()?.()
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(await Promise.all(jobs)).toEqual([0, 1, 2, 3, 4])
    expect(peak).toBe(2)
    expect(started).toEqual([0, 1, 2, 3, 4])
  })
})

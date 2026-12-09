import { describe, expect, it } from 'vitest'
import { fitsBudget, isTranscriptionPaused, remainingBudgetMs, usedOf } from './limits.ts'

describe('030-demo: limits and the transcription budget', () => {
  it('AC-21: a recording fits while the total stays at or under the cap', () => {
    expect(fitsBudget(0, 60_000, 60_000)).toBe(true)
    expect(fitsBudget(30_000, 30_000, 60_000)).toBe(true)
    expect(fitsBudget(30_001, 30_000, 60_000)).toBe(false)
  })

  it('AC-19: the remaining budget never goes below zero', () => {
    expect(remainingBudgetMs(10_000, 60_000)).toBe(50_000)
    expect(remainingBudgetMs(70_000, 60_000)).toBe(0)
  })

  it('AC-19: transcription is paused once less than a minute is left', () => {
    expect(isTranscriptionPaused(0, 3_600_000)).toBe(false)
    expect(isTranscriptionPaused(3_540_000, 3_600_000)).toBe(false)
    expect(isTranscriptionPaused(3_540_001, 3_600_000)).toBe(true)
    expect(isTranscriptionPaused(0, 30_000)).toBe(true)
  })

  it('AC-16: what a guest made is its rows minus the sample rows', () => {
    expect(usedOf(17, 12)).toBe(5)
    expect(usedOf(3, 12)).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import { nextPromptRef } from './pick.ts'

const pool = Array.from({ length: 30 }, (_, index) => `hu-${String(index + 1).padStart(2, '0')}`)
const alice = '7d4a1c52-9a6e-4f0b-8c1d-2e3f4a5b6c7d'
const bob = 'c3b2a190-1d2e-4f3a-9b8c-7d6e5f4a3b2c'

const walk = (userId: string, refs: string[], steps: number) => {
  const seen: string[] = []
  let last: string | null = null
  for (let step = 0; step < steps; step++) {
    last = nextPromptRef(userId, refs, last)
    seen.push(last)
  }
  return seen
}

describe('028-prompts: the daily pick', () => {
  it('AC-2: a walk through 30 refs gives every ref before the first repeats, then starts over', () => {
    const seen = walk(alice, pool, 31)
    expect(new Set(seen.slice(0, 30))).toEqual(new Set(pool))
    expect(seen[30]).toBe(seen[0])
  })

  it('AC-2: the same inputs give the same ref and two users get different cycles', () => {
    expect(nextPromptRef(alice, pool, 'hu-05')).toBe(nextPromptRef(alice, pool, 'hu-05'))
    expect(walk(alice, pool, 30)).not.toEqual(walk(bob, pool, 30))
  })

  it('AC-2: adding a ref only changes the successors that land on it', () => {
    const wider = [...pool, 'own:new']
    for (const ref of pool) {
      const after = nextPromptRef(alice, wider, ref)
      if (after !== 'own:new') expect(after).toBe(nextPromptRef(alice, pool, ref))
    }
  })

  it('AC-2: a ref that left the pool still has a successor, and a pool of one returns that ref', () => {
    const smaller = pool.filter((ref) => ref !== 'hu-07')
    expect(smaller).toContain(nextPromptRef(alice, smaller, 'hu-07'))
    expect(nextPromptRef(alice, ['own:only'], null)).toBe('own:only')
    expect(nextPromptRef(alice, ['own:only'], 'own:only')).toBe('own:only')
    expect(nextPromptRef(alice, ['own:only'], 'hu-01')).toBe('own:only')
  })

  it('AC-2: an empty pool is an error', () => {
    expect(() => nextPromptRef(alice, [], null)).toThrow()
  })
})

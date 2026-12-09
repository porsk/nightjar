import { afterEach, describe, expect, it, vi } from 'vitest'
import { forgetGuest, hadGuest, rememberGuest } from './demo.ts'

describe('demo guest flag', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('remembers and forgets a started guest', () => {
    rememberGuest()
    expect(hadGuest()).toBe(true)
    forgetGuest()
    expect(hadGuest()).toBe(false)
  })

  it('works with blocked storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('storage is blocked')
      },
      setItem: () => {
        throw new Error('storage is blocked')
      },
      removeItem: () => {
        throw new Error('storage is blocked')
      },
    })
    expect(() => {
      rememberGuest()
      forgetGuest()
    }).not.toThrow()
    expect(hadGuest()).toBe(false)
  })
})

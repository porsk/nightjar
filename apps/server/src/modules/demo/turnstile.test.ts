import { describe, expect, it } from 'vitest'
import { createTurnstileVerifier } from './turnstile.ts'

const answer = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }))

describe('030-demo: Turnstile check', () => {
  it('AC-7: posts the secret, the token and the address to Cloudflare and accepts a success', async () => {
    let seen: { url: string; body: URLSearchParams } | undefined
    const verify = createTurnstileVerifier({
      secret: 'the-secret',
      fetchImpl: (url, init) => {
        seen = { url: typeof url === 'string' ? url : '', body: init?.body as URLSearchParams }
        return answer({ success: true, hostname: 'demo.example.org' })
      },
    })

    expect(await verify('the-token', '203.0.113.9', 'demo.example.org')).toBe(true)
    expect(seen?.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify')
    expect(Object.fromEntries(seen?.body ?? [])).toEqual({
      secret: 'the-secret',
      response: 'the-token',
      remoteip: '203.0.113.9',
    })
  })

  it('AC-7: a refusal, an error status, a strange answer, a network error and a timeout all fail', async () => {
    const check = (fetchImpl: typeof fetch, timeoutMs?: number) =>
      createTurnstileVerifier({ secret: 's', fetchImpl, ...(timeoutMs ? { timeoutMs } : {}) })(
        't',
        '1.1.1.1',
        'demo.example.org',
      )
    expect(await check(() => answer({ success: false }))).toBe(false)
    expect(await check(() => answer({ success: true }))).toBe(false)
    expect(await check(() => answer({ success: true }, 500))).toBe(false)
    expect(await check(() => answer({ unexpected: true }))).toBe(false)
    expect(await check(() => Promise.reject(new Error('offline')))).toBe(false)
    expect(
      await check(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('aborted'))
            })
          }),
        20,
      ),
    ).toBe(false)
  })

  it('AC-7: a token that was solved for another hostname fails', async () => {
    const verify = createTurnstileVerifier({
      secret: 's',
      fetchImpl: () => answer({ success: true, hostname: 'other.example.org' }),
    })
    expect(await verify('t', '1.1.1.1', 'demo.example.org')).toBe(false)
  })
})

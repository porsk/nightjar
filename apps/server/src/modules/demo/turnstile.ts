import { z } from 'zod'

const siteverifyUrl = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const defaultTimeoutMs = 5000

/** Asks whether a visitor's Turnstile token is good. Any trouble reaching the answer counts as not good. */
export type VerifyTurnstile = (token: string, ip: string, hostname: string) => Promise<boolean>

const answerSchema = z.object({ success: z.boolean(), hostname: z.string().optional() })

export function createTurnstileVerifier({
  secret,
  fetchImpl = fetch,
  timeoutMs = defaultTimeoutMs,
}: {
  secret: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): VerifyTurnstile {
  return async (token, ip, hostname) => {
    try {
      const response = await fetchImpl(siteverifyUrl, {
        method: 'POST',
        body: new URLSearchParams({ secret, response: token, remoteip: ip }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) return false
      const answer = answerSchema.safeParse(await response.json())
      return answer.success && answer.data.success && answer.data.hostname === hostname
    } catch {
      return false
    }
  }
}

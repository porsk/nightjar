import { createHmac } from 'node:crypto'
import type { Auth } from '../auth/auth.ts'

interface CookieAttributes {
  path?: string | undefined
  httpOnly?: boolean | undefined
  sameSite?: string | undefined
  secure?: boolean | undefined
}

/** Signs a cookie value the way better-auth reads it back: `<value>.<base64 HMAC-SHA256>`, URL-encoded. */
const signed = (value: string, secret: string) =>
  encodeURIComponent(`${value}.${createHmac('sha256', secret).update(value).digest('base64')}`)

function serializeCookie(
  name: string,
  value: string,
  attributes: CookieAttributes,
  maxAgeSeconds: number,
) {
  const parts = [`${name}=${value}`, `Max-Age=${String(maxAgeSeconds)}`]
  parts.push(`Path=${attributes.path ?? '/'}`)
  if (attributes.httpOnly) parts.push('HttpOnly')
  if (attributes.sameSite) {
    parts.push(`SameSite=${attributes.sameSite[0]?.toUpperCase()}${attributes.sameSite.slice(1)}`)
  }
  if (attributes.secure) parts.push('Secure')
  return parts.join('; ')
}

/**
 * Signs a guest in without a password: makes the session through better-auth's own adapter, ends it at the
 * guest's expiry, and returns the cookies a sign-in would set. The "don't remember me" cookie keeps better-auth
 * from stretching the session beyond that expiry.
 */
export async function startGuestSession(
  auth: Auth,
  userId: string,
  expiresAt: Date,
  now: Date,
): Promise<string[]> {
  const context = await auth.$context
  const session = await context.internalAdapter.createSession(
    userId,
    true,
    { expiresAt },
    true,
  )
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000))
  const { sessionToken, dontRememberToken } = context.authCookies
  return [
    serializeCookie(
      sessionToken.name,
      signed(session.token, context.secret),
      sessionToken.attributes,
      maxAge,
    ),
    serializeCookie(
      dontRememberToken.name,
      signed('true', context.secret),
      dontRememberToken.attributes,
      maxAge,
    ),
  ]
}

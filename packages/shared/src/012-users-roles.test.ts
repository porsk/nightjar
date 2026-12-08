import { describe, expect, it } from 'vitest'
import {
  adminUserSchema,
  confirmsUsername,
  createUserSchema,
  deleteUserSchema,
  updateUserSchema,
} from './index.ts'

const valid = { name: 'Bence', username: ' Bence.K ', isAdmin: false, password: 'starting pass' }

describe('012-users-roles: shared schemas', () => {
  it('AC-4: the admin view of a user needs every field, and ignores any other', () => {
    const user = {
      id: '1',
      name: 'A',
      username: 'a',
      isAdmin: false,
      createdAt: 'x',
      lastSignInAt: null,
    }
    expect(adminUserSchema.safeParse(user).success).toBe(true)
    expect(adminUserSchema.safeParse({ ...user, email: 'a@b.c' }).success).toBe(true)
    expect(adminUserSchema.safeParse({ ...user, lastSignInAt: undefined }).success).toBe(false)
  })

  it('AC-7: a new user needs a clean name, username and password, and the username is folded', () => {
    expect(createUserSchema.parse(valid).username).toBe('bence.k')
    for (const bad of [
      { username: 'a b' },
      { username: 'ab' },
      { name: ' ' },
      { name: 'n'.repeat(61) },
      { password: 'short' },
      { password: 'p'.repeat(129) },
      { isAdmin: 'yes' },
      { extra: 1 },
    ]) {
      expect(createUserSchema.safeParse({ ...valid, ...bad }).success, JSON.stringify(bad)).toBe(
        false,
      )
    }
  })

  it('AC-8: an update takes a name, a role or a password and never a username', () => {
    expect(updateUserSchema.safeParse({ name: 'New' }).success).toBe(true)
    expect(updateUserSchema.safeParse({ isAdmin: true }).success).toBe(true)
    expect(updateUserSchema.safeParse({ password: 'a long enough one' }).success).toBe(true)
    expect(updateUserSchema.safeParse({}).success).toBe(false)
    expect(updateUserSchema.safeParse({ username: 'other' }).success).toBe(false)
  })

  it('AC-16: the typed username matches ignoring spaces around it and capitals', () => {
    expect(confirmsUsername('  BENCE.k ', 'bence.k')).toBe(true)
    expect(confirmsUsername('bence', 'bence.k')).toBe(false)
    expect(confirmsUsername('', 'bence.k')).toBe(false)
    expect(deleteUserSchema.safeParse({ confirmUsername: 'x' }).success).toBe(true)
    expect(deleteUserSchema.safeParse({}).success).toBe(false)
  })
})

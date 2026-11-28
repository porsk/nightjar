import { describe, expect, it } from 'vitest'
import { changePasswordSchema, settingsPatchSchema, themeSchema } from './index.ts'

describe('011-settings-tabs: shared schemas', () => {
  it('AC-5: the theme is system, light or dark and nothing else', () => {
    for (const theme of ['system', 'light', 'dark']) {
      expect(themeSchema.safeParse(theme).success).toBe(true)
      expect(settingsPatchSchema.safeParse({ theme }).success).toBe(true)
    }
    for (const theme of ['blue', '', 'LIGHT', null, 1]) {
      expect(settingsPatchSchema.safeParse({ theme }).success).toBe(false)
    }
  })

  it('AC-13: the new password is 8 to 128 characters and the current one is not empty', () => {
    const valid = { currentPassword: 'old one', newPassword: 'x'.repeat(8) }
    expect(changePasswordSchema.safeParse(valid).success).toBe(true)
    expect(changePasswordSchema.safeParse({ ...valid, newPassword: 'x'.repeat(128) }).success).toBe(
      true,
    )
    expect(changePasswordSchema.safeParse({ ...valid, newPassword: 'x'.repeat(7) }).success).toBe(
      false,
    )
    expect(changePasswordSchema.safeParse({ ...valid, newPassword: 'x'.repeat(129) }).success).toBe(
      false,
    )
    expect(changePasswordSchema.safeParse({ ...valid, currentPassword: '' }).success).toBe(false)
    expect(changePasswordSchema.safeParse({ ...valid, extra: true }).success).toBe(false)
  })
})

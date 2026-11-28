import { expect, type Page } from '@playwright/test'
import { adminUsername, password } from './server.ts'

export const secondPassword = 'second user password'

/** Signs in through the login form and waits for Home. */
export async function signInAs(page: Page, username = adminUsername, secret = password) {
  await page.goto('/login')
  await page.getByRole('textbox', { name: /Felhasználónév|Username/i }).fill(username)
  await page.locator('#password').fill(secret)
  await page.locator('button[type=submit]').click()
  await expect(page).toHaveURL(/\/$/)
}

/** Makes a user through the admin API with the session of the given page. */
export async function addUser(
  page: Page,
  user: { name: string; username: string; isAdmin?: boolean; password?: string },
) {
  const response = await page.request.post('/api/v1/admin/users', {
    data: { isAdmin: false, password: secondPassword, ...user },
  })
  expect(response.status()).toBe(201)
  return (await response.json()) as { id: string }
}

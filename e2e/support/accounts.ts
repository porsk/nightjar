import { expect, type Page } from '@playwright/test'
import { account, password } from './server.ts'

export const secondPassword = 'second user password'

/**
 * Signs in through the login form and waits for Home. An account that has not seen the first-login intro
 * (one an admin just made) lands on it first, and presses × like a user who wants to get on.
 */
export async function signInAs(page: Page, username = account.username, secret = password) {
  await page.goto('/login')
  await page.getByRole('textbox', { name: /Felhasználónév|Username/i }).fill(username)
  await page.locator('#password').fill(secret)
  await page.locator('button[type=submit]').click()
  // the app sends a user who has not seen the intro there, a moment after Ma
  await page.waitForFunction(
    () => location.pathname === '/intro' || document.querySelector('.greet') !== null,
  )
  if (page.url().endsWith('/intro')) {
    await page.getByRole('button', { name: /Close the intro|Bemutató bezárása/ }).click()
  }
  await expect(page).toHaveURL(/\/$/)
}

/** Makes a user through the admin API with the session of the given page. */
export async function addUser(
  page: Page,
  user: {
    name: string
    username: string
    isAdmin?: boolean
    password?: string
    uiLanguage?: 'hu' | 'en'
  },
) {
  const response = await page.request.post('/api/v1/admin/users', {
    data: { isAdmin: false, password: secondPassword, ...user },
  })
  expect(response.status()).toBe(201)
  return (await response.json()) as { id: string }
}

/** The greeting heading of Ma at any hour, in either language. */
export const greeting = /^(Good (morning|afternoon|evening)|Jó (reggelt|napot|estét))/

/** The Hungarian greeting heading at any hour. */
export const greetingHu = /^Jó (reggelt|napot|estét)/

/** Closes the first-login intro with ×, the way a new user who wants to get on would. */
export async function closeIntro(page: Page, language: 'en' | 'hu' = 'en') {
  await page
    .getByRole('button', { name: language === 'hu' ? 'Bemutató bezárása' : 'Close the intro' })
    .click()
}

import { expect, type Page } from '@playwright/test'
import { account, password, readIntroSeenAt, setDailyPromptSwitch } from './server.ts'

export const secondPassword = 'second user password'

/**
 * Signs in through the login form and waits for Home. An account that has not seen the first-login intro
 * (one an admin just made) lands on it first, and presses × like a user who wants to get on.
 */
export async function signInAs(page: Page, username = account.username, secret = password) {
  const seesIntro = (await readIntroSeenAt(username)) === null
  await page.goto('/login')
  await page.getByRole('textbox', { name: /Felhasználónév|Username/i }).fill(username)
  await page.locator('#password').fill(secret)
  await page.locator('button[type=submit]').click()
  if (seesIntro) {
    await expect(page).toHaveURL(/\/intro$/)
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
    dailyPrompt?: boolean
  },
) {
  const { dailyPrompt = false, ...fields } = user
  const response = await page.request.post('/api/v1/admin/users', {
    data: { isAdmin: false, password: secondPassword, ...fields },
  })
  expect(response.status()).toBe(201)
  await setDailyPromptSwitch(user.username, dailyPrompt)
  return (await response.json()) as { id: string }
}

/** The English greeting heading of Ma at any hour. */
export const greetingEn = /^Good (morning|afternoon|evening)/

/** The Hungarian greeting heading at any hour. */
export const greetingHu = /^Jó (reggelt|napot|estét)/

/** Closes the first-login intro with ×, the way a new user who wants to get on would. */
export async function closeIntro(page: Page, language: 'en' | 'hu' = 'en') {
  await page
    .getByRole('button', { name: language === 'hu' ? 'Bemutató bezárása' : 'Close the intro' })
    .click()
}

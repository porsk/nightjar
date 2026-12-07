import { expect, test } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, uniqueIp } from './support/server.ts'

test.use({ locale: 'hu-HU', serviceWorkers: 'block' })
test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

test.describe('023-performance: code splitting in the browser', () => {
  test('AC-25: Ma loads only the hu catalogue, then the recorder and writer, and English loads when chosen', async ({
    page,
    context,
  }) => {
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
    await createAccount('hu')
    await signInAs(page)

    const scripts: string[] = []
    page.on('request', (request) => {
      const match = /\/assets\/([\w-]+?)-[\w-]{8}\.js$/.exec(new URL(request.url()).pathname)
      if (match?.[1]) scripts.push(match[1])
    })
    await page.goto('/')
    await expect(page.locator('.greet')).toBeVisible()
    expect(scripts).toContain('hu')
    expect(scripts).not.toContain('en')
    for (const lazy of ['settings', 'upload', 'setup']) expect(scripts).not.toContain(lazy)
    expect(scripts.some((name) => name.startsWith('vendor'))).toBe(true)

    await expect.poll(() => scripts.includes('recorder') && scripts.includes('writer')).toBe(true)
    expect(scripts).not.toContain('settings')

    await page.goto('/settings/general')
    await expect(page.getByRole('heading', { name: 'Beállítások' })).toBeVisible()
    expect(scripts).not.toContain('en')
    await page
      .getByRole('radiogroup', { name: 'Felület nyelve' })
      .getByRole('radio', { name: 'English' })
      .click({ force: true })
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
    expect(scripts).toContain('en')
  })
})

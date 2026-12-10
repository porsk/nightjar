import { expect, test, type Locator } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { createAccount, seedEntry, seedPhotos, uniqueIp } from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const evening = new Date('2026-11-26T20:14:00Z')
const longText =
  'A long and slow day by the river with a lot of small things to write down, so the text goes on for several lines and has to be cut by the card. '.repeat(
    4,
  )

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  await createAccount()
  await signInAs(page)
  await page.clock.setFixedTime(evening)
})

async function expectWholeLines(text: Locator, lines: number) {
  const { height, lineHeight, overflows } = await text.evaluate((element) => ({
    height: element.getBoundingClientRect().height,
    lineHeight: parseFloat(getComputedStyle(element).lineHeight),
    overflows: element.scrollHeight > element.clientHeight,
  }))
  expect(overflows).toBe(true)
  expect(Math.abs(height - lines * lineHeight)).toBeLessThan(1)
}

for (const width of [390, 1280] as const) {
  test.describe(`ui-regressions: text next to a photo (${String(width)})`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } })

    test(`timeline card with a photo cuts its text after whole lines (${String(width)})`, async ({
      page,
    }) => {
      const { entryId } = await seedEntry({ bodyMd: longText, entryDate: '2026-11-25' })
      await seedPhotos(entryId, 1)
      await page.goto('/timeline')
      const card = page.locator('.card, .row').filter({ has: page.locator('.cthumb') })
      await expect(card.locator('.cthumb img')).toHaveJSProperty('complete', true)
      await expectWholeLines(card.locator('.ex'), 2)
    })

    test(`calendar day list with a photo cuts its text after whole lines (${String(width)})`, async ({
      page,
    }) => {
      const { entryId } = await seedEntry({ bodyMd: longText, entryDate: '2026-11-25' })
      await seedPhotos(entryId, 1)
      await page.goto('/timeline?view=calendar&month=2026-11&day=2026-11-25')
      const card = page.locator('.dayp .card, .dayp .row').filter({ has: page.locator('.cthumb') })
      await expect(card.locator('.cthumb img')).toHaveJSProperty('complete', true)
      await expectWholeLines(card.locator('.ex'), 2)
    })
  })
}

const monthTitles = [
  { language: 'en', month: '2026-09', name: 'September 2026' },
  { language: 'en', month: '2026-05', name: 'May 2026' },
  { language: 'hu', month: '2026-09', name: '2026. szeptember' },
  { language: 'hu', month: '2026-08', name: '2026. augusztus' },
] as const

for (const width of [360, 390] as const) {
  for (const { language, month, name } of monthTitles) {
    test(`the calendar heading stays on one line (${String(width)}, ${name})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.request.patch('/api/v1/me/settings', { data: { uiLanguage: language } })
      await page.goto(`/timeline?view=calendar&month=${month}`)
      const title = page.getByRole('button', { name })
      await expect(title).toBeVisible()
      const { height, lineHeight, right, viewport } = await title.evaluate((element) => ({
        height: element.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(element).lineHeight) || 0,
        right: element.getBoundingClientRect().right,
        viewport: document.documentElement.clientWidth,
      }))
      expect(height).toBeLessThan(Math.max(lineHeight, 24) * 2)
      expect(right).toBeLessThanOrEqual(viewport)
      const lines = await title.evaluate((element) => {
        const range = document.createRange()
        if (element.firstChild) range.selectNodeContents(element.firstChild)
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
      })
      expect(lines).toBe(1)
    })
  }
}

test.describe('ui-regressions: Back after saving', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('a new entry written from the calendar goes back to the calendar', async ({ page }) => {
    await seedEntry({ bodyMd: 'Something earlier', entryDate: '2026-11-25' })
    await page.goto('/timeline?view=calendar&month=2026-11')
    await page.getByRole('button', { name: 'Tuesday, November 24, no entries' }).click()
    await page.getByRole('button', { name: 'Write for this day' }).click()
    await page.getByLabel('Entry text').fill('Written from the calendar')
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(page.getByTestId('entry-body')).toHaveText('Written from the calendar')
    await page.getByRole('link', { name: 'Back' }).click()
    await expect(page).toHaveURL(/\/timeline\?view=calendar/)
  })
})

test.describe('ui-regressions: phone scrolling', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the tab bar stays on the bottom edge and the page does not bounce', async ({
    page,
    browserName,
  }) => {
    for (let n = 0; n < 12; n++) {
      await seedEntry({ bodyMd: longText, entryDate: `2026-11-${String(10 + n)}` })
    }
    for (const path of ['/', '/timeline']) {
      await page.goto(path)
      const bar = page.locator('nav.tabs')
      await expect(bar).toBeVisible()
      const gap = () =>
        bar.evaluate((element) => window.innerHeight - element.getBoundingClientRect().bottom)
      expect(await gap()).toBeCloseTo(0, 0)
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight)
      })
      expect(await gap()).toBeCloseTo(0, 0)
      await page.evaluate(() => {
        window.scrollBy(0, 500)
      })
      expect(await gap()).toBeCloseTo(0, 0)
      expect(await bar.evaluate((element) => getComputedStyle(element).position)).toBe('fixed')
      if (browserName === 'chromium') {
        expect(
          await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY),
        ).toBe('none')
      }
    }
  })

  test('the settings tab strip only scrolls sideways', async ({ page, browserName }) => {
    await page.goto('/settings')
    const strip = page.locator('.stabs')
    await expect(strip).toBeVisible()
    const facts = await strip.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        overflowY: style.overflowY,
        overscroll: `${style.overscrollBehaviorX} ${style.overscrollBehaviorY}`,
        touchAction: style.touchAction,
      }
    })
    expect(facts.scrollHeight).toBe(facts.clientHeight)
    expect(facts.overflowY).toBe('hidden')
    if (browserName === 'chromium') expect(facts.overscroll).toBe('contain contain')
    expect(facts.touchAction).toBe('pan-x pan-y')
  })
})

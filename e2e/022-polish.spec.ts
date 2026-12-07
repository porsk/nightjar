import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import {
  createAccount,
  seedEntry,
  seedSizedPhoto,
  seedTimelineEntry,
  uniqueIp,
} from './support/server.ts'

test.use({ timezoneId: 'Europe/Budapest', serviceWorkers: 'block' })

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date())

const box = async (page: Page, selector: string) => {
  const found = await page.locator(selector).first().boundingBox()
  if (!found) throw new Error(`no box for ${selector}`)
  return found
}

test.beforeEach(async ({ context, page }) => {
  await context.setExtraHTTPHeaders({ 'x-forwarded-for': uniqueIp() })
  await createAccount('hu')
  await signInAs(page)
})

test.describe('022-polish: photo viewer', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  const openViewer = async (page: Page, width: number, height: number) => {
    const { entryId } = await seedEntry({ bodyMd: 'Fotós nap', entryDate: today() })
    await seedSizedPhoto(entryId, width, height)
    await page.goto(`/entries/${entryId}`)
    await page.getByRole('button', { name: '1. fotó megnyitása' }).click()
    await expect(page.locator('.pviewer')).toBeVisible()
    await expect(page.locator('.pv-stage img')).toBeVisible()
    await page.waitForFunction(() => {
      const image = document.querySelector<HTMLImageElement>('.pv-stage img')
      return Boolean(image?.complete && image.naturalWidth > 0)
    })
  }

  test.describe('desktop', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    test('AC-1: a portrait photo fits inside the viewport under the top bar at its own aspect ratio', async ({
      page,
    }) => {
      await openViewer(page, 1920, 2560)
      const image = await box(page, '.pv-stage img')
      const top = await box(page, '.pv-top')
      expect(image.y).toBeGreaterThanOrEqual(top.y + top.height - 1)
      expect(image.y + image.height).toBeLessThanOrEqual(800)
      expect(image.width / image.height).toBeCloseTo(0.75, 2)
      expect(image.width).toBeGreaterThan(500)
      expect(image.width).toBeLessThan(540)
      expect(image.height).toBeGreaterThan(670)
      expect(image.height).toBeLessThan(710)
    })

    test('AC-1: a landscape photo fits by width inside the same area', async ({ page }) => {
      await openViewer(page, 4000, 3000)
      const image = await box(page, '.pv-stage img')
      const stage = await box(page, '.pv-stage')
      expect(image.width / image.height).toBeCloseTo(4 / 3, 2)
      expect(image.width).toBeLessThanOrEqual(stage.width + 1)
      expect(image.height).toBeLessThanOrEqual(stage.height + 1)
      expect(image.y).toBeGreaterThanOrEqual(stage.y - 1)
    })
  })

  test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    for (const [name, width, height] of [
      ['portrait', 1920, 2560],
      ['landscape', 4000, 3000],
    ] as const) {
      test(`AC-1: a ${name} photo fits inside the screen on the phone`, async ({ page }) => {
        await openViewer(page, width, height)
        const image = await box(page, '.pv-stage img')
        expect(image.x).toBeGreaterThanOrEqual(-0.5)
        expect(image.x + image.width).toBeLessThanOrEqual(390.5)
        expect(image.y + image.height).toBeLessThanOrEqual(844)
        expect(image.width / image.height).toBeCloseTo(width / height, 2)
      })
    }
  })
})

test.describe('022-polish: the phone tab bar', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'safe-area override is Chromium only')
  test.use({ viewport: { width: 390, height: 844 } })

  const tabsFacts = (page: Page) =>
    page.evaluate(() => {
      const bar = document.querySelector('nav.tabs')
      if (!bar) throw new Error('no tab bar')
      const rect = bar.getBoundingClientRect()
      const links = [...bar.querySelectorAll('a')].map((link) => link.getBoundingClientRect())
      const probe = document.createElement('div')
      probe.style.height = 'var(--tabs-h)'
      document.body.append(probe)
      const tabsHeight = probe.getBoundingClientRect().height
      probe.remove()
      return {
        viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
        bottom: rect.bottom,
        windowHeight: window.innerHeight,
        paddingBottom: getComputedStyle(bar).paddingBottom,
        widths: links.map((link) => Math.round(link.width * 10) / 10),
        heights: links.map((link) => link.height),
        barInner: rect.width - 12,
        tabsHeight,
      }
    })

  test('AC-2: the bar sits on the bottom edge with 6 px padding and four equal tabs of 56 px or more', async ({
    page,
  }) => {
    await page.goto('/timeline')
    await page.locator('nav.tabs').waitFor()
    const facts = await tabsFacts(page)
    expect(facts.viewport).toContain('viewport-fit=cover')
    expect(facts.bottom).toBeCloseTo(facts.windowHeight, 0)
    expect(facts.paddingBottom).toBe('6px')
    expect(new Set(facts.widths).size).toBe(1)
    expect(facts.widths).toHaveLength(4)
    const total = facts.widths.reduce((sum, width) => sum + width, 0) + 3 * 2
    expect(total).toBeCloseTo(facts.barInner, 0)
    for (const height of facts.heights) expect(height).toBeGreaterThanOrEqual(56)
    expect(facts.tabsHeight).toBe(64)
  })

  test('AC-2: with a 34 px safe area the padding and --tabs-h grow, and the last card scrolls above the bar', async ({
    page,
  }) => {
    for (let n = 0; n < 12; n++) {
      await seedTimelineEntry({
        bodyMd: `Bejegyzés ${String(n)}`,
        entryDate: today(),
        createdAt: `${today()}T${String(8 + n).padStart(2, '0')}:00:00+01:00`,
      })
    }
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 34 } })
    await page.goto('/timeline')
    await page.locator('nav.tabs').waitFor()
    const facts = await tabsFacts(page)
    expect(facts.paddingBottom).toBe('34px')
    expect(facts.tabsHeight).toBe(98)
    await expect(page.locator('a.card')).toHaveCount(12)
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight)
    })
    const gap = await page.evaluate(() => {
      const cards = document.querySelectorAll('a.card')
      const last = cards[cards.length - 1]
      const bar = document.querySelector('nav.tabs')
      if (!last || !bar) throw new Error('missing card or bar')
      return bar.getBoundingClientRect().top - last.getBoundingClientRect().bottom
    })
    expect(gap).toBeGreaterThanOrEqual(0)
  })

  test('AC-3: a pressed tab fills with amber and scales its icon, and lets go within 200 ms', async ({
    page,
  }) => {
    await page.goto('/timeline')
    const link = page.locator('nav.tabs a').nth(2)
    const style = () =>
      link.evaluate((element) => ({
        background: getComputedStyle(element).backgroundColor,
        icon: getComputedStyle(element.querySelector('svg') as Element).transform,
      }))
    const resting = await style()
    expect(resting.background).toBe('rgba(0, 0, 0, 0)')
    const bounds = await link.boundingBox()
    if (!bounds) throw new Error('no tab box')
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await page.mouse.down()
    const pressed = await style()
    expect(pressed.background).not.toBe('rgba(0, 0, 0, 0)')
    expect(pressed.icon).toMatch(/^matrix\(0\.92/)
    const cell = await link.boundingBox()
    expect(cell?.width).toBeGreaterThan(80)
    await page.mouse.up({ button: 'left' })
    await page.waitForTimeout(220)
    expect((await style()).background).toBe('rgba(0, 0, 0, 0)')
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('-webkit-tap-highlight-color'),
      ),
    ).toBeDefined()
    expect(
      await page.evaluate(
        () =>
          (getComputedStyle(document.documentElement) as unknown as Record<string, string>)[
            'webkitTapHighlightColor'
          ],
      ),
    ).toBe('rgba(0, 0, 0, 0)')
  })

  test('AC-3: with reduced motion the icon is not scaled', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/timeline')
    const link = page.locator('nav.tabs a').nth(1)
    const bounds = await link.boundingBox()
    if (!bounds) throw new Error('no tab box')
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await page.mouse.down()
    const icon = await link.evaluate(
      (element) => getComputedStyle(element.querySelector('svg') as Element).transform,
    )
    expect(icon).toBe('none')
    await page.mouse.up({ button: 'left' })
  })
})

test.describe('022-polish: Ma spacing', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  const gaps = (page: Page) =>
    page.evaluate(() => {
      const rect = (selector: string) => {
        const element = document.querySelector(selector)
        if (!element) throw new Error(`no ${selector}`)
        return element.getBoundingClientRect()
      }
      const upload = [...document.querySelectorAll('a.upl')].at(-1) as Element
      return {
        greetingToButton: rect('.rec').top - rect('.greet').bottom,
        buttonToLabel: rect('.rec-label').top - rect('.rec').bottom,
        labelToWrite: rect('.write').top - rect('.rec-label').bottom,
        uploadToHeading: rect('.today .sec').top - upload.getBoundingClientRect().bottom,
      }
    })

  test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('AC-4: the gaps around the record button are 46, 40, 34 and 28 px', async ({ page }) => {
      await page.goto('/')
      await page.locator('.rec').waitFor()
      const found = await gaps(page)
      expect(found.greetingToButton).toBeCloseTo(46, 0)
      expect(found.buttonToLabel).toBeCloseTo(40, 0)
      expect(found.labelToWrite).toBeCloseTo(34, 0)
      expect(found.uploadToHeading).toBeCloseTo(28, 0)
    })
  })

  test.describe('desktop', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    test('AC-4: the desktop spacing stays as it was', async ({ page }) => {
      await page.goto('/')
      await page.locator('.rec').waitFor()
      const margins = await page.evaluate(() => ({
        rec: getComputedStyle(document.querySelector('.rec') as Element).marginTop,
        label: getComputedStyle(document.querySelector('.rec-label') as Element).marginTop,
        heading: getComputedStyle(document.querySelector('.today .sec') as Element).marginTop,
      }))
      expect(margins).toEqual({ rec: '48px', label: '44px', heading: '0px' })
    })
  })
})

test.describe('022-polish: the brand row', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('AC-6: only Ma has the brand row, the other pages start with their title 18 px from the top', async ({
      page,
    }) => {
      await page.goto('/')
      await expect(page.locator('.page-head .brand')).toBeVisible()
      for (const path of ['/timeline', '/search', '/settings/general', '/settings/account']) {
        await page.goto(path)
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        await expect(page.locator('.page-head')).toHaveCount(0)
        const first = await page.evaluate(() => {
          const column = document.querySelector('.col')
          const first = column?.firstElementChild
          const heading = first?.classList.contains('thead') ? first.firstElementChild : first
          return {
            tag: heading?.tagName,
            top: heading?.getBoundingClientRect().top ?? -1,
          }
        })
        expect(first.tag, path).toBe('H1')
        expect(Math.abs(first.top - 18), path).toBeLessThanOrEqual(1)
      }
    })
  })

  test.describe('desktop', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    test('AC-6: the sidebar brand shows on every page', async ({ page }) => {
      for (const path of ['/', '/timeline', '/search', '/settings/general']) {
        await page.goto(path)
        await expect(page.locator('nav.side .brand')).toBeVisible()
      }
    })
  })
})

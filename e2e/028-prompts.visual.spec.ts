import { expect, test, type Page } from '@playwright/test'
import { signInAs } from './support/accounts.ts'
import { fakeMic } from './support/fake-mic.ts'
import { account, createAccount, setTodayPrompt, uniqueIp } from './support/server.ts'
import { checkScreen, combos, viewports } from './support/visual.ts'

const day = '2026-11-26'
const evening = new Date('2026-11-26T20:14:00Z')
const morning = new Date('2026-11-26T06:40:00Z')

const eighty = 'Mi az a három dolog, amiért ma hálás vagy, és miért azok jutottak eszedbe, Dóra?'
const twoHundred = `${'Mi az, amit ma elkezdtél, és még nem fejeztél be, és miért pont az nem hagy nyugodni? '.repeat(2)}Írd le, ahogy eszedbe jut ma`

test.use(fakeMic('hu-sample.wav'))

test.describe('028-prompts: the screens are accessible and fit the screen', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough')

  for (const { locale, colorScheme, width, language, tag } of combos) {
    test.describe(tag, () => {
      const hu = language === 'hu'
      test.use({
        locale,
        colorScheme,
        viewport: viewports[width],
        serviceWorkers: 'block',
        timezoneId: 'Europe/Budapest',
      })

      const text = <T>(huText: T, enText: T) => (hu ? huText : enText)

      test(`AC-27: Ma, writer, recorder, entry and Settings > Questions pass axe and layout (${tag})`, async ({
        page,
        context,
      }, testInfo) => {
        test.setTimeout(240_000)
        const headers = { 'x-forwarded-for': uniqueIp() }
        await context.setExtraHTTPHeaders(headers)
        await createAccount(language, true, true)
        await setTodayPrompt(account.username, day, `${language}-02`)
        await page.clock.setFixedTime(evening)
        await signInAs(page)
        await page.request.patch('/api/v1/me/settings', {
          headers,
          data: { timeZone: 'Europe/Budapest', name: 'Dóra' },
        })
        const hello = page.locator('.pgreet-l')
        const heading = page.getByRole('heading', { level: 1 })
        const answerWriting = page.getByRole('button', {
          name: text('Válasz írásban', 'Answer in writing'),
        })
        const answerVoice = page.getByRole('link', {
          name: text('Válasz hanggal', 'Answer by voice'),
        })
        const skip = page.getByRole('button', { name: text('Kérdés nélkül', 'No question') })
        const tabStrip = page.getByRole('navigation', {
          name: text('Beállítások', 'Settings'),
          exact: true,
        })
        const inside = async (locator: ReturnType<Page['locator']>) => {
          const box = await locator.boundingBox()
          expect(box?.x).toBeGreaterThanOrEqual(0)
          expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
        }

        await page.goto('/')
        await expect(hello).toBeVisible()
        await checkScreen(page, testInfo, 'ma question', tag)
        await inside(heading)

        await page.clock.setFixedTime(morning)
        await page.reload()
        await expect(hello).toBeVisible()
        await checkScreen(page, testInfo, 'ma morning', tag)
        await page.clock.setFixedTime(evening)

        await skip.click()
        await expect(hello).toHaveCount(0)
        await checkScreen(page, testInfo, 'ma without question', tag)
        await setTodayPrompt(account.username, day, `${language}-02`)

        await page.goto('/')
        await answerWriting.click()
        await expect(page.locator('.pline')).toBeVisible()
        await page
          .getByLabel(text('A bejegyzés szövege', 'Entry text'))
          .fill('Tíz perc a Duna-parton.')
        await expect(page.getByText(text(/^Mentve/, /^Saved/))).toBeVisible()
        await checkScreen(page, testInfo, 'writer', tag)
        await page.getByRole('button', { name: text('Kész', 'Done') }).click()
        await expect(page.locator('.pask')).toBeVisible()
        await checkScreen(page, testInfo, 'entry', tag)
        const entryId = /\/entries\/([^/?]+)/.exec(page.url())?.[1] ?? ''
        const removed = await page.request.delete(`/api/v1/entries/${entryId}`, { headers })
        expect(removed.status()).toBe(204)

        await setTodayPrompt(account.username, day, `${language}-02`)
        await page.request.patch('/api/v1/me/settings', { headers, data: { promptSource: 'own' } })
        await page.goto('/settings/prompts')
        await expect(page.getByRole('switch')).toBeVisible()
        await expect(page.locator('.empty')).toBeVisible()
        if (width === 390) {
          const sizes = await tabStrip.evaluate((element) => ({
            scroll: element.scrollWidth,
            client: element.clientWidth,
            fade: element.classList.contains('fade'),
          }))
          expect(sizes.fade).toBe(true)
          expect(sizes.scroll).toBeGreaterThan(sizes.client)
        }
        await checkScreen(page, testInfo, 'settings empty', tag)
        const sourceGroup = page.getByRole('radiogroup', {
          name: text('Honnan jöjjenek a kérdések?', 'Where do questions come from?'),
        })
        await expect(sourceGroup.getByRole('radio')).toHaveCount(2)
        const rows = await sourceGroup.locator('label').evaluateAll((labels) =>
          labels.map((label) => {
            const box = label.getBoundingClientRect()
            const range = document.createRange()
            const textNode = [...label.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)
            if (!textNode) throw new Error('no label text')
            range.selectNodeContents(textNode)
            const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)))
            return { height: box.height, lines: lines.size }
          }),
        )
        for (const row of rows) {
          expect(row.height).toBeGreaterThanOrEqual(44)
          expect(row.lines).toBe(1)
        }

        let release: () => void = () => undefined
        const held = new Promise<void>((resolve) => {
          release = resolve
        })
        await page.route('**/api/v1/prompts', async (route) => {
          await held
          await route.continue()
        })
        await page.reload()
        await expect(page.locator('.skel[aria-busy="true"]')).toBeVisible()
        await checkScreen(page, testInfo, 'settings loading', tag)
        release()
        await expect(page.locator('.empty')).toBeVisible()
        await page.request.patch('/api/v1/me/settings', { headers, data: { promptSource: 'all' } })

        const own = [
          text('Mire voltam ma büszke a munkában?', 'What made me proud at work today?'),
          text(
            'Mit mondott ma Bence, amin nevettem?',
            'What did Ben say today that made me laugh?',
          ),
          eighty,
          twoHundred,
        ]
        const ids: string[] = []
        for (const item of own) {
          const response = await page.request.post('/api/v1/prompts', {
            headers,
            data: { text: item },
          })
          ids.push(((await response.json()) as { id: string }).id)
        }
        await page.goto('/settings/prompts')
        await expect(
          page.getByRole('button', { name: /^(Kérdés szerkesztése|Edit question): / }),
        ).toHaveCount(4)
        await checkScreen(page, testInfo, 'settings', tag)

        await page.getByRole('button', { name: text('Új kérdés', 'New question') }).click()
        const field = page.getByLabel(text('Kérdés', 'Question'), { exact: true })
        await field.fill(
          text(
            'Mi az, amit ezen a héten végre elengedtem?',
            'What did I finally let go of this week?',
          ),
        )
        await checkScreen(page, testInfo, 'add', tag)
        await field.fill(own[0] ?? '')
        await page.getByRole('button', { name: text('Mentés', 'Save') }).click()
        await expect(field).toHaveAttribute('aria-invalid', 'true')
        await checkScreen(page, testInfo, 'add duplicate', tag)
        await page.getByRole('button', { name: text('Mégse', 'Cancel') }).click()

        await page
          .getByRole('button', {
            name: `${text('Kérdés szerkesztése', 'Edit question')}: ${own[1] ?? ''}`,
          })
          .click()
        await expect(page.getByLabel(text('Kérdés', 'Question'), { exact: true })).toBeVisible()
        await checkScreen(page, testInfo, 'edit', tag)
        await page.getByRole('button', { name: text('Kérdés törlése', 'Delete question') }).click()
        await expect(page.getByRole('alertdialog')).toBeVisible()
        await checkScreen(page, testInfo, 'delete', tag)
        await page.getByRole('button', { name: text('Mégse', 'Cancel') }).click()
        await page.getByRole('button', { name: text('Mégse', 'Cancel') }).click()

        await page
          .getByRole('button', {
            name: text('Beépített kérdések megnézése', 'See the built-in questions'),
          })
          .click()
        const library = page.getByRole('dialog', {
          name: text('Beépített kérdések', 'Built-in questions'),
        })
        await expect(library.getByRole('listitem')).toHaveCount(30)
        await checkScreen(page, testInfo, 'library', tag)
        await library.getByRole('button', { name: text('Bezárás', 'Close') }).click()

        for (const [label, index] of [
          ['80 characters', 2],
          ['200 characters', 3],
        ] as const) {
          await setTodayPrompt(account.username, day, `own:${ids[index] ?? ''}`)
          await page.goto('/')
          await expect(heading).toHaveText(own[index] ?? '')
          await inside(heading)
          await checkScreen(page, testInfo, `ma ${label}`, tag)

          await answerWriting.click()
          await expect(page.locator('.pline')).toContainText(own[index] ?? '')
          await inside(page.locator('.pline'))
          await checkScreen(page, testInfo, `writer ${label}`, tag)
          await page.getByRole('button', { name: text('Vissza', 'Back') }).click()

          await page.goto('/')
          await answerVoice.click()
          await expect(page.locator('.precq')).toContainText(own[index] ?? '')
          await expect(page.getByRole('timer')).not.toHaveText('00:00', { timeout: 5000 })
          await inside(page.locator('.precq'))
          await checkScreen(page, testInfo, `recorder ${label}`, tag)
          await page.getByRole('button', { name: text('Elvetés', 'Discard') }).click()
          await page
            .getByRole('alertdialog')
            .getByRole('button', { name: text('Elvetés', 'Discard') })
            .click()
        }
      })
    })
  }
})

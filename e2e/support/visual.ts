import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, type TestInfo } from '@playwright/test'
import { expectLayout } from './layout.ts'

export const viewports = {
  390: { width: 390, height: 844 },
  1280: { width: 1280, height: 800 },
} as const

export const combos = ['en-US', 'hu-HU'].flatMap((locale) =>
  (['light', 'dark'] as const).flatMap((colorScheme) =>
    ([390, 1280] as const).map((width) => ({
      locale,
      colorScheme,
      width,
      language: locale === 'hu-HU' ? ('hu' as const) : ('en' as const),
      tag: `${colorScheme}-${String(width)}-${locale.slice(0, 2)}`,
    })),
  ),
)

/** No axe violations, no layout problems, and a screenshot kept with the report. */
export async function checkScreen(page: Page, testInfo: TestInfo, state: string, tag: string) {
  const results = await new AxeBuilder({ page }).analyze()
  expect(results.violations, `${state} ${tag}`).toEqual([])
  await expectLayout(page, `${state} ${tag}`)
  const file = `${state.replaceAll(' ', '-')}-${tag}.png`
  await page.screenshot({ path: testInfo.outputPath(file), fullPage: true })
  await testInfo.attach(file, { path: testInfo.outputPath(file), contentType: 'image/png' })
}

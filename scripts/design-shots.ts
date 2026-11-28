// Regenerates mockup screenshots into design/alkony/screenshots/<key>/<screen>-<theme>-<width>.png.
// Usage: pnpm design:shots          every mockup (NNN-*.html and m1.html)
//        pnpm design:shots 011 012  only mockups whose file name starts with one of these
import { mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const mockupDir = path.join(import.meta.dirname, '../design/alkony')
const outRoot = path.join(mockupDir, 'screenshots')
const devices = [
  { d: 'm', width: '390' },
  { d: '1280', width: '1280' },
]
const themes = ['dark', 'light']

function mockupsToShoot(filters: string[]) {
  return readdirSync(mockupDir)
    .filter((file) => /^(\d{3}-.+|m1)\.html$/.test(file))
    .filter((file) => filters.length === 0 || filters.some((f) => file.startsWith(f)))
}

const files = mockupsToShoot(process.argv.slice(2))
if (files.length === 0) {
  console.error('No mockup matches. Files look like design/alkony/011-settings-users.html')
  process.exit(1)
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
let count = 0

for (const file of files) {
  const key = file.replace(/\.html$/, '').split('-')[0] as string
  const outDir = path.join(outRoot, key)
  mkdirSync(outDir, { recursive: true })
  const url = pathToFileURL(path.join(mockupDir, file)).href
  await page.goto(url)
  const screens = await page.evaluate(() => (window as unknown as { SCREENS: string[] }).SCREENS)

  for (const screen of screens) {
    for (const { d, width } of devices) {
      for (const theme of themes) {
        await page.goto(`${url}#s=${screen}&d=${d}&t=${theme}&chrome=0`)
        await page.reload()
        await page.evaluate(() => document.fonts.ready)
        const target = path.join(outDir, `${screen}-${theme}-${width}.png`)
        await page.locator('#frame').screenshot({ path: target })
        count++
      }
    }
  }
  console.log(
    `${file}: ${String(screens.length)} screens → ${path.relative(process.cwd(), outDir)}`,
  )
}

await browser.close()
console.log(`${String(count)} screenshots written`)

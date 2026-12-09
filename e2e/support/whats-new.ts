import { releaseNotes } from '../../packages/shared/src/release-notes.ts'
import { appVersion, compareVersions } from '../../packages/shared/src/version.ts'
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'

const shipped = releaseNotes.filter((note) => compareVersions(note.version, appVersion) <= 0)

/** The notes of the newest release the running image has. */
export const newest = shipped[0]

/** The version just below the newest notes, so exactly those notes are unseen. */
export const justBelowNewest = shipped[1]?.version ?? '0.0.0'

/** A version older than every note, so all the notes are unseen. */
export const beforeAll = '0.0.0'

const serviceWorkerFile = path.join(import.meta.dirname, '../../apps/web/dist/sw.js')

/**
 * Makes a tab that runs the app offer the reload: the stream drops once, and when it is back the served sw.js
 * differs from the installed one, so the browser installs it. Call it before the first page load, tag the test
 * `@serial` (the file is shared) and call `restore()` in a `finally`.
 */
export async function arrangeNewVersion(context: BrowserContext) {
  const original = readFileSync(serviceWorkerFile, 'utf8').replace(/\n\/\/ a newer build .*$/s, '')
  const replaceFile = (content: string) => {
    const temporary = `${serviceWorkerFile}.${randomUUID()}.tmp`
    writeFileSync(temporary, content)
    renameSync(temporary, serviceWorkerFile)
  }
  let opened = 0
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await context.route('**/api/v1/events', async (route) => {
    opened += 1
    if (opened === 1) {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: ': hello\n\n',
      })
      return
    }
    await gate
    await route.continue()
  })
  return {
    /** The server "was updated": a newer sw.js is served and the stream may come back. */
    async serverUpdated(page: Page) {
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready
      })
      replaceFile(`${original}\n// a newer build ${randomUUID()}`)
      release()
    },
    /** Puts the built file back as it was. */
    restore() {
      replaceFile(original)
    },
  }
}

/** Where the admin tag sits compared with the note text it belongs to. */
export const adminTagGeometry = (page: Page) =>
  page
    .locator('.wn .adm')
    .first()
    .evaluate((tag) => {
      const text = tag.parentElement?.querySelector('.wtx')
      if (!text) throw new Error('no note text')
      const range = document.createRange()
      range.selectNodeContents(text)
      const first = range.getClientRects()[0]
      const textBox = text.getBoundingClientRect()
      const tagBox = tag.getBoundingClientRect()
      return {
        textLeft: first?.left ?? textBox.left,
        textBottom: textBox.bottom,
        tagLeft: tagBox.left,
        tagTop: tagBox.top,
      }
    })

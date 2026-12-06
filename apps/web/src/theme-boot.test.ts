import { readFileSync } from 'node:fs'
import { runInThisContext } from 'node:vm'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const script = readFileSync(join(import.meta.dirname, '../public/theme-boot.js'), 'utf8')

const boot = () => {
  runInThisContext(script)
}

describe('011-settings-tabs: theme boot script', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    delete document.documentElement.dataset['theme']
    delete (window as unknown as Record<string, unknown>)['__nightjarMe']
  })

  it.each(['light', 'dark'])(
    'AC-7: a cached %s theme is on <html> before the app starts',
    (theme) => {
      localStorage.setItem('nightjar.theme', theme)
      boot()
      expect(document.documentElement.dataset['theme']).toBe(theme)
    },
  )

  it.each(['system', 'blue', '', '{"theme":"light"}'])(
    'AC-7: a cached %j leaves the system theme alone',
    (cached) => {
      localStorage.setItem('nightjar.theme', cached)
      boot()
      expect(document.documentElement.dataset['theme']).toBeUndefined()
    },
  )

  it('AC-8: nothing cached leaves the system theme alone', () => {
    boot()
    expect(document.documentElement.dataset['theme']).toBeUndefined()
  })

  it('AC-8: storage that throws does not break the page', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(boot).not.toThrow()
    expect(document.documentElement.dataset['theme']).toBeUndefined()
  })

  it('AC-7: index.html loads the script in the head before the app', () => {
    const html = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8')
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'))
    expect(head).toMatch(/<script src="\/theme-boot\.js"><\/script>/)
    expect(html.indexOf('/theme-boot.js')).toBeLessThan(html.indexOf('/src/main.tsx'))
  })
})

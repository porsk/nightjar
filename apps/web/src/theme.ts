import type { Theme } from '@nightjar/shared'
import { useEffect } from 'react'

export const themeStorageKey = 'nightjar.theme'

/** Sets the page theme, remembers it for the next load and gives the browser bar the page colour. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'system') delete root.dataset['theme']
  else root.dataset['theme'] = theme
  try {
    localStorage.setItem(themeStorageKey, theme)
  } catch {
    // storage is blocked: the saved theme still wins on the next load
  }
  syncThemeColor()
}

export function syncThemeColor() {
  const background = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  if (background) {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background)
  }
}

/** Applies the saved theme and keeps the browser bar colour right when the system theme changes. */
export function useTheme(theme: Theme | undefined) {
  useEffect(() => {
    if (theme) applyTheme(theme)
  }, [theme])

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: light)')
    query.addEventListener('change', syncThemeColor)
    return () => {
      query.removeEventListener('change', syncThemeColor)
    }
  }, [])
}

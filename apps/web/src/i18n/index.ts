import type { Language } from '@nightjar/shared'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

export const browserLanguage = (): Language =>
  navigator.language.toLowerCase().startsWith('hu') ? 'hu' : 'en'

/** Each catalogue is its own chunk, so only the language in use is downloaded. */
const catalogues: Record<Language, () => Promise<object>> = {
  hu: async () => (await import('./hu.ts')).hu,
  en: async () => (await import('./en.ts')).en,
}

/** Loads the catalogue of a language, once. */
export async function loadLanguage(language: Language) {
  if (i18n.hasResourceBundle(language, 'translation')) return
  i18n.addResourceBundle(language, 'translation', await catalogues[language]())
}

/** Loads the catalogue first, so the screen never shows keys while it switches. */
export async function setLanguage(language: Language) {
  await loadLanguage(language)
  await i18n.changeLanguage(language)
}

const first = browserLanguage()

await i18n.use(initReactI18next).init({
  resources: {},
  lng: first,
  fallbackLng: false,
  interpolation: { escapeValue: false },
})

/** The browser's own language, loading from the moment this module runs. The app renders once it has arrived. */
export const firstLanguageLoaded = loadLanguage(first)

i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language
})
document.documentElement.lang = i18n.language

import { queryClient } from './app-client.ts'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { registerSW } from 'virtual:pwa-register'
import { firstLanguageLoaded } from './i18n/index.ts'
import './styles.css'
import './voice.css'
import './photos.css'
import { App } from './app.tsx'
import { chunkIsGone, reloadOnceOnPreloadError } from './preload-error.ts'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

// A chunk that fails to load is usually one an update removed: check that the file is really gone, then reload once.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  void chunkIsGone((event as Event & { payload?: unknown }).payload).then((gone) => {
    if (gone) {
      reloadOnceOnPreloadError(sessionStorage, () => {
        location.reload()
      })
    }
  })
})

await firstLanguageLoaded

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
// the service worker is not needed to draw the first screen, so it waits until the page has loaded
const startServiceWorker = () => {
  registerSW({ immediate: true })
}
if (document.readyState === 'complete') startServiceWorker()
else window.addEventListener('load', startServiceWorker, { once: true })

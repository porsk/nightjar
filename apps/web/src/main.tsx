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
import { reloadOnceOnPreloadError } from './preload-error.ts'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

registerSW({ immediate: true })

window.addEventListener('vite:preloadError', (event) => {
  if (
    reloadOnceOnPreloadError(sessionStorage, () => {
      location.reload()
    })
  )
    event.preventDefault()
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

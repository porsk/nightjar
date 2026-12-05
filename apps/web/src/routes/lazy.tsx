import { lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { RouteLoading } from '../components/loading.tsx'

export const loadSettings = () => import('./settings.tsx')
export const loadUpload = () => import('./upload.tsx')
export const loadRecorder = () => import('./recorder.tsx')
export const loadWriter = () => import('./writer.tsx')
export const loadSetup = () => import('./setup.tsx')
export const loadEntry = () => import('./entry.tsx')
export const loadIntro = () => import('./intro.tsx')

export const SettingsPage = lazy(async () => ({ default: (await loadSettings()).SettingsPage }))
export const UploadPage = lazy(async () => ({ default: (await loadUpload()).UploadPage }))
export const RecorderPage = lazy(async () => ({ default: (await loadRecorder()).RecorderPage }))
export const WriterPage = lazy(async () => ({ default: (await loadWriter()).WriterPage }))
export const EntryPage = lazy(async () => ({ default: (await loadEntry()).EntryPage }))
export const IntroPage = lazy(async () => ({ default: (await loadIntro()).IntroPage }))
export const SetupPage = lazy(async () => ({ default: (await loadSetup()).SetupPage }))

/** The page area while a route's code loads. */
export function Lazy({ page: Page }: { page: ComponentType }): ReactNode {
  return (
    <Suspense fallback={<RouteLoading />}>
      <Page />
    </Suspense>
  )
}

/** Fetches the routes one tap away (the recorder, the writer and an entry) once the browser has nothing else to do. */
export function warmUpRoutes() {
  void loadRecorder()
  void loadWriter()
  void loadEntry()
}

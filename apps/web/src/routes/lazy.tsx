import { lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { BareLayout } from '../components/bare-layout.tsx'
import { RouteLoading } from '../components/loading.tsx'

export const loadSettings = () => import('./settings.tsx')
export const loadUpload = () => import('./upload.tsx')
export const loadRecorder = () => import('./recorder.tsx')
export const loadWriter = () => import('./writer.tsx')
export const loadSetup = () => import('./setup.tsx')
export const loadIntro = () => import('./intro.tsx')

export const SettingsPage = lazy(async () => ({ default: (await loadSettings()).SettingsPage }))
export const UploadPage = lazy(async () => ({ default: (await loadUpload()).UploadPage }))
export const RecorderPage = lazy(async () => ({ default: (await loadRecorder()).RecorderPage }))
export const WriterPage = lazy(async () => ({ default: (await loadWriter()).WriterPage }))
export const IntroPage = lazy(async () => ({ default: (await loadIntro()).IntroPage }))
export const SetupPage = lazy(async () => ({ default: (await loadSetup()).SetupPage }))

/** The page area while a route's code loads. */
export function Lazy({
  page: Page,
  bare = false,
}: {
  page: ComponentType
  /** The page brings its own layout, so the fallback gets one too (and its main landmark). */
  bare?: boolean
}): ReactNode {
  const fallback = bare ? (
    <BareLayout>
      <RouteLoading />
    </BareLayout>
  ) : (
    <RouteLoading />
  )
  return (
    <Suspense fallback={fallback}>
      <Page />
    </Suspense>
  )
}

/** Fetches the two routes behind Ma's buttons once the browser has nothing else to do. */
export function warmUpRoutes() {
  void loadRecorder()
  void loadWriter()
}

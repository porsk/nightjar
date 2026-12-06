import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { ApiError, meQuery, setupStatusQuery } from './api.ts'
import { setLanguage } from './i18n/index.ts'
import { forgetUserData } from './session.ts'
import { StartScreen } from './components/start-screen.tsx'
import { Shell } from './components/shell.tsx'
import { EntryPage } from './routes/entry.tsx'
import { HomePage } from './routes/home.tsx'
import { LoginPage } from './routes/login.tsx'
import {
  IntroPage,
  Lazy,
  RecorderPage,
  SettingsPage,
  SetupPage,
  UploadPage,
  WriterPage,
} from './routes/lazy.tsx'
import { SearchPage } from './routes/search.tsx'
import { TimelinePage } from './routes/timeline.tsx'
import { ErrorNotice } from './components/error-notice.tsx'
import { PhotoUploadsProvider } from './photo-uploads.tsx'
import { useTheme } from './theme.ts'

function SignedInShell() {
  const me = useQuery(meQuery).data
  // a first sign-in starts with the intro, whatever page was asked for
  if (me && !me.introSeen) return <Navigate to="/intro" replace />
  return (
    <PhotoUploadsProvider>
      <Shell />
    </PhotoUploadsProvider>
  )
}

/** Without a session: the setup wizard while no account exists, else the login page. */
function SignedOutRoutes() {
  const location = useLocation()
  const setup = useQuery(setupStatusQuery)
  if (setup.isPending) return null
  if (setup.isError) return <ErrorNotice bare />
  if (setup.data.needed) {
    return (
      <Routes>
        <Route path="/setup" element={<Lazy page={SetupPage} bare />} />
        <Route path="*" element={<Navigate to="/setup" replace />} />
      </Routes>
    )
  }
  return (
    <Routes>
      <Route path="/setup" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="*"
        element={
          <Navigate to="/login" replace state={{ next: location.pathname + location.search }} />
        }
      />
    </Routes>
  )
}

export function App() {
  const { t, i18n } = useTranslation()
  // asked for already when the app started: a 401 is not asked again just because this mounts
  const me = useQuery({ ...meQuery, retryOnMount: false })

  // the session ended (or never was): nothing of a former user stays loaded for the next one
  const signedOut = me.error instanceof ApiError && me.error.status === 401
  const queryClient = useQueryClient()
  useEffect(() => {
    if (signedOut) forgetUserData(queryClient)
  }, [signedOut, queryClient])

  // the first screen waits for the catalogue of the user's language, so it never shows another one first
  const wanted = me.data?.uiLanguage
  const matches = wanted === undefined || i18n.language === wanted
  const [booted, setBooted] = useState(false)
  useEffect(() => {
    if (!wanted) return
    void setLanguage(wanted).then(() => {
      setBooted(true)
    })
  }, [wanted])
  useTheme(me.data?.theme)

  if (me.isPending || (!booted && !matches)) return <StartScreen />
  // a session that ended (password changed elsewhere, account removed) answers 401 even when data is cached
  if (signedOut) return <SignedOutRoutes />
  if (!me.data) return <ErrorNotice bare />

  return (
    <Routes>
      <Route path="/setup" element={<Navigate to="/" replace />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/intro" element={<Lazy page={IntroPage} bare />} />
      <Route element={<SignedInShell />}>
        <Route index element={<HomePage />} />
        <Route path="timeline" element={<TimelinePage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="settings" element={<Navigate to="/settings/general" replace />} />
        <Route path="settings/:tab" element={<Lazy page={SettingsPage} />} />
        <Route path="write" element={<Lazy page={WriterPage} />} />
        <Route path="record" element={<Lazy page={RecorderPage} />} />
        <Route path="upload" element={<Lazy page={UploadPage} />} />
        <Route path="entries/:id" element={<EntryPage />} />
        <Route path="entries/:id/edit" element={<Lazy page={WriterPage} />} />
        <Route path="*" element={<h1 className="title">{t('error.notFound')}</h1>} />
      </Route>
    </Routes>
  )
}

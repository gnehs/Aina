import { lazy, Suspense, useEffect } from 'react'
import { useAccountPage } from '../state/pages'
import { announceSsoFailure } from '../state/sso'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { Toasts } from './Toasts'

/** Each screen is its own chunk: someone signed out never downloads the workspace, and the reverse. */
const Shell = lazy(() => import('./Shell'))
const LoginPage = lazy(() => import('./LoginPage'))
const SettingsPage = lazy(() => import('./account/SettingsPage'))
const AdminPage = lazy(() => import('./account/AdminPage'))
const AgentsPage = lazy(() => import('./agents/AgentsPage'))

export function App() {
  const status = useWorkspace((s) => s.status)
  const page = useAccountPage()

  useEffect(() => {
    void workspace.boot()
  }, [])
  useEffect(() => {
    if (status === 'ready') announceSsoFailure()
  }, [status])

  return (
    <>
      <Suspense fallback={<Boot />}>
        {status === 'ready' ? (
          page === 'settings' ? (
            <SettingsPage />
          ) : page === 'admin' ? (
            <AdminPage />
          ) : page === 'agents' ? (
            <AgentsPage />
          ) : (
            <Shell />
          )
        ) : status === 'signed-out' ? (
          <LoginPage />
        ) : status === 'offline' ? (
          <Offline />
        ) : (
          <Boot />
        )}
      </Suspense>
      <Toasts />
    </>
  )
}

function Boot() {
  return (
    <div className="boot" role="status" aria-busy="true">
      <span className="visually-hidden">{text.boot.loading}</span>
    </div>
  )
}

function Offline() {
  return (
    <main className="login">
      <div className="login-card">
        <h1 className="login-title">{text.boot.offlineTitle}</h1>
        <p className="login-lead">{text.boot.offlineBody}</p>
        <button type="button" className="button primary wide" onClick={() => void workspace.boot()}>
          {text.boot.retry}
        </button>
      </div>
    </main>
  )
}

import { useEffect } from 'react'
import { connectPath } from '../state/connect'
import { announceSsoFailure } from '../state/sso'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { chunk, OnDemand } from './OnDemand'
import { Toasts } from './Toasts'

/** Each screen is its own chunk: someone signed out never downloads the workspace, and the reverse. */
const shell = chunk(() => import('./Shell'))
const connectPage = chunk(() => import('./ConnectPage'))
const loginPage = chunk(() => import('./LoginPage'))

export function App() {
  const status = useWorkspace((s) => s.status)

  useEffect(() => {
    void workspace.boot()
  }, [])
  // Someone came from an agent-made page to log in. Now that they are, the server sends them back to it.
  const passingThrough = status === 'ready' && location.pathname === '/open-app'
  useEffect(() => {
    if (passingThrough) location.replace(`/auth/app${location.search}`)
    else if (status === 'ready') announceSsoFailure()
  }, [status, passingThrough])

  return (
    <>
      {passingThrough ? (
        <Boot />
      ) : status === 'ready' && location.pathname === connectPath ? (
        <OnDemand key="connect" of={connectPage} fallback={<Boot />} />
      ) : status === 'ready' ? (
        <OnDemand key="shell" of={shell} fallback={<Boot />} />
      ) : status === 'signed-out' ? (
        <OnDemand key="login" of={loginPage} fallback={<Boot />} />
      ) : status === 'offline' ? (
        <Offline />
      ) : (
        <Boot />
      )}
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

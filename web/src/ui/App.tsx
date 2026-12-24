import { Button, Loading } from '@aina/ui'
import '../styles/auth.css'
import { useEffect } from 'react'
import { installQuery } from '../../../server/src/core/app-places'
import { isConnectPage } from '../state/connect'
import { sharePath } from '../state/router'
import { announceSsoFailure } from '../state/sso'
import { useWorkspace, workspace } from '../state/workspace'
import { text } from '../text'
import { useTryAgain } from './hooks'
import { type Chunk, chunk, OnDemand, preload } from './OnDemand'
import { Toasts } from './Toasts'

/** An app's address on this Aina, or Aina itself for anything else someone may have put in the link. */
function appAddress(to: string | null): string {
  const url = to !== null && URL.canParse(to, location.origin) ? new URL(to, location.origin) : null
  if (url?.origin !== location.origin || !url.pathname.startsWith('/app/')) return '/'
  // Anyone can write this address, and going on from here is Aina asking: it does not ask to install for them.
  return url.pathname + (url.search === installQuery ? '' : url.search)
}

/** Each screen is its own chunk: someone signed out never downloads the workspace, and the reverse. */
const shell = chunk(() => import('./Shell'))
const connectPage = chunk(() => import('./ConnectPage'))
const loginPage = chunk(() => import('./LoginPage'))
const guestPage = chunk(() => import('./guest/GuestPage'))

export function App() {
  return (
    <>
      {location.pathname === sharePath ? <Screen of={guestPage} /> : <Workspace />}
      <Toasts />
    </>
  )
}

function Workspace() {
  const status = useWorkspace((s) => s.status)
  const known = useWorkspace((s) => s.me !== null)

  useEffect(() => {
    void workspace.boot()
  }, [])
  useEffect(() => {
    if (known && !isConnectPage(location.pathname) && location.pathname !== '/open-app') void preload(shell)
  }, [known])
  // Someone opened an app and had to log in first. Now that they are, they go back to it.
  const passingThrough = status === 'ready' && location.pathname === '/open-app'
  useEffect(() => {
    if (passingThrough) location.replace(appAddress(new URLSearchParams(location.search).get('to')))
    else if (status === 'ready') announceSsoFailure()
  }, [status, passingThrough])

  return passingThrough ? (
    <Boot />
  ) : status === 'ready' && isConnectPage(location.pathname) ? (
    <Screen key="connect" of={connectPage} />
  ) : status === 'ready' ? (
    <OnDemand key="shell" of={shell} fallback={<ShellToCome />} />
  ) : status === 'signed-out' ? (
    <Screen key="login" of={loginPage} />
  ) : status === 'offline' ? (
    <Offline />
  ) : known || location.pathname.startsWith('/p/') ? (
    <ShellToCome />
  ) : (
    <Boot />
  )
}

/** Everything on the page is in the chunk, so what is said when it does not come has the page to itself. */
function Screen({ of }: { of: Chunk }) {
  return <OnDemand of={of} fallback={<Boot />} />
}

function Boot() {
  return (
    <div className="boot" role="status" aria-busy="true">
      <span className="visually-hidden">{text.boot.loading}</span>
    </div>
  )
}

/** The workspace as it will stand, without a word in it, for whoever waits long enough to see it. */
function ShellToCome() {
  return (
    <div className="boot" data-shell="" aria-busy="true">
      <div className="boot-paper">
        <Loading of="text" count={5}>
          {text.main.loading}
        </Loading>
      </div>
    </div>
  )
}

function Offline() {
  useTryAgain(true, workspace.boot)
  return (
    <main className="entry">
      <div className="entry-paper">
        <img className="entry-brand" src="/icon.png" alt="" width={40} height={40} />
        <h1 className="entry-title">{text.boot.offlineTitle}</h1>
        <p className="entry-lead">{text.boot.offlineBody}</p>
        <Button variant="primary" wide onClick={() => void workspace.boot()}>
          {text.boot.retry}
        </Button>
      </div>
    </main>
  )
}

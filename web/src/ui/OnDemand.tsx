import { Button } from '@aina/ui'
import { type ComponentType, type ReactNode, useCallback, useEffect, useState } from 'react'
import { reloadSaved } from '../state/unsaved'
import { text } from '../text'
import { useTryAgain } from './hooks'
import { EmptyHero } from './main/EmptyHero'

/** A screen in its own chunk. `ready` is set once its code is here. */
export type Chunk<P = object> = {
  load: () => Promise<{ default: ComponentType<P> }>
  ready: ComponentType<P> | null
}

export const chunk = <P = object>(load: Chunk<P>['load']): Chunk<P> => ({ load, ready: null })

/** Why a screen's code is not here. `gone`: Aina answers and does not have it, so it was updated since this page loaded. */
export type Trouble = 'unreachable' | 'gone'

/** Style sheets the browser asked for and did not get. */
const broken = new Set<HTMLLinkElement>()
const isStyles = (e: EventTarget | null): e is HTMLLinkElement =>
  e instanceof HTMLLinkElement && e.relList.contains('stylesheet')

/** Before the first chunk loads. Vite asks for a style sheet once, and on a second try shows the screen without it. */
export function noticeBrokenStyles() {
  window.addEventListener('error', (e) => isStyles(e.target) && broken.add(e.target), { capture: true })
}

const mend = (old: HTMLLinkElement) =>
  new Promise<void>((resolve, reject) => {
    const next = document.createElement('link')
    next.rel = 'stylesheet'
    next.crossOrigin = old.crossOrigin
    next.href = old.href
    next.onload = () => resolve()
    next.onerror = () => reject(new Error(`no styles: ${next.href}`))
    broken.delete(old)
    old.replaceWith(next)
  })

let mending: Promise<unknown> = Promise.resolve()
/**
 * Asks for each of them again, and fails like the first time when one still does not come. One at a time: what
 * is fetched ahead may be mending the styles of the screen that is opened now.
 */
function mendStyles() {
  const mended = mending.then(async () => {
    const bad = (await Promise.allSettled([...broken].map(mend))).find((r) => r.status === 'rejected')
    if (bad) throw bad.reason
  })
  mending = mended.catch(() => {})
  return mended
}

async function bring<P>(of: Chunk<P>) {
  await mendStyles()
  of.ready = (await of.load()).default
}

const answers = () =>
  fetch('/healthz', { cache: 'no-store' }).then(
    (r) => r.ok,
    () => false,
  )

/** Brings the code here. Null when it worked. */
export async function fetchChunk<P>(of: Chunk<P>): Promise<Trouble | null> {
  try {
    await bring(of)
    return null
  } catch {
    if (!(await answers())) return 'unreachable'
  }
  // It may have come back between the two.
  try {
    await bring(of)
    return null
  } catch {
    return (await answers()) ? 'gone' : 'unreachable'
  }
}

/** Fetches the code before it is shown. Failing is fine: showing it asks again. */
export async function preload<P>(of: Chunk<P>): Promise<void> {
  if (!of.ready) await bring(of).catch(() => {})
}

/**
 * The screen's code, asked for once `wanted`, and again until Aina can be reached.
 *
 * Not React's `lazy`: once a Suspense fallback has been on screen, React holds the next reveal back until
 * 300 ms have passed. Opening a sheet from a reload went through two of those, which was most of the wait.
 * And `lazy` keeps a failure for good, and throws it.
 */
export function useChunk<P>(of: Chunk<P>, wanted = true) {
  const [, setReady] = useState<Chunk<P>['ready']>(null)
  const [trouble, setTrouble] = useState<Trouble | null>(null)
  const [tries, setTries] = useState(0)
  const again = useCallback(() => setTries((n) => n + 1), [])

  const view = of.ready
  useEffect(() => {
    if (!wanted) return
    // Another place on the page can bring it between this one's drawing and here: draw again, or what it
    // shows in the meantime stays for good.
    if (of.ready) return void (view || setReady(() => of.ready))
    void tries
    let live = true
    void fetchChunk(of).then((why) => {
      if (!live) return
      setTrouble(why)
      setReady(() => of.ready)
    })
    return () => {
      live = false
    }
  }, [of, wanted, tries, view])

  useTryAgain(wanted && trouble === 'unreachable', again)

  return { view, trouble: view ? null : trouble, again }
}

const t = text.trouble

/** What to do about it: try again, or load the page again once nothing would be lost by that. */
export function useWayOut(trouble: Trouble, again: () => void) {
  const [held, setHeld] = useState(false)
  const [busy, setBusy] = useState(false)
  const reload = async () => {
    setBusy(true)
    setHeld(!(await reloadSaved()))
    setBusy(false)
  }
  const gone = trouble === 'gone'
  return {
    body: held ? t.unsaved : t[trouble],
    button: (
      <Button variant="primary" disabled={busy} onClick={gone ? () => void reload() : again}>
        {gone ? t.reload : t.retry}
      </Button>
    ),
  }
}

function TroubleHere({ trouble, again }: { trouble: Trouble; again: () => void }) {
  const { body, button } = useWayOut(trouble, again)
  return (
    <div role="alert">
      <EmptyHero title={t.title} body={body}>
        {button}
      </EmptyHero>
    </div>
  )
}

/**
 * Loads a screen the first time it is shown, and draws it in the same frame every time after. When its code
 * does not come, says why in its place; with `quiet`, for what the page can do without, only `fallback` stays.
 */
export function OnDemand<P extends object>({
  of,
  fallback,
  quiet = false,
  props,
}: {
  of: Chunk<P>
  fallback: ReactNode
  quiet?: boolean
} & (object extends P ? { props?: P } : { props: P })) {
  const { view: C, trouble, again } = useChunk(of)
  if (C) return <C {...(props as P)} />
  return trouble && !quiet ? <TroubleHere trouble={trouble} again={again} /> : fallback
}

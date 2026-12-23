import { type ComponentType, type ReactNode, useCallback, useEffect, useState } from 'react'
import { onBack } from '../api/connection'
import { reloadSaved } from '../state/unsaved'
import { text } from '../text'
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

/** Asks for each of them again, and fails like the first time when one still does not come. */
const mendStyles = () =>
  Promise.all(
    [...broken].map(
      (old) =>
        new Promise<void>((resolve, reject) => {
          const next = document.createElement('link')
          next.rel = 'stylesheet'
          next.crossOrigin = old.crossOrigin
          next.href = old.href
          next.onload = () => resolve()
          next.onerror = () => reject(new Error(`no styles: ${next.href}`))
          broken.delete(old)
          old.replaceWith(next)
        }),
    ),
  )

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
export function preload(of: Chunk) {
  if (!of.ready) bring(of).catch(() => {})
}

const AGAIN_MS = 4000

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

  useEffect(() => {
    if (!wanted || of.ready) return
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
  }, [of, wanted, tries])

  useEffect(() => {
    if (!wanted || trouble !== 'unreachable') return
    const timer = setInterval(() => document.visibilityState === 'visible' && again(), AGAIN_MS)
    const stop = onBack(again)
    return () => {
      clearInterval(timer)
      stop()
    }
  }, [wanted, trouble, again])

  return { view: of.ready, trouble: of.ready ? null : trouble, again }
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
      <button type="button" className="button primary" disabled={busy} onClick={gone ? () => void reload() : again}>
        {gone ? t.reload : t.retry}
      </button>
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

import { type ComponentType, type ReactNode, useEffect, useState } from 'react'

/** A screen in its own chunk. `ready` is set once its code is here. */
export type Chunk = { load: () => Promise<{ default: ComponentType }>; ready: ComponentType | null }

export const chunk = (load: Chunk['load']): Chunk => ({ load, ready: null })

async function fetchChunk(of: Chunk) {
  of.ready = (await of.load()).default
}

/** Fetches the code before it is shown. Failing is fine: showing it asks again. */
export function preload(of: Chunk) {
  if (!of.ready) fetchChunk(of).catch(() => {})
}

/**
 * Loads a screen the first time it is shown, and draws it in the same frame every time after.
 *
 * Not React's `lazy`: once a Suspense fallback has been on screen, React holds the next reveal back until
 * 300 ms have passed. Opening a sheet from a reload went through two of those, which was most of the wait.
 */
export function OnDemand({ of, fallback }: { of: Chunk; fallback: ReactNode }) {
  const [, setState] = useState<Chunk['ready']>(null)
  const C = of.ready
  useEffect(() => {
    if (of.ready) return
    let live = true
    fetchChunk(of).then(
      () => live && setState(() => of.ready),
      (error) =>
        live &&
        setState(() => {
          throw error
        }),
    )
    return () => {
      live = false
    }
  }, [of])
  return C ? <C /> : fallback
}

/** The maps aina.json declares (docs/decisions/79): asking where one stands is what has it made. */
import { useEffect, useState } from 'react'
import { toAinaError } from './api-error'
import { ApiError, get } from './client'
import { passing, pause } from './files'
import type { MapState, WhenMapOptions } from './types'

const askMs = 2000

/** Tells where it stands until it is ready or has failed. */
async function follow(name: string, tell: (at: MapState) => void, signal?: AbortSignal): Promise<MapState> {
  for (;;) {
    signal?.throwIfAborted()
    try {
      const at = await get<MapState>(`map-state/${encodeURIComponent(name)}`)
      signal?.throwIfAborted()
      tell(at)
      if (at.state !== 'preparing') return at
    } catch (e) {
      // The network, or a server that is restarting: it goes by.
      if (!passing(e)) throw e
    }
    await pause(askMs, signal)
  }
}

export async function whenMap(name: string, { onProgress, signal }: WhenMapOptions = {}): Promise<void> {
  const at = await follow(
    name,
    (now) => {
      if (now.progress !== undefined) onProgress?.(now.progress)
    },
    signal,
  )
  if (at.state === 'failed') throw new ApiError({ code: 'not_allowed', message: at.message ?? '' })
}

export function useMap(name: string): MapState {
  const [seen, setSeen] = useState<{ name: string; at: MapState } | null>(null)
  useEffect(() => {
    const stop = new AbortController()
    const tell = (at: MapState) => setSeen({ name, at })
    follow(name, tell, stop.signal).catch((e: unknown) => {
      if (!stop.signal.aborted) tell({ state: 'failed', message: toAinaError(e).message })
    })
    return () => stop.abort()
  }, [name])
  // What was seen under another name says nothing of this one.
  return seen?.name === name ? seen.at : { state: 'preparing' }
}

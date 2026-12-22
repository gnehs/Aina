import { useSyncExternalStore } from 'react'
import type { ProjectId } from '../../domain'

/** A row to point out in the library, asked for from anywhere in Aina. With a `draft` its name opens for editing. */
export type Reveal = { readonly projectId: ProjectId; readonly key: string; readonly draft?: string }

let wanted: Reveal | null = null
const listeners = new Set<() => void>()

/** The library shows it once it is on screen, and takes away a search or filter that would hide it. */
export function reveal(next: Reveal | null) {
  wanted = next
  for (const l of listeners) l()
}

export const useReveal = (): Reveal | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => wanted,
  )

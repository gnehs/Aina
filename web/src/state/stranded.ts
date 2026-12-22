import { useSyncExternalStore } from 'react'

/** Text someone typed that can no longer be saved, kept until they have copied it. */
export type StrandedWork = {
  /** The document, or the table of a database, it was typed in. */
  readonly id: string
  readonly title: string
  /** `gone`: removed from the project, or the node was deleted. `readOnly`: may read but no longer change it. */
  readonly why: 'gone' | 'readOnly'
  readonly text: string
  readonly discard: () => void
}

let works: readonly StrandedWork[] = []
const listeners = new Set<() => void>()

/**
 * What an editor could not save. It lives outside the editors because losing access takes the page the
 * editor is on away too. Null when there is nothing left to keep.
 */
export function keepStranded(id: string, work: StrandedWork | null) {
  const had = works.find((w) => w.id === id)
  if (!had && !work) return
  if (had && work && had.text === work.text && had.why === work.why) return
  works = [...works.filter((w) => w.id !== id), ...(work ? [work] : [])]
  for (const l of listeners) l()
}

export const useStranded = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => works,
  )

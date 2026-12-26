/** Lists whose order is changed in the list itself: by the grip at the end of a line, or the up and down keys on it. */
import { useState } from 'react'
import { text } from '../../../text'
import { useReorder } from '../../reorder'

type Line = { readonly id: string }
type Asked = { readonly id: string; readonly after: string | null }

export const moved = <T extends Line>(list: readonly T[], { id, after }: Asked): readonly T[] => {
  const it = list.find((x) => x.id === id)
  if (!it) return list
  const rest = list.filter((x) => x !== it)
  return rest.toSpliced(rest.findIndex((x) => x.id === after) + 1, 0, it)
}

/**
 * The list in the order asked for, ahead of the server's answer. A move is laid over what is stored until it
 * is settled: by then it is in what is stored, or it failed and the list is back to how things are.
 */
export function useAskedOrder<T extends Line>(
  list: readonly T[],
  send: (id: string, after: string | null) => Promise<unknown>,
) {
  const [asked, setAsked] = useState<readonly Asked[]>([])
  const move = (id: string, after: string | null) => {
    const one = { id, after }
    setAsked((now) => [...now, one])
    void send(id, after).finally(() => setAsked((now) => now.filter((x) => x !== one)))
  }
  return [asked.reduce<readonly T[]>(moved, list), move] as const
}

/** For the `db-sorted` list with a `Grip` in each line that moves, and what a screen reader hears of a move. */
export function useSorting(
  lines: readonly (Line & { readonly name: string })[],
  onMove: (id: string, after: string | null) => void,
) {
  const [said, setSaid] = useState('')
  // Only the grip drags, so that a line still does what it is for and the list scrolls under a finger.
  const { ref } = useReorder({
    axis: 'y',
    grip: '.db-grip',
    keys: '.db-grip',
    holds: false,
    onMove: ({ item, at, of }) => {
      const line = lines.find((x) => x.id === item)
      if (!line) return
      setSaid(text.database.moved(line.name, at, of))
      onMove(item, lines.filter((x) => x !== line)[at - 2]?.id ?? null)
    },
  })
  const status = (
    <p className="visually-hidden" role="status">
      {said}
    </p>
  )
  return [ref, status] as const
}

/** What `useReorder` finds the line by. */
export const sorts = (id: string) => ({ 'data-item': id, 'data-lane': '' })

export function Grip({ label }: { label: string }) {
  return (
    <button type="button" className="db-grip" aria-label={label}>
      <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
        <path d="M4.5 3a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0m4.5 0a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0M4.5 8a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0M9 8a1.25 1.25 0 1 0 2.5 0A1.25 1.25 0 1 0 9 8m-4.5 5a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0m4.5 0a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0" />
      </svg>
    </button>
  )
}

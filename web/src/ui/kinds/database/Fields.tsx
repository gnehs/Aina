/** The list behind the toolbar's fields button: which columns are shown, and the one place their order is changed. */
import { useState } from 'react'
import type { Column, ViewConfig } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { useReorder } from '../../reorder'
import type { ViewPatch } from './session'
import { TypeIcon } from './values'

const t = text.database.fields

type Asked = { readonly column: string; readonly after: string | null }

const moved = (columns: readonly Column[], { column, after }: Asked): readonly Column[] => {
  const it = columns.find((c) => c.id === column)
  if (!it) return columns
  const rest = columns.filter((c) => c !== it)
  return rest.toSpliced(rest.findIndex((c) => c.id === after) + 1, 0, it)
}

/**
 * The columns in the order asked for, ahead of the server's answer. A move is laid over what is stored until it
 * is settled: by then it is in what is stored, or it failed and the list is back to how things are.
 */
export function useAskedOrder(
  columns: readonly Column[],
  send: (column: string, after: string | null) => Promise<unknown>,
) {
  const [asked, setAsked] = useState<readonly Asked[]>([])
  const move = (column: string, after: string | null) => {
    const one = { column, after }
    setAsked((now) => [...now, one])
    void send(column, after).finally(() => setAsked((now) => now.filter((x) => x !== one)))
  }
  return [asked.reduce(moved, columns), move] as const
}

export function Fields({
  columns,
  config,
  editable,
  onView,
  onMove,
}: {
  columns: readonly Column[]
  config: ViewConfig
  editable: boolean
  onView: (patch: ViewPatch) => void
  onMove: (column: string, after: string | null) => void
}) {
  const [said, setSaid] = useState('')
  // Another table's relations are not this one's to order: they come last, and nothing goes after them.
  const own = columns.filter((c) => !c.inverseOf)
  const sortable = editable && own.length > 1
  // Only the grip drags, so that a label still ticks its box and the list scrolls under a finger.
  const reorder = useReorder({
    axis: 'y',
    grip: '.db-field-grip',
    keys: '.db-field-grip',
    holds: false,
    onMove: ({ item, at, of }) => {
      const column = own.find((c) => c.id === item)
      if (!column) return
      setSaid(t.moved(column.name, at, of))
      onMove(item, own.filter((c) => c !== column)[at - 2]?.id ?? null)
    },
  })
  return (
    <>
      <p className="visually-hidden" role="status">
        {said}
      </p>
      <ul ref={reorder.ref} className="db-fields" data-scrolls="">
        {columns.map((c, i) => (
          <li key={c.id} {...(c.inverseOf ? {} : { 'data-item': c.id, 'data-lane': '' })}>
            <label className="db-check-line">
              <input
                type="checkbox"
                checked={i === 0 || !config.hidden.includes(c.id)}
                disabled={i === 0}
                onChange={(e) =>
                  onView({
                    hidden: e.currentTarget.checked
                      ? config.hidden.filter((id) => id !== c.id)
                      : [...config.hidden, c.id],
                  })
                }
              />
              <TypeIcon type={c.type} />
              <span className="db-field-name">{c.name}</span>
            </label>
            {sortable && !c.inverseOf ? (
              <button type="button" className="db-field-grip" aria-label={t.moveOf(c.name)}>
                <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
                  <path d="M4.5 3a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0m4.5 0a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0M4.5 8a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0M9 8a1.25 1.25 0 1 0 2.5 0A1.25 1.25 0 1 0 9 8m-4.5 5a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0m4.5 0a1.25 1.25 0 1 0 2.5 0 1.25 1.25 0 1 0-2.5 0" />
                </svg>
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  )
}

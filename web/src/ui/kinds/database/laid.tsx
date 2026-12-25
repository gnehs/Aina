import { AinaIcon } from '@aina/ui'
/** What the views that are not a table share: naming a row, moving it by keyboard, and rows that have no date. */
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { type Column, cellText, type OptionColor, type TableRow } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { showDate } from './values'

const t = text.database

export type LaidProps = {
  readonly rows: readonly TableRow[]
  readonly columns: readonly Column[]
  readonly editable: boolean
  readonly compact: boolean
  readonly onOpen: (rowId: string) => void
  /** Nothing is dragged or moved by key: inside something else that scrolls, a press and a drag is how it does. */
  readonly still?: boolean
}

export const titleOf = (row: TableRow, [first]: readonly Column[]) =>
  (first && cellText(row.cells[first.id], first)) || t.untitled

/** Rows a view by date has no place for. */
export function Undated({ rows, columns, onOpen }: Pick<LaidProps, 'rows' | 'columns' | 'onOpen'>) {
  if (rows.length === 0) return null
  const items = rows.map((row) => ({ id: row.id, title: titleOf(row, columns) }))
  return (
    <Popover presentation="auto">
      <PopoverTrigger className="aina-button db-undated" data-small="" data-variant="ghost">
        {t.views.undated(rows.length)}
        <AinaIcon name="alt-arrow-down" />
      </PopoverTrigger>
      <PopoverContent className="aina-popover db-popover" align="end" sideOffset={6}>
        <PopoverTitle className="aina-popover-title">{t.views.undated(rows.length)}</PopoverTitle>
        <RowList items={items} onOpen={onOpen} />
      </PopoverContent>
    </Popover>
  )
}

const LISTED = 100
/** A long list is cut: a filter finds what is further down. */
export function RowList({
  items,
  onOpen,
  cut = t.views.listCut,
}: {
  items: readonly {
    readonly id: string
    readonly title: string
    readonly time?: string | undefined
    readonly color?: OptionColor | undefined
    readonly from?: string | undefined
  }[]
  onOpen: (id: string) => void
  /** How it says how many it left out. */
  cut?: (left: number) => string
}) {
  return (
    <>
      <ul className="db-row-list">
        {items.slice(0, LISTED).map((item) => (
          <li key={item.id}>
            <button type="button" className="db-goto" onClick={() => onOpen(item.id)}>
              {item.color ? <i className="db-dot" aria-hidden="true" data-color={item.color} /> : null}
              {item.time ? <span className="db-event-time">{item.time}</span> : null}
              <span className="db-goto-name">{item.title}</span>
              {item.from ? <span className="db-goto-from">{item.from}</span> : null}
            </button>
          </li>
        ))}
      </ul>
      {items.length > LISTED ? <p className="db-note">{cut(items.length - LISTED)}</p> : null}
    </>
  )
}

/** Says where a row went, and keeps the focus on it: in its new place it is another element. */
export function useMoved(root: RefObject<HTMLElement | null>) {
  const [said, setSaid] = useState('')
  const follow = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!follow.current) return
    const el = root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(follow.current)}"]`)
    if (!el) return
    follow.current = null
    el.focus({ preventScroll: true })
  })
  return {
    said: (
      <p className="visually-hidden" role="status">
        {said}
      </p>
    ),
    moved(rowId: string, title: string, value: string) {
      follow.current = rowId
      setSaid(t.views.moved(title, showDate(value)))
    },
  }
}

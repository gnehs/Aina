/**
 * The table view as a doc shows it: to read, and to press a row of. The page's grid works by arrow keys, a
 * selection and the clipboard, which are the doc editor's here.
 */

import { useLayoutEffect, useRef } from 'react'
import type { Column, TableRow, ViewConfig } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import type { BlockMemory } from '../doc/embeds'
import { BodyMark } from './body'
import { titleOf } from './laid'
import { layoutFor, widthOf } from './layout'
import { CellContent, TypeIcon } from './values'

export function EmbedTable({
  label,
  columns,
  shown,
  rows,
  config,
  compact,
  memory,
  onOpen,
}: {
  label: string
  /** Every column: a row is named by the first of these. */
  columns: readonly Column[]
  shown: readonly Column[]
  rows: readonly TableRow[]
  config: ViewConfig
  compact: boolean
  memory: BlockMemory
  onOpen: (rowId: string) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (scroller.current && memory.left) scroller.current.scrollLeft = memory.left
  }, [memory])
  const layout = layoutFor(compact)
  const widths = shown.map((c, i) => widthOf(c, i === 0, config, layout))
  return (
    // biome-ignore lint/a11y/useSemanticElements: a region that scrolls sideways, so a keyboard can reach all of it
    <div
      className="db-embed-scroll"
      ref={scroller}
      role="region"
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
      tabIndex={0}
      onScroll={(e) => {
        memory.left = e.currentTarget.scrollLeft
      }}
    >
      <table className="db-embed-table" style={{ inlineSize: widths.reduce((a, b) => a + b, 0) }}>
        <colgroup>
          {shown.map((c, i) => (
            <col key={c.id} style={{ inlineSize: widths[i] }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {shown.map((c) => (
              <th key={c.id} scope="col">
                <span className="db-embed-head-cell">
                  <TypeIcon type={c.type} />
                  <span>{c.name}</span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            // The button in the first cell is the way there by keyboard: its press comes up to here too.
            <tr key={row.id} data-row={row.id} onClick={() => onOpen(row.id)}>
              {shown.map((c, i) =>
                i === 0 ? (
                  <th key={c.id} scope="row">
                    <button
                      type="button"
                      className="db-embed-row"
                      aria-label={titleOf(row, columns) === text.database.untitled ? text.database.untitled : undefined}
                    >
                      <CellContent value={row.cells[c.id]} column={c} />
                      <BodyMark rowId={row.id} />
                    </button>
                  </th>
                ) : (
                  <td key={c.id}>
                    <CellContent value={row.cells[c.id]} column={c} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

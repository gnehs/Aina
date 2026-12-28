/** The rows as cards, with a picture where a file column gives one. */

import { type CSSProperties, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { type Column, isBlank, type TableRow } from '../../../../../server/src/kinds/database/model'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { FileIcon } from '../../files/fileIcon'
import { BodyMark } from './body'
import { type LaidProps, titleOf } from './laid'
import { FileThumb, filesIn, isPicture, Pictured, pictureUrl } from './linked'
import { CellContent } from './values'

const GAP = 14
const PAD = 16
/** Values a card says besides the row's name. */
const FIELDS = 3
const FIELD = 26

/**
 * Only the cards near the visible part are in the page. They share one height, the way the table's rows
 * do, which is what makes their places computable.
 */
export function Gallery({
  projectId,
  rows,
  columns,
  shown,
  cover,
  compact,
  onOpen,
}: Omit<LaidProps, 'editable'> & {
  projectId: ProjectId
  /** The columns that are not hidden: what a card may say about its row. */
  shown: readonly Column[]
  cover: Column | undefined
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState({ across: 4, width: 220, line: 0, lines: 4 })
  const picture = cover ? (compact ? 110 : 150) : 0
  const fields = shown.slice(1).filter((c) => c.id !== cover?.id)
  const height = picture + 46 + Math.min(FIELDS, fields.length) * FIELD
  const measure = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const room = el.clientWidth - PAD * 2
    const across = Math.max(1, Math.floor((room + GAP) / ((compact ? 150 : 210) + GAP)))
    const next = {
      across,
      width: Math.floor((room - GAP * (across - 1)) / across),
      line: Math.max(0, Math.floor((el.scrollTop - PAD) / (height + GAP)) - 1),
      lines: Math.ceil(el.clientHeight / (height + GAP)) + 3,
    }
    setSeen((v) =>
      v.across === next.across && v.width === next.width && v.line === next.line && v.lines === next.lines ? v : next,
    )
  }, [height, compact])
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [measure])

  const { across, width } = seen
  const first = seen.line * across
  return (
    <div className="db-gallery" ref={scroller} onScroll={() => flushSync(measure)}>
      <ul
        className="db-cards"
        aria-label={text.database.views.cards(rows.length)}
        style={{ blockSize: PAD * 2 + Math.ceil(rows.length / across) * (height + GAP) - GAP }}
      >
        {rows.slice(first, first + seen.lines * across).map((row, i) => (
          <li
            key={row.id}
            style={
              {
                inlineSize: width,
                blockSize: height,
                insetBlockStart: PAD + Math.floor((first + i) / across) * (height + GAP),
                insetInlineStart: PAD + ((first + i) % across) * (width + GAP),
                '--cover': `${picture}px`,
              } as CSSProperties
            }
          >
            <Card
              projectId={projectId}
              row={row}
              title={titleOf(row, columns)}
              fields={fields}
              cover={cover}
              onOpen={onOpen}
            />
          </li>
        ))}
      </ul>
    </div>
  )
}

function Card({
  projectId,
  row,
  title,
  fields,
  cover,
  onOpen,
}: {
  projectId: ProjectId
  row: TableRow
  title: string
  fields: readonly Column[]
  cover: Column | undefined
  onOpen: (rowId: string) => void
}) {
  const files = cover ? filesIn(row.cells[cover.id], cover) : []
  const picture = files.find(isPicture)
  const said = fields.flatMap((column) => {
    const value = row.cells[column.id]
    return value === undefined || isBlank(value, column) ? [] : [{ column, value }]
  })
  return (
    <button
      type="button"
      className="db-card"
      data-at={cover ? `${row.id}|${cover.id}` : undefined}
      onClick={() => onOpen(row.id)}
    >
      {cover ? (
        <span className="db-cover">
          {picture ? (
            <Pictured src={pictureUrl(projectId, picture)} otherwise={<FileIcon family="image" size={20} />} />
          ) : files[0] ? (
            <FileThumb projectId={projectId} file={files[0]} size={40} />
          ) : null}
        </span>
      ) : null}
      <span className="db-card-title">
        {title}
        <BodyMark rowId={row.id} />
      </span>
      {said.slice(0, FIELDS).map(({ column, value }) => (
        <span key={column.id} className="db-card-field">
          <span className="visually-hidden">{column.name}</span>
          <CellContent value={value} column={column} />
        </span>
      ))}
    </button>
  )
}

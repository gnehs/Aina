import { useState } from 'react'
import { type CellValue, type Column, cellText } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { CopyField } from '../../share/parts'
import { fits } from './rules'
import type { CellClash, Refusal, RowClash, TableSession } from './session'

const t = text.database

/** What the person may still do with what they typed: put it in the cell, or copy it when it has no place there. */
export function CellClashCard({ clash, session }: { clash: CellClash; session: TableSession }) {
  const c = t.clash
  const { theirs, column } = clash
  const show = (v: CellValue | null, of: Column) => cellText(v ?? undefined, of) || t.empty
  const mine = show(clash.mine, column)
  const why = () => {
    if ('gone' in theirs) return theirs.gone === 'row' ? c.rowGone(clash.who) : c.columnGone
    if (fits(clash.mine, column, theirs)) return c.changed(clash.who)
    return theirs.column.type === column.type ? c.optionGone : c.retyped(t.types[theirs.column.type])
  }
  return (
    <li className="db-clash">
      <p className="db-clash-title">{c.title(clash.label || t.untitled, column.name)}</p>
      <p>{why()}</p>
      {'gone' in theirs || !fits(clash.mine, column, theirs) ? (
        <>
          <CopyField label={c.mine} value={mine} copyLabel={c.copy} multiline />
          <div className="db-clash-actions">
            <button type="button" className="button small" onClick={() => session.resolve(clash, 'theirs')}>
              {c.dismiss}
            </button>
          </div>
        </>
      ) : (
        <>
          <dl className="db-clash-versions">
            <div>
              <dt>{c.mine}</dt>
              <dd>{mine}</dd>
            </div>
            <div>
              <dt>{c.theirs}</dt>
              <dd>{show(theirs.value, theirs.column)}</dd>
            </div>
          </dl>
          <div className="db-clash-actions">
            <button type="button" className="button small" onClick={() => session.resolve(clash, 'theirs')}>
              {c.keepTheirs}
            </button>
            <button type="button" className="button small primary" onClick={() => session.resolve(clash, 'mine')}>
              {c.keepMine}
            </button>
          </div>
        </>
      )}
    </li>
  )
}

export function RowClashCard({
  clash,
  onKeep,
  onDelete,
}: {
  clash: RowClash
  onKeep: () => void
  onDelete: () => void
}) {
  const c = t.clash
  return (
    <li className="db-clash">
      <p className="db-clash-title">{c.rowTitle(clash.label || t.untitled)}</p>
      <p>{c.rowChanged(clash.who)}</p>
      <dl className="db-clash-versions">
        {clash.changed.map(({ column, value }) => (
          <div key={column.id}>
            <dt>{c.nowIs(column.name)}</dt>
            <dd>{cellText(value ?? undefined, column) || t.empty}</dd>
          </div>
        ))}
      </dl>
      <div className="db-clash-actions">
        <button type="button" className="button small" onClick={onKeep}>
          {c.keepRow}
        </button>
        <button type="button" className="button small db-danger" onClick={onDelete}>
          {c.deleteRow}
        </button>
      </div>
    </li>
  )
}

/** Something the server would not have. It stands in the way of nothing else: try again, take it along, or let it go. */
export function RefusedCard({ refusal, session }: { refusal: Refusal; session: TableSession }) {
  const c = t.refused
  const { step, message, rows, cells, partly } = refusal
  const [copied, setCopied] = useState<boolean | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(session.refusedText(step))
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <li className="db-clash">
      <p className="db-clash-title">{c.title(t.undo.deeds[step.deed], cells ? c.cells(cells) : c.rows(rows))}</p>
      <p>{message}</p>
      <p>
        {partly ? c.partly : null}
        {c.rest}
      </p>
      <div className="db-clash-actions">
        {cells ? (
          <button type="button" className="button small" onClick={() => void copy()}>
            {c.copy}
          </button>
        ) : null}
        <button type="button" className="button small" onClick={() => session.abandon(step)}>
          {c.drop}
        </button>
        <button type="button" className="button small primary" onClick={() => session.again(step)}>
          {c.retry}
        </button>
        <span className="db-clash-said" role="status">
          {copied === null ? '' : copied ? c.copied : c.copyFailed}
        </span>
      </div>
    </li>
  )
}

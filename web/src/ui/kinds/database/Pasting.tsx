import { Button, Inline } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
/** Copying cells out of the table and pasting into it, with what did not fit put before the person. */
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { type RefObject, useState } from 'react'
import { type Column, idsOf, isLink, limits, type Ref } from '../../../../../server/src/kinds/database/model'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { notify } from '../../../state/feedback'
import { text } from '../../../text'
import { type Clip, copyCells, type Grabbed, putCells, readClip } from './clipboard'
import type { Area, GridHandle } from './Grid'
import { refOfFile } from './linked'
import type { TableLook } from './look'
import { type Cut, carried, layOut, type Miss, most, namesIn, readSpots, type Spot } from './paste'
import { writable } from './rules'
import type { Step } from './steps'

const t = text.database.paste
const SHOWN = 100
/** The server takes this many names at a time. */
const NAMES = 5000

type Report = {
  readonly placed: number
  readonly missed: readonly Miss[]
  readonly cut: Cut
  /** The row each line of the paste went to, from `line` on. */
  readonly line: number
  readonly rowIds: readonly string[]
}

/** The rows of the table a relation points at, or the files of the library, that go by one of these names. */
async function lookUp(projectId: ProjectId, column: Column, names: ReadonlySet<string>): Promise<readonly Ref[]> {
  if (column.type === 'file') {
    const r = await api.call('files.list', { projectId, limit: 20_000 })
    return r.unchanged ? [] : r.files.map(refOfFile)
  }
  const { to, target: table } = column
  if (!to || !table) return []
  const refs: Ref[] = []
  const all = [...names]
  for (let i = 0; i < all.length; i += NAMES) {
    const named = all.slice(i, i + NAMES)
    const { rows } = await api.call('database.linkable', { projectId, nodeId: to.node, table, named })
    refs.push(...rows.map(({ id, name }) => ({ id, name })))
  }
  return refs
}

export function usePasting({
  projectId,
  nodeId,
  look,
  grid,
  shown,
  onUndo,
}: {
  projectId: ProjectId
  nodeId: string
  look: TableLook
  grid: RefObject<GridHandle | null>
  shown: readonly Column[]
  onUndo: (step: Step) => void
}) {
  const { session } = look
  const [report, setReport] = useState<Report | null>(null)
  /** The row a paste asked for from its menu begins at. */
  const [asking, setAsking] = useState<string | null>(null)

  const grabbed = ({ rows, columns }: Pick<Area, 'rows' | 'columns'>): Grabbed => ({
    projectId,
    nodeId,
    columns,
    rows: rows.map((r) => columns.map((c) => r.cells[c.id] ?? null)),
  })
  const atOf = ({ rows: [row], columns: [column] }: Area) => (row && column ? { row: row.id, col: column.id } : null)
  const clear = (area: Area, deed: 'clear' | 'cut' = 'clear') =>
    look.fill(
      area.rows.flatMap((r) => area.columns.filter(writable).map((column) => ({ rowId: r.id, column, value: null }))),
      session.step(deed, atOf(area)),
    )

  /** Fills in what can be read. The names in it have been looked up: `known` has more of them than the columns do. */
  const place = (spots: readonly Spot[], rowIds: readonly string[], line: number, known: Known, step: Step) => {
    const columns = new Map(
      session.snapshot().columns.map((c) => {
        const more = known.get(c.id)
        const had = new Set(c.refs?.map((r) => r.id))
        return [c.id, more ? { ...c, refs: [...(c.refs ?? []), ...more.filter((r) => !had.has(r.id))] } : c]
      }),
    )
    const { placed, missed } = readSpots(spots, columns)
    for (const [columnId, refs] of known) {
      const used = new Set(placed.flatMap((p) => (p.column.id === columnId ? idsOf(p.value ?? []) : [])))
      session.pick(
        columnId,
        refs.filter((r) => used.has(r.id)),
      )
    }
    const now = new Map(session.snapshot().columns.map((c) => [c.id, c]))
    look.fill(
      placed.flatMap(({ line: at, column, value }) => {
        const rowId = rowIds[at - line]
        return rowId ? [{ rowId, column: now.get(column.id) ?? column, value }] : []
      }),
      step,
    )
    return { placed: placed.length, missed }
  }

  const paste = async (clip: Clip, area: Pick<Area, 'line' | 'rows' | 'columns'>) => {
    const { rows, total } = look.snapshot()
    const first = shown.findIndex((c) => c.id === area.columns[0]?.id)
    const target = { projectId, nodeId, line: area.line, columns: shown.slice(first) }
    if (clip.words.length > most.rows) return notify(t.tooMany(most.rows), { type: 'warning' })
    if (clip.words.flat().reduce((n, s) => n + s.length, 0) > most.chars) return notify(t.tooLong, { type: 'warning' })
    const { spots, down, across, cut } = layOut(clip, {
      ...target,
      height: area.rows.length || 1,
      width: area.columns.length,
    })
    const there = rows.slice(area.line, area.line + down).map((r) => r.id)
    const added = down - there.length
    if (total + added > limits.rows) return notify(t.full(limits.rows), { type: 'warning' })

    const known = new Map(carried(spots))
    try {
      for (const [columnId, names] of namesIn(spots)) {
        const column = shown.find((c) => c.id === columnId)
        if (column) known.set(columnId, [...(known.get(columnId) ?? []), ...(await lookUp(projectId, column, names))])
      }
    } catch {
      return notify(t.lookupFailed, { type: 'error' })
    }

    const [row, column] = [there[0], target.columns[0]]
    const step = session.step('paste', row && column ? { row, col: column.id } : null)
    const rowIds = [...there, ...look.append(added, step)]
    const { placed, missed } = place(spots, rowIds, area.line, known, step)
    const [from, to, right] = [rowIds[0], rowIds.at(-1), target.columns[across - 1]]
    if (from && to && column && right) grid.current?.select({ row: from, col: column.id }, { row: to, col: right.id })
    if (missed.length || cut.words.length) return setReport({ placed, missed, cut, line: area.line, rowIds })
    if (placed > 1 || added) {
      const action = { label: text.database.undo.button, onAction: () => onUndo(step) }
      notify(t.done(placed, added), { type: 'success', duration: 8000, action })
    }
  }

  const addOptions = async ({ missed, line, rowIds }: Report) => {
    const wanted = optionsIn(missed)
    const step = session.step('paste')
    const ops = [...wanted].map(([column, names]) => ({ op: 'add_options' as const, column, options: [...names] }))
    if (!(await session.change(ops, step))) return
    const again = missed.filter((m) => m.names.length > 0)
    const rest = missed.filter((m) => m.names.length === 0)
    const { missed: still, placed } = place(again, rowIds, line, new Map(), step)
    setReport((r) => r && { ...r, placed: r.placed + placed, missed: [...rest, ...still] })
    if (!rest.length && !still.length) setReport(null)
  }

  return {
    clear,
    onClipboard(what: 'copy' | 'cut' | 'paste', e: ClipboardEvent, editable: boolean) {
      const area = grid.current?.area()
      const data = e.clipboardData
      if (!data || !area || (what !== 'copy' && !editable)) return
      if (what !== 'paste') {
        if (!area.rows.length) return
        e.preventDefault()
        putCells(data, grabbed(area))
        if (what === 'cut') clear(area, 'cut')
        return
      }
      e.preventDefault()
      const clip = readClip(data)
      if (clip) void paste(clip, area)
      else notify(t.nothing, { type: 'warning' })
    },
    copyRow(rowId: string) {
      const row = session.row(rowId)
      const done = row !== null && copyCells(grabbed({ rows: [row], columns: shown }))
      notify(done ? t.copied : t.copyFailed, { type: done ? 'success' : 'warning' })
    },
    askFrom: (rowId: string) => setAsking(rowId),
    dialogs: (
      <>
        <PasteHere
          open={asking !== null}
          onClose={() => setAsking(null)}
          onPaste={(clip) => {
            setAsking(null)
            // Where the row is now: others may have added some above it meanwhile.
            const line = look.snapshot().rows.findIndex((r) => r.id === asking)
            if (line === -1) notify(t.nowhere, { type: 'warning' })
            else void paste(clip, { line, rows: [], columns: shown.slice(0, 1) })
          }}
        />
        <Missed report={report} onClose={() => setReport(null)} onAddOptions={addOptions} />
      </>
    ),
  }
}

type Known = ReadonlyMap<string, readonly Ref[]>

function optionsIn(missed: readonly Miss[]): ReadonlyMap<string, ReadonlySet<string>> {
  const wanted = new Map<string, Set<string>>()
  for (const { column, names } of missed) {
    for (const name of names) wanted.set(column.id, (wanted.get(column.id) ?? new Set()).add(name.trim()))
  }
  return wanted
}

/** Where there is no paste command to give: on a phone, and from a menu, since a page may not read the clipboard by itself. */
function PasteHere({ open, onClose, onPaste }: { open: boolean; onClose: () => void; onPaste: (clip: Clip) => void }) {
  return (
    <Dialog presentation="auto" open={open} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="aina-dialog db-pasting" initialFocus="textarea">
        <form
          className="aina-form"
          onSubmit={(e) => {
            e.preventDefault()
            const typed = String(new FormData(e.currentTarget).get('cells') ?? '')
            const clip = readClip({ getData: (type) => (type === 'text/plain' ? typed : '') })
            if (clip) onPaste(clip)
          }}
        >
          <div>
            <DialogTitle className="aina-dialog-title">{t.title}</DialogTitle>
            <DialogDescription className="aina-dialog-description">{t.hint}</DialogDescription>
          </div>
          <textarea
            name="cells"
            className="aina-input db-paste-box"
            {...noAutofill}
            aria-label={t.box}
            placeholder={t.box}
            rows={5}
            onPaste={(e) => {
              // The box itself would keep only the words.
              const clip = readClip(e.clipboardData)
              if (!clip) return
              e.preventDefault()
              onPaste(clip)
            }}
          />
          <Inline end>
            <DialogClose className="aina-button">{t.cancel}</DialogClose>
            <Button type="submit" variant="primary">
              {t.submit}
            </Button>
          </Inline>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const reasonOf = ({ why, column, names }: Miss) =>
  why === 'tooLong' && isLink(column)
    ? text.database.links.full
    : why === 'format' || (why === 'option' && names.length === 0)
      ? text.database.edit.bad[column.type]
      : t.why[why]

function Missed({
  report,
  onClose,
  onAddOptions,
}: {
  report: Report | null
  onClose: () => void
  onAddOptions: (report: Report) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const { placed = 0, missed = [], cut } = report ?? {}
  const options = [...optionsIn(missed).values()].reduce((n, names) => n + names.size, 0)
  return (
    <Dialog presentation="auto" open={report !== null} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="aina-dialog db-pasting">
        <DialogTitle className="aina-dialog-title">
          {t.missedTitle(missed.length + (cut?.words.length ?? 0))}
        </DialogTitle>
        <DialogDescription className="aina-dialog-description">
          {placed ? t.missedHint(placed) : t.missedAll}
        </DialogDescription>
        <ul className="db-missed">
          {missed.slice(0, SHOWN).map((m) => (
            <li key={`${m.line} ${m.column.id}`}>
              <span className="db-missed-where">{t.where(m.line + 1, m.column.name)}</span>
              <span className="db-missed-words">{m.words}</span>
              <span className="db-missed-why">{reasonOf(m)}</span>
            </li>
          ))}
          {missed.length > SHOWN ? <li>{t.more(missed.length - SHOWN)}</li> : null}
          {cut?.words.length ? <li>{t.cut(cut.columns, text.joins.list(cut.words.slice(0, 20)))}</li> : null}
        </ul>
        <Inline end>
          {options && report ? (
            <Button
              disabled={busy}
              onClick={() => {
                setBusy(true)
                void onAddOptions(report).finally(() => setBusy(false))
              }}
            >
              {t.addOptions(options)}
            </Button>
          ) : null}
          <DialogClose className="aina-button" data-variant="primary">
            {t.close}
          </DialogClose>
        </Inline>
      </DialogContent>
    </Dialog>
  )
}

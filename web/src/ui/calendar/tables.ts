/** The tables this tab's calendars have opened, and dragging on them: `moves.ts` with the real tables behind it. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { isReadOnly, type ProjectId } from '../../domain'
import { notify } from '../../state/feedback'
import { hold } from '../../state/unsaved'
import { getWorkspace, useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { useTryAgain } from '../hooks'
import { follow } from '../kinds/database/embedded'
import type { TableSession, TableState, Travelled } from '../kinds/database/session'
import { heldSession, sessionFor } from '../kinds/database/sessions'
import type { Step } from '../kinds/database/steps'
import type { Opened, Source } from './items'
import { type CellWrite, createMover, type Dropped, type Move } from './moves'

const t = text.calendar

export const sessionOf = ({ projectId, nodeId, tableId, table }: Source) =>
  sessionFor(projectId, nodeId, { id: tableId, name: table })

/** Every table opened from a calendar in this tab. Its session is kept, so coming back still shows what it has. */
const touched = new Map<string, Source>()
const listeners = new Set<() => void>()
let version = 0
export function touch(source: Source) {
  if (touched.has(source.tableId)) return
  touched.set(source.tableId, source)
  version++
  for (const l of listeners) l()
}
const subscribeTouched = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** Whether rows may be written, as the database's own page has it. */
export function maySave({ projectId }: Source): boolean {
  const project = getWorkspace().projects.find((p) => p.id === projectId)
  return !!project && !isReadOnly(project)
}

export const toastOf = (move: Move) => `calendar move ${move.source.tableId} ${move.rowId} ${move.column}`
const why: Record<Dropped, (name: string) => string> = {
  changed: t.changed,
  gone: t.gone,
  'column-gone': t.columnGone,
  'table-gone': t.tableGone,
  'read-only': t.readOnly,
}

export const mover = createMover({
  table(source) {
    const session = sessionOf(source)
    touch(source)
    return {
      ready: () => session.ready,
      missing: () => session.snapshot().phase === 'missing',
      open: async () => (await session.open()) && (session.ready || session.snapshot().phase === 'missing'),
      editable: () => maySave(source),
      has: (id) => session.snapshot().columns.some((c) => c.id === id && c.type === 'date'),
      row: (rowId) => session.row(rowId)?.cells ?? null,
      write(rowId, writes) {
        session.setEditable(true)
        const step = putDates(session, rowId, writes)
        return () => void takeBack(source, rowId, writes, step)
      },
    }
  },
  dropped: (move, reason) => notify(why[reason](move.name), { id: toastOf(move), type: 'warning', duration: 9000 }),
})

function putDates(session: TableSession, rowId: string, writes: readonly CellWrite[]): Step {
  const { columns } = session.snapshot()
  const dates = writes.flatMap(({ column: id, value, seen }) => {
    const column = columns.find((c) => c.id === id)
    return column ? [{ column, value, seen }] : []
  })
  const step = session.step('dates')
  const look = session.look(null)
  look.editDates(rowId, dates, step)
  look.close()
  return step
}

/**
 * What is in the history is undone there. What is not yet, or cannot be while the server is out of reach, is put
 * back by one more change: that shows at once, and is saved like any other.
 */
async function takeBack(source: Source, rowId: string, writes: readonly CellWrite[], step: Step) {
  const session = sessionOf(source)
  const again = () => void takeBack(source, rowId, writes, step)
  if (step.changes.length > 0) {
    const went = await undo(source, step)
    if (went.kind !== 'waiting' && went.kind !== 'unsure') return void undone(went, again)
  }
  const cells = session.row(rowId)?.cells
  if (maySave(source) && cells && writes.every((w) => cells[w.column] === w.value))
    putDates(
      session,
      rowId,
      writes.map(({ column, value, seen }) => ({ column, value: seen, seen: value })),
    )
  else undone({ kind: session.unsaved() ? 'waiting' : 'nothing' }, again)
}

export async function undo(source: Source, step: Step): Promise<Travelled> {
  const look = sessionOf(source).look(null)
  const went = await look.undo(step)
  look.close()
  return went
}

/** Whether an undo did happen. What kept it from that is said, with another go at it where a later one may do. */
export function undone(went: Travelled, again: () => void): boolean {
  const u = text.database.undo
  const say = (title: string, more: Parameters<typeof notify>[1] = {}) => {
    notify(title, { id: 'calendar undo', type: 'warning', duration: 9000, ...more })
    return false
  }
  switch (went.kind) {
    case 'done':
    case 'dropped':
      return true
    case 'nothing':
      return say(u.nothing, { type: 'info' })
    case 'waiting':
      return say(u.waiting, { description: u.waitingHint, action: { label: u.button, onAction: again } })
    case 'unsure':
      return say(u.unsure(u.deeds[went.step.deed]))
    case 'refused': {
      const who = text.joins.list(went.who)
      const title = (went.partly ? u.refusedPartly : u.refused)(u.deeds[went.step.deed], 'undo')
      return say(title, { description: went.rule ?? (went.partly ? u.partly(who) : u.refusedWhy(who)) })
    }
  }
}

// A date still on its way into a table is unsaved like any other change.
hold({
  unsaved: () => mover.waiting().size > 0,
  send: () => mover.retry(),
  sendAll: () => mover.retry(),
})

export type OpenedTable = Opened & { readonly source: Source; readonly state: TableState }

const having = (ids: ReadonlySet<string>, id: string, yes: boolean): ReadonlySet<string> =>
  ids.has(id) === yes ? ids : new Set(yes ? [...ids, id] : [...ids].filter((x) => x !== id))

/**
 * The tables of these projects that speak for themselves on the calendar: those opened here that have been
 * read since the calendar was drawn, and any with changes that are not saved. They are kept up to date.
 */
export function useOpenedTables(
  projects: readonly ProjectId[],
  sources: readonly Source[],
): ReadonlyMap<string, OpenedTable> {
  useSyncExternalStore(subscribeTouched, () => version)
  // A role that changes moves no clock, and says whether what waits may still be written.
  const writable = useWorkspace((s) =>
    s.projects
      .filter((p) => projects.includes(p.id) && !isReadOnly(p))
      .map((p) => p.id)
      .join(),
  )
  const clocks = useWorkspace((s) => s.clocks)
  const moved = projects.map((id) => clocks[id] ?? 0).join()
  // What was changed on the database's own page and not saved yet shows here too. One that is not on the
  // calendar any more, because it was deleted for one, is asked for nothing once nothing of it waits.
  const unsaved = (s: Source) => heldSession(s.tableId)?.unsaved() ?? false
  const mine = new Map(
    [
      ...[...touched.values()].filter((s) => projects.includes(s.projectId) && unsaved(s)),
      ...sources.filter((s) => touched.has(s.tableId) || unsaved(s)),
    ].map((s) => [s.tableId, s]),
  )
  const key = [...mine.keys()].sort().join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key says which they are
  const tables = useMemo(() => [...mine.values()].map((source) => ({ source, session: sessionOf(source) })), [key])
  // It stays once what waited is saved: what was answered before that still has it as it was.
  useEffect(() => {
    for (const { source } of tables) touch(source)
  }, [tables])

  const seen = useRef<readonly TableState[]>([])
  const states = useSyncExternalStore(
    (changed) => {
      const stops = tables.map(({ session }) => session.subscribe(changed))
      return () => {
        for (const stop of stops) stop()
      }
    },
    () => {
      const now = tables.map(({ session }) => session.snapshot())
      if (now.length !== seen.current.length || now.some((s, i) => s !== seen.current[i])) seen.current = now
      return seen.current
    },
  )

  const [read, setRead] = useState<ReadonlySet<string>>(new Set())
  const [unanswered, setUnanswered] = useState<ReadonlySet<string>>(new Set())
  /** Each by itself: one that is slow to answer keeps no other from the calendar. */
  const ask = () => {
    for (const { source, session } of tables) {
      session.setEditable(maySave(source))
      void follow(session, clocks[source.projectId] ?? 0).then((answered) => {
        setUnanswered((had) => having(had, source.tableId, !answered))
        if (answered) setRead((had) => having(had, source.tableId, true))
      })
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when a clock moves or a table joins
  useEffect(ask, [tables, moved, writable])
  useTryAgain(
    tables.some(({ source }) => unanswered.has(source.tableId)),
    ask,
  )
  useEffect(
    () => () => {
      for (const { session } of tables) session.flush()
    },
    [tables],
  )

  const opened = useMemo(() => {
    const out = new Map<string, OpenedTable>()
    tables.forEach(({ source, session }, i) => {
      const state = states[i]
      if (state?.phase !== 'ready') return
      if (!read.has(source.tableId) && !session.unsaved()) return
      out.set(source.tableId, { source, state, columns: state.columns, views: state.views, rows: session.allRows() })
    })
    return out
  }, [tables, states, read])
  // One that has spoken for itself goes on doing so when all of it is saved. One that comes back is read first.
  useEffect(() => {
    setRead((had) => {
      const now = tables.map((x) => x.source.tableId).filter((id) => had.has(id) || opened.has(id))
      return now.length === had.size && now.every((id) => had.has(id)) ? had : new Set(now)
    })
  }, [tables, opened])
  return opened
}

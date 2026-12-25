/** A project's calendar (decision 68): the month or the list of what is on, and what can be done with it. */
import '../kinds/database/database.css'
import './calendar.css'
import { AinaIcon, Button, IconButton, Loading, SegmentedControl } from '@aina/ui'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { type DayRange, eventsOf } from '../../../../server/src/kinds/database/events'
import { isReadOnly, type NodeId, type Project, type ProjectId } from '../../domain'
import { notify, takeBack } from '../../state/feedback'
import { navigate, useRoute } from '../../state/router'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { dataAttrs } from '../dom'
import { useMediaQuery, useToday, useTryAgain } from '../hooks'
import { type Dates, monthFrom, today as todayNow } from '../kinds/database/dates'
import { Month, type MonthWords } from '../kinds/database/Month'
import { type CalendarItem, spanOf, touches } from '../kinds/database/month-layout'
import { unsaved } from '../kinds/database/useFollow'
import { showDate } from '../kinds/database/values'
import { Agenda, type Shown } from './Agenda'
import {
  databasesOf,
  daysOf,
  firstSpan,
  type Item,
  itemId,
  itemsOf,
  listRange,
  monthCells,
  monthRange,
  type Source,
  widen,
} from './items'
import { moveOf } from './moves'
import { OpenItem, type What } from './OpenItem'
import { type Mode, recallMode, recallTableAdded, rememberMode, rememberTableAdded } from './prefs'
import { mover, sessionOf, toastOf, undo, undone, useOpenedTables } from './tables'
import { type Addable, useCalendar } from './useCalendar'

const t = text.calendar

const words: MonthWords = {
  day: t.day,
  addOn: t.addOn,
  moreOn: t.moreOn,
  listCut: t.listCut,
  nothing: t.nothingDay,
  allDay: t.allDay,
}

export default function CalendarPage() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'calendar' ? s.projects.find((p) => p.id === route.projectId) : null,
  )
  const projects = useMemo(() => (project ? [project] : []), [project])
  return project ? <Calendar key={project.id} calendar={project.id} projects={projects} /> : null
}

/** The window that is up, and what it was asked for. */
type Opening = { readonly source: Source; readonly what: What }

/** `calendar`: whose it is. `projects`: what is on it. Everything done to an item goes by its own project. */
function Calendar({ calendar, projects }: { calendar: ProjectId; projects: readonly Project[] }) {
  const ids = useMemo(() => projects.map((p) => p.id), [projects])
  const writable = useMemo(() => new Set(projects.filter((p) => !isReadOnly(p)).map((p) => p.id)), [projects])
  const compact = useMediaQuery('(max-width: 640px), (pointer: coarse)')
  const [chosenMode, setMode] = useState(recallMode)
  const mode: Mode = chosenMode ?? (compact ? 'list' : 'month')
  const today = useToday()
  const [month, setMonth] = useState(() => monthFrom(today))
  const [span, setSpan] = useState(firstSpan)
  const range = useMemo(
    () => (mode === 'month' ? monthRange(month) : listRange(today, span)),
    [mode, month, today, span],
  )

  const cal = useCalendar(calendar, ids, range)
  const { sources } = cal
  const opened = useOpenedTables(ids, sources)
  const waiting = useSyncExternalStore(mover.subscribe, mover.waiting)
  const unanswered = [...waiting.values()].some((m) => m.unanswered)
  useTryAgain(unanswered, () => mover.retry())

  const items = useMemo(
    () => (cal.answered ? itemsOf(cal.answered, opened, waiting, range) : []),
    [cal.answered, opened, waiting, range],
  )
  const tree = useWorkspace((s) => s.trees[calendar])
  const databases = useMemo(() => databasesOf(sources, tree?.status === 'ready' ? tree.nodes : []), [sources, tree])

  const shownAs = useMemo(() => {
    const colors = new Map<NodeId, Shown['color']>(databases.map((d) => [d.nodeId, d.color]))
    const tables = Map.groupBy(sources, (s) => s.nodeId)
    return (item: Item): Shown => {
      const { nodeId, title, table } = item.source
      const name = item.title || text.database.untitled
      return {
        title: item.label ? `${name}・${item.label}` : name,
        color: colors.get(nodeId),
        from: (tables.get(nodeId)?.length ?? 0) > 1 ? `${title}・${table}` : title,
        movable: writable.has(item.source.projectId),
      }
    }
  }, [databases, sources, writable])
  /** Where something new may go. */
  const addSources = sources.filter((s) => writable.has(s.projectId))
  const editable = writable.size > 0
  const several = databases.length > 1 || sources.length > 1
  const monthItems = useMemo(
    () =>
      items.map((item): CalendarItem => {
        const { title, color, from, movable } = shownAs(item)
        const { id, start, end } = item
        return { id, title, start, end, color, movable, ...(several && { from }) }
      }),
    [items, shownAs, several],
  )
  const days = useMemo(() => (mode === 'list' ? daysOf(items, range, today) : []), [mode, items, range, today])
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])

  const [opening, setOpening] = useState<Opening | null>(null)
  /** The day something is being added on, while its database is picked. */
  const [picking, setPicking] = useState<string | null>(null)

  const open = (id: string) => {
    const item = byId.get(id)
    if (item) setOpening({ source: item.source, what: { rowId: item.rowId, column: item.column } })
  }

  const move = (id: string, to: Dates, from: Dates) => {
    const item = byId.get(id)
    if (!item) return
    const name = item.title || text.database.untitled
    const asked = moveOf(item, name, from, to)
    let back = () => {}
    // Said first: a move that comes to nothing says so in its place.
    notify(text.database.views.moved(name, showDate(to.start)), {
      id: toastOf(asked),
      duration: 8000,
      action: {
        label: text.database.row.undo,
        onAction: () => {
          takeBack(toastOf(asked))
          back()
        },
      },
    })
    back = mover.move(asked)
  }

  const root = useRef<HTMLDivElement>(null)
  /**
   * The window goes with its table's session, so it has nothing to hand the focus back to: the row may stand on
   * another day by now, or have gone. Without its item on screen the focus goes to what adds one, or to the title.
   */
  const focusOn = ({ source, what }: Opening, rowId: string | null) =>
    requestAnimationFrame(() => {
      const at = root.current
      if (!at || (document.activeElement && document.activeElement !== document.body)) return
      const row = rowId === null ? '' : itemId(source.tableId, rowId, '')
      const shown = [...at.querySelectorAll<HTMLElement>('[data-row]')].filter(
        (el) => row && el.tabIndex >= 0 && el.dataset.row?.startsWith(row),
      )
      const same = 'rowId' in what ? shown.find((el) => el.dataset.row === row + what.column) : null
      const to = same ?? shown[0] ?? at.querySelector<HTMLElement>('.cal-add') ?? at.querySelector('h1')
      to?.focus()
    })

  /** After its window has closed, a row that is not on what is shown is said where it is. */
  const closed = (rowId: string | null) => {
    const was = opening
    setOpening(null)
    if (was) focusOn(was, rowId)
    if (!was || rowId === null) return
    const session = sessionOf(was.source)
    const row = session.row(rowId)
    if (!row) return
    const { columns, views } = session.snapshot()
    const within = (days: DayRange) => eventsOf([row], columns, views, days)
    const [first] = within({ from: '0001-01-01', to: '9999-12-31' })
    if (!first) {
      if ('day' in was.what) notify(t.filteredOut, { type: 'info', duration: 9000 })
      return
    }
    if (within(mode === 'month' ? monthCells(month) : range).length === 0)
      notify(t.movedOut(first.title || text.database.untitled, showDate(first.start)), { type: 'info' })
  }

  const addTo = (source: Source, day: string) => {
    setPicking(null)
    rememberTableAdded(calendar, source.tableId)
    setOpening({ source, what: { day } })
  }
  const add = (day: string) => {
    const [only, more] = addSources
    if (only && !more) addTo(only, day)
    else setPicking(day)
  }

  const reload = cal.reload
  const put = useCallback(
    async (found: Addable) => {
      const source: Source = { ...found, views: [] }
      const session = sessionOf(source)
      if (!(await session.open()) || !session.ready) return void notify(t.openFailed, { type: 'warning' })
      session.setEditable(true)
      const step = session.step('view')
      const look = session.look(null)
      const done = await look.changeView(
        { op: 'add', type: 'calendar', name: text.database.views.types.calendar },
        step,
      )
      look.close()
      if (!done) return
      workspace.contentChanged()
      reload()
      const name = found.title
      const off = async () => {
        const went = await undo(source, step)
        reload()
        if (undone(went, off)) notify(t.takenOff(name))
      }
      notify(t.put(name), {
        type: 'success',
        duration: 8000,
        action: { label: text.database.row.undo, onAction: () => void off() },
      })
    },
    [reload],
  )

  if (!cal.answered || !cal.days) {
    return (
      <div className="main-scroll">
        <div className="page">
          {cal.failed ? (
            <p role="alert">
              {t.failed} <Button onClick={cal.retry}>{t.retry}</Button>
            </p>
          ) : (
            <Loading of="list" count={6}>
              {text.main.loading}
            </Loading>
          )}
        </div>
      </div>
    )
  }

  /** A database is told by its title alone until it is here with more than one table. */
  const tablesOf = Map.groupBy([...sources, ...cal.addable], (s) => s.nodeId)
  const addable =
    editable && cal.addable.length ? (
      <ul className="cal-addable">
        {cal.addable.map((found) => (
          <li key={found.tableId}>
            <span>
              {(tablesOf.get(found.nodeId)?.length ?? 0) > 1 ? `${found.title}・${found.table}` : found.title}
            </span>
            <Button small onClick={() => void put(found)}>
              {t.putOn}
            </Button>
          </li>
        ))}
      </ul>
    ) : null

  if (sources.length === 0) {
    return (
      <div className="main-scroll">
        <div className="page cal-empty">
          <h1>{t.title}</h1>
          <p>{!editable ? t.emptyReadOnly : addable ? t.emptyAddable : t.emptyNone}</p>
          {addable}
        </div>
      </div>
    )
  }

  const tools = (
    <>
      <div className="cal-tools">
        <SegmentedControl<Mode>
          label={t.mode}
          options={[
            { value: 'month', label: t.month },
            { value: 'list', label: t.list },
          ]}
          value={mode}
          onChange={(next) => {
            rememberMode(next)
            setMode(next)
          }}
        />
        {editable ? (
          compact ? (
            <IconButton className="cal-add" label={t.add} onClick={() => add(todayNow())}>
              <AinaIcon name="add" />
            </IconButton>
          ) : (
            <Button className="cal-add" small variant="primary" onClick={() => add(todayNow())}>
              <AinaIcon name="add" />
              {t.add}
            </Button>
          )
        ) : null}
      </div>
      {databases.length > 1 ? (
        <ul className="cal-legend" aria-label={t.legend}>
          {databases.map((d) => (
            <li key={d.nodeId}>
              <i className="db-dot" aria-hidden="true" {...dataAttrs({ 'data-color': d.color })} />
              {d.title}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )

  const unsavedTables = [...opened.values()].filter((o) => unsaved(o.state))
  const nothingThisMonth =
    cal.current && !items.some((i) => touches(spanOf({ start: i.start, end: i.end ?? null }), month))

  return (
    <>
      <div className="cal" data-mode={mode} ref={root}>
        <h1 className="visually-hidden" tabIndex={-1}>
          {t.title}
        </h1>
        <div className="cal-notices" role="status">
          {cal.failed ? (
            <p>
              {t.failed}{' '}
              <Button small onClick={cal.retry}>
                {t.retry}
              </Button>
            </p>
          ) : null}
          {unsavedTables.map(({ source }) => (
            <p key={source.tableId}>
              {t.unsaved(source.title)}{' '}
              <Button
                small
                onClick={() => {
                  const { nodeId, tableId } = source
                  navigate({ name: 'node', projectId: source.projectId, nodeId, tableId })
                }}
              >
                {t.open(source.title)}
              </Button>
            </p>
          ))}
          {unanswered ? (
            <p>
              {t.waiting(waiting.size)}{' '}
              <Button small onClick={() => mover.retry()}>
                {t.retry}
              </Button>
            </p>
          ) : null}
        </div>
        {mode === 'month' ? (
          <Month
            items={monthItems}
            compact={compact}
            words={words}
            onOpen={open}
            onMove={move}
            onAdd={editable ? add : undefined}
            onMonth={setMonth}
            tools={
              <>
                {tools}
                {nothingThisMonth ? <p className="cal-month-note">{t.nothingMonth}</p> : null}
              </>
            }
          />
        ) : (
          <Agenda
            days={days}
            today={today}
            span={span}
            read={{ days: cal.days, current: cal.current }}
            shownAs={shownAs}
            onOpen={open}
            onMove={move}
            onWiden={(which) => setSpan((had) => widen(had, which))}
            head={tools}
          />
        )}
        {addable ? (
          <details className="cal-more">
            <summary>
              {t.addable}
              <span>{cal.addable.length}</span>
            </summary>
            {addable}
          </details>
        ) : null}
      </div>
      {opening ? (
        <OpenItem
          key={`${opening.source.tableId} ${'rowId' in opening.what ? opening.what.rowId : opening.what.day}`}
          {...opening}
          editable={writable.has(opening.source.projectId)}
          onClose={closed}
        />
      ) : null}
      <AddTo
        day={picking}
        sources={addSources}
        last={recallTableAdded(calendar)}
        label={(s) => (sources.filter((x) => x.nodeId === s.nodeId).length > 1 ? `${s.title}・${s.table}` : s.title)}
        onPick={(source) => picking && addTo(source, picking)}
        onClose={() => setPicking(null)}
      />
    </>
  )
}

/** Which table a new row goes into; the one used last time is first, where the focus starts. */
function AddTo({
  day,
  sources,
  last,
  label,
  onPick,
  onClose,
}: {
  day: string | null
  sources: readonly Source[]
  last: string | null
  label: (source: Source) => string
  onPick: (source: Source) => void
  onClose: () => void
}) {
  const inOrder = [...sources].sort((a, b) => Number(b.tableId === last) - Number(a.tableId === last))
  return (
    <Dialog presentation="auto" open={day !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="aina-dialog" initialFocus="auto">
        <DialogTitle className="aina-dialog-title">{t.addTo}</DialogTitle>
        <ul className="cal-pick">
          {inOrder.map((source) => (
            <li key={source.tableId}>
              <Button wide onClick={() => onPick(source)}>
                {label(source)}
              </Button>
            </li>
          ))}
        </ul>
        <DialogClose className="aina-icon-button aina-dialog-close" aria-label={text.database.views.close}>
          <AinaIcon name="close" />
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}

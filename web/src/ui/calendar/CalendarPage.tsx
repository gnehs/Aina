/**
 * The calendar (decision 68), of one project or of all of them: the month or the list of what is on, and what
 * can be done with it. The two differ in which projects are on it and in what the colors tell apart.
 */
import '../kinds/database/database.css'
import './calendar.css'
import { AinaIcon, Button, IconButton, Loading, SegmentedControl } from '@aina/ui'
import { SheetContent, SheetDialog } from '@aina/ui/sheet'
import { DialogBackdrop, DialogClose, DialogTitle } from '@ui-sdk/react/dialog'
import { createPopoverController } from '@ui-sdk/react/popover'
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { type DayRange, eventsOf } from '../../../../server/src/kinds/database/events'
import { isReadOnly, type Project, type ProjectId, sectionOf } from '../../domain'
import { notify, takeBack } from '../../state/feedback'
import { calendarRoute, hrefOf, navigate, useRoute } from '../../state/router'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { dataAttrs } from '../dom'
import { useMediaQuery, useToday, useTryAgain } from '../hooks'
import { type Dates, monthFrom, today as todayNow } from '../kinds/database/dates'
import { Month, type MonthWords } from '../kinds/database/Month'
import { type CalendarItem, spanOf, touches } from '../kinds/database/month-layout'
import { unsaved } from '../kinds/database/useFollow'
import { showDate } from '../kinds/database/values'
import { NoProjects } from '../main/NoProjects'
import { Stranded } from '../main/Stranded'
import { Agenda, type Shown } from './Agenda'
import { choicesOf, countOff, isShown } from './choices'
import type { CalendarOf } from './hidden'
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
  projectGroups,
  type Source,
  widen,
} from './items'
import { moveOf } from './moves'
import { OpenItem, type What } from './OpenItem'
import { type Mode, recallMode, recallTableAdded, rememberMode, rememberTableAdded } from './prefs'
import { ShownPanel } from './ShownPanel'
import { Subscribe } from './Subscribe'
import { mover, sessionOf, toastOf, undo, undone, useOpenedTables } from './tables'
import { type Addable, useCalendar } from './useCalendar'
import { hidden, useHidden } from './useHidden'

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
  const all = useWorkspace((s) => s.projects)
  const id = route.name === 'calendar' ? route.projectId : null
  // Of all projects: those in use. A draft has not started and an archived one is over.
  const projects = useMemo(
    () => all.filter((p) => (id === null ? sectionOf(p) === 'mine' || sectionOf(p) === 'shared' : p.id === id)),
    [all, id],
  )
  if (projects.length === 0)
    return id === null ? (
      <div className="main-scroll">
        <Stranded />
        <NoProjects />
      </div>
    ) : null
  return <Calendar key={id ?? 'all'} calendar={id} projects={projects} />
}

/** The window that is up, and what it was asked for. */
type Opening = { readonly source: Source; readonly what: What }

/** `calendar`: whose it is. `projects`: what is on it. Everything done to an item goes by its own project. */
function Calendar({ calendar, projects }: { calendar: CalendarOf; projects: readonly Project[] }) {
  const ids = useMemo(() => projects.map((p) => p.id), [projects])
  const writable = useMemo(() => new Set(projects.filter((p) => !isReadOnly(p)).map((p) => p.id)), [projects])
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects])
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
  const off = useHidden(calendar)
  const opened = useOpenedTables(ids, sources)
  const waiting = useSyncExternalStore(mover.subscribe, mover.waiting)
  /** Of all projects, everything that waits; of one, its own. */
  const owed = [...waiting.values()].filter((m) => calendar === null || m.source.projectId === calendar)
  const unanswered = owed.some((m) => m.unanswered)
  useTryAgain(unanswered, () => mover.retry())

  const items = useMemo(
    () =>
      cal.answered ? itemsOf(cal.answered, opened, waiting, range).filter((item) => isShown(item.source, off)) : [],
    [cal.answered, opened, waiting, range, off],
  )
  const visible = sources.filter((s) => isShown(s, off))
  const tree = useWorkspace((s) => (calendar === null ? undefined : s.trees[calendar]))
  // The colors come from everything there is, shown or not, so turning one off moves no other.
  const groups = useMemo(
    () =>
      calendar === null
        ? projectGroups(sources, names)
        : databasesOf(sources, tree?.status === 'ready' ? tree.nodes : []),
    [calendar, sources, names, tree],
  )
  const groupOf = (source: Source): string => (calendar === null ? source.projectId : source.nodeId)
  const legend = groups.filter((g) => visible.some((s) => groupOf(s) === g.key))
  /** With one project on it, which one is said once, by the legend. */
  const spread = new Set(sources.map((s) => s.projectId)).size > 1

  /** The database, its table where it has more than one here, after its project where there are several. */
  const nameOf = useCallback(
    (source: Pick<Source, 'projectId' | 'nodeId' | 'title' | 'table'>) => {
      const tables = sources.filter((s) => s.nodeId === source.nodeId).length
      const database = tables > 1 ? `${source.title}・${source.table}` : source.title
      return spread ? `${names.get(source.projectId)}・${database}` : database
    },
    [sources, spread, names],
  )
  const shownAs = useMemo(() => {
    const colors = new Map<string, Shown['color']>(groups.map((g) => [g.key, g.color]))
    return (item: Item): Shown => {
      const name = item.title || text.database.untitled
      return {
        title: item.label ? `${name}・${item.label}` : name,
        color: colors.get(calendar === null ? item.source.projectId : item.source.nodeId),
        from: nameOf(item.source),
        movable: writable.has(item.source.projectId),
      }
    }
  }, [calendar, groups, nameOf, writable])
  /** Where something new may go: what is on the screen and may be written. */
  const addSources = visible.filter((s) => writable.has(s.projectId))
  const several = sources.length > 1
  const monthItems = useMemo(
    () =>
      items.map((item): CalendarItem => {
        const { title, color, from, movable } = shownAs(item)
        const { id, start, end } = item
        return { id, title, start, end, color, movable, ...(several && { from }) }
      }),
    [items, shownAs, several],
  )
  const [panel] = useState(() => createPopoverController())
  const [panelOpen, setPanelOpen] = useState(false)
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
   * Where the focus goes from a window that is gone. Not to what it was opened from: the row may stand on another
   * day by now, or have gone. Without its item on screen it is what adds one, or the title.
   */
  const backFrom = ({ source, what }: Opening, rowId: string | null): HTMLElement | null => {
    const at = root.current
    if (!at) return null
    const row = rowId === null ? '' : itemId(source.tableId, rowId, '')
    const shown = [...at.querySelectorAll<HTMLElement>('[data-row]')].filter(
      (el) => row && el.tabIndex >= 0 && el.dataset.row?.startsWith(row),
    )
    const same = 'rowId' in what ? shown.find((el) => el.dataset.row === row + what.column) : null
    const to = same ?? shown[0] ?? at.querySelector<HTMLElement>('.cal-add') ?? at.querySelector<HTMLElement>('h1')
    // While a stylesheet loads, as one does when code is fetched ahead, WebKit still takes what was behind the window
    // for inert and refuses the focus. Asked for a size, it looks again.
    void to?.offsetWidth
    return to
  }

  /** After its window has closed, a row that is not on what is shown is said where it is. */
  const closed = (rowId: string | null) => {
    const was = opening
    setOpening(null)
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
    rememberTableAdded(calendar ?? 'all', source.tableId)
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
        <Stranded />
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
  const found = cal.addable.filter((a) => writable.has(a.projectId))
  const addable = found.length ? (
    <ul className="cal-addable">
      {found.map((table) => (
        <li key={table.tableId}>
          <span>{(tablesOf.get(table.nodeId)?.length ?? 0) > 1 ? `${table.title}・${table.table}` : table.title}</span>
          <Button small onClick={() => void put(table)}>
            {t.putOn}
          </Button>
        </li>
      ))}
    </ul>
  ) : null

  if (sources.length === 0) {
    const own = calendar === null ? projects.filter((p) => p.role === 'owner') : []
    return (
      <div className="main-scroll">
        <Stranded />
        <div className="page cal-empty">
          <h1>{t.title}</h1>
          {calendar === null ? (
            <>
              <p>{t.emptyAll}</p>
              {own.length ? (
                <>
                  <p>{t.emptyAllOwn}</p>
                  <ul className="cal-own">
                    {own.map((p) => (
                      <li key={p.id}>
                        <a
                          href={hrefOf(calendarRoute(p.id))}
                          onClick={(e) => {
                            e.preventDefault()
                            navigate(calendarRoute(p.id))
                          }}
                        >
                          {p.name}
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </>
          ) : (
            <p>{!writable.has(calendar) ? t.emptyReadOnly : addable ? t.emptyAddable : t.emptyNone}</p>
          )}
          {addable}
          <div className="cal-empty-subscribe">
            <Subscribe calendar={calendar} compact={false} />
          </div>
        </div>
      </div>
    )
  }

  const choices = choicesOf(sources, off)
  const offered = choices.reduce((n, c) => n + c.databases.length, 0)
  // Nothing to choose with one database and nothing to put on; it stays while open, so ticking cannot close it.
  const choosing = offered > 1 || countOff(choices) > 0 || addable !== null || panelOpen
  const addButton = addSources.length ? (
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
  ) : null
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
        {choosing ? (
          <ShownPanel
            choices={choices}
            names={calendar === null ? names : null}
            controller={panel}
            onOpenChange={setPanelOpen}
            onChange={(changes) => hidden.set(calendar, changes)}
          >
            {addable ? (
              <>
                <h3 className="cal-shown-head">{t.addable}</h3>
                {addable}
              </>
            ) : null}
          </ShownPanel>
        ) : null}
        <Subscribe calendar={calendar} compact={compact} />
        {addButton}
      </div>
      {legend.length > (calendar === null ? 0 : 1) ? (
        <ul className="cal-legend" aria-label={calendar === null ? t.legendProjects : t.legend}>
          {legend.map((g) => (
            <li key={g.key}>
              <i className="db-dot" aria-hidden="true" {...dataAttrs({ 'data-color': g.color })} />
              {g.title}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
  const allOff =
    visible.length === 0 ? (
      <p className="cal-month-note">
        {t.allOff}{' '}
        <Button small onClick={() => panel.open()}>
          {t.shown}
        </Button>
      </p>
    ) : null

  const unsavedTables = [...opened.values()].filter((o) => unsaved(o.state))
  const nothingThisMonth =
    !allOff && cal.current && !items.some((i) => touches(spanOf({ start: i.start, end: i.end ?? null }), month))

  return (
    <>
      <div className="cal" data-mode={mode} ref={root}>
        <h1 className="visually-hidden" tabIndex={-1}>
          {t.title}
        </h1>
        <Stranded />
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
              {t.unsaved(nameOf(source))}{' '}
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
              {t.waiting(owed.length)}{' '}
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
            onAdd={addSources.length ? add : undefined}
            onMonth={setMonth}
            tools={
              <>
                {tools}
                {allOff ?? (nothingThisMonth ? <p className="cal-month-note">{t.nothingMonth}</p> : null)}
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
            head={
              <>
                {tools}
                {allOff}
              </>
            }
            empty={!allOff}
          />
        )}
      </div>
      {opening ? (
        <OpenItem
          key={`${opening.source.tableId} ${'rowId' in opening.what ? opening.what.rowId : opening.what.day}`}
          {...opening}
          onClose={closed}
          backTo={(rowId) => backFrom(opening, rowId)}
        />
      ) : null}
      <AddTo
        day={picking}
        sources={addSources}
        last={recallTableAdded(calendar ?? 'all')}
        names={calendar === null ? names : null}
        label={(s) => (sources.filter((x) => x.nodeId === s.nodeId).length > 1 ? `${s.title}・${s.table}` : s.title)}
        onPick={(source) => picking && addTo(source, picking)}
        onClose={() => setPicking(null)}
      />
    </>
  )
}

/**
 * Which table a new row goes into; the one used last time is first, where the focus starts. Where `names`
 * has the projects, they are listed by project, that one's first.
 */
function AddTo({
  day,
  sources,
  last,
  names,
  label,
  onPick,
  onClose,
}: {
  day: string | null
  sources: readonly Source[]
  last: string | null
  names: ReadonlyMap<ProjectId, string> | null
  label: (source: Source) => string
  onPick: (source: Source) => void
  onClose: () => void
}) {
  const inOrder = [...sources].sort((a, b) => Number(b.tableId === last) - Number(a.tableId === last))
  const list = (theirs: readonly Source[]) => (
    <ul className="cal-pick">
      {theirs.map((source) => (
        <li key={source.tableId}>
          <Button wide onClick={() => onPick(source)}>
            {label(source)}
          </Button>
        </li>
      ))}
    </ul>
  )
  return (
    <SheetDialog open={day !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogBackdrop className="aina-backdrop" />
      <SheetContent className="aina-dialog cal-add-to" initialFocus="auto">
        <DialogTitle className="aina-dialog-title">{t.addTo}</DialogTitle>
        {names
          ? [...Map.groupBy(inOrder, (s) => s.projectId)].map(([projectId, theirs]) => (
              <section key={projectId} aria-label={names.get(projectId)}>
                <h3 className="cal-shown-head">{names.get(projectId)}</h3>
                {list(theirs)}
              </section>
            ))
          : list(inOrder)}
        <DialogClose className="aina-icon-button aina-dialog-close" aria-label={text.database.views.close}>
          <AinaIcon name="close" />
        </DialogClose>
      </SheetContent>
    </SheetDialog>
  )
}

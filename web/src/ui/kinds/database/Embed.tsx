/** A database shown in a doc: one view of one table, and the window of a row pressed in it. */
import { AinaIcon, Button, Loading } from '@aina/ui'
import './database.css'
import './embed.css'
import '../../../styles/files.css'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { slotColumn, slotsOf, type TableRow } from '../../../../../server/src/kinds/database/model'
import { isReadOnly, type NodeId, type ProjectId, type RestorePointId } from '../../../domain'
import { navigate } from '../../../state/router'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { useMediaQuery, useTryAgain } from '../../hooks'
import { NodeIcon } from '../../icons'
import {
  type BlockMemory,
  type EmbedProps,
  EmbedsContext,
  type Named,
  type RowAsked,
  rememberedHeight,
  rememberHeight,
  useNear,
} from '../doc/embeds'
import { today } from './dates'
import { EmbedTable } from './EmbedTable'
import type { OpenEditor } from './editing'
import { follow, placeOf } from './embedded'
import { Gallery } from './Gallery'
import type { TableLook } from './look'
import { useNames } from './names'
import { RowMonth } from './RowMonth'
import { RowWindows, useCalledOffDeletes, useRowWork } from './rows'
import type { TableSession, TableState } from './session'
import { pageLook, pastSession, sessionFor, showPastView } from './sessions'
import { Timeline } from './Timeline'
import { knownTables, useKnownTables } from './tables'
import { ViewSwitch } from './ViewSwitch'
import { InProject } from './values'

const t = text.database
const e = text.doc.embed.database
/** Rows or cards shown at first, and how many more each time. */
const PAGES = { table: [10, 20], timeline: [10, 20], gallery: [6, 12] } as const
/** Room kept while loading what was never shown here; after that it is how tall it was. */
const ROOM = { table: 420, calendar: 640, timeline: 480, gallery: 420 } as const

/** `gone`: the project is not among the person's any more, which is not the same as only being let look. */
type Access = 'edit' | 'look' | 'gone'
function useAccess(projectId: ProjectId, at: RestorePointId | null): Access {
  return useWorkspace((s) => {
    const project = s.projects.find((p) => p.id === projectId)
    if (!project) return 'gone'
    return at || isReadOnly(project) ? 'look' : 'edit'
  })
}

/**
 * Keeps a table up to date while `wanted`. Nothing here runs on a timer: it is asked again when the clock of
 * its project moves, which the page hears of anyway.
 */
function useFollow(
  session: TableSession | null,
  projectId: ProjectId,
  { wanted, access, past }: { wanted: boolean; access: Access; past: boolean },
) {
  const clock = useWorkspace((s) => (past ? 0 : (s.clocks[projectId] ?? 0)))
  const [unanswered, setUnanswered] = useState(false)
  useEffect(() => {
    if (!session) return
    // The server is left to say that it is out of reach, as on the database's own page: what was not saved is
    // kept for that reason then, and not for having to stay as it is.
    if (access === 'gone') return void session.sync()
    session.setEditable(access === 'edit')
    // Back after signing in again: what waited for that goes out now.
    session.retry()
  }, [session, access])
  const ask = useCallback(async () => {
    if (session) setUnanswered(!(await follow(session, clock)))
  }, [session, clock])
  useEffect(() => {
    if (wanted) void ask()
  }, [wanted, ask])
  useTryAgain(wanted && unanswered, ask)
}

const unsaved = ({ clashes, refused, save, stranded }: TableState) =>
  clashes.length > 0 || refused.length > 0 || save.kind === 'failed' || save.kind === 'offline' || stranded !== null

export function DatabaseEmbed({ blockId, nodeId, projectId, node, view }: EmbedProps) {
  const embeds = useContext(EmbedsContext)
  if (!embeds) throw new Error('a database is shown where nothing keeps it')
  const { at } = embeds
  const box = useRef<HTMLDivElement>(null)
  const near = useNear(box)
  const access = useAccess(projectId, at)
  const clock = useWorkspace((s) => (at ? 0 : (s.clocks[projectId] ?? 0)))

  /** The look whose table says that its table or view is not there. */
  const [lost, setLost] = useState<string | null>(null)
  const { names, again, refresh } = useNames(projectId, nodeId, at, {
    wanted: near,
    clock,
    stale: (known) => lost !== null || known.status !== 'ready' || !placeOf(known.tables, view),
  })
  const place = names?.status === 'ready' ? placeOf(names.tables, view) : null
  const tables = useKnownTables(nodeId, at)
  const list = tables.status === 'ready' ? tables.list : []
  // With nothing said it is whichever table comes first now.
  const tableId = place && (view ? place.tableId : (list[0]?.id ?? place.tableId))

  const key = `${blockId} ${nodeId} ${view}`
  const lookKey = `${key} ${tableId}`
  const [held, setHeld] = useState<{ key: string; look: TableLook } | null>(null)
  const viewId = place?.viewId ?? null
  useEffect(() => {
    if (!tableId) return
    const info = { id: tableId, name: find(nodeId, at, tableId) ?? '' }
    const session = () =>
      at ? embeds.past(tableId, () => pastSession(projectId, nodeId, info, at)) : sessionFor(projectId, nodeId, info)
    setHeld({ key: lookKey, look: embeds.look(lookKey, () => session().look(viewId)) })
  }, [embeds, projectId, nodeId, at, tableId, viewId, lookKey])
  // Drawn anew, as after the block was moved, it is what it was at once.
  const look = tableId ? (held?.key === lookKey ? held.look : (embeds.had(lookKey) ?? null)) : null
  useFollow(look?.session ?? null, projectId, { wanted: near, access, past: at !== null })

  const open = (target?: { tableId: string; viewId: string }) => {
    if (target) {
      const info = { id: target.tableId, name: find(nodeId, at, target.tableId) ?? '' }
      if (at) showPastView(target.tableId, target.viewId)
      else pageLook(projectId, nodeId, info).select(target.viewId)
    }
    navigate({
      ...{ name: 'node', projectId, nodeId },
      ...(target ? { tableId: target.tableId } : {}),
      ...(at ? { at } : {}),
    })
  }

  const switcher = (label: string, current: string | null) => (
    <ViewSwitch
      {...{ blockId, label, current }}
      tables={names?.status === 'ready' ? names.tables : []}
      onOpen={() => void refresh()}
    />
  )

  const viewGone = (names?.status === 'ready' && !place) || (look !== null && lost === lookKey)
  const onGone = useCallback((gone: boolean) => setLost(gone ? lookKey : null), [lookKey])

  // The card has the one place whoever finds the view gone: the menu on it would close if it were drawn anew.
  return (
    <div ref={box}>
      {names?.status === 'gone' ? (
        <Card node={node} says={text.doc.embed.missing} />
      ) : viewGone ? (
        <Card node={node} says={e.viewGone} onOpen={() => open()} switcher={switcher(e.another, null)} />
      ) : null}
      {names?.status === 'gone' ? null : look && tableId ? (
        <Shown
          {...{ look, projectId, nodeId, node, open, switcher, onGone }}
          editable={access === 'edit'}
          asked={viewId}
          memory={embeds.memory(key)}
          heightOf={view}
          tableName={list.length > 1 ? (list.find((x) => x.id === tableId)?.name ?? null) : null}
        />
      ) : viewGone ? null : (
        <Waiting
          node={node}
          height={rememberedHeight(nodeId, view) ?? ROOM.table}
          failed={names?.status === 'failed' ? again : null}
        />
      )}
    </div>
  )
}

const find = (nodeId: NodeId, at: RestorePointId | null, tableId: string) => {
  const known = knownTables(nodeId, at)
  return known.status === 'ready' ? known.list.find((x) => x.id === tableId)?.name : undefined
}

function Head({ node, view, children }: { node: Named; view?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="db-embed-head">
      <NodeIcon kind="database" icon={node.icon} size={18} />
      <span className="db-embed-name">
        <span className="db-embed-title">{node.title}</span>
        {view}
      </span>
      {children}
    </div>
  )
}

/** In place of what cannot be shown: which database, why, and the way to it. */
function Card({
  node,
  says,
  onOpen,
  switcher,
}: {
  node: Named
  says: string
  onOpen?: () => void
  /** Picks another view in place of the one that is gone. */
  switcher?: React.ReactNode
}) {
  return (
    <>
      <Head node={node}>
        {switcher}
        {onOpen ? (
          <Button small variant="ghost" onClick={onOpen}>
            {text.doc.embed.open}
          </Button>
        ) : null}
      </Head>
      <p className="db-embed-says">{says}</p>
    </>
  )
}

function Waiting({ node, height, failed }: { node: Named; height: number; failed: (() => void) | null }) {
  return (
    <div style={{ minBlockSize: height }}>
      <Head node={node} />
      {failed ? (
        <p className="db-embed-says">
          {t.loadFailed}{' '}
          <Button small onClick={failed}>
            {t.retry}
          </Button>
        </p>
      ) : (
        <div className="db-embed-loading">
          <Loading of="list" count={4}>
            {text.main.loading}
          </Loading>
        </div>
      )}
    </div>
  )
}

function Shown({
  look,
  projectId,
  nodeId,
  node,
  tableName,
  asked,
  editable,
  memory,
  heightOf,
  open,
  switcher,
  onGone,
}: {
  look: TableLook
  projectId: ProjectId
  nodeId: NodeId
  node: Named
  /** Said when the database has more than one table. */
  tableName: string | null
  /** The view the address names; null for the first one. */
  asked: string | null
  editable: boolean
  memory: BlockMemory
  heightOf: string
  open: (target?: { tableId: string; viewId: string }) => void
  switcher: (label: string, current: string | null) => React.ReactNode
  onGone: (gone: boolean) => void
}) {
  const embeds = useContext(EmbedsContext)
  const state = useSyncExternalStore(look.subscribe, look.snapshot)
  const { columns, config, rows, phase } = state
  const { session } = look
  const compact = useMediaQuery('(max-width: 640px), (pointer: coarse)')
  const [, setAsked] = useState(0)
  const work = useRowWork({ projectId, look, columns, config })
  useCalledOffDeletes(state.clashes)

  /** It says so while it tries again by itself, which would take the button away under the person's hands. */
  const [failing, setFailing] = useState(false)
  if (phase !== 'loading' && failing !== (phase === 'failed')) setFailing(phase === 'failed')

  const view = state.views.find((v) => v.id === (asked ?? state.viewId))
  const { tableId } = session
  // A view picked a moment after someone made it can be one the table has not read of yet.
  const [readFor, setReadFor] = useState<string | null>(null)
  const behind = phase === 'ready' && !view && readFor !== asked
  useEffect(() => {
    if (behind) void session.sync().then(() => setReadFor(asked))
  }, [behind, session, asked])
  const gone = phase === 'missing' || (phase === 'ready' && !view && !behind)
  useLayoutEffect(() => onGone(gone), [gone, onGone])
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (phase === 'ready' && box.current) rememberHeight(nodeId, heightOf, box.current.offsetHeight)
  })

  if (!embeds) return null
  if (phase === 'loading' || phase === 'failed' || behind)
    return (
      <Waiting
        node={node}
        height={rememberedHeight(nodeId, heightOf) ?? ROOM.table}
        failed={
          failing
            ? () => {
                setFailing(false)
                void session.load()
              }
            : null
        }
      />
    )
  if (gone || !view) return null

  const type = view.type
  const shown = columns.filter((c, i) => i === 0 || !config.hidden.includes(c.id))
  const dateColumn = slotsOf[type].includes('date') ? slotColumn('date', config, columns) : undefined
  const endColumn = type === 'timeline' ? slotColumn('end', config, columns) : undefined
  const goes = () => open({ tableId, viewId: view.id })
  const openRow = (rowId: string, columnId?: string) => embeds.openRow({ projectId, look, rowId, columnId })
  const added = (rowId: string) => {
    memory.added.add(rowId)
    setAsked((n) => n + 1)
    openRow(rowId, columns[0]?.id)
  }
  const addOn = (day: string) => added(work.createDated(dateColumn, day, session.step('add')))
  const add = () => (dateColumn ? addOn(today()) : added(work.create(undefined, session.step('add'))))

  /** The first of them, and those made here wherever they are. */
  const paged = (all: readonly TableRow[], [first, more]: readonly [number, number]) => {
    const count = memory.shown ?? first
    const visible = all.filter((r, i) => i < count || memory.added.has(r.id))
    return {
      visible,
      more:
        visible.length < all.length
          ? () => {
              memory.shown = count + more
              setAsked((n) => n + 1)
            }
          : null,
    }
  }
  const laid = { columns, editable, compact, onOpen: (rowId: string) => openRow(rowId), still: true }
  const nothing = (
    <p className="db-embed-says">{config.filters.length ? t.noMatches : editable ? t.noRows : t.noRowsReadOnly}</p>
  )

  let body: React.ReactNode
  let more: (() => void) | null = null
  let count: number | null = null
  if (type === 'table') {
    const page = paged(rows, PAGES.table)
    more = page.more
    count = page.visible.length
    body = (
      <>
        <EmbedTable
          label={e.label(node.title)}
          {...{ columns, shown, config, compact, memory }}
          rows={page.visible}
          onOpen={(rowId) => openRow(rowId)}
        />
        {rows.length ? null : nothing}
      </>
    )
  } else if ((type === 'calendar' || type === 'timeline') && !dateColumn) {
    body = <p className="db-embed-says">{e.needsDate}</p>
  } else if (type === 'calendar' && dateColumn) {
    body = (
      <>
        <RowMonth
          {...laid}
          key={view.id}
          rows={rows}
          column={dateColumn}
          memory={memory}
          onDate={(rowId, from, to) => look.edit(rowId, dateColumn, to, from, session.step('dates'))}
          onAdd={addOn}
        />
        {rows.length === 0 && config.filters.length ? nothing : null}
      </>
    )
  } else if (type === 'timeline' && dateColumn) {
    const dated = (r: TableRow) => typeof r.cells[dateColumn.id] === 'string'
    const day = (r: TableRow) => String(r.cells[dateColumn.id])
    const inOrder = rows.filter(dated)
    if (!config.sorts.length) inOrder.sort((a, b) => (day(a) < day(b) ? -1 : day(a) > day(b) ? 1 : 0))
    const page = paged(inOrder, PAGES.timeline)
    more = page.more
    count = page.visible.length
    body = rows.length ? (
      <Timeline
        {...laid}
        key={view.id}
        rows={[...page.visible, ...rows.filter((r) => !dated(r))]}
        start={dateColumn}
        end={endColumn}
        sorted={config.sorts.length > 0}
        memory={memory}
        onDates={() => {}}
      />
    ) : (
      nothing
    )
  } else {
    const page = paged(rows, PAGES.gallery)
    more = page.more
    count = page.visible.length
    body = rows.length ? (
      <Gallery
        {...laid}
        key={view.id}
        rows={page.visible}
        projectId={projectId}
        shown={shown}
        cover={slotColumn('cover', config, columns)}
      />
    ) : (
      nothing
    )
  }

  return (
    <InProject value={projectId}>
      <div ref={box}>
        <Head node={node} view={switcher(tableName ? `${tableName}・${view.name}` : view.name, view.id)}>
          {editable ? (
            <Button small onClick={add}>
              <AinaIcon name="add" />
              {e.add}
            </Button>
          ) : null}
          <Button small variant="ghost" onClick={goes}>
            {text.doc.embed.open}
          </Button>
        </Head>
        {unsaved(state) ? (
          <p className="db-embed-unsaved" role="status">
            {e.unsaved}
          </p>
        ) : null}
        <div className="db-embed-body" data-view={type}>
          {body}
        </div>
        {count !== null && (more || count < state.total) ? (
          <div className="db-embed-foot">
            <span>{t.count(count, state.total)}</span>
            {more ? (
              <Button small variant="ghost" onClick={more}>
                {e.more}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </InProject>
  )
}

/** The window of a row pressed in a doc. The page draws it, outside the editor, and it stays when its block goes. */
export function EmbeddedRow({ asked: { projectId, look, rowId, columnId } }: { asked: RowAsked }) {
  const state = useSyncExternalStore(look.subscribe, look.snapshot)
  const { columns, config } = state
  const at = useContext(EmbedsContext)?.at ?? null
  const access = useAccess(projectId, at)
  const editor = useRef<OpenEditor | null>(null)
  useEffect(() => {
    look.takeOpen = () => editor.current?.save() ?? true
    return () => {
      look.takeOpen = () => true
    }
  }, [look])
  const column = columns.find((c) => c.id === columnId)
  const work = useRowWork({
    ...{ projectId, look, columns, config },
    initial: { rowId, field: column ? { column, value: look.session.row(rowId)?.cells[column.id] ?? null } : null },
  })
  useCalledOffDeletes(state.clashes)
  useFollow(look.session, projectId, { wanted: work.opened !== null, access, past: at !== null })
  // As the database's own page goes with the project. What was being typed has been put with the other changes by now.
  const { setOpened } = work
  useEffect(() => {
    if (access === 'gone') setOpened(null)
  }, [access, setOpened])
  return (
    <InProject value={projectId}>
      <RowWindows
        {...{ projectId, look, columns, editor, work }}
        editable={access === 'edit'}
        notice={unsaved(state) ? e.unsaved : undefined}
      />
    </InProject>
  )
}

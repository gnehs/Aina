/**
 * What is on the calendar across projects (decision 68): one read for the web, and the same one for
 * agents. Each project is read through its own view, so what someone may not see is not there, and
 * nothing counts it. Which rows are events is events.ts.
 */
import { type AccountContext, defineAction, type ReadView } from '../../actions/define'
import { fail } from '../../core/errors'
import { idPrefix, type NodeId, type ProjectId } from '../../core/ids'
import { NodeIdSchema, ProjectIdSchema, z } from '../../core/schema'
import { text } from '../../core/text'
import { byStart, type DayRange, datedViews, eventsOf, isDated, type RowEvent } from './events'
import { loadTable } from './links'
import { type DbTable, listRows, loadColumns, loadTables, loadViews } from './load'
import { isDate, isLink, type View } from './model'
import { cellsOf, viewConfigOf } from './tables'

const LONGEST_DAYS = 400
const AGENT_EVENTS = 200

const DaySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: text.database.issues.day })
  .refine(isDate, { message: text.database.issues.day })
const asked = { from: DaySchema, to: DaySchema, projectId: ProjectIdSchema.optional() }

function checkRange({ from, to }: DayRange): void {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000
  if (days <= 0) fail.invalid([{ path: 'to', message: text.database.issues.rangeBackwards }])
  if (days > LONGEST_DAYS) fail.invalid([{ path: 'to', message: text.database.issues.rangeTooLong(LONGEST_DAYS) }])
}

/**
 * The one asked for, archived or not; one that cannot be seen answers like one that is not there. Asked for
 * none, all that are in use: a draft has not started and an archived project is over.
 */
function projectsOf({ services, session }: AccountContext, projectId: ProjectId | undefined) {
  const readable = services.projects.readable(session)
  if (projectId === undefined) return readable.filter((h) => h.project.lifecycle === 'active')
  return [readable.find((h) => h.project.id === projectId) ?? fail.notFound()]
}

export const viewsOf = (view: ReadView, table: DbTable): View[] =>
  loadViews(view, table).map((v) => ({ id: v.view_id, name: v.name, type: v.type, config: viewConfigOf(v) }))

/**
 * A table's columns and rows as `eventsOf` needs them. What links stand for takes reading other tables,
 * so it is looked up only where a name or a filter rests on it.
 */
function contentOf(view: ReadView, table: DbTable, views: readonly View[], also?: ReadonlySet<string>) {
  const columns = loadColumns(view, table)
  const [name] = columns
  const byId = new Map(columns.map((c) => [c.id, c]))
  const onLinks = views.filter(isDated).some((v) =>
    v.config.filters.some((f) => {
      // One it does not have is of the other side of a relation.
      const column = byId.get(f.column)
      return !column || isLink(column)
    }),
  )
  if (onLinks || (name && isLink(name)) || columns.some((c) => also?.has(c.id) && isLink(c)))
    return loadTable(view, table)
  return { columns, rows: listRows(view, table).map((r) => ({ id: r.row_id, cells: cellsOf(r) })) }
}

type Source = {
  readonly nodeId: NodeId
  /** The database's title, then the table's name. */
  readonly title: string
  readonly table: DbTable
  readonly columns: ReturnType<typeof contentOf>['columns']
  readonly rows: ReturnType<typeof contentOf>['rows']
  readonly views: ReturnType<typeof datedViews>
  readonly events: readonly RowEvent[]
}
/** A table with dates that no view lays out by them yet. */
type Addable = { readonly nodeId: NodeId; readonly tableId: string; readonly title: string; readonly table: string }

/**
 * The tables of a project that are on the calendar, with their events in the range, and those that could be.
 * `also`: columns the caller will read besides, so that the names behind their links are looked up.
 */
export function readCalendar(view: ReadView, range: DayRange, also?: ReadonlySet<string>) {
  const sources: Source[] = []
  const addable: Addable[] = []
  for (const node of view.nodes()) {
    if (node.kind !== 'database') continue
    const nodeId = node.id as NodeId
    for (const table of loadTables(view, nodeId)) {
      const views = viewsOf(view, table)
      if (!views.some(isDated)) {
        if (loadColumns(view, table).some((c) => c.type === 'date'))
          addable.push({ nodeId, tableId: table.id, title: node.title, table: table.name })
        continue
      }
      const { columns, rows } = contentOf(view, table, views, also)
      const dated = datedViews(views, columns)
      if (!dated.length) continue
      const events = eventsOf(rows, columns, views, range)
      sources.push({ nodeId, title: node.title, table, columns, rows, views: dated, events })
    }
  }
  return { sources, addable }
}

/**
 * What the person turned off on this calendar, of what is in the answer and they can see now. What is off
 * stays in `sources` and `events`: the page leaves it out, so turning it on shows it at once.
 */
function hiddenOn(
  ctx: AccountContext,
  overall: boolean,
  views: ReadonlyMap<ProjectId, ReadView>,
): { projectId: ProjectId; nodeId: NodeId | null }[] {
  const databases = new Map<ProjectId, Set<string>>()
  const databasesOf = (projectId: ProjectId, view: ReadView) => {
    const had = databases.get(projectId)
    if (had) return had
    const found = new Set(view.nodes().flatMap((n) => (n.kind === 'database' ? [n.id as string] : [])))
    databases.set(projectId, found)
    return found
  }
  return ctx.services.calendar.hidden(ctx.session, overall).filter(({ projectId, nodeId }) => {
    const view = views.get(projectId)
    return view !== undefined && (nodeId === null || databasesOf(projectId, view).has(nodeId))
  })
}

/**
 * For the web. Nothing is in the answer that can change while the project's clock stands still, or
 * `known` would keep it from being heard of: not the project's name, icon or lifecycle, and not what the
 * reader's role lets them do. The list of projects has those. `hidden` is the exception, and so is
 * outside the projects: it comes with every answer.
 */
export const calendarEvents = defineAction({
  name: 'calendar.events',
  summary: text.database.actions.events,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({
    ...asked,
    /**
     * The clock of each project the caller holds, from an answer to the same `from`, `to` and `projectId`:
     * one that has not moved is not read, and answers `unchanged`. What was held for other days, or for
     * the calendar of all projects, is not to be sent.
     */
    known: z.record(z.string(), z.number().int().nonnegative()).optional(),
  }),
  example: { from: '2026-04-01', to: '2026-05-01' },
  run(ctx, input) {
    checkRange(input)
    const views = new Map<ProjectId, ReadView>()
    const projects = projectsOf(ctx, input.projectId).map((h) => {
      const projectId = h.project.id
      const view = h.view()
      views.set(projectId, view)
      const basis = view.basis()
      if (input.known?.[projectId] === basis) return { projectId, basis, unchanged: true as const }
      const { sources, addable } = readCalendar(view, input)
      return {
        projectId,
        basis,
        sources: sources.map(({ nodeId, title, table, views }) => ({
          nodeId,
          tableId: table.id,
          title,
          table: table.name,
          views: views.map((v) => ({ id: v.view.id, dateColumn: v.date.id, ...(v.end && { endColumn: v.end.id }) })),
        })),
        events: sources.flatMap((s) => s.events.map((e) => ({ tableId: s.table.id, ...e }))).sort(byStart),
        ...(input.projectId !== undefined && { addable }),
      }
    })
    return { projects, hidden: hiddenOn(ctx, input.projectId === undefined, views) }
  },
})

/** For the web: turning a project or a database off a calendar, or back on. It is the person's own choice. */
export const showOnCalendar = defineAction({
  name: 'calendar.show',
  summary: text.database.actions.showOnCalendar,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({
    /** The calendar of all projects, or this project's own. */
    overall: z.boolean(),
    projectId: ProjectIdSchema,
    /** null: the whole project, which only the calendar of all projects can do without. */
    nodeId: NodeIdSchema.nullable(),
    shown: z.boolean(),
  }),
  example: { overall: true, projectId: `${idPrefix.project}01JEXAMPLE0000000000000000`, nodeId: null, shown: false },
  run(ctx, { overall, projectId, nodeId, shown }) {
    if (!overall && nodeId === null) fail.invalid([{ path: 'nodeId', message: text.database.issues.oneDatabase }])
    ctx.services.calendar.set(ctx.session, overall, { projectId, nodeId }, shown)
    return {}
  },
})

/** For agents: the same events with the names `write_rows` takes, and no more of them than fit an answer. */
export const listEvents = defineAction({
  name: 'calendar.list_events',
  summary: text.database.actions.listEvents,
  mcp: { tool: 'list_events' },
  scope: 'account',
  mutates: false,
  input: z.object(asked),
  example: { from: '2026-04-01', to: '2026-05-01', projectId: `${idPrefix.project}01JEXAMPLE0000000000000000` },
  run(ctx, input) {
    checkRange(input)
    const bases = new Map<string, number>()
    const found = projectsOf(ctx, input.projectId)
      .flatMap(({ project, view: open }) => {
        const view = open()
        bases.set(project.id, view.basis())
        return readCalendar(view, input).sources.flatMap((source) =>
          source.events.map((event) => ({ ...event, project, source })),
        )
      })
      .sort(byStart)
    const listed = found.slice(0, AGENT_EVENTS)
    return {
      events: listed.map(({ project, source, rowId, column, title, start, end, endColumn }) => {
        const named = (id: string) => source.columns.find((c) => c.id === id)?.name ?? id
        return {
          projectId: project.id,
          project: project.name,
          nodeId: source.nodeId,
          database: source.title,
          tableId: source.table.id,
          table: source.table.name,
          rowId,
          column: named(column),
          title,
          start,
          ...(end !== undefined && endColumn !== undefined && { endColumn: named(endColumn), end }),
        }
      }),
      /** For writing what was listed: only of the projects in the list. */
      basis: Object.fromEntries(listed.map(({ project }) => [project.id, bases.get(project.id) ?? 0])),
      total: found.length,
      ...(found.length > listed.length && {
        truncated: text.database.issues.eventsCut(found.length, listed.length),
      }),
    }
  },
})

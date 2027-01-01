/**
 * Calendar subscriptions (docs/decisions/88): the iCalendar file of one, and the actions the dialog uses.
 * What is in the file is what its person sees on that calendar, which calendar.ts reads.
 */
import { type AccountContext, defineAction, type ReadView } from '../../actions/define'
import type { ProjectFacts } from '../../core/access'
import { fail } from '../../core/errors'
import { icsDate, icsInstant, icsLines, icsText, instantIn } from '../../core/ics'
import type { NodeId, ProjectId } from '../../core/ids'
import { ProjectIdSchema, z } from '../../core/schema'
import { dayIn } from '../../core/starters/dates'
import { text } from '../../core/text'
import { readCalendar, viewsOf } from './calendar'
import { byStart, datedViews, type RowEvent } from './events'
import { findTable, loadColumns, loadTables } from './load'
import { type Column, cellText } from './model'

/** As many events as one file holds: those nearest today. */
export const FEED_EVENTS = 3000
/** As much of one cell as goes in a description. */
const VALUE = 2000

type Read = { readonly project: ProjectFacts; readonly view: ReadView }

export type FeedContent = {
  readonly projects: readonly Read[]
  readonly overall: boolean
  readonly hidden: readonly { readonly projectId: ProjectId; readonly nodeId: NodeId | null }[]
  readonly columns: readonly { readonly tableId: string; readonly columnId: string }[]
  /** The person's time zone. */
  readonly zone: string
  readonly madeAt: string
}

/** The projects a calendar has on it: of all, those in use, as on the page. */
const onCalendar = <T extends { readonly project: ProjectFacts }>(all: readonly T[], overall: boolean) =>
  overall ? all.filter((p) => p.project.lifecycle === 'active') : all

const dayAfter = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)
const yearsFrom = (day: string, years: number) => `${Number(day.slice(0, 4)) + years}${day.slice(4)}`
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b))

/** How far from today an event is: nothing while today is one of its days. */
function awayFrom(today: string, { start, end }: RowEvent): number {
  const [first, last] = [start.slice(0, 10), (end ?? start).slice(0, 10)]
  if (first > today) return daysApart(first, today)
  return last < today ? daysApart(today, last) : 0
}

/**
 * When it is. A start without a time makes whole days of it, and the day after the last one is where they
 * end. `zone` null: the times are written as filled in, for whoever reads them to take as their own.
 */
function whenLines({ start, end }: RowEvent, zone: string | null): string[] {
  if (start.length === 10) {
    return [
      `DTSTART;VALUE=DATE:${icsDate(start)}`,
      `DTEND;VALUE=DATE:${icsDate(dayAfter((end ?? start).slice(0, 10)))}`,
    ]
  }
  const at = (wall: string) => (zone === null ? icsDate(wall) : icsInstant(instantIn(zone, wall)))
  // An end day with no time lasts until it is over; on the day of the start it says no more than the start.
  const until = end?.length === 10 ? (end > start.slice(0, 10) ? `${dayAfter(end)}T00:00` : undefined) : end
  const [from, to] = [at(start), until === undefined ? undefined : at(until)]
  return [`DTSTART:${from}`, ...(to !== undefined && to > from ? [`DTEND:${to}`] : [])]
}

/** The file of a subscription. `floating`: times as filled in, for Apple; else in UTC (decision 88). */
export function feedFile(
  { projects, overall, hidden, columns, zone, madeAt }: FeedContent,
  { floating, now, origin }: { floating: boolean; now: Date; origin: string },
): string {
  const today = dayIn(zone, now)
  const range = { from: yearsFrom(today, -1), to: yearsFrom(today, 2) }
  const chosen = new Map<string, Set<string>>()
  for (const { tableId, columnId } of columns) chosen.set(tableId, (chosen.get(tableId) ?? new Set()).add(columnId))
  const also = new Set(columns.map((c) => c.columnId))
  const read = onCalendar(projects, overall).map(({ project, view }) => ({
    project,
    sources: readCalendar(view, range, also).sources,
  }))
  /** With one project on it, it is not said with each event, as the list on the page does not. */
  const spread = read.filter((p) => p.sources.length).length > 1

  const found = read.flatMap(({ project, sources }) => {
    const off = (nodeId: NodeId) =>
      hidden.some((h) => h.projectId === project.id && (h.nodeId === null || h.nodeId === nodeId))
    return sources
      .filter((source) => !off(source.nodeId))
      .flatMap((source) => {
        const tables = sources.filter((s) => s.nodeId === source.nodeId).length
        const database = tables > 1 ? `${source.title}・${source.table.name}` : source.title
        const from = spread ? `${project.name}・${database}` : database
        const added = source.columns.filter((c) => chosen.get(source.table.id)?.has(c.id) && c.type !== 'file')
        const rows = new Map(added.length ? source.rows.map((r) => [r.id, r.cells]) : [])
        return source.events.map((event) => ({ event, project, source, from, added, cells: rows.get(event.rowId) }))
      })
  })
  const kept = found
    .sort((a, b) => awayFrom(today, a.event) - awayFrom(today, b.event) || byStart(a.event, b.event))
    .slice(0, FEED_EVENTS)
    .sort((a, b) => byStart(a.event, b.event))

  const stamp = icsInstant(Date.parse(madeAt))
  const [only] = projects
  const name = icsText(overall || !only ? text.calendarFeed.allName : only.project.name)
  const said = (column: Column, value: string) => text.joins.labelled(column.name, value.slice(0, VALUE))
  return icsLines([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Aina//Calendar//EN',
    'CALSCALE:GREGORIAN',
    `NAME:${name}`,
    `X-WR-CALNAME:${name}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...kept.flatMap(({ event, project, source, from, added, cells }) => {
      const title = event.title || text.calendarFeed.untitled
      const details = added.flatMap((column) => {
        const value = cells ? cellText(cells[column.id], column) : ''
        return value === '' ? [] : [said(column, value)]
      })
      const ids = [event.rowId, event.column, source.table.id].map(encodeURIComponent)
      const row = new URLSearchParams({ table: source.table.id, row: event.rowId })
      return [
        'BEGIN:VEVENT',
        `UID:${ids.join('.')}@aina`,
        // Not the time the file is made: an unchanged calendar must be an unchanged file.
        `DTSTAMP:${stamp}`,
        ...whenLines(event, floating ? null : zone),
        `SUMMARY:${icsText(event.label ? `${title}・${event.label}` : title)}`,
        `DESCRIPTION:${icsText([from, ...details].join('\n'))}`,
        `URL:${origin}/p/${encodeURIComponent(project.id)}/n/${encodeURIComponent(source.nodeId)}?${row}`,
        'END:VEVENT',
      ]
    }),
    'END:VCALENDAR',
  ])
}

/** The tables on a calendar, each with the columns that may be added to its events: not its title, not files. */
function choosable(view: ReadView) {
  return view.nodes().flatMap((node) => {
    if (node.kind !== 'database') return []
    const nodeId = node.id as NodeId
    const tables = loadTables(view, nodeId).flatMap((table) => {
      const columns = loadColumns(view, table)
      if (!datedViews(viewsOf(view, table), columns).length) return []
      return [{ table, columns: columns.slice(1).filter((c) => c.type !== 'file') }]
    })
    return tables.map(({ table, columns }) => ({
      nodeId,
      tableId: table.id,
      title: tables.length > 1 ? `${node.title}・${table.name}` : node.title,
      columns,
    }))
  })
}

/** The projects of one calendar as the caller reads them now, without what they turned off on it. */
function tablesFor({ services, session }: AccountContext, projectId: ProjectId | null) {
  const overall = projectId === null
  const readable = services.projects.readable(session)
  const projects = onCalendar(overall ? readable : readable.filter((h) => h.project.id === projectId), overall)
  const hidden = services.calendar.hidden(session, overall)
  return projects.flatMap(({ project, view }) =>
    choosable(view())
      .filter((t) => !hidden.some((h) => h.projectId === project.id && (h.nodeId === null || h.nodeId === t.nodeId)))
      .map((t) => ({ project, ...t })),
  )
}

/** What the dialog shows. The two addresses are the same secret, for the two ways of writing times. */
function answer(ctx: AccountContext, projectId: ProjectId | null) {
  const feed = ctx.services.calendarFeeds.of(ctx.session, projectId)
  if (!feed) return { feed: null }
  // Only over HTTP is it known where the person has Aina open, and this is for the web.
  const address = `${ctx.from?.site ?? ''}/calendar-feed/${feed.secret}`
  const tables = tablesFor(ctx, projectId).flatMap(({ project, tableId, title, columns }) =>
    columns.length
      ? {
          projectId: project.id,
          project: project.name,
          tableId,
          title,
          columns: columns.map((c) => ({
            id: c.id,
            name: c.name,
            included: feed.columns.some((f) => f.tableId === tableId && f.columnId === c.id),
          })),
        }
      : [],
  )
  return {
    feed: { apple: `${address}/floating.ics`, other: `${address}/utc.ics`, limit: FEED_EVENTS, tables },
  }
}

/** Whose calendar: one project's, or left out, that of all projects. */
const which = { projectId: ProjectIdSchema.optional() }
const common = { mcp: null, humanOnly: true, scope: 'account' } as const
const example = {}
const whose = z.object(which)

export const calendarFeed = defineAction({
  ...common,
  name: 'calendar.feed',
  summary: text.calendarFeed.actions.get,
  mutates: false,
  input: whose,
  example,
  run: (ctx, { projectId }) => answer(ctx, projectId ?? null),
})

export const openCalendarFeed = defineAction({
  ...common,
  name: 'calendar.feed_open',
  summary: text.calendarFeed.actions.open,
  mutates: true,
  input: whose,
  example,
  run(ctx, { projectId }) {
    ctx.services.calendarFeeds.open(ctx.session, projectId ?? null)
    return answer(ctx, projectId ?? null)
  },
})

export const replaceCalendarFeed = defineAction({
  ...common,
  name: 'calendar.feed_replace',
  summary: text.calendarFeed.actions.replace,
  mutates: true,
  input: whose,
  example,
  run(ctx, { projectId }) {
    ctx.services.calendarFeeds.replace(ctx.session, projectId ?? null)
    return answer(ctx, projectId ?? null)
  },
})

export const closeCalendarFeed = defineAction({
  ...common,
  name: 'calendar.feed_close',
  summary: text.calendarFeed.actions.close,
  mutates: true,
  input: whose,
  example,
  run(ctx, { projectId }) {
    ctx.services.calendarFeeds.close(ctx.session, projectId ?? null)
    return answer(ctx, projectId ?? null)
  },
})

export const setCalendarFeedColumn = defineAction({
  ...common,
  name: 'calendar.feed_column',
  summary: text.calendarFeed.actions.column,
  mutates: true,
  input: z.object({
    ...which,
    of: z.object({ projectId: ProjectIdSchema, tableId: z.string().max(100), columnId: z.string().max(100) }),
    included: z.boolean(),
  }),
  example: {
    of: { projectId: 'prj_01JEXAMPLE0000000000000000', tableId: 'tbl_01JEXAMPLE', columnId: 'col_example' },
    included: true,
  },
  run(ctx, { projectId, of, included }) {
    const scope = projectId ?? null
    // Taking one away is always allowed; adding asks that it is there to be read and may be added.
    if (included) {
      if (scope !== null && scope !== of.projectId) fail.notFound()
      const handle = ctx.services.projects.readable(ctx.session).find((h) => h.project.id === of.projectId)
      const view = handle?.view() ?? fail.notFound()
      const table = findTable(view, of.tableId) ?? fail.notFound()
      const offered = loadColumns(view, table)
        .slice(1)
        .some((c) => c.id === of.columnId && c.type !== 'file')
      if (!offered) fail.notFound()
    }
    ctx.services.calendarFeeds.setColumn(ctx.session, scope, of, included)
    return answer(ctx, scope)
  },
})

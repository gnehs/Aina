/**
 * The sample projects (docs/decisions/40). Each is made through the same actions a person or an agent
 * uses, in the person's name, and is an ordinary project from then on: nothing remembers what it was
 * made from. All that is kept is on the account: whether it was given them, and which ones are still
 * being filled, so that a half made one is removed before anyone sees it.
 */
import { assertSession, type Session } from '../core/actor'
import { fail } from '../core/errors'
import { type NodeId, newId, type ProjectId, type UserId } from '../core/ids'
import type { NodeKind } from '../core/kinds'
import { currentLanguage } from '../core/speaking'
import type { SampleKind } from '../core/starters'
import { dayIn } from '../core/starters/dates'
import * as food from '../core/starters/food'
import * as trip from '../core/starters/travel'
import { travelAppFiles } from '../core/starters/travel-app'
import * as welcome from '../core/starters/welcome'
import { type StarterWords, starterWords } from '../core/starters/words'
import { connectPrompt, text } from '../core/text'
import type { AinaDb } from '../store/aina-db'
import { failpoint } from '../store/failpoint'
import type { Deletion } from './deletion'
import { sampleFiles } from './samples'
import type { ProjectServices } from './services'
import { writeMetaFor } from './services'

export type StarterDeps = {
  readonly aina: AinaDb
  readonly deletion: Deletion
  /** `invoke` by action name, answering the value and throwing when it is refused. */
  readonly call: <T = unknown>(session: Session, action: string, input: unknown) => Promise<T>
  readonly createProject: (
    session: Session,
    meta: ReturnType<typeof writeMetaFor>,
    input: { name: string },
    id: ProjectId,
  ) => unknown
  readonly apps: Pick<ProjectServices['apps'], 'start'>
  /** Which programs beside aina this install has. */
  readonly has: { readonly browser: boolean; readonly terminal: boolean }
  readonly siteUrl: () => string
  readonly now: () => Date
  readonly log: (message: string, error: unknown) => void
}

/** Where to take someone who was just given something. */
export type Opening = { readonly projectId: ProjectId; readonly nodeId: string }

type Trip = NonNullable<welcome.WelcomeFacts['trip']>

export function createStarters(deps: StarterDeps) {
  const { aina, call } = deps
  const reason = () => text.starters.reason

  /** One at a time for each person, so two tabs never make two of anything. */
  const queues = new Map<UserId, Promise<unknown>>()
  function inTurn<T>(userId: UserId, work: () => Promise<T>): Promise<T> {
    const mine = (queues.get(userId) ?? Promise.resolve()).then(work, work)
    const settled = mine
      .catch(() => undefined)
      .then(() => {
        if (queues.get(userId) === settled) queues.delete(userId)
      })
    queues.set(userId, settled)
    return mine
  }

  const userOf = (session: Session): UserId => {
    assertSession(session)
    return session.actor.kind === 'human' ? session.actor.userId : fail.notFound()
  }

  /** Whatever is listed as being filled while nothing of this person's runs was left by a stop or a failure. */
  function sweep(userId: UserId) {
    const { building } = aina.starterState(userId)
    for (const id of building) if (aina.project(id)) deps.deletion.delete(id, () => {})
    if (building.length) aina.setStarterState(userId, [])
  }

  /** `base`, or with a number after it when this person already sees a project called that. */
  async function freeName(session: Session, base: string) {
    const { projects } = await call<{ projects: { name: string }[] }>(session, 'projects.list', {})
    const taken = new Set(projects.map((p) => p.name))
    let name = base
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
    return name
  }

  async function project(session: Session, userId: UserId, name: string, icon: string): Promise<ProjectId> {
    const id = newId.project()
    aina.setStarterState(userId, [...aina.starterState(userId).building, id])
    deps.createProject(session, writeMetaFor(aina, session, 'projects.create', { reason: reason() }), { name }, id)
    await call(session, 'projects.set_icon', { projectId: id, icon })
    return id
  }

  /** A write on the project as it is now. */
  async function write<T = unknown>(session: Session, projectId: ProjectId, action: string, input: object) {
    const { basis } = await call<{ basis: number }>(session, 'projects.get', { projectId })
    return call<T>(session, action, { ...input, projectId, basis, reason: reason() })
  }

  async function node(session: Session, projectId: ProjectId, kind: NodeKind, title: string, icon: string) {
    const made = await write<{ id: NodeId }>(session, projectId, 'tree.create_node', {
      parentId: null,
      kind,
      title,
      icon,
    })
    return made.id
  }

  const fill = (session: Session, projectId: ProjectId, nodeId: string, markdown: string) =>
    write(session, projectId, 'doc.insert_blocks', { nodeId, afterBlockId: null, markdown })

  async function schedule(session: Session, projectId: ProjectId, nodeId: string, grid: trip.ScheduleGrid) {
    const tab = 'sheet1'
    const style = (extra: object) => ({ vt: 2, tb: 3, ...extra })
    const head = style({ bl: 1, bg: { rgb: '#eef0f2' }, cl: { rgb: '#1f2933' }, ht: 2 })
    /** A thin line around a block, so two of one color do not read as one. */
    const line = { s: 1, cl: { rgb: '#7b8794' } }
    const styled: Record<number, Record<number, { s: object }>> = {}
    const look = (r: number, c: number, s: object) => {
      styled[r] = { ...styled[r], [c]: { s } }
    }
    for (let c = 0; c < grid.header.length; c++) look(0, c, head)
    for (const b of grid.blocks) {
      for (let r = b.row; r < b.row + b.rows; r++) {
        const bd = {
          l: line,
          r: line,
          ...(r === b.row ? { t: line } : {}),
          ...(r === b.row + b.rows - 1 ? { b: line } : {}),
        }
        look(r, b.col, style({ bg: { rgb: b.color }, cl: { rgb: '#1f2933' }, ht: 2, bd }))
      }
    }
    for (let r = 1; r <= grid.body.length; r++) look(r, 0, style({ n: { pattern: 'hh:mm' } }))
    grid.expenses.forEach((_, i) => {
      const total = i === grid.expenses.length - 2
      const bold = i === 0 || total ? { bl: 1 } : {}
      const r = grid.expensesAt + i
      look(r, 0, i === 1 ? head : style(bold))
      look(r, 1, i === 1 ? head : style({ ...bold, n: { pattern: '#,##0' } }))
    })
    const merges = grid.blocks
      .filter((b) => b.rows > 1)
      .map((b) => ({ startRow: b.row, endRow: b.row + b.rows - 1, startColumn: b.col, endColumn: b.col }))
    // The readback lists exactly the cells the params name, in their order: by row, then column.
    const cells = Object.entries(styled).flatMap(([r, row]) =>
      Object.entries(row).map(([c, cell]) => [tab, Number(r), Number(c), cell]),
    )
    const widths = grid.widths.map((w, c) => [c, { w }] as const)
    await write(session, projectId, 'sheet.apply', {
      nodeId,
      mutations: [
        { id: 'sheet.mutation.set-range-values', params: { subUnitId: tab, cellValue: styled }, cells },
        ...merges.map((range, i) => ({
          id: 'sheet.mutation.add-worksheet-merge',
          params: { subUnitId: tab, ranges: [range] },
          merges: merges.slice(0, i + 1),
        })),
        {
          id: 'sheet.mutation.set-worksheet-col-width',
          params: {
            subUnitId: tab,
            ranges: [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: widths.length - 1 }],
          },
          cols: widths,
        },
      ],
    })
    const lastColumn = String.fromCharCode('A'.charCodeAt(0) + grid.header.length - 1)
    await write(session, projectId, 'sheet.edit_range', {
      nodeId,
      range: `A1:${lastColumn}${grid.body.length + 1}`,
      values: [grid.header, ...grid.body.map((row) => row.map((v) => v || null))],
    })
    await write(session, projectId, 'sheet.edit_range', {
      nodeId,
      range: `A${grid.expensesAt + 1}:B${grid.expensesAt + grid.expenses.length}`,
      values: grid.expenses.map((row) => row.map((v) => (v === '' ? null : v))),
    })
  }

  /** These tables in a database just made, in place of the one it started with. */
  async function newTables(
    session: Session,
    projectId: ProjectId,
    nodeId: string,
    added: readonly { readonly name: string; readonly columns: readonly object[] }[],
  ) {
    const before = await call<{ tables: { name: string }[] }>(session, 'database.table_names', { projectId, nodeId })
    await write(session, projectId, 'database.change_tables', {
      nodeId,
      ops: [
        ...added.map((table) => ({ op: 'add', ...table })),
        ...before.tables.map((t) => ({ op: 'delete', table: t.name })),
      ],
    })
  }

  /** The database with its three tables and their views; answers the table of bookings, shown as a calendar. */
  async function database(
    session: Session,
    projectId: ProjectId,
    nodeId: string,
    plan: trip.TravelPlan,
    w: StarterWords['travel'],
  ) {
    const columns = trip.tablesOf(w)
    await newTables(
      session,
      projectId,
      nodeId,
      (['places', 'bookings', 'plan'] as const).map((key) => ({ name: w.tables[key], columns: columns[key] })),
    )
    for (const key of ['places', 'bookings', 'plan'] as const) {
      await write(session, projectId, 'database.write_rows', {
        nodeId,
        table: w.tables[key],
        rows: plan.rows[key].map((cells) => ({ cells })),
      })
    }
    const view = async (table: string, name: string, type: 'calendar' | 'gallery') =>
      (
        await write<{ viewId: string }>(session, projectId, 'database.change_view', {
          nodeId,
          table,
          change: { op: 'add', name, type },
        })
      ).viewId
    await view(w.tables.places, text.starters.gallery, 'gallery')
    const calendar = await view(w.tables.bookings, text.starters.calendar, 'calendar')
    // In front of the others, so a link to the table opens the calendar.
    await write(session, projectId, 'database.change_view', {
      nodeId,
      table: w.tables.bookings,
      change: { op: 'move', viewId: calendar, after: null },
    })
    await view(w.tables.plan, text.starters.calendar, 'calendar')
    const { tables } = await call<{ tables: { id: string; name: string }[] }>(session, 'database.table_names', {
      projectId,
      nodeId,
    })
    return tables.find((t) => t.name === w.tables.bookings)?.id ?? fail.notFound()
  }

  async function travel(session: Session, userId: UserId) {
    const timeZone = aina.user(userId)?.timezone ?? 'UTC'
    const language = currentLanguage()
    const words = starterWords[language]
    const w = words.travel
    const plan = trip.travelPlan(dayIn(timeZone, deps.now()), words)
    const name = await freeName(session, w.name)
    const id = await project(session, userId, name, trip.travelIcon)
    const names = w.pages
    const icons = trip.nodeIcons
    const overview = await node(session, id, 'doc', names.overview, icons.overview)
    const sheet = await node(session, id, 'sheet', names.schedule, icons.schedule)
    const data = await node(session, id, 'database', names.data, icons.data)
    const app = await node(session, id, 'app', names.app, icons.app)
    await schedule(session, id, sheet, trip.scheduleGrid(plan, w))
    const bookings = await database(session, id, data, plan, w)
    try {
      await deps.apps.start(session, id, app, (dir) => travelAppFiles(dir, data, words, language), reason())
    } catch (e) {
      // Without git here the APP keeps the template; the rest of the trip is whole all the same.
      deps.log('the sample APP was not written:', e)
    }
    const at = (n: string) => `/p/${id}/n/${n}`
    const paths = { calendar: `${at(data)}?table=${bookings}`, data: at(data), schedule: at(sheet), app: at(app) }
    await fill(session, id, overview, trip.overview(plan, w, paths))
    const links: Trip = {
      name,
      project: `/p/${id}`,
      overview: at(overview),
      schedule: at(sheet),
      data: at(data),
      app: at(app),
    }
    return { opening: { projectId: id, nodeId: overview } satisfies Opening, links }
  }

  /** The map of award-winning places to eat: its data, the APP that draws it, and a page about both. */
  async function foodMap(session: Session, userId: UserId) {
    const w = starterWords[currentLanguage()].food
    const rows = food.foodRows(w)
    const name = await freeName(session, w.name)
    const id = await project(session, userId, name, food.foodIcon)
    const app = await node(session, id, 'app', w.pages.app, food.nodeIcons.app)
    const data = await node(session, id, 'database', w.pages.data, food.nodeIcons.data)
    const about = await node(session, id, 'doc', w.pages.about, food.nodeIcons.about)
    await newTables(session, id, data, food.foodTables(w, rows))
    for (const [table, all] of [
      [w.tables.stores, rows.stores],
      [w.tables.awards, rows.awards],
    ] as const) {
      await write(session, id, 'database.write_rows', { nodeId: data, table, rows: all })
    }
    try {
      const source = (dir: string) =>
        sampleFiles('food', dir, {
          generated: food.foodGenerated(data, w),
          manifest: { read: [data], write: [], cover: food.foodCover(w) },
          words: {
            title: w.cover.title,
            subtitle: w.cover.subtitle,
            plate: w.app.plateTab,
            sweet: w.app.sweetTab,
            bib: w.app.bibTab,
          },
        })
      await deps.apps.start(session, id, app, source, reason())
    } catch (e) {
      deps.log('the sample APP was not written:', e)
    }
    const paths = { app: `/p/${id}/n/${app}`, data: `/p/${id}/n/${data}` }
    await fill(session, id, about, food.foodDoc(w, { ...paths, project: name }))
    return { projectId: id, nodeId: app } satisfies Opening
  }

  /** The welcome project is made first, so it stands first, and written last, so it can link to the trip. */
  async function welcomeProject(session: Session, userId: UserId, makeTrip: () => Promise<Trip | null>) {
    const words = starterWords[currentLanguage()]
    const name = await freeName(session, words.welcome.name)
    const id = await project(session, userId, name, welcome.welcomeIcon)
    const doc = await node(session, id, 'doc', words.welcome.page, welcome.welcomeDocIcon)
    failpoint('starter.between')
    const links = await makeTrip()
    await fill(
      session,
      id,
      doc,
      welcome.welcomeDoc(
        {
          prompt: connectPrompt(deps.siteUrl()),
          isAdmin: aina.user(userId)?.isAdmin === true,
          ...deps.has,
          here: { files: `/p/${id}/files`, automation: `/p/${id}/automation` },
          trip: links,
        },
        words,
      ),
    )
    return { projectId: id, nodeId: doc } satisfies Opening
  }

  /** All of what `make` makes, or none of it. */
  async function whole<T>(userId: UserId, make: () => Promise<T>, given: boolean): Promise<T> {
    sweep(userId)
    try {
      const made = await make()
      aina.setStarterState(userId, [], given)
      return made
    } catch (e) {
      sweep(userId)
      throw e
    }
  }

  return {
    /** The two projects, the first time this account asks. `open` is where to land, null when nothing was made. */
    first(session: Session): Promise<{ open: Opening | null }> {
      const userId = userOf(session)
      return inTurn(userId, async () => {
        if (aina.starterState(userId).given) {
          sweep(userId)
          return { open: null }
        }
        try {
          const open = await whole(
            userId,
            () => welcomeProject(session, userId, async () => (await travel(session, userId)).links),
            true,
          )
          return { open }
        } catch (e) {
          // Nobody is kept out of Aina by a sample. It is tried again the next time.
          deps.log('the sample projects were not made:', e)
          return { open: null }
        }
      })
    },

    /** One more copy, whenever someone asks. */
    add(session: Session, kind: SampleKind): Promise<Opening> {
      const userId = userOf(session)
      const make: Readonly<Record<SampleKind, () => Promise<Opening>>> = {
        welcome: () => welcomeProject(session, userId, async () => null),
        travel: async () => (await travel(session, userId)).opening,
        food: () => foodMap(session, userId),
      }
      return inTurn(userId, () => whole(userId, make[kind], false))
    },
  }
}

export type Starters = ReturnType<typeof createStarters>

/**
 * Two people editing one database over a network that delays and loses answers. Every run is random
 * with a fixed seed, down to the order in which steps of the network and timers happen; the seed is in
 * the test's name.
 */
import { afterAll, describe, expect, onTestFinished, test } from 'bun:test'
import {
  type CellValue,
  type Column,
  cellText,
  filterRows,
  limits,
  sameValue,
  sortRows,
  type ViewConfig,
} from '../../../../../server/src/kinds/database/model'
import { cleanupTempDirs } from '../../../../../server/src/testing/tmp'
import { createWorld } from '../../../../../server/src/testing/world'
import { ApiError, type ApiFailure } from '../../../api/client'
import type { Output } from '../../../api/contract'
import { failureOf } from '../../../api/failure'
import type { TableLook } from './look'
import { fits, judge } from './rules'
import { type ColumnOp, type Link, type Preview, TableSession, type ViewPatch } from './session'

afterAll(cleanupTempDirs)

type Rows = Extract<Output<'database.rows'>, { unchanged: false }>

/** The one look each session here has, as the database's page has one. Made before anything happens to the table. */
const looks = new WeakMap<TableSession, TableLook>()
function on(s: TableSession): TableLook {
  const look = looks.get(s) ?? s.look(null)
  looks.set(s, look)
  return look
}

function random(seed: number) {
  let s = seed
  const next = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    return s / 0x7fffffff
  }
  return { chance: (p: number) => next() < p, int: (n: number) => Math.floor(next() * n) }
}

/** Told of every change to the columns: the table before and after it, and what was asked for. */
type Changed = (before: Rows, after: Rows, input: object) => void

/** A real server with one database, and sessions on it whose network can be told to fail. */
async function setup(seed = 1) {
  const { chance, int } = random(seed)
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })
  const { id: nodeId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis,
    parentId: null,
    kind: 'database',
    title: '景點',
  })
  /** `loss` is the chance a request or its answer gets lost; with `answers` 0, writes arrive but no answer does. */
  const net = {
    loss: 0,
    answers: 1,
    refusal: null as ApiFailure | null,
    /** Words the server will not take. */
    taboo: null as string | null,
    changed: null as Changed | null,
  }
  /** Everything waiting for its turn: steps of the network and timers. */
  const events: (() => void)[] = []
  const pause = () => new Promise<void>((r) => events.push(r))
  const settle = () => new Promise((r) => setImmediate(r))
  /** Lets up to `n` of them happen, in whatever order the seed picks. */
  async function happen(n: number) {
    for (let i = 0; i < n && events.length; i++) {
      events.splice(int(events.length), 1)[0]?.()
      await settle()
    }
  }
  /** Lets everything happen until `job` is done. */
  async function through<T>(job: Promise<T>): Promise<T> {
    let done = false
    const watched = job.finally(() => {
      done = true
    })
    while (!done) {
      await happen(1)
      await settle()
    }
    return watched
  }

  async function send<T>(action: string, input: object) {
    await pause()
    if (net.refusal) throw new ApiError(net.refusal)
    if (net.taboo && JSON.stringify(input).includes(net.taboo)) {
      throw new ApiError({ code: 'invalid', message: '不行', issues: [{ path: 'rows', message: '這個字不能存' }] })
    }
    const down = () => new ApiError({ code: 'network', message: 'down' })
    if (chance(net.loss)) throw down()
    const before = net.changed && action === 'database.change_schema' ? await server() : null
    const r = await w.invoke(ann.session, action, { projectId, ...input })
    if (before && r.ok && !('dry_run' in input)) net.changed?.(before, await server(), input)
    await pause()
    // The write is done; only its answer is lost.
    if (net.answers === 0 || chance(net.loss)) throw down()
    if (!r.ok) throw new ApiError(r.error as ApiFailure)
    return { value: r.value as T, changeId: r.change?.changeId ?? null }
  }
  const link: Link = {
    rows: async (since, links) => {
      const known = { ...(since === undefined ? {} : { since }), ...(links ? { links } : {}) }
      return (await send<Output<'database.rows'>>('database.rows', { nodeId, ...known })).value
    },
    write: {
      writeRows: async (input) => (await send('database.save_rows', { nodeId, ...input })).changeId,
      setView: async ({ basis, viewId, config }) => {
        await send('database.change_view', { nodeId, basis, change: { op: 'set', viewId }, config })
      },
      async changeView(input) {
        const r = await send<Output<'database.change_view'>>('database.change_view', { nodeId, ...input })
        return { viewId: r.value.viewId, changeId: r.changeId }
      },
      async changeSchema(input) {
        const r = await send<Output<'database.change_schema'>>('database.change_schema', { nodeId, ...input })
        return { effects: r.value.effects, changeId: r.changeId }
      },
      undo: async (changeId) =>
        (await send<Output<'history.undo'>>('history.undo', { changeId })).value.change?.changeId ?? null,
    },
    writers: async () => new Map(),
    inTree: () => true,
    report: (error) => {
      throw error
    },
    later: (_, job) => {
      let live = true
      events.push(() => (live ? job() : undefined))
      return () => {
        live = false
      }
    },
  }
  const open = async () => {
    const s = new TableSession(link)
    on(s)
    s.setEditable(true)
    await through(s.load())
    return s
  }
  const server = () => w.ok<Rows>(ann.session, 'database.rows', { projectId, nodeId })
  const at = async () => ({ projectId, nodeId, basis: (await server()).basis })
  /** What someone else does, whatever the network of the sessions here is like. */
  const elsewhere = async (action: string, input: object) => w.ok(ann.session, action, { ...(await at()), ...input })
  /** Someone writes in the project, and not in this table. */
  const addPage = async () => {
    const page = { projectId, basis: (await server()).basis, parentId: null, kind: 'doc', title: '行程' }
    await w.ok(ann.session, 'tree.create_node', page)
  }
  /** One more view, that everyone who opens the table after this has. */
  const addView = async (config: Pick<ViewConfig, 'filters' | 'sorts'>) => {
    const change = { op: 'add', name: '另一個', type: 'table' }
    const { viewId } = await w.ok<{ viewId: string }>(ann.session, 'database.change_view', { ...(await at()), change })
    await w.ok(ann.session, 'database.change_view', { ...(await at()), change: { op: 'set', viewId }, config })
    return viewId
  }
  return {
    nodeId,
    link,
    open,
    server,
    elsewhere,
    addPage,
    addView,
    net,
    chance,
    int,
    happen,
    through,
    close: () => w.close(),
  }
}

const columnOf = (s: TableSession, id: string): Column => {
  const column = s.snapshot().columns.find((c) => c.id === id)
  if (!column) throw new Error(`no column ${id}`)
  return column
}

const cellClashes = (s: TableSession) => s.snapshot().clashes.flatMap((c) => (c.kind === 'cell' ? [c] : []))

const shown = (rows: readonly { id: string; cells: object }[]) => rows.map((r) => [r.id, r.cells])

/** One row, saved, with these words in its first column. */
const named = async (words: string) => {
  const it = await setup()
  const a = await it.open()
  const id = on(a).create(undefined)
  on(a).edit(id, columnOf(a, 'col_name'), words, null)
  await it.through(a.save())
  return { ...it, a, id, cell: (s: TableSession) => s.row(id)?.cells.col_name }
}

describe('one table, step by step', () => {
  test('as a restore point has it, nothing can be changed and nothing is sent', async () => {
    const { link, through, server, id, close } = await named('清水寺')
    const before = await server()
    const s = new TableSession({ ...link, write: null })
    on(s)
    s.setEditable(true)
    await through(s.load())
    on(s).setView({ sorts: [{ column: 'col_name', desc: true }] })
    on(s).edit(id, columnOf(s, 'col_name'), '改了', '清水寺')
    s.flush()
    await through(s.save())
    expect(s.unsaved()).toBe(false)
    expect(await server()).toEqual(before)
    close()
  })

  test('someone else changed the same cell: both versions are kept until one is picked', async () => {
    const { open, through, server, a, id, cell, close } = await named('清水寺')
    const b = await open()
    on(a).edit(id, columnOf(a, 'col_name'), '清水寺（早上）', '清水寺')
    await through(a.save())
    on(b).edit(id, columnOf(b, 'col_name'), '清水寺（晚上）', '清水寺')
    await through(b.save())
    const [clash] = cellClashes(b)
    expect(clash).toMatchObject({ mine: '清水寺（晚上）', theirs: { value: '清水寺（早上）' } })
    expect(cell(b)).toBe('清水寺（早上）')
    expect(b.unsaved()).toBe(true)
    if (clash) on(b).resolve(clash, 'mine')
    await through(b.save())
    expect((await server()).rows[0]?.cells.col_name).toBe('清水寺（晚上）')
    expect(b.unsaved()).toBe(false)
    close()
  })

  test('a write in another page is asked about once, and one in the same cell after that is still not written over', async () => {
    const { open, through, server, elsewhere, addPage, id, close } = await named('清水寺')
    const b = await open()
    expect(b.behind((await server()).basis)).toBe(false)
    await addPage()
    const { basis } = await server()
    expect(b.behind(basis)).toBe(true)
    await through(b.sync())
    expect(b.behind(basis)).toBe(false)

    await elsewhere('database.write_rows', { rows: [{ rowId: id, cells: { 名稱: '清水寺（早上）' } }] })
    expect(b.behind((await server()).basis)).toBe(true)
    on(b).edit(id, columnOf(b, 'col_name'), '清水寺（晚上）', '清水寺')
    await through(b.save())
    expect(cellClashes(b)).toMatchObject([{ mine: '清水寺（晚上）', theirs: { value: '清水寺（早上）' } }])
    close()
  })

  test('someone deleted the row while it was being edited: the words are shown, the row stays deleted', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const b = await open()
    on(a).remove(id)
    await through(a.save())
    on(b).edit(id, columnOf(b, 'col_name'), '清水寺（晚上）', '清水寺')
    await through(b.save())
    expect(b.snapshot().clashes).toMatchObject([{ mine: '清水寺（晚上）', theirs: { gone: 'row' }, label: '清水寺' }])
    expect((await server()).rows).toEqual([])
    close()
  })

  // Nine million characters go to the disk and back, which others may be keeping busy.
  test('more words than one write may hold go out in several, counting what they replace', async () => {
    const { server, through, a, close } = await named('清水寺')
    const name = columnOf(a, 'col_name')
    const page = (letter: string) => letter.repeat(limits.text)
    const step = a.step('paste')
    const ids = on(a).append(150, step)
    on(a).fill(
      ids.map((rowId) => ({ rowId, column: name, value: page('一') })),
      step,
    )
    await through(a.save())
    expect(a.snapshot().save.kind).toBe('saved')
    // Three million characters in place of three million is six in one write.
    const over = a.step('paste')
    on(a).fill(
      ids.map((rowId) => ({ rowId, column: name, value: page('二') })),
      over,
    )
    await through(a.save())
    expect(a.snapshot()).toMatchObject({ save: { kind: 'saved' }, refused: [] })
    expect(over.changes.length).toBeGreaterThan(1)
    expect((await server()).rows.filter((r) => String(r.cells.col_name).startsWith('二'))).toHaveLength(150)
    expect((await through(on(a).undo())).kind).toBe('done')
    expect((await server()).rows.filter((r) => String(r.cells.col_name).startsWith('一'))).toHaveLength(150)
    close()
  }, 30_000)

  test('what a full database refuses is told, holds nothing else up, and is undone here', async () => {
    // Full much sooner. That the server holds to the real size is in its own database.test.ts.
    const size = limits.size
    onTestFinished(() => void Object.assign(limits, { size }))
    Object.assign(limits, { size: 2_000_000 })
    const { server, through, a, id, cell, close } = await named('清水寺')
    const name = columnOf(a, 'col_name')
    const fill = (count: number) => {
      const step = a.step('paste')
      const ids = on(a).append(count, step)
      on(a).fill(
        ids.map((rowId) => ({ rowId, column: name, value: '一'.repeat(limits.text) })),
        step,
      )
      return ids
    }
    const first = fill(90)
    await through(a.save())
    expect(a.snapshot().save.kind).toBe('saved')
    const more = fill(15)
    await through(a.save())
    const [refused] = a.snapshot().refused
    expect(refused).toMatchObject({ rows: 15, cells: 15, partly: false, step: { deed: 'paste' } })
    expect(refused?.message).toContain('2,000 萬字')
    expect(a.snapshot().save).toMatchObject({ kind: 'failed' })
    expect(a.unsaved()).toBe(true)

    on(a).edit(id, name, '音羽山清水寺', '清水寺')
    const after = on(a).create(more[10])
    on(a).edit(after, name, '嵐山', null)
    await through(a.save())
    const names = async () => (await server()).rows.map((r) => String(r.cells.col_name)).filter((s) => s.length < 100)
    expect(await names()).toEqual(['音羽山清水寺', '嵐山'])
    expect((await server()).total).toBe(92)
    expect(a.snapshot().refused).toHaveLength(1)

    // The newest first: the row, what is in it, the other cell, and then what never left.
    for (const deed of ['edit', 'add', 'edit'] as const) {
      expect(await through(on(a).undo())).toMatchObject({ kind: 'done', step: { deed } })
    }
    expect(cell(a)).toBe('清水寺')
    expect(await through(on(a).undo())).toMatchObject({ kind: 'dropped', step: { deed: 'paste' } })
    expect(a.snapshot()).toMatchObject({ refused: [], total: 91, save: { kind: 'saved' } })
    expect(a.unsaved()).toBe(false)
    expect(more.map((x) => a.row(x))).toEqual(more.map(() => null))

    // Once there is room, asking again is enough.
    const last = fill(15)
    await through(a.save())
    expect(a.snapshot().refused).toHaveLength(1)
    for (const x of first.slice(0, 20)) on(a).remove(x)
    await through(a.save())
    a.again()
    await through(a.save())
    expect(a.snapshot()).toMatchObject({ refused: [], save: { kind: 'saved' } })
    expect((await server()).rows.filter((r) => last.includes(r.id))).toHaveLength(15)
    close()
  })

  test('one refused thing among many that waited together is found, and the rest are saved', async () => {
    const { server, through, net, a, id, close } = await named('清水寺')
    const name = columnOf(a, 'col_name')
    net.taboo = '禁字'
    net.refusal = { code: 'network', message: 'down' }
    const ids = Array.from({ length: 40 }, (_, i) => {
      const row = on(a).create(undefined)
      on(a).edit(row, name, i === 7 ? '禁字一' : `第 ${i} 站`, null)
      return row
    })
    on(a).edit(id, name, '禁字二', '清水寺')
    await through(a.save())
    net.refusal = null
    await through(a.save())
    expect(a.snapshot().refused.map((r) => [r.rows, r.cells])).toEqual([
      [1, 1],
      [1, 1],
    ])
    const rows = (await server()).rows
    expect(rows.filter((r) => String(r.cells.col_name).startsWith('第'))).toHaveLength(39)
    expect(rows.find((r) => r.id === ids[7])?.cells).toEqual({})
    const [first, second] = a.snapshot().refused
    if (first) expect(on(a).refusedText(first.step)).toBe('禁字一')
    if (second) a.abandon(second.step)
    expect(a.row(id)?.cells.col_name).toBe('清水寺')
    // Typing something that fits in the cell is as good as an answer.
    on(a).edit(ids[7] ?? '', name, '第 7 站', a.row(ids[7] ?? '')?.cells.col_name ?? null)
    await through(a.save())
    expect(a.snapshot()).toMatchObject({ refused: [], save: { kind: 'saved' } })
    expect((await server()).rows.find((r) => r.id === ids[7])?.cells.col_name).toBe('第 7 站')
    close()
  })

  test('undoing what would leave no view says so, and not that someone changed it', async () => {
    const { through, a, close } = await named('清水寺')
    const adding = a.step('view')
    await through(on(a).changeView({ op: 'add', name: '月曆', type: 'calendar' }, adding))
    await through(on(a).changeView({ op: 'delete', viewId: 'view_table' }))
    expect(await through(on(a).undo(adding))).toMatchObject({ kind: 'refused', rule: '這是最後一個版面，不能刪除' })
    expect(a.snapshot().views.map((v) => v.name)).toEqual(['月曆'])
    close()
  })

  test('a row picked is called by its name before the server knows, and rows sorted by it follow a new name', async () => {
    const { nodeId, open, through, server, a, id, close } = await named('清水寺')
    const [other, last] = ['嵐山', '錦市場'].map((name) => {
      const made = on(a).create(undefined)
      on(a).edit(made, columnOf(a, 'col_name'), name, null)
      return made
    })
    if (!other || !last) throw new Error('no rows')
    await through(a.save())
    await through(a.change([{ op: 'add', name: '順路', type: 'relation', database: nodeId }]))
    const near = a.snapshot().columns.find((c) => c.name === '順路' && !c.inverseOf)?.id ?? ''
    const text = (s: TableSession, row: string) => cellText(s.row(row)?.cells[near], columnOf(s, near))
    a.pick(near, [{ id: other, name: '嵐山' }])
    on(a).edit(id, columnOf(a, near), [other], null)
    expect(text(a, id)).toBe('嵐山')
    a.pick(near, [{ id: last, name: '錦市場' }])
    on(a).edit(other, columnOf(a, near), [last], null)
    await through(a.save())
    on(a).setView({ sorts: [{ column: near, desc: false }] })
    await through(a.save())
    const order = () =>
      on(a)
        .snapshot()
        .rows.map((r) => r.id)
    const before = order()
    const b = await open()
    on(b).edit(other, columnOf(b, 'col_name'), '鷹峯', '嵐山')
    await through(b.save())
    await through(a.sync())
    expect(text(a, id)).toBe('鷹峯')
    expect(order()).not.toEqual(before)
    expect((await server()).rows.find((r) => r.id === id)?.cells[near]).toEqual([other])
    close()
  })

  test('a row changed out of the filters stays until they change, and the own save coming back reorders nothing', async () => {
    const { open, through, a, id, close } = await named('清水寺')
    const name = columnOf(a, 'col_name')
    const other = on(a).create(undefined)
    on(a).edit(other, name, '嵐山', null)
    await through(a.save())
    on(a).setView({ filters: [{ column: 'col_name', op: 'contains', value: '寺' }] })
    await through(a.save())
    expect(
      on(a)
        .snapshot()
        .rows.map((r) => r.id),
    ).toEqual([id])
    const arrivals = on(a).snapshot().arrivals
    on(a).edit(id, name, '清水坂', '清水寺')
    await through(a.save())
    await through(a.sync())
    expect([
      on(a)
        .snapshot()
        .rows.map((r) => r.id),
      on(a).snapshot().arrivals,
    ]).toEqual([[id], arrivals])
    // Someone else's change is what filters and sorts again, and the row touched here is still kept.
    const b = await open()
    on(b).select('view_table')
    on(b).setView({ filters: [] })
    on(b).edit(other, columnOf(b, 'col_name'), '龍安寺', '嵐山')
    await through(b.save())
    await through(a.sync())
    expect([
      on(a)
        .snapshot()
        .rows.map((r) => r.id),
      on(a).snapshot().arrivals,
    ]).toEqual([[id, other], arrivals + 1])
    on(a).setView({ filters: [{ column: 'col_name', op: 'contains', value: '寺' }] })
    expect(
      on(a)
        .snapshot()
        .rows.map((r) => r.id),
    ).toEqual([other])
    expect(on(a).reveal(id)).toBe(true)
    expect(
      on(a)
        .snapshot()
        .rows.map((r) => r.id),
    ).toEqual([id, other])
    expect(on(a).reveal('row_none')).toBe(false)
    close()
  })

  test('the view chosen before the table is read is the one it opens with', async () => {
    const { link, through, a, close } = await named('清水寺')
    await through(on(a).changeView({ op: 'add', name: '圖庫', type: 'gallery' }))
    const added = on(a).snapshot().viewId
    const s = new TableSession(link)
    on(s).select(added)
    await through(s.load())
    expect(on(s).snapshot().viewId).toBe(added)
    close()
  })

  test('each view keeps what is changed in it, and one deleted under someone gives way to the first', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    await through(on(a).changeView({ op: 'add', name: '沒有日期的', type: 'gallery' }))
    const added = on(a).snapshot().viewId
    on(a).setView({ filters: [{ column: 'col_date', op: 'not_empty' }] })
    // Gone to another view before the change went out.
    on(a).select('view_table')
    expect(
      on(a)
        .snapshot()
        .rows.map((r) => r.id),
    ).toEqual([id])
    on(a).setView({ widths: { col_name: 300 } })
    a.flush()
    await through(a.save())
    const b = await open()
    on(b).select(added)
    expect([on(b).snapshot().rows.length, on(b).snapshot().config.widths]).toEqual([0, {}])
    await through(on(a).changeView({ op: 'delete', viewId: added }))
    on(b).setView({ hidden: ['col_type'] })
    b.flush()
    await through(b.save())
    expect([on(b).snapshot().viewId, on(b).snapshot().rows.length, b.snapshot().save.kind]).toEqual([
      'view_table',
      1,
      'saved',
    ])
    expect(b.unsaved()).toBe(false)
    expect((await server()).views.map((v) => [v.id, v.config.widths])).toEqual([['view_table', { col_name: 300 }]])
    close()
  })

  test('a column retyped before the view was sent takes its filter along, and the rest is saved', async () => {
    const { open, server, through, a, close } = await named('清水寺')
    const b = await open()
    await through(b.change([{ op: 'retype', column: 'col_date', type: 'text' }]))
    // This screen has not read that yet, so what is chosen on it is still for a date.
    on(a).setView({ filters: [{ column: 'col_date', op: 'gt', value: '2026-04-01' }], widths: { col_name: 300 } })
    a.flush()
    await through(a.save())
    expect(a.snapshot().save.kind).toBe('saved')
    expect((await server()).views[0]?.config).toMatchObject({ filters: [], widths: { col_name: 300 } })
    close()
  })

  test('someone deleted the column while a cell in it was being edited: the words are shown', async () => {
    const { open, through, a, id, close } = await named('清水寺')
    await through(a.change([{ op: 'add', name: '備註', type: 'text' }]))
    const b = await open()
    const note = b.snapshot().columns.at(-1)
    if (!note) throw new Error('no column')
    await through(a.change([{ op: 'delete', column: note.id }]))
    await through(b.sync())
    on(b).edit(id, note, '早上去比較好', null)
    expect(b.snapshot().clashes).toMatchObject([
      { mine: '早上去比較好', column: { name: '備註' }, theirs: { gone: 'column' }, label: '清水寺' },
    ])
    expect(b.unsaved()).toBe(true)
    close()
  })

  test.each(['typed before the change was read', 'typed after it, in a cell opened before'])(
    'someone gave the column another type, %s: words that do not fit are shown as typed',
    async (when) => {
      const { open, through, server, a, id, close } = await named('清水寺')
      await through(a.change([{ op: 'add', name: '備註', type: 'text' }]))
      const b = await open()
      const note = b.snapshot().columns.at(-1)
      if (!note) throw new Error('no column')
      await through(a.change([{ op: 'retype', column: note.id, type: 'number' }]))
      if (when.startsWith('typed after')) await through(b.sync())
      on(b).edit(id, note, '早上去', null)
      await through(b.save())
      const clashes = cellClashes(b)
      expect(clashes).toMatchObject([{ mine: '早上去', column: { type: 'text' }, theirs: { value: null } }])
      expect(b.snapshot().save).not.toMatchObject({ kind: 'failed' })
      const [clash] = clashes
      expect(clash && fits(clash.mine, clash.column, clash.theirs)).toBe(false)

      // What does fit goes in, read as the new type.
      on(b).edit(id, note, '1,200', null)
      await through(b.save())
      expect((await server()).rows[0]?.cells[note.id]).toBe(1200)
      close()
    },
  )

  test('the option picked was taken away meanwhile: it is shown by its name', async () => {
    const { open, through, a, id, close } = await named('清水寺')
    await through(a.change([{ op: 'add', name: '區域', type: 'select', options: ['東山', '嵐山'] }]))
    const b = await open()
    const area = b.snapshot().columns.at(-1)
    const [east, west] = area?.options ?? []
    if (!area || !east || !west) throw new Error('no options')
    await through(a.change([{ op: 'set_options', column: area.id, options: [{ name: '嵐山', from: west.id }] }]))
    on(b).edit(id, area, east.id, null)
    await through(b.save())
    const [clash] = cellClashes(b)
    expect(clash && cellText(clash.mine ?? undefined, clash.column)).toBe('東山')
    close()
  })

  test('a third version saved while the person chooses is what they choose against', async () => {
    const { open, through, server, a, id, cell, close } = await named('清水寺')
    const b = await open()
    const name = columnOf(a, 'col_name')
    on(a).edit(id, name, '早上', '清水寺')
    await through(a.save())
    on(b).edit(id, name, '晚上', '清水寺')
    await through(b.save())
    on(a).edit(id, name, '中午', '早上')
    await through(a.save())
    await through(b.sync())
    const [clash] = cellClashes(b)
    expect(clash).toMatchObject({ mine: '晚上', theirs: { value: '中午' } })
    on(a).edit(id, name, '傍晚', '中午')
    await through(a.save())
    if (clash) on(b).resolve(clash, 'mine')
    await through(b.save())
    expect(b.snapshot().clashes).toMatchObject([{ mine: '晚上', theirs: { value: '傍晚' } }])
    expect(cell(b)).toBe('傍晚')
    expect((await server()).rows[0]?.cells.col_name).toBe('傍晚')
    close()
  })

  test('someone changed the cell after this person had saved it: nothing to choose, they had seen it', () => {
    const column: Column = { id: 'col_name', name: '名稱', type: 'text', options: [] }
    const saved = { column, value: '早上', base: '早上', sent: [] }
    expect(judge(saved, column, { cells: { col_name: '中午' } })).toBe('done')
    expect(judge({ ...saved, base: '清水寺' }, column, { cells: { col_name: '中午' } })).toMatchObject({ clash: {} })
  })

  test.each([
    ['before it was sent', 0, 0],
    ['while it was on its way', 1, 0],
    ['when it had arrived but the answer had not', 1, 1],
  ])('a new row deleted at once, %s, does not come back', async (_, steps, loss) => {
    const { through, server, happen, net, a, id, close } = await named('清水寺')
    // A read in front of it in the queue keeps it from going out yet.
    if (steps === 0) void a.sync()
    const made = on(a).create(undefined)
    on(a).edit(made, columnOf(a, 'col_name'), '打錯的', null)
    await happen(steps)
    net.loss = loss
    on(a).remove(made)
    await through(a.save())
    net.loss = 0
    await through(a.save())
    await through(a.sync())
    expect((await server()).rows.map((r) => r.id)).toEqual([id])
    expect(
      on(a)
        .snapshot()
        .rows.map((r) => r.id),
    ).toEqual([id])
    expect(a.unsaved()).toBe(false)
    close()
  })

  test('a deleted row comes back where it was, whether or not the deletion had reached the server', async () => {
    const { through, server, net, a, id, cell, close } = await named('清水寺')
    const back = on(a).remove(id)
    await through(a.save())
    expect((await server()).rows).toEqual([])
    await through(back())
    expect((await server()).rows.map((r) => r.id)).toEqual([id])
    net.loss = 1
    const again = on(a).remove(id)
    await through(a.save().then(again))
    net.loss = 0
    await through(a.save())
    expect(cell(a)).toBe('清水寺')
    expect((await server()).rows.map((r) => r.id)).toEqual([id])
    close()
  })

  test.each([
    ['the deletion was saved', 0, 0],
    ['its answer was lost', 1, 0],
    ['neither the deletion nor undoing it got an answer', 1, 1],
  ])('typed, deleted at once and undone when %s: the words come back too', async (_, lost, undoLost) => {
    const { open, through, server, net, a, id, close } = await named('清水寺')
    await through(a.change([{ op: 'add', name: '備註', type: 'text' }]))
    const other = on(a).create(undefined)
    on(a).edit(other, columnOf(a, 'col_name'), '嵐山', null)
    await through(a.save())
    const note = a.snapshot().columns.at(-1)?.id ?? ''
    const name = columnOf(a, 'col_name')
    // A read in front of them in the queue: the words have not gone out when the row is deleted.
    void a.sync()
    on(a).edit(id, name, '清水寺（剛打的字）', '清水寺')
    on(a).edit(id, columnOf(a, note), '早上去', null)
    const back = on(a).remove(id)
    if (lost) net.answers = 0
    await through(a.save())
    net.answers = 1
    if (undoLost) net.answers = 0
    const undone = back()
    if (!undoLost) await through(undone)
    else await through(undone.then(() => a.save()))
    net.answers = 1
    await through(a.save())
    const want = [
      [id, { col_name: '清水寺（剛打的字）', [note]: '早上去' }],
      [other, { col_name: '嵐山' }],
    ]
    expect(shown((await server()).rows)).toEqual(want)
    const b = await open()
    for (const s of [a, b]) expect(shown(on(s).snapshot().rows)).toEqual(want)
    expect(a.snapshot().clashes).toEqual([])
    close()
  })

  test('deleting a row someone changed meanwhile asks first, and shows what they changed', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const b = await open()
    const name = columnOf(a, 'col_name')
    const day = columnOf(a, 'col_date')
    on(b).edit(id, day, '2026-04-01', null)
    await through(b.save())
    on(a).edit(id, name, '清水寺（早上）', '清水寺')
    on(a).remove(id)
    await through(a.save())
    const [ask] = a.snapshot().clashes
    expect(ask).toMatchObject({
      kind: 'row',
      label: '清水寺',
      changed: [{ column: { name: '日期' }, value: '2026-04-01' }],
    })
    // Meanwhile the row is there, with what was typed in it before it was deleted.
    const both = { col_name: '清水寺（早上）', col_date: '2026-04-01' }
    expect(shown(on(a).snapshot().rows)).toEqual([[id, both]])
    await through(a.save())
    expect(shown((await server()).rows)).toEqual([[id, both]])

    if (ask) a.settle(ask)
    on(a).remove(id)
    await through(a.save())
    expect((await server()).rows).toEqual([])
    expect(a.snapshot().clashes).toEqual([])
    close()
  })

  test('undoing a deletion that was called off keeps the row as the other person left it', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const b = await open()
    on(b).edit(id, columnOf(b, 'col_date'), '2026-04-01', null)
    await through(b.save())
    const back = on(a).remove(id)
    await through(a.save())
    await through(back())
    await through(a.save())
    expect(on(a).snapshot()).toMatchObject({ clashes: [], rows: [{ id, cells: { col_date: '2026-04-01' } }] })
    expect((await server()).rows.map((r) => r.cells)).toEqual([{ col_name: '清水寺', col_date: '2026-04-01' }])
    close()
  })

  test('a row that only moved is deleted without asking', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const other = on(a).create(undefined)
    await through(a.save())
    const b = await open()
    on(b).move(id, other)
    await through(b.save())
    on(a).remove(id)
    await through(a.save())
    expect((await server()).rows.map((r) => r.id)).toEqual([other])
    expect(a.snapshot().clashes).toEqual([])
    close()
  })

  test('someone deleted a column that is in what this person just arranged: the rest of it is saved', async () => {
    const { open, through, happen, a, close } = await named('清水寺')
    const b = await open()
    await through(b.change([{ op: 'delete', column: 'col_date' }]))
    const filter = { column: 'col_name', op: 'contains', value: '清水' } as const
    on(a).setView({
      filters: [filter, { column: 'col_date', op: 'empty' }],
      widths: { col_name: 300, col_date: 222 },
    })
    await happen(20)
    await through(a.save())
    expect(a.snapshot().save).toEqual({ kind: 'saved' })
    expect(a.unsaved()).toBe(false)
    expect(on(await open()).snapshot().config).toMatchObject({ filters: [filter], widths: { col_name: 300 } })
    close()
  })

  test('what someone filtered while they could only look is not sent once they may change it', async () => {
    const { open, through, happen, a, close } = await named('清水寺')
    on(a).create(undefined)
    await through(a.save())
    a.setEditable(false)
    on(a).setView({ filters: [{ column: 'col_name', op: 'contains', value: '清水' }], widths: { col_name: 300 } })
    expect(on(a).snapshot().rows).toHaveLength(1)
    a.setEditable(true)
    expect(on(a).snapshot().rows).toHaveLength(2)
    expect(a.unsaved()).toBe(false)
    // What they change from now on is for everyone, and brings nothing of the other along.
    on(a).setView({ widths: { col_date: 222 } })
    await happen(20)
    await through(a.save())
    const { config } = on(await open()).snapshot()
    expect(config).toMatchObject({ filters: [], widths: { col_date: 222 } })
    expect(config.widths.col_name).not.toBe(300)
    close()
  })

  test.each([
    ['delete', { op: 'delete', column: 'col_date' }],
    ['retype', { op: 'retype', column: 'col_date', type: 'number' }],
  ] as [string, ColumnOp][])(
    'values someone fills in while one is asked about throwing others away (%s) are not thrown away with them',
    async (_, op) => {
      const { open, through, server, a, id, close } = await named('清水寺')
      const day = columnOf(a, 'col_date')
      const other = on(a).create(undefined)
      on(a).edit(id, day, '2026-04-01', null)
      await through(a.save())
      const b = await open()
      const first = await through(b.preview([op]))
      expect(first?.effects[0]?.lost).toBe(1)
      on(a).edit(other, day, '2026-04-02', null)
      await through(a.save())
      // Even once this screen shows the new value: what was agreed to is what was said.
      await through(b.sync())
      expect(first && (await through(b.changeAgreed([op], first)))).toBe('stale')
      expect((await server()).rows.map((r) => r.cells.col_date)).toEqual(['2026-04-01', '2026-04-02'])
      const second = await through(b.preview([op]))
      expect(second?.effects[0]?.lost).toBe(2)
      expect(second && (await through(b.changeAgreed([op], second)))).toMatchObject({ effects: second?.effects })
      close()
    },
  )

  test('two rows deleted in one go are undone one at a time', async () => {
    const { through, server, a, id, close } = await named('清水寺')
    const other = on(a).create(undefined)
    await through(a.save())
    void a.sync()
    on(a).remove(other)
    const back = on(a).remove(id)
    await through(a.save())
    expect((await server()).rows).toEqual([])
    await through(back())
    await through(a.save())
    expect((await server()).rows.map((r) => r.id)).toEqual([id])
    expect(
      on(a)
        .snapshot()
        .rows.map((r) => r.id),
    ).toEqual([id])
    close()
  })

  test('undoing a deletion that never went out keeps the words, even when someone else deleted and restored the row', async () => {
    const { open, through, server, net, a, id, close } = await named('清水寺')
    const b = await open()
    net.refusal = { code: 'unauthenticated', message: 'someone else' }
    on(a).edit(id, columnOf(a, 'col_name'), '清水寺（剛打的字）', '清水寺')
    const mine = on(a).remove(id)
    await through(a.save())
    net.refusal = null
    const theirs = on(b).remove(id)
    await through(b.save())
    await through(a.sync())
    await through(theirs())
    await through(b.save())
    await through(a.sync())
    await through(mine())
    await through(a.save())
    expect((await server()).rows.map((r) => r.cells)).toEqual([{ col_name: '清水寺（剛打的字）' }])
    close()
  })

  test('both deleted a row and both undo it: what one wrote since is not overwritten, what is missing comes back', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    await through(a.change([{ op: 'add', name: '備註', type: 'text' }]))
    const b = await open()
    const note = columnOf(a, a.snapshot().columns.at(-1)?.id ?? '')
    on(a).edit(id, note, '早上去', null)
    await through(a.save())
    // One deletes it with the note, the other as it was before that.
    const first = on(a).remove(id)
    await through(a.save())
    const second = on(b).remove(id)
    await through(b.save())
    await through(second())
    await through(b.save())
    on(b).edit(id, columnOf(b, 'col_name'), '嵐山', '清水寺')
    await through(b.save())
    await through(a.sync())
    await through(first())
    await through(a.save())
    expect((await server()).rows.map((r) => r.cells)).toEqual([{ col_name: '嵐山', [note.id]: '早上去' }])
    expect(cellClashes(a)).toMatchObject([{ mine: '清水寺', theirs: { value: '嵐山' } }])
    close()
  })

  test('what is typed in a row that came back while undoing its deletion waits stays', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const b = await open()
    const mine = on(a).remove(id)
    await through(a.save())
    const theirs = on(b).remove(id)
    await through(b.save())
    await through(theirs())
    await through(b.save())
    await through(a.sync())
    void a.sync()
    const undone = mine()
    on(a).edit(id, columnOf(a, 'col_name'), '清水寺（剛打的字）', '清水寺')
    await through(undone)
    await through(a.save())
    expect((await server()).rows.map((r) => r.cells)).toEqual([{ col_name: '清水寺（剛打的字）' }])
    close()
  })

  test('losing the right to change it keeps what was not saved, and getting it back saves it', async () => {
    const { through, server, net, a, id, close } = await named('清水寺')
    net.loss = 1
    on(a).edit(id, columnOf(a, 'col_name'), '清水寺（晚上）', '清水寺')
    await through(a.save())
    net.loss = 0
    a.setEditable(false)
    expect(a.snapshot().stranded).toEqual({ why: 'readOnly', text: '清水寺　名稱：清水寺（晚上）' })
    expect(a.unsaved()).toBe(true)
    a.setEditable(true)
    await through(a.save())
    expect(a.snapshot().stranded).toBeNull()
    expect((await server()).rows[0]?.cells.col_name).toBe('清水寺（晚上）')
    close()
  })

  test('someone else is signed in when it is sent: it waits for the person who made it', async () => {
    const { through, server, net, a, id, close } = await named('清水寺')
    net.refusal = { code: 'unauthenticated', message: 'someone else' }
    on(a).edit(id, columnOf(a, 'col_name'), '清水寺（晚上）', '清水寺')
    const other = on(a).create(undefined)
    // Trying again by itself may be under way.
    do await through(a.save())
    while (a.snapshot().save.kind === 'saving')
    expect(a.snapshot()).toMatchObject({ phase: 'ready', save: { kind: 'offline' }, clashes: [] })
    expect(a.unsaved()).toBe(true)
    net.refusal = null
    a.retry()
    await through(a.save())
    expect(shown((await server()).rows)).toEqual([
      [id, { col_name: '清水寺（晚上）' }],
      [other, {}],
    ])
    expect(a.unsaved()).toBe(false)
    close()
  })

  test('the table is gone: what was not saved can be copied, and is saved if the table comes back', async () => {
    const { through, server, net, a, id, close } = await named('清水寺')
    net.refusal = { code: 'not_found', message: 'gone' }
    on(a).edit(id, columnOf(a, 'col_name'), '清水寺（晚上）', '清水寺')
    await through(a.save())
    expect(a.snapshot()).toMatchObject({
      phase: 'missing',
      stranded: { why: 'gone', text: '清水寺　名稱：清水寺（晚上）' },
    })
    net.refusal = null
    await through(a.load())
    await through(a.save())
    expect(a.snapshot()).toMatchObject({ phase: 'ready', stranded: null })
    expect((await server()).rows[0]?.cells.col_name).toBe('清水寺（晚上）')
    close()
  })
})

describe('undo', () => {
  /** What the server has, and what is on screen, which must not differ. */
  const both = async (a: TableSession, server: () => Promise<Rows>) => {
    const now = shown([...(await server()).rows].sort((x, y) => (x.pos < y.pos ? -1 : 1)))
    expect(shown(on(a).snapshot().rows)).toEqual(now)
    return now.map(([, cells]) => cells)
  }

  test('one thing at a time, back to the start and forward again', async () => {
    const { through, server, a, id, close } = await named('清水寺')
    const [name, day] = [columnOf(a, 'col_name'), columnOf(a, 'col_date')]
    const states: unknown[] = [await both(a, server)]
    const then = async () => {
      await through(a.save())
      states.push(await both(a, server))
    }
    on(a).edit(id, name, '清水寺（晚上）', '清水寺')
    await then()
    const added = on(a).create(id)
    await then()
    on(a).edit(added, name, '嵐山', null)
    await then()
    on(a).move(added, null)
    await then()
    // Two cells, one thing: a date with its end.
    const dates = a.step('dates')
    on(a).edit(id, day, '2026-04-01', null, dates)
    on(a).edit(added, day, '2026-04-02', null, dates)
    await then()
    on(a).remove(id)
    await then()
    await through(a.change([{ op: 'delete', column: 'col_type' }]))
    states.push(await both(a, server))

    for (const wanted of states.slice(0, -1).toReversed()) {
      expect((await through(on(a).undo())).kind).toBe('done')
      await through(a.save())
      expect(await both(a, server)).toEqual(wanted as never)
    }
    for (const wanted of states.slice(1)) {
      expect((await through(on(a).redo())).kind).toBe('done')
      await through(a.save())
      expect(await both(a, server)).toEqual(wanted as never)
    }
    expect(await through(on(a).redo())).toEqual({ kind: 'nothing' })
    close()
  })

  test('what was done while offline is still undone one at a time', async () => {
    const { through, server, net, a, id, close } = await named('清水寺')
    const [name, day] = [columnOf(a, 'col_name'), columnOf(a, 'col_date')]
    net.loss = 1
    on(a).edit(id, name, '清水寺（晚上）', '清水寺')
    const added = on(a).create(undefined)
    on(a).edit(added, name, '嵐山', null)
    on(a).edit(id, day, '2026-04-01', null)
    await through(a.save())
    expect((await through(on(a).undo())).kind).toBe('waiting')
    net.loss = 0
    a.retry()
    await through(a.save())
    expect(await both(a, server)).toEqual([
      { col_name: '清水寺（晚上）', col_date: '2026-04-01' },
      { col_name: '嵐山' },
    ])
    await through(on(a).undo())
    expect(await both(a, server)).toEqual([{ col_name: '清水寺（晚上）' }, { col_name: '嵐山' }])
    await through(on(a).undo())
    expect(await both(a, server)).toEqual([{ col_name: '清水寺（晚上）' }, {}])
    await through(on(a).undo())
    await through(on(a).undo())
    expect(await both(a, server)).toEqual([{ col_name: '清水寺' }])
    close()
  })

  test('what someone changed since is left alone, and it says so', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const name = columnOf(a, 'col_name')
    const other = on(a).create(undefined)
    await through(a.save())
    on(a).edit(other, name, '嵐山', null)
    await through(a.save())
    on(a).edit(id, name, '清水寺（晚上）', '清水寺')
    await through(a.save())
    const b = await open()
    on(b).edit(id, name, '清水寺（早上）', '清水寺（晚上）')
    await through(b.save())
    expect(await through(on(a).undo())).toMatchObject({ kind: 'refused', partly: false })
    expect((await server()).rows.find((r) => r.id === id)?.cells.col_name).toBe('清水寺（早上）')
    // It does not stand in the way of what came before it.
    expect((await through(on(a).undo())).kind).toBe('done')
    expect((await server()).rows.find((r) => r.id === other)?.cells).toEqual({})
    close()
  })

  test('many cells and new rows in one go are one step', async () => {
    const { through, server, a, id, close } = await named('清水寺')
    const [name, day] = [columnOf(a, 'col_name'), columnOf(a, 'col_date')]
    const paste = a.step('paste')
    const ids = [id, ...on(a).append(1200, paste)]
    on(a).fill(
      ids.flatMap((rowId, i) => [
        { rowId, column: name, value: `景點 ${i}` },
        { rowId, column: day, value: '2026-04-01' },
      ]),
      paste,
    )
    await through(a.save())
    const rows = await both(a, server)
    expect([rows.length, rows[0], rows[1200]]).toEqual([
      1201,
      { col_name: '景點 0', col_date: '2026-04-01' },
      { col_name: '景點 1200', col_date: '2026-04-01' },
    ])
    await through(on(a).undo())
    expect(await both(a, server)).toEqual([{ col_name: '清水寺' }])
    close()
  })
})

describe('the two ends of something that lasts', () => {
  /** A stay from the 15th to the 18th. */
  const stay = async () => {
    const it = await named('祇園町家')
    const { a, id, through } = it
    await through(a.change([{ op: 'add', name: '退房', type: 'date' }]))
    const end = a.snapshot().columns.find((c) => c.name === '退房')?.id ?? ''
    on(a).edit(id, columnOf(a, 'col_date'), '2026-04-15', null)
    on(a).edit(id, columnOf(a, end), '2026-04-18', null)
    await through(a.save())
    const [day, last] = [columnOf(a, 'col_date'), columnOf(a, end)]
    const move = (from: readonly [string, string], to: readonly [string, string]) =>
      on(a).editDates(
        id,
        [
          { column: day, value: to[0], seen: from[0] },
          { column: last, value: to[1], seen: from[1] },
        ],
        a.step('dates'),
      )
    const other = (cells: object) => it.elsewhere('database.save_rows', { rows: [{ rowId: id, cells }] })
    /** Out of reach while this is done here and that elsewhere, and then back. */
    const apart = async (here: () => void, there: () => Promise<unknown>) => {
      it.net.loss = 1
      here()
      await through(a.save())
      await there()
      it.net.loss = 0
      await through(a.save())
    }
    const ends = (cells: Rows['rows'][number]['cells'] | undefined) => [cells?.col_date, cells?.[end]]
    const saved = async () => ends((await it.server()).rows[0]?.cells)
    const asked = () =>
      cellClashes(a).map((c) => [c.column.name, c.mine, 'value' in c.theirs ? c.theirs.value : c.theirs.gone])
    return { ...it, end, move, other, apart, saved, asked, onScreen: () => ends(a.row(id)?.cells) }
  }
  const [was, to] = [['2026-04-15', '2026-04-18'] as const, ['2026-04-22', '2026-04-25'] as const]
  const both = [
    ['日期', '2026-04-22', '2026-04-15'],
    ['退房', '2026-04-25', '2026-04-19'],
  ]

  test('moved while out of reach, and someone else moved its end: neither is saved, and both are asked about', async () => {
    const { a, end, move, other, apart, saved, asked, onScreen, through, close } = await stay()
    await apart(
      () => move(was, to),
      () => other({ [end]: '2026-04-19' }),
    )
    expect(await saved()).toEqual(['2026-04-15', '2026-04-19'])
    expect(onScreen()).toEqual(['2026-04-15', '2026-04-19'])
    expect(asked()).toEqual(both)
    for (const clash of cellClashes(a)) on(a).resolve(clash, 'mine')
    await through(a.save())
    expect(await saved()).toEqual([...to])
    expect(a.unsaved()).toBe(false)
    close()
  })

  test('what someone else did was read while it was in the hand: the same', async () => {
    const { a, end, move, other, saved, asked, through, close } = await stay()
    await other({ [end]: '2026-04-19' })
    await through(a.sync())
    move(was, to)
    await through(a.save())
    expect(await saved()).toEqual(['2026-04-15', '2026-04-19'])
    expect(asked()).toEqual(both)
    close()
  })

  test('moved, and then one end of it alone, before either was saved: they still go together', async () => {
    const twice = async () => {
      const it = await stay()
      const moves = () => {
        it.move(was, to)
        it.move(to, ['2026-04-22', '2026-04-24'])
      }
      return { ...it, moves }
    }
    const met = await twice()
    await met.apart(met.moves, () => met.other({ [met.end]: '2026-04-19' }))
    expect(await met.saved()).toEqual(['2026-04-15', '2026-04-19'])
    expect(met.asked().map(([, mine]) => mine)).toEqual(['2026-04-22', '2026-04-24'])
    met.close()
    const free = await twice()
    await free.apart(free.moves, async () => {})
    expect(await free.saved()).toEqual(['2026-04-22', '2026-04-24'])
    await free.through(on(free.a).undo())
    expect(await free.saved()).toEqual([...was])
    free.close()
  })

  test('the column of the end was deleted meanwhile: the start does not go without it', async () => {
    const { end, elsewhere, move, apart, saved, asked, close } = await stay()
    await apart(
      () => move(was, to),
      () => elsewhere('database.change_schema', { ops: [{ op: 'delete', column: end }], discard: true }),
    )
    expect(await saved()).toEqual(['2026-04-15', undefined])
    expect(asked()).toEqual([
      ['日期', '2026-04-22', '2026-04-15'],
      ['退房', '2026-04-25', 'column'],
    ])
    close()
  })

  test('someone else changed something else of the row, or nothing: both ends are saved', async () => {
    const { a, move, other, apart, saved, close } = await stay()
    await apart(
      () => move(was, to),
      () => other({ col_name: '町家' }),
    )
    expect(await saved()).toEqual([...to])
    expect(a.unsaved()).toBe(false)
    close()
  })

  test('two cells pasted into one row are still asked about one by one', async () => {
    const { a, id, end, other, apart, saved, asked, close } = await stay()
    const paste = [
      { rowId: id, column: columnOf(a, 'col_date'), value: '2026-04-22' },
      { rowId: id, column: columnOf(a, end), value: '2026-04-25' },
    ]
    await apart(
      () => on(a).fill(paste, a.step('paste')),
      () => other({ [end]: '2026-04-19' }),
    )
    expect(await saved()).toEqual(['2026-04-22', '2026-04-19'])
    expect(asked()).toEqual([['退房', '2026-04-25', '2026-04-19']])
    close()
  })
})

describe('two looks at one table', () => {
  const ids = (look: TableLook) => look.snapshot().rows.map((r) => r.id)
  const names = (look: TableLook) => look.snapshot().rows.map((r) => r.cells.col_name)
  const has = (value: string): ViewPatch['filters'] => [{ column: 'col_name', op: 'contains', value }]

  /** Two rows, and a gallery beside the table view the first look is on. */
  const pair = async () => {
    const it = await named('清水寺')
    const { a, through } = it
    const other = on(a).create(undefined)
    on(a).edit(other, columnOf(a, 'col_name'), '嵐山', null)
    await through(a.save())
    await through(on(a).changeView({ op: 'add', name: '圖庫', type: 'gallery' }))
    const gallery = on(a).snapshot().viewId
    on(a).select('view_table')
    return { ...it, other, first: on(a), second: a.look(gallery), gallery }
  }

  test('what changes in one shows in the other at once, before anything is saved', async () => {
    const { a, id, first, second, close } = await pair()
    let told = 0
    second.subscribe(() => told++)
    on(a).edit(id, columnOf(a, 'col_name'), '清水坂', '清水寺')
    expect([names(first), names(second)]).toEqual([
      ['清水坂', '嵐山'],
      ['清水坂', '嵐山'],
    ])
    expect(told).toBeGreaterThan(0)
    const made = on(a).create(id)
    expect([ids(first)[1], ids(second)[1]]).toEqual([made, made])
    close()
  })

  // A block in a doc takes a look at another view and leaves the one it had.
  test('a change not saved yet is in the look taken in place of another, and is saved', async () => {
    const { a, id, through, server, first, gallery, close } = await pair()
    on(a).edit(id, columnOf(a, 'col_name'), '清水坂', '清水寺')
    const next = a.look(gallery)
    expect(names(next)).toEqual(['清水坂', '嵐山'])
    first.close()
    await through(a.save())
    expect((await server()).rows.map((r) => r.cells.col_name)).toEqual(['清水坂', '嵐山'])
    close()
  })

  test('each has its own view, filters and order', async () => {
    const { through, a, id, other, first, second, gallery, close } = await pair()
    second.setView({ sorts: [{ column: 'col_name', desc: true }] })
    const sorted = ids(second)
    first.setView({ filters: has('寺') })
    await through(a.save())
    expect([first.snapshot().viewId, second.snapshot().viewId]).toEqual(['view_table', gallery])
    expect([ids(first), ids(second)]).toEqual([[id], sorted])
    expect([first.snapshot().config.sorts, second.snapshot().config.filters]).toEqual([[], []])
    expect(sorted).toHaveLength(2)
    // At the same view, what is set for everyone holds in both.
    second.select('view_table')
    expect(ids(second)).toEqual([id])
    first.setView({ filters: has('嵐') })
    expect([ids(first), ids(second)]).toEqual([[other], [other]])
    close()
  })

  test('someone who may only look arranges one without touching the other', async () => {
    const { a, id, first, second, close } = await pair()
    second.select('view_table')
    a.setEditable(false)
    first.setView({ filters: has('寺') })
    expect([ids(first), ids(second).length]).toEqual([[id], 2])
    a.setEditable(true)
    expect([ids(first).length, ids(second).length]).toEqual([2, 2])
    close()
  })

  test('both keep a row just changed out of their filters, each until its own filters or view change', async () => {
    const { a, id, other, first, second, close } = await pair()
    first.setView({ filters: has('寺') })
    second.setView({ filters: has('清') })
    on(a).edit(id, columnOf(a, 'col_name'), '鷹峯', '清水寺')
    expect([ids(first), ids(second)]).toEqual([[id], [id]])
    // Moving a row filters and sorts both again, and neither lets go.
    on(a).move(id, null)
    expect([ids(first), ids(second)]).toEqual([[id], [id]])
    second.setView({ filters: has('清水') })
    expect([ids(first), ids(second)]).toEqual([[id], []])
    // Changed back into what the other one is looking for, it is there without being asked for.
    on(a).edit(id, columnOf(a, 'col_name'), '清水寺', '鷹峯')
    expect(ids(second)).toEqual([id])
    on(a).edit(other, columnOf(a, 'col_name'), '清水坂', '嵐山')
    expect(ids(second)).toEqual([id, other])
    close()
  })

  test('a deletion, taking it back and a clash are the same in both', async () => {
    const { open, through, a, id, other, first, second, close } = await pair()
    const back = on(a).remove(other)
    expect([ids(first), ids(second)]).toEqual([[id], [id]])
    await through(a.save())
    await through(back())
    expect([ids(first), ids(second)]).toEqual([
      [id, other],
      [id, other],
    ])
    await through(a.save())
    const b = await open()
    on(b).edit(id, columnOf(b, 'col_name'), '清水寺（早上）', '清水寺')
    await through(b.save())
    on(a).edit(id, columnOf(a, 'col_name'), '清水寺（晚上）', '清水寺')
    await through(a.save())
    expect([first.snapshot().clashes, names(first)]).toEqual([second.snapshot().clashes, names(second)])
    const [clash] = cellClashes(a)
    if (!clash) throw new Error('no clash')
    on(a).resolve(clash, 'mine')
    expect([names(first)[0], names(second)[0]]).toEqual(['清水寺（晚上）', '清水寺（晚上）'])
    expect([first.snapshot().clashes, second.snapshot().clashes]).toEqual([[], []])
    close()
  })

  test('two cells that let a row in through the filters of another place bring it there once', async () => {
    const { a, id, other, first, second, close } = await pair()
    second.setView({ filters: has('寺') })
    first.fill(
      [
        { rowId: other, column: columnOf(a, 'col_name'), value: '龍安寺' },
        { rowId: other, column: columnOf(a, 'col_date'), value: '2026-12-01' },
      ],
      a.step('paste'),
    )
    expect(ids(second)).toEqual([id, other])
    close()
  })

  test('a row changed where another place does not show it does not turn up there later', async () => {
    const { open, through, a, id, other, first, second, close } = await pair()
    const name = columnOf(a, 'col_name')
    second.setView({ filters: has('清水') })
    first.edit(other, name, '嵯峨野', '嵐山')
    first.edit(id, name, '音羽山', '清水寺')
    await through(a.save())
    // What someone else does to a row in sight filters and sorts everything again.
    const b = await open()
    on(b).edit(id, columnOf(b, 'col_date'), '2026-12-02', null)
    await through(b.save())
    const before = second.snapshot().arrivals
    await through(a.sync())
    expect(second.snapshot().arrivals).toBe(before + 1)
    // The one that was in sight when it was changed stays, though the filters say no to both.
    expect([ids(first), ids(second)]).toEqual([[id, other], [id]])
    close()
  })

  test('new rows are where they were made, and elsewhere when what is filled in with them passes the filters', async () => {
    const { a, id, other, first, second, close } = await pair()
    const name = columnOf(a, 'col_name')
    second.setView({ filters: has('寺'), sorts: [{ column: 'col_name', desc: false }] })
    const blank = first.create(id)
    expect([ids(first), ids(second)]).toEqual([[id, blank, other], [id]])

    const step = a.step('paste')
    const added = first.append(3, step)
    const [x, y, z] = added
    if (!x || !y || !z) throw new Error('no rows')
    expect(ids(second)).toEqual([id])
    first.fill(
      ['龍安寺', '渡月橋', '三千院寺'].map((value, i) => ({ rowId: added[i] ?? '', column: name, value })),
      step,
    )
    expect(ids(first)).toEqual([id, blank, other, x, y, z])
    // Each in its place among those already there, as a look opened now would have them.
    expect(ids(second)).toEqual(ids(a.look(second.snapshot().viewId)))
    expect(new Set(ids(second))).toEqual(new Set([id, x, z]))
    close()
  })

  test('what a row holds before the step that makes it is over brings it nowhere', async () => {
    const { a, first, second, close } = await pair()
    second.setView({ filters: [{ column: 'col_name', op: 'empty' }] })
    const step = a.step('add')
    const made = first.create(undefined, step)
    first.edit(made, columnOf(a, 'col_name'), '金閣寺', null, step)
    expect([ids(first).includes(made), ids(second)]).toEqual([true, []])
    // Made there it stays there, like anything else the person does in that place.
    const here = second.create(undefined)
    second.edit(here, columnOf(a, 'col_name'), '銀閣寺', null)
    expect(ids(second)).toEqual([here])
    close()
  })

  test('a deleted row that is back goes where it was, and elsewhere only past the filters', async () => {
    const { open, through, a, id, other, first, second, gallery, close } = await pair()
    second.setView({ filters: has('清水') })
    const third = a.look(gallery)
    second.edit(id, columnOf(a, 'col_name'), '音羽山', '清水寺')
    third.select('view_table')
    third.select(gallery)
    expect([ids(second), ids(third)]).toEqual([[id], []])
    await through(a.save())
    // Taken back after the view it was deleted in was left and come back to.
    const undo = second.remove(id)
    expect([ids(first), ids(second)]).toEqual([[other], []])
    second.select('view_table')
    second.select(gallery)
    await through(undo())
    expect([ids(first), ids(second), ids(third)]).toEqual([[id, other], [id], []])

    // Not deleted after all, since someone else had changed it.
    second.select('view_table')
    second.select(gallery)
    expect(ids(second)).toEqual([])
    await through(a.save())
    const b = await open()
    on(b).edit(id, columnOf(b, 'col_date'), '2026-12-03', null)
    await through(b.save())
    first.remove(id)
    await through(a.save())
    expect(a.snapshot().clashes.map((c) => c.kind)).toEqual(['row'])
    expect([ids(first), ids(second), ids(third)]).toEqual([[id, other], [], []])
    close()
  })

  test('each hears of what others did, and one closed hears nothing while the other goes on', async () => {
    const { open, through, a, id, first, second, close } = await pair()
    const b = await open()
    const arrived = () => [first, second].map((look) => look.snapshot().arrivals)
    const before = arrived()
    on(b).edit(id, columnOf(b, 'col_name'), '清水寺（早上）', '清水寺')
    await through(b.save())
    await through(a.sync())
    expect(arrived()).toEqual(before.map((n) => n + 1))

    let told = 0
    second.subscribe(() => told++)
    second.takeOpen = () => false
    expect(a.takeOpen()).toBe(false)
    second.close()
    expect(a.takeOpen()).toBe(true)
    on(a).edit(id, columnOf(a, 'col_name'), '清水坂', '清水寺（早上）')
    await through(a.save())
    expect([told, names(first)[0]]).toEqual([0, '清水坂'])
    close()
  })
})

describe('two people, a bad network', () => {
  /** Those with a 1 in their name, the last first: it hides some rows, and orders the rest unlike the table. */
  const some: Pick<ViewConfig, 'filters' | 'sorts'> = {
    filters: [{ column: 'col_name', op: 'contains', value: '1' }],
    sorts: [{ column: 'col_name', desc: true }],
  }
  /** The first person has the table open in a second place, and does what they do from the one or the other. */
  const twice = (a: TableSession, viewId: string) => {
    const second = a.look(viewId)
    const ids = (look: TableLook) => look.snapshot().rows.map((r) => r.id)
    let undoing = 0
    return {
      /** While a deletion is being undone, a row someone else deleted meanwhile is drawn until the next read. */
      undoes(s: TableSession, job: Promise<unknown>) {
        if (s === a) undoing++
        void job.finally(() => {
          if (s === a) undoing--
        })
      },
      /** Where this person does their next thing: to this row, if it is to one. */
      from: (s: TableSession, i: number, rowId?: string) =>
        s === a && i % 2 && (!rowId || ids(second).includes(rowId)) ? second : on(s),
      sound() {
        for (const look of [on(a), second]) {
          expect(new Set(ids(look)).size).toBe(ids(look).length)
          if (!undoing) expect(ids(look).filter((id) => !a.row(id))).toEqual([])
        }
      },
      /** With everything saved and filtered again, it shows what its view asks for of what is there. */
      settled(rows: Rows['rows']) {
        second.select('view_table')
        second.select(viewId)
        const { columns } = a.snapshot()
        const ordered = [...rows].sort((x, y) => (x.pos < y.pos ? -1 : 1))
        expect(ids(second)).toEqual(
          sortRows(filterRows(ordered, columns, some.filters, 'all'), columns, some.sorts).map((r) => r.id),
        )
      },
    }
  }

  test.each([...Array(40).keys()])('seed %i: undoing and doing again leaves both alike', async (seed) => {
    const { open, server, addView, net, chance, int, happen, through, close } = await setup(2_000_000 + seed)
    const viewId = await addView(some)
    const [a, b] = [await open(), await open()]
    const { from, undoes, sound, settled } = twice(a, viewId)
    for (let i = 0; i < 3; i++) on(a).create(undefined)
    await through(a.save())
    net.loss = 0.2
    for (let i = 0; i < 80; i++) {
      const s = chance(0.7) ? a : b
      const { rows } = on(s).snapshot()
      const [row, other] = [rows[int(rows.length)], rows[int(rows.length)]]
      const what = int(100)
      if (!row || !other || what < 10) from(s, i).create(chance(0.5) ? other?.id : undefined)
      else if (what < 45) from(s, i, row.id).edit(row.id, columnOf(s, 'col_name'), `v${i}`, row.cells.col_name ?? null)
      else if (what < 52 && row !== other) from(s, i, row.id).move(row.id, other.id)
      else if (what < 60) void from(s, i, row.id).remove(row.id)
      else if (what < 66) {
        const step = s.step('paste')
        const look = from(s, i)
        const added = look.append(2, step)
        look.fill(
          added.map((rowId) => ({ rowId, column: columnOf(s, 'col_name'), value: `p${i}` })),
          step,
        )
      } else if (what < 85) undoes(s, on(s).undo())
      else if (what < 92) undoes(s, from(s, i).redo())
      else void s.sync()
      sound()
      await happen(int(6))
      sound()
    }
    net.loss = 0
    for (let i = 0; i < 40; i++) {
      for (const s of [a, b]) await through(s.save().then(() => s.sync()))
      const open = [a, b].filter((s) => s.snapshot().clashes.length)
      if (i > 3 && open.length === 0) break
      for (const s of open)
        for (const c of s.snapshot().clashes) c.kind === 'row' ? s.settle(c) : on(s).resolve(c, 'mine')
    }
    const now = shown([...(await server()).rows].sort((x, y) => (x.pos < y.pos ? -1 : 1)))
    for (const s of [a, b]) {
      expect(s.snapshot().save).not.toMatchObject({ kind: 'failed' })
      expect(s.unsaved()).toBe(false)
      expect(shown(on(s).snapshot().rows)).toEqual(now)
    }
    settled((await server()).rows)
    close()
  })

  test.each([...Array(60).keys(), 79, 105, 604, 643, 5520])(
    'seed %i: nothing typed is lost and both end up alike',
    async (seed) => {
      const { open, server, addView, net, chance, int, happen, through, close } = await setup(seed)
      const viewId = await addView(some)
      const a = await open()
      const { from, sound, settled } = twice(a, viewId)
      await through(a.change([{ op: 'add', name: '預算', type: 'number' }]))
      const b = await open()
      const budget = a.snapshot().columns.at(-1)?.id ?? ''
      net.loss = 0.3
      // Each types in a column of their own, so there is never a reason to ask which version to keep.
      const typed = new Map<string, CellValue | null>()
      const removed = new Set<string>()
      const made = new Set<string>()
      for (let i = 0; i < 120; i++) {
        const mine = chance(0.5)
        const s = mine ? a : b
        const column = mine ? 'col_name' : budget
        const { rows } = on(s).snapshot()
        const any = () => rows[int(rows.length)]
        const [row, other] = [any(), any()]
        const what = int(100)
        if (!row || !other || what < 15)
          made.add(from(s, i).create(chance(0.3) ? null : chance(0.5) ? other?.id : undefined))
        else if (what < 75) {
          const value = chance(0.2) ? null : mine ? `v${int(3)}` : int(3)
          from(s, i, row.id).edit(row.id, columnOf(s, column), value, row.cells[column] ?? null)
          typed.set(`${row.id} ${column}`, value)
        } else if (what < 85 && row !== other) from(s, i, row.id).move(row.id, chance(0.2) ? null : other.id)
        else if (what < 89) {
          void from(s, i, row.id).remove(row.id)
          removed.add(row.id)
        } else if (what < 95) void s.sync()
        sound()
        await happen(int(4))
        sound()
      }
      net.loss = 0
      for (let i = 0; i < 4; i++) for (const s of [a, b]) await through(s.save().then(() => s.sync()))

      const now = await server()
      for (const s of [a, b]) {
        const state = on(s).snapshot()
        expect(state.save).not.toMatchObject({ kind: 'failed' })
        expect(shown(state.rows)).toEqual(shown([...now.rows].sort((x, y) => (x.pos < y.pos ? -1 : 1))))
        expect(state.clashes.filter((c) => !removed.has(c.rowId))).toEqual([])
      }
      settled(now.rows)
      const stored = new Map(now.rows.map((r) => [r.id, r.cells]))
      for (const id of made) if (!removed.has(id)) expect(stored.has(id)).toBe(true)
      for (const [key, value] of typed) {
        const [id = '', column = ''] = key.split(' ')
        const cells = stored.get(id)
        if (cells && !removed.has(id)) expect([key, sameValue(cells[column], value)]).toEqual([key, true])
      }
      close()
    },
  )

  /**
   * Both do everything there is to do, in the same few cells. Every word typed is owed to its author until
   * someone lets it go having seen it: it is typed over, picked against, or deleted with its row or column.
   */
  test.each([...Array(60).keys()])(
    'seed %i: whatever they do, no word goes without someone seeing it',
    async (seed) => {
      const { open, server, addView, net, chance, int, happen, through, close } = await setup(1_000_000 + seed)
      const viewId = await addView(some)
      const a = await open()
      const { from, undoes, sound, settled } = twice(a, viewId)
      for (let i = 0; i < 3; i++) on(a).create(undefined)
      await through(a.change([{ op: 'add', name: '備註', type: 'text' }]))
      const b = await open()
      net.loss = 0.3

      const owed = new Map<string, { row: string; column: string; back?: boolean }>()
      const free = (v: CellValue | null | undefined) => owed.delete(String(v))
      /** Typed over by someone who had it in view: gone for good, also from a row that comes back. */
      const replaced = new Set<string>()
      const replace = (v: CellValue | null | undefined) => {
        free(v)
        replaced.add(String(v))
      }
      let words = 0
      const newWord = (column: Column) => {
        const n = ++words
        return column.type === 'number' || chance(0.5) ? (column.type === 'number' ? n : String(n)) : `字${n}`
      }
      /** What a clash shows is in front of its author, who decides from there. */
      const read = () => {
        for (const s of [a, b]) {
          for (const c of s.snapshot().clashes) {
            if (c.kind !== 'cell') continue
            const words = cellText(c.mine ?? undefined, c.column)
            if (c.mine !== null) expect(words).not.toBe('')
            free(words)
          }
        }
      }
      for (const s of [a, b]) s.subscribe(read)

      type Seen = { row: string; column: Column; value: CellValue | null }
      const type = (s: TableSession, { row, column, value: seen }: Seen, value: CellValue | null) => {
        const had = s.snapshot().clashes
        if (value !== null) owed.set(String(value), { row, column: column.id })
        from(s, words, row).edit(row, column, value, seen)
        const asked = s.snapshot().clashes.some((c) => c.kind === 'cell' && c.mine === value && !had.includes(c))
        if (!asked && seen !== value) replace(seen)
        read()
      }

      // Rows: who deleted them, with what in them, and whether that was taken back.
      const made = new Set<string>()
      const removals: {
        s: TableSession
        row: string
        words: [string, string][]
        undo: () => Promise<void>
        undone: boolean
      }[] = []
      const remove = (s: TableSession, row: string) => {
        const cells = Object.entries(s.row(row)?.cells ?? {})
        const words = cells.flatMap(([column, v]): [string, string][] => (free(v) ? [[String(v), column]] : []))
        removals.push({ s, row, words, undo: from(s, removals.length, row).remove(row), undone: false })
      }

      // Columns: nothing is cleared beyond the number that was agreed to.
      const agreed = new Map<string, number>()
      const restructured = new Set<string>()
      net.changed = (before, after, input) => {
        const { basis, ops } = input as { basis: number; ops: ColumnOp[] }
        const now = new Map(after.rows.map((r) => [r.id, r.cells]))
        const lost = before.rows.flatMap((r) =>
          Object.entries(r.cells).filter(([c, v]) => String(now.get(r.id)?.[c] ?? '') !== String(v)),
        )
        expect(lost.length).toBeLessThanOrEqual(agreed.get(JSON.stringify([basis, ops])) ?? 0)
        for (const [, v] of lost) free(v)
        for (const op of ops) if (op.op === 'delete' || op.op === 'retype') restructured.add(op.column)
      }
      const restructure = async (s: TableSession, op: ColumnOp) => {
        const p: Preview | null = await s.preview([op])
        if (!p) return
        agreed.set(
          JSON.stringify([p.basis, [op]]),
          p.effects.reduce((n, e) => n + e.lost, 0),
        )
        await s.changeAgreed([op], p)
      }
      /** Asking gives up when the network does; the person is told and can ask again. */
      const asking = (job: Promise<unknown>) =>
        void job.catch((e) =>
          expect(failureOf(e).code).toBeOneOf(['network', 'unauthenticated', 'not_found', 'invalid', 'conflict']),
        )

      const choose = (s: TableSession) => {
        const { clashes } = s.snapshot()
        const c = clashes[int(clashes.length)]
        if (!c) return
        if (c.kind === 'row') {
          s.settle(c)
          if (chance(0.5) && s.row(c.rowId)) remove(s, c.rowId)
        } else if (chance(0.5) && fits(c.mine, c.column, c.theirs)) {
          if (!('column' in c.theirs)) return
          const now = s.row(c.rowId)?.cells[c.column.id]
          on(s).resolve(c, 'mine')
          const again = s
            .snapshot()
            .clashes.some((x) => x.kind === 'cell' && x.rowId === c.rowId && x.column.id === c.column.id)
          if (!again) {
            replace(now)
            if (c.mine !== null) owed.set(String(c.mine), { row: c.rowId, column: c.column.id })
          }
        } else on(s).resolve(c, 'theirs')
      }

      /** Cells with an editor open in them, left for later. */
      const editors: [TableSession, Seen][] = []
      let names = 0
      for (let i = 0; i < 90; i++) {
        const s = chance(0.5) ? a : b
        const { rows, columns: all } = on(s).snapshot()
        const columns = all.filter((c) => c.type === 'text' || c.type === 'number')
        const row = rows[int(rows.length)]
        const column = columns[int(columns.length)]
        const extra = columns[1 + int(columns.length - 1)]
        const what = int(100)
        if (!row || !column || what < 8) made.add(from(s, i).create(chance(0.3) ? null : undefined))
        else if (what < 45) {
          const at = { row: row.id, column, value: row.cells[column.id] ?? null }
          if (chance(0.3)) editors.push([s, at])
          else type(s, at, chance(0.15) ? null : newWord(column))
        } else if (what < 58) {
          const [open] = editors.splice(int(editors.length), 1)
          if (open) type(open[0], open[1], newWord(open[1].column))
        } else if (what < 63) from(s, i, row.id).move(row.id, null)
        else if (what < 70) remove(s, row.id)
        else if (what < 75) {
          const last = removals[removals.length - 1 - int(3)]
          // The notice with "undo" is one for each row: deleting it again takes the earlier one away.
          if (last && !last.undone && removals.findLast((x) => x.s === last.s && x.row === last.row) === last) {
            last.undone = true
            const there = last.s.row(last.row) !== null
            undoes(last.s, last.undo())
            // On screen already means the deletion was called off, and the row went on from there.
            if (!there) {
              for (const [word, column] of last.words)
                if (!replaced.has(word)) owed.set(word, { row: last.row, column, back: true })
            }
            read()
          }
        } else if (what < 79)
          asking(s.change([{ op: 'add', name: `欄${++names}`, type: chance(0.5) ? 'text' : 'number' }]))
        else if (what < 82 && extra) asking(restructure(s, { op: 'delete', column: extra.id }))
        else if (what < 87 && extra) {
          asking(restructure(s, { op: 'retype', column: extra.id, type: extra.type === 'text' ? 'number' : 'text' }))
        } else if (what < 90) {
          net.refusal = net.refusal ? null : { code: 'unauthenticated', message: 'someone else is logged in' }
        } else if (what < 94) choose(s)
        else void s.sync()
        sound()
        await happen(int(4))
        sound()
      }

      net.loss = 0
      net.refusal = null
      for (const [s, at] of editors) if (chance(0.5)) type(s, at, newWord(at.column))
      for (let i = 0; i < 40; i++) {
        for (const s of [a, b]) await through(s.save().then(() => s.sync()))
        const open = [a, b].filter((s) => s.snapshot().clashes.length)
        if (i > 3 && open.length === 0) break
        for (const s of open) choose(s)
      }
      for (const s of [a, b]) await through(s.sync())

      const now = await server()
      const ordered = [...now.rows].sort((x, y) => (x.pos < y.pos ? -1 : 1))
      for (const s of [a, b]) {
        expect(s.snapshot()).toMatchObject({ clashes: [], stranded: null, columns: now.columns })
        expect(s.snapshot().save).not.toMatchObject({ kind: 'failed' })
        expect(s.unsaved()).toBe(false)
        expect(shown(on(s).snapshot().rows)).toEqual(shown(ordered))
      }
      settled(now.rows)
      const stored = new Map(now.rows.map((r) => [r.id, r.cells]))
      // Undoing a deletion brings back what still has a column to go in.
      const excused = (at: { column: string; back?: boolean }) => at.back && restructured.has(at.column)
      const missing = [...owed].filter(
        ([word, at]) => String(stored.get(at.row)?.[at.column] ?? '') !== word && !excused(at),
      )
      expect(missing).toEqual([])
      for (const id of made) {
        const by = removals.filter((r) => r.row === id)
        const kept = by.every((r) => r.undone) && new Set(by.map((r) => r.s)).size < 2
        if (kept) expect([id, stored.has(id)]).toEqual([id, true])
      }
      close()
    },
  )
})

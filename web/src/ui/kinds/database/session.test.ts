/**
 * Two people editing one database over a network that delays and loses answers. Every run is random
 * with a fixed seed, down to the order in which steps of the network and timers happen; the seed is in
 * the test's name.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { type CellValue, type Column, cellText, sameValue } from '../../../../../server/src/kinds/database/model'
import { cleanupTempDirs } from '../../../../../server/src/testing/tmp'
import { createWorld } from '../../../../../server/src/testing/world'
import { ApiError, type ApiFailure } from '../../../api/client'
import type { Output } from '../../../api/contract'
import { fits, judge } from './rules'
import { type ColumnOp, type Link, TableSession } from './session'

afterAll(cleanupTempDirs)

type Rows = Extract<Output<'database.rows'>, { unchanged: false }>

function random(seed: number) {
  let s = seed
  const next = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    return s / 0x7fffffff
  }
  return { chance: (p: number) => next() < p, int: (n: number) => Math.floor(next() * n) }
}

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
  const net = { loss: 0, answers: 1, refusal: null as ApiFailure | null }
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
    const down = () => new ApiError({ code: 'network', message: 'down' })
    if (chance(net.loss)) throw down()
    const r = await w.invoke(ann.session, action, { projectId, ...input })
    await pause()
    // The write is done; only its answer is lost.
    if (net.answers === 0 || chance(net.loss)) throw down()
    if (!r.ok) throw new ApiError(r.error as ApiFailure)
    return { value: r.value as T, changeId: r.change?.changeId ?? null }
  }
  const link: Link = {
    rows: async (since) =>
      (await send<Output<'database.rows'>>('database.rows', { nodeId, ...(since === undefined ? {} : { since }) }))
        .value,
    writeRows: async (input) => (await send('database.write_rows', { nodeId, ...input })).changeId,
    setView: async (input) => void (await send('database.set_view', { nodeId, ...input })),
    async changeSchema(input) {
      const r = await send<Output<'database.change_schema'>>('database.change_schema', { nodeId, ...input })
      return { effects: r.value.effects, changeId: r.changeId }
    },
    undo: async (changeId) => (await send('history.undo', { changeId })) !== null,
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
    s.setEditable(true)
    await through(s.load())
    return s
  }
  const server = () => w.ok<Rows>(ann.session, 'database.rows', { projectId, nodeId })
  return { open, server, net, chance, int, happen, through, close: () => w.close() }
}

const columnOf = (s: TableSession, id: string): Column => {
  const column = s.snapshot().columns.find((c) => c.id === id)
  if (!column) throw new Error(`no column ${id}`)
  return column
}

const cellClashes = (s: TableSession) => s.snapshot().clashes.flatMap((c) => (c.kind === 'cell' ? [c] : []))

const shown = (rows: readonly { id: string; cells: object }[]) => rows.map((r) => [r.id, r.cells])

describe('one table, step by step', () => {
  const named = async (words: string) => {
    const it = await setup()
    const a = await it.open()
    const id = a.create(undefined)
    a.edit(id, columnOf(a, 'col_name'), words, null)
    await it.through(a.save())
    return { ...it, a, id, cell: (s: TableSession) => s.row(id)?.cells.col_name }
  }

  test('someone else changed the same cell: both versions are kept until one is picked', async () => {
    const { open, through, server, a, id, cell, close } = await named('清水寺')
    const b = await open()
    a.edit(id, columnOf(a, 'col_name'), '清水寺（早上）', '清水寺')
    await through(a.save())
    b.edit(id, columnOf(b, 'col_name'), '清水寺（晚上）', '清水寺')
    await through(b.save())
    const [clash] = cellClashes(b)
    expect(clash).toMatchObject({ mine: '清水寺（晚上）', theirs: { value: '清水寺（早上）' } })
    expect(cell(b)).toBe('清水寺（早上）')
    expect(b.unsaved()).toBe(true)
    if (clash) b.resolve(clash, 'mine')
    await through(b.save())
    expect((await server()).rows[0]?.cells.col_name).toBe('清水寺（晚上）')
    expect(b.unsaved()).toBe(false)
    close()
  })

  test('someone deleted the row while it was being edited: the words are shown, the row stays deleted', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const b = await open()
    a.remove(id)
    await through(a.save())
    b.edit(id, columnOf(b, 'col_name'), '清水寺（晚上）', '清水寺')
    await through(b.save())
    expect(b.snapshot().clashes).toMatchObject([{ mine: '清水寺（晚上）', theirs: { gone: 'row' }, label: '清水寺' }])
    expect((await server()).rows).toEqual([])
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
    b.edit(id, note, '早上去比較好', null)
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
      b.edit(id, note, '早上去', null)
      await through(b.save())
      const clashes = cellClashes(b)
      expect(clashes).toMatchObject([{ mine: '早上去', column: { type: 'text' }, theirs: { value: null } }])
      expect(b.snapshot().save).not.toMatchObject({ kind: 'failed' })
      const [clash] = clashes
      expect(clash && fits(clash.mine, clash.column, clash.theirs)).toBe(false)

      // What does fit goes in, read as the new type.
      b.edit(id, note, '1,200', null)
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
    b.edit(id, area, east.id, null)
    await through(b.save())
    const [clash] = cellClashes(b)
    expect(clash && cellText(clash.mine ?? undefined, clash.column)).toBe('東山')
    close()
  })

  test('a third version saved while the person chooses is what they choose against', async () => {
    const { open, through, server, a, id, cell, close } = await named('清水寺')
    const b = await open()
    const name = columnOf(a, 'col_name')
    a.edit(id, name, '早上', '清水寺')
    await through(a.save())
    b.edit(id, name, '晚上', '清水寺')
    await through(b.save())
    a.edit(id, name, '中午', '早上')
    await through(a.save())
    await through(b.sync())
    const [clash] = cellClashes(b)
    expect(clash).toMatchObject({ mine: '晚上', theirs: { value: '中午' } })
    a.edit(id, name, '傍晚', '中午')
    await through(a.save())
    if (clash) b.resolve(clash, 'mine')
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
    const made = a.create(undefined)
    a.edit(made, columnOf(a, 'col_name'), '打錯的', null)
    await happen(steps)
    net.loss = loss
    a.remove(made)
    await through(a.save())
    net.loss = 0
    await through(a.save())
    await through(a.sync())
    expect((await server()).rows.map((r) => r.id)).toEqual([id])
    expect(a.snapshot().rows.map((r) => r.id)).toEqual([id])
    expect(a.unsaved()).toBe(false)
    close()
  })

  test('a deleted row comes back where it was, whether or not the deletion had reached the server', async () => {
    const { through, server, net, a, id, cell, close } = await named('清水寺')
    const back = a.remove(id)
    await through(a.save())
    expect((await server()).rows).toEqual([])
    await through(back())
    expect((await server()).rows.map((r) => r.id)).toEqual([id])
    net.loss = 1
    const again = a.remove(id)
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
    const other = a.create(undefined)
    a.edit(other, columnOf(a, 'col_name'), '嵐山', null)
    await through(a.save())
    const note = a.snapshot().columns.at(-1)?.id ?? ''
    const name = columnOf(a, 'col_name')
    // A read in front of them in the queue: the words have not gone out when the row is deleted.
    void a.sync()
    a.edit(id, name, '清水寺（剛打的字）', '清水寺')
    a.edit(id, columnOf(a, note), '早上去', null)
    const back = a.remove(id)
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
    for (const s of [a, b]) expect(shown(s.snapshot().rows)).toEqual(want)
    expect(a.snapshot().clashes).toEqual([])
    close()
  })

  test('deleting a row someone changed meanwhile asks first, and shows what they changed', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const b = await open()
    const name = columnOf(a, 'col_name')
    const day = columnOf(a, 'col_date')
    b.edit(id, day, '2026-04-01', null)
    await through(b.save())
    a.edit(id, name, '清水寺（早上）', '清水寺')
    a.remove(id)
    await through(a.save())
    const [ask] = a.snapshot().clashes
    expect(ask).toMatchObject({
      kind: 'row',
      label: '清水寺',
      changed: [{ column: { name: '日期' }, value: '2026-04-01' }],
    })
    // Meanwhile the row is there, with what was typed in it before it was deleted.
    const both = { col_name: '清水寺（早上）', col_date: '2026-04-01' }
    expect(shown(a.snapshot().rows)).toEqual([[id, both]])
    await through(a.save())
    expect(shown((await server()).rows)).toEqual([[id, both]])

    if (ask) a.settle(ask)
    a.remove(id)
    await through(a.save())
    expect((await server()).rows).toEqual([])
    expect(a.snapshot().clashes).toEqual([])
    close()
  })

  test('undoing a deletion that was called off keeps the row as the other person left it', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const b = await open()
    b.edit(id, columnOf(b, 'col_date'), '2026-04-01', null)
    await through(b.save())
    const back = a.remove(id)
    await through(a.save())
    await through(back())
    await through(a.save())
    expect(a.snapshot()).toMatchObject({ clashes: [], rows: [{ id, cells: { col_date: '2026-04-01' } }] })
    expect((await server()).rows.map((r) => r.cells)).toEqual([{ col_name: '清水寺', col_date: '2026-04-01' }])
    close()
  })

  test('a row that only moved is deleted without asking', async () => {
    const { open, through, server, a, id, close } = await named('清水寺')
    const other = a.create(undefined)
    await through(a.save())
    const b = await open()
    b.move(id, other)
    await through(b.save())
    a.remove(id)
    await through(a.save())
    expect((await server()).rows.map((r) => r.id)).toEqual([other])
    expect(a.snapshot().clashes).toEqual([])
    close()
  })

  test('what someone filtered while they could only look is not sent once they may change it', async () => {
    const { open, through, happen, a, close } = await named('清水寺')
    a.create(undefined)
    await through(a.save())
    a.setEditable(false)
    a.setView({ filters: [{ column: 'col_name', op: 'contains', value: '清水' }], widths: { col_name: 300 } })
    expect(a.snapshot().rows).toHaveLength(1)
    a.setEditable(true)
    expect(a.snapshot().rows).toHaveLength(2)
    expect(a.unsaved()).toBe(false)
    // What they change from now on is for everyone, and brings nothing of the other along.
    a.setView({ widths: { col_date: 222 } })
    await happen(20)
    await through(a.save())
    const { config } = (await open()).snapshot()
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
      const other = a.create(undefined)
      a.edit(id, day, '2026-04-01', null)
      await through(a.save())
      const b = await open()
      const first = await through(b.preview([op]))
      expect(first?.effects[0]?.lost).toBe(1)
      a.edit(other, day, '2026-04-02', null)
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

  test('losing the right to change it keeps what was not saved, and getting it back saves it', async () => {
    const { through, server, net, a, id, close } = await named('清水寺')
    net.loss = 1
    a.edit(id, columnOf(a, 'col_name'), '清水寺（晚上）', '清水寺')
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
    a.edit(id, columnOf(a, 'col_name'), '清水寺（晚上）', '清水寺')
    const other = a.create(undefined)
    await through(a.save())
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
    a.edit(id, columnOf(a, 'col_name'), '清水寺（晚上）', '清水寺')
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

describe('two people, a bad network', () => {
  test.each([...Array(60).keys(), 79, 105, 604, 643, 5520])(
    'seed %i: nothing typed is lost and both end up alike',
    async (seed) => {
      const { open, server, net, chance, int, happen, through, close } = await setup(seed)
      const a = await open()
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
        const { rows } = s.snapshot()
        const any = () => rows[int(rows.length)]
        const [row, other] = [any(), any()]
        const what = int(100)
        if (!row || !other || what < 15) made.add(s.create(chance(0.3) ? null : chance(0.5) ? other?.id : undefined))
        else if (what < 75) {
          const value = chance(0.2) ? null : mine ? `v${int(3)}` : int(3)
          s.edit(row.id, columnOf(s, column), value, row.cells[column] ?? null)
          typed.set(`${row.id} ${column}`, value)
        } else if (what < 85 && row !== other) s.move(row.id, chance(0.2) ? null : other.id)
        else if (what < 89) {
          void s.remove(row.id)
          removed.add(row.id)
        } else if (what < 95) void s.sync()
        await happen(int(4))
      }
      net.loss = 0
      for (let i = 0; i < 4; i++) for (const s of [a, b]) await through(s.save().then(() => s.sync()))

      const now = await server()
      for (const s of [a, b]) {
        const state = s.snapshot()
        expect(state.save).not.toMatchObject({ kind: 'failed' })
        expect(shown(state.rows)).toEqual(shown([...now.rows].sort((x, y) => (x.pos < y.pos ? -1 : 1))))
        expect(state.clashes.filter((c) => !removed.has(c.rowId))).toEqual([])
      }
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
})

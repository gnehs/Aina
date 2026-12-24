/**
 * The sync machine against the real server actions, with the network, the clock and the typing under
 * the test's control: several screens type, insert and delete rows in random order while requests are
 * slow, get lost on the way there or on the way back, or arrive after the browser gave up on them.
 */
import { expect, test } from 'bun:test'
import type { Session } from '../../../../../server/src/core/actor'
import type { WireMutation } from '../../../../../server/src/kinds/sheet/wire'
import { type SheetWorld, sheetWorld } from '../../../../../server/src/testing/sheet'
import { cleanupTempDirs } from '../../../../../server/src/testing/tmp'
import { type Batch, type Failure, type Port, SheetSync } from './sync'

const TAB = 'sheet1'
const ROWS = 12
const COLS = 4

/** Mulberry32: the same sequence every run. */
function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Time that passes only when the test says so. */
class Clock {
  now = 0
  private jobs: { at: number; seq: number; run: () => unknown }[] = []
  private seq = 0
  after = (ms: number, run: () => unknown) => {
    const job = { at: this.now + ms, seq: this.seq++, run }
    this.jobs.push(job)
    return () => {
      this.jobs = this.jobs.filter((j) => j !== job)
    }
  }
  wait = (ms: number) => new Promise<void>((resolve) => this.after(ms, () => resolve()))
  async runUntil(end: number) {
    for (;;) {
      const due = this.jobs.filter((j) => j.at <= end).sort((a, b) => a.at - b.at || a.seq - b.seq)[0]
      if (!due) break
      this.jobs = this.jobs.filter((j) => j !== due)
      this.now = Math.max(this.now, due.at)
      await due.run()
      // Lets everything the job set off run before the next moment.
      await new Promise((resolve) => setImmediate(resolve))
    }
    this.now = end
  }
}

type Grid = string[][]
type Book = { sheets: Record<string, { rowCount: number; cellData: Record<string, Record<string, { v?: unknown }>> }> }
const gridOf = (workbook: unknown): Grid => {
  const sheet = (workbook as Book).sheets[TAB]
  if (!sheet) throw new Error('no tab')
  return Array.from({ length: sheet.rowCount }, (_, r) =>
    Array.from({ length: COLS }, (_, c) => String(sheet.cellData[r]?.[c]?.v ?? '')),
  )
}

const setCells = (row: number, values: Record<number, string>): WireMutation => ({
  id: 'sheet.mutation.set-range-values',
  params: {
    subUnitId: TAB,
    cellValue: { [row]: Object.fromEntries(Object.entries(values).map(([c, v]) => [c, { v }])) },
  },
  cells: Object.entries(values).map(([c, v]) => [TAB, row, Number(c), { v }] as const),
})
const tabState = { name: '工作表1', settings: {} }
const rowRange = (row: number) => ({ startRow: row, endRow: row, startColumn: 0, endColumn: COLS - 1 })

class NoAnswer extends Error {}
class Refused extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

/** What the server holds now, kept beside it so a screen can be compared with it at any moment. */
type Server = { values: Set<string> }
type Network = { delay: () => number; lost: () => 'no' | 'request' | 'answer' | 'late' }

/** One person with the sheet open: a grid that behaves like the editor, and what they were shown. */
class Screen {
  grid: Grid = []
  readonly sync: SheetSync<Grid>
  readonly typed: { token: string; row: string }[] = []
  /** Every value this person has replaced or deleted after seeing it. */
  readonly replaced = new Set<string>()
  private readonly id = crypto.randomUUID()
  private entry: { row: number; col: number; token: string } | null = null
  readonly name: string
  readonly session: Session
  private readonly s: SheetWorld
  private readonly clock: Clock
  private readonly net: Network
  private readonly server: Server
  readonly problems: string[] = []

  constructor(name: string, session: Session, s: SheetWorld, clock: Clock, net: Network, server: Server) {
    this.name = name
    this.session = session
    this.s = s
    this.clock = clock
    this.net = net
    this.server = server
    const port: Port<Grid> = {
      send: (b) => this.request('sheet.apply', { ...b, batch: undefined, screen: { id: this.id, batch: b.batch } }),
      load: async () => {
        const r = await this.request<{ basis: number; version: number; workbook: unknown }>('sheet.load', {})
        return { basis: r.basis, version: r.version, content: gridOf(r.workbook) }
      },
      version: async () => (await this.request<{ version: number }>('sheet.version', {})).version,
      failureOf: (e): Failure =>
        e instanceof Refused
          ? e.code === 'conflict'
            ? { kind: 'refused', why: { code: 'conflict' }, final: false }
            : { kind: 'refused', why: { code: 'refused', message: e.code }, final: e.code === 'not_found' }
          : { kind: 'unanswered' },
      show: (grid) => {
        if (this.entry) this.problems.push(`${this.name}: the screen was replaced while typing`)
        const next = new Set(grid.flat())
        for (const { token } of this.typed) {
          const mine = this.grid.some((r) => r.includes(token)) && !this.lost.has(token)
          if (mine && this.server.values.has(token) && !next.has(token))
            this.problems.push(`${this.name}: ${token} was saved and vanished from the screen`)
        }
        this.grid = grid.map((r) => [...r])
      },
      typing: () => this.entry !== null,
      finishTyping: () => this.finishTyping(),
      tab: () => '工作表1',
      changed: () => {},
      loadFailed: (e) => {
        throw e
      },
      after: clock.after,
    }
    this.sync = new SheetSync(port)
  }

  private async request<T>(action: string, input: Partial<Batch> & Record<string, unknown>): Promise<T> {
    const fate = this.net.lost()
    const deliver = async () => {
      const { batch: _, ...rest } = input
      const target = { projectId: this.s.project, nodeId: this.s.nodeId }
      const r = await this.s.w.invoke(this.session, action, { ...target, ...rest })
      if (action === 'sheet.apply' && r.ok) this.server.values = new Set(gridOf((await this.s.load()).workbook).flat())
      return r
    }
    if (fate === 'late') this.clock.after(this.net.delay() + 3000, deliver)
    await this.clock.wait(this.net.delay())
    if (fate === 'request' || fate === 'late') throw new NoAnswer()
    const r = await deliver()
    await this.clock.wait(this.net.delay())
    if (fate === 'answer') throw new NoAnswer()
    if (!r.ok) throw new Refused(r.error.code)
    return r.value as T
  }

  type(row: number, col: number, token: string) {
    const line = this.grid[row]
    if (!line || this.entry) return
    if (line[col]) this.replaced.add(line[col])
    line[col] = token
    this.typed.push({ token, row: line[0] ?? '' })
    this.sync.record(setCells(row, { [col]: token }))
  }

  startTyping(row: number, col: number, token: string, ms: number) {
    if (this.entry || !this.grid[row]) return
    this.entry = { row, col, token }
    this.clock.after(ms, () => this.finishTyping())
  }
  finishTyping() {
    const e = this.entry
    this.entry = null
    if (e) this.type(e.row, e.col, e.token)
  }

  insertRow(row: number, label: string) {
    if (this.entry) return
    this.grid.splice(row, 0, [label, '', '', ''])
    this.typed.push({ token: label, row: label })
    this.sync.record({
      id: 'sheet.mutation.insert-row',
      params: { subUnitId: TAB, range: rowRange(row) },
      rows: [[row, null]],
      tab: tabState,
    })
    this.sync.record(setCells(row, { 0: label }))
  }

  /** What inserting a cell above it does. */
  moveDown(row: number, col: number) {
    const v = this.grid[row]?.[col] ?? ''
    const [from, to] = [this.grid[row], this.grid[row + 1]]
    if (from) from[col] = ''
    if (to) to[col] = v
    const at = (r: number) => ({ startRow: r, endRow: r, startColumn: col, endColumn: col })
    this.sync.record({
      id: 'sheet.mutation.move-range',
      params: {
        fromRange: at(row),
        toRange: at(row + 1),
        from: { subUnitId: TAB, value: { [row]: { [col]: null } } },
        to: { subUnitId: TAB, value: { [row + 1]: { [col]: { v } } } },
      },
      cells: [
        [TAB, row, col, null],
        [TAB, row + 1, col, { v }],
      ],
    })
  }

  deleteRow(row: number) {
    if (this.entry || this.grid.length <= 4) return
    for (const v of this.grid[row] ?? []) if (v) this.replaced.add(v)
    this.grid.splice(row, 1)
    this.sync.record({
      id: 'sheet.mutation.remove-rows',
      params: { subUnitId: TAB, range: rowRange(row) },
      merges: [],
      tab: tabState,
    })
  }

  get lost(): Set<string> {
    const cells = this.sync.state?.lost.flatMap((l) => l.edit.mutations.flatMap((m) => m.cells ?? [])) ?? []
    return new Set(cells.map(([, , , c]) => String(c?.v ?? '')))
  }
}

type CellRow = { table: string; before: { cell?: string } | null; after: { cell?: string } | null }
const shownIn = (row: { cell?: string } | null) =>
  row?.cell === undefined ? '' : String((JSON.parse(row.cell) as { v?: unknown }).v ?? '')

/** `apart`: everyone keeps to a column of their own and nobody moves rows, so nothing can collide. */
async function scenario(seed: number, apart = false) {
  const next = random(seed)
  const int = (n: number) => Math.floor(next() * n)
  const s = await sheetWorld()
  const setup = async (m: WireMutation) => {
    const r = await s.apply([m], await s.basis())
    if (!r.ok) throw new Error(JSON.stringify(r.error))
  }
  await setup({
    id: 'sheet.mutation.set-worksheet-row-count',
    params: { subUnitId: TAB, rowCount: ROWS },
    merges: [],
    tab: tabState,
  })
  for (let r = 0; r < ROWS; r++) await setup(setCells(r, { 0: `列${r}` }))

  const clock = new Clock()
  let bad = next() < 0.7 ? 0.3 : 0
  const net: Network = {
    delay: () => 1 + int(next() < 0.2 ? 900 : 60),
    lost: () => (next() >= bad ? 'no' : ((['request', 'answer', 'late'] as const)[int(3)] ?? 'no')),
  }
  const server: Server = { values: new Set() }
  const people = ['小安', '小美', '小杰'].slice(0, 2 + int(2)).map((name, i) => {
    const user = i === 0 ? s.ann : s.w.user(name)
    if (i > 0) s.w.grant(user, s.project, 'use', s.ann)
    return new Screen(name, user.session, s, clock, net, server)
  })
  const quiet = bad
  bad = 0
  const opening = people.map((p) => p.sync.open())
  await clock.runUntil(3000)
  await Promise.all(opening)
  bad = quiet

  // Where each value stood when the server took it: beside the row label its author saw it beside.
  let n = 0
  for (let i = 0; i < 40; i++) {
    const who = int(people.length)
    const p = people[who]
    if (!p) continue
    const col = 1 + (apart ? who : int(COLS - 1))
    const row = int(p.grid.length)
    const token = `v${n++}`
    const what = next()
    if (what < 0.5) p.type(row, col, token)
    else if (what < 0.65) p.startTyping(row, col, token, int(1500))
    else if (what < 0.75 && !apart) p.insertRow(row, `新${token}`)
    else if (what < 0.82 && !apart) p.deleteRow(row)
    else if (what < 0.95) void p.sync.poll()
    else p.sync.nudge()
    await clock.runUntil(clock.now + int(next() < 0.3 ? 1500 : 80))
  }

  bad = 0
  for (let i = 0; i < 12; i++) {
    for (const p of people) {
      p.sync.nudge()
      void p.sync.poll()
    }
    await clock.runUntil(clock.now + 4000)
  }

  const held = gridOf((await s.load()).workbook)
  const { changes } = await s.w.ok<{ changes: { actor: { name: string }; rows: CellRow[] }[] }>(
    s.ann.session,
    'history.read_changes',
    { projectId: s.project, limit: 200 },
  )
  const writes = changes.flatMap((c) =>
    c.rows
      .filter((r) => r.table === '_aina_sheet_cells')
      .map((r) => ({ by: c.actor.name, before: shownIn(r.before), after: shownIn(r.after) })),
  )
  const problems: string[] = []
  for (const p of people) {
    problems.push(...p.problems)
    if (apart && p.lost.size) problems.push(`${p.name} lost ${[...p.lost]} though nobody touched them`)
    if (p.sync.unsaved) problems.push(`${p.name} still has unsaved edits`)
    if (JSON.stringify(p.grid) !== JSON.stringify(held))
      problems.push(`${p.name} shows ${JSON.stringify(p.grid)}, the server has ${JSON.stringify(held)}`)
    const saved = new Set(writes.filter((w) => w.by === p.name).map((w) => w.after))
    for (const { token, row } of p.typed) {
      // Typed over by the same person within one batch, the first value never reaches the log.
      if (!saved.has(token) && !p.lost.has(token) && !p.replaced.has(token))
        problems.push(`${p.name}: ${token} disappeared without a word`)
      if (saved.has(token) && p.lost.has(token)) problems.push(`${p.name}: told ${token} was lost, but it was saved`)
      const at = held.find((line) => line.includes(token))
      if (at && at[0] !== row) problems.push(`${p.name}: ${token} was typed beside ${row} and is beside ${at[0]}`)
    }
  }
  for (const w of writes) {
    const author = people.find((p) => p.name === w.by)
    if (author && w.before && !author.replaced.has(w.before))
      problems.push(`${w.by} replaced ${w.before} with ${w.after || 'nothing'} without having seen it`)
  }
  s.w.close()
  cleanupTempDirs()
  return {
    problems,
    saved: writes.length,
    lost: people.reduce((total, p) => total + p.lost.size, 0),
  }
}

// Every write waits for the disk, as it does for real, so the runs are shared out: a busy disk slows all of
// them, and one test holding them all would run out of time without anything being wrong.
const SEEDS = Number(process.env.SYNC_SEEDS ?? 80)
const PARTS = 4
const PER_PART = Math.ceil(SEEDS / PARTS)
test.each(Array.from({ length: PARTS }, (_, i) => i + 1))(
  'whatever the timing, every screen ends like the server and no edit disappears without a word (part %i)',
  async (part) => {
    let saved = 0
    let lost = 0
    for (let seed = (part - 1) * PER_PART + 1; seed <= part * PER_PART; seed++) {
      const r = await scenario(seed)
      expect(r.problems, `seed ${seed}`).toEqual([])
      expect((await scenario(seed, true)).problems, `seed ${seed}, apart`).toEqual([])
      saved += r.saved
      lost += r.lost
    }
    // Both ends are reached: most edits land, and some do collide.
    expect(saved).toBeGreaterThan(PER_PART * 10)
    expect(lost).toBeGreaterThan(PER_PART)
  },
  60_000,
)

/** One screen on a sheet of its own, on a network that answers at once unless told otherwise. */
async function alone() {
  const s = await sheetWorld()
  const clock = new Clock()
  const net: Network & { fate: ReturnType<Network['lost']> } = { fate: 'no', delay: () => 5, lost: () => net.fate }
  const p = new Screen('小安', s.ann.session, s, clock, net, { values: new Set() })
  const opening = p.sync.open()
  await clock.runUntil(100)
  await opening
  const others = async (...mutations: WireMutation[]) => {
    const r = await s.apply(mutations, await s.basis())
    if (!r.ok) throw new Error(JSON.stringify(r.error))
  }
  const run = (ms: number) => clock.runUntil(clock.now + ms)
  const server = async () => gridOf((await s.load()).workbook)
  return { s, p, net, others, run, server }
}

test('of several edits sent together, only the one that collides is lost', async () => {
  const { s, p, net, others, run, server } = await alone()
  await others(setCells(1, { 1: '別人的' }))
  net.fate = 'request'
  p.type(5, 1, '先送')
  await run(100)
  p.type(0, 1, '甲')
  await run(100)
  p.type(1, 1, '撞到')
  await run(100)
  p.type(2, 1, '乙')
  await run(100)
  expect(p.sync.status).toBe('offline')
  net.fate = 'no'
  await run(20_000)
  expect(p.sync.status).toBe('saved')
  expect(p.sync.state?.lost.map((l) => l.why.code)).toEqual(['conflict'])
  expect(p.lost).toEqual(new Set(['撞到']))
  expect((await server()).slice(0, 3).map((r) => r[1])).toEqual(['甲', '別人的', '乙'])
  expect(p.grid.slice(0, 3)).toEqual((await server()).slice(0, 3))
  s.w.close()
})

test('edits made after a refused insert are shown as lost, not written to other rows', async () => {
  const { s, p, others, run, server } = await alone()
  await others(setCells(3, { 0: '大阪' }), setCells(4, { 0: '京都' }))
  void p.sync.poll()
  await run(100)
  await others({
    id: 'sheet.mutation.insert-row',
    params: { subUnitId: TAB, range: rowRange(0) },
    rows: [[0, null]],
    tab: tabState,
  })
  p.insertRow(2, '新的')
  await run(62)
  p.type(5, 1, '京都的備註')
  await run(5000)
  expect((await server()).flat()).not.toContain('京都的備註')
  expect(p.sync.state?.lost.map((l) => l.why.code)).toEqual(['conflict', 'moved'])
  expect(p.grid).toEqual(await server())
  s.w.close()
})

test('an edit made on cells that a refused move had shifted is shown as lost, not written over their content', async () => {
  const { s, p, others, run, server } = await alone()
  await others(setCells(5, { 1: '原本在這' }))
  void p.sync.poll()
  await run(3000)
  await others(setCells(6, { 1: '別人的' }))
  // The cell moves one down on this screen, and the person fills the gap.
  p.moveDown(5, 1)
  await run(62)
  p.type(5, 1, '填空格')
  await run(5000)
  expect(p.sync.state?.lost.map((l) => l.why.code)).toEqual(['conflict', 'moved'])
  expect((await server())[5]?.[1]).toBe('原本在這')
  expect(p.grid).toEqual(await server())
  s.w.close()
})

test('leaving sends what was typed last, even while nobody answers yet', async () => {
  const { s, p, net, run, server } = await alone()
  net.fate = 'request'
  p.type(0, 1, '最後一筆')
  p.sync.close()
  let done = false
  void p.sync.drained().then(() => {
    done = true
  })
  await run(500)
  expect(done).toBe(false)
  net.fate = 'no'
  await run(5000)
  expect(done).toBe(true)
  expect((await server())[0]?.[1]).toBe('最後一筆')
  s.w.close()
})

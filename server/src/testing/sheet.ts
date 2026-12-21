import type { FUniver } from '@univerjs/core/facade'
import type { FWorkbook } from '@univerjs/sheets/facade'
import type { Session } from '../core/actor'
import type { ProjectId } from '../core/ids'
import { splitCell, stableJson } from '../kinds/sheet/cell'
import { type Engine, openEngine } from '../kinds/sheet/engine'
import type { WorkbookJson } from '../kinds/sheet/snapshot'
import { a1, type CellJson, normalizeCell, type WireMutation } from '../kinds/sheet/wire'
import { createWorld } from './world'

type Loaded = { basis: number; version: number; workbook: WorkbookJson }
type Snap = ReturnType<FWorkbook['save']>

/** A project with one sheet node, and helpers that drive it the way the browser does. */
export async function sheetWorld() {
  const w = createWorld()
  const ann = w.user('小安')
  const project = await w.createProject(ann)
  const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })).basis
  const nodeId = (
    await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
      projectId: project,
      basis: await basis(),
      parentId: null,
      kind: 'sheet',
      title: '旅行計畫',
    })
  ).id
  const load = (session: Session = ann.session) => w.ok<Loaded>(session, 'sheet.load', { projectId: project, nodeId })
  const apply = (mutations: WireMutation[], b: number, session: Session = ann.session) =>
    w.invoke(session, 'sheet.apply', { projectId: project, nodeId, basis: b, mutations })

  return {
    w,
    ann,
    project: project as ProjectId,
    nodeId,
    basis,
    load,
    apply,
    /** Opens a headless Univer on what the server has now. The caller disposes it. */
    async open(session: Session = ann.session) {
      const loaded = await load(session)
      return { engine: openEngine(loaded.workbook), basis: loaded.basis }
    },
    /**
     * Runs `act` on Univer loaded from the server, sends the captured mutations, and returns Univer's
     * own state after the act together with what the server now rebuilds. The two must be equal.
     */
    async step(act: (book: FWorkbook, api: FUniver) => unknown, session: Session = ann.session) {
      const { engine, basis: b } = await this.open(session)
      try {
        const mutations = await engine.record(() => act(engine.book, engine.api))
        const outcome = mutations.length ? await apply(mutations, b, session) : null
        const expected = engine.book.save()
        return { mutations, outcome, expected, engine }
      } finally {
        engine.dispose()
      }
    },
    async rebuilt(): Promise<Snap> {
      const { engine } = await this.open()
      try {
        return engine.book.save()
      } finally {
        engine.dispose()
      }
    },
  }
}

export type SheetWorld = Awaited<ReturnType<typeof sheetWorld>>

const rangeA1 = (g: { startRow: number; startColumn: number; endRow: number; endColumn: number }) =>
  `${a1(g.startRow, g.startColumn)}:${a1(g.endRow, g.endColumn)}`

const cleanDims = (d: object | undefined) =>
  Object.fromEntries(
    Object.entries(d ?? {}).flatMap(([k, v]) => {
      const x = Object.fromEntries(
        Object.entries((v ?? {}) as Record<string, unknown>).filter(
          ([kk, vv]) => vv !== null && vv !== undefined && !(kk === 'hd' && vv === 0),
        ),
      )
      return Object.keys(x).length ? [[k, stableJson(x)]] : []
    }),
  )

const resource = (snap: Snap, name: string): Record<string, unknown> => {
  const data = snap.resources?.find((r) => r.name === name)?.data
  return data ? (JSON.parse(data) as Record<string, unknown>) : {}
}

/**
 * Flattens a workbook to comparable strings: each cell's tracked content (value, formula, resolved
 * style; computed values left out unless asked), merges, size, freeze, sizes, notes and validations.
 */
export function normalize(snap: Snap, opts: { values?: boolean } = {}): Record<string, string> {
  const out: Record<string, string> = {}
  const notes = resource(snap, 'SHEET_NOTE_PLUGIN') as Record<string, Record<string, Record<string, { note?: string }>>>
  const rules = resource(snap, 'SHEET_DATA_VALIDATION_PLUGIN') as Record<string, Record<string, unknown>[]>
  const styles = (snap.styles ?? {}) as Record<string, unknown>
  for (const id of snap.sheetOrder) {
    const ws = snap.sheets[id]
    if (!ws) continue
    const tag = `${ws.name}(${id})`
    for (const [r, row] of Object.entries(ws.cellData ?? {})) {
      for (const [c, raw] of Object.entries(row ?? {})) {
        const cellRaw = (raw ?? {}) as { s?: unknown }
        const withStyle = { ...cellRaw, s: typeof cellRaw.s === 'string' ? styles[cellRaw.s] : cellRaw.s }
        const cell = normalizeCell(withStyle)
        if (!cell) continue
        const { tracked, calc } = splitCell(cell)
        const shown: CellJson | null = opts.values ? (tracked || calc ? { ...tracked, ...calc } : null) : tracked
        if (shown) out[`${tag}!${a1(Number(r), Number(c))}`] = stableJson(shown)
      }
    }
    out[`${tag}#merges`] = (ws.mergeData ?? []).map(rangeA1).sort().join(' ')
    out[`${tag}#size`] = `${ws.rowCount}x${ws.columnCount}`
    out[`${tag}#freeze`] = stableJson(ws.freeze ?? {})
    out[`${tag}#rows`] = stableJson(cleanDims(ws.rowData))
    out[`${tag}#cols`] = stableJson(cleanDims(ws.columnData))
    out[`${tag}#settings`] = stableJson({
      tab: ws.tabColor ?? null,
      hidden: ws.hidden ?? 0,
      grid: ws.showGridlines ?? 1,
    })
    const ns: string[] = []
    for (const [r, cols] of Object.entries(notes[id] ?? {})) {
      for (const [c, n] of Object.entries(cols)) ns.push(`${a1(Number(r), Number(c))}=${n.note ?? ''}`)
    }
    out[`${tag}#notes`] = ns.sort().join(' ')
    out[`${tag}#dv`] = (rules[id] ?? [])
      .map(
        (d) =>
          `${d.type}:${d.formula1 ?? ''}@${((d.ranges ?? []) as Parameters<typeof rangeA1>[0][]).map(rangeA1).join(',')}`,
      )
      .sort()
      .join(' ')
  }
  return out
}

export function diff(expected: Record<string, string>, actual: Record<string, string>): string[] {
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)])
  const bad: string[] = []
  for (const k of keys)
    if (expected[k] !== actual[k]) bad.push(`${k}: want ${expected[k] ?? '∅'} got ${actual[k] ?? '∅'}`)
  return bad.sort()
}

const bold = { bl: 1 }
const block = (bg: string) => ({ bg: { rgb: bg }, ht: 2, vt: 2, tb: 3 })

/**
 * The spec's trip itinerary (the sheet-model experiment's fixture), built by acting on Univer the
 * way a person would, so building it also goes through sheet.apply.
 */
export async function buildTrip(s: SheetWorld) {
  const check = async (label: string, act: Parameters<SheetWorld['step']>[0]) => {
    const r = await s.step(act)
    if (r.outcome && !r.outcome.ok) throw new Error(`${label}: ${JSON.stringify(r.outcome)}`)
  }
  await check('plan', (book) => {
    const ws = book.getActiveSheet()
    ws.setName('行程')
    const head: (string | number | object)[] = [
      '時間',
      ...Array.from({ length: 10 }, (_, i) => ({ v: 46395 + i, t: 2, s: { ...bold, n: { pattern: 'm/d' } } })),
    ]
    ws.getRange(0, 0, 1, 11).setValues([head.map((v) => (typeof v === 'object' ? v : { v, s: bold }))] as never)
    ws.getRange(1, 0, 18, 1).setValues(Array.from({ length: 18 }, (_, i) => [`${String(i + 6).padStart(2, '0')}:00`]))
    ws.getRange('B4').setValues([[{ v: 'BR198 TPE→NRT 08:50', s: block('#CFE2F3') }]] as never)
    ws.getRange('K10').setValues([[{ v: 'BR197 NRT→TPE 14:20', s: block('#CFE2F3') }]] as never)
    ws.getRange('A20:A22').setValues([['住宿'], ['交通'], ['花費']])
    ws.getRange('B20').setValues([[{ v: '新宿 Hotel Gracery', s: block('#FFF2CC') }]] as never)
    ws.getRange('F20').setValues([[{ v: '京都 町家', s: block('#FFF2CC') }]] as never)
    ws.getRange('C21').setValues([[{ v: 'JR Pass 7 日券', s: block('#D9EAD3') }]] as never)
    ws.getRange('C10').setValue('淺草寺')
    ws.getRange('D12').setValue('築地')
    ws.getRange('L5').setValue('=C10')
    ws.getRange('L6').setValue('=B4&"!"')
  })
  await check('merges', (book) => {
    const ws = book.getActiveSheet()
    ws.getRange('B4:B8').merge()
    ws.getRange('K10:K14').merge()
    ws.getRange('B20:E20').merge()
    ws.getRange('F20:I20').merge()
    ws.getRange('C21:I21').merge()
  })
  await check('freeze and sizes', (book) => {
    const ws = book.getActiveSheet()
    ws.setFreeze({ xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 })
    ws.setRowHeight(0, 30)
    ws.setColumnWidth(0, 56)
    ws.setColumnWidths(1, 10, 131)
  })
  await check('list tab', (book) => {
    const ls = book.insertSheet('清單')
    const items: [string, number, string, number][] = [
      ['機票', 1, '交通', 18000],
      ['JR Pass', 1, '交通', 15000],
      ['新宿住宿', 0, '住宿', 24000],
      ['京都住宿', 0, '住宿', 21000],
      ['一蘭', 0, '餐飲', 1200],
      ['淺草寺', 1, '門票', 0],
      ['大阪住宿', 0, '住宿', 9000],
    ]
    ls.getRange(0, 0, 1, 4).setValues([
      ['項目', '完成', '類別', '金額'].map((v) => ({
        v,
        s: { ...bold, bg: { rgb: '#434343' }, cl: { rgb: '#FFFFFF' } },
      })),
    ] as never)
    ls.getRange(1, 0, 7, 4).setValues(items)
    ls.getRange('D9').setValue('=SUM(D2:D8)')
    ls.getRange('B9').setValue('=COUNTIF(B2:B8,1)')
    ls.getRange('D10').setValue('=D9*2')
    ls.setFrozenRows(1)
  })
  await check('cross-tab formulas', (book) => {
    const ws = book.getSheetByName('行程')
    ws?.getRange('B22:K22').setValues([
      Array.from({ length: 10 }, (_, i) => `=SUMIF(清單!$C$2:$C$8,"住宿",清單!$D$2:$D$8)+${i}`),
    ])
  })
  await check('notes and validations', (book, api) => {
    book
      .getSheetByName('行程')
      ?.getRange('C10')
      .createOrUpdateNote({ note: '早上人少，七點前到', width: 160, height: 60 })
    const ls = book.getSheetByName('清單')
    ls?.getRange('A7').createOrUpdateNote({ note: '免費', width: 120, height: 40 })
    ls?.getRange('B2:B8').setDataValidation(api.newDataValidation().requireCheckbox().build())
    ls?.getRange('C2:C8').setDataValidation(
      api.newDataValidation().requireValueInList(['交通', '住宿', '餐飲', '門票']).build(),
    )
  })
}

export type { Engine }

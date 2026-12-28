/**
 * The real SheetEditor on the real Univer model, commands and events (without a screen), talking to the
 * real server actions through a network the test controls.
 */
import { afterAll, beforeAll, beforeEach, expect, mock, test } from 'bun:test'
import type { Session } from '../../../../../server/src/core/actor'
import { headlessUniver } from '../../../../../server/src/testing/headless-ui'
import { type SheetWorld, sheetWorld } from '../../../../../server/src/testing/sheet'
import { cleanupTempDirs } from '../../../../../server/src/testing/tmp'
import type { NodeId } from '../../../domain'
import type { SheetEditor } from './editor'

type Headless = ReturnType<typeof headlessUniver>
type Book = { sheets: Record<string, { cellData: Record<string, Record<string, { v?: unknown }>> }> }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const toasts: string[] = []
/** What createUniver made, newest last. */
const univers: Headless[] = []

for (const css of ['core', 'data-validation', 'note'])
  mock.module(`@univerjs/preset-sheets-${css}/lib/index.css`, () => ({}))
for (const p of ['core', 'data-validation', 'note'])
  mock.module(`@univerjs/preset-sheets-${p}/locales/zh-TW`, () => ({ default: {} }))
mock.module('./csp-styles', () => ({}))
mock.module('./digits', () => ({}))
mock.module('./paste', () => ({ pasteOverride: [] }))
mock.module('./theme', () => ({ theme: {} }))
mock.module('@univerjs/preset-sheets-core', () => ({
  CalculationMode: {},
  UniverSheetsCorePreset: () => ({ plugins: [] }),
  UniverMobileUIPlugin: 1,
  UniverSheetsMobileUIPlugin: 1,
  UniverSheetsUIPlugin: 1,
  UniverUIPlugin: 1,
  WorkbookCopyPermission: class {},
  WorkbookViewPermission: class {},
}))
mock.module('@univerjs/preset-sheets-data-validation', () => ({ UniverSheetsDataValidationPreset: () => ({}) }))
mock.module('@univerjs/preset-sheets-note', () => ({ UniverSheetsNotePreset: () => ({}) }))
mock.module('@univerjs/presets', () => ({
  createUniver: () => {
    const u = headlessUniver()
    univers.push(u)
    return u
  },
  AuthzIoLocalService: class {},
  DOCS_NORMAL_EDITOR_UNIT_ID_KEY: 'x',
  IAuthzIoService: 1,
  IResourceManagerService: 1,
  LocaleType: {},
  mergeLocales: () => ({}),
  UserManagerService: 1,
}))
mock.module('@ui-sdk/react/toast', () => ({ toast: (title: string) => toasts.push(title) }))

let reloads = 0
/** At the sheet's own address: from '/', a new account would be taken to its sample project. */
const page = Object.assign(new EventTarget(), {
  location: { pathname: '/p/prj_x/n/nd_x', reload: () => void reloads++ },
})
const doc = Object.assign(new EventTarget(), {
  visibilityState: 'visible',
  documentElement: { lang: 'zh-TW' },
  getElementById: () => null,
  activeElement: null,
})
const globals = {
  window: page,
  document: doc,
  location: page.location,
  history: { state: null },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  HTMLCanvasElement: class {},
  fetch: (path: string, init: { body: string }) => network.fetch(path.replace('/api/actions/', ''), init.body),
}
const before = new Map<string, PropertyDescriptor | undefined>()

/** Every request goes through here. */
const network = {
  s: null as SheetWorld | null,
  /** Whom the login cookie belongs to. */
  as: null as Session | null,
  down: false,
  slow: {} as Record<string, number>,
  async fetch(action: string, body: string): Promise<Response> {
    await sleep(this.slow[action] ?? 0)
    if (this.down) throw new TypeError('Failed to fetch')
    const { s, as } = this
    if (!s || !as) return Response.json({ ok: false, error: { code: 'unauthenticated', message: 'no login' } })
    const r = await s.w.http(as, action, JSON.parse(body))
    await sleep(this.slow[action] ?? 0)
    return new Response(r.body, { status: r.status })
  },
}

let mods: {
  Editor: typeof SheetEditor
  workspace: typeof import('../../../state/workspace').workspace
  unsaved: typeof import('./unsaved')
}

beforeAll(async () => {
  for (const [k, value] of Object.entries(globals)) {
    before.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  }
  const { SheetEditor: Editor } = await import('./editor')
  await (await import('./words')).sheetWords.bring()
  const { workspace } = await import('../../../state/workspace')
  mods = { Editor, workspace, unsaved: await import('./unsaved') }
})

afterAll(() => {
  for (const [k, d] of before) {
    if (d) Object.defineProperty(globalThis, k, d)
    else Reflect.deleteProperty(globalThis, k)
  }
  cleanupTempDirs()
})

beforeEach(async () => {
  toasts.length = 0
  const s = await sheetWorld()
  Object.assign(network, { s, as: s.ann.session, down: false, slow: {} })
  await mods.workspace.boot()
})

/** The page opens the sheet: the editor, what it shows, and what it told the page. */
async function open(s: SheetWorld, readOnly = false) {
  const saving: string[] = []
  const editor = new mods.Editor({
    container: Object.assign(new EventTarget(), { contains: () => false }) as never,
    projectId: s.project,
    nodeId: s.nodeId as NodeId,
    at: null,
    readOnly,
    mobile: true,
    onStatus() {},
    onSaving: (x) => saving.push(x),
  })
  const univer = univers.at(-1)
  if (!univer) throw new Error('no Univer')
  await editor.start()
  const sheet = () => {
    const ws = editor.api.getActiveWorkbook()?.getActiveSheet()
    if (!ws) throw new Error('no sheet')
    return ws
  }
  return {
    editor,
    saving,
    type: univer.type,
    sheet,
    set: (cell: string, v: string) => void sheet().getRange(cell).setValue(v),
    shown: (cell: string) => sheet().getRange(cell).getValue() ?? null,
    /** The page asks at once instead of at the next two seconds. */
    look: () => void doc.dispatchEvent(new Event('visibilitychange')),
    async settled() {
      for (let i = 0; i < 400 && !editor.settled; i++) await sleep(10)
      expect(editor.settled).toBe(true)
    },
  }
}

const current = () => {
  if (!network.s) throw new Error('no world')
  return network.s
}
const valueAt = (workbook: unknown, row: number, col: number) =>
  (workbook as Book).sheets.sheet1?.cellData[row]?.[col]?.v ?? null
const held = async (row: number, col: number) => valueAt((await current().load()).workbook, row, col)
const other = (cell: string, v: string) => current().step((b) => b.getActiveSheet().getRange(cell).setValue(v))
const losses = () => {
  const s = current()
  return mods.unsaved
    .lossesOf(mods.unsaved.placeOf(s.nodeId as NodeId))
    .flatMap((l) => mods.unsaved.describeEdit(l.edit).map((x) => [l.why.code, x.where, x.what]))
}

test('an edit made while a reload is on its way does not overwrite what the reload brings', async () => {
  const s = current()
  await other('B2', '原本')
  const p = await open(s)
  await other('B2', '小美剛寫的長文')
  network.slow = { 'sheet.load': 40 }
  p.look()
  await sleep(50)
  p.set('B2', '我看著原本改的')
  await sleep(100)
  await p.settled()
  expect(await held(1, 1)).toBe('小美剛寫的長文')
  expect(p.shown('B2')).toBe('小美剛寫的長文')
  expect(losses()).toEqual([['conflict', '工作表1!B2', '我看著原本改的']])
  p.editor.dispose()
})

test('an edit made while rows are moving elsewhere stays with its row or is shown as lost', async () => {
  const s = current()
  await other('A5', '京都')
  const p = await open(s)
  await s.step((b) => b.getActiveSheet().insertRowBefore(0))
  network.slow = { 'sheet.load': 40 }
  p.look()
  await sleep(50)
  p.set('B5', '京都的備註')
  await sleep(100)
  await p.settled()
  expect(p.shown('A6')).toBe('京都')
  expect(await held(4, 1)).toBe(null)
  const saved = await held(5, 1)
  expect(saved === '京都的備註' || losses().length === 1).toBe(true)
  p.editor.dispose()
})

test('a lost connection keeps every edit, says so, refuses to move rows, and sends it all later', async () => {
  const s = current()
  await other('A5', '第五列')
  const p = await open(s)
  network.down = true
  p.sheet().insertRowBefore(0)
  await sleep(120)
  expect(p.saving.at(-1)).toBe('waiting')
  p.set('B6', '第五列的備註')
  try {
    p.sheet().insertRowBefore(0)
  } catch {
    // Univer throws when a command is cancelled.
  }
  expect(toasts).toHaveLength(1)
  expect(p.shown('A6')).toBe('第五列')
  network.down = false
  page.dispatchEvent(new Event('online'))
  await p.settled()
  expect([await held(5, 0), await held(5, 1)]).toEqual(['第五列', '第五列的備註'])
  expect(p.saving.at(-1)).toBe('saved')
  expect(losses()).toEqual([])
  p.editor.dispose()
})

test('leaving sends what was typed last, even without Enter, and the next screen waits for it', async () => {
  const s = current()
  const p = await open(s)
  network.slow = { 'sheet.apply': 60 }
  p.set('A1', '第一格')
  p.type(1, 0, '還沒按 Enter')
  p.editor.dispose()
  const again = await open(s)
  expect([again.shown('A1'), again.shown('A2')]).toEqual(['第一格', '還沒按 Enter'])
  again.editor.dispose()
})

test('what was read before the sheet opened shows at once, and what changed since follows without being overwritten', async () => {
  const s = current()
  const { ahead } = await import('./ahead')
  await other('B2', '原本')
  ahead(s.project, s.nodeId as NodeId)
  await sleep(30)
  await other('B2', '小美剛寫的')
  network.slow = { 'sheet.version': 20 }
  const p = await open(s)
  expect(p.shown('B2')).toBe('原本')
  p.set('B2', '我看著原本改的')
  await p.settled()
  for (let i = 0; i < 100 && p.shown('B2') !== '小美剛寫的'; i++) await sleep(10)
  expect([p.shown('B2'), await held(1, 1)]).toEqual(['小美剛寫的', '小美剛寫的'])
  expect(losses()).toEqual([['conflict', '工作表1!B2', '我看著原本改的']])

  // Not while it is open here: what is still on its way would be missing from what was read.
  ahead(s.project, s.nodeId as NodeId)
  p.set('C3', '最後一筆')
  p.editor.dispose()
  const again = await open(s)
  expect(again.shown('C3')).toBe('最後一筆')
  again.editor.dispose()
})

test('the page asks before closing while an edit is not saved, and only then', async () => {
  const p = await open(current())
  const asks = () => !page.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  expect(asks()).toBe(false)
  network.down = true
  p.type(0, 0, '還在打')
  expect(asks()).toBe(true)
  p.editor.dispose()
  expect(asks()).toBe(true)
  network.down = false
  expect(asks()).toBe(true)
  await sleep(100)
  expect(asks()).toBe(false)
  expect(await held(0, 0)).toBe('還在打')
})

test('editing the same cell twice after someone wrote elsewhere saves both edits without a word', async () => {
  const p = await open(current())
  await other('I9', '別人')
  network.slow = { 'sheet.apply': 60 }
  p.set('A1', '一')
  await sleep(80)
  p.set('A1', '一二')
  await sleep(100)
  await p.settled()
  expect(await held(0, 0)).toBe('一二')
  expect([p.shown('A1'), p.shown('I9')]).toEqual(['一二', '別人'])
  expect(losses()).toEqual([])
  expect(toasts).toEqual([])
  p.editor.dispose()
})

test('edits waiting when the login ends are never written under the name of the next person', async () => {
  const s = current()
  const mei = s.w.user('小美')
  s.w.grant(mei, s.project, 'use', s.ann)
  const p = await open(s)
  network.as = null
  p.set('A1', '小安寫的')
  await sleep(100)
  p.editor.dispose()
  reloads = 0
  network.as = mei.session
  await mods.workspace.boot()
  // She gets a fresh page, and until it loads this one sends nothing.
  expect(reloads).toBe(1)
  await sleep(1300)
  expect(await held(0, 0)).toBe(null)

  network.as = s.ann.session
  await mods.workspace.boot()
  const mine = await open(s)
  expect(mine.shown('A1')).toBe('小安寫的')
  mine.editor.dispose()
})

test('a sheet that can only be looked at sends nothing, whatever Univer lets through, and holds up nothing', async () => {
  const p = await open(current(), true)
  p.set('A1', '改了')
  p.editor.dispose()
  const asks = !page.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  await sleep(200)
  expect(asks).toBe(false)
  expect(await held(0, 0)).toBe(null)
  expect(losses()).toEqual([])
})

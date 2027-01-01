/**
 * The library's held list and its writes, against the real server actions through a network the test
 * controls. 小安 is the one with the page open; Bob writes from somewhere else.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from 'bun:test'
import { filesClient } from '../../../server/src/testing/files'
import { cleanupTempDirs } from '../../../server/src/testing/tmp'
import { createWorld, type TestUser, type World } from '../../../server/src/testing/world'
import type { ProjectId } from '../domain'
import type { FileInfo } from './files'

type Said = {
  title: string
  description?: string
  duration?: number
  action?: { label: string; onAction: () => void }
}
const toasts: Said[] = []
// The mock outlives this file, and the files after it need the rest of the module.
const realToast = { ...(await import('@ui-sdk/react/toast')) }
mock.module('@ui-sdk/react/toast', () => ({
  ...realToast,
  toast: (title: string, options: Omit<Said, 'title'> = {}) => toasts.push({ title, ...options }),
}))

const page = Object.assign(new EventTarget(), { location: { pathname: '/', search: '', reload() {} } })
const globals = {
  window: page,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { lang: 'zh-TW' } }),
  location: page.location,
  history: { state: null },
  fetch: (path: string, init: RequestInit) => network.fetch(path.replace('/api/actions/', ''), init),
}
const before = new Map<string, PropertyDescriptor | undefined>()

const network = {
  w: null as World | null,
  as: null as TestUser | null,
  down: false,
  /** Actions whose requests are never answered. */
  silent: new Set<string>(),
  /** Runs once the request has left the page and before the server sees it. */
  onTheWay: new Map<string, () => Promise<unknown>>(),
  asked: [] as string[],
  waiting: 0,
  async fetch(action: string, init: RequestInit): Promise<Response> {
    this.asked.push(action)
    if (this.silent.has(action)) return this.answer(action, init)
    this.waiting++
    return this.answer(action, init).finally(() => this.waiting--)
  },
  async answer(action: string, init: RequestInit): Promise<Response> {
    if (this.down) throw new TypeError('Failed to fetch')
    if (this.silent.has(action)) {
      return new Promise((_, no) => init.signal?.addEventListener('abort', () => no(init.signal?.reason)))
    }
    await this.onTheWay.get(action)?.()
    if (!this.w || !this.as) throw new Error('no server')
    const r = await this.w.http(this.as.session, action, JSON.parse(String(init.body)))
    return new Response(r.body, { status: r.status })
  },
}

let state: typeof import('./files')
let projectId: ProjectId
let ann: ReturnType<typeof filesClient>
let bob: ReturnType<typeof filesClient>

beforeAll(async () => {
  for (const [k, value] of Object.entries(globals)) {
    before.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  }
  state = await import('./files')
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
  const w = createWorld()
  const [a, b] = [w.user('小安'), w.user('Bob')]
  Object.assign(network, { w, as: a, down: false, silent: new Set(), onTheWay: new Map(), asked: [] })
  projectId = await w.createProject(a)
  w.grant(b, projectId, 'develop', a)
  ann = filesClient(w, a, projectId)
  bob = filesClient(w, b, projectId)
})

/** What a test sent must not answer into the next one. */
afterEach(() => quiet())

const look = () => state.refreshLibrary(projectId)
const shown = (): readonly FileInfo[] => {
  const l = state.heldLibrary(projectId)
  if (l.status !== 'ready') throw new Error(`the library is ${l.status}`)
  return l.files
}
const names = () => shown().map((f) => (f.folder ? `${f.folder}/${f.name}` : f.name))
const saved = async () => (await ann.list()).files.map((f) => (f.folder ? `${f.folder}/${f.name}` : f.name)).sort()
const fileCalled = (name: string) => {
  const f = shown().find((x) => x.name === name)
  if (!f) throw new Error(`no ${name}`)
  return f
}
async function until(what: () => boolean) {
  for (let i = 0; i < 800 && !what(); i++) await new Promise((r) => setTimeout(r, 5))
  expect(what()).toBe(true)
}
/** Until everything sent so far has been answered. */
async function quiet() {
  for (let last = -1; last !== network.asked.length || network.waiting > 0; ) {
    last = network.asked.length
    await new Promise((r) => setTimeout(r, 60))
  }
}
/** An upload of this tab. What it returns tells the list, as uploads.ts does when the answer arrives. */
async function uploadHere(name: string, body: string, folder = '') {
  const { uploadId } = await ann.start(name, body.length, folder)
  const r = await ann.send(uploadId, 0, body)
  const { value, change } = r.body as { value?: FileInfo; change?: { rev: number } }
  if (!value) throw new Error(JSON.stringify(r))
  return () => state.noteUploaded(projectId, value, change?.rev ?? null)
}
const ignore = () => undefined

test('a name someone else changed while the box was open is not written over, and what was typed can be used again', async () => {
  const f = await ann.upload('合約.txt', 'x')
  await look()
  const edit = state.beginEdit(projectId)
  await bob.write('files.rename', { fileId: f.id, name: 'bob.txt' })
  await look()
  const again: string[] = []
  state.library.rename(edit, fileCalled('bob.txt'), 'ann.txt', (name) => again.push(name))
  expect(names()).toEqual(['ann.txt'])
  await until(() => toasts.length > 0)
  expect(await saved()).toEqual(['bob.txt'])
  expect(names()).toEqual(['bob.txt'])
  const [said] = toasts
  expect(said?.description).toContain('Bob')
  expect(said?.description).toContain('ann.txt')
  expect(said?.duration).toBe(Number.POSITIVE_INFINITY)
  said?.action?.onAction()
  expect(again).toEqual(['ann.txt'])
})

test('a move begun before someone else moved the file is turned down', async () => {
  const f = await ann.upload('a.txt', 'x')
  await look()
  const edit = state.beginEdit(projectId)
  const seen = fileCalled('a.txt')
  await bob.write('files.move', { fileIds: [f.id], folder: '帳單' })
  await look()
  expect(await state.library.move(edit, [seen], [], '合約')).toBe(false)
  expect(await saved()).toEqual(['帳單/a.txt'])
  expect(names()).toEqual(['帳單/a.txt'])
  await until(() => toasts.length > 0)
  expect(toasts[0]?.description).toContain('Bob')
})

test('changes one after another do not conflict with each other, even when others write elsewhere in between', async () => {
  const f = await ann.upload('a.txt', 'x')
  const other = await ann.upload('b.txt', 'x')
  await look()
  const edit = () => state.beginEdit(projectId)
  let turn = 0
  network.onTheWay.set('files.rename', async () => {
    if (++turn === 2) await bob.write('files.tag', { fileIds: [other.id], add: ['bob'] })
  })
  state.library.rename(edit(), fileCalled('a.txt'), '1.txt', ignore)
  state.library.rename(edit(), fileCalled('1.txt'), '2.txt', ignore)
  state.library.rename(edit(), fileCalled('2.txt'), '3.txt', ignore)
  state.library.tag(edit(), [fileCalled('3.txt')], { add: ['已簽'] })
  expect(names()).toContain('3.txt')
  await until(() => network.asked.includes('files.tag'))
  await quiet()
  expect(toasts).toEqual([])
  expect((await ann.list()).files.find((x) => x.id === f.id)).toMatchObject({ name: '3.txt', tags: ['已簽'] })
})

test('someone else writing to the file between two of my changes to it is a conflict for the second', async () => {
  const f = await ann.upload('a.txt', 'x')
  await look()
  let turn = 0
  network.onTheWay.set('files.rename', async () => {
    if (++turn === 2) await bob.write('files.rename', { fileId: f.id, name: 'bob.txt' })
  })
  state.library.rename(state.beginEdit(projectId), fileCalled('a.txt'), '1.txt', ignore)
  state.library.rename(state.beginEdit(projectId), fileCalled('1.txt'), '2.txt', ignore)
  await until(() => toasts.length > 0)
  expect(await saved()).toEqual(['bob.txt'])
})

test('a failed write puts the old values back at once, before anything is read again', async () => {
  await ann.upload('a.txt', 'x')
  await ann.upload('b.txt', 'x', '收據')
  await look()
  const was = shown()
  network.down = true
  const edit = state.beginEdit(projectId)
  const one = [fileCalled('a.txt')]
  const tries: (() => unknown)[] = [
    () => state.library.rename(edit, fileCalled('a.txt'), 'x.txt', ignore),
    () => state.library.remove(edit, one),
    () => state.library.move(edit, one, [], '合約'),
    () => state.library.moveFolder(edit, '收據', '單據'),
    () => state.library.tag(edit, one, { add: ['t'] }),
  ]
  for (const attempt of tries) {
    toasts.length = 0
    void attempt()
    expect(shown()).not.toEqual(was)
    await until(() => toasts.length > 0)
    expect(shown()).toEqual(was)
  }
  network.down = false
  toasts.at(-1)?.action?.onAction()
  await quiet()
  expect((await ann.list()).files.find((f) => f.name === 'a.txt')?.tags).toEqual(['t'])
})

test('a file in the trash comes back however old the other list is, and undoing a delete works', async () => {
  const f = await ann.upload('a.txt', 'x')
  await look()
  await bob.write('files.delete', { fileIds: [f.id] })
  await state.refreshLibrary(projectId, true)
  const trash = state.heldLibrary(projectId, true)
  if (trash.status !== 'ready') throw new Error(trash.status)
  await state.library.restore(state.beginEdit(projectId, true), trash.files)
  expect(await saved()).toEqual(['a.txt'])
  await look()
  await state.library.remove(state.beginEdit(projectId), [fileCalled('a.txt')])
  expect(await saved()).toEqual([])
  toasts.at(-1)?.action?.onAction()
  await quiet()
  expect(await saved()).toEqual(['a.txt'])
})

test('uploads of this tab do not get in the way of a name begun before them, and Bob still does', async () => {
  await ann.upload('a.txt', 'x')
  const g = await ann.upload('b.txt', 'x')
  await look()
  const edit = state.beginEdit(projectId)
  for (const n of ['1', '2', '3']) (await uploadHere(`${n}.txt`, n))()
  expect(names()).toContain('3.txt')
  state.library.rename(edit, fileCalled('a.txt'), 'ann.txt', ignore)
  await quiet()
  expect(toasts).toEqual([])
  expect(await saved()).toContain('ann.txt')

  await bob.write('files.rename', { fileId: g.id, name: 'bob.txt' })
  const landed = await uploadHere('4.txt', '4')
  landed()
  state.library.rename(edit, g, 'mine.txt', ignore)
  await until(() => toasts.length > 0)
  expect(await saved()).toContain('bob.txt')
})

test('a folder is renamed while this tab uploads into it and someone else writes elsewhere', async () => {
  await ann.upload('0.jpg', 'x', '照片')
  const other = await ann.upload('b.txt', 'x')
  await look()
  const moved: string[] = []
  state.onFolderMoved((_, renamed) => moved.push(renamed('照片')))
  let turn = 0
  network.onTheWay.set('files.move_folder', async () => {
    if (++turn > 2) return
    await bob.write('files.tag', { fileIds: [other.id], add: [`${turn}`] })
    const landed = await uploadHere(`${turn}.jpg`, `${turn}`, '照片')
    landed()
  })
  expect(await state.library.moveFolder(state.beginEdit(projectId), '照片', '旅行照')).toBe(true)
  expect(moved).toEqual(['旅行照'])
  expect(await saved()).toEqual(['b.txt', '旅行照/0.jpg', '旅行照/1.jpg', '旅行照/2.jpg'])
})

test('what others do shows up while uploads keep arriving', async () => {
  const f = await ann.upload('a.txt', 'x')
  await look()
  await bob.write('files.rename', { fileId: f.id, name: 'bob.txt' })
  const landed = await uploadHere('1.txt', '1')
  const reading = look()
  landed()
  await reading
  expect([...names()].sort()).toEqual(['1.txt', 'bob.txt'])
})

test('a request that is never answered is given up, and later ones go on', async () => {
  await ann.upload('a.txt', 'x')
  await look()
  const { timeout } = AbortSignal
  AbortSignal.timeout = () => timeout.call(AbortSignal, 40)
  try {
    network.silent = new Set(['files.list', 'files.rename'])
    state.library.rename(state.beginEdit(projectId), fileCalled('a.txt'), 'b.txt', ignore)
    const waiting = [look(), look(), look(), look()]
    await until(() => toasts.length > 0)
    expect(names()).toEqual(['a.txt'])
    network.silent.clear()
    await Promise.all(waiting)
    state.library.rename(state.beginEdit(projectId), fileCalled('a.txt'), 'c.txt', ignore)
    await quiet()
    expect(await saved()).toEqual(['c.txt'])
  } finally {
    AbortSignal.timeout = timeout
  }
})

test('an empty folder made here follows the folder around it, unless that rename fails', async () => {
  await ann.upload('a.txt', 'x', '甲')
  await look()
  state.setNewFolders(projectId, () => ['甲/空的'])
  network.down = true
  expect(await state.library.moveFolder(state.beginEdit(projectId), '甲', '乙')).toBe(false)
  expect(state.heldFolders(projectId)).toEqual(['甲/空的'])
  network.down = false
  expect(await state.library.moveFolder(state.beginEdit(projectId), '甲', '乙')).toBe(true)
  expect(state.heldFolders(projectId)).toEqual(['乙/空的'])
  await state.library.remove(state.beginEdit(projectId), [], ['乙/空的'])
  expect(state.heldFolders(projectId)).toEqual([])
})

/** A real doc session and the real API client, with a network and a page the test controls. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { NodeId, ProjectId } from '../domain'
import type { Block } from '../ui/kinds/doc/blocks'

let reloads = 0
const page = new EventTarget()
const doc = Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { lang: 'zh-TW' } })
const network = {
  down: false,
  /** What was asked for with the word to go on after the page has gone. */
  outlives: [] as string[],
  saved: '',
}
const globals = {
  window: page,
  document: doc,
  location: { pathname: '/', search: '', hash: '', origin: 'http://localhost', reload: () => void reloads++ },
  history: { state: null },
  fetch: async (path: string, init: { body: string; keepalive?: boolean }) => {
    const action = path.replace('/api/actions/', '')
    if (network.down) throw new TypeError('Failed to fetch')
    if (init.keepalive) network.outlives.push(action)
    if (action === 'doc.blocks') {
      const value = {
        basis: 1,
        ids: ['a'],
        revs: [1],
        blocks: [{ id: 'a', content: JSON.stringify(paragraph('原本')) }],
      }
      return Response.json({ ok: true, value })
    }
    if (action === 'doc.put_blocks') network.saved = init.body
    return Response.json({ ok: true, value: {}, change: { rev: 2, changeId: 'c', rows: [] } })
  },
}
const paragraph = (words: string): Block => ({
  id: 'a',
  type: 'paragraph',
  props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
  content: [{ type: 'text', text: words, styles: {} }],
  children: [],
})

const before = new Map<string, PropertyDescriptor | undefined>()
let mods: typeof import('./unsaved') & typeof import('../ui/kinds/doc/sessions') & typeof import('../api/client')
beforeAll(async () => {
  for (const [k, value] of Object.entries(globals)) {
    before.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  }
  mods = {
    ...(await import('./unsaved')),
    ...(await import('../ui/kinds/doc/sessions')),
    ...(await import('../api/client')),
  }
})
afterAll(() => {
  for (const [k, d] of before) {
    if (d) Object.defineProperty(globalThis, k, d)
    else Reflect.deleteProperty(globalThis, k)
  }
})
beforeEach(() => {
  Object.assign(network, { down: false, outlives: [], saved: '' })
  reloads = 0
})

const soon = () => new Promise((r) => setTimeout(r, 20))
let docs = 0

/** Someone opens a doc, writes in it and goes to another page before anything is saved. */
async function wroteAndLeft(words: string, down = false) {
  const session = mods.sessionFor('prj' as ProjectId, `doc-${docs++}` as NodeId)
  await session.load()
  let shown = session.document()
  session.attach({
    read: () => shown,
    busy: () => null,
    composing: () => false,
    cursor: () => null,
    goBelow: () => {},
    write: (next) => {
      shown = [...next]
    },
  })
  shown = [paragraph(words)]
  session.changed()
  network.down = down
  return session
}
const asks = () => !page.dispatchEvent(new Event('beforeunload', { cancelable: true }))
const answers = () => mods.api.call('projects.list', {}).catch(() => null)

test('what a page left behind is saved as soon as the server answers anything again', async () => {
  const session = await wroteAndLeft('斷線時寫的', true)
  session.detach()
  await soon()
  expect(network.saved).toBe('')
  expect(asks()).toBe(true)
  await soon()
  network.down = false
  await answers()
  await soon()
  expect(network.saved).toContain('斷線時寫的')
  expect(asks()).toBe(false)
})

test('going away sends the last words in a request that outlives the page, and asks', async () => {
  await wroteAndLeft('最後一句')
  expect(asks()).toBe(true)
  await soon()
  expect(network.outlives).toContain('doc.put_blocks')
  expect(network.saved).toContain('最後一句')
})

test('a page put out of sight sends what was typed without waiting for a pause', async () => {
  await wroteAndLeft('切到別的 app')
  doc.visibilityState = 'hidden'
  doc.dispatchEvent(new Event('visibilitychange'))
  doc.visibilityState = 'visible'
  await soon()
  expect(network.outlives).toContain('doc.put_blocks')
})

test('loading the page again waits for what is not saved', async () => {
  await wroteAndLeft('還沒存')
  expect(await mods.reloadSaved()).toBe(true)
  expect(network.saved).toContain('還沒存')
  expect(reloads).toBe(1)
})

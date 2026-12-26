/** The real addresses of the pages and the settings, in a browser's history the test keeps. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ProjectId } from '../domain'

type Entry = { readonly path: string; readonly state: unknown }
const page = new EventTarget()
const at = { pathname: '/', search: '', hash: '', origin: 'http://localhost' }
let entries: Entry[] = [{ path: '/', state: null }]
let index = 0
const show = () => {
  const { pathname, search } = new URL(entries[index]?.path ?? '/', at.origin)
  Object.assign(at, { pathname, search })
}
const browser = {
  get state() {
    return entries[index]?.state ?? null
  },
  pushState(state: unknown, _: string, path: string) {
    entries = [...entries.slice(0, index + 1), { path, state }]
    index += 1
    show()
  },
  replaceState(state: unknown, _: string, path: string) {
    entries[index] = { path, state }
    show()
  },
  /** As in a browser, the address has changed by the time the page is told. */
  go(by: number) {
    setTimeout(() => {
      if (!entries[index + by]) return
      index += by
      show()
      page.dispatchEvent(new Event('popstate'))
    })
  },
}
const globals = { window: page, document: new EventTarget(), location: at, history: browser }

const before = new Map<string, PropertyDescriptor | undefined>()
let mods: typeof import('./router') & typeof import('./leaving') & typeof import('./unsaved')
beforeAll(async () => {
  for (const [k, value] of Object.entries(globals)) {
    before.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  }
  mods = { ...(await import('./unsaved')), ...(await import('./leaving')), ...(await import('./router')) }
})
afterAll(() => {
  for (const [k, d] of before) {
    if (d) Object.defineProperty(globalThis, k, d)
    else Reflect.deleteProperty(globalThis, k)
  }
})

const tokyo = 'tokyo' as ProjectId
const kyoto = 'kyoto' as ProjectId
const soon = () => new Promise((r) => setTimeout(r, 5))
const back = async () => {
  browser.go(-1)
  await soon()
}
const address = () => at.pathname + at.search
const settings = () => at.pathname.startsWith('/admin') || at.pathname.startsWith('/settings')

let question: (() => void) | null = null
let gone: (() => void)[] = []
/** Someone fills in a form there and saves nothing. */
const fillIn = (place: 'page' | 'settings') => {
  const ask = (leave: () => void) => {
    question = leave
  }
  const release = mods.guard({ place, ask })
  gone.push(release)
  return release
}
const asked = () => question !== null
const stay = () => {
  question = null
}
const discard = async () => {
  const leave = question
  question = null
  leave?.()
  await soon()
}
/** Nothing is in the way, and the automations of one project are on screen after its page. */
beforeEach(async () => {
  for (const release of gone) release()
  gone = []
  question = null
  await soon()
  entries = [{ path: '/', state: null }]
  index = 0
  show()
  page.dispatchEvent(new Event('popstate'))
  mods.navigate({ name: 'project', projectId: tokyo })
  mods.navigate(mods.automationRoute(tokyo))
})

test('with nothing filled in, or once it is saved, nobody is asked', async () => {
  mods.navigate({ name: 'project', projectId: kyoto })
  expect(address()).toBe('/p/kyoto')
  await back()
  const saved = fillIn('page')
  saved()
  await back()
  expect(address()).toBe('/p/tokyo')
  expect(asked()).toBe(false)
})

test('going to another page asks: staying keeps the page, discarding goes there', async () => {
  fillIn('page')
  const there = { name: 'project', projectId: kyoto } as const
  mods.navigate(there)
  expect(asked()).toBe(true)
  expect(mods.getRoute()).toEqual(mods.automationRoute(tokyo))
  expect(address()).toBe('/p/tokyo/automation')
  stay()
  // The link of a notification, or one written in a doc.
  mods.openHere('/p/kyoto')
  expect(asked()).toBe(true)
  await discard()
  expect(mods.getRoute()).toEqual(there)
  expect(address()).toBe('/p/kyoto')
})

test('the Back button asks each time, with the address of the page kept, and discarding goes back one', async () => {
  fillIn('page')
  for (let i = 0; i < 2; i++) {
    await back()
    expect(asked()).toBe(true)
    expect(mods.getRoute()).toEqual(mods.automationRoute(tokyo))
    expect(address()).toBe('/p/tokyo/automation')
    stay()
  }
  await back()
  await discard()
  expect(mods.getRoute()).toEqual({ name: 'project', projectId: tokyo })
  expect(entries.slice(0, index + 1).map((e) => e.path)).toEqual(['/', '/p/tokyo'])
  // Agreeing once is not agreeing to the next one.
  mods.navigate({ name: 'project', projectId: kyoto })
  expect(asked()).toBe(true)
})

test('a page that stays under the settings, or is only told something, loses nothing', async () => {
  fillIn('page')
  mods.openSettings('storage')
  mods.openSettings('general')
  mods.closeSettings()
  await soon()
  mods.navigate({ ...mods.automationRoute(tokyo), name: 'automation', projectId: tokyo, show: 'trg_1' })
  mods.linkAnswered()
  expect(address()).toBe('/p/tokyo/automation')
  expect(asked()).toBe(false)
})

test('the settings ask before another section, before closing, and on the way back', async () => {
  mods.openSettings('storage')
  fillIn('settings')
  for (const leave of [() => mods.openSettings('general'), mods.closeSettings, mods.backToSettingsList, back]) {
    await leave()
    await soon()
    expect(asked()).toBe(true)
    expect(address()).toBe('/admin/files')
    stay()
  }
  mods.openSettings('general')
  await discard()
  expect(address()).toBe('/admin/general')
  mods.closeSettings()
  await discard()
  expect(settings()).toBe(false)
  expect(mods.getRoute()).toEqual(mods.automationRoute(tokyo))
})

test('what is gone, or was corrected, is left without a question', async () => {
  fillIn('page')
  mods.navigate({ name: 'project', projectId: kyoto }, { replace: true })
  expect(address()).toBe('/p/kyoto')
  mods.openProjectSettings({ projectId: kyoto, section: 'passwords' })
  fillIn('settings')
  mods.settingsGone()
  await soon()
  expect(address()).toBe('/p/kyoto')
  mods.leaveProject(kyoto)
  expect(address()).toBe('/')
  expect(asked()).toBe(false)
})

test('the browser asks before the page goes, and loading it again is not waited for', async () => {
  const goes = () => page.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  expect(goes()).toBe(true)
  const saved = fillIn('page')
  expect(goes()).toBe(false)
  const began = Date.now()
  expect(await mods.reloadSaved()).toBe(false)
  expect(Date.now() - began).toBeLessThan(1000)
  saved()
  expect(goes()).toBe(true)
})

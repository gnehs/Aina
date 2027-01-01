import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type ProjectId, TOOLS } from '../domain'

const history = {
  state: null as unknown,
  replaceState(state: unknown) {
    history.state = state
  },
}
const globals = {
  history,
  location: { pathname: '/', search: '', hash: '', origin: 'http://localhost' },
  window: new EventTarget(),
}

const before = new Map<string, PropertyDescriptor | undefined>()
let router: typeof import('./router')
beforeAll(async () => {
  for (const [k, value] of Object.entries(globals)) {
    before.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  }
  router = await import('./router')
})
afterAll(() => {
  for (const [k, d] of before) {
    if (d) Object.defineProperty(globalThis, k, d)
    else Reflect.deleteProperty(globalThis, k)
  }
})

test('going back to an app goes to where it was left last, not where it was left first', () => {
  router.keepAppPage('/app/books/#/first')
  router.keepAppPage('/app/books/#/second')
  expect(router.keptAppPage()).toBe('/app/books/#/second')
})

test('the terminal and the browser of a project have an address, with what they are opened to show', () => {
  const projectId = 'prj_a' as ProjectId
  for (const tool of TOOLS) {
    const route = router.toolRoute(projectId, tool, 'tab 1')
    expect(router.parseRoute(`/p/prj_a/${tool}`, '?show=tab%201')).toEqual(route)
    expect(router.hrefOf(route)).toBe(`/p/prj_a/${tool}?show=tab%201`)
    expect(router.parseRoute(`/p/prj_a/${tool}`)).toEqual(router.toolRoute(projectId, tool))
    expect(router.hrefOf(router.toolRoute(projectId, tool))).toBe(`/p/prj_a/${tool}`)
  }
})

test('an address of the page of notifications leads to the home page, or to the changes', () => {
  for (const search of ['', '?tab=errors']) expect(router.parseRoute('/notices', search)).toEqual({ name: 'home' })
  expect(router.parseRoute('/notices', '?tab=changes')).toEqual(router.changesRoute)
  expect(router.parseRoute('/changes')).toEqual(router.changesRoute)
  expect(router.hrefOf(router.changesRoute)).toBe('/changes')
  expect(router.hrefOf({ name: 'home' })).toBe('/')
})

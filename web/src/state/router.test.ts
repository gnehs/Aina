import { afterAll, beforeAll, expect, test } from 'bun:test'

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

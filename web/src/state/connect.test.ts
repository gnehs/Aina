import { beforeEach, expect, setSystemTime, test } from 'bun:test'
import type { ProjectId } from '../domain'

/** As much of a browser as this module touches: an address, and what it keeps between pages. */
function memory(): Storage {
  const kept = new Map<string, string>()
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  } as Storage
}
const at = { pathname: '/connect', search: '', hash: '' }
let hashChanged = () => {}
let loads = 0

/** Opens an address as a new page would, with what this browser kept. */
async function visit(address: string) {
  const url = new URL(address, 'http://aina.test')
  Object.assign(at, { pathname: url.pathname, search: url.search, hash: url.hash })
  loads += 1
  return (await import(`./connect?${loads}`)) as typeof import('./connect')
}

beforeEach(() => {
  setSystemTime()
  Object.assign(globalThis, {
    location: at,
    history: {
      state: null,
      replaceState: (_: unknown, __: string, to: string) =>
        Object.assign(at, { pathname: to.split('?')[0], search: to.slice(to.split('?')[0]?.length), hash: '' }),
    },
    sessionStorage: memory(),
    localStorage: memory(),
    window: { addEventListener: (_: string, l: () => void) => (hashChanged = l) },
  })
})

const trip = 'prj_1' as ProjectId

test('the code leaves the address at once and is still there after a trip to log in', async () => {
  await visit('/connect?x=1#WDJB-MJHT')
  expect(at).toEqual({ pathname: '/connect', search: '?x=1', hash: '' })
  expect(sessionStorage.getItem('aina-connect-code')).toBe('WDJB-MJHT')
  await visit('/connect')
  expect(sessionStorage.getItem('aina-connect-code')).toBe('WDJB-MJHT')
})

test('another link opened in the same tab takes over; what follows # on other pages is not a code', async () => {
  await visit('/connect#WDJB-MJHT')
  at.hash = '#BCDF-GHJK'
  hashChanged()
  expect(sessionStorage.getItem('aina-connect-code')).toBe('BCDF-GHJK')
  await visit('/settings#ZZZZ-ZZZZ')
  expect(sessionStorage.getItem('aina-connect-code')).toBe('BCDF-GHJK')
})

test('the project to tick comes from this browser, for this person, for an hour', async () => {
  const connect = await visit('/connect')
  expect(connect.connectProject('ann')).toBeNull()
  connect.rememberConnectProject('ann', trip)
  expect(connect.connectProject('ann')).toBe(trip)
  expect(connect.connectProject('bob')).toBeNull()
  setSystemTime(Date.now() + 61 * 60_000)
  expect(connect.connectProject('ann')).toBeNull()
})

test('no address can tick a project', async () => {
  const connect = await visit('/connect?project=prj_1&userId=ann#WDJB-MJHT')
  expect(connect.connectProject('ann')).toBeNull()
})

test('something else under the same name in storage is as good as nothing', async () => {
  const connect = await visit('/connect')
  for (const junk of ['{', 'null', '[]', '"x"', '{"userId":"ann"}']) {
    localStorage.setItem('aina-connect-project', junk)
    expect(connect.connectProject('ann')).toBeNull()
  }
})

import { expect, test } from 'bun:test'
import { needOf, needsOf, recommended } from './connections-need'
import type { Connection } from './store'

const each: Connection = {
  name: 'immich',
  url: 'https://photos.example.com',
  write: false,
  key: { of: 'each', header: 'x-api-key', prefix: '' },
  detail: '',
  reach: 'open',
  live: null,
  yourKey: 'none',
  sharedKey: null,
  keyWasFor: null,
  login: null,
  blocked: false,
}
const shared: Connection = {
  ...each,
  key: { of: 'project', header: 'x-api-key', prefix: '' },
  yourKey: null,
  sharedKey: 'none',
}

test('whoever is the one to paste a key is told while the app is without it, and nobody else is', () => {
  const said = (c: Connection, owner = false) =>
    needOf({ manages: owner, kept: [], connections: [c] }, owner)?.press ?? null
  expect([said(each), said(each, true)]).toEqual(['連接', '連接'])
  // The shared key is the owner's to paste.
  expect([said(shared), said(shared, true)]).toEqual([null, '連接'])
  expect(said({ ...each, yourKey: 'stale' })).toBe('看看')
  // Pasted for reading only is a choice, not something missing.
  expect(said({ ...each, write: true, yourKey: 'read_only' })).toBeNull()
  // Where the owner said no, nobody is asked; where nothing was said yet, only the owner can begin.
  expect([said({ ...each, reach: 'closed' }, true), said({ ...each, reach: 'new' })]).toEqual([null, null])
  expect(said({ ...each, reach: 'new' }, true)).toBe('連接')
})

const login: Connection = {
  ...each,
  key: null,
  yourKey: null,
  login: {
    of: 'each',
    fields: ['username', 'password'],
    state: 'none',
    chosen: null,
    wasFor: null,
    suggested: null,
    choices: [],
  },
}
const forAll: Connection = {
  ...login,
  login: {
    of: 'project',
    fields: ['username', 'password'],
    state: 'none',
    chosen: null,
    wasFor: null,
    suggested: null,
    choices: [],
  },
}

test('whoever is the one to choose an item is told while the app is without it', () => {
  const need = (c: Connection, owner = false) => needOf({ manages: owner, kept: [], connections: [c] }, owner)
  expect(need(login)?.words).toContain('項目')
  expect([need(forAll), need(forAll, true)?.press]).toEqual([null, '連接'])
  const stale: Connection = {
    ...login,
    login: {
      of: 'each',
      fields: ['username', 'password'],
      state: 'stale',
      chosen: null,
      wasFor: null,
      suggested: null,
      choices: [],
    },
  }
  expect(need(stale)?.press).toBe('看看')
  const set: Connection = {
    ...login,
    login: {
      of: 'each',
      fields: ['username', 'password'],
      state: 'set',
      chosen: null,
      wasFor: null,
      suggested: null,
      choices: [],
    },
  }
  expect([need(set), need({ ...login, reach: 'new' })]).toEqual([null, null])
  // One that has its key does not hide one that wants an item.
  expect(needOf({ manages: false, kept: [], connections: [{ ...each, yourKey: 'set' }, login] }, false)).not.toBeNull()
})

test('every need is listed, each with what it is for', () => {
  const set: Connection = { ...each, name: 'done', yourKey: 'set' }
  const connections = { manages: true, kept: [], connections: [each, set, forAll] }
  expect(needsOf(connections, true).map((n) => [n.connection.name, n.what, n.shared, n.stale])).toEqual([
    ['immich', 'key', false, false],
    ['immich', 'login', true, false],
  ])
  expect(needsOf(connections, false)).toHaveLength(1)
})

test('what is offered with one press: the agent’s suggestion, else the only item that lists the site', () => {
  type Login = NonNullable<Connection['login']>
  type Choice = Login['choices'][number]
  const choice = (name: string, more: Partial<Choice> = {}): Choice => ({
    ...{ id: `sec_${name}` as Choice['id'], kind: 'login', name, sites: ['photos.example.com'], in: 'mine' },
    ...{ username: null, missing: [] },
    ...more,
  })
  const offered = (more: Partial<Login>) =>
    recommended({ ...login, login: { ...(login.login as Login), ...more } })?.item.name ?? null
  expect(offered({ choices: [choice('a'), choice('anywhere', { sites: null })] })).toBe('a')
  // One that lacks a field, or cannot be read, is not offered, and two are a choice for the person.
  expect(offered({ choices: [choice('a', { missing: ['password'] }), choice('b', { missing: null })] })).toBeNull()
  expect(offered({ choices: [choice('a'), choice('b')] })).toBeNull()
  expect(offered({ choices: [choice('anywhere', { sites: null })] })).toBeNull()
  expect(offered({ choices: [] })).toBeNull()
  const suggested: Login['suggested'] = {
    item: choice('b'),
    by: { id: 'agt_1', name: '助手', owner: { id: 'usr_1', name: '安' } },
    note: '平常用的',
    lacks: null,
  }
  expect(offered({ choices: [choice('a'), choice('b')], suggested })).toBe('b')
  expect(offered({ choices: [choice('a')], state: 'set' })).toBeNull()
})

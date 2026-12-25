import { expect, test } from 'bun:test'
import { connectionDetail } from '../core/connections'
import { ConnectSchema, readConnect } from './connect'

const read = (declared: object) => readConnect(ConnectSchema.parse(declared))
const one = (more: object) => ({ immich: { url: 'https://photos.example.com', ...more } })

test('a connection is one address and, with a key, the header it goes in', () => {
  expect(read(one({}))).toEqual({
    connect: { immich: { url: 'https://photos.example.com', key: null, write: false } },
  })
  expect(
    read({
      nas: { url: 'HTTP://NAS.example.com:80/', key: 'each', header: 'Authorization', prefix: 'Bearer ', write: true },
    }),
  ).toEqual({
    connect: {
      nas: {
        url: 'http://nas.example.com',
        key: { of: 'each', header: 'authorization', prefix: 'Bearer ' },
        write: true,
      },
    },
  })
})

test('nothing that would read as another address, another name or a header of aina’s is taken', () => {
  const refused = [
    ...[
      'https://photos.example.com/api',
      'https://photos.example.com?x=1',
      'https://user:pass@photos.example.com',
      'https://photos.example.com\\@evil.example.com',
      'https://photos.example.com.',
      'ftp://photos.example.com',
      'photos.example.com',
      ' https://photos.example.com',
    ].map((url) => ({ immich: { url } })),
    ...['then', 'constructor', 'hasOwnProperty', 'toString', 'Up', 'a-b'].map((name) =>
      JSON.parse(`{ "${name}": { "url": "https://photos.example.com" } }`),
    ),
    one({ key: 'each' }),
    one({ header: 'x-api-key' }),
    one({ key: 'each', header: 'host' }),
    one({ key: 'each', header: 'content-length' }),
    one({ key: 'each', header: 'x-http-method-override' }),
    one({ key: 'each', header: 'x api key' }),
    one({ key: 'each', header: 'x-api-key', prefix: 'a\r\nb' }),
    Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`c${i}`, { url: 'https://photos.example.com' }])),
  ]
  for (const declared of refused) {
    const parsed = ConnectSchema.safeParse(declared)
    const done = parsed.success ? readConnect(parsed.data) : { problems: [] }
    expect([declared, 'connect' in done ? done.connect : 'refused']).toEqual([declared, 'refused'])
  }
})

test('a connection with a login has no key and may write', () => {
  const url = 'https://photos.example.com'
  for (const login of ['each', 'project'] as const) {
    expect(read(one({ login, write: true }))).toEqual({ connect: { immich: { url, key: null, login, write: true } } })
  }
  expect(read(one({ login: 'each' }))).toMatchObject({ problems: [{ name: 'immich' }] })
  const both = { login: 'each', key: 'each', header: 'x-api-key', write: true }
  expect(read(one(both))).toMatchObject({ problems: [{ name: 'immich' }] })
  expect(ConnectSchema.safeParse(one({ login: 'all', write: true })).success).toBe(false)
})

test('what a key was pasted for reads as it did before there were logins, so nobody has to paste again', () => {
  const url = 'https://photos.example.com'
  const key = { of: 'each', header: 'x-api-key', prefix: '' } as const
  expect(connectionDetail({ url, key, write: true })).toBe(`["${url}","each","x-api-key","",true]`)
  expect(connectionDetail({ url, key: null, write: false })).toBe(`["${url}",null,null,null,false]`)
  const logins = (['each', 'project'] as const).map((login) => ({ url, key: null, login, write: true }))
  expect(new Set([{ url, key: null, write: true }, ...logins].map(connectionDetail)).size).toBe(3)
})

test('fields names what a login may send: one to ten names, each once, each a line of its own', () => {
  const url = 'https://photos.example.com'
  const signsIn = (fields: unknown) => one({ login: 'each', write: true, fields })
  const ten = Array.from({ length: 10 }, (_, i) => `欄位${i}`)
  for (const fields of [['password'], ['身分證字號', 'username', 'password'], ['__proto__'], ['字'.repeat(64)], ten]) {
    expect(read(signsIn(fields))).toEqual({
      connect: { immich: { url, key: null, login: 'each', fields, write: true } },
    })
  }
  const refused = [
    [],
    [...ten, '第十一個'],
    ['password', 'password'],
    [''],
    ['   '],
    [' password'],
    ['password '],
    ['pass\nword'],
    ['pass\rword'],
    ['字'.repeat(65)],
    [1],
    'password',
  ]
  for (const fields of refused) {
    const parsed = ConnectSchema.safeParse(signsIn(fields))
    const done = parsed.success ? readConnect(parsed.data) : { problems: [] }
    expect([fields, 'connect' in done ? done.connect : 'refused']).toEqual([fields, 'refused'])
  }
  // Without a login there is nothing for them to be of.
  for (const more of [{}, { key: 'each', header: 'x-api-key' }]) {
    expect(read(one({ ...more, write: true, fields: ['password'] }))).toMatchObject({ problems: [{ name: 'immich' }] })
  }
})

test('what was agreed to for a login without fields reads as before, and naming them is something else', () => {
  const url = 'https://photos.example.com'
  const login = { url, key: null, login: 'each', write: true } as const
  expect(connectionDetail(login)).toBe(`["${url}",null,null,null,true,"each"]`)
  const named = connectionDetail({ ...login, fields: ['username', 'password'] })
  expect(named).toBe(`["${url}",null,null,null,true,"each",["username","password"]]`)
  expect(connectionDetail({ ...login, fields: ['password'] })).not.toBe(named)
})

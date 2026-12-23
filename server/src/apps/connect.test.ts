import { expect, test } from 'bun:test'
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

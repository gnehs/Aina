import { expect, test } from 'bun:test'
import { createMask, type Mask } from './mask'

/** As a program reads it, with the body cut into pieces of `size` bytes. */
async function masked(mask: Mask, said: Uint8Array | string, size: number): Promise<Buffer> {
  const bytes = Buffer.from(said)
  let at = 0
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (at >= bytes.length) return c.close()
      c.enqueue(new Uint8Array(bytes.subarray(at, at + size)))
      at += size
    },
  })
  return Buffer.from(await new Response(mask.stream(body)).arrayBuffer())
}
/** Every way to cut it in two, and pieces of one byte. */
async function expectGone(mask: Mask, written: Buffer, note: string) {
  const said = Buffer.concat([Buffer.from('{"say":"'), written, Buffer.from('","end":1}\n')])
  const stars = Buffer.from(written.map((b) => (b ? 42 : 0)))
  const clean = Buffer.concat([Buffer.from('{"say":"'), stars, Buffer.from('","end":1}\n')]).toString('latin1')
  for (const size of [1, 2, 3, 5]) {
    expect([note, size, (await masked(mask, said, size)).toString('latin1')]).toEqual([note, size, clean])
  }
  for (let cut = 1; cut < said.length; cut++) {
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        sent++
        if (sent > 2) return c.close()
        c.enqueue(new Uint8Array(sent === 1 ? said.subarray(0, cut) : said.subarray(cut)))
      },
    })
    const out = Buffer.from(await new Response(mask.stream(body)).arrayBuffer()).toString('latin1')
    expect([note, cut, out]).toEqual([note, cut, clean])
  }
}

const hex = (c: string, digits: number) => c.charCodeAt(0).toString(16).padStart(digits, '0')
const every = (key: string, write: (c: string) => string) => [...key].map(write).join('')
const lines = (s: string, width: number, end: string) => s.match(new RegExp(`.{1,${width}}`, 'g'))?.join(end) ?? ''

const key = `k%2F'/+"&<z>=\\u:7f3a9c1e d24b88`
const long = Array.from({ length: 200 }, (_, i) => String.fromCharCode(33 + ((i * 37) % 94))).join('')

test('a key comes out as stars however a service wrote each of its characters, cut anywhere', async () => {
  const mask = createMask('', key)
  const ways: Record<string, string> = {
    raw: key,
    encodeURI: encodeURI(key),
    encodeURIComponent: encodeURIComponent(key),
    'python quote': encodeURIComponent(key).replaceAll('%2F', '/').replaceAll("'", '%27'),
    'only the plus': key.replaceAll('+', '%2B'),
    'only the slash': key.replaceAll('/', '%2f'),
    'as a form': new URLSearchParams([['', key]]).toString().slice(1),
    'encoded twice': encodeURIComponent(encodeURIComponent(key)),
    json: JSON.stringify(key).slice(1, -1),
    'json, slash escaped': JSON.stringify(key).slice(1, -1).replaceAll('/', '\\/'),
    'json, slash as code': JSON.stringify(key).slice(1, -1).replaceAll('/', '\\u002F'),
    'json in json': JSON.stringify(JSON.stringify(key)).slice(3, -3),
    'all of it as codes': every(key, (c) => `\\u${hex(c, 4)}`),
    'all of it as bytes': every(key, (c) => `\\x${hex(c, 2)}`),
    'url of json': encodeURIComponent(JSON.stringify(key).slice(1, -1).replaceAll('/', '\\/')),
    html: every(key, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c),
    'html in hexadecimal': every(key, (c) => (/\w/.test(c) ? c : `&#x${hex(c, 1)};`)),
    'html, all of it, with zeros': every(key, (c) => `&#${String(c.charCodeAt(0)).padStart(5, '0')};`),
    'html twice': every(key, (c) => (/\w/.test(c) ? c : `&amp;#${c.charCodeAt(0)};`)),
    'html names': key.replaceAll('/', '&sol;').replaceAll('+', '&plus;').replaceAll('=', '&equals;'),
    'each its own way': [...key]
      .map((c, i) => [c, `%${hex(c, 2)}`, `\\u${hex(c, 4)}`, `&#x${hex(c, 2)};`, `&#${c.charCodeAt(0)};`][i % 5])
      .join(''),
    hexadecimal: Buffer.from(key).toString('hex'),
    'hexadecimal in capitals': Buffer.from(key).toString('hex').toUpperCase(),
    'hexadecimal with colons': every(key, (c) => `:${hex(c, 2)}`).slice(1),
    'hexadecimal in lines': lines(
      every(key, (c) => `${hex(c, 2)}:`),
      45,
      '\n    ',
    ).slice(0, -1),
    base64: Buffer.from(key).toString('base64').replace(/.?=*$/, ''),
    base64url: Buffer.from(key).toString('base64url').replace(/.$/, ''),
    'base64 in a url': encodeURIComponent(Buffer.from(key).toString('base64').replace(/.?=*$/, '')),
    utf16le: Buffer.from(key, 'utf16le').toString('latin1').slice(0, -1),
    utf16be: Buffer.from(key, 'utf16le').swap16().toString('latin1').slice(1),
  }
  for (const [note, way] of Object.entries(ways)) await expectGone(mask, Buffer.from(way, 'latin1'), note)
})

test('base64 is found over the ends of its lines, wherever in the longer text the key stands', async () => {
  const mask = createMask('', long)
  for (const before of ['', 'x', 'xx', 'x-api-key: ']) {
    const whole = Buffer.from(`${before}${long}tail`).toString('base64')
    for (const end of ['\n', '\r\n', '\\n', '\\r\\n', '\n  ', '%0A', '&#10;']) {
      for (const width of [64, 76]) {
        const out = (await masked(mask, lines(whole, width, end), 7)).toString()
        // Only what the letters beside the key are written with, too, may be left at either end.
        expect([before, end, width, out]).toEqual([
          before,
          end,
          width,
          expect.stringMatching(/^[^*]{0,17}\*+[^*]{0,9}$/),
        ])
      }
    }
  }
})

test('a Basic login is found as what it stands for, whether its scheme is in the prefix or was pasted with it', async () => {
  const login = '使用者:密碼-pässwörd/7f3a'
  const encoded = Buffer.from(login).toString('base64')
  const secret = login.slice(login.indexOf(':') + 1)
  for (const mask of [
    createMask('Basic ', encoded),
    createMask('', `Basic ${encoded}`),
    createMask('', `basic  ${encoded}`),
  ]) {
    const ways = [
      login,
      secret,
      encoded,
      encodeURIComponent(login),
      encodeURIComponent(secret),
      every(login, (c) => `\\u${hex(c, 4)}`),
      every(login, (c) => `&#${c.charCodeAt(0)};`),
      // Read with a letter for each byte, and written as UTF-8.
      Buffer.from(login).toString('latin1'),
    ]
    for (const way of ways) await expectGone(mask, Buffer.from(way), way)
  }
})

test('what has arrived goes on at once, unless its end may be the beginning of the key', async () => {
  const mask = createMask('', key)
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const reader = mask.stream(readable).getReader()
  const next = async () => Buffer.from((await reader.read()).value ?? []).toString()
  // Ends in letters that begin the key, its base64 or its hexadecimal, before the line ends.
  const base64 = Buffer.from(key).toString('base64')
  for (const message of [
    'data: hello',
    `data: ${key.slice(0, 5)}`,
    `data: ${base64.slice(0, 7)}`,
    'data: 6b2532',
    'data: 50%',
  ]) {
    void writer.write(Buffer.from(`${message}\n\n`))
    expect(await next()).toBe(`${message}\n\n`)
  }
  void writer.write(Buffer.from(`data: ${key.slice(0, 9)}`))
  expect(await next()).toBe('data: ')
  void writer.write(Buffer.from(`${key.slice(9)} after!`))
  expect(await next()).toBe(`${'*'.repeat(key.length)} after!`)
  void writer.close()
})

test('bytes that are not the key stay as they are', async () => {
  const mask = createMask('Bearer ', `Bearer ${long}`)
  const picture = Buffer.from(crypto.getRandomValues(new Uint8Array(60_000)))
  const zeros = Buffer.concat([Buffer.from('Bearer \0\0\0\0\0'), Buffer.alloc(5_000), Buffer.from('Bearer !')])
  const text = Buffer.from(`${long.slice(0, -1)} %25 %zz \\u00 \\\\\\\\ &amp;amp; &# ${long.slice(1)}`)
  for (const bytes of [picture, zeros, text]) {
    for (const size of [1, 1_000, bytes.length]) expect((await masked(mask, bytes, size)).equals(bytes)).toBe(true)
  }
})

test('the longest key in pieces of one byte takes no more work than its bytes, even one that repeats itself', async () => {
  for (const longest of [long.repeat(40), 'a'.repeat(8_000)]) {
    const mask = createMask('', longest)
    const written = every(longest, (c) => `\\u${hex(c, 4)}`)
    const began = performance.now()
    expect((await masked(mask, `${written}${longest}`, 1)).toString()).toMatch(/^\*+$/)
    // Reading all of it again for each piece takes minutes.
    expect(performance.now() - began).toBeLessThan(10_000)
  }
})

test('text that was cut ends before what may be the beginning of the key', () => {
  const mask = createMask('', key)
  expect(mask.hide(`it is ${key} here`)).toBe('it is 〔密鑰〕 here')
  expect(mask.hide(`it is ${encodeURIComponent(key).slice(0, 20)}`, true)).toBe('it is ')
  expect(mask.hide('nothing 到這裡', true)).toBe('nothing 到這裡')
})

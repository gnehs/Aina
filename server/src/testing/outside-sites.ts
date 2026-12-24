/** Sites outside Aina for tests, all of them one server here. It keeps what each request said. */
import { mkdtempSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Heard = {
  readonly host: string
  readonly method: string
  /** With what follows the `?`. */
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}
/** What a site tries to leave behind, for either way a browser keeps it. */
const cookies = ['kept=yes; Path=/; Secure; SameSite=None', 'parted=yes; Path=/; Secure; SameSite=None; Partitioned']
const pixel = Buffer.from('R0lGODlhAQABAIAAAP8AAP///ywAAAAAAQABAAACAkQBADs=', 'base64')

function silence(seconds: number) {
  const data = 8_000 * seconds
  const wav = Buffer.alloc(44 + data, 128)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + data, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8_000, 24)
  wav.writeUInt32LE(8_000, 28)
  wav.writeUInt16LE(1, 32)
  wav.writeUInt16LE(8, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(data, 40)
  return wav
}

/** `dir`: where its key goes. The certificate is nobody's, so Chromium has to be told to take it. */
export function startOutsideSites(dir: string) {
  const at = mkdtempSync(join(dir, 'sites-'))
  const made = Bun.spawnSync(
    [
      ...['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=example.test'],
      ...['-keyout', 'key.pem', '-out', 'cert.pem'],
    ],
    { cwd: at, stdout: 'ignore', stderr: 'pipe' },
  )
  if (made.exitCode !== 0) throw new Error(made.stderr.toString())
  const heard: Heard[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    tls: { key: readFileSync(join(at, 'key.pem')), cert: readFileSync(join(at, 'cert.pem')) },
    async fetch(request, bun) {
      const url = new URL(request.url)
      const host = request.headers.get('host') ?? ''
      const headers = Object.fromEntries(request.headers)
      heard.push({
        host,
        method: request.method,
        path: url.pathname + url.search,
        headers,
        body: await request.text(),
      })
      if (bun.upgrade(request)) return
      const said = new Headers({ 'access-control-allow-origin': '*', 'cache-control': 'max-age=60' })
      for (const c of cookies) said.append('set-cookie', c)
      if (request.method === 'OPTIONS') {
        said.set('access-control-allow-headers', 'authorization, content-type, x-key')
        said.set('access-control-allow-methods', 'GET, POST, DELETE')
        return new Response(null, { status: 204, headers: said })
      }
      const as = (type: string, body: string | Buffer, status = 200) => {
        said.set('content-type', type)
        return new Response(body, { status, headers: said })
      }
      switch (url.pathname) {
        case '/pixel.gif':
          return as('image/gif', pixel)
        case '/sound.wav':
          return as('audio/wav', silence(1))
        case '/unread':
          said.delete('access-control-allow-origin')
          return as('application/json', '{"unread":true}')
        case '/to':
          said.set('location', url.searchParams.get('at') ?? '')
          return new Response(null, { status: 302, headers: said })
        case '/login':
          said.set('www-authenticate', 'Basic realm="x"')
          return as('text/plain', 'who are you', 401)
        case '/events':
          return as('text/event-stream', 'data: hello\n\n')
        case '/big':
          return as('application/octet-stream', Buffer.alloc(17 * 1024 * 1024))
        case '/page.js':
          return as('text/javascript', 'document.title = "a program from outside"')
        case '/page.css':
          return as('text/css', 'body { color: red }')
        default:
          return as('application/json', '{"rain":3}')
      }
    },
    websocket: { message() {} },
  })
  return { port: server.port ?? 0, heard, stop: () => server.stop(true) }
}
export type OutsideSites = ReturnType<typeof startOutsideSites>

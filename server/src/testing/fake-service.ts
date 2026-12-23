/** Another service an app connects to. It answers with what it was sent, which is what a careless one does. */
import { type AddressInfo, createServer, type Socket } from 'node:net'

export type Asked = {
  readonly method: string
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}
type Reply = (asked: Asked, socket: Socket) => void | Promise<void>

/** A whole answer, written by hand so a test decides every byte and where the pieces end. */
export function say(socket: Socket, body: string | Uint8Array, headers: Record<string, string> = {}, status = 200) {
  const bytes = Buffer.from(body)
  const all = { 'content-type': 'text/plain', 'content-length': String(bytes.length), ...headers }
  const head = Object.entries(all).map(([k, v]) => `${k}: ${v}`)
  socket.end(Buffer.concat([Buffer.from([`HTTP/1.1 ${status} X`, ...head, '', ''].join('\r\n')), bytes]))
}

export async function fakeService() {
  const asked: Asked[] = []
  let reply: Reply = (_a, socket) => say(socket, 'ok')
  const open = new Set<Socket>()
  const server = createServer((socket) => {
    open.add(socket)
    socket.on('close', () => open.delete(socket))
    socket.on('error', () => undefined)
    let got = Buffer.alloc(0) as Buffer
    let answered = false
    socket.on('data', (part: Buffer) => {
      got = Buffer.concat([got, part])
      const at = got.indexOf('\r\n\r\n')
      if (at < 0 || answered) return
      const [line = '', ...lines] = got.subarray(0, at).toString('latin1').split('\r\n')
      const headers = Object.fromEntries(
        lines.map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]),
      )
      const body = got.subarray(at + 4)
      if (body.length < Number(headers['content-length'] ?? 0)) return
      answered = true
      const [method = '', path = ''] = line.split(' ')
      const request = { method, path, headers, body: body.toString('utf8') }
      asked.push(request)
      void reply(request, socket)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return {
    port: (server.address() as AddressInfo).port,
    asked,
    answers(next: Reply) {
      reply = next
    },
    stop() {
      for (const socket of open) socket.destroy()
      server.close()
    },
  }
}
export type FakeService = Awaited<ReturnType<typeof fakeService>>

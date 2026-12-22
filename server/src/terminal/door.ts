/**
 * The one way from a project's commands to aina: git, for the project's own repo. The project's proxy hands
 * over whatever is asked of `insideName`, so which project it is comes from the connection and stands in no
 * address. Each command has a key of its own, good until it ends. aina never sees the key: it is told which
 * command asked, and judges that anew.
 */
import { chmodSync, rmSync } from 'node:fs'
import { insideName } from '../programs/reach'
import { type Events, TerminalFailure } from './protocol'

export const repoUrl = `http://${insideName}/app.git`
const keyHeader = 'x-aina-command'
const paths = /^\/app\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/
/** Of what git says about its request, all that matters to the other side. */
const passed = ['content-type', 'content-encoding', 'git-protocol']
const maxAtOnce = 8
/** One request a connection, which git closes once it has read the answer. See proxy.ts for why not this side. */
const lastOne = { 'proxy-connection': 'close' }

const inConfig = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`

/** What a command's git reads in place of the system's settings. */
export const gitSettings = (key: string, proxy: string) => `[http ${inConfig(`http://${insideName}/`)}]
	extraHeader = ${inConfig(`${keyHeader}: ${key}`)}
	proxy = ${inConfig(proxy)}
[init]
	defaultBranch = main
[pull]
	rebase = true
[core]
	quotePath = false
`

type Exchange = {
  /** Whose request it is. */
  readonly key: string
  /** The next piece of what git sends, or null at its end. */
  readonly take: () => Promise<Uint8Array | null>
  readonly head: (status: number, type: string) => void
  /** Returns once git has taken it. */
  readonly give: (piece: Uint8Array) => Promise<void>
  readonly end: () => void
  /** Leaves it unfinished, for git and for aina. */
  readonly drop: () => void
}
type Ask = Omit<Events['git'], 'project'>

export function openDoor(o: {
  /** Reached by the project's proxy only. */
  readonly socket: string
  /** Which command a key belongs to, as aina's note of it, or null. */
  readonly tagOf: (key: string) => string | null
  readonly ask: (request: Ask) => void
  /** What a command reads whose key no longer counts. */
  readonly expired: string
}) {
  const exchanges = new Map<string, Exchange>()
  const plain = (body: string, status: number) =>
    new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...lastOne } })

  async function answer(request: Request): Promise<Response> {
    const { pathname, search } = new URL(request.url)
    const path = pathname.match(paths)?.[1]
    if (!path) return plain('', 404)
    const key = request.headers.get(keyHeader) ?? ''
    const tag = o.tagOf(key)
    if (tag === null) return plain(o.expired, 403)
    if (exchanges.size >= maxAtOnce) return plain('', 503)

    const id = crypto.randomUUID()
    const head = Promise.withResolvers<{ status: number; type: string } | null>()
    const sent = request.body?.getReader()
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    const back = writable.getWriter()
    const drop = () => {
      exchanges.delete(id)
      head.resolve(null)
      void back.abort().catch(() => undefined)
      void sent?.cancel().catch(() => undefined)
    }
    back.closed.catch(drop)
    request.signal.addEventListener('abort', drop)
    exchanges.set(id, {
      key,
      drop,
      take: async () => (await sent?.read())?.value ?? null,
      head: (status, type) => head.resolve({ status, type }),
      give: (piece) => back.write(piece),
      end() {
        exchanges.delete(id)
        head.resolve(null)
        void back.close().catch(() => undefined)
      },
    })
    const headers = Object.fromEntries(passed.flatMap((n) => [[n, request.headers.get(n)]].filter(([, v]) => v)))
    o.ask({ exchange: id, tag, method: request.method, path, search, headers })
    const got = await head.promise
    if (!got) return plain('', 502)
    return new Response(readable, {
      status: got.status,
      headers: { 'content-type': got.type, 'cache-control': 'no-store', ...lastOne },
    })
  }

  const server = Bun.serve({ unix: o.socket, idleTimeout: 0, fetch: answer })
  chmodSync(o.socket, 0o600)
  return {
    exchange(id: string): Exchange {
      const found = exchanges.get(id)
      if (!found) throw new TerminalFailure('unknown_transfer')
      return found
    },
    /** What was asked with a key ends with the key. */
    expire(key: string) {
      for (const e of exchanges.values()) if (e.key === key) e.drop()
    },
    close() {
      for (const e of exchanges.values()) e.drop()
      void server.stop(true)
      rmSync(o.socket, { force: true })
    },
  }
}
export type Door = ReturnType<typeof openDoor>

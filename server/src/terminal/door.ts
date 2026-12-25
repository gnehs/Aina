/**
 * The one way from a project's commands to aina: git, for the project's own repo, and pnpm, for packages of
 * npm. The project's proxy hands over whatever is asked of `insideName`, so which project it is comes from
 * the connection and stands in no address. Each command has a key of its own, good until it ends. aina never
 * sees the key: it is told which command asked, and judges that anew.
 */
import { chmodSync, rmSync } from 'node:fs'
import { turns } from '../core/flow'
import { insideName } from '../programs/reach'
import { type Events, TerminalFailure } from './protocol'

export const repoUrl = `http://${insideName}/app.git`
export const npmUrl = `http://${insideName}/npm/`
const keyHeader = 'x-aina-command'
const paths = /^\/app\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/
/** Of what git says about its request, all that matters to the other side. */
const passed = ['content-type', 'content-encoding', 'git-protocol']
const maxAtOnce = 8
/** Of pnpm's, which fetches many files: the rest wait here for their turn, up to so many. */
const npmAtOnce = 6
const npmWaiting = 200

const inConfig = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`

/**
 * What a command's git reads in place of the system's settings. The empty helper takes back the one Apple's git
 * brings along: it would put a command's sign-ins in the keychain of whoever runs Aina, and ask them on the screen.
 */
export const gitSettings = (key: string, proxy: string) => `[http ${inConfig(`http://${insideName}/`)}]
	extraHeader = ${inConfig(`${keyHeader}: ${key}`)}
	proxy = ${inConfig(proxy)}
[init]
	defaultBranch = main
[pull]
	rebase = true
[core]
	quotePath = false
[credential]
	helper =
`

/**
 * What a command's pnpm reads as npm's settings. The key goes to the proxy: pnpm names it with every request
 * there, and with `Authorization` only when it asks for a list of versions, not for a file.
 */
export const npmSettings = (key: string, proxy: string) => `proxy=${proxy.replace('://', `://command:${key}@`)}\n`
const proxyKey = (request: Request) => {
  const [, encoded = ''] = request.headers.get('proxy-authorization')?.match(/^Basic (\S+)$/i) ?? []
  return Buffer.from(encoded, 'base64').toString().split(':')[1] ?? ''
}

type Exchange = {
  /** Whose request it is. */
  readonly key: string
  /** The next piece of what the command sends, or null at its end. */
  readonly take: () => Promise<Uint8Array | null>
  readonly head: (status: number, type: string) => void
  /** Returns once the command has taken it. */
  readonly give: (piece: Uint8Array) => Promise<void>
  readonly end: () => void
  /** Leaves it unfinished, for the command and for aina. */
  readonly drop: () => void
}
type Ask<N extends 'git' | 'npm'> = Omit<Events[N], 'project'>

export function openDoor(o: {
  /** Reached by the project's proxy only. */
  readonly socket: string
  /** Which command a key belongs to, as aina's note of it, or null. */
  readonly tagOf: (key: string) => string | null
  readonly git: (request: Ask<'git'>) => void
  readonly npm: (request: Ask<'npm'>) => void
  /** Puts a line into the output of the command a key belongs to. */
  readonly say: (key: string, note: string) => void
  /** What a command reads whose key no longer counts. */
  readonly expired: string
  /** What it reads that wants more of npm than there is here. */
  readonly onlyPackages: string
}) {
  const exchanges = new Map<string, Exchange>()
  const plain = (body: string, status: number) =>
    new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })

  /** Hands a request on, and answers with what comes back. `ended` is for when nothing more will. */
  async function exchanged(request: Request, key: string, hand: (exchange: string) => void, ended = () => {}) {
    const id = crypto.randomUUID()
    const head = Promise.withResolvers<{ status: number; type: string } | null>()
    const sent = request.body?.getReader()
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    const back = writable.getWriter()
    const over = () => {
      if (exchanges.delete(id)) ended()
      head.resolve(null)
    }
    const drop = () => {
      over()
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
        over()
        void back.close().catch(() => undefined)
      },
    })
    hand(id)
    const got = await head.promise
    if (!got) return plain('', 502)
    return new Response(readable, {
      status: got.status,
      headers: { 'content-type': got.type, 'cache-control': 'no-store' },
    })
  }

  let gits = 0
  async function git(request: Request, path: string, search: string): Promise<Response> {
    const key = request.headers.get(keyHeader) ?? ''
    const tag = o.tagOf(key)
    if (tag === null) return plain(o.expired, 403)
    if (gits >= maxAtOnce) return plain('', 503)
    gits++
    const headers = Object.fromEntries(passed.flatMap((n) => [[n, request.headers.get(n)]].filter(([, v]) => v)))
    const hand = (exchange: string) => o.git({ exchange, tag, method: request.method, path, search, headers })
    return exchanged(request, key, hand, () => gits--)
  }

  const inTurn = turns(npmAtOnce)
  let npms = 0
  function npm(request: Request, path: string, search: string): Response | Promise<Response> {
    const key = proxyKey(request)
    if (o.tagOf(key) === null) return plain(o.expired, 403)
    if (request.method !== 'GET' || search || !path) {
      // pnpm tries a HEAD before some lists by itself, and goes on without: nobody asked for anything else.
      if (request.method !== 'HEAD') o.say(key, o.onlyPackages)
      return plain(o.onlyPackages, 404)
    }
    if (npms >= npmAtOnce + npmWaiting) return plain('', 503)
    npms++
    const answered = Promise.withResolvers<Response>()
    // Its turn is over when the whole answer is there, not when it begins.
    void inTurn(async () => {
      // The command may have ended while this waited, or have been told to stop asking.
      const tag = o.tagOf(key)
      if (request.signal.aborted || tag === null) return answered.resolve(plain(o.expired, 403))
      const accept = request.headers.get('accept')
      await new Promise<void>((ended) => {
        const hand = (exchange: string) => o.npm({ exchange, tag, path, accept })
        answered.resolve(exchanged(request, key, hand, ended))
      })
    }).finally(() => npms--)
    return answered.promise
  }

  function answer(request: Request): Response | Promise<Response> {
    const { pathname, search } = new URL(request.url)
    if (pathname.startsWith('/npm/')) return npm(request, pathname.slice('/npm/'.length), search)
    const path = pathname.match(paths)?.[1]
    return path ? git(request, path, search) : plain('', 404)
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

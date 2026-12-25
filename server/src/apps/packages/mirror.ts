import { turns } from '../../core/flow'
import { text } from '../../core/text'
import { mirrorLimits, packageLimits } from '../limits'
import { isPackageName, isVersion, packageOf, registry } from './names'
import { type NpmFor, Spent } from './npm'

/**
 * npm for a project's own commands, which reach no website by themselves: aina asks in their place, and only
 * for a package's list of versions or one of its files. A command decides nothing about the request but the
 * name, the version and which of the two lists it wants. See docs/decisions/32 for what a name can carry out.
 *
 * `base` is the address the commands know this by; the lists they get name it for every download. Any other
 * answer says in words what is wrong and what to do.
 */
const lists = { short: 'application/vnd.npm.install-v1+json', full: 'application/json' } as const

type Asked = { readonly name: string; readonly file: string | null }

/** `left-pad`, `@scope%2fname` or `<name>/-/<name>-<version>.tgz`, or null for anything else npm has. */
export function askedFor(path: string): Asked | null {
  const plain = path.replace(/^(@[^/%]+)%2f/i, '$1/')
  const name = packageOf(plain)
  if (!isPackageName(name)) return null
  const rest = plain.slice(name.length)
  if (rest === '') return { name, file: null }
  const start = `/-/${name.split('/').at(-1)}-`
  if (!rest.startsWith(start) || !rest.endsWith('.tgz')) return null
  return isVersion(rest.slice(start.length, -'.tgz'.length)) ? { name, file: rest.slice(1) } : null
}

const words = text.terminal.npm
const plain = (status: number, body = '', headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } })

/** The body as it comes, breaking off past `max`. Nothing is asked of npm before whoever reads asks for it. */
function atMost(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let size = 0
  return new ReadableStream<Uint8Array>(
    {
      async pull(c) {
        const { value, done } = await reader.read()
        if (done) return c.close()
        size += value.length
        if (size <= max) return c.enqueue(value)
        await reader.cancel().catch(() => undefined)
        c.error(new Error('npm sent more than a package may have'))
      },
      cancel: (why) => reader.cancel(why),
    },
    { highWaterMark: 0 },
  )
}

async function upTo(body: ReadableStream<Uint8Array>, max: number): Promise<Buffer<ArrayBuffer> | null> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of body) {
    size += part.length
    if (size > max) return null
    parts.push(part)
  }
  return Buffer.concat(parts)
}

export function createMirror(o: { readonly npm: NpmFor; readonly base: string }) {
  const inTurn = turns(mirrorLimits.atOnce)

  /** One GET. `path` is what follows `base`, still encoded, without a query: there is no way to give one. */
  return async (project: string, path: string, accept: string | null): Promise<Response> => {
    const asked = askedFor(path)
    // How a package was published, which pnpm asks for by itself and does without. Nothing to tell anyone.
    if (path.startsWith('-/npm/v1/attestations/')) return plain(404)
    if (!asked) return plain(404, words.noPath(path.slice(0, 100)))
    const { name, file } = asked
    const list = accept?.includes(lists.short) ? lists.short : lists.full
    const at = file ? `${name}/${file}` : name.replace('/', '%2f')
    const fetched = async (): Promise<Response> => {
      const signal = AbortSignal.timeout(mirrorLimits.timeoutMs)
      const res = await o.npm(project, at, { signal, ...(file ? {} : { accept: list }) })
      if (res.status === 404) {
        const version = file?.slice(`-/${name.split('/').at(-1)}-`.length, -'.tgz'.length)
        return plain(404, version ? words.noFile(name, version) : words.notThere(name))
      }
      if (!res.ok || !res.body) return plain(502, words.unreachable)
      const most = file ? packageLimits.tarballBytes : mirrorLimits.listBytes
      const tooBig = () => plain(413, words.tooBig(name, most / 1024 / 1024))
      if (file) {
        // A package's file is never whole in here: there are as many of them as commands ask for.
        if (Number(res.headers.get('content-length')) > most) {
          void res.body.cancel().catch(() => undefined)
          return tooBig()
        }
        return new Response(atMost(res.body, most), { headers: { 'content-type': 'application/octet-stream' } })
      }
      const body = await upTo(res.body, most)
      if (!body) return tooBig()
      // A quote inside anything a package's author wrote is escaped, so this is only ever the field itself.
      const here = body.toString('utf8').replaceAll(`"tarball":"${registry}/`, `"tarball":"${o.base}`)
      return new Response(here, { headers: { 'content-type': list } })
    }
    return inTurn(fetched).catch((e) =>
      e instanceof Spent
        ? // Not 429: pnpm would ask twice more before it says anything.
          plain(403, words.spent[e.why](Math.ceil(e.seconds / 60)))
        : plain(502, words.unreachable),
    )
  }
}
export type Mirror = ReturnType<typeof createMirror>

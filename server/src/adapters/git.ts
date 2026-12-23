import { createReadStream, createWriteStream } from 'node:fs'
import { open as openFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { gunzipSync } from 'node:zlib'
import { zero } from '../apps/git'
import { pushLimits } from '../apps/limits'
import { flush, pkt, readCommands, side } from '../apps/pktline'
import type { Apps } from '../apps/service'
import type { Session } from '../core/actor'
import { mainBranch } from '../core/apps'
import type { ProjectId } from '../core/ids'
import { ProjectIdSchema } from '../core/schema'
import { text } from '../core/text'
import { withinBodyLimit } from './body'

const t = text.apps.git
const MB = 1024 * 1024
/** What a clone asks for is a list of commits it has. */
const fetchBytes = 4 * MB
const mainRef = `refs/heads/${mainBranch}`

const plain = (body: string, status: number, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } })
const typed = (body: string | ReadableStream<Uint8Array>, type: string) =>
  new Response(body, { headers: { 'content-type': `application/x-${type}`, 'cache-control': 'no-store' } })

/** git asks for a password only after this, and sends the token as one. */
export const gitLoginRequired = () => plain(t.loginRequired, 401, { 'www-authenticate': 'Basic realm="Aina"' })
/** A repo that is not there and one this caller may not use are the same. */
const notFound = () => plain(t.notFound, 404)

/** Streams a push to disk, up to the limit, while whoever sends it may. Its first section is small; what follows is the pack. */
async function receive(
  body: ReadableStream<Uint8Array> | null,
  path: string,
  ended: AbortSignal,
  still: () => boolean,
): Promise<'ok' | 'too_big' | 'gone' | 'lost'> {
  const file = createWriteStream(path)
  const reader = body?.getReader()
  const cancel = () => void reader?.cancel().catch(() => undefined)
  ended.addEventListener('abort', cancel)
  const closed = () => new Promise<void>((resolve) => file.end(resolve))
  let size = 0
  try {
    while (reader) {
      const { value, done } = await reader.read()
      if (ended.aborted) return 'gone'
      if (!still()) {
        cancel()
        return 'lost'
      }
      if (done) break
      size += value.length
      if (size > pushLimits.packBytes) {
        cancel()
        return 'too_big'
      }
      if (!file.write(value)) await new Promise<void>((resolve) => file.once('drain', resolve))
    }
    return 'ok'
  } catch {
    return 'gone'
  } finally {
    await closed()
  }
}

/** Splits what arrived into the commands and a file with only the pack in it. */
async function split(path: string, dir: string) {
  const file = await openFile(path)
  try {
    const head = Buffer.alloc(64 * 1024)
    const { bytesRead } = await file.read(head, 0, head.length, 0)
    const request = readCommands(head.subarray(0, bytesRead))
    if (!request) return null
    if ((await file.stat()).size === request.end) return { request, pack: null }
    const target = join(dir, 'pack')
    // Not Bun.write of a slice: Bun writes the whole file, whatever the slice says.
    await pipeline(createReadStream(path, { start: request.end }), createWriteStream(target))
    return { request, pack: target }
  } finally {
    await file.close()
  }
}

/** Git's own HTTP protocol, for the repos of agents' web pages: clone, pull and push. */
export function createGitRoutes(apps: Apps) {
  const { code } = apps

  async function push(session: Session, id: ProjectId, request: Request): Promise<Response> {
    const may = code.mayPush(session, id)
    if (may === null) return notFound()
    if (may === 'read_only') return plain(`${t.readOnly}\n`, 403)
    if (may === 'busy') return plain(`${t.busy}\n`, 503)
    const { dir, ended } = code.landing(id)
    const done = () => code.discard(id, dir)
    const arrived = await receive(request.body, join(dir, 'body'), ended, () => code.reads(session, id))
    if (arrived !== 'ok') {
      done()
      if (ended.aborted || arrived === 'lost') return notFound()
      return arrived === 'gone'
        ? new Response(null, { status: 400 })
        : plain(`${t.tooBig(pushLimits.packBytes / MB)}\n`, 413)
    }
    const parts = await split(join(dir, 'body'), dir).catch((e) => {
      if (ended.aborted) return 'gone' as const
      throw e
    })
    if (parts === 'gone') {
      done()
      return notFound()
    }
    // Before a large push git sends an empty one, to see whether it is let in.
    if (!parts || parts.request.commands.length === 0) {
      done()
      return typed('', 'git-receive-pack-result')
    }
    const { commands } = parts.request
    const report = (lines: readonly string[]) => Buffer.concat([...lines.map((l) => pkt(`${l}\n`)), flush])
    const refused = (why: string) => report(['unpack ok', ...commands.map((c) => `ng ${c.ref} ${why}`)])
    const [command] = commands
    const why = commands.length > 1 || command?.ref !== mainRef ? t.onlyMain : command.to === zero ? t.noDelete : null

    const stream = new ReadableStream<Uint8Array>({
      async start(c) {
        const send = (b: Uint8Array) => {
          try {
            c.enqueue(b)
          } catch {
            // Whoever pushed has left. What they pushed is in, and still gets built.
          }
        }
        // The build goes on without whoever may not see the project any more.
        const say = (line: string) => code.reads(session, id) && send(side(2, `${line}\n`))
        try {
          if (why !== null || !command) send(side(1, refused(why ?? t.onlyMain)))
          else {
            const wanted = { from: command.from === zero ? null : command.from, to: command.to, pack: parts.pack, dir }
            const r = await code.push(
              session,
              id,
              wanted,
              () => send(side(1, report(['unpack ok', `ok ${mainRef}`]))),
              say,
            )
            if (!r.ok) send(side(1, refused(r.why)))
          }
        } catch (e) {
          console.error('git push: unexpected error', e)
          send(side(1, refused(text.errors.internal)))
        } finally {
          done()
        }
        send(flush)
        try {
          c.close()
        } catch {
          // Already closed by the other side.
        }
      },
    })
    return typed(stream, 'git-receive-pack-result')
  }

  async function fetch(session: Session, id: ProjectId, given: Request, protocol: string | null): Promise<Response> {
    const request = await withinBodyLimit(given, fetchBytes)
    if (request instanceof Response) return request
    let body = Buffer.from(await request.arrayBuffer())
    if (given.headers.get('content-encoding') === 'gzip') {
      try {
        body = gunzipSync(body, { maxOutputLength: fetchBytes })
      } catch {
        return plain('', 400)
      }
    }
    const answer = code.fetch(session, id, body, protocol)
    if (answer === null) return notFound()
    return answer === 'busy' ? plain(`${t.busy}\n`, 503) : typed(answer, 'git-upload-pack-result')
  }

  return async (session: Session, request: Request, repo: string, path: string): Promise<Response> => {
    const id = ProjectIdSchema.safeParse(repo.replace(/\.git$/, ''))
    if (!id.success) return notFound()
    const asked = request.headers.get('git-protocol')
    const protocol = asked && /^version=[0-9]$/.test(asked) ? asked : null
    const service = new URL(request.url).searchParams.get('service')
    if (request.method === 'GET' && path === 'info/refs') {
      if (service !== 'git-upload-pack' && service !== 'git-receive-pack') return notFound()
      const answer = await code.refs(session, id.data, service, protocol)
      return answer ? typed(answer.body as ReadableStream, `${service}-advertisement`) : notFound()
    }
    if (request.method === 'POST' && path === 'git-receive-pack') return push(session, id.data, request)
    if (request.method === 'POST' && path === 'git-upload-pack') return fetch(session, id.data, request, protocol)
    return notFound()
  }
}

/** What a server in development says, made fit for an app's page (docs/decisions/38-app-dev-server.md). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { devLimits } from '../core/dev-limits'

/**
 * Before every script, whoever wrote it: in a build the platform puts this first in the one bundle there
 * is, and here any file of the project can be a script of its own, in a frame inside the page as well.
 */
const nothing = Buffer.alloc(0)
const closed = Buffer.from(
  new Bun.Transpiler({ loader: 'ts', minifyWhitespace: true })
    .transformSync(readFileSync(join(import.meta.dir, '..', '..', '..', 'sdk', 'src', 'closed.ts'), 'utf8'))
    .replaceAll('\n', ''),
)

/** What may be there, by what the server calls it. A browser runs nothing that is called anything else. */
const script = /^(?:text|application)\/javascript$/
const written = /^(?:text\/css|application\/json)$/
const media = /^(?:image|font|audio|video)\/[a-z0-9.+-]+$/

/**
 * `base` in what is written becomes `keyed`, where the page may load it from. On one line with what the
 * file begins with, so its lines keep their numbers. null: that makes it larger than an answer may be.
 */
export function forPage(said: { type: string; body: Buffer }, base: string, keyed: string) {
  const type = said.type.split(';')[0]?.trim().toLowerCase() ?? ''
  if (script.test(type) || written.test(type)) {
    const body = readdressed(said.body, base, keyed, script.test(type) ? closed : nothing)
    return body && { type: `${type}; charset=utf-8`, body }
  }
  return { type: media.test(type) ? type : 'application/octet-stream', body: said.body }
}

/** Counted before anything is made of it: a file of nothing but addresses grows to several times its size. */
function readdressed(body: Buffer, from: string, to: string, first: Buffer): Buffer | null {
  const places: number[] = []
  let size = first.length + body.length
  for (let i = body.indexOf(from); i >= 0; i = body.indexOf(from, i + from.length)) {
    size += to.length - from.length
    if (size > devLimits.bodyBytes) return null
    places.push(i)
  }
  const out = Buffer.allocUnsafe(size)
  let at = first.copy(out)
  let done = 0
  for (const i of places) {
    at += body.copy(out, at, done, i)
    at += out.write(to, at)
    done = i + from.length
  }
  body.copy(out, at, done)
  return out
}

/** The modules a page starts with, as `aina-dev` serves them (app-kit/bin/aina-dev). */
export const devStart = ['@vite/client', '@aina/start'] as const
/** Vite names what it speaks over a WebSocket; nothing else of a project's is listened to. */
export const isDevProtocol = (name: string | null): name is string => name === 'vite-hmr' || name === 'vite-ping'

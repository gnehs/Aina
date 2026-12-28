/** What a server in development says, made fit for an app's page (docs/decisions/38-app-dev-server.md). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { colorsOf } from '../core/covers'
import { devLimits } from '../core/dev-limits'
import type { NodeId } from '../core/ids'
import type { Look, LookWish } from '../core/looks'
import { z } from '../core/schema'
import { ManifestSchema } from './manifest'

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

/** aina.json in the working folder, as `aina-dev` serves it. */
export const devManifest = '@aina/look'
const manifestBytes = 64 * 1024
const lookSaid = z.object({ look: z.unknown().optional(), cover: z.unknown().optional() })

/**
 * The look of a page in development goes by aina.json as it is in the working folder now, so that an app can be
 * moved to another one with its page in view. Only the look: what the page may read is what a build declares.
 * The project's server says it, so it is read as anything else from there. null, or anything that cannot be
 * made out: `tool`.
 */
export function workingLook(node: NodeId, said: Buffer | null): Look {
  let json: unknown = null
  try {
    if (said && said.length <= manifestBytes) json = JSON.parse(said.toString('utf8'))
  } catch {
    // Half saved, or an `aina-dev` that serves something else here.
  }
  const { look, cover } = lookSaid.safeParse(json).data ?? {}
  const wish: LookWish = ManifestSchema.shape.look.safeParse(look).data ?? { style: 'tool' }
  const color = z.object({ color: ManifestSchema.shape.cover.unwrap().shape.color }).safeParse(cover).data?.color
  return {
    style: wish.style,
    density: wish.density ?? null,
    color: colorsOf(node, { look: wish, ...(color && { cover: { color } }) }).page,
  }
}

/** The modules a page starts with, as `aina-dev` serves them (app-kit/bin/aina-dev). */
export const devStart = ['@vite/client', '@aina/start'] as const
/** Vite names what it speaks over a WebSocket; nothing else of a project's is listened to. */
export const isDevProtocol = (name: string | null): name is string => name === 'vite-hmr' || name === 'vite-ping'

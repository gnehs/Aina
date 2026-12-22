/** What a server in development says, made fit for an app's page (docs/decisions/38-app-dev-server.md). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Before every script, whoever wrote it: in a build the platform puts this first in the one bundle there
 * is, and here any file of the project can be a script of its own, in a frame inside the page as well.
 */
const closed = new Bun.Transpiler({ loader: 'ts', minifyWhitespace: true })
  .transformSync(readFileSync(join(import.meta.dir, '..', '..', '..', 'sdk', 'src', 'closed.ts'), 'utf8'))
  .replaceAll('\n', '')

/** What may be there, by what the server calls it. A browser runs nothing that is called anything else. */
const script = /^(?:text|application)\/javascript$/
const written = /^(?:text\/css|application\/json)$/
const media = /^(?:image|font|audio|video)\/[a-z0-9.+-]+$/

/**
 * `base` in what is written becomes `keyed`, where the page may load it from. On one line with what the
 * file begins with, so its lines keep their numbers.
 */
export function forPage(said: { type: string; body: Buffer }, base: string, keyed: string) {
  const type = said.type.split(';')[0]?.trim().toLowerCase() ?? ''
  if (script.test(type) || written.test(type)) {
    const text = said.body.toString('utf8').replaceAll(base, keyed)
    return { type: `${type}; charset=utf-8`, body: script.test(type) ? `${closed}${text}` : text }
  }
  return { type: media.test(type) ? type : 'application/octet-stream', body: new Uint8Array(said.body) }
}

/** The modules a page starts with, as `aina-dev` serves them (app-kit/bin/aina-dev). */
export const devStart = ['@vite/client', '@aina/start'] as const
/** Vite names what it speaks over a WebSocket; nothing else of a project's is listened to. */
export const isDevProtocol = (name: string | null): name is string => name === 'vite-hmr' || name === 'vite-ping'

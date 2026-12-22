/**
 * The child's end of the socket pair (wire.ts). Reading and writing wait: while a job runs there is
 * nothing else for the child to do, and `read` and `write` are the only calls it needs for it once it is
 * locked in (confine.ts).
 */
import { read, readSync, writeSync } from 'node:fs'
import { type FromChild, headOf, lengths, type ToChild } from './wire'

/** pool.ts hands it over as the first one after stdin, stdout and stderr. */
const fd = 3

export type FromServer = { readonly header: ToChild; readonly body: Buffer }

function fill(into: Buffer, from: number): Buffer {
  for (let at = from; at < into.length; ) {
    const n = readSync(fd, into, at, into.length - at, null)
    // The server is gone.
    if (n === 0) process.exit(0)
    at += n
  }
  return into
}

function rest(start: Buffer, have: number): FromServer {
  const sizes = fill(start, have)
  const header = JSON.parse(fill(Buffer.allocUnsafe(sizes.readUInt32BE(0)), 0).toString('utf8')) as ToChild
  return { header, body: fill(Buffer.allocUnsafe(sizes.readUInt32BE(4)), 0) }
}

/** The next frame, now. */
export const nextNow = (): FromServer => rest(Buffer.allocUnsafe(lengths), 0)

/** The next frame, whenever it comes: what the last job left behind is cleaned up meanwhile. */
export const next = (): Promise<FromServer> =>
  new Promise((resolve, reject) => {
    const start = Buffer.allocUnsafe(lengths)
    read(fd, start, 0, lengths, null, (e, n) => {
      if (e) return reject(e)
      if (n === 0) process.exit(0)
      resolve(rest(start, n))
    })
  })

export function say(header: FromChild, body: Uint8Array = new Uint8Array(0)): void {
  for (const part of [headOf(header, body.length), body]) {
    for (let at = 0; at < part.length; ) at += writeSync(fd, part, at, part.length - at)
  }
}

/**
 * The files a job may use. A child can open nothing itself, so it asks the server, which answers for the
 * paths named with the job and for the folders of the isolate (`JobFiles` and `folders` in pool.ts) and for
 * nothing else. What a job makes goes the same way out. Only inside a child, while a job runs.
 */
import { Writable } from 'node:stream'
import { nextNow, say } from './channel'
import type { FromChild } from './wire'

function ask(question: FromChild, body?: Uint8Array): Buffer {
  say(question, body)
  const { header, body: answer } = nextNow()
  if (header.type !== 'answer' || !header.ok) throw new Error(`isolate: refused to ${JSON.stringify(question)}`)
  return answer
}

export const readGiven = (path: string): Buffer => ask({ type: 'read', path })

/** The real path of what `specifier` means to a file in the folder `from`, as Bun finds modules. */
export const resolveGiven = (specifier: string, from: string): string =>
  ask({ type: 'resolve', specifier, from }).toString('utf8')

const perWrite = 1024 * 1024

/** The job's one output file, from its start. */
export function outputFile(): Writable {
  let held: Buffer[] = []
  let size = 0
  const flush = () => {
    const all = Buffer.concat(held)
    held = []
    size = 0
    for (let at = 0; at < all.length; at += perWrite) ask({ type: 'write' }, all.subarray(at, at + perWrite))
  }
  return new Writable({
    write(chunk: Buffer, _, done) {
      held.push(chunk)
      size += chunk.length
      if (size >= perWrite) flush()
      done()
    },
    final(done) {
      flush()
      // An empty file is a file too.
      ask({ type: 'write' })
      done()
    },
  })
}

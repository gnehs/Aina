/**
 * A child with as many threads as a machine with very many processors gives it: the list it locks itself in
 * with grows with them (isolate/seccomp.ts). They are the system's own, which cost next to nothing.
 */
import { dlopen, ptr } from 'bun:ffi'
import { readdirSync } from 'node:fs'
import { serve } from '../isolate/serve'

const more = 300

function startThreads() {
  const name = process.arch === 'arm64' ? '/lib/ld-musl-aarch64.so.1' : '/lib/ld-musl-x86_64.so.1'
  for (const from of ['libc.so.6', name]) {
    try {
      const { pthread_create, dlsym } = dlopen(from, {
        dlsym: { args: ['ptr', 'ptr'], returns: 'ptr' },
        pthread_create: { args: ['ptr', 'ptr', 'ptr', 'ptr'], returns: 'i32' },
      }).symbols
      const pause = dlsym(null, ptr(Buffer.from('pause\0')))
      const id = new BigUint64Array(1)
      for (let i = 0; i < more; i++) if (pthread_create(ptr(id), null, pause, null) !== 0) throw new Error('no thread')
      return
    } catch (e) {
      if (from === name) throw e
    }
  }
}

if (process.platform === 'linux') startThreads()
const threads = process.platform === 'linux' ? readdirSync('/proc/self/task').length : 0

export const jobs = { threads: (_: null) => threads }

await serve(jobs)

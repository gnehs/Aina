/**
 * A machine on which no child can lock itself in, for tests of what Aina does there: the command of
 * `withoutLocks(command)` runs as always, but the system refuses the one call that would do it. Or, on Linux
 * only, `pretended`: it says it did what was asked, and did nothing.
 */
import { dlopen, ptr } from 'bun:ffi'

export const withoutLocks = (command: readonly string[], how: 'refused' | 'pretended' = 'refused'): string[] =>
  process.platform === 'darwin'
    ? // One sandbox cannot be entered from inside another.
      ['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)', ...command]
    : [process.execPath, import.meta.path, how, ...command]

/** seccomp: only `seccomp` itself fails, with EPERM (1) as under a container's own list without it. Or with 0, which is success. */
function answerSeccomp(error: 0 | 1) {
  const x64 = process.arch === 'x64'
  const steps = [
    [0x20, 0, 0, 0],
    [0x15, 0, 1, x64 ? 317 : 277],
    [0x06, 0, 0, 0x00050000 | error],
    [0x06, 0, 0, 0x7fff0000],
  ]
  const filter = Buffer.alloc(steps.length * 8)
  for (const [i, [code = 0, yes = 0, no = 0, value = 0]] of steps.entries()) {
    filter.writeUInt16LE(code, i * 8)
    filter.writeUInt8(yes, i * 8 + 2)
    filter.writeUInt8(no, i * 8 + 3)
    filter.writeUInt32LE(value, i * 8 + 4)
  }
  const program = Buffer.alloc(16)
  program.writeUInt16LE(steps.length, 0)
  program.writeBigUInt64LE(BigInt(ptr(filter)), 8)
  const names = ['libc.so.6', x64 ? '/lib/ld-musl-x86_64.so.1' : '/lib/ld-musl-aarch64.so.1']
  for (const name of names) {
    try {
      const { prctl } = dlopen(name, { prctl: { args: ['i32', 'u64', 'u64', 'u64', 'u64'], returns: 'i32' } }).symbols
      if (prctl(38, 1n, 0n, 0n, 0n) || prctl(22, 2n, BigInt(ptr(program)), 0n, 0n)) throw new Error('no filter')
      return
    } catch (e) {
      if (name === names.at(-1)) throw e
    }
  }
}

if (import.meta.main) {
  answerSeccomp(process.argv[2] === 'pretended' ? 0 : 1)
  const child = Bun.spawn(process.argv.slice(3), { stdio: ['inherit', 'inherit', 'inherit'] })
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => child.kill(signal))
  process.exit(await child.exited)
}

/** The few C functions a child needs to lock itself in (confine.ts) and to try the lock (attempts.ts). */
import { dlopen, ptr, read } from 'bun:ffi'

const mac = process.platform === 'darwin'

const shared = {
  socket: { args: ['i32', 'i32', 'i32'], returns: 'i32' },
  connect: { args: ['i32', 'ptr', 'u32'], returns: 'i32' },
  system: { args: ['ptr'], returns: 'i32' },
} as const

/** Where glibc (Debian) and musl (Alpine) keep it. */
const linuxNames = [
  'libc.so.6',
  process.arch === 'arm64' ? '/lib/ld-musl-aarch64.so.1' : '/lib/ld-musl-x86_64.so.1',
] as const

function openLinux() {
  for (const name of linuxNames) {
    try {
      return dlopen(name, {
        ...shared,
        syscall: { args: ['i64', 'i64', 'i64', 'i64', 'i64', 'i64'], returns: 'i64' },
        prctl: { args: ['i32', 'u64', 'u64', 'u64', 'u64'], returns: 'i32' },
        sysconf: { args: ['i32'], returns: 'i64' },
        __errno_location: { args: [], returns: 'ptr' },
      }).symbols
    } catch {
      // The other kind of Linux.
    }
  }
  return null
}

const openMac = () =>
  dlopen('/usr/lib/libSystem.B.dylib', {
    ...shared,
    sandbox_init: { args: ['ptr', 'u64', 'ptr'], returns: 'i32' },
    __error: { args: [], returns: 'ptr' },
  }).symbols

export const linux = process.platform === 'linux' ? openLinux() : null
export const darwin = mac ? openMac() : null

/** Why the last call failed. */
export function errno(): number {
  const at = linux?.__errno_location() ?? darwin?.__error()
  return at ? read.i32(at) : 0
}

/** Whether another program could be started and ran. */
export const runs = () => (linux ?? darwin)?.system(ptr(Buffer.from(':\0'))) === 0

export const EPERM = 1

/** Whether anything but a refusal came of a socket to this machine. For UDP that is all there is before sending. */
export function connects(kind: 'tcp' | 'udp', port: number): boolean {
  const libc = linux ?? darwin
  if (!libc) return false
  const [internet, stream, datagram] = [2, 1, 2]
  const address = Buffer.alloc(16)
  if (mac) address.set([address.length, internet])
  else address.writeUInt16LE(internet)
  address.writeUInt16BE(port, 2)
  address.set([127, 0, 0, 1], 4)
  const s = libc.socket(internet, kind === 'tcp' ? stream : datagram, 0)
  return (s >= 0 && libc.connect(s, ptr(address), address.length) === 0) || errno() !== EPERM
}

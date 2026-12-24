/**
 * The backend program's own entry. It runs in the terminal's container, beside the terminal program and
 * apart from it (compose, the image's command), or on a Mac started by aina, in which case it ends when
 * aina does. The same file also is what runs in each process of an app.
 */
export {}

const [, entry = '', job, first = ''] = process.argv

if (job === '--run') {
  const { runProcess } = await import('./boot')
  await runProcess(first)
} else {
  const { existsSync, mkdirSync, readdirSync, statSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { dirname, join } = await import('node:path')
  const { untilStopped } = await import('../programs/serve')
  const { reader } = await import('./config')
  const { startHost } = await import('./host')
  const { createLinux } = await import('./linux')
  const { createMacos } = await import('./macos')
  const { env } = process
  // Beside aina, in the folder it shares with the terminal program.
  const socket =
    env.AINA_BACKEND_SOCKET || (env.AINA_TERMINAL_SOCKET ? join(dirname(env.AINA_TERMINAL_SOCKET), 'b.sock') : '')
  if (!socket) throw new Error('AINA_BACKEND_SOCKET or AINA_TERMINAL_SOCKET is required')
  mkdirSync(dirname(socket), { recursive: true, mode: 0o700 })
  const self = [process.execPath, entry] as const
  const runtime = env.AINA_BACKEND_RUNTIME || join(process.platform === 'linux' ? '/run' : tmpdir(), 'aina-backend')
  // Beside it, one file system for each process there may be: compose.yaml.
  const temporary = `${runtime}-tmp`
  const sandbox =
    process.platform === 'darwin'
      ? createMacos({ self, ainaSocket: socket, agreed: env.AINA_TERMINAL === 'macos' })
      : createLinux({
          runtime,
          temporary: () =>
            existsSync(temporary) ? readdirSync(temporary).map((name) => join(temporary, name, 'own')) : [],
          self,
          ainaSocket: socket,
          // The folder they share says who aina is.
          aina: () => {
            const { uid, gid } = statSync(dirname(socket))
            return [uid, gid]
          },
          log: console.error,
        })
  const host = await startHost({ socket, read: reader(env) }, sandbox)
  untilStopped(host)
}

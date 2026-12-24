/**
 * The backend program's own entry. It runs in the terminal's container, beside the terminal program and
 * apart from it (compose, the image's command), or on a Mac started by aina, in which case it ends when
 * aina does. The same file also is what runs in each process of an app.
 */
export {}

const [, entry = '', job, first = ''] = process.argv

if (job === '--run') {
  // Without /proc Bun starts in another way, and adds what it would tell a script of a package.
  const { env } = process
  for (const name of Object.keys(env)) if (name === 'NODE' || name.startsWith('npm_')) delete env[name]
  const { runProcess } = await import('./boot')
  await runProcess(first)
} else {
  const { existsSync, mkdirSync, readdirSync, statSync } = await import('node:fs')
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
  // compose.yaml gives each process there may be a file system of its own in here.
  const places = env.AINA_BACKEND_RUNTIME || '/usr/aina'
  const temporary = join(places, 'tmp')
  const sandbox =
    process.platform === 'darwin'
      ? createMacos({ self, ainaSocket: socket, agreed: env.AINA_TERMINAL === 'macos' })
      : createLinux({
          runtime: join(places, 'run'),
          temporary: () =>
            existsSync(temporary) ? readdirSync(temporary).map((name) => join(temporary, name, 'own')) : [],
          root: '/usr',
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

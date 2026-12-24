/** The backend program and the terminal program side by side, as in the terminal's container. */
import { join } from 'node:path'
import { hostConfig } from '../terminal/config'
import { startHost as startTerminal } from '../terminal/host'
import { createLink } from '../terminal/link'
import { createLinux } from '../terminal/linux'
import { startedBackend } from './backend'
import { toolsFor } from './terminal'

/** Linux with the rights of compose.yaml only: `bun run --cwd server test:terminal`. */
export const contained = process.platform === 'linux' && process.getuid?.() === 0 && !!process.env.AINA_TERMINAL_TEST
export const AINA = 1000

export async function startedBeside(dir: string, over: Parameters<typeof startedBackend>[0] = {}) {
  const b = await startedBackend(over, { dir, aina: AINA })
  const places = { workspaces: join(dir, 'workspaces'), socket: join(dir, 'sock', 't.sock') }
  const config = hostConfig(
    { AINA_ORIGIN: 'http://aina.test:3000', AINA_TERMINAL_KIT: process.env.AINA_TERMINAL_KIT },
    { ...places, self: [process.execPath, join(import.meta.dir, '..', 'terminal', 'main.ts')] },
  )
  const own = { ...config, runtime: join(dir, 'trun') }
  const terminal = await startTerminal(own, createLinux({ ...own, log: console.error }))
  const link = createLink(
    { socket: own.socket, ownSocket: '', workspaces: '', told: () => ({ set: {}, origins: '' }), env: {} },
    () => undefined,
  )
  return {
    ...b,
    ...toolsFor(link),
    async stop() {
      await link.stop()
      await terminal.stop()
      await b.stop()
    },
  }
}

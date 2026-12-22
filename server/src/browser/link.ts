/** aina's end of the browser program's socket. */
import { join } from 'node:path'
import type { OpenedAddress } from '../core/reach'
import { createLink as createProgramLink, type Answer as ProgramAnswer } from '../programs/link'
import type { BrowserEvent, Events, Requests } from './protocol'

export type LinkOptions = {
  /** Where the browser program listens on its own, or null to start one. */
  readonly socket: string | null
  readonly ownSocket: string
  readonly users: string
  /** What Aina answers to, as in AINA_ORIGIN: the browser must not open it. */
  readonly origins: string
  readonly env: Readonly<Record<string, string | undefined>>
  /** What an admin opened inside the network, told to the program each time it is reached. */
  readonly opened?: () => readonly OpenedAddress[]
}

const passed = ['PATH', 'HOME', 'TMPDIR', 'TZ', 'XDG_RUNTIME_DIR', 'FONTCONFIG_PATH', 'LIBVA_DRIVER_NAME']
const settings = (k: string) =>
  k.startsWith('AINA_BROWSER') || ['AINA_CHROMIUM', 'AINA_APP_ORIGIN', 'AINA_DNS', 'AINA_PORT'].includes(k)

export function createLink(opts: LinkOptions, onEvent: (e: BrowserEvent, body: Buffer) => void) {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(opts.env)) if (v && (passed.includes(k) || settings(k))) env[k] = v
  return createProgramLink<Requests, Events>(
    {
      socket: opts.socket,
      ownSocket: opts.ownSocket,
      entry: join(import.meta.dir, 'main.ts'),
      env: {
        ...env,
        AINA_BROWSER_SOCKET: opts.ownSocket,
        AINA_BROWSER_USERS: opts.users,
        AINA_ORIGIN: opts.origins,
      },
      greeting: () => [{ name: 'open_addresses', input: { addresses: opts.opened?.() ?? [] } }],
    },
    onEvent,
  )
}
export type Answer<N extends keyof Requests> = ProgramAnswer<Requests, N>
export type Link = ReturnType<typeof createLink>

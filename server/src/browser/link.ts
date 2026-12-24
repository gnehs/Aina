/** aina's end of the browser program's socket. */
import { join } from 'node:path'
import type { OpenedAddress } from '../core/reach'
import { envFor, type Told } from '../programs/config'
import { createLink as createProgramLink, type Answer as ProgramAnswer } from '../programs/link'
import type { BrowserEvent, Events, Requests } from './protocol'

export type LinkOptions = {
  /** Where the browser program listens on its own, or null to start one. */
  readonly socket: string | null
  readonly ownSocket: string
  readonly users: string
  /** The settings an admin changed, and what Aina answers to: said to the program each time it is reached. */
  readonly told: () => Told
  readonly env: Readonly<Record<string, string | undefined>>
  /** What an admin opened inside the network, told to the program each time it is reached. */
  readonly opened?: () => readonly OpenedAddress[]
}

const passed = [
  ...['PATH', 'HOME', 'TMPDIR', 'XDG_RUNTIME_DIR', 'FONTCONFIG_PATH', 'LIBVA_DRIVER_NAME'],
  ...['AINA_CHROMIUM', 'AINA_H264', 'AINA_BROWSER_ALLOW_PRIVATE', 'AINA_PORT'],
]

export function createLink(opts: LinkOptions, onEvent: (e: BrowserEvent, body: Buffer) => void, onClose?: () => void) {
  return createProgramLink<Requests, Events>(
    {
      socket: opts.socket,
      ownSocket: opts.ownSocket,
      entry: join(import.meta.dir, 'main.ts'),
      env: {
        ...envFor('browser', opts.env, passed),
        AINA_BROWSER_SOCKET: opts.ownSocket,
        AINA_BROWSER_USERS: opts.users,
      },
      greeting: () => [
        { name: 'configure', input: opts.told() },
        { name: 'open_addresses', input: { addresses: opts.opened?.() ?? [] } },
      ],
    },
    onEvent,
    onClose,
  )
}
export type Answer<N extends keyof Requests> = ProgramAnswer<Requests, N>
export type Link = ReturnType<typeof createLink>

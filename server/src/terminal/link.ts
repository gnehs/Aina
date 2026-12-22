/** aina's end of the terminal program's socket. */
import { join } from 'node:path'
import { createLink as createProgramLink, type Answer as ProgramAnswer } from '../programs/link'
import type { Events, Requests, TerminalEvent } from './protocol'

export type LinkOptions = {
  /** Where the terminal program listens on its own, or null to start one: a Mac only. */
  readonly socket: string | null
  readonly ownSocket: string
  readonly workspaces: string
  /** What Aina answers to, as in AINA_ORIGIN: no command may reach it. */
  readonly origins: string
  readonly env: Readonly<Record<string, string | undefined>>
}

const passed = ['PATH', 'HOME', 'TMPDIR', 'TZ', 'AINA_APP_ORIGIN', 'AINA_DNS', 'AINA_BROWSER_DNS', 'AINA_PORT']

export function createLink(
  opts: LinkOptions,
  onEvent: (e: TerminalEvent, body: Buffer) => void,
  onClose: () => void = () => undefined,
) {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(opts.env)) {
    if (v && (passed.includes(k) || k.startsWith('AINA_TERMINAL_'))) env[k] = v
  }
  return createProgramLink<Requests, Events>(
    {
      socket: opts.socket,
      ownSocket: opts.ownSocket,
      entry: join(import.meta.dir, 'main.ts'),
      env: {
        ...env,
        AINA_TERMINAL_SOCKET: opts.ownSocket,
        AINA_TERMINAL_WORKSPACES: opts.workspaces,
        AINA_ORIGIN: opts.origins,
      },
    },
    onEvent,
    onClose,
  )
}
export type Answer<N extends keyof Requests> = ProgramAnswer<Requests, N>
export type Link = ReturnType<typeof createLink>

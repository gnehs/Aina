/** aina's end of the terminal program's socket. */
import { join } from 'node:path'
import { envFor, type Told } from '../programs/config'
import { createLink as createProgramLink, type Answer as ProgramAnswer } from '../programs/link'
import type { Events, Requests, TerminalEvent } from './protocol'

export type LinkOptions = {
  /** Where the terminal program listens on its own, or null to start one: a Mac only. */
  readonly socket: string | null
  readonly ownSocket: string
  readonly workspaces: string
  /** The settings an admin changed, and what Aina answers to: said to the program each time it is reached. */
  readonly told: () => Told
  readonly env: Readonly<Record<string, string | undefined>>
}

const passed = [
  ...['PATH', 'HOME', 'TMPDIR', 'AINA_PORT'],
  ...['AINA_TERMINAL_RUNTIME', 'AINA_TERMINAL_KIT', 'AINA_TERMINAL_ALLOW_PRIVATE'],
]

export function createLink(
  opts: LinkOptions,
  onEvent: (e: TerminalEvent, body: Buffer) => void,
  onClose: () => void = () => undefined,
) {
  return createProgramLink<Requests, Events>(
    {
      socket: opts.socket,
      ownSocket: opts.ownSocket,
      entry: join(import.meta.dir, 'main.ts'),
      env: {
        ...envFor('terminal', opts.env, passed),
        AINA_TERMINAL_SOCKET: opts.ownSocket,
        AINA_TERMINAL_WORKSPACES: opts.workspaces,
      },
      greeting: () => [{ name: 'configure', input: opts.told() }],
    },
    onEvent,
    onClose,
  )
}
export type Answer<N extends keyof Requests> = ProgramAnswer<Requests, N>
export type Link = ReturnType<typeof createLink>

/**
 * What the server an app is developed with says, for the people who watch the app being written. The
 * terminal program reaches it inside the project; aina asks that program and opens no connection of its own.
 */
import type { ProjectId } from '../core/ids'
import type { HangUp } from '../core/live'
import { ProgramFailure } from '../programs/wire'
import type { Link } from '../terminal/link'

export type DevAnswer = {
  readonly status: number
  readonly type: string
  /** Whether what is at this address never changes. */
  readonly lasting: boolean
  readonly body: Buffer
}
/** There is an answer, and it is more than may be passed on: by itself, or with the others there are now. */
export type Unsaid = 'too_large' | 'busy'
type Sink = { said(data: string): void; end(why: HangUp): void }
type Watched = { readonly project: ProjectId; readonly sink: Sink }
export type DevUpdates = { send(data: string): void; close(): void }

/** `link` null: the program is not there right now, and so is no server. */
export function createDevServers(o: {
  readonly link: () => Promise<Link | null>
  readonly report: (what: string, e: unknown) => void
}) {
  const sinks = new Map<string, Watched>()
  const quietly = (what: string, asked: Promise<unknown>) => void asked.catch((e) => o.report(what, e))
  function end(socket: string, why: HangUp) {
    const sink = sinks.get(socket)?.sink
    sinks.delete(socket)
    sink?.end(why)
  }

  return {
    /** Whether there is a program to ask at all. */
    there: async () => (await o.link()) !== null,

    /** null: nothing answers there. `quit`: nobody waits for it any more. */
    async get(project: ProjectId, path: string, accept: string, quit: AbortSignal): Promise<DevAnswer | Unsaid | null> {
      const link = await o.link()
      if (!link || quit.aborted) return null
      const id = crypto.randomUUID()
      const drop = () => quietly('giving up on a dev server', link.ask('dev_drop', { project, id }))
      quit.addEventListener('abort', drop, { once: true })
      try {
        const { value, body } = await link.ask('dev_get', { project, id, path, accept })
        return { ...value, body }
      } catch (e) {
        return e instanceof ProgramFailure && (e.code === 'too_large' || e.code === 'busy') ? e.code : null
      } finally {
        quit.removeEventListener('abort', drop)
      }
    },

    /** Resolves once the server has taken it. null: it did not. */
    async listen(project: ProjectId, path: string, protocol: string, sink: Sink): Promise<DevUpdates | null> {
      const link = await o.link()
      if (!link) return null
      const socket = crypto.randomUUID()
      sinks.set(socket, { project, sink })
      try {
        await link.ask('dev_open', { project, socket, path, protocol })
      } catch {
        sinks.delete(socket)
        return null
      }
      return {
        send: (data) => quietly('sending to a dev server', link.ask('dev_send', { project, socket, data })),
        close() {
          if (sinks.delete(socket)) quietly('leaving a dev server', link.ask('dev_close', { project, socket }))
        },
      }
    },

    said: (socket: string, data: string) => sinks.get(socket)?.sink.said(data),
    gone: (socket: string) => end(socket, 'closing'),
    /** The program is gone, and every server with it. */
    allGone() {
      for (const socket of [...sinks.keys()]) end(socket, 'closing')
    },
    /** The project was deleted. Its server ends with everything else that runs there. */
    forget(project: ProjectId) {
      for (const [socket, watched] of [...sinks]) if (watched.project === project) end(socket, 'not_allowed')
    },
  }
}
export type DevServers = ReturnType<typeof createDevServers>

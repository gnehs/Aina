/**
 * Where one process of an app's server side runs: nowhere it could reach anything from, but for its one
 * socket. linux.ts gives it a system user and an empty network of its own; macos.ts, for development, the
 * system's sandbox. Both come with the same way of talking to it (pipe.ts).
 */
import { lstatSync, readdirSync, type Stats } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { encodeFrame, frameReader } from '../programs/wire'
import { type FromProcess, maxFromProcess, readSaid, type ToProcess } from './pipe'

/** Why nothing can run here, by the name of the sentence in `backendWords`, and what was seen. */
export type Obstacle = {
  readonly problem:
    | 'mac'
    | 'system'
    | 'no_users'
    | 'no_network'
    | 'no_landlock'
    | 'old_compose'
    | 'not_apart'
    | 'missing_tools'
    | 'cannot_start'
  readonly detail: string
}

export type ProcessLimits = {
  readonly memoryMb: number
  readonly cpuSeconds: number
  /** Processes and threads together. */
  readonly threads: number
}

export type Listener = {
  said(m: FromProcess, body: Buffer): void
  /** It said what no process of ours says. */
  broken(): void
  /** How much of what it was sent it has not read. Said each time that changes. */
  unread(bytes: number): void
  /** What it wrote to its standard output and error, past `console`. */
  printed(text: string): void
  /** The process ended. `how` is for whoever may develop the app. */
  gone(how: string): void
}

/** Of the process the program runs in: its CPU time since it started, and the most memory it has had. */
export type Used = { readonly cpuMs: number; readonly peakMb: number }
/** Of that process and everything it started: the CPU time so far, also of what ended, and the memory now. */
export type Usage = { readonly cpuMs: number; readonly memoryMb: number }

export type Boxed = {
  /** Where the program's code is, as the process sees it. */
  readonly file: string
  send(m: ToProcess, body?: Uint8Array): void
  /** Asked at every run, so it looks at the one process alone. null: it cannot be told. */
  used(): Used | null
  /** Asked once a second, for the limits. */
  usage(): Usage | null
  /** What lies in its folder for temporary files. null: the kernel lets it take no more than it may. */
  temporary(): { readonly bytes: number; readonly entries: number } | null
  /** Ends it and everything it started, and removes what it left. */
  end(): Promise<Ended>
}

/**
 * `left`: something of it still runs. Until this resolves, trying goes on, and its place is not given to
 * anyone: `most()` is one less.
 */
export type Ended = { readonly left: Promise<void> | null }

/** The process did not come to be. What it started may still be there: `left`, as in `Ended`. */
export class NotStarted extends Error {
  constructor(
    why: unknown,
    readonly left: Ended['left'],
  ) {
    super(why instanceof Error ? why.message : String(why))
  }
}

export type Sandbox = {
  readonly kind: 'linux' | 'macos'
  /** Gets ready, and says why processes cannot be kept apart here. */
  check(): Promise<Obstacle | null>
  /** How many processes there can be at once now, whatever is set. Known once it was checked. */
  most(): number
  /**
   * Resolves once our own code runs in it and it is shut off, before it has anything of the app. Rejects with
   * `NotStarted` when `left` has to be told.
   */
  start(
    o: { readonly source: Uint8Array; readonly limits: ProcessLimits; readonly timeZone: string | null },
    listener: Listener,
  ): Promise<Boxed>
  /** A program for trying the locks from inside: it throws while it is loaded when one of them does not hold. */
  trial(): { readonly source: Uint8Array; readonly done: () => void }
  /** For the last moment of the program. */
  kill(): void
}

/** With more than this to read, a process is not heard: what it asks would only add to it. */
const maxUnread = 1024 * 1024
/** What keeping one frame takes besides its bytes, roughly. */
const frameCost = 512
/** What the temporary files of one process may come to. compose.yaml says the same for Linux. */
export const temporaryCap = { bytes: 64 * 1024 * 1024, entries: 10_000 } as const

/** Stops counting past the cap. Links are not followed: the process may put them anywhere at any moment. */
export function folderUse(dir: string): { bytes: number; entries: number } {
  let bytes = 0
  let entries = 0
  const walk = (at: string, depth: number) => {
    let names: string[]
    try {
      names = readdirSync(at)
    } catch {
      return
    }
    for (const name of names) {
      if (entries > temporaryCap.entries) return
      const path = join(at, name)
      let found: Stats | undefined
      try {
        found = lstatSync(path, { throwIfNoEntry: false })
      } catch {
        // Too long a path to be looked at, which the process can still reach step by step.
        entries = temporaryCap.entries + 1
        return
      }
      if (!found) continue
      entries++
      bytes += found.blocks * 512
      if (!found.isDirectory()) continue
      // Deeper than this is only there to hide.
      if (depth > 30) entries = temporaryCap.entries + 1
      else walk(path, depth + 1)
    }
  }
  walk(dir, 0)
  return { bytes, entries }
}

/** The process's end of its socket is the first that connects. Nobody connects after it. */
export async function listenFor(path: string): Promise<{ server: Server; connected: Promise<Socket> }> {
  const connected = Promise.withResolvers<Socket>()
  const server = createServer()
  server.once('connection', (socket) => {
    // Takes the file away too.
    server.close()
    connected.resolve(socket)
  })
  await new Promise<void>((done, reject) => {
    server.once('error', reject)
    server.listen(path, () => done())
  })
  return { server, connected: connected.promise }
}

export function talk(socket: Socket, listener: Listener) {
  const read = frameReader<Readonly<Record<string, unknown>>>(
    () => true,
    (m, body) => {
      const said = readSaid(m)
      if (!said) throw new Error('not something a process says')
      listener.said(said, Buffer.from(body))
    },
    maxFromProcess,
  )
  let over = false
  socket.on('data', (chunk: Buffer) => {
    if (over) return
    try {
      read(chunk)
    } catch {
      over = true
      socket.destroy()
      listener.broken()
    }
  })
  socket.on('error', () => socket.destroy())
  let unread = 0
  const changed = (by: number) => {
    unread += by
    listener.unread(unread)
    if (unread > maxUnread) socket.pause()
    else if (socket.isPaused()) socket.resume()
  }
  return (m: ToProcess, body?: Uint8Array) => {
    if (socket.destroyed) return
    const frame = encodeFrame(m, body)
    const cost = frame.length + frameCost
    changed(cost)
    socket.write(frame, () => changed(-cost))
  }
}

/**
 * Follows a child's output and end, and waits until our own code in it says that it is there (boot.ts). Rejects
 * when it does not. Resolves with the way to talk to it.
 */
export async function connected(
  child: Bun.Subprocess<'ignore', 'pipe', 'pipe'>,
  listening: Awaited<ReturnType<typeof listenFor>>,
  listener: Listener,
  ms = 10_000,
): Promise<ReturnType<typeof talk>> {
  let tail = ''
  const pour = async (from: ReadableStream<Uint8Array>) => {
    const text = new TextDecoder()
    for await (const piece of from) {
      const said = text.decode(piece, { stream: true })
      tail = (tail + said).slice(-2_000)
      listener.printed(said)
    }
  }
  const drained = Promise.all([pour(child.stdout), pour(child.stderr)]).catch(() => undefined)
  const ended = child.exited.then(async () => {
    await Promise.race([drained, Bun.sleep(100)])
    const how = child.signalCode ? `ended by ${child.signalCode}` : `ended with ${child.exitCode}`
    return tail.trim() ? `${how}: ${tail.trim()}` : how
  })
  void ended.then((how) => {
    listener.gone(how)
    // One that is not listened to does not say that its other end is closed.
    void listening.connected.then((socket) => socket.destroy())
  })
  const late = Promise.withResolvers<never>()
  const timer = setTimeout(() => late.reject(new Error('it did not start in time')), ms)
  const ready = Promise.withResolvers<void>()
  let begun = false
  const talking = listening.connected.then(async (socket) => {
    const send = talk(socket, {
      ...listener,
      said(m, body) {
        if (begun) return listener.said(m, body)
        if (m.t !== 'ready') throw new Error('it did not begin with that')
        begun = true
        ready.resolve()
      },
      broken() {
        if (begun) listener.broken()
        else ready.reject(new Error('it said what no process of ours says'))
      },
    })
    await ready.promise
    return send
  })
  // When it ended first.
  talking.catch(() => undefined)
  try {
    return await Promise.race([talking, ended.then((how) => Promise.reject(new Error(how))), late.promise])
  } finally {
    clearTimeout(timer)
    listening.server.close()
  }
}

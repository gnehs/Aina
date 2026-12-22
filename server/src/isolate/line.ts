/** The server's end of the socket pair with one child (wire.ts). */
declare module 'bun' {
  // Bun takes it and its types describe the options, but leave this form of `connect` out.
  function connect<Data = undefined>(options: FdSocketOptions<Data>): Promise<Socket<Data>>
}

export type Line = {
  /** Resolves when all of it is on its way, so a large file is never held here whole. */
  send(...parts: readonly Uint8Array[]): Promise<void>
  /** Whether something it was sent is not on its way yet. */
  behind(): boolean
  /** Whether it keeps this process running. */
  hold(on: boolean): void
  end(): void
}

/** `gone` comes after everything the child still said, and not when this side ends it. */
export function lineTo(fd: number, received: (chunk: Uint8Array) => void, gone: () => void): Line {
  let socket: Bun.Socket | null = null
  let held = true
  let over = false
  let waiting: { rest: Uint8Array; readonly sent: () => void }[] = []

  function flush() {
    for (let first = waiting[0]; socket && first; first = waiting[0]) {
      const n = Math.max(0, socket.write(first.rest))
      if (n < first.rest.length) {
        first.rest = first.rest.subarray(n)
        return
      }
      waiting.shift()
      first.sent()
    }
  }
  function hold(on: boolean) {
    held = on
    if (on) socket?.ref()
    else socket?.unref()
  }
  function end() {
    over = true
    socket?.terminate()
    for (const w of waiting) w.sent()
    waiting = []
  }
  function close() {
    if (over) return
    end()
    gone()
  }
  function open(s: Bun.Socket) {
    socket = s
    if (over) s.terminate()
    hold(held)
    flush()
  }
  const data = (_: Bun.Socket, chunk: Uint8Array) => received(chunk)
  Bun.connect({ fd, socket: { open, data, drain: flush, end: close, close, error: close } }).catch(close)

  return {
    async send(...parts) {
      if (over) return
      const all = parts.filter((p) => p.length)
      const sent = all.map((rest) => new Promise<void>((done) => waiting.push({ rest, sent: done })))
      flush()
      await Promise.all(sent)
    },
    behind: () => waiting.length > 0,
    hold,
    end,
  }
}

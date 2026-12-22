/** What a command wrote: all of it up to a limit, then only the beginning and the end. */
export function createOutput(limit: number) {
  const half = Math.floor(limit / 2)
  const head: Buffer[] = []
  let headSize = 0
  let tail: Buffer[] = []
  let tailSize = 0
  let written = 0

  return {
    get written() {
      return written
    },
    add(chunk: Uint8Array) {
      written += chunk.length
      const room = half - headSize
      if (room > 0) {
        const part = Buffer.from(chunk.subarray(0, room))
        head.push(part)
        headSize += part.length
      }
      if (chunk.length <= room) return
      const rest = Buffer.from(chunk.subarray(Math.max(0, room)))
      tail.push(rest)
      tailSize += rest.length
      if (tailSize > half * 1.5) {
        tail = [Buffer.concat(tail).subarray(tailSize - half)]
        tailSize = half
      }
    },
    /** From byte `from` on. Starts later when what was there is gone, and never reads across the gap. */
    read(from: number, max: number): { from: number; data: Buffer } {
      if (from < headSize) {
        return { from, data: Buffer.concat(head).subarray(from, Math.min(headSize, from + max)) }
      }
      const start = Math.min(written, Math.max(from, written - tailSize))
      const offset = start - (written - tailSize)
      return { from: start, data: Buffer.concat(tail).subarray(offset, offset + max) }
    },
  }
}
export type Output = ReturnType<typeof createOutput>

/** An answer that is handed over as fast as it is read, so how much of it is still here is known. */
const pieceBytes = 64 * 1024

/**
 * `done`, once: the browser has all of it, or is gone, or read nothing for `quietMs`. A browser that stops
 * reading keeps its connection for as long as the server lets it, but none of this.
 */
export function inPieces(body: Uint8Array, done: () => void, quietMs: number): ReadableStream<Uint8Array> {
  let left: Uint8Array | null = body
  let timer: ReturnType<typeof setTimeout> | null = null
  const end = () => {
    if (timer) clearTimeout(timer)
    left = null
    done()
  }
  return new ReadableStream<Uint8Array>(
    {
      start(to) {
        timer = setTimeout(() => {
          end()
          to.error(new Error('nobody reads this'))
        }, quietMs)
      },
      pull(to) {
        timer?.refresh()
        // A copy: a part of it would keep all of it here, for a browser that reads everything but the last piece.
        if (left?.length) to.enqueue(new Uint8Array(left.subarray(0, pieceBytes)))
        left = left?.subarray(pieceBytes) ?? null
        if (left?.length) return
        end()
        to.close()
      },
      cancel: end,
    },
    { highWaterMark: 0 },
  )
}

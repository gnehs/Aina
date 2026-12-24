/** The content of an answer that Chromium holds back (`Fetch.requestPaused`). */
import type { Json } from './cdp'

/** Stops reading at the limit, however much there is: null then. */
export async function bodyOf(
  send: (method: string, params?: Json) => Promise<Json>,
  requestId: unknown,
  limit: number,
): Promise<Buffer | null> {
  const { stream } = await send('Fetch.takeResponseBodyAsStream', { requestId })
  const pieces: Buffer[] = []
  let size = 0
  let whole = false
  try {
    while (!whole && size <= limit) {
      const r = await send('IO.read', { handle: stream, size: 65_536 })
      const piece = Buffer.from(String(r.data), r.base64Encoded ? 'base64' : 'utf8')
      pieces.push(piece)
      size += piece.length
      whole = r.eof === true
    }
  } finally {
    await send('IO.close', { handle: stream }).catch(() => undefined)
    await send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => undefined)
  }
  return size <= limit ? Buffer.concat(pieces) : null
}

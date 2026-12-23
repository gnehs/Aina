import { placeAt } from '../core/app-places'
import { text } from '../core/text'

const MiB = 1024 * 1024
/**
 * The most each kind of route reads into memory. main.ts raises Bun's own limit for uploads, which
 * stream to disk and are limited in store/uploads.ts, so every other route is limited here.
 */
export const bodyLimit = {
  /** Bun's default. For a caller already identified by a login or a token. */
  signedIn: 128 * MiB,
  /** What the MCP SDK stops at too; read here first because it keeps a string for every piece that arrives. */
  mcp: 4 * MiB,
  /** /auth: anyone who can reach Aina can send to it, and nothing there needs more than a form. */
  anyone: MiB,
  /** An agent asking to be connected: anyone can, with a name and a system, or one secret. */
  connect: 4 * 1024,
  /** A tool registering itself or buying its token: anyone can, and a client id is up to 2000 characters. */
  oauth: 6 * 1024,
} as const

/** Paths whose bodies are streamed to disk and limited there: Aina's own, and one under every app's address. */
export function isUpload(request: Request): boolean {
  if (request.method !== 'PUT') return false
  const { pathname } = new URL(request.url)
  return /^\/api\/files\/(?:put|uploads)\//.test(pathname) || !!placeAt(pathname)?.rest?.startsWith('_aina/uploads/')
}

const blockBytes = 64 * 1024

const tooLarge = () =>
  new Response(JSON.stringify({ ok: false, error: { code: 'too_large', message: text.files.http.tooLargeRequest } }), {
    status: 413,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })

/**
 * The request with a body of at most `max` bytes, or the answer to give instead. Call it only once
 * nothing but the body is left to check: until then the body stays unread, and costs nothing. One with
 * a length is judged by it; one without is counted as it is copied into blocks, because a piece may be
 * one byte long and keeping each would cost hundreds of times what it holds.
 */
export async function withinBodyLimit(request: Request, max: number): Promise<Request | Response> {
  // Before `request.body` is touched: that alone turns Bun's one buffer into a stream of pieces.
  const length = request.headers.get('content-length')
  if (length !== null) return Number(length) > max ? tooLarge() : request
  if (request.body === null) return request
  const blocks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  const reader = request.body.getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (size + value.length > max) {
        reader.cancel().catch(() => undefined)
        return tooLarge()
      }
      for (let at = 0; at < value.length; ) {
        const filled = size % blockBytes
        if (filled === 0) blocks.push(new Uint8Array(blockBytes))
        const part = value.subarray(at, at + blockBytes - filled)
        blocks.at(-1)?.set(part, filled)
        at += part.length
        size += part.length
      }
      // While nobody waits for it, Bun joins what arrives into one piece.
      if (value.length < blockBytes) await new Promise(setImmediate)
    }
  } catch {
    // The sender went away; nobody is there to read an answer.
    return new Response(null, { status: 400 })
  }
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: new Blob(blocks).slice(0, size),
    signal: request.signal,
  })
}

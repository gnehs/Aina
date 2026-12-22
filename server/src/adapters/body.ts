import { text } from '../core/text'

/** The most any request but an upload may carry: Bun's own default, which uploads need raised. */
export const maxBodyBytes = 128 * 1024 * 1024

/** Paths whose bodies are streamed to disk and limited there. */
export const isUpload = (request: Request): boolean =>
  request.method === 'PUT' && /^\/api\/files\/(?:put|uploads)\//.test(new URL(request.url).pathname)

const tooLarge = () =>
  new Response(JSON.stringify({ ok: false, error: { code: 'too_large', message: text.files.http.tooLargeRequest } }), {
    status: 413,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })

/**
 * main.ts raises the server's body limit so a large file can arrive in one request. Every other route
 * reads its body into memory, so this puts the old limit back for them. A body without a length is
 * counted as it comes in, and handed on whole.
 */
export async function withinBodyLimit(request: Request, max: number = maxBodyBytes): Promise<Request | Response> {
  if (isUpload(request) || request.body === null) return request
  const length = request.headers.get('content-length')
  if (length !== null) return Number(length) > max ? tooLarge() : request
  const pieces: Uint8Array[] = []
  let size = 0
  for await (const piece of request.body) {
    size += piece.length
    if (size > max) return tooLarge()
    pieces.push(piece)
  }
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: new Blob(pieces),
    signal: request.signal,
  })
}

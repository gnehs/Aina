/** A picture sent to a one-time address (actions/avatars.ts). The secret in the path is all it goes by. */
import type { Avatars } from '../actions/avatars'
import { avatarPolicy } from '../core/avatar'
import { Abort, type Outcome } from '../core/errors'
import { text } from '../core/text'
import { withinBodyLimit } from './body'
import { linkGone } from './files'
import { renderOutcome, statusOf } from './render'

const answer = (outcome: Outcome<unknown>, status: number = statusOf(outcome)) =>
  new Response(renderOutcome(outcome), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

const refused = (code: 'not_allowed' | 'invalid', message: string, status: number) =>
  answer({ ok: false, error: code === 'invalid' ? { code, message, issues: [] } : { code, message } }, status)

/** The body never came whole: its sender went away, or it took longer than it may. */
class Unfinished extends Error {
  constructor(readonly slow: boolean) {
    super()
  }
}

/**
 * The bytes sent, or null when there are too many. The whole of it has to arrive within `ms`: a sender that
 * trickles would otherwise hold its place among the pictures being received for as long as it liked.
 */
async function read(request: Request, maxBytes: number, ms: number): Promise<Uint8Array | null> {
  const late = AbortSignal.timeout(ms)
  const { url, method, headers } = request
  // Aborting the pipe gives up the request's own body, so no more of it is taken in.
  const body = request.body?.pipeThrough(new TransformStream(), { signal: late })
  const taken = await withinBodyLimit(new Request(url, { method, headers, body }), maxBytes)
  if (taken instanceof Response) {
    if (taken.status === 413) return null
    throw new Unfinished(late.aborted)
  }
  try {
    return new Uint8Array(await taken.arrayBuffer())
  } catch {
    throw new Unfinished(late.aborted)
  }
}

export async function receiveAvatar(
  avatars: Pick<Avatars, 'receive'>,
  request: Request,
  secret: string,
  ms: number = avatarPolicy.receiveMs,
) {
  try {
    const done = await avatars.receive(secret, (maxBytes) => read(request, maxBytes, ms))
    if (!done) return linkGone()
    if (done.kind === 'set') return answer({ ok: true, value: { next: text.avatars.uploaded } })
    return refused('not_allowed', text.avatars.unreadable.heavy(avatarPolicy.maxFileBytes), 413)
  } catch (error) {
    // A sender that went away reads no answer, and it is nothing to write down.
    if (error instanceof Unfinished) return refused('invalid', text.avatars.uploadSlow, error.slow ? 408 : 400)
    if (!(error instanceof Abort)) throw error
    return answer({ ok: false, error: error.error })
  }
}

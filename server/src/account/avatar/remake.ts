/**
 * A picture from outside is opened in a child process (child.ts), never here, and what is kept is a new file
 * made from its pixels. When that cannot be done there is no avatar: the file as it came is never kept.
 */
import { join } from 'node:path'
import { avatarPolicy } from '../../core/avatar'
import { fail } from '../../core/errors'
import { imageSizeOf } from '../../core/image-size'
import { text } from '../../core/text'
import { isolate } from '../../isolate/pool'
import type { AvatarJobs, Source } from './child'

const child = isolate<AvatarJobs>({
  entry: join(import.meta.dir, 'child.ts'),
  timeoutMs: 15_000,
  maxMemoryMb: 512,
})

/** The avatar made of `source`, as WebP. `owner`: whose turn it takes among everyone's jobs. */
export async function remakeAvatar(owner: string, source: Source): Promise<Uint8Array> {
  const r = await child.run('remake', owner, source, 'path' in source ? { read: [source.path] } : {})
  const { unreadable } = text.avatars
  if (!r.ok) {
    if (r.why === 'unconfined') return fail.notAllowed(text.isolate.off)
    return fail.notAllowed(r.why === 'busy' ? unreadable.busy : unreadable.broken)
  }
  if (!r.value.ok) return fail.notAllowed(unreadable[r.value.why])
  // The child read bytes nobody checked, so its answer is looked at as well.
  const webp = new Uint8Array(Buffer.from(r.value.webp, 'base64'))
  const is = imageSizeOf(webp)
  const { side, maxStoredBytes } = avatarPolicy
  return is?.type === 'webp' && is.width === side && is.height === side && webp.length <= maxStoredBytes
    ? webp
    : fail.notAllowed(unreadable.broken)
}

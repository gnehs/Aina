/**
 * A picture someone brought is opened in a child process (child.ts), never here. The child read bytes nobody
 * checked, so what it wrote is looked at before it counts.
 */
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import type { MakeSmaller } from '../../../actions/picture-cache'
import { headerBytes, imageSizeOf } from '../../../core/image-size'
import { pictureLimits } from '../../../core/pictures'
import { isolates } from '../../../isolate/pool'
import type { SmallerJobs } from './child'

/** Is `path` a WebP no larger than it may be, on disk and in its picture? */
async function isMade(path: string, side: number): Promise<boolean> {
  const file = await open(path, 'r').catch(() => null)
  if (!file) return false
  try {
    const { size } = await file.stat()
    if (size > pictureLimits.maxMadeBytes) return false
    const head = Buffer.alloc(Math.min(size, 64))
    await file.read(head, 0, head.length, 0)
    const is = imageSizeOf(head)
    return is?.type === 'webp' && head.readUInt32LE(4) === size - 8 && is.width <= side && is.height <= side
  } finally {
    await file.close()
  }
}

const childOf = (pool: Pick<typeof isolates, 'isolate'>) =>
  pool.isolate<SmallerJobs>({
    entry: join(import.meta.dir, 'child.ts'),
    timeoutMs: 20_000,
    maxMemoryMb: 1536,
  })

let printChild: ReturnType<typeof childOf> | undefined

/**
 * A copy of the picture at `from` for a PDF, written to `to`: its type, or null when there is none. Looked
 * at as everything a child wrote is.
 */
export async function printablePicture(
  owner: string,
  { from, to, side }: { readonly from: string; readonly to: string; readonly side: number },
): Promise<'image/jpeg' | 'image/png' | null> {
  printChild ??= childOf(isolates)
  const r = await printChild.run('printable', owner, { from, side }, { read: [from], write: to })
  if (!r.ok || !r.value) return null
  const file = await open(to, 'r').catch(() => null)
  if (!file) return null
  try {
    if ((await file.stat()).size > pictureLimits.maxMadeBytes) return null
    const head = Buffer.alloc(headerBytes)
    const { bytesRead } = await file.read(head, 0, head.length, 0)
    const is = imageSizeOf(head.subarray(0, bytesRead))
    if (is?.type !== r.value || is.width > side || is.height > side) return null
    return r.value === 'jpg' ? 'image/jpeg' : 'image/png'
  } finally {
    await file.close()
  }
}

export function smallerMaker(pool: Pick<typeof isolates, 'isolate'> = isolates): MakeSmaller {
  const child = childOf(pool)
  return async (owner, { from, to, side }) => {
    const r = await child.run('smaller', owner, { from, side }, { read: [from], write: to })
    if (r.ok) return r.value && (await isMade(to, side)) ? { kind: 'made' } : { kind: 'original' }
    switch (r.why) {
      // The picture was never looked at.
      case 'busy':
      case 'unconfined':
        return { kind: 'later' }
      // Too little memory, a slow start or a busy machine can do this as well as the picture can.
      case 'crashed':
      case 'timeout':
        return { kind: 'lost', why: r.why }
      case 'failed':
      case 'too_large':
        return { kind: 'original' }
    }
  }
}

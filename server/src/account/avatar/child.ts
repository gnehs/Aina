/** The child process that opens the pictures people and agents send as avatars (remake.ts). */
import { avatarPolicy, type Focus, onGround } from '../../core/avatar'
import { imageSizeOf } from '../../core/image-size'
import { readPng, writePng } from '../../core/png'
import { readGiven } from '../../isolate/files'
import { serve } from '../../isolate/serve'
import { cut } from './shrink'

export type Source = ({ readonly path: string } | { readonly base64: string }) & { readonly focus?: Focus | undefined }
/** format: another kind than PNG, JPEG and WebP. size: a side is too long. broken: it does not open. blank: nothing to see. */
export type Refusal = 'format' | 'size' | 'broken' | 'blank'
export type Remade = { readonly ok: true; readonly webp: string } | { readonly ok: false; readonly why: Refusal }

// The same decoder everywhere. Bun would use the system's own on a Mac.
Bun.Image.backend = 'bun'

const { side, maxSourceSide } = avatarPolicy
const opened: ReadonlySet<string> = new Set(['png', 'jpg', 'webp'])

async function remake(source: Source): Promise<Remade> {
  const bytes = 'path' in source ? readGiven(source.path) : Buffer.from(source.base64, 'base64')
  const head = imageSizeOf(bytes)
  if (!head || !opened.has(head.type)) return { ok: false, why: 'format' }
  if (head.width > maxSourceSide || head.height > maxSourceSide) return { ok: false, why: 'size' }
  let plain: Uint8Array
  try {
    plain = await new Bun.Image(bytes, { maxPixels: maxSourceSide ** 2 }).png({ compressionLevel: 0 }).bytes()
  } catch {
    return { ok: false, why: 'broken' }
  }
  const avatar = onGround(cut(readPng(plain), side, source.focus))
  if (!avatar) return { ok: false, why: 'blank' }
  const webp = await new Bun.Image(writePng(avatar.side, avatar.rgba)).resize(side, side).webp({ quality: 88 }).bytes()
  return { ok: true, webp: Buffer.from(webp).toString('base64') }
}

const jobs = { remake }
export type AvatarJobs = typeof jobs

await serve(jobs)

/** The child process that opens people's pictures to make smaller ones (make.ts). */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { finished } from 'node:stream/promises'
import { detectFileType } from '../../../core/filetype'
import { imageSizeOf } from '../../../core/image-size'
import { pictureLimits } from '../../../core/pictures'
import { outputFile, readGiven } from '../../../isolate/files'
import { serve } from '../../../isolate/serve'
import { heicProfile } from './heic'
import { unpackedPng } from './png'
import { stoodUp, told } from './source'

/** libheif, built to WebAssembly: what this file uses of it. It has no types for this. */
type HeifImage = {
  get_width(): number
  get_height(): number
  is_primary(): boolean
  has_alpha_channel(): boolean
  display(into: Pixels, done: (shown: Pixels | null) => void): void
  free(): void
}
type Pixels = { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }
type Heif = {
  readonly HeifDecoder: new () => { readonly decoder: unknown; decode(bytes: Uint8Array): HeifImage[] }
  heif_context_free(context: unknown): void
}

// The same decoder everywhere. Bun would use the system's own on a Mac.
Bun.Image.backend = 'bun'

// Both are read now: once serve() has locked this process in, it can open nothing.
const load = createRequire(import.meta.url)
const factory = load('libheif-js/libheif-wasm/libheif.js') as (module: { wasmBinary: Uint8Array }) => Promise<Heif>
const heif = await factory({ wasmBinary: readFileSync(load.resolve('libheif-js/libheif-wasm/libheif.wasm')) })

export type Source = {
  /** The original. */
  readonly from: string
  /** The longest side it may have. */
  readonly side: number
}

const tooLarge = (width: number, height: number) =>
  !(width >= 1 && height >= 1 && width * height <= pictureLimits.maxPixels)

/** The main picture of a HEIC as a PNG, standing upright as libheif leaves it. null: it cannot be read. */
async function unheic(bytes: Buffer): Promise<Buffer | null> {
  const decoder = new heif.HeifDecoder()
  const images = decoder.decode(bytes)
  try {
    const image = images.find((i) => i.is_primary()) ?? images[0]
    if (!image) return null
    const [width, height] = [image.get_width(), image.get_height()]
    // Before a pixel of it is unpacked.
    if (tooLarge(width, height)) return null
    const alpha = image.has_alpha_channel()
    const into = { data: new Uint8ClampedArray(width * height * 4), width, height }
    const shown = await new Promise<Pixels | null>((done) => image.display(into, done))
    return shown && unpackedPng(width, height, shown.data, alpha, heicProfile(bytes))
  } finally {
    // This process is used again.
    for (const image of images) image.free()
    if (decoder.decoder) heif.heif_context_free(decoder.decoder)
  }
}

/** `exact`: what it holds is drawn lines or see-through, which a JPEG would spoil. */
type Opened = { readonly image: Bun.Image; readonly exact: boolean }

/** The picture ready to be made smaller, or null to leave the original as it is for good. */
async function opened(bytes: Buffer): Promise<Opened | null> {
  const options = { maxPixels: pictureLimits.maxPixels }
  if (detectFileType(bytes.subarray(0, 64), bytes.subarray(0, 0)).mime === 'image/heic') {
    const png = await unheic(bytes)
    return png && { image: new Bun.Image(png, options), exact: false }
  }
  // All of it: an editor's JPEG may carry more than a megabyte of notes before it says its size.
  const head = imageSizeOf(bytes, bytes.length)
  if (!head || tooLarge(head.width, head.height)) return null
  const { moving, orientation } = told(head.type, bytes)
  // A WebP is a photo only when it is the plain lossy kind.
  const exact = head.type !== 'jpg' && !(head.type === 'webp' && bytes.toString('latin1', 12, 16) === 'VP8 ')
  return moving ? null : { image: stoodUp(new Bun.Image(bytes, options), orientation), exact }
}

async function write(bytes: Uint8Array): Promise<void> {
  const file = outputFile()
  file.end(Buffer.from(bytes))
  await finished(file)
}

/** Writes the job's one output file. false: there is no smaller one of this file. */
async function smaller({ from, side }: Source): Promise<boolean> {
  const found = await opened(readGiven(from))
  if (!found) return false
  // Bun keeps the colour profile and nothing else the file said about itself.
  await write(await found.image.resize(side, side, fit).webp({ quality: 82 }).bytes())
  return true
}

/**
 * As `smaller`, for a PDF (docs/decisions/87): JPEG or PNG, which a PDF takes nearly as they are. A WebP in
 * one is unpacked and comes out about ten times the size.
 */
async function printable({ from, side }: Source): Promise<'jpg' | 'png' | null> {
  const found = await opened(readGiven(from))
  if (!found) return null
  const image = found.image.resize(side, side, fit)
  await write(found.exact ? await image.png().bytes() : await image.jpeg({ quality: 85 }).bytes())
  return found.exact ? 'png' : 'jpg'
}

const fit = { fit: 'inside', withoutEnlargement: true } as const

const jobs = { smaller, printable }
export type SmallerJobs = typeof jobs

await serve(jobs)

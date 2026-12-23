import { avatarPolicy, type Color, onGround } from '../../../../server/src/core/avatar'
import { headerBytes, imageSizeOf } from '../../../../server/src/core/image-size'
import { text } from '../../text'
import { type Crop, type Size, sideOf } from './crop'

const kinds: ReadonlySet<string> = new Set(['png', 'jpg', 'webp'])
/** Enough for an avatar five times enlarged, and little enough to redraw while a finger moves. */
const workingSide = 2048
const { side } = avatarPolicy

/** A picture someone picked, ready to be cropped. Only this browser has it. */
export type Picture = Size & { readonly canvas: HTMLCanvasElement }

/** Said to the person as it is. */
export class NotAPicture extends Error {}

export async function openPicture(file: File): Promise<Picture> {
  const head = imageSizeOf(new Uint8Array(await file.slice(0, headerBytes).arrayBuffer()))
  if (!head || !kinds.has(head.type)) throw new NotAPicture(text.settings.avatar.kinds)
  const url = URL.createObjectURL(file)
  try {
    // An <img> stands a camera's picture upright in every browser.
    const img = new Image()
    img.src = url
    await img.decode()
    const scale = Math.min(1, workingSide / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = canvasOf(
      Math.max(1, Math.round(img.naturalWidth * scale)),
      Math.max(1, Math.round(img.naturalHeight * scale)),
    )
    pen(canvas).drawImage(img, 0, 0, canvas.width, canvas.height)
    return { canvas, width: canvas.width, height: canvas.height }
  } catch {
    throw new NotAPicture(text.settings.avatar.unreadable)
  } finally {
    URL.revokeObjectURL(url)
  }
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function pen(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const c = canvas.getContext('2d', { willReadFrequently: true })
  if (!c) throw new Error('no 2d canvas')
  c.imageSmoothingQuality = 'high'
  return c
}

/** Fills `to` with what the crop holds. */
export function drawCrop(to: HTMLCanvasElement, picture: Picture, crop: Crop): void {
  const from = sideOf(picture, crop)
  const c = pen(to)
  c.clearRect(0, 0, to.width, to.height)
  c.drawImage(picture.canvas, crop.x - from / 2, crop.y - from / 2, from, from, 0, 0, to.width, to.height)
}

export type Preview = { readonly canvas: HTMLCanvasElement; readonly ground: Color }

/** What the server will make of it: the same rules, on the same pixels. null: nothing to see. */
export function previewOf(picture: Picture, crop: Crop): Preview | null {
  const cut = canvasOf(side, side)
  drawCrop(cut, picture, crop)
  const made = onGround({ side, rgba: pen(cut).getImageData(0, 0, side, side).data })
  if (!made) return null
  const canvas = canvasOf(made.side, made.side)
  const pixels = pen(canvas).createImageData(made.side, made.side)
  pixels.data.set(made.rgba)
  pen(canvas).putImageData(pixels, 0, 0)
  return { canvas, ground: made.ground }
}

/** The crop, 256 by 256, as base64: without loss, because the server packs it again. Safari makes a PNG of it. */
export async function croppedPicture(picture: Picture, crop: Crop): Promise<string> {
  const cut = canvasOf(side, side)
  drawCrop(cut, picture, crop)
  const blob = await new Promise<Blob | null>((done) => cut.toBlob(done, 'image/webp', 1))
  if (!blob) throw new NotAPicture(text.settings.avatar.unreadable)
  return base64Of(blob)
}

export function base64Of(blob: Blob): Promise<string> {
  return new Promise((done, failed) => {
    const reader = new FileReader()
    reader.onload = () => done(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => failed(reader.error)
    reader.readAsDataURL(blob)
  })
}

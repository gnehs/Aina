/** Word, HTML, Markdown and plain text as one HTML or Markdown body, with the pictures taken out. */
import mammoth from 'mammoth'
import { text } from '../core/text'
import { type DocSource, type Losses, type Picture, Unreadable } from './shape'
import { readText } from './text-file'
import { openZip, partsLike, partText } from './zip'

const lose = text.imports.lost
/** Of all pictures in one document together; more do not fit through the isolate. */
const maxPictureChars = 48 * 1024 * 1024
const maxBody = 8_000_000

const extensions: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
}

function pictureTray(lost: Losses) {
  const pictures: Picture[] = []
  let chars = 0
  return {
    pictures,
    /** The address the picture goes by until it is stored, or '' when it cannot be. */
    put(mime: string, base64: string): string {
      const extension = extensions[mime.toLowerCase()]
      if (!extension) {
        lost.add(lose.pictureType, mime)
        return ''
      }
      if (chars + base64.length > maxPictureChars || pictures.length >= 500) {
        lost.add(lose.tooManyPictures)
        return ''
      }
      chars += base64.length
      pictures.push({ name: `${text.imports.picture} ${pictures.length + 1}.${extension}`, base64 })
      return `aina-picture:${pictures.length - 1}`
    },
  }
}

const has = (s: string, pattern: RegExp) => s.match(pattern)?.length ?? 0
const words = (xml: string) => xml.replace(/<[^>]*>/g, '').trim() !== ''

export async function readDocx(bytes: Uint8Array, lost: Losses): Promise<DocSource> {
  const zip = await openZip(bytes)
  const xml = await partText(zip, 'word/document.xml')
  if (!xml) throw new Unreadable(text.imports.unreadable.damaged)
  const tray = pictureTray(lost)
  const result = await mammoth
    .convertToHtml(
      { buffer: Buffer.from(bytes) },
      {
        styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh"],
        includeEmbeddedStyleMap: false,
        externalFileAccess: false,
        convertImage: mammoth.images.imgElement(async (image) => ({
          src: tray.put(image.contentType, await image.readAsBase64String()),
        })),
      },
    )
    .catch(() => {
      throw new Unreadable(text.imports.unreadable.damaged)
    })

  for (const [kind, what] of [
    ['header', lose.headers],
    ['footer', lose.footers],
  ] as const) {
    const parts = await Promise.all(
      partsLike(zip, new RegExp(`^word/${kind}\\d*\\.xml$`)).map((name) => partText(zip, name)),
    )
    if (parts.some(words)) lost.add(what)
  }
  const comments = has(await partText(zip, 'word/comments.xml'), /<w:comment\b/g)
  if (comments) lost.add(lose.comments, undefined, comments)
  const revisions = has(xml, /<w:(?:ins|del|moveFrom)\b/g)
  if (revisions) lost.add(lose.revisions, undefined, revisions)
  const equations = has(xml, /<m:oMath\b/g)
  if (equations) lost.add(lose.equations, undefined, equations)
  const charts = partsLike(zip, /^word\/(?:charts\/chart|diagrams\/data)[^/]*\.xml$/).length
  if (charts) lost.add(lose.charts, undefined, charts)
  if (/<w:(?:color w:val="(?!auto|000000)|highlight |shd [^>]*w:fill="(?!auto|FFFFFF))|<w:u /i.test(xml))
    lost.add(lose.look)
  if (partsLike(zip, /^word\/vbaProject\.bin$/).length) lost.add(lose.macros)
  return { encoding: null, body: checked(result.value), pictures: tray.pictures }
}

function checked(body: string): string {
  if (body.length > maxBody) throw new Unreadable(text.imports.unreadable.docTooLong)
  return body
}

/** `data:` pictures leave the text, which would otherwise be mostly them. */
const takePictures = (body: string, tray: ReturnType<typeof pictureTray>) =>
  body.replace(/data:(image\/[a-z0-9.+-]+)(?:;[a-z0-9=-]+)*;base64,([A-Za-z0-9+/=\s]+)/gi, (_, mime, data) =>
    tray.put(String(mime), String(data).replace(/\s/g, '')),
  )

export function readDocText(
  bytes: Uint8Array,
  format: 'markdown' | 'html' | 'text',
  wanted: Parameters<typeof readText>[1],
  lost: Losses,
): DocSource {
  const { text: raw, encoding } = readText(bytes, wanted)
  if (format === 'text') return { encoding, body: checked(raw), pictures: [] }
  const tray = pictureTray(lost)
  let body = takePictures(raw, tray)
  if (format === 'html') {
    body = body
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|template|noscript|head|svg)\b[\s\S]*?<\/\1\s*>/gi, '')
  } else {
    // What Obsidian, Jekyll and others keep above the text.
    const front = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(body)
    if (front) {
      body = body.slice(front[0].length)
      lost.add(lose.frontMatter)
    }
  }
  return { encoding, body: checked(body), pictures: tray.pictures }
}

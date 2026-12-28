/**
 * The child process that draws pictures (draw.ts) with takumi, a renderer built to WebAssembly. No
 * script of a page runs: takumi reads HTML and CSS and draws boxes, words and pictures.
 */
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { initSync, type PreparedSource, Renderer } from '@takumi-rs/wasm'
import { type CoverTemplate, coverSize, type Hues } from '../../core/covers'
import { type DrawnType, type DrawProblem, drawingLimits } from '../../core/drawing'
import { isIcon } from '../../core/icons'
import { imageSizeOf } from '../../core/image-size'
import { drawingsIn } from '../../core/solar-drawings'
import { serve } from '../../isolate/serve'
import { solarDrawings } from '../platform'
import { fontsAt } from './fonts'
import { drawingParts } from './parts'
import { pageOf, type Worded } from './templates'

// All of it is read now: once serve() has locked this process in, it can open nothing.
initSync({ module: readFileSync(drawingParts.renderer) })
const drawings = drawingsIn(readFileSync(solarDrawings, 'utf8'))
const fonts = fontsAt(drawingParts)
const renderer = new Renderer()
// It says there what it could not draw, in the words of the page. Whoever wrote the page is told another way.
console.warn = () => {}

const iconAt = (name: string, color: string) => {
  const inside = (drawings.get(name) ?? '').replaceAll('currentColor', color)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${color}">${inside}</svg>`
}
const asData = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`

type Found = { readonly page: PreparedSource; readonly missing: readonly string[] }
/** `fetch`: the only way to a picture that is not in the page itself. */
async function prepared(
  html: string,
  size: { readonly width: number; readonly height: number },
  text: string,
  fetch: (url: string) => Uint8Array | null,
): Promise<Found> {
  const missing: string[] = []
  const page = await renderer.prepare(html, {
    ...size,
    ...fonts.forText(text),
    images: {
      throwOnError: false,
      fetch: (asked) => {
        const found = fetch(String(asked))
        return found
          ? Promise.resolve(new Response(new Uint8Array(found)))
          : Promise.reject(new Error('there is no such picture'))
      },
    },
    loadFallbacks: (letters) => {
      missing.push(...letters.map((l) => l.grapheme))
      return []
    },
  })
  return { page, missing }
}

type TemplateInput = Worded & { readonly template: CoverTemplate; readonly hues: Hues; readonly icon: string }

/** A cover of Aina's own, as a PNG in base64. */
async function template(input: TemplateInput): Promise<string> {
  const icon = (color: string) => asData(iconAt(input.icon, color))
  const draw = ({ title, line, points }: Worded) =>
    prepared(pageOf({ ...input, title, line, points, icon }), coverSize, [title, line, ...points].join(' '), () => null)
  let { page, missing } = await draw(input)
  if (missing.length) {
    // Letters no font has would leave holes, so they go, and the room around them.
    const without = (s: string) =>
      missing
        .reduce((rest, letter) => rest.replaceAll(letter, ' '), s)
        .replace(/\s+/g, ' ')
        .trim()
    const points = input.points.map(without).filter(Boolean)
    page = (await draw({ title: without(input.title), line: without(input.line), points })).page
  }
  return Buffer.from(await renderer.render(page, { format: 'png' })).toString('base64')
}

export type PageInput = {
  readonly html: string
  readonly width: number
  readonly height: number
  /** What the page may show beside icons and what is within it, in base64, by what it calls them. */
  readonly pictures: Readonly<Record<string, string>>
  /** The first of these in which it is small enough. */
  readonly as: readonly { readonly type: DrawnType; readonly most: number }[]
}
export type PageOutput =
  | {
      readonly ok: true
      readonly type: DrawnType
      /** The colour at its bottom left. */
      readonly ground: string
      readonly base64: string
    }
  | { readonly ok: false; readonly problems: readonly DrawProblem[] }

/** Of something that is no picture there comes nothing. */
const isSvg = (bytes: Buffer) =>
  /^\s*(?:<\?xml|<!--|<!doctype svg|<svg)/i.test(bytes.toString('latin1', 0, 200).replace(/^\u00ef\u00bb\u00bf/, ''))
const decoded = (path: string) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}
const hex = (pixels: Uint8Array, at: number) => `#${Buffer.from(pixels.subarray(at, at + 3)).toString('hex')}`

/**
 * A page somebody else wrote. What takumi says about it is passed on. When takumi itself breaks nothing is
 * answered: this process ends with it, and the next picture is drawn in another.
 */
async function page(input: PageInput): Promise<PageOutput> {
  try {
    return await drawn(input)
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) throw e
    return { ok: false, problems: [{ why: 'unreadable', what: String(e).slice(0, 300) }] }
  }
}

async function drawn({ html, width, height, pictures, as }: PageInput): Promise<PageOutput> {
  const problems = new Map<string, DrawProblem>()
  const problem = (p: DrawProblem) => {
    problems.set(JSON.stringify(p), p)
    return null
  }
  let pixels = 0
  const pictureAt = (path: string): Uint8Array | null => {
    const found = Object.hasOwn(pictures, path) ? pictures[path] : undefined
    if (found === undefined) return problem({ why: 'missing', what: path })
    const bytes = Buffer.from(found, 'base64')
    if (isSvg(bytes)) return bytes
    const size = imageSizeOf(bytes, bytes.length)
    if (!size || !['png', 'jpg', 'webp'].includes(size.type)) return problem({ why: 'picture', what: path })
    pixels += size.width * size.height
    return pixels > drawingLimits.pixels ? problem({ why: 'pixels' }) : bytes
  }
  const fetch = (asked: string) => {
    if (Object.hasOwn(pictures, asked)) return pictureAt(asked)
    const [, icon, color] = asked.match(/^icon:([\w-]+)(?:#([0-9a-f]{6}|[0-9a-f]{3}))?$/i) ?? []
    if (icon !== undefined) {
      return isIcon(icon) ? Buffer.from(iconAt(icon, `#${color ?? '161c1a'}`)) : problem({ why: 'icon', what: icon })
    }
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(asked)) return problem({ why: 'outside', what: asked.slice(0, 200) })
    return pictureAt(posix.join('/', decoded(asked.replace(/[?#].*$/, ''))).slice(1))
  }
  const words = html.replace(/<style[\s\S]*?<\/style>|<[^>]*>/gi, ' ')
  const { page: drawing, missing } = await prepared(html, { width, height }, words, fetch)
  if (missing.length) problem({ why: 'letters', what: missing.join('').slice(0, 50) })
  if (problems.size) return { ok: false, problems: [...problems.values()].slice(0, 10) }
  const raw = await renderer.render(drawing, { format: 'raw' })
  const flat = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  if (flat.subarray(4).equals(flat.subarray(0, -4))) return { ok: false, problems: [{ why: 'blank' }] }
  const ground = hex(flat, (height - 1) * width * 4)
  for (const { type, most } of as) {
    const bytes = await renderer.render(drawing, type === 'png' ? { format: type } : { format: type, quality: 86 })
    if (bytes.length <= most) return { ok: true, type, ground, base64: Buffer.from(bytes).toString('base64') }
  }
  return { ok: false, problems: [{ why: 'large' }] }
}

const jobs = { template, page }
export type DrawingJobs = typeof jobs

await serve(jobs)

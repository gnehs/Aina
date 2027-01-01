/**
 * The fonts a PDF is drawn with, which aina sends to the browser with each one (docs/decisions/87): Noto Sans TC,
 * SC and JP in pieces, TrueType, so that Chromium embeds them as text every reader can search.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fontPieces } from '../core/font-pieces'
import type { PrintFace, PrintFamily } from './shape'

const { resolve } = createRequire(import.meta.url)
export type PrintFont = PrintFace & { readonly path: string }

const families: readonly PrintFamily[] = ['tc', 'sc', 'jp']
const weights = [400, 700] as const

function read(family: PrintFamily, weight: 400 | 700): PrintFont[] {
  const style = resolve(`@fontsource/noto-sans-${family}/${weight}.css`)
  const pieces = fontPieces(readFileSync(style, 'utf8'))
  if (!pieces.length) throw new Error(`no fonts in ${style}`)
  return pieces.map(({ file, range }) => ({ family, weight, range, path: join(dirname(style), file) }))
}

let all: readonly PrintFont[] | undefined
/** Read once, when the first PDF is asked for. A package that is not there fails it, and is logged. */
export function printFonts(): readonly PrintFont[] {
  all ??= families.flatMap((family) => weights.flatMap((weight) => read(family, weight)))
  return all
}

export function fontPath(fonts: readonly PrintFont[], n: number): string {
  const font = fonts[n]
  if (!font) throw new Error(`no font ${n}`)
  return font.path
}

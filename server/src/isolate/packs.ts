/** Where the packages of a child are when they were put in one file ahead (pack.ts). */
import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const src = join(import.meta.dir, '..')

/** Written when an image is built, so it is there in no checkout. */
export const packsFolder = join(src, '..', 'packs')

/** The children that load enough for it to matter. The others start as fast without. */
export const packed = [
  'kinds/doc/markdown-child.ts',
  'kinds/sheet/engine-child.ts',
  'imports/child.ts',
  'exports/child.ts',
] as const

export const packName = (entry: string) => entry.replaceAll('/', '-').replace(/\.ts$/, '.js')

/** The pack of a child by its whole path, or null: it takes its packages from node_modules. */
export function packOf(entry: string, folder: string): string | null {
  const path = join(folder, packName(relative(src, entry)))
  return existsSync(path) ? path : null
}

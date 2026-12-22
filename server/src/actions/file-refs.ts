import type { Reach } from '../core/table'

/** What a cell shows of a library file. `gone`: it is in the trash. */
export type FileRef = {
  readonly id: string
  readonly name: string
  readonly file: {
    readonly folder: string
    readonly version: number
    readonly mime: string
    readonly size: number
    readonly gone: boolean
  }
}

/** The files with these ids, in the trash or not; null: every file that is not in the trash. */
export type FileRefs = (view: Pick<Reach, 'get' | 'list'>, ids: ReadonlySet<string> | null) => FileRef[]

/** The type of one version of a file, in the trash or not; null when there is no such version. */
export type FileMime = (view: Pick<Reach, 'get'>, fileId: string, version: number) => string | null

let look: FileRefs | null = null
let typeOf: FileMime | null = null

/**
 * Called once by registry.ts: a database cell and a doc's picture name files of the library, and one kind
 * may not import another.
 */
export function registerFileRefs(refs: FileRefs, mime: FileMime): void {
  if (look) throw new Error('registerFileRefs: already registered')
  look = refs
  typeOf = mime
}

export const fileRefs: FileRefs = (view, ids) => look?.(view, ids) ?? []
export const fileMime: FileMime = (view, fileId, version) => typeOf?.(view, fileId, version) ?? null

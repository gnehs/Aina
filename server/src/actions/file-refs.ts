import type { ReadView } from '../gate/view'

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
export type FileRefs = (view: ReadView, ids: ReadonlySet<string> | null) => FileRef[]

let look: FileRefs | null = null

/** Called once by registry.ts: a database cell names files of the library, and one kind may not import another. */
export function registerFileRefs(refs: FileRefs): void {
  if (look) throw new Error('registerFileRefs: already registered')
  look = refs
}

export const fileRefs: FileRefs = (view, ids) => look?.(view, ids) ?? []

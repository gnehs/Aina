/**
 * Files other people made are opened in a child process (child.ts), never here: a few kilobytes can
 * unpack to gigabytes, and none of the parsers were written for someone trying to break them.
 */
import { join } from 'node:path'
import type { PrepareContext } from '../actions/define'
import type { FileVersion } from '../actions/files'
import { fail } from '../core/errors'
import type { FileId } from '../core/ids'
import { text } from '../core/text'
import type { JobFiles, JobResult } from '../isolate/pool'
import { isolate } from '../isolate/pool'
import type { ImportJobs } from './child'
import type { Answer, Encoding, Format, ImportKind, Lost } from './shape'

/** The largest spreadsheets and documents people send each other are well under this. */
export const maxImportBytes = 50 * 1024 * 1024

export const child = isolate<ImportJobs>({
  entry: join(import.meta.dir, 'child.ts'),
  timeoutMs: 45_000,
  maxMemoryMb: 2048,
})

/** The one file the child may ask for. */
export const given = (source: { readonly path: string }): JobFiles => ({ read: [source.path] })

/** What the child made of the file, or the refusal in the person's words. */
export function answered<T>(r: JobResult<Answer<T>, unknown>): { readonly value: T; readonly lost: readonly Lost[] } {
  if (!r.ok) {
    if (r.why === 'unconfined') return fail.notAllowed(text.isolate.off)
    return fail.notAllowed(r.why === 'busy' ? text.imports.unreadable.busy : text.imports.unreadable.tooComplex)
  }
  return r.value.ok ? r.value : fail.notAllowed(r.value.message)
}

/** By what the bytes are; only among text files does the name decide, because their bytes do not say. */
export function formatOf({ mime, name }: Pick<FileVersion, 'mime' | 'name'>): Format | null {
  if (mime.endsWith('spreadsheetml.sheet')) return 'xlsx'
  if (mime.endsWith('wordprocessingml.document')) return 'docx'
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  if (mime.startsWith('image/') || mime.startsWith('audio/') || mime.startsWith('video/')) return null
  if (['csv', 'tsv', 'tab'].includes(extension)) return 'csv'
  if (['md', 'markdown', 'mdown'].includes(extension)) return 'markdown'
  if (['html', 'htm', 'xhtml'].includes(extension) || mime === 'text/html') return 'html'
  return ['txt', 'text', 'log'].includes(extension) || (extension === '' && mime.startsWith('text/')) ? 'text' : null
}

/** What each format can become, what is suggested first. */
export const choices: { readonly [F in Format]: readonly ImportKind[] } = {
  xlsx: ['sheet', 'database'],
  csv: ['database', 'sheet'],
  docx: ['doc'],
  markdown: ['doc'],
  html: ['doc'],
  text: ['doc'],
}

export type Opened = {
  readonly file: FileVersion
  readonly source: { readonly path: string; readonly format: Format; readonly encoding?: Encoding | undefined }
}

export function openFile(
  {
    handle,
    services,
  }: Pick<PrepareContext, 'services'> & { readonly handle: Parameters<PrepareContext['services']['files']['read']>[0] },
  fileId: FileId,
  encoding: Encoding | undefined,
): Opened {
  const { path, stream: _, ...file } = services.files.read(handle, { fileId }, { maxBytes: maxImportBytes })
  const format = formatOf(file)
  if (!format) {
    const { oldOffice, damaged, unknown } = text.imports.unreadable
    // Cut short, a workbook no longer says it is one.
    const cut = file.mime === 'application/zip' && /\.(?:xls[xm]|docx)$/i.test(file.name)
    return fail.notAllowed(file.mime === 'application/x-ole-storage' ? oldOffice : cut ? damaged : unknown)
  }
  if (encoding && (format === 'xlsx' || format === 'docx')) {
    fail.invalid([{ path: 'encoding', message: text.imports.issues.encodingOnlyInText }])
  }
  return { file, source: { path, format, encoding } }
}

/** One list out of several, the same thing said once. */
export function together(...lists: readonly (readonly Lost[])[]): Lost[] {
  const all = new Map<string, Lost>()
  for (const l of lists.flat()) {
    const old = all.get(l.what)
    all.set(
      l.what,
      old ? { what: l.what, count: old.count + l.count, where: [...old.where, ...l.where].slice(0, 20) } : l,
    )
  }
  return [...all.values()]
}

import { language } from '../../language'
import { baseOf, type FileInfo, inFolder } from '../../state/files'

export type FolderRow = {
  readonly kind: 'folder'
  readonly key: string
  readonly path: string
  readonly name: string
  readonly count: number
  readonly size: number
  readonly updatedAt: string | null
}
export type FileRow = { readonly kind: 'file'; readonly key: string; readonly name: string; readonly file: FileInfo }
export type Row = FolderRow | FileRow

export type SortKey = 'name' | 'updatedAt' | 'size' | 'type'
export type Sort = { readonly key: SortKey; readonly descending: boolean }
export type Family = FileInfo['family']
export type Filter = { readonly query: string; readonly family: Family | null; readonly tags: readonly string[] }

export const noFilter: Filter = { query: '', family: null, tags: [] }
export const isFiltered = (f: Filter) => f.query.trim() !== '' || f.family !== null || f.tags.length > 0

const names = new Intl.Collator(language, { numeric: true, sensitivity: 'base' })
const plain = (s: string) => s.normalize('NFC').toLowerCase()

export const folderKey = (path: string) => `d:${path}`
export const fileKey = (id: string) => `f:${id}`
export const fileRow = (file: FileInfo): FileRow => ({ kind: 'file', key: fileKey(file.id), name: file.name, file })

function compare(sort: Sort) {
  const by = (a: Row, b: Row): number => {
    switch (sort.key) {
      case 'name':
        return 0
      case 'size':
        return sizeOf(a) - sizeOf(b)
      case 'updatedAt':
        return changedAt(a) < changedAt(b) ? -1 : changedAt(a) > changedAt(b) ? 1 : 0
      case 'type':
        return a.kind === 'file' && b.kind === 'file' ? names.compare(a.file.family, b.file.family) : 0
    }
  }
  const direction = sort.descending ? -1 : 1
  return (a: Row, b: Row) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
    const first = direction * by(a, b)
    return first || (sort.key === 'name' ? direction : 1) * names.compare(a.name, b.name)
  }
}
const sizeOf = (r: Row) => (r.kind === 'file' ? r.file.size : r.size)
const changedAt = (r: Row) => (r.kind === 'file' ? r.file.updatedAt : (r.updatedAt ?? ''))

/**
 * What one folder shows: its folders, then its files. `flat` lists every file under it instead, for a
 * search, a filter or the trash.
 */
export function rowsOf(
  files: readonly FileInfo[],
  newFolders: readonly string[],
  folder: string,
  filter: Filter,
  sort: Sort,
  flat: boolean,
): Row[] {
  const inside = folder === '' ? files : files.filter((f) => inFolder(f.folder, folder))
  if (flat) {
    const words = plain(filter.query).split(/\s+/).filter(Boolean)
    const matches = (f: FileInfo) => {
      if (filter.family !== null && f.family !== filter.family) return false
      if (!filter.tags.every((t) => f.tags.includes(t))) return false
      const haystack = plain([f.name, ...f.tags].join('\n'))
      return words.every((w) => haystack.includes(w))
    }
    return inside.filter(matches).map(fileRow).sort(compare(sort))
  }
  const depth = folder === '' ? 0 : folder.length + 1
  const childAt = (path: string) => {
    const end = path.indexOf('/', depth)
    return end === -1 ? path : path.slice(0, end)
  }
  const folders = new Map<string, FolderRow>()
  const rows: Row[] = []
  for (const f of inside) {
    if (f.folder === folder) {
      rows.push(fileRow(f))
      continue
    }
    const path = childAt(f.folder)
    const seen = folders.get(path)
    folders.set(path, {
      ...folderRow(path),
      count: (seen?.count ?? 0) + 1,
      size: (seen?.size ?? 0) + f.size,
      updatedAt: seen?.updatedAt && seen.updatedAt > f.updatedAt ? seen.updatedAt : f.updatedAt,
    })
  }
  for (const path of newFolders) {
    if (path === folder || !inFolder(path, folder)) continue
    const child = childAt(path)
    if (!folders.has(child)) folders.set(child, folderRow(child))
  }
  return [...folders.values(), ...rows].sort(compare(sort))
}

const folderRow = (path: string): FolderRow => ({
  kind: 'folder',
  key: folderKey(path),
  path,
  name: baseOf(path),
  count: 0,
  size: 0,
  updatedAt: null,
})

/** Every folder there is, parents included. */
export function allFolders(files: readonly FileInfo[], newFolders: readonly string[]): string[] {
  const all = new Set<string>()
  for (const path of [...files.map((f) => f.folder), ...newFolders]) {
    for (let p = path; p !== '' && !all.has(p); p = p.slice(0, Math.max(0, p.lastIndexOf('/')))) all.add(p)
  }
  return [...all].sort(names.compare)
}

export const tagsOf = (files: readonly FileInfo[]): string[] =>
  [...new Set(files.flatMap((f) => f.tags))].sort(names.compare)

/** The files a selection means: a folder stands for everything in it. */
export function filesIn(rows: readonly Row[], files: readonly FileInfo[]): FileInfo[] {
  const folders = rows.flatMap((r) => (r.kind === 'folder' ? [r.path] : []))
  const picked = rows.flatMap((r) => (r.kind === 'file' ? [r.file] : []))
  return folders.length ? [...picked, ...files.filter((f) => folders.some((p) => inFolder(f.folder, p)))] : picked
}

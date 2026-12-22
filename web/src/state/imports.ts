/** Bringing files in as pages or rows: what may be imported, and which import the dialog is showing. */
import { useSyncExternalStore } from 'react'
import type { NodeId, ProjectId } from '../domain'
import { text } from '../text'
import { notify } from './feedback'
import type { FileInfo } from './files'
import { filesRoute, navigate } from './router'
import { addUploads, dropUploads, type Picked, whenUploaded } from './uploads'

const TABULAR = ['xlsx', 'xlsm', 'csv', 'tsv', 'tab']
const DOCUMENTS = ['docx', 'md', 'markdown', 'mdown', 'html', 'htm', 'xhtml', 'txt', 'text', 'log']

const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
/** Whether a file can become a page. The server decides by the bytes; this only chooses what to offer. */
export const importable = (name: string) => [...TABULAR, ...DOCUMENTS].includes(extensionOf(name))
/** Whether its rows can go into a database. */
export const tabular = (name: string) => TABULAR.includes(extensionOf(name))

const accepted = (extensions: readonly string[]) => extensions.map((e) => `.${e}`).join(',')

/** Where a new node goes. `afterId` left out is last, null is first. */
export type Place = { readonly parentId: NodeId | null; readonly afterId?: NodeId | null }
export type ImportTarget =
  | { readonly kind: 'new'; readonly place: Place }
  /** `tableId`: the table on screen. Left out: the one last looked at. */
  | { readonly kind: 'rows'; readonly nodeId: NodeId; readonly tableId?: string }

export type ImportRequest = {
  readonly key: number
  readonly projectId: ProjectId
  readonly target: ImportTarget
  readonly file: FileInfo
  /** `upload`: sent for this import, so giving it up may take it out of the library again. */
  readonly origin: 'upload' | 'library'
}

let queue: readonly ImportRequest[] = []
let nextKey = 1
const listeners = new Set<() => void>()
const changed = () => {
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The import the dialog is about: the oldest one asked for and not closed. */
export const useImportRequest = (): ImportRequest | null => useSyncExternalStore(subscribe, () => queue[0] ?? null)

export function openImport(request: Omit<ImportRequest, 'key'>) {
  queue = [...queue, { ...request, key: nextKey++ }]
  changed()
}

export function closeImport(key: number) {
  queue = queue.filter((r) => r.key !== key)
  changed()
}

const toLibrary = (projectId: ProjectId) => ({
  label: text.imports.openLibrary,
  onAction: () => navigate(filesRoute(projectId)),
})

/**
 * Files dropped or picked to be imported. One that can be goes to the library's top and then into the
 * dialog. Anything else only goes to the library, and the person is told that it is there.
 */
export async function receiveFiles(projectId: ProjectId, target: ImportTarget, picked: readonly Picked[]) {
  if (!picked.length) return notify(text.files.upload.nothing)
  const [only] = picked
  const fits = target.kind === 'rows' ? tabular : importable
  if (picked.length > 1 || !only || only.folder !== '' || !fits(only.file.name)) {
    addUploads(projectId, picked)
    const t = text.imports
    notify(target.kind === 'rows' ? t.onlyStoredRows : t.onlyStored, {
      description: t.onlyStoredBody,
      action: toLibrary(projectId),
      duration: 8000,
    })
    return
  }
  const [id] = addUploads(projectId, picked)
  if (id === undefined) return
  const file = await whenUploaded(id)
  if (!file) return
  // The dialog takes over from the tray.
  dropUploads([id])
  openImport({ projectId, target, file, origin: 'upload' })
}

/** Asks for one file from the computer. Must run from a press, or the browser opens nothing. */
export function pickAndImport(projectId: ProjectId, target: ImportTarget) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accepted(target.kind === 'rows' ? TABULAR : [...TABULAR, ...DOCUMENTS])
  input.hidden = true
  const done = () => input.remove()
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])]
    done()
    void receiveFiles(
      projectId,
      target,
      files.map((file) => ({ file, folder: '' })),
    )
  })
  input.addEventListener('cancel', done)
  document.body.append(input)
  input.click()
}

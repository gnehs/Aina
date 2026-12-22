import type { Picked } from '../../state/uploads'

const systemFiles = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

export const carriesFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false

/**
 * A file let go anywhere that takes none would make the browser leave Aina for it, and every upload and
 * unsaved text with it. Whatever does take files says so by handling the event first.
 */
export function keepStrayFilesOut() {
  const refuse = (e: DragEvent) => {
    if (e.defaultPrevented || !carriesFiles(e) || (e.target as Element | null)?.closest?.('input[type=file]')) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
  }
  window.addEventListener('dragover', refuse)
  window.addEventListener('drop', refuse)
}

const under = (root: string, folder: string) => [root, folder].filter(Boolean).join('/')

const fileOf = (entry: FileSystemFileEntry) => new Promise<File>((ok, no) => entry.file(ok, no))
/** The browser hands a folder's entries over a hundred at a time and an empty list at the end. */
async function childrenOf(entry: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = entry.createReader()
  const all: FileSystemEntry[] = []
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no))
    if (!batch.length) return all
    all.push(...batch)
  }
}

const isFile = (e: FileSystemEntry): e is FileSystemFileEntry => e.isFile
const isDirectory = (e: FileSystemEntry): e is FileSystemDirectoryEntry => e.isDirectory

/**
 * Every file in a drop, folders opened, each with the folder it goes to. The entries must be taken from the
 * event before anything is awaited: the browser empties them after the handler returns. One that cannot be
 * read is left out, and the rest still come.
 */
export async function readDrop(data: DataTransfer, root: string): Promise<Picked[]> {
  const entries = [...data.items].flatMap((item) => {
    const entry = item.kind === 'file' ? item.webkitGetAsEntry() : null
    return entry ? [entry] : []
  })
  if (!entries.length) return [...data.files].map((file) => ({ file, folder: root }))
  const picked: Picked[] = []
  const visit = async (entry: FileSystemEntry, folder: string): Promise<void> => {
    try {
      if (isFile(entry)) {
        if (!systemFiles.has(entry.name)) picked.push({ file: await fileOf(entry), folder })
      } else if (isDirectory(entry)) {
        for (const child of await childrenOf(entry)) await visit(child, under(folder, entry.name))
      }
    } catch {
      // Gone or not readable by the browser.
    }
  }
  for (const entry of entries) await visit(entry, root)
  return picked
}

/** Files from a picker. One that picked a folder gives each file its path inside it. */
export function readPicked(files: readonly File[], root: string): Picked[] {
  return files
    .filter((file) => !systemFiles.has(file.name))
    .map((file) => ({ file, folder: under(root, file.webkitRelativePath.split('/').slice(0, -1).join('/')) }))
}

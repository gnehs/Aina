import { Command, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { FolderPlus, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ProjectId } from '../../domain'
import { type FileInfo, inFolder, joinPath, library, parentOf } from '../../state/files'
import { text } from '../../text'
import { FileIcon } from './fileIcon'
import type { Row } from './rows'
import { TagEditor } from './Tags'

export const whatOf = (rows: readonly Row[]) => {
  const [only] = rows
  return rows.length === 1 && only ? text.files.whatOne(only.name) : text.files.whatMany(rows.length)
}

/** Picks where to move files and folders: an existing folder, or a new one typed here. */
export function MoveDialog({
  projectId,
  rows,
  folder,
  folders,
  onClose,
}: {
  projectId: ProjectId
  rows: readonly Row[] | null
  /** The folder on screen: a new name goes in it. */
  folder: string
  folders: readonly string[]
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const open = rows !== null
  useEffect(() => {
    if (!open) setQuery('')
  }, [open])
  const moving = rows ?? []
  const paths = moving.flatMap((r) => (r.kind === 'folder' ? [r.path] : []))
  const home = (r: Row) => (r.kind === 'folder' ? parentOf(r.path) : r.file.folder)
  const [first] = moving
  const from = first && moving.every((r) => home(r) === home(first)) ? home(first) : null
  const allowed = ['', ...folders].filter((f) => f !== from && !paths.some((p) => inFolder(f, p)))
  const typed = query.trim().replace(/^\/+|\/+$/g, '')
  const shown = allowed.filter((f) => (f || text.files.top).toLowerCase().includes(typed.toLowerCase()))
  const created = typed && !folders.includes(typed) ? (typed.includes('/') ? typed : joinPath(folder, typed)) : null
  const canCreate = created !== null && !folders.includes(created) && !paths.some((p) => inFolder(created, p))

  const move = (to: string) => {
    onClose()
    void library.move(
      projectId,
      moving.flatMap((r) => (r.kind === 'file' ? [r.file] : [])),
      paths,
      to,
    )
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog palette" initialFocus="auto">
        <DialogTitle className="visually-hidden">{text.files.moveTitle(whatOf(moving))}</DialogTitle>
        <Command
          className="command"
          loop
          filter={false}
          query={query}
          onQueryChange={setQuery}
          onAction={(value) => move(value.slice(2))}
        >
          <div className="command-search">
            <Search size={17} strokeWidth={1.75} aria-hidden="true" />
            <CommandInput
              className="command-input"
              aria-label={text.files.moveTitle(whatOf(moving))}
              placeholder={text.files.moveInput}
            />
          </div>
          <p className="command-status" role="status">
            {shown.length || canCreate ? '' : text.files.moveNone}
          </p>
          <CommandList className="command-list">
            {shown.map((f) => (
              <CommandItem key={f} value={`f:${f}`} label={f || text.files.top} className="command-item">
                <FileIcon family="folder" />
                <span className="command-text">{f || text.files.top}</span>
              </CommandItem>
            ))}
            {canCreate && created ? (
              <CommandItem value={`n:${created}`} label={created} className="command-item">
                <FolderPlus className="command-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
                <span className="command-text">{text.files.moveCreate(created)}</span>
              </CommandItem>
            ) : null}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}

export function TagDialog({
  projectId,
  what,
  files,
  known,
  open,
  onClose,
}: {
  projectId: ProjectId
  what: string
  files: readonly FileInfo[]
  known: readonly string[]
  open: boolean
  onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog" initialFocus="content">
        <DialogTitle className="dialog-title">{text.files.tagTitle(what)}</DialogTitle>
        <DialogDescription className="dialog-description">{text.files.tagHint}</DialogDescription>
        <TagEditor projectId={projectId} files={files} known={known} readOnly={false} />
        <div className="dialog-actions tag-done">
          <DialogClose className="button primary">{text.files.done}</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}

import { AinaIcon } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Command, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { useEffect, useRef, useState } from 'react'
import { folderProblem } from '../../../../server/src/core/filename'
import type { ProjectId } from '../../domain'
import { type FileInfo, inFolder, joinPath, parentOf } from '../../state/files'
import { text } from '../../text'
import { SearchIcon } from '../parts'
import { FileIcon } from './fileIcon'
import type { Row } from './rows'
import { addTags, TagEditor } from './Tags'

export const whatOf = (rows: readonly Row[]) => {
  const [only] = rows
  return rows.length === 1 && only ? text.files.whatOne(only.name) : text.files.whatMany(rows.length)
}

/** Picks where to move files and folders: an existing folder, or a new one typed here. */
export function MoveDialog({
  rows,
  folder,
  folders,
  onMove,
  onClose,
}: {
  rows: readonly Row[] | null
  /** The folder on screen: a new name goes in it. */
  folder: string
  folders: readonly string[]
  onMove: (to: string) => void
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
  const typed = query
    .normalize('NFC')
    .trim()
    .replace(/^\/+|\/+$/g, '')
  const shown = allowed.filter((f) => (f || text.files.top).toLowerCase().includes(typed.toLowerCase()))
  const created = typed && !folders.includes(typed) ? (typed.includes('/') ? typed : joinPath(folder, typed)) : null
  const problem = created && folderProblem(created)
  const canCreate =
    created !== null && !problem && !folders.includes(created) && !paths.some((p) => inFolder(created, p))

  return (
    <Dialog presentation="auto" open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="aina-dialog palette" initialFocus="auto">
        <DialogTitle className="visually-hidden">{text.files.moveTitle(whatOf(moving))}</DialogTitle>
        <Command
          className="command"
          loop
          filter={false}
          query={query}
          onQueryChange={setQuery}
          onAction={(value) => onMove(value.slice(2))}
        >
          <div className="command-search">
            <SearchIcon />
            <CommandInput
              className="command-input"
              {...noAutofill}
              aria-label={text.files.moveTitle(whatOf(moving))}
              placeholder={text.files.moveInput}
            />
          </div>
          <p className="command-status" role="status">
            {shown.length || canCreate ? '' : problem || text.files.moveNone}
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
                <AinaIcon name="add-folder" className="command-icon" width={16} height={16} />
                <span className="command-text">{text.files.moveCreate(created)}</span>
              </CommandItem>
            ) : null}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}

export type Merge = { readonly from: string; readonly to: string; readonly onAnswer: (merge: boolean) => void }

/** Two folders with one name become one, and nothing tells their files apart afterwards. */
export function MergeDialog({ merge, onClose }: { merge: Merge | null; onClose: () => void }) {
  // Kept while the dialog animates away.
  const last = useRef(merge)
  if (merge) last.current = merge
  const shown = merge ?? last.current
  const agreed = useRef(false)
  return (
    <AlertDialog
      open={merge !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      onOpenChangeComplete={(open) => {
        // Answered once it is gone: it gives the focus back on closing, and a name's box may open next.
        if (open) return
        last.current?.onAnswer(agreed.current)
        agreed.current = false
        last.current = null
      }}
    >
      <AlertDialogBackdrop className="aina-backdrop" />
      <AlertDialogContent className="aina-dialog">
        <AlertDialogTitle className="aina-dialog-title">
          {shown ? text.files.mergeTitle(shown.to) : ''}
        </AlertDialogTitle>
        <AlertDialogDescription className="aina-dialog-description">
          {shown ? text.files.mergeBody(shown.from, shown.to) : ''}
        </AlertDialogDescription>
        <div className="aina-inline" data-end="">
          <AlertDialogClose className="aina-button">{text.files.mergeCancel}</AlertDialogClose>
          <AlertDialogClose
            className="aina-button"
            data-variant="primary"
            onClick={() => {
              agreed.current = true
            }}
          >
            {text.files.mergeConfirm}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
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
  const [draft, setDraft] = useState('')
  useEffect(() => {
    if (!open) setDraft('')
  }, [open])
  return (
    <Dialog presentation="auto" open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogBackdrop className="aina-backdrop" />
      <DialogContent className="aina-dialog" initialFocus="content">
        <DialogTitle className="aina-dialog-title">{text.files.tagTitle(what)}</DialogTitle>
        <DialogDescription className="aina-dialog-description">{text.files.tagHint}</DialogDescription>
        <TagEditor
          projectId={projectId}
          files={files}
          known={known}
          readOnly={false}
          draft={draft}
          onDraft={setDraft}
        />
        <div className="aina-inline tag-done" data-end="">
          <DialogClose className="aina-button" data-variant="primary" onClick={() => addTags(projectId, files, draft)}>
            {text.files.done}
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}

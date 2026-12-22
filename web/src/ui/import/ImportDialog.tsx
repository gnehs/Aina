import { Dialog, DialogBackdrop, DialogContent } from '@ui-sdk/react/dialog'
import { useRef, useState } from 'react'
import '../../styles/import.css'
import { notify } from '../../state/feedback'
import { beginEdit, heldLibrary, library, refreshLibrary } from '../../state/files'
import { closeImport, type ImportRequest, useImportRequest } from '../../state/imports'
import { text } from '../../text'
import { NewImport } from './NewImport'
import { RowsImport } from './RowsImport'

/**
 * Giving an import up. A file sent only for it goes to the trash, where it can be brought back. One that
 * already existed, or that someone has since replaced, stays.
 */
async function giveUp({ key, projectId, file, origin }: ImportRequest) {
  closeImport(key)
  if (origin !== 'upload') return
  if (file.version > 1) return notify(text.imports.cancelledNewVersion(file.name))
  await refreshLibrary(projectId)
  const list = heldLibrary(projectId)
  const now = list.status === 'ready' ? list.files.find((f) => f.id === file.id) : undefined
  if (now?.version !== file.version) return notify(text.imports.kept(file.name))
  await library.remove(beginEdit(projectId), [now], [], text.imports.cancelled(now.name))
}

export default function ImportDialog() {
  const request = useImportRequest()
  // Kept while the dialog animates away.
  const last = useRef(request)
  if (request) last.current = request
  const shown = request ?? last.current
  /** A write on its way cannot be called back, so the dialog waits for it. */
  const [writing, setWriting] = useState(false)
  if (!shown) return null

  return (
    <Dialog
      open={request !== null}
      dismissible={!writing}
      closeOnOutsidePress={false}
      onOpenChange={(open) => {
        if (!open && request) void giveUp(request)
      }}
    >
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog import" initialFocus="content">
        {shown.target.kind === 'new' ? (
          <NewImport key={shown.key} request={shown} place={shown.target.place} onWriting={setWriting} />
        ) : (
          <RowsImport key={shown.key} request={shown} nodeId={shown.target.nodeId} onWriting={setWriting} />
        )}
      </DialogContent>
    </Dialog>
  )
}

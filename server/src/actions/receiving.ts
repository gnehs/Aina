/** A file that a program beside aina holds → the project's library, by the same steps an upload takes. */
import type { WriteMeta } from '../changes/committer'
import type { AtLeast } from '../core/access'
import type { Session } from '../core/actor'
import { fail } from '../core/errors'
import type { ProjectId, UploadId } from '../core/ids'
import { text } from '../core/text'
import type { WriteHandle } from '../gate/gate'
import type { Files } from './files'

/** Lists an upload whose bytes have arrived, through files.upload. Answers with the file's id. */
export type FinishUpload = (
  session: Session,
  projectId: ProjectId,
  id: UploadId,
  reason: string,
  /** The persona it is from, when whoever sent the file said one. */
  as: string | undefined,
) => Promise<string>

export async function receiveFile(
  deps: { readonly files: Files; readonly finishUpload: FinishUpload },
  h: WriteHandle<AtLeast<'use'>>,
  meta: WriteMeta,
  file: {
    readonly folder: string
    readonly name: string
    readonly size: number
    readonly reason: string
    /** Throws once whoever sends it no longer may. Asked again up to the moment the file is listed. */
    readonly still?: () => unknown
    /** The next piece, or null at the end. */
    readonly next: () => Promise<Uint8Array | null>
  },
): Promise<string> {
  const { session, project } = h
  const { folder, name, size, still } = file
  const upload = deps.files.project.startUpload(h, meta, { folder, name, size }, still)
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const piece = await file.next()
      if (piece === null) return controller.close()
      if (piece.length) controller.enqueue(new Uint8Array(piece))
    },
  })
  try {
    const done = await deps.files.web.append(session, project.id, upload.uploadId, 0, body)
    if (done.kind === 'refused') return fail.notAllowed(done.message)
    if (done.kind !== 'complete') return fail.notAllowed(text.files.rules.incomplete)
    const as = meta.actor.kind === 'agent' ? meta.actor.persona?.name : undefined
    return await deps.finishUpload(session, project.id, upload.uploadId, file.reason, as)
  } catch (e) {
    await deps.files.project.cancelUpload(h, upload.uploadId).catch(() => undefined)
    throw e
  }
}

/**
 * Pictures on their way into a doc (decision 37). A pasted or dropped file goes to the project's library
 * through the ordinary resumable upload, and its block is made only when it is there, so a doc never holds
 * a block for a picture that is not. Kept outside any page: leaving the doc does not lose the picture.
 */
import { useSyncExternalStore } from 'react'
import type { NodeId, ProjectId } from '../../../domain'
import { notify } from '../../../state/feedback'
import { addUploads, type Upload, useUploads, whenUploaded } from '../../../state/uploads'
import { text } from '../../../text'
import { imageBlockFor, type PixelSize } from './blocks'
import type { DocSession } from './session'

const t = text.doc.image

/** What the file library shows in place; server/src/core/image-size.ts. */
export const PICTURE_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
]

export const contentPath = (projectId: ProjectId, fileId: string, version: number) =>
  `/api/files/content/${encodeURIComponent(projectId)}/${fileId}/${version}`

/** As a browser shows it, a photo's turn applied. Empty when it cannot be read: the picture still goes in. */
export async function sizeOf(source: Blob | string): Promise<PixelSize> {
  try {
    if (typeof source !== 'string') {
      const bitmap = await createImageBitmap(source)
      const size = { naturalWidth: bitmap.width, naturalHeight: bitmap.height }
      bitmap.close()
      return size
    }
    const image = new Image()
    image.src = source
    await image.decode()
    return image.naturalWidth ? { naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight } : {}
  } catch {
    return {}
  }
}

/** A name of its own: a second file of one name would be a new version of the first. */
function named(file: File): File {
  const dot = file.name.lastIndexOf('.')
  const extension = dot > 0 ? file.name.slice(dot) : `.${file.type.split('/')[1] ?? 'png'}`
  const stem = dot > 0 ? file.name.slice(0, dot) : ''
  // What a browser calls a picture on the clipboard.
  const base = stem && stem !== 'image' ? stem.slice(0, 80) : t.pasted
  const own = `${base}-${crypto.randomUUID().slice(0, 8)}${extension}`
  return new File([file], own, { type: file.type })
}

let pending: ReadonlyMap<number, NodeId> = new Map()
const listeners = new Set<() => void>()
function track(change: (next: Map<number, NodeId>) => void) {
  const next = new Map(pending)
  change(next)
  pending = next
  for (const l of listeners) l()
}

export function addPictures(
  to: { projectId: ProjectId; nodeId: NodeId; session: DocSession },
  files: readonly File[],
  after: string | null,
) {
  const pictures = files.filter((f) => PICTURE_TYPES.includes(f.type))
  if (pictures.length < files.length) notify(t.onlyPictures)
  const ids = addUploads(
    to.projectId,
    pictures.map((f) => ({ file: named(f), folder: t.folder })),
  )
  /** The blocks made so far, by place in the batch, so they keep its order however uploads finish. */
  const made: (string | undefined)[] = []
  track((next) => {
    for (const id of ids) next.set(id, to.nodeId)
  })
  for (const [i, id] of ids.entries()) {
    void whenUploaded(id).then(async (file) => {
      if (file && PICTURE_TYPES.includes(file.mime)) {
        const block = imageBlockFor(crypto.randomUUID(), file.id, file.version, await sizeOf(pictures[i] as File))
        const earlier = made.slice(0, i).findLast((b) => b !== undefined)
        made[i] = block.id
        to.session.insert(block, earlier ?? after)
      } else if (file) notify(t.onlyPictures)
      track((next) => next.delete(id))
    })
  }
}

/** This doc's pictures still on their way, for the list above it. */
export function usePendingPictures(nodeId: NodeId): readonly Upload[] {
  const mine = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => pending,
  )
  return useUploads().filter((u) => mine.get(u.id) === nodeId && u.status !== 'done')
}

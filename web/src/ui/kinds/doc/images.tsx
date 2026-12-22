/** A doc's pictures as shown: the block itself, the list of uploads, and the two dialogs. */
import { Button, Dialog, DialogClose, Field, FileDrop, Form, Inline, Input, Progress, RadioGroup } from '@aina/ui'
import { ImageOff, SlidersHorizontal } from 'lucide-react'
import { createContext, useContext, useEffect, useState } from 'react'
import type { ProjectId } from '../../../domain'
import { type FileInfo, refreshLibrary, useHeldLibrary, useLibrary } from '../../../state/files'
import { useRoute } from '../../../state/router'
import { dropUploads, retryUploads, type Upload } from '../../../state/uploads'
import { text } from '../../../text'
import { parseStoredImage } from './blocks'
import { contentPath, PICTURE_TYPES, sizeOf } from './pictures'
import type { DocEditor } from './schema'

const t = text.doc.image

/** Opens the settings of one picture; the dialog belongs to the editor, not to a block inside it. */
export const ImageSettings = createContext<(blockId: string) => void>(() => undefined)

/** What a stored picture's block holds, and the little of the editor that showing it needs. */
type ImageBlock = {
  readonly id: string
  readonly props: {
    readonly url: string
    readonly name: string
    readonly caption: string
    readonly previewWidth?: number | undefined
    readonly naturalWidth?: number | undefined
    readonly naturalHeight?: number | undefined
  }
}
type Host = {
  readonly isEditable: boolean
  updateBlock(id: string, update: { props: Record<string, string | number | undefined> }): unknown
}

function Quiet({ words, children }: { words: string; children?: React.ReactNode }) {
  return (
    <div className="doc-image-quiet">
      <ImageOff size={18} strokeWidth={1.75} aria-hidden="true" />
      <span>{words}</span>
      {children}
    </div>
  )
}

/**
 * The room a picture takes: its width, never wider than the page, and its height from its shape, so
 * nothing moves when the bytes arrive.
 */
function roomOf({ previewWidth, naturalWidth, naturalHeight }: ImageBlock['props']) {
  const width = previewWidth ?? naturalWidth
  if (!width) return {}
  if (!naturalWidth || !naturalHeight) return { width }
  return { width, height: Math.max(1, Math.round((width * naturalHeight) / naturalWidth)) }
}

/** A picture of the library, or a quiet line when there is none to show. Never the file's name. */
export function StoredImage({ block, editor }: { block: ImageBlock; editor: Host }) {
  const route = useRoute()
  return route.name === 'node' ? <Shown projectId={route.projectId} block={block} editor={editor} /> : null
}

function Shown({ projectId, block, editor }: { projectId: ProjectId; block: ImageBlock; editor: Host }) {
  const settings = useContext(ImageSettings)
  const at = parseStoredImage(block.props.url)
  const library = useLibrary(projectId)
  const file = library.status === 'ready' ? library.files.find((f) => f.id === at?.fileId) : undefined
  const [asked, setAsked] = useState('')
  const [failed, setFailed] = useState('')
  const unknown = library.status === 'ready' && !file
  // One uploaded a moment ago by someone else is not in a list read before: ask once more before saying so.
  useEffect(() => {
    if (unknown) void refreshLibrary(projectId).then(() => setAsked(block.props.url))
  }, [unknown, projectId, block.props.url])

  if (!at) return null
  const editable = editor.isEditable
  const { width, height } = roomOf(block.props)
  const loading = library.status === 'loading' || (unknown && asked !== block.props.url)
  if (!loading && (!file || failed === block.props.url)) return <Quiet words={t.gone} />
  if (file && file.version !== at.version) {
    const takeNewVersion = async () => {
      const url = `aina://file/${at.fileId}/${file.version}`
      const size = await sizeOf(contentPath(projectId, at.fileId, file.version))
      editor.updateBlock(block.id, { props: { url, naturalWidth: undefined, naturalHeight: undefined, ...size } })
    }
    return (
      <Quiet words={t.replaced}>
        {editable ? (
          <button type="button" className="button small" onClick={() => void takeNewVersion()}>
            {t.useNew}
          </button>
        ) : null}
      </Quiet>
    )
  }
  return (
    <figure className="doc-image">
      {loading ? (
        <div className="doc-image-room" style={{ width, aspectRatio: height ? `${width} / ${height}` : undefined }} />
      ) : (
        <img
          src={contentPath(projectId, at.fileId, at.version)}
          alt={block.props.name || block.props.caption || t.untitled}
          width={width}
          height={height}
          draggable={false}
          onError={() => setFailed(block.props.url)}
        />
      )}
      {block.props.caption ? <figcaption>{block.props.caption}</figcaption> : null}
      {editable ? (
        <button type="button" className="doc-image-edit" aria-label={t.settings} onClick={() => settings(block.id)}>
          <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
    </figure>
  )
}

export function PendingPictures({ uploads }: { uploads: readonly Upload[] }) {
  if (!uploads.length) return null
  return (
    <ul className="doc-uploads" aria-live="polite">
      {uploads.map((u) => (
        <li key={u.id}>
          {u.status === 'failed' ? (
            <>
              <p>{t.failedUpload(u.name, u.problem ?? '')}</p>
              <Inline>
                <button type="button" className="button small" onClick={() => retryUploads([u.id])}>
                  {t.retry}
                </button>
                <button type="button" className="button small ghost" onClick={() => dropUploads([u.id])}>
                  {t.remove}
                </button>
              </Inline>
            </>
          ) : (
            <>
              <Progress label={t.uploading(u.name)} value={u.size ? Math.round((100 * u.sent) / u.size) : null} />
              <button type="button" className="button small ghost" onClick={() => dropUploads([u.id])}>
                {t.remove}
              </button>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Upload one, or take one the library has. */
export function PicturePicker({
  projectId,
  onClose,
  onFiles,
  onChoose,
}: {
  projectId: ProjectId
  onClose: () => void
  onFiles: (files: File[]) => void
  onChoose: (file: FileInfo) => void
}) {
  useLibrary(projectId)
  const library = useHeldLibrary(projectId)
  const pictures =
    library.status === 'ready'
      ? library.files
          .filter((f) => PICTURE_TYPES.includes(f.mime))
          .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, 200)
      : null
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t.insert}>
      <FileDrop
        accept={[...PICTURE_TYPES]}
        multiple
        onFiles={(files) => {
          onFiles(files)
          onClose()
        }}
      />
      <h3 className="doc-picker-title">{t.library}</h3>
      {pictures === null ? (
        <p className="muted">{t.loading}</p>
      ) : pictures.length === 0 ? (
        <p className="muted">{t.empty}</p>
      ) : (
        <ul className="doc-picker">
          {pictures.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                title={f.name}
                aria-label={t.choose(f.name)}
                onClick={() => {
                  onChoose(f)
                  onClose()
                }}
              >
                <img src={contentPath(projectId, f.id, f.version)} alt="" loading="lazy" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}

const widths = { small: 240, medium: 480, large: 720 } as const

export function PictureSettings({
  editor,
  blockId,
  onClose,
}: {
  editor: DocEditor
  blockId: string
  onClose: () => void
}) {
  const block = editor.getBlock(blockId)
  const image = block?.type === 'image' ? block : null
  const [alt, setAlt] = useState(image?.props.name ?? '')
  const now = image?.props.previewWidth
  const preset = (Object.keys(widths) as (keyof typeof widths)[]).find((k) => widths[k] === now)
  const [width, setWidth] = useState<string>(preset ?? (now ? 'custom' : 'fit'))
  if (!image) return null
  const save = () => {
    const previewWidth = width === 'fit' ? undefined : width === 'custom' ? now : widths[width as keyof typeof widths]
    editor.updateBlock(blockId, { props: { name: alt.replace(/\s+/g, ' ').trim(), previewWidth } })
    onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t.settings}>
      <Form onSubmit={save}>
        <Field label={t.alt} hint={t.altHint}>
          <Input value={alt} maxLength={500} autoComplete="off" onChange={(e) => setAlt(e.currentTarget.value)} />
        </Field>
        <RadioGroup
          label={t.width}
          value={width}
          onChange={setWidth}
          options={[
            ...(['small', 'medium', 'large', 'fit'] as const).map((value) => ({ value, label: t.widths[value] })),
            ...(now && !preset ? [{ value: 'custom' as const, label: t.custom(now) }] : []),
          ]}
        />
        <Inline>
          <DialogClose>{t.cancel}</DialogClose>
          <Button type="submit" variant="primary">
            {t.save}
          </Button>
        </Inline>
      </Form>
    </Dialog>
  )
}

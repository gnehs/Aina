/** A doc's pictures as shown: the block itself, the list of uploads, and the two dialogs. */
import {
  AinaIcon,
  Button,
  Dialog,
  DialogClose,
  Field,
  FileDrop,
  Form,
  IconButton,
  Inline,
  Input,
  Progress,
  RadioGroup,
} from '@aina/ui'
import { createContext, useContext, useEffect, useState } from 'react'
import { contentUrl } from '../../../api/address'
import type { ProjectId } from '../../../domain'
import { type FileInfo, refreshLibrary, useHeldLibrary, useLibrary } from '../../../state/files'
import { useRoute } from '../../../state/router'
import { dropUploads, retryUploads, type Upload } from '../../../state/uploads'
import { text } from '../../../text'
import { parseStoredImage } from './blocks'
import { PICTURE_TYPES, sizeOf } from './pictures'
import type { DocEditor } from './schema'

const t = text.doc.image
const up = text.files.upload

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

function Quiet({ words }: { words: string }) {
  return (
    <div className="doc-image-quiet">
      <AinaIcon name="gallery" />
      <span>{words}</span>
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

/** A picture that does not load is asked for again after each of these: the server can be busy, or away for a moment. */
const AGAIN_MS = [3_000, 6_000, 12_000, 24_000, 48_000]

function Picture({ src, alt, width, height }: { src: string; alt: string; width?: number; height?: number }) {
  const [failures, setFailures] = useState(0)
  const [turn, setTurn] = useState(0)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const wait = AGAIN_MS[failures - 1]
    if (wait === undefined) return
    const timer = setTimeout(() => setTurn(failures), wait)
    return () => clearTimeout(timer)
  }, [failures])
  const failed = failures > 0 && !seen
  return (
    <>
      {failed ? <Quiet words={failures > AGAIN_MS.length ? t.gone : t.again} /> : null}
      <img
        key={turn}
        src={src}
        alt={alt}
        width={width}
        height={height}
        draggable={false}
        hidden={failed}
        onLoad={() => setSeen(true)}
        onError={() => setFailures(failures + 1)}
      />
    </>
  )
}

/**
 * The version of a library file the block names, or a quiet line when there is none to show. Never the
 * file's name.
 */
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
  const unknown = library.status === 'ready' && !file
  // One uploaded a moment ago by someone else is not in a list read before: ask once more before saying so.
  useEffect(() => {
    if (unknown) void refreshLibrary(projectId).then(() => setAsked(block.props.url))
  }, [unknown, projectId, block.props.url])

  if (!at) return null
  const editable = editor.isEditable
  const { width, height } = roomOf(block.props)
  const loading = library.status === 'loading' || (unknown && asked !== block.props.url)
  if (!loading && !file) return <Quiet words={t.gone} />
  const newer = file && file.version > at.version ? file.version : null
  const takeNewVersion = async (version: number) => {
    const url = `aina://file/${at.fileId}/${version}`
    const size = await sizeOf(contentUrl(projectId, at.fileId, version))
    editor.updateBlock(block.id, { props: { url, naturalWidth: undefined, naturalHeight: undefined, ...size } })
  }
  return (
    <figure className="doc-image">
      {loading ? (
        <div className="doc-image-room" style={{ width, aspectRatio: height ? `${width} / ${height}` : undefined }} />
      ) : (
        <Picture
          key={block.props.url}
          src={contentUrl(projectId, at.fileId, at.version)}
          alt={block.props.name || block.props.caption || t.untitled}
          width={width}
          height={height}
        />
      )}
      {editable && newer ? (
        <p className="doc-image-newer">
          <span>{t.newer}</span>
          <Button small onClick={() => void takeNewVersion(newer)}>
            {t.useNew}
          </Button>
        </p>
      ) : null}
      {block.props.caption ? <figcaption>{block.props.caption}</figcaption> : null}
      {editable ? (
        <button type="button" className="doc-image-edit" aria-label={t.settings} onClick={() => settings(block.id)}>
          <AinaIcon name="tuning-2" />
        </button>
      ) : null}
    </figure>
  )
}

/** How this doc's pictures are getting on. Over the foot of the page, so the line being written never moves. */
export function PendingPictures({ uploads }: { uploads: readonly Upload[] }) {
  if (!uploads.length) return null
  return (
    <ul className="doc-uploads" data-aina-on="raised" aria-label={up.tray}>
      {uploads.map((u) =>
        u.status === 'failed' ? (
          <li key={u.id}>
            <p role="alert">{t.failedUpload(u.name, u.problem ?? '')}</p>
            <Inline>
              <Button small onClick={() => retryUploads([u.id])}>
                {t.retry}
              </Button>
              <Button small variant="ghost" onClick={() => dropUploads([u.id])}>
                {t.remove}
              </Button>
            </Inline>
          </li>
        ) : (
          <li key={u.id}>
            <Progress
              label={u.name}
              value={u.size ? Math.min(100, Math.floor((u.sent / u.size) * 100)) : 0}
              detail={u.status === 'waiting' ? up.waiting : u.status === 'offline' ? up.offline : undefined}
            />
            <IconButton small label={up.cancel(u.name)} onClick={() => dropUploads([u.id])}>
              <AinaIcon name="close" />
            </IconButton>
          </li>
        ),
      )}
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
                <img src={`${contentUrl(projectId, f.id, f.version)}?size=small`} alt="" loading="lazy" />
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

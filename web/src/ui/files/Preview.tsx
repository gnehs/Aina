import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { ChevronLeft, ChevronRight, Download, ExternalLink, X } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useState } from 'react'
import { contentUrl } from '../../api/address'
import type { ProjectId } from '../../domain'
import type { FileInfo } from '../../state/files'
import { text } from '../../text'
import { fileSize } from '../format'
import { FileName } from './FileList'
import { FileIcon } from './fileIcon'

/** Enough to read any ordinary text file, small enough for the page to stay quick. */
const TEXT_BYTES = 512 * 1024

/**
 * What a browser shows by itself. The server decides again on its own (adapters/files.ts): anything it
 * will not show in place comes as a download, so a type missing there fails here instead of running.
 */
const shows = {
  image: /^image\/(png|jpeg|gif|webp|avif|bmp|x-icon)$/,
  video: /^video\/(mp4|webm|ogg|quicktime)$/,
  audio: /^audio\/(mpeg|mp4|aac|ogg|wav|flac)$/,
} as const

/** What a preview needs to know of a file. */
export type Previewed = Pick<FileInfo, 'id' | 'name' | 'version' | 'size' | 'mime' | 'family'>

export function Preview({
  projectId,
  file,
  missing,
  onStep,
  onClose,
}: {
  projectId: ProjectId
  /** The file to show, or null while closed. */
  file: Previewed | null
  /** The address names a file that is not in the list. */
  missing: boolean
  onStep: ((by: 1 | -1) => void) | null
  onClose: () => void
}) {
  // Kept while the dialog animates away, when the address no longer names a file.
  const [last, setLast] = useState(file)
  useEffect(() => {
    if (file) setLast(file)
  }, [file])
  const shown = file ?? last
  const url = shown && contentUrl(projectId, shown.id, shown.version)

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!onStep || (e.target as HTMLElement).closest('video, audio, pre')) return
    if (e.key === 'ArrowRight') onStep(1)
    else if (e.key === 'ArrowLeft') onStep(-1)
  }

  return (
    <Dialog open={file !== null || missing} onOpenChange={(o) => !o && onClose()}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="preview" initialFocus="content" onKeyDown={onKeyDown}>
        <header className="preview-head">
          <DialogTitle className="preview-title">
            {missing || !shown ? (
              text.files.preview
            ) : (
              <>
                <FileIcon family={shown.family} />
                <FileName name={shown.name} />
                <span className="preview-meta">{fileSize(shown.size)}</span>
              </>
            )}
          </DialogTitle>
          <div className="panel-buttons">
            {onStep ? (
              <>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={text.files.previewPrevious}
                  onClick={() => onStep(-1)}
                >
                  <ChevronLeft size={19} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={text.files.previewNext}
                  onClick={() => onStep(1)}
                >
                  <ChevronRight size={19} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </>
            ) : null}
            {shown && url && !missing ? (
              <>
                {shown.family === 'pdf' ? (
                  <a
                    className="icon-button"
                    href={url}
                    target="_blank"
                    rel="noopener"
                    aria-label={text.files.previewNewTab}
                  >
                    <ExternalLink size={17} strokeWidth={1.75} aria-hidden="true" />
                  </a>
                ) : null}
                <a className="icon-button" href={`${url}?download`} download aria-label={text.files.download}>
                  <Download size={18} strokeWidth={1.75} aria-hidden="true" />
                </a>
              </>
            ) : null}
            <button type="button" className="icon-button" aria-label={text.files.previewClose} onClick={onClose}>
              <X size={19} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="preview-body">
          {missing ? (
            <Message title={text.files.previewGone} />
          ) : shown && url ? (
            <Content key={url} file={shown} url={url} />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Message({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <div className="preview-message">
      <p className="preview-message-title">{title}</p>
      {body ? <p className="muted">{body}</p> : null}
      {children}
    </div>
  )
}

function Content({ file, url }: { file: Previewed; url: string }) {
  const [failed, setFailed] = useState(false)
  const onError = () => setFailed(true)
  const download = (
    <a className="button primary" href={`${url}?download`} download>
      <Download size={16} strokeWidth={1.75} aria-hidden="true" />
      {text.files.download}
    </a>
  )
  if (failed) {
    return (
      <Message title={text.files.previewFailed} body={text.files.previewFailedBody}>
        {download}
      </Message>
    )
  }
  if (shows.image.test(file.mime)) return <img className="preview-image" src={url} alt={file.name} onError={onError} />
  if (shows.video.test(file.mime)) {
    // biome-ignore lint/a11y/useMediaCaption: these are people's own files; captions are not something Aina has
    return <video className="preview-video" src={url} controls playsInline preload="metadata" onError={onError} />
  }
  if (shows.audio.test(file.mime)) {
    // biome-ignore lint/a11y/useMediaCaption: as above
    return <audio className="preview-audio" src={url} controls preload="metadata" onError={onError} />
  }
  if (file.family === 'pdf')
    return <iframe className="preview-frame" src={url} title={text.files.pdfFrame(file.name)} />
  if (file.family === 'text') return <TextPreview url={url} size={file.size} onError={onError} />
  return (
    <Message title={text.files.previewNone} body={text.files.previewNoneBody}>
      {download}
    </Message>
  )
}

/** UTF-8, or Big5 for the older Chinese files that are not. A cut inside a character is not an error. */
function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true })
  } catch {
    const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength))
    if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
    if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
    return new TextDecoder('big5').decode(bytes)
  }
}

/** Text is read and put on the page as text, so an HTML or SVG file shows its source and never runs. */
function TextPreview({ url, size, onError }: { url: string; size: number; onError: () => void }) {
  const [content, setContent] = useState<string | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: onError is a new function each time and only reports
  useEffect(() => {
    const stop = new AbortController()
    const headers = size > TEXT_BYTES ? { range: `bytes=0-${TEXT_BYTES - 1}` } : undefined
    fetch(url, { headers, signal: stop.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        setContent(decode(await r.arrayBuffer()))
      })
      .catch(() => {
        if (!stop.signal.aborted) onError()
      })
    return () => stop.abort()
  }, [url, size])
  if (content === null) {
    return (
      <p className="preview-message muted late" role="status">
        {text.files.previewLoading}
      </p>
    )
  }
  return (
    <div className="preview-text">
      {size > TEXT_BYTES ? <p className="preview-cut">{text.files.previewCut(fileSize(TEXT_BYTES))}</p> : null}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it */}
      <pre tabIndex={0}>{content}</pre>
    </div>
  )
}

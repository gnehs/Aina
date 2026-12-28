import './base.css'
import './Gallery.css'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Close, Picture } from './glyphs'
import { Image } from './Image'
import { sized } from './sized'
import { text } from './text'
import type { GalleryImage, GalleryProps } from './types'

const t = text.image

function Slide({ image }: { image: GalleryImage }) {
  const [failed, setFailed] = useState(!image.src)
  if (failed)
    return (
      <p className="aina-lightbox-slide-none">
        <Picture />
        {t.failed(image.alt ?? '')}
      </p>
    )
  return <img src={sized(image.src, 'large')} alt={image.alt ?? ''} loading="lazy" onError={() => setFailed(true)} />
}

/** The big view: one picture to a screen, swiped sideways, in the browser's own modal dialog. */
function Lightbox({
  label,
  images,
  start,
  onClose,
}: {
  label: string
  images: readonly GalleryImage[]
  start: number
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(start)
  const last = images.length - 1
  const current = images[Math.min(at, last)]

  useEffect(() => {
    const box = dialog.current
    if (!box || box.open) return
    box.showModal()
    if (track.current) track.current.scrollLeft = start * track.current.clientWidth
  }, [start])

  const go = (to: number) => {
    const box = track.current
    if (!box || to < 0 || to > last) return
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    box.scrollTo({ left: to * box.clientWidth, behavior: calm ? 'auto' : 'smooth' })
  }
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    go(at + (e.key === 'ArrowLeft' ? -1 : 1))
  }

  return (
    <dialog ref={dialog} className="aina-lightbox" aria-label={label} onClose={onClose} onKeyDown={key}>
      <div className="aina-lightbox-top">
        <span role="status">{t.position(Math.min(at, last) + 1, images.length)}</span>
        <button
          type="button"
          className="aina-lightbox-button"
          aria-label={text.closeDialog}
          onClick={() => dialog.current?.close()}
        >
          <Close />
        </button>
      </div>
      <div
        ref={track}
        className="aina-lightbox-track"
        onScroll={(e) => {
          const box = e.currentTarget
          if (box.clientWidth) setAt(Math.round(box.scrollLeft / box.clientWidth))
        }}
      >
        {images.map((image, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two places may show the same picture
          <div key={i} className="aina-lightbox-slide" inert={i !== at}>
            <Slide image={image} />
          </div>
        ))}
      </div>
      <div className="aina-lightbox-bottom">
        {/* aria-disabled and not disabled: a button that goes dead under the focus would drop it. */}
        <button
          type="button"
          className="aina-lightbox-button"
          aria-label={t.previous}
          aria-disabled={at <= 0}
          onClick={() => go(at - 1)}
        >
          <ArrowLeft />
        </button>
        <div className="aina-lightbox-caption">{current?.caption}</div>
        <button
          type="button"
          className="aina-lightbox-button"
          aria-label={t.next}
          aria-disabled={at >= last}
          onClick={() => go(at + 1)}
        >
          <ArrowRight />
        </button>
      </div>
    </dialog>
  )
}

export function Gallery({ label, images, empty }: GalleryProps) {
  const [open, setOpen] = useState<number | null>(null)
  const all = images.map((i) => (typeof i === 'string' ? { src: i } : i))
  if (!all.length) return <>{empty}</>
  return (
    <>
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets */}
      <ul className="aina-gallery" role="list" aria-label={label}>
        {all.map((image, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two places may show the same picture
          <li key={i}>
            <button
              type="button"
              className="aina-gallery-open"
              aria-label={t.open(image.alt || t.position(i + 1, all.length))}
              onClick={() => setOpen(i)}
            >
              <Image src={sized(image.src, 'small')} alt="" ratio="1/1" />
            </button>
            {image.caption ? <div className="aina-gallery-caption">{image.caption}</div> : null}
          </li>
        ))}
      </ul>
      {open === null ? null : <Lightbox label={label} images={all} start={open} onClose={() => setOpen(null)} />}
    </>
  )
}

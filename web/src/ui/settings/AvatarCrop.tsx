import '../../styles/avatar.css'
import { Button, Dialog, DialogClose, Inline } from '@aina/ui'
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client'
import { notify, reportFailure } from '../../state/feedback'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { type Crop, maxZoom, moved, whole, zoomed } from './crop'
import { croppedPicture, drawCrop, type Picture, type Preview, previewOf } from './picture'

const t = text.settings.avatar
const previewSizes = [64, 32, 20]
/** Drawn for a sharp screen; the style sheet says how large it shows. */
const stagePixels = 640
/** A finger that moved less than this only tapped. */
const tapPx = 4

const arrows: Record<string, { right: number; down: number; said: string }> = {
  ArrowLeft: { right: -1, down: 0, said: t.moved.left },
  ArrowRight: { right: 1, down: 0, said: t.moved.right },
  ArrowUp: { right: 0, down: -1, said: t.moved.up },
  ArrowDown: { right: 0, down: 1, said: t.moved.down },
}

/** 調整頭貼: which part of the picture shows, with what comes of it beside it. */
export default function AvatarCrop({ picture, onClose }: { picture: Picture; onClose: () => void }) {
  const [open, setOpen] = useState(true)
  return (
    <Dialog open={open} onOpenChange={setOpen} onClosed={onClose} title={t.adjust} wide>
      <Adjust picture={picture} onDone={() => setOpen(false)} />
    </Dialog>
  )
}

function Adjust({ picture, onDone }: { picture: Picture; onDone: () => void }) {
  const [crop, setCrop] = useState(() => whole(picture))
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState(false)
  const preview = useMemo(() => previewOf(picture, crop), [picture, crop])
  const id = useId()

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const step = e.key === '+' || e.key === '=' ? 1.1 : e.key === '-' ? 1 / 1.1 : null
    if (step === null) return
    e.preventDefault()
    setCrop((c) => zoomed(picture, c, c.zoom * step))
  }
  const onArrow = (e: KeyboardEvent) => {
    const arrow = arrows[e.key]
    if (!arrow) return onKeyDown(e)
    e.preventDefault()
    const step = e.shiftKey ? 0.1 : 0.02
    setCrop((c) => moved(picture, c, arrow.right * step, arrow.down * step))
    setSaid(arrow.said)
  }

  const use = async () => {
    setBusy(true)
    try {
      workspace.setMe(await api.call('account.set_avatar', { image: await croppedPicture(picture, crop) }))
      notify(t.saved, { type: 'success' })
      onDone()
    } catch (error) {
      reportFailure(error)
      setBusy(false)
    }
  }

  return (
    <>
      <div className="avatar-crop">
        <Stage
          picture={picture}
          crop={crop}
          ground={preview?.ground}
          onChange={setCrop}
          onKeyDown={onArrow}
          hint={`${id}-how`}
        />
        <ul className="avatar-previews" aria-label={t.result}>
          {previewSizes.map((px) => (
            <li key={px}>
              <Shown preview={preview} px={px} />
              <span className="field-hint">{px}</span>
            </li>
          ))}
        </ul>
        <label className="avatar-zoom">
          <span>{t.zoom}</span>
          <input
            type="range"
            min={1}
            max={maxZoom}
            step={0.01}
            value={crop.zoom}
            aria-valuetext={t.zoomed(crop.zoom)}
            onKeyDown={onKeyDown}
            onChange={(e) => {
              const zoom = Number(e.currentTarget.value)
              setCrop((c) => zoomed(picture, c, zoom))
            }}
          />
        </label>
        <p className="field-hint avatar-how" id={`${id}-how`}>
          {t.how}
        </p>
      </div>
      <p className="avatar-empty" role="status">
        {preview ? '' : t.empty}
      </p>
      <span className="visually-hidden" aria-live="polite">
        {said}
      </span>
      <Inline end>
        <DialogClose>{t.cancel}</DialogClose>
        <Button variant="primary" busy={busy} disabled={!preview} onClick={() => void use()}>
          {busy ? t.using : t.use}
        </Button>
      </Inline>
    </>
  )
}

function Shown({ preview, px }: { preview: Preview | null; px: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const c = canvas?.getContext('2d')
    if (!canvas || !c) return
    c.imageSmoothingQuality = 'high'
    c.clearRect(0, 0, canvas.width, canvas.height)
    if (preview) c.drawImage(preview.canvas, 0, 0, canvas.width, canvas.height)
  }, [preview])
  return (
    <canvas
      ref={ref}
      width={px * 3}
      height={px * 3}
      style={{ width: px, height: px }}
      role="img"
      aria-label={t.size(px)}
    />
  )
}

type Point = { readonly x: number; readonly y: number }
type StageProps = {
  readonly picture: Picture
  readonly crop: Crop
  readonly ground: Preview['ground'] | undefined
  readonly onChange: (next: (crop: Crop) => Crop) => void
  readonly onKeyDown: (e: KeyboardEvent) => void
  readonly hint: string
}

/** The square that is kept. One finger moves the picture, two also zoom it, a tap brings that place to the middle. */
function Stage({ picture, crop, ground, onChange, onKeyDown, hint }: StageProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const fingers = useRef(new Map<number, Point>())
  const travelled = useRef(0)
  useEffect(() => {
    if (canvas.current) drawCrop(canvas.current, picture, crop)
  }, [picture, crop])

  /** From the square's middle, in parts of the square. */
  const place = (e: PointerEvent<HTMLElement>): Point => {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: (e.clientX - box.left) / box.width - 0.5, y: (e.clientY - box.top) / box.height - 0.5 }
  }
  const middleOf = (points: readonly Point[]): Point => ({
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  })
  const apart = ([a, b]: readonly Point[]) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null)

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    if (fingers.current.size === 0) travelled.current = 0
    e.currentTarget.setPointerCapture(e.pointerId)
    fingers.current.set(e.pointerId, place(e))
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const held = fingers.current
    const last = held.get(e.pointerId)
    if (!last) return
    const now = place(e)
    const before = [...held.values()]
    held.set(e.pointerId, now)
    const after = [...held.values()]
    // A second finger makes it more than a tap, however still it is held.
    const width = e.currentTarget.clientWidth
    travelled.current += held.size > 1 ? tapPx : Math.hypot(now.x - last.x, now.y - last.y) * width
    if (travelled.current < tapPx) return
    const [from, to] = [middleOf(before), middleOf(after)]
    const [was, is] = [apart(before), apart(after)]
    onChange((c) => {
      const next = moved(picture, c, to.x - from.x, to.y - from.y)
      return was && is ? zoomed(picture, next, next.zoom * (is / was), to) : next
    })
  }
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    if (!fingers.current.delete(e.pointerId)) return
    if (e.type === 'pointerup' && fingers.current.size === 0 && travelled.current < tapPx) {
      const at = place(e)
      onChange((c) => moved(picture, c, -at.x, -at.y))
    }
  }

  return (
    <button
      type="button"
      className="avatar-stage"
      aria-label={t.stage}
      aria-describedby={hint}
      onKeyDown={onKeyDown}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <canvas
        ref={canvas}
        width={stagePixels}
        height={stagePixels}
        style={ground && { backgroundColor: `rgb(${ground.join(' ')})` }}
      />
    </button>
  )
}

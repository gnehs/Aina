/** The picture of the page, where the agent pressed, and the person's own hand on it while they are in control. */
import { noAutofill } from '@aina/ui/no-autofill'
import { useCallback, useEffect, useRef } from 'react'
import { text } from '../../../text'
import { takeInput } from './input'
import type { LiveState, LiveView } from './live'
import { copy, pageMenu } from './PageMenu'
import { shownLink } from './shown-url'

const t = text.browser

export function Stage({
  live,
  state,
  title,
  control,
  phone,
  covered,
  field,
  onLeave,
}: {
  live: LiveView
  state: LiveState
  title: string
  /** The person's mouse and keyboard go to the page. */
  control: boolean
  phone: boolean
  /** Something stands in front of the page: it takes no mouse and no keys. */
  covered: boolean
  field: React.RefObject<HTMLTextAreaElement | null>
  onLeave: () => void
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const latest = useRef({ phone, onLeave })
  latest.current = { phone, onLeave }
  const attach = useCallback(
    (el: HTMLCanvasElement | null) => {
      canvas.current = el
      live.drawOn(el)
    },
    [live],
  )
  useEffect(() => {
    if (!control || !canvas.current || !field.current) return
    return takeInput({
      canvas: canvas.current,
      field: field.current,
      size: () => live.get().frame,
      touch: () => latest.current.phone,
      send: (input) => live.send({ type: 'input', input }),
      press: (...key) => live.press(...key),
      menu: ({ at, client, modifiers, word }) =>
        void live.lookAt(at, modifiers, word).then((spot) => {
          if (spot && canvas.current) void pageMenu.open({ payload: spot, anchor: client })
        }),
      copy: (cut) => void copy(live.selected()).then((done) => done && cut && live.press('Backspace', 8)),
      leave: () => latest.current.onLeave(),
    })
  }, [control, live, field])

  // Straight to the elements: this comes with every other move of the pointer.
  const where = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    const [picture, line] = [canvas.current, where.current]
    if (!control || !picture || !line) return
    const move = (e: PointerEvent) => {
      const box = picture.getBoundingClientRect()
      line.toggleAttribute('data-aside', e.clientY > box.bottom - 40 && e.clientX < box.left + box.width / 2)
    }
    const clear = () => {
      line.hidden = true
    }
    live.onUnder = ({ cursor, link }) => {
      picture.style.cursor = cursor
      line.textContent = link === null ? '' : shownLink(link)
      line.hidden = link === null
    }
    picture.addEventListener('pointermove', move)
    picture.addEventListener('pointerleave', clear)
    return () => {
      live.onUnder = () => undefined
      picture.removeEventListener('pointermove', move)
      picture.removeEventListener('pointerleave', clear)
      picture.style.cursor = ''
      clear()
    }
  }, [control, live])

  const { frame, point } = state
  return (
    <div
      className="browser-screen"
      data-control={control || undefined}
      data-ready={frame ? '' : undefined}
      inert={covered}
      style={frame ? ({ '--page-w': frame.width, '--page-h': frame.height } as React.CSSProperties) : undefined}
    >
      <canvas ref={attach} role="img" aria-label={frame ? t.screen(title) : t.screenAlt} />
      {frame && point && point.tab === frame.tab ? (
        <span
          key={point.id}
          className="browser-point"
          aria-hidden="true"
          style={{ left: `${(point.x / frame.width) * 100}%`, top: `${(point.y / frame.height) * 100}%` }}
        />
      ) : null}
      <p ref={where} className="browser-link" hidden aria-hidden="true" />
      {control ? (
        <span id="browser-field-hint" className="visually-hidden">
          {t.fieldHint}
        </span>
      ) : null}
      {control ? (
        <textarea
          ref={field}
          className="browser-field"
          aria-label={t.field}
          aria-describedby="browser-field-hint"
          autoCapitalize="off"
          {...noAutofill}
          autoCorrect="off"
          spellCheck={false}
          rows={1}
        />
      ) : null}
    </div>
  )
}

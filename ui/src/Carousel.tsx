import './base.css'
import './Carousel.css'
import { Children, isValidElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight } from './glyphs'
import { text } from './text'
import type { CarouselProps } from './types'

/** Where each slide rests, counted from the first one. */
const stops = (track: HTMLElement) => {
  const slides = [...track.children] as HTMLElement[]
  const first = slides[0]?.offsetLeft ?? 0
  const end = track.scrollWidth - track.clientWidth
  return slides.map((slide) => Math.min(slide.offsetLeft - first, end))
}

/** A native scroller that snaps: a finger, a trackpad and the arrow keys need no script. The buttons are for a mouse. */
export function Carousel({ label, children }: CarouselProps) {
  const track = useRef<HTMLUListElement>(null)
  /** Where the last press is still on its way to, so that pressing twice moves two slides. */
  const headed = useRef<number>(undefined)
  const [{ start, end }, setEdges] = useState({ start: true, end: true })
  const slides = Children.toArray(children)

  const measure = useCallback(() => {
    const el = track.current
    if (!el) return
    if (headed.current !== undefined && Math.abs(el.scrollLeft - headed.current) < 2) headed.current = undefined
    const next = { start: el.scrollLeft < 2, end: el.scrollLeft > el.scrollWidth - el.clientWidth - 2 }
    setEdges((now) => (now.start === next.start && now.end === next.end ? now : next))
  }, [])

  // After every render: the slides may have changed.
  useLayoutEffect(measure)
  useEffect(() => {
    if (!track.current || !slides.length) return
    const watch = new ResizeObserver(measure)
    watch.observe(track.current)
    return () => watch.disconnect()
  }, [measure, slides.length])

  const step = (by: 1 | -1) => {
    const el = track.current
    if (!el) return
    const from = headed.current ?? el.scrollLeft
    const all = stops(el)
    const to = by > 0 ? all.find((at) => at > from + 2) : all.findLast((at) => at < from - 2)
    if (to === undefined) return
    headed.current = to
    el.scrollTo({ left: to })
  }
  const byHand = () => {
    headed.current = undefined
  }

  // biome-ignore lint/complexity/noUselessFragments: Ui says an element, and nothing is what an empty row is
  if (!slides.length) return <></>
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for fields, and this only names what is inside
    <div className="aina-carousel" role="group" aria-label={label}>
      {start && end ? null : (
        <div className="aina-carousel-buttons">
          {/* aria-disabled, not disabled: reaching an end must not drop the keyboard's place. */}
          <button type="button" aria-label={text.carousel.previous} aria-disabled={start} onClick={() => step(-1)}>
            <ArrowLeft />
          </button>
          <button type="button" aria-label={text.carousel.next} aria-disabled={end} onClick={() => step(1)}>
            <ArrowRight />
          </button>
        </div>
      )}
      <ul
        className="aina-carousel-track"
        // biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets
        role="list"
        aria-label={label}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys scroll it, which needs the focus
        tabIndex={0}
        ref={track}
        onScroll={measure}
        onPointerDown={byHand}
        onWheel={byHand}
        onKeyDown={byHand}
      >
        {slides.map((slide, i) => (
          <li key={isValidElement(slide) ? slide.key : i}>{slide}</li>
        ))}
      </ul>
    </div>
  )
}

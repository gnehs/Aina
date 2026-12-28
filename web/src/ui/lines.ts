import { useCallback, useEffect, useRef, useState } from 'react'

/** Lines of a list, from the first to before the last. */
export type Lines = { readonly from: number; readonly to: number }

/** A list that landed somewhere else gets what is around that place when it has been still for this long. */
const STILL_MS = 100

/**
 * Which lines are to be in the page, of a list too long to have all of them there. `had` are the ones that are
 * now, `seen` the ones on the screen, and `spare` is how many more there are on each side of those: three times as
 * many where the list is going as where it came from.
 *
 * Somewhere else altogether, as when the scroll bar is dragged, it is only what is on the screen: all of it is new,
 * and twice that would not be drawn in time for the next frame.
 */
export function linesAround(had: Lines, seen: Lines, spare: number, down: boolean): Lines {
  if (seen.from >= had.to || seen.to <= had.from) return seen
  const behind = Math.ceil(spare / 2)
  const ahead = spare * 2 - behind
  const from = Math.max(0, seen.from - (down ? behind : ahead))
  const to = seen.to + (down ? ahead : behind)
  // Most of what scrolls by changes nothing.
  const near = (a: number, b: number) => Math.abs(a - b) < spare / 2
  const covers = (had.from === 0 || had.from < seen.from) && had.to > seen.to
  if (had.from === from && had.to === to) return had
  return covers && near(had.from, from) && near(had.to, to) ? had : { from, to }
}

/**
 * The lines to draw, and what to call when the list was scrolled or got another size. Call it inside flushSync
 * where it scrolls: left to React's own timing the lines arrive a frame late, and a fast flick shows blank paper.
 */
export function useLines(height: number, spare: number, start = 0) {
  const [lines, setLines] = useState<Lines>({ from: 0, to: 30 })
  const last = useRef({ top: 0, down: true })
  const still = useRef<ReturnType<typeof setTimeout>>(undefined)
  const look = useCallback(
    (el: HTMLElement) => {
      const top = Math.max(0, el.scrollTop - start)
      if (top !== last.current.top) last.current = { top, down: top > last.current.top }
      const seen = { from: Math.floor(top / height), to: Math.ceil((top + el.clientHeight) / height) }
      setLines((had) => linesAround(had, seen, spare, last.current.down))
      clearTimeout(still.current)
      still.current = setTimeout(() => setLines((had) => linesAround(had, seen, spare, last.current.down)), STILL_MS)
    },
    [height, spare, start],
  )
  useEffect(() => () => clearTimeout(still.current), [])
  return [lines, look] as const
}

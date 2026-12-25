/**
 * The Markdown editor's two sides scrolled as one (decision 47). A block is one line of source and may be a
 * picture as tall as the window, so the places are matched block by block and not by how far down they are.
 */

/** The top of one block: in the content of the side being scrolled, and in the other's. Both only go down. */
export type Stop = { from: number; to: number }
export type Box = { scrollHeight: number; clientHeight: number }

/**
 * Where the other side goes when one is at `top`. The line that is matched moves down the window with the
 * scrolling, from its top at the start to its bottom at the end, so both sides start and end together.
 */
export function followed(stops: readonly Stop[], leader: Box, follower: Box, top: number): number {
  const max = leader.scrollHeight - leader.clientHeight
  const other = follower.scrollHeight - follower.clientHeight
  if (max <= 0 || other <= 0) return 0
  const y = (Math.min(Math.max(top, 0), max) * leader.scrollHeight) / max
  let before: Stop = { from: 0, to: 0 }
  let after: Stop = { from: leader.scrollHeight, to: follower.scrollHeight }
  for (const stop of stops) {
    // One out of order, or twice, would turn the other side back.
    if (stop.from <= before.from || stop.to <= before.to) continue
    if (stop.from >= leader.scrollHeight || stop.to >= follower.scrollHeight) continue
    if (stop.from > y) {
      after = stop
      break
    }
    before = stop
  }
  const to = before.to + ((y - before.from) * (after.to - before.to)) / (after.from - before.from)
  return (to * other) / follower.scrollHeight
}

/** The time in which what follows covers about two thirds of what is left. */
const GLIDE_MS = 40

/**
 * Keeps the box and the preview at the same place in the doc. Whichever the person, or the browser for them,
 * scrolled last leads and is never moved; the other glides after it.
 */
export function syncScroll({
  box,
  ruler,
  preview,
  content,
  starts,
}: {
  box: HTMLTextAreaElement
  /** Out of sight, set like the box: where a place in the text is, which wrapping decides. */
  ruler: HTMLElement
  /** The side that scrolls, and what is in it. */
  preview: HTMLElement
  content: HTMLElement
  /** Where in the text each block begins. */
  starts: () => readonly { id: string; start: number }[]
}) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)')
  /** Where each side was last, by the person's doing or ours. */
  const seen = new Map<HTMLElement, number>([
    [box, box.scrollTop],
    [preview, preview.scrollTop],
  ])
  let leader: HTMLElement = box
  /** Measured when first needed after something changed: from the box to the preview, and back. */
  let stops: { down: Stop[]; up: Stop[] } | null = null
  let glide: { side: HTMLElement; at: number; to: number; last: number; frame: number } | null = null
  let due = 0

  /*
   * One text node, written to and never replaced: a node that comes or goes makes the browser style the whole
   * page again (`:has`, decision 47), which in a long doc takes a tenth of a second.
   */
  const text = document.createTextNode('')
  ruler.replaceChildren(text)

  /** How far down the box's content each of these places in the text is. */
  const inBox = (offsets: readonly number[]) => {
    ruler.style.width = `${box.clientWidth}px`
    if (text.data !== box.value) text.data = box.value
    if (!text.length) return offsets.map(() => 0)
    const top = ruler.getBoundingClientRect().top
    const line = Number.parseFloat(getComputedStyle(ruler).lineHeight)
    const range = document.createRange()
    return offsets.map((offset) => {
      const from = Math.min(offset, text.length - 1)
      range.setStart(text, from)
      range.setEnd(text, from + 1)
      const rect = range.getClientRects()[0]
      // The rectangle is the letter's, which stands in the middle of its line.
      return rect ? rect.top - top - (line - rect.height) / 2 : 0
    })
  }

  const measure = () => {
    const blocks = new Map<string, Element>()
    for (const el of content.querySelectorAll<HTMLElement>('.bn-block-outer[data-id]'))
      blocks.set(el.dataset.id ?? '', el)
    // The preview comes after the typing: a block it has not drawn yet is left out.
    const both = starts().flatMap(({ id, start }) => {
      const el = blocks.get(id)
      return el ? [{ start, el }] : []
    })
    const froms = inBox(both.map((b) => b.start))
    const zero = preview.getBoundingClientRect().top + preview.clientTop - preview.scrollTop
    const down = both.map((b, i) => ({ from: froms[i] ?? 0, to: b.el.getBoundingClientRect().top - zero }))
    return { down, up: down.map(({ from, to }) => ({ from: to, to: from })) }
  }

  const put = (side: HTMLElement, top: number) => {
    side.scrollTop = top
    seen.set(side, side.scrollTop)
  }
  const stop = () => {
    if (glide) cancelAnimationFrame(glide.frame)
    glide = null
  }
  const step = (now: number) => {
    if (!glide) return
    // The first frame may be stamped before the moment it was asked for.
    glide.at += (glide.to - glide.at) * (1 - Math.exp(-Math.max(0, now - glide.last) / GLIDE_MS))
    glide.last = Math.max(now, glide.last)
    if (Math.abs(glide.to - glide.at) < 0.5) {
      put(glide.side, glide.to)
      glide = null
      return
    }
    put(glide.side, glide.at)
    glide.frame = requestAnimationFrame(step)
  }

  const align = () => {
    const follower = leader === box ? preview : box
    // A side with nothing to scroll says nothing about where the other should be; a hidden one has no height.
    if (leader.scrollHeight <= leader.clientHeight || !follower.clientHeight) return
    stops ??= measure()
    const to = followed(leader === box ? stops.down : stops.up, leader, follower, leader.scrollTop)
    if (glide?.side === follower) {
      glide.to = to
      return
    }
    stop()
    if (still.matches) return put(follower, to)
    if (Math.abs(to - follower.scrollTop) < 0.5) return
    glide = { side: follower, at: follower.scrollTop, to, last: performance.now(), frame: requestAnimationFrame(step) }
  }

  const scrolled = (e: Event) => {
    const side = e.currentTarget as HTMLElement
    const top = side.scrollTop
    const was = seen.get(side) ?? 0
    seen.set(side, top)
    // Where we put it, or where it was until what is in it got shorter.
    if (Math.abs(top - Math.min(was, side.scrollHeight - side.clientHeight)) <= 1) return
    leader = side
    if (glide?.side === side) stop()
    align()
  }

  /** What stands where has changed: the one that follows is put right, the one that leads stays. */
  const changed = () => {
    stops = null
    due ||= requestAnimationFrame(() => {
      due = 0
      align()
    })
  }
  const sizes = new ResizeObserver(changed)
  for (const el of [box, preview, content]) sizes.observe(el)
  const drawn = new MutationObserver(changed)
  drawn.observe(content, { subtree: true, childList: true, characterData: true })
  box.addEventListener('scroll', scrolled, { passive: true })
  preview.addEventListener('scroll', scrolled, { passive: true })

  return {
    /** The person typed: the box leads, and nothing is measured until something moves. */
    typed() {
      leader = box
      stops = null
      if (glide?.side === box) stop()
    },
    changed,
    /** Brings a place in the text into view, whether the box scrolls or, on a narrow screen, the page does. */
    show(offset: number) {
      const [y = 0] = inBox([offset])
      if (box.scrollHeight > box.clientHeight) {
        box.scrollTop = y - box.clientHeight / 2
        box.scrollIntoView({ block: 'nearest' })
        return
      }
      const page = box.closest('.main-scroll')
      if (!page) return
      const from = box.getBoundingClientRect().top + box.clientTop - page.getBoundingClientRect().top
      page.scrollTop += from + y - page.clientHeight / 2
    },
    dispose() {
      stop()
      cancelAnimationFrame(due)
      sizes.disconnect()
      drawn.disconnect()
      box.removeEventListener('scroll', scrolled)
      preview.removeEventListener('scroll', scrolled)
    },
  }
}

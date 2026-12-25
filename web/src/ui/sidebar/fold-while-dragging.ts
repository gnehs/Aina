import { type CSSProperties, type RefObject, useLayoutEffect, useRef, useState } from 'react'

type Fold = {
  readonly key: string
  readonly scroller: Element | null
  readonly scrolled: number
  readonly style: CSSProperties
}

/**
 * While a pointer drags a project, the section's projects show folded, so passing one takes a row's
 * travel. The held row must stay under the pointer, which aims by where the rows are: the tree keeps
 * the height it had and pads its top by what is hidden above that row, so the list neither scrolls nor
 * moves what is below it. Measured once, before the rows go.
 */
export function useFoldWhileDragging(root: RefObject<HTMLElement | null>) {
  const [fold, setFold] = useState<Fold | null>(null)
  const dropped = useRef(false)
  const before = useRef<Fold | null>(null)
  const rowOf = (key: string) => root.current?.querySelector(`[data-row-key="${CSS.escape(key)}"]`)

  // Runs once the rows are open again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the end of a fold moves the list
  useLayoutEffect(() => {
    const was = before.current
    before.current = fold
    if (fold || !was) return
    if (dropped.current) rowOf(was.key)?.scrollIntoView({ block: 'nearest' })
    else if (was.scroller) was.scroller.scrollTop = was.scrolled
  }, [fold])

  return {
    folded: fold !== null,
    style: fold?.style,
    start(key: string) {
      const tree = root.current
      const held = rowOf(key)
      if (!tree || !held) return
      let above = 0
      for (let el = held.previousElementSibling; el; el = el.previousElementSibling) {
        if (el.getAttribute('aria-level') !== '1') above += el.getBoundingClientRect().height
      }
      const scroller = tree.closest('.sidebar-scroll, .sidebar-footer')
      dropped.current = false
      setFold({
        key,
        scroller,
        scrolled: scroller?.scrollTop ?? 0,
        style: { boxSizing: 'border-box', minHeight: tree.getBoundingClientRect().height, paddingTop: above },
      })
    },
    stop: () => setFold(null),
    /** How the drag ended: a dropped project is brought into view, a cancelled one leaves the list as it was. */
    ended(how: 'drop' | 'cancel') {
      dropped.current = how === 'drop'
    },
  }
}

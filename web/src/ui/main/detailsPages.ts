/**
 * Details that are a first page of one line each and a page for each line (decision 13). The screen of the
 * node gives the shell the page's title (useNodeDetailsPage), and the details go between them (useDrillDown).
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useDetails } from './Details'
import { type DetailsPage, useGiveDetailsPage } from './detailsSlot'

/**
 * For the screen of the node. The details open when a page of them is asked for, and closed, they open at
 * their first page the next time. `page` stays the same object until it changes; `toFirst` leaves every page.
 */
export function useNodeDetailsPage(page: DetailsPage | null, toFirst: () => void) {
  const details = useDetails()
  const id = page?.id
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, and may be closed again after
  useEffect(() => {
    if (id) details.setOpen(true)
  }, [id])
  const wasOpen = useRef(details.open)
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is the closing that counts
  useEffect(() => {
    if (wasOpen.current && !details.open) toFirst()
    wasOpen.current = details.open
  }, [details.open])
  useGiveDetailsPage(page)
}

/**
 * Going from page to page in the one column: a page starts at its top, and the way back returns to where the
 * page above was scrolled to, with the focus on the row that was pressed. Rows are named by their page in
 * `data-row`. `root` goes on what is there whichever page is shown.
 */
export function useDrillDown<Page extends string>(
  page: Page | null,
  show: (page: Page) => void,
  above: (page: Page) => Page | null = () => null,
) {
  const root = useRef<HTMLDivElement>(null)
  const scrolled = useRef(new Map<Page | null, number>())
  const was = useRef(page)
  const box = () => root.current?.closest('.panel-body')
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is the change of page that counts
  useLayoutEffect(() => {
    const from = was.current
    was.current = page
    if (from === page) return
    const back = from !== null && above(from) === page
    const scroller = box()
    if (scroller) scroller.scrollTop = back ? (scrolled.current.get(page) ?? 0) : 0
    if (back) root.current?.querySelector<HTMLElement>(`[data-row="${from}"]`)?.focus({ preventScroll: true })
  }, [page])
  const go = (to: Page) => {
    scrolled.current.set(page, box()?.scrollTop ?? 0)
    show(to)
  }
  return { root, go }
}

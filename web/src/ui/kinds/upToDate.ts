/** Keeping the page on the screen up to date with what others write, without asking while nobody writes anything. */
import { useEffect, useRef } from 'react'
import { useWorkspace } from '../../state/workspace'

/** What was read of a page, as this sees it. */
export type Read = {
  /** Whether something was written since, going by the clock of the page. */
  behind(clock: number): boolean
  sync(): Promise<unknown>
}

/** For what could not be read, or not shown while someone was typing in it. */
const AGAIN_MS = 3000

/** Runs `then` when `value` is no longer what it was. Not at first: a page reads what it shows as it opens. */
function useMoved(value: number, then: () => void) {
  const latest = useRef(then)
  latest.current = then
  const had = useRef(value)
  useEffect(() => {
    if (had.current === value) return
    had.current = value
    latest.current()
  }, [value])
}

/**
 * Reads `page` again when its clock has moved past it, right after any write here, and when someone comes back to
 * this tab. The clock comes with the question the tab asks anyway (state/workspace.ts).
 */
export function useUpToDate(page: Read | null, clock: number) {
  const look = () => {
    if (page?.behind(clock)) void page.sync()
  }
  const latest = useRef(look)
  latest.current = look
  useMoved(clock, look)
  useMoved(
    useWorkspace((s) => s.revision),
    () => void page?.sync(),
  )
  useEffect(() => {
    if (!page) return
    const whenSeen = (run: () => unknown) => () => {
      if (document.visibilityState === 'visible') run()
    }
    const back = whenSeen(() => page.sync())
    const timer = setInterval(
      whenSeen(() => latest.current()),
      AGAIN_MS,
    )
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('focus', back)
    }
  }, [page])
}

import { useEffect, useRef, useState } from 'react'

/** How long typing has to rest: a 10 is not saved as a 1 on the way. */
const TYPED_MS = 800

type Work = { want: number | null; saved: number; running: boolean; timer?: ReturnType<typeof setTimeout> }

/**
 * A number that is saved as it is changed. `shown` is what was asked for until the row says so too, one
 * write is under way at a time, and what could not be saved goes back to what the row holds.
 */
export function useSaved(given: number, onSave: (value: number) => Promise<unknown>) {
  const [asked, setAsked] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Someone else's change shows at once, but not over what is still being written.
  const [last, setLast] = useState(given)
  if (last !== given && !busy) {
    setLast(given)
    setAsked(null)
  }
  const now = useRef({ given, onSave })
  const work = useRef<Work>({ want: null, saved: given, running: false })
  useEffect(() => {
    now.current = { given, onSave }
  })
  useEffect(() => {
    if (!work.current.running) work.current.saved = given
  }, [given])

  const save = async () => {
    const w = work.current
    clearTimeout(w.timer)
    if (w.running) return
    w.running = true
    try {
      while (w.want !== null && w.want !== w.saved) {
        const next = w.want
        await now.current.onSave(next)
        w.saved = next
      }
    } catch (e) {
      w.saved = now.current.given
      setAsked(null)
      setProblem(e instanceof Error ? e.message : String(e))
    }
    w.want = null
    w.running = false
    setLast(now.current.given)
    setBusy(false)
  }
  // A row that leaves the list takes nothing unsaved with it.
  const leave = useRef(save)
  useEffect(() => () => void leave.current(), [])

  return {
    shown: asked ?? String(given),
    problem,
    save,
    /** `value` is null while what was typed is no number to save. */
    ask(text: string, value: number | null, typed: boolean) {
      const w = work.current
      setAsked(text)
      setProblem(null)
      setBusy(true)
      clearTimeout(w.timer)
      w.want = value
      if (typed) w.timer = setTimeout(save, TYPED_MS)
      else void save()
    },
    forget: () => setAsked(null),
  }
}

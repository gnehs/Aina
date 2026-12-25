/**
 * Does work for several people a few at a time, each in their turn: someone who has much waiting, or whose
 * work is slow, holds up nobody else.
 */
export function createTurns<Who, Job extends object>(o: {
  /** How much is done at once: in all, and for one of them. */
  readonly atOnce: number
  readonly each: number
  /** Never throws. */
  readonly work: (job: Job) => Promise<void>
}) {
  type Line = { readonly waiting: Job[]; busy: number }
  /** In the order of whose turn is next. */
  const lines = new Map<Who, Line>()
  let busy = 0
  let stopped = false

  function start(): void {
    while (!stopped && busy < o.atOnce) {
      const next = [...lines].find(([, line]) => line.waiting.length > 0 && line.busy < o.each)
      const job = next?.[1].waiting.shift()
      if (!next || !job) return
      const [who, line] = next
      lines.delete(who)
      lines.set(who, line)
      busy++
      line.busy++
      void o.work(job).finally(() => {
        busy--
        line.busy--
        if (!line.busy && !line.waiting.length) lines.delete(who)
        start()
      })
    }
  }

  return {
    add(who: Who, job: Job): void {
      const line = lines.get(who) ?? { waiting: [], busy: 0 }
      lines.set(who, line)
      line.waiting.push(job)
      // After whoever adds it is done: nothing of theirs waits for this.
      setTimeout(start, 0)
    },
    get idle(): boolean {
      return lines.size === 0
    },
    stop(): void {
      stopped = true
      lines.clear()
    },
  }
}

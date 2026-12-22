/**
 * Runs `read` so that what it brings is never older than the call. Asking while one is running means one
 * more after it, however often it is asked, so a slow answer does not leave a line of reads behind it.
 */
export function latest(read: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null
  let next: Promise<void> | null = null
  const start = () => {
    next = null
    const run = read().finally(() => {
      if (running === run) running = null
    })
    running = run
    return run
  }
  return () => {
    if (next) return next
    if (!running) return start()
    next = running.then(start, start)
    return next
  }
}

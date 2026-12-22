/**
 * Runs on its own thread inside a child, because the job on the main thread may never yield. Ends the
 * process when it uses too much memory, or when the server that started it is gone.
 */
const everyMs = 50

declare const self: Worker

self.onmessage = (e: MessageEvent<{ maxMemoryMb: number; parent: number }>) => {
  const { maxMemoryMb, parent } = e.data
  setInterval(() => {
    if (process.memoryUsage.rss() / 1048576 > maxMemoryMb || process.ppid !== parent) {
      process.kill(process.pid, 'SIGKILL')
    }
  }, everyMs)
}

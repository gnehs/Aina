/**
 * Runs on its own thread inside a child, because the job on the main thread may never yield. Ends the
 * process when it uses too much memory, or when the server that started it is gone.
 */
import { heldMb, type Statm } from './memory'

const everyMs = 50

declare const self: Worker

export type Watched = { readonly maxMemoryMb: number; readonly parent: number; readonly statm: Statm }

self.onmessage = (e: MessageEvent<Watched>) => {
  const { maxMemoryMb, parent, statm } = e.data
  setInterval(() => {
    if (heldMb(statm) > maxMemoryMb || process.ppid !== parent) process.kill(process.pid, 'SIGKILL')
  }, everyMs)
  self.postMessage('watching')
}

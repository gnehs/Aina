import { lastWords } from '../api/client'
import { onBack } from '../api/connection'

/** Screens whose work outlives them: what one holds that the server has not taken. */
export type Holder = {
  unsaved(): boolean
  /** Sends what waits without waiting any longer. Left out where only the person can save it. */
  send?(): void
  /** Also takes the words still in an open cell. The page is about to go, so closing the cell disturbs nobody. */
  sendAll?(): void
}

const holders = new Set<Holder>()
export const anyUnsaved = () => [...holders].some((h) => h.unsaved())
const send = () => {
  for (const h of holders) h.send?.()
}
const sendAll = () => {
  for (const h of holders) (h.sendAll ?? h.send)?.()
}

/** Asks before the page goes while something is not saved. What is sent now still arrives if the person goes on. */
function onBeforeUnload(e: BeforeUnloadEvent) {
  lastWords(sendAll)
  if (anyUnsaved()) e.preventDefault()
}

/** A phone may end a page that is out of sight, and asks nobody. */
function onHidden() {
  if (document.visibilityState === 'hidden') lastWords(send)
}

let stopBack = () => {}

/** Until the function returned is called, the holder's work is sent as soon as it can be, and the page asks before it goes. */
export function hold(holder: Holder): () => void {
  holders.add(holder)
  // Adding the same listener again changes nothing.
  window.addEventListener('beforeunload', onBeforeUnload)
  document.addEventListener('visibilitychange', onHidden)
  stopBack = onBack(send)
  return () => {
    holders.delete(holder)
    if (holders.size) return
    window.removeEventListener('beforeunload', onBeforeUnload)
    document.removeEventListener('visibilitychange', onHidden)
    stopBack()
  }
}

const SETTLE_MS = 8000

/** Loads the page again once everything is saved. False, and still here, when something cannot be. */
export async function reloadSaved(): Promise<boolean> {
  sendAll()
  if ([...holders].some((h) => !h.send && h.unsaved())) return false
  for (const by = Date.now() + SETTLE_MS; anyUnsaved(); await new Promise((r) => setTimeout(r, 100))) {
    if (Date.now() > by) return false
  }
  location.reload()
  return true
}

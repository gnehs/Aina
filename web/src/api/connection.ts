/**
 * Whether Aina can be reached, going by what happens to requests. The browser says when its own network is back,
 * which it does not say of a server that was restarted.
 */
let lost = false
const listeners = new Set<() => void>()

/** After every request: whether the server answered it. */
export function heard(answered: boolean) {
  const back = answered && lost
  lost = !answered
  if (back) for (const l of [...listeners]) l()
}

/** Runs when the browser is online again, and when the server answers after a request it did not answer. */
export function onBack(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('online', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('online', listener)
  }
}

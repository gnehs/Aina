/**
 * Another site can lay a small window over a page and close it on the first click of a double click, so
 * that the second one lands on a button. A press that must be meant counts only once the page has been
 * seen and focused for a moment.
 */
export const settleMs = 500

/** Says false at once and true when the page has been in front long enough, over again each time it returns. */
export function watchSettled(say: (settled: boolean) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const restart = () => {
    clearTimeout(timer)
    say(false)
    if (document.visibilityState === 'visible' && document.hasFocus()) timer = setTimeout(() => say(true), settleMs)
  }
  window.addEventListener('focus', restart)
  window.addEventListener('blur', restart)
  document.addEventListener('visibilitychange', restart)
  restart()
  return () => {
    clearTimeout(timer)
    window.removeEventListener('focus', restart)
    window.removeEventListener('blur', restart)
    document.removeEventListener('visibilitychange', restart)
  }
}

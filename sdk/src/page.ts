/**
 * Runs before the app (server/src/apps/bundle.ts). An app's page has no origin of its own, so a few things
 * a page usually has are not there. What can be made up for is made up for here.
 */
// First, before anything that could fail.
import './closed'
import './errors'
import { base } from './host'
import './links'

/** The browser's own throws at every touch. This one lasts as long as the page. */
function memory(): Storage {
  const kept = new Map<string, string>()
  return {
    get length() {
      return kept.size
    },
    clear: () => kept.clear(),
    getItem: (key) => kept.get(String(key)) ?? null,
    key: (n) => [...kept.keys()][n] ?? null,
    removeItem: (key) => {
      kept.delete(String(key))
    },
    setItem: (key, value) => {
      kept.set(String(key), String(value))
    },
  }
}
for (const name of ['localStorage', 'sessionStorage'] as const) {
  try {
    Object.defineProperty(window, name, { configurable: true, value: memory() })
  } catch {
    // The app meets the browser's own refusal, which says what is wrong.
  }
}

/** The page around the frame keeps the address, so a reload or a shared link comes back to the same place. */
const at = () => {
  if (window.parent === window) return
  const path = `${location.pathname}${location.search}${location.hash}`
  if (path.startsWith(base)) window.parent.postMessage({ aina: 'at', path }, location.origin)
}
for (const name of ['pushState', 'replaceState'] as const) {
  const own = history[name].bind(history)
  history[name] = (state, unused, url) => {
    try {
      own(state, unused, url)
    } catch (e) {
      // Safari keeps a page with no origin from changing its path. The step is there; the address stays.
      if (!(e instanceof DOMException) || e.name !== 'SecurityError') throw e
      own(state, unused)
    }
    at()
  }
}
window.addEventListener('hashchange', at)
window.addEventListener('popstate', at)
at()

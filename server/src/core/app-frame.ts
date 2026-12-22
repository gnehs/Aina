/** What an app's page may do. The web app's frame, the outer page's frame and the header on every app page all take it from here. */

/**
 * No allow-same-origin: an app is a program nobody at Aina has read, so it has no origin of its own and
 * reaches neither Aina's page nor its cookies. No allow-top-navigation and no allow-popups: it cannot
 * take the person anywhere else.
 */
export const frameSandbox = [
  'allow-scripts', // An app is JavaScript.
  'allow-forms', // Its forms submit to its own script.
  'allow-modals', // confirm() before it deletes something.
  'allow-downloads', // A file it offers can be saved.
].join(' ')

/** What a frame around an app hands on to it: copying, when the person clicks. */
export const frameAllow = 'clipboard-write'

/**
 * What an app's frame tells the page around it. `at`: the app moved to this path. `load`: put the frame
 * in again at this path, because a page that has no origin cannot bring the person's login along itself.
 */
export type FrameMessage = { readonly aina: 'at' | 'load'; readonly path: string }

/** The message, if it is one and stays under `base`. Say who sent it by comparing event.source first. */
export function frameMessage(data: unknown, base: string, here: string): FrameMessage | null {
  if (typeof data !== 'object' || data === null || !('aina' in data) || !('path' in data)) return null
  const { aina, path } = data
  if ((aina !== 'at' && aina !== 'load') || typeof path !== 'string' || path.length > 4000) return null
  if (!path.startsWith(base) || !URL.canParse(path, here)) return null
  return new URL(path, here).pathname.startsWith(base) ? { aina, path } : null
}

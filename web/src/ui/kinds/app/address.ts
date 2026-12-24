/** Where an app is loaded from. What its frame may do is the server's to say, in one place for both (core/app-frame.ts). */
import { openFile } from '../../../../../server/src/core/app-places'
import type { App, Version } from './store'

export {
  frameAllow,
  frameMessage,
  frameSandbox,
  linkDelay,
  linkGate,
  type OutsideLink,
} from '../../../../../server/src/core/app-frame'

/**
 * The page for a version chosen to preview, or for the live one. null: nothing is live. A path and not
 * the whole address, so it is under the name this browser has Aina open at.
 */
export const addressOf = (app: App, preview: Version | null): string | null => {
  const url = preview ? preview.previewUrl : app.live?.url
  return url ? new URL(url).pathname : null
}

/**
 * Where to open what is live by itself. Over plain HTTP a browser gets the page around the app only at an address
 * of its own, and without that page the app says what its name and icon are (docs/decisions/55).
 */
export const startOf = (path: string): string => `${path}${window.isSecureContext ? '' : openFile}`

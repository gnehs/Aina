/** Where an app is loaded from. What its frame may do is the server's to say, in one place for both (core/app-frame.ts). */
import type { App, Version } from './store'

export {
  frameAllow,
  frameMessage,
  frameSandbox,
  linkGate,
  type OutsideLink,
} from '../../../../../server/src/core/app-frame'
export { linkDelayMs } from '../../../../../server/src/core/text-link'

/**
 * The page for a version chosen to preview, or for the live one. null: nothing is live. A path and not
 * the whole address, so it is under the name this browser has Aina open at.
 */
export const addressOf = (app: App, preview: Version | null): string | null => {
  const url = preview ? preview.previewUrl : app.live?.url
  return url ? new URL(url).pathname : null
}

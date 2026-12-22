/** Where an app is loaded from, and what its frame may do. All of it is here, to change in one place. */
import type { App, Version } from './store'

/**
 * No allow-same-origin: an app is a program nobody at Aina has read, so inside the frame it has no
 * origin of its own, and reaches neither Aina's page nor its cookies wherever it is served from. No
 * allow-top-navigation and no allow-popups: it cannot take the person anywhere else.
 */
export const frameSandbox = [
  'allow-scripts', // An app is JavaScript.
  'allow-forms', // Its forms submit to its own script.
  'allow-modals', // confirm() before it deletes something.
  'allow-downloads', // A file it offers can be saved.
].join(' ')

/** The page for a version chosen to preview, or for the live one. null: there is no address to open. */
export const addressOf = (app: App, preview: Version | null): string | null =>
  preview ? preview.previewUrl : (app.live?.url ?? null)

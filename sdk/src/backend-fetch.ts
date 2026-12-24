import { text } from './text'

/**
 * What `fetch` means in the source of an app's server (server/src/apps/bundle.ts puts it in the place of the
 * global one). There is no network there; this says what to do instead of failing with no reason given.
 */
const noNetwork = () => Promise.reject(new TypeError(text.noNetwork))

export { noNetwork as fetch, noNetwork as 'globalThis.fetch' }

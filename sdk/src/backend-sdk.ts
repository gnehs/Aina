/**
 * What `@aina/sdk` is in the program of an app's server (server/src/apps/bundle.ts). Everything that asks
 * Aina for something comes as `env` there; only what needs nobody is imported.
 */
export { links, newRowId } from './data'
export type * from './types'

import { join } from 'node:path'

/**
 * Where an image has the packages of the sample APPs (bundle-samples.ts), read only. Outside a container
 * there is no such folder, and every package comes from npm.
 */
export const bundledFolder = join(import.meta.dir, '..', '..', '..', 'sample-packages')

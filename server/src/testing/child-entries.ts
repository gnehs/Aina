import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = join(import.meta.dir, '..')

/** Every file that starts a child (isolate/pool.ts), relative to server/src. */
export const childEntries = (): string[] =>
  [...new Bun.Glob('**/*.ts').scanSync(src)]
    .filter((f) => !f.startsWith('testing/') && /^await serve\(/m.test(readFileSync(join(src, f), 'utf8')))
    .sort()

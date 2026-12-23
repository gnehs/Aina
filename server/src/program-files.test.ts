/**
 * The browser, the terminal and the backend program are one bundled file each, alone in the last layers of
 * their images.
 * Another file makes another image, and an update then makes the container anew: the pages open in it close
 * and the commands running in it end. So what changes with nearly every update stays out of them.
 */
import { expect, test } from 'bun:test'
import { join, relative } from 'node:path'

const src = import.meta.dir

test.each(['browser', 'terminal', 'backend'])(
  'no change to the words of the rest of Aina changes the %s program',
  async (name) => {
    const built = await Bun.build({ entrypoints: [join(src, name, 'main.ts')], target: 'bun', metafile: true })
    const files = Object.keys(built.metafile?.inputs ?? {}).map((f) => relative(src, join(process.cwd(), f)))
    expect(files).toContain('core/text-programs.ts')
    expect(files).not.toContain('core/text.ts')
  },
)

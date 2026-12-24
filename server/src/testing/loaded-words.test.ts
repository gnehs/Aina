import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = join(import.meta.dir, '..')

/** What `translated` says again when it is read: summaries, a schema's messages, and the examples' words. */
const saidAgain = /summary:|message:|\blabel\(|\.describe\(|text\.examples\.|text\.automation\.input\.problems/
/** The other languages' own words put together, and what is loaded once for each language. */
const inEach = /^(core\/text\.ts|core\/languages\/|apps\/template\.ts|apps\/ui-guide\.ts|kinds\/files\/tables\.ts)/

test('no file keeps a sentence in the language that was current while it loaded', async () => {
  const run = Bun.spawn([process.execPath, join(src, 'testing/loaded-words.ts')], { stdout: 'pipe', stderr: 'inherit' })
  const kept = (await new Response(run.stdout).text()).trim().split('\n')
  expect(await run.exited).toBe(0)
  expect(kept.length).toBeGreaterThan(100)
  const wrong = kept.filter((line) => {
    const [kind, at = ''] = line.split(' ')
    const [file = '', number] = at.split(':')
    if (inEach.test(file)) return false
    const code = readFileSync(join(src, file), 'utf8').split('\n')[Number(number) - 1] ?? ''
    return kind === 'fn' || !saidAgain.test(code)
  })
  expect(wrong).toEqual([])
})

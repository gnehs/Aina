/** Children with their packages in one file (pack.ts), as they run in the images: the same work, as well locked in. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { newId } from '../core/ids'
import type { MarkdownJobs } from '../kinds/doc/markdown-child'
import type { jobs as SheetJobs } from '../kinds/sheet/engine-child'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import type { attempts } from './attempts'
import { pack } from './pack'
import { packed, packName, packOf } from './packs'
import { createIsolates } from './pool'

const src = join(import.meta.dir, '..')
let folder = ''
const pools: ReturnType<typeof createIsolates>[] = []
beforeAll(async () => {
  folder = tempDir()
  await Promise.all(packed.map((entry) => pack(entry, folder)))
}, 60_000)
afterAll(() => {
  for (const p of pools) p.stop()
  cleanupTempDirs()
})

/** One that takes its packages from node_modules, and one that has the pack. */
const both = () =>
  [tempDir(), folder].map((packs) => {
    const p = createIsolates({}, undefined, packs)
    pools.push(p)
    return p
  })

test.each([...packed])('%s takes its packages out of the pack', (entry) => {
  const preloads = [packOf(join(src, entry), folder) ?? '', join(src, 'testing/loaded-by.ts')]
  const child = Bun.spawnSync([
    process.execPath,
    ...preloads.flatMap((p) => ['--preload', p]),
    join(src, entry),
    '1024',
  ])
  const loaded = JSON.parse(child.stdout.toString().trim().split('\n').at(-1) ?? '[]') as string[]
  expect(loaded.some((f) => f.endsWith(`/${packName(entry)}`))).toBe(true)
  // Two files of it are asked for by where they are (imports/exceljs-later.ts).
  expect(loaded.filter((f) => f.includes('/node_modules/') && !f.includes('/readable-stream/'))).toEqual([])
})

test.each([...packed])('%s is locked in with a pack too', async (entry) => {
  const [, withPack] = both()
  const box = withPack?.isolate<{ attempts: typeof attempts }>({ entry: join(src, entry), timeoutMs: 20_000 })
  const own = [join(src, 'main.ts')]
  expect(await box?.run('attempts', 'ann', { files: own, own, port: 9, pid: process.pid })).toEqual({
    ok: true,
    value: [],
  })
})

test('Markdown and HTML are read the same', async () => {
  const markdown =
    '# 京都\n\n去**清水寺**，看[地圖](https://example.com/a)。\n\n- [x] 買票\n\n| 天 | 地點 |\n| --- | --- |\n| 1 | 嵐山 |\n'
  const html = '<h2 style="color: red">京都</h2><ul><li>錦市場</li></ul><p style="text-align:center">鴨川</p>'
  const read = both().map(async (p) => {
    const box = p.isolate<MarkdownJobs>({ entry: join(src, 'kinds/doc/markdown-child.ts'), timeoutMs: 20_000 })
    const all = [
      await box.run('parse', 'ann', markdown),
      await box.run('adopt', 'ann', { body: html, format: 'html', images: {} }),
    ]
    return JSON.stringify(all).replace(/"id":"[^"]*"/g, '')
  })
  const [plain, withPack] = await Promise.all(read)
  expect(plain).toContain('嵐山')
  expect(plain).toContain('鴨川')
  expect(withPack).toBe(plain ?? '')
})

test('formulas are calculated the same', async () => {
  const cellData = {
    0: { 0: { v: 2 }, 1: { v: 40 }, 2: { f: '=SUM(A1:B1)' }, 3: { f: '=TEXT(DATE(2026,4,1),"yyyy-mm-dd")' } },
  }
  const sheets = { s: { id: 's', name: '預算', rowCount: 10, columnCount: 10, cellData } }
  const workbook = {
    id: newId.node(),
    name: '',
    appVersion: '',
    locale: 'zhTW',
    styles: {},
    sheetOrder: ['s'],
    sheets,
    resources: [],
  }
  const [plain, withPack] = await Promise.all(
    both().map((p) =>
      p
        .isolate<typeof SheetJobs>({ entry: join(src, 'kinds/sheet/engine-child.ts'), timeoutMs: 20_000 })
        .run('recalc', 'ann', workbook),
    ),
  )
  expect(JSON.stringify(plain)).toContain('42')
  expect(withPack).toEqual(plain as NonNullable<typeof plain>)
})

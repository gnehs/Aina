/**
 * How many requests an open tab of Aina makes by itself, what it asks when going back and forth between pages,
 * and how long a person waits for them with a server `--rtt` ms away: a real server and headless Chromium. Not a
 * check: nothing here fails a build.
 *
 *   VERIFY_PORT=4400 bun web/scripts/measure-workspace.ts --rounds 3 before=../main-checkout after=.
 *
 * Every checkout must have its web/dist built. Each round opens one tab per kind of page and leaves them alone
 * for `--idle` seconds, and as long again while an agent writes in a page that is not open. Then someone else
 * writes in each of them and it waits until the page shows it, and last it goes around in a tab of its own. A
 * press goes straight to the row, without the pointer resting there first, which would read the page ahead.
 * Medians and ranges are printed; each single number goes to web/out/measure/workspace.json.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Page } from 'playwright'
import { call, setupLink, signUp, startServer, stopServer } from './harness'

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    rounds: { type: 'string', default: '1' },
    rtt: { type: 'string', default: '80' },
    idle: { type: 'string', default: '10' },
    writes: { type: 'string', default: '5' },
  },
})
const PORT = Number(process.env.VERIFY_PORT ?? 3850)
const OUT = new URL('../out/measure/', import.meta.url).pathname
const sides = (positionals.length ? positionals : ['now=.']).map((s, i) => {
  const [name = '', dir = '.'] = s.split('=')
  return { name, root: resolve(dir), port: PORT + i }
})

const PROJECT = '京都旅行'
/** The last one is never written in, so its picture on the project home stays as it was. */
const DOCS = ['行程', '行李', '備忘']
const BASES = ['花費', '店家']
const SHEET = '預算'

const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
const cleanups: (() => unknown)[] = [() => browser.close()]

async function prepare({ name, root, port }: (typeof sides)[number]) {
  const work = mkdtempSync(join(tmpdir(), 'aina-measure-workspace-'))
  const server = startServer(join(work, 'data'), port, {}, root)
  cleanups.push(async () => {
    await stopServer(server)
    rmSync(work, { recursive: true, force: true })
  })
  const context = await browser.newContext({ locale: 'zh-TW' })
  const page = await context.newPage()
  await signUp(page, await setupLink(server))
  const { id: projectId } = await call<{ id: string }>(page, 'projects.create', { name: PROJECT })
  const act = <T>(on: Page, action: string, input: object) =>
    call<{ basis: number }>(on, 'projects.get', { projectId }).then(({ basis }) =>
      call<T>(on, action, { projectId, basis, ...input }),
    )
  const ids: Record<string, string> = {}
  const create = async (kind: string, title: string) => {
    const { id } = await act<{ id: string }>(page, 'tree.create_node', { parentId: null, kind, title })
    ids[title] = id
    return { nodeId: id }
  }
  for (const title of DOCS) {
    const markdown = Array.from({ length: 30 }, (_, i) => `${title}的第 ${i + 1} 段，早上從車站出發。`).join('\n\n')
    await act(page, 'doc.insert_blocks', { ...(await create('doc', title)), afterBlockId: null, markdown })
  }
  for (const title of BASES) {
    const rows = Array.from({ length: 40 }, (_, i) => ({ cells: { 名稱: `${title}的第 ${i + 1} 列` } }))
    await act(page, 'database.write_rows', { ...(await create('database', title)), rows })
  }
  const values = Array.from({ length: 20 }, (_, r) => [`第 ${r + 1} 列`, r])
  await act(page, 'sheet.edit_range', { ...(await create('sheet', SHEET)), range: 'A1:B20', values })
  await page.goto(`http://localhost:${port}/p/${projectId}/files`)
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: '收據 0.txt', mimeType: 'text/plain', buffer: Buffer.from('收據') })
  await page.locator('.files', { hasText: '收據 0.txt' }).waitFor()
  const { files } = await call<{ files: { id: string }[] }>(page, 'files.list', { projectId })
  const state = await context.storageState()
  await context.close()
  return { name, state, act, ids, fileId: files[0]?.id, base: `http://localhost:${port}/p/${projectId}` }
}

type Numbers = Record<string, number>
/** `title` of the page and a text that it shows once it is read. */
type Shown = { readonly title: string | null; readonly at: string; readonly has: string }

/** Presses the row of the tree with this name, or nothing, and answers after how long the page shows `wanted`. */
const shows = (page: Page, press: string | null, wanted: Shown) =>
  page.evaluate(
    ([press, { title, at, has }]) =>
      new Promise<number>((done, fail) => {
        const from = performance.now()
        const look = () => {
          const titled = title === null || document.querySelector('#page-title')?.textContent?.trim() === title
          const text =
            at === 'sheet'
              ? String(window.ainaSheet?.api.getActiveWorkbook()?.getActiveSheet().getRange('A1').getValue() ?? '')
              : (document.querySelector(at)?.textContent ?? '')
          if (titled && text.includes(has)) return done(performance.now() - from)
          if (performance.now() - from > 15_000) return fail(new Error(`never: ${title} ${at} ${has}`))
          requestAnimationFrame(look)
        }
        if (press) document.querySelector<HTMLElement>(`[role=treeitem][aria-label="${press}"] .tree-label`)?.click()
        look()
      }),
    [press, wanted] as const,
  )

async function round({ base, state, act, ids, fileId }: Awaited<ReturnType<typeof prepare>>): Promise<Numbers> {
  const context = await browser.newContext({ storageState: state, locale: 'zh-TW' })
  const got: Numbers = {}
  const open = async (path: string, shown: Shown) => {
    const page = await context.newPage()
    const asked: string[] = []
    page.on('request', (r) => {
      const action = r.url().split('/api/actions/')[1]
      if (action) asked.push(action)
    })
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    const far = { offline: false, latency: Number(flags.rtt), downloadThroughput: -1, uploadThroughput: -1 }
    await cdp.send('Network.emulateNetworkConditions', far)
    await page.goto(base + path)
    await page.waitForSelector('#page-title, .files')
    await shows(page, null, shown)
    // What a page fetches ahead of its use comes in the first seconds.
    await page.waitForTimeout(4000)
    const count = (name: string) => {
      const all = asked.splice(0)
      got[`${name}：全部`] = all.length
      for (const action of all) got[`${name}：${action}`] = (got[`${name}：${action}`] ?? 0) + 1
    }
    asked.length = 0
    return { page, asked, count }
  }
  const doc = (title: string): Shown => ({ title, at: '.bn-editor', has: `${title}的第 1 段` })
  const database = (title: string): Shown => ({ title, at: '.db-body', has: `${title}的第 1 列` })
  const home: Shown = { title: PROJECT, at: '.thumbs', has: `${DOCS[2]}的第 1 段` }
  const node = (title = '') => `/n/${ids[title]}`
  const [docA = '', docB = ''] = DOCS
  const [baseA = '', baseB = ''] = BASES
  const seed = Date.now()

  const kinds = [
    { name: '專案首頁', path: '', shown: home, write: null },
    {
      ...{ name: '文件', path: node(docA), shown: doc(docA) },
      write: (page: Page, markdown: string) =>
        act(page, 'doc.insert_blocks', { nodeId: ids[docA], afterBlockId: null, markdown }),
    },
    {
      ...{ name: '資料庫', path: node(baseA), shown: database(baseA) },
      write: (page: Page, said: string) =>
        act(page, 'database.write_rows', { nodeId: ids[baseA], rows: [{ cells: { 名稱: said }, after: null }] }),
    },
    {
      ...{ name: '試算表', path: node(SHEET), shown: { title: SHEET, at: 'sheet', has: '' } },
      write: (page: Page, said: string) =>
        act(page, 'sheet.edit_range', { nodeId: ids[SHEET], range: 'A1:A1', values: [[said]] }),
    },
    {
      ...{ name: '檔案庫', path: '/files', shown: { title: null, at: '.files', has: '收據' } },
      write: (page: Page, said: string) => act(page, 'files.rename', { fileId, name: `收據 ${said}.txt` }),
    },
  ]
  try {
    const tabs = await Promise.all(kinds.map((k) => open(k.path, k.shown)))
    const idle = Number(flags.idle) * 1000
    const leave = async (name: string) => {
      for (const t of tabs) t.asked.length = 0
      await new Promise((done) => setTimeout(done, idle))
      for (const [i, t] of tabs.entries()) t.count(`${name} ${flags.idle} 秒 ${kinds[i]?.name}`)
    }
    await leave('放著')

    const agent = await context.newPage()
    await agent.goto(new URL('/healthz', base).href)
    const until = Date.now() + idle
    const busy = (async () => {
      while (Date.now() < until) {
        await act(agent, 'doc.insert_blocks', { nodeId: ids[docB], afterBlockId: null, markdown: 'AI 夥伴寫的' })
        await agent.waitForTimeout(1000)
      }
    })()
    await leave('別頁有人在寫')
    await busy

    await Promise.all(
      kinds.map(async ({ name, write, shown }, i) => {
        const page = tabs[i]?.page
        if (!write || !page) return
        const waited: number[] = []
        for (let n = 0; n < Number(flags.writes); n++) {
          const said = `別人寫的 ${seed + i * 100 + n}`
          // At any moment between two looks.
          await page.waitForTimeout(Math.random() * 3000)
          await write(page, said)
          waited.push(await shows(page, null, { ...shown, has: said }))
        }
        got[`看到別人改的 ${name}：平均毫秒`] = waited.reduce((sum, ms) => sum + ms, 0) / waited.length
        got[`看到別人改的 ${name}：最久毫秒`] = Math.max(...waited)
      }),
    )
    await Promise.all([agent, ...tabs.map((t) => t.page)].map((page) => page.close()))

    const { page, asked, count } = await open('', home)
    const go = async (name: string, press: string, shown: Shown) => {
      asked.length = 0
      got[`${name}：毫秒`] = await shows(page, press, shown)
      await page.waitForTimeout(1500)
      count(name)
    }
    for (const [title, shown] of [
      [docA, doc(docA)],
      [docB, doc(docB)],
      [baseA, database(baseA)],
      [baseB, database(baseB)],
    ] as const)
      await go(`第一次 ${title}`, title, shown)
    await go('回到 文件', docA, doc(docA))
    await go('回到 資料庫', baseA, database(baseA))
    await go('回到 專案首頁', PROJECT, home)
    await go('再打開 文件', docA, doc(docA))
    await go('回到 專案首頁的檔案數', PROJECT, { title: PROJECT, at: 'a[href$="/files"] .home-row-count', has: '1' })
  } finally {
    await context.close()
  }
  return got
}

try {
  const ready = await Promise.all(sides.map(prepare))
  const all: Record<string, Numbers[]> = {}
  for (let i = 0; i < Number(flags.rounds); i++) {
    // Side by side, each with its own server: nearly all of it is waiting, and noise is the same for both.
    const got = await Promise.all(ready.map(round))
    for (const [n, side] of ready.entries()) all[side.name] = [...(all[side.name] ?? []), got[n] ?? {}]
    console.log(`第 ${i + 1} 輪`)
  }
  mkdirSync(OUT, { recursive: true })
  writeFileSync(join(OUT, 'workspace.json'), JSON.stringify({ flags, all }, null, 1))
  const middle = (n: number[]) => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0
  const names = [...new Set(Object.values(all).flatMap((rounds) => rounds.flatMap((r) => Object.keys(r))))]
  for (const name of names) {
    const said = ready.map((side) => {
      const n = (all[side.name] ?? []).map((r) => Math.round(r[name] ?? 0))
      return `${side.name} ${middle(n)} (${Math.min(...n)}–${Math.max(...n)})`
    })
    console.log(`${name.padEnd(36)} ${said.join('   ')}`)
  }
} finally {
  for (const done of cleanups.reverse()) await done()
}

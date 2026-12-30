/**
 * How many requests an app makes to read and write its data, and how long a person waits for them: a real
 * server, headless Chromium, and a stand-in for the way between them that takes `--rtt` ms there and back and
 * counts what passes, preflights included. Not a check: nothing here fails a build.
 *
 *   bun web/scripts/measure-app-data.ts --rounds 5 before=../main-checkout after=.
 *
 * The app is what an agent writes by the guide: six tables on one page, two parts of it that read the same one,
 * `refresh()` after a write, and a second page to go to and come back from. Every checkout must have its web/dist
 * built. Medians and ranges are printed; each single number goes to web/out/measure/app-data.json.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import { assert, call, removeSamples, setupLink, startServer, stopServer } from './harness'

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    rounds: { type: 'string', default: '3' },
    rtt: { type: 'string', default: '80' },
    idle: { type: 'string', default: '10' },
  },
})
const rtt = Number(flags.rtt)
const idleSeconds = Number(flags.idle)
const PORT = Number(process.env.VERIFY_PORT ?? 3890)
const OUT = new URL('../out/measure/', import.meta.url).pathname
const sides = (positionals.length ? positionals : ['now=.']).map((s, i) => {
  const [name = '', dir = '.'] = s.split('=')
  return { name, root: resolve(dir), port: PORT + i * 2 }
})

const TABLES = ['待辦', '開銷', '地點', '住宿', '車票', '清單']
const ROWS = 40

const source = (db: string) => `
import { database, useRows } from '@aina/sdk'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'

const db = '${db}'
const todo = { database: db, table: '待辦' }
const todos = database(db).table('待辦')
const all = { limit: 500 }

function Count({ table }: { table: string }) {
  const { data } = useRows({ database: db, table }, all)
  return <p className="count">{data ? table + data.total : ''}</p>
}
function Left() {
  const { data } = useRows(todo, all)
  return <p id="left">{data?.rows.filter((r) => r.cells['完成'] !== true).length}</p>
}
function Home() {
  const { data, error, refresh } = useRows(todo, all)
  const [failed, setFailed] = useState('')
  const act = (work: Promise<unknown>) => work.then(refresh, (e) => setFailed(String(e)))
  const first = data?.rows[0]
  return (
    <main>
      <p id="error">{error?.message}{failed}</p>
      <Left />
      ${TABLES.slice(1)
        .map((t) => `<Count table="${t}" />`)
        .join('')}
      <button id="check" onClick={() => act(todos.update(first!.rowId, { 完成: first!.cells['完成'] !== true }))}>勾</button>
      <button id="add" onClick={() => act(todos.insert({ 名稱: '新的', 數量: 1 }))}>加</button>
      <button id="more" onClick={() => act(todos.change(first!.rowId, (c) => ({ 數量: Number(c['數量'] ?? 0) + 1 })))}>多</button>
      <p id="done">{String(first?.cells['完成'] === true)}</p>
      <p id="number">{String(first?.cells['數量'])}</p>
      <p id="total">{data?.rows.length}</p>
    </main>
  )
}
function App() {
  const [home, setHome] = useState(true)
  return <><button id="page" onClick={() => setHome(!home)}>換頁</button>{home ? <Home /> : <p id="other">另一頁</p>}</>
}
createRoot(document.getElementById('root')!).render(<App />)
`

/** The way to the server. What a person's browser asks takes `wait` ms more; `asked` is all of it. */
function wayTo(port: number, target: number) {
  const asked: string[] = []
  const failed: string[] = []
  const way = { wait: 0, asked, failed, stop: () => server.stop(true) }
  const server = Bun.serve({
    port,
    idleTimeout: 120,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const what = `${request.method} ${pathname.replace(/^\/app\/[^/]+\//, '')}`
      const ours = pathname.includes('/_aina/api/')
      if (ours) asked.push(what)
      const body = request.body && (await request.arrayBuffer())
      if (way.wait) await Bun.sleep(way.wait / 2)
      const headers = new Headers(request.headers)
      headers.set('accept-encoding', 'identity')
      headers.set('host', `localhost:${port}`)
      const res = await fetch(`http://localhost:${target}${pathname}${search}`, {
        method: request.method,
        headers,
        redirect: 'manual',
        ...(body && { body }),
      })
      if (ours && !res.ok) failed.push(`${what}: ${res.status}`)
      const bytes = await res.arrayBuffer()
      if (way.wait) await Bun.sleep(way.wait / 2)
      const back = new Headers(res.headers)
      back.delete('content-length')
      return new Response([204, 304].includes(res.status) || res.status < 200 ? null : bytes, {
        status: res.status,
        headers: back,
      })
    },
  })
  return way
}

const git = (cwd: string, home: string, args: string[]) =>
  new Promise<void>((done, fail) => {
    const who = { NAME: 'Rakazo', EMAIL: 'agent@example.test' }
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: home,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: who.NAME,
      GIT_AUTHOR_EMAIL: who.EMAIL,
      GIT_COMMITTER_NAME: who.NAME,
      GIT_COMMITTER_EMAIL: who.EMAIL,
    }
    const proc = spawn('git', args, { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] })
    let said = ''
    proc.stderr.on('data', (b: Buffer) => {
      said += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? done() : fail(new Error(`git ${args[0]}: ${said}`))))
  })

const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
const cleanups: (() => unknown)[] = [() => browser.close()]

async function prepare({ name, root, port }: (typeof sides)[number]) {
  const work = mkdtempSync(join(tmpdir(), 'aina-measure-app-'))
  const server = startServer(join(work, 'data'), port + 1, { AINA_ORIGIN: `http://localhost:${port}` }, root)
  const way = wayTo(port, port + 1)
  cleanups.push(async () => {
    way.stop()
    await stopServer(server)
    rmSync(work, { recursive: true, force: true })
  })
  const context = await browser.newContext({ locale: 'zh-TW' })
  const page = await context.newPage()
  await page.goto(await setupLink(server))
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(page)
  const { id: projectId } = await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })
  await call(page, 'apps.set_auto_publish', { projectId, on: false })
  const act = async <T>(action: string, input: object) => {
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    return call<T>(page, action, { projectId, basis, ...input })
  }
  const create = async (kind: string, title: string) =>
    (await act<{ id: string }>('tree.create_node', { parentId: null, kind, title })).id
  const db = await create('database', '旅行')
  const { tables } = await call<{ tables: { id: string }[] }>(page, 'database.table_names', { projectId, nodeId: db })
  const ops = [
    { op: 'rename', table: tables[0]?.id, name: TABLES[0] },
    ...TABLES.slice(1).map((t) => ({ op: 'add', name: t })),
  ]
  await act('database.change_tables', { nodeId: db, ops })
  const columns = [
    { op: 'add', name: '完成', type: 'bool' },
    { op: 'add', name: '數量', type: 'number' },
  ]
  for (const table of TABLES) {
    await act('database.change_schema', { nodeId: db, table, ops: columns })
    const rows = Array.from({ length: ROWS }, (_, i) => ({ cells: { 名稱: `${table} ${i + 1}`, 數量: i } }))
    await act('database.write_rows', { nodeId: db, table, rows })
  }
  const node = await create('app', '測量')
  const agent = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
  const { token } = await call<{ token: string }>(page, 'agents.issue_token', {
    agentId: agent.id,
    name: null,
    expiresAt: null,
  })
  type App = { repo: string; folder: string; versions: { buildId: string }[]; live: { url: string } | null }
  const get = () => call<App>(page, 'apps.get', { projectId, nodeId: node })
  const { repo, folder } = await get()
  const clone = join(work, 'clone')
  await git(work, work, ['clone', '-q', repo.replace('://', `://agent:${token}@`), clone])
  mkdirSync(join(clone, folder, 'src'), { recursive: true })
  writeFileSync(join(clone, folder, 'aina.json'), ainaJson({ write: [db] }))
  writeFileSync(join(clone, folder, 'src/main.tsx'), source(db))
  await git(clone, work, ['add', '-A'])
  await git(clone, work, ['commit', '-qm', '測量'])
  await git(clone, work, ['push', '-q', 'origin', 'main'])
  await act('apps.publish', { nodeId: node, buildId: (await get()).versions[0]?.buildId })
  const url = (await get()).live?.url
  assert(url, 'the app is not live')
  const state = await context.storageState()
  await context.close()
  const theirs = async (rowTitle: string) => {
    const other = await browser.newContext({ storageState: state })
    const tab = await other.newPage()
    await tab.goto(`http://localhost:${port}/healthz`)
    const { basis } = await call<{ basis: number }>(tab, 'projects.get', { projectId })
    await call(tab, 'database.write_rows', {
      projectId,
      basis,
      nodeId: db,
      table: TABLES[0],
      rows: [{ cells: { 名稱: rowTitle } }],
    })
    await other.close()
  }
  return { name, way, url, state, theirs }
}

type Numbers = Record<string, number>
/** At least `n` places that say `is`, or anything at all. */
type Shown = { readonly at: string; readonly is?: string; readonly n?: number }

async function round({ way, url, state, theirs }: Awaited<ReturnType<typeof prepare>>): Promise<Numbers> {
  const context = await browser.newContext({ storageState: state, locale: 'zh-TW' })
  const page = await context.newPage()
  way.wait = rtt
  const got: Numbers = {}
  try {
    way.asked.length = 0
    way.failed.length = 0
    const count = (name: string) => {
      const all = way.asked.splice(0)
      got[`${name}：請求`] = all.filter((a) => !a.startsWith('OPTIONS')).length
      got[`${name}：預檢`] = all.filter((a) => a.startsWith('OPTIONS')).length
    }
    await page.goto(url)
    const app = await frameOf(page)
    /** From the press, or from the page's start without one, to the frame that shows it: timed in the page. */
    const press = (button: string | null, wanted: Shown) =>
      app.evaluate(
        ([button, { at, is, n }]) =>
          new Promise<number>((done, fail) => {
            const called = performance.now()
            const from = button ? called : 0
            const look = () => {
              const found = [...document.querySelectorAll(at)].filter((e) =>
                is ? e.textContent === is : e.textContent,
              )
              if (found.length >= (n ?? 1)) return done(performance.now() - from)
              if (performance.now() - called > 15_000) return fail(new Error(`never: ${at} ${is ?? ''}`))
              requestAnimationFrame(look)
            }
            if (button) document.querySelector<HTMLButtonElement>(button)?.click()
            look()
          }),
        [button, wanted] as const,
      )
    const full = { at: '.count, #left, #total', n: TABLES.length + 1 }
    got['打開到有內容：毫秒'] = await press(null, full)
    await page.waitForTimeout(1000)
    count('打開')

    await page.waitForTimeout(idleSeconds * 1000)
    count(`放著 ${idleSeconds} 秒`)

    const text = (id: string) => app.locator(id).innerText()
    const is = (at: string, value: string) => ({ at, is: value })

    await press('#page', { at: '#other' })
    await page.waitForTimeout(500)
    count('離開')
    got['換頁回來：毫秒'] = await press('#page', full)
    await page.waitForTimeout(1000)
    count('換頁回來')

    const settle = () => page.waitForTimeout(2500)
    await settle()
    way.asked.length = 0
    got['打勾：毫秒'] = await press('#check', is('#done', (await text('#done')) === 'true' ? 'false' : 'true'))
    await settle()
    count('打勾後 2.5 秒')
    got['新增：毫秒'] = await press('#add', is('#total', String(Number(await text('#total')) + 1)))
    await settle()
    count('新增後 2.5 秒')
    got['加一：毫秒'] = await press('#more', is('#number', String(Number(await text('#number')) + 1)))
    await settle()
    count('加一後 2.5 秒')

    const rows = Number(await text('#total'))
    const from = Date.now()
    await theirs('別人加的')
    await press(null, is('#total', String(rows + 1)))
    got['看到別人的修改：毫秒'] = Date.now() - from
    assert((await text('#error')) === '' && way.failed.length === 0, `${await text('#error')} ${way.failed}`)
  } finally {
    way.wait = 0
    await context.close()
  }
  return got
}

async function frameOf(page: Page) {
  const frame = await (await page.waitForSelector('iframe')).contentFrame()
  assert(frame, 'no app in a frame')
  return frame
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
  writeFileSync(join(OUT, 'app-data.json'), JSON.stringify({ rtt, idleSeconds, all }, null, 1))
  const middle = (n: number[]) => [...n].sort((a, b) => a - b)[Math.floor(n.length / 2)] ?? 0
  const names = Object.keys(Object.values(all)[0]?.[0] ?? {})
  for (const name of names) {
    const said = ready.map((side) => {
      const n = (all[side.name] ?? []).map((r) => Math.round(r[name] ?? 0))
      return `${side.name} ${middle(n)} (${Math.min(...n)}–${Math.max(...n)})`
    })
    console.log(`${name.padEnd(20)} ${said.join('   ')}`)
  }
} finally {
  for (const done of cleanups.reverse()) await done()
}

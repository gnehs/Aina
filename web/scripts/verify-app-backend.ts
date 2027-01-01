/**
 * An app with a server side, in headless Chromium: two people read and write one database through it, a
 * preview can only read, a new version takes page and program live together, and going back returns both.
 * A schedule and a webhook made on the automation page run the same program.
 * The server runs the programs with the in-process stand-in (server/src/testing/serve-with-backend.ts).
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-app-backend.ts    when the default port is taken
 */

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium, type Frame, type Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import {
  assert,
  call,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  must,
  openDetails,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
  tool,
  toPage,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 9800)
const BASE = `http://localhost:${PORT}`
const work = mkdtempSync(join(tmpdir(), 'aina-verify-app-backend-'))
const script = createScript({
  name: 'app-backend',
  // A preview’s write is refused, the program is made to throw, the old page is told there is a new version, and a wrong name is not saved.
  expected:
    /Failed to load resource: the server responded with a status of (403|404|409|422|500|503)|ERR_CONNECTION_REFUSED/,
  pictures: {},
})

const main = `
import { api, apiUrl } from '@aina/sdk'
import '@aina/sdk/style.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

function App() {
  const [rows, setRows] = useState<string[]>([])
  const [said, setSaid] = useState('')
  const load = async () => {
    const res = await api('/api/orders')
    if (res.ok) setRows(await res.json())
  }
  useEffect(() => { void load() }, [])
  const add = async () => {
    const res = await api('/api/orders', { method: 'POST', body: '便當' })
    const got = await res.json()
    setSaid(res.ok ? got.did : got.error.code + ' ' + got.error.message)
    await load()
  }
  return (
    <main>
      <h1>訂餐</h1>
      <img id="badge" src={apiUrl('/api/badge')} alt="標誌" width="40" height="40" />
      <button onClick={add}>加一筆</button>
      <button onClick={() => void api('/api/boom')}>弄壞</button>
      <button onClick={() => void api('/api/loud')}>印很多</button>
      <p id="said">{said}</p>
      <ul>{rows.map((r, i) => <li key={i}>{r}</li>)}</ul>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
`

const server = (orders: string, version: string) => `
const orders = '${orders}'
const badge = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>'
export default {
  async scheduled(controller, env) {
    await env.database(orders).insert({ 名稱: '定時結單 ' + controller.cron })
  },
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/hooks/orders') {
      const { item } = await request.json()
      await env.database(orders).insert({ 名稱: '外面訂了' + item })
      return Response.json({ took: item })
    }
    if (pathname === '/api/badge') return new Response(badge, { headers: { 'content-type': 'image/svg+xml' } })
    if (pathname === '/api/boom') {
      console.log('讀到 3 筆\\n<b>不是標籤</b> ' + 'x'.repeat(400))
      throw new Error('壞了')
    }
    if (pathname === '/api/loud') {
      console.log('很長的輸出 ' + 'y '.repeat(20000) + '結尾')
      return new Response('ok')
    }
    if (pathname !== '/api/orders') return new Response('', { status: 404 })
    if (request.method === 'GET') {
      const { rows } = await env.database(orders).query()
      return Response.json(rows.map((r) => r.cells['名稱']))
    }
    const me = await env.me()
    try {
      await env.database(orders).insert({ 名稱: me.name + ' 點了' + (await request.text()) + '${version}' })
      return Response.json({ did: '點好了' })
    } catch (e) {
      return Response.json({ did: e.code })
    }
  },
}
`

const git = (cwd: string, args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: work,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Agent',
      GIT_AUTHOR_EMAIL: 'agent@example.test',
      GIT_COMMITTER_NAME: 'Agent',
      GIT_COMMITTER_EMAIL: 'agent@example.test',
    }
    const proc = spawn('git', args, { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] })
    let said = ''
    proc.stderr.on('data', (b: Buffer) => {
      said += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args[0]}: ${said}`))))
  })

let running = startServer(join(work, 'data'), PORT, {}, undefined, 'server/src/testing/serve-with-backend.ts')
try {
  const setup = await setupLink(running)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const refused: string[] = []
  const ann = await script.open(browser)
  const bob = await script.open(browser)
  for (const who of [ann, bob]) {
    who.context.on('response', (r) => {
      if (r.status() === 401) refused.push(`${r.request().method()} ${r.url().replace(/\?.*/, '')}`)
    })
  }
  const { page } = ann
  let projectId = ''
  let node = ''
  let live = ''
  let orders = ''
  let folder = ''
  let agentToken = ''
  const clone = join(work, 'clone')

  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const act = async <T>(name: string, input: object) =>
    call<T>(page, name, { projectId, basis: await basis(), ...input })
  type App = {
    repo: string
    folder: string
    live: { url: string; number: number } | null
    versions: { buildId: string; number: number; previewUrl: string; server: boolean }[]
  }
  const get = () => call<App>(page, 'apps.get', { projectId, nodeId: node })
  const push = async (files: Record<string, string>) => {
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(clone, folder, path)), { recursive: true })
      writeFileSync(join(clone, folder, path), body)
    }
    await git(clone, ['add', '-A'])
    await git(clone, ['commit', '-qm', '改'])
    await git(clone, ['push', '-q', 'origin', 'main'])
  }
  const inner = async (tab: Page): Promise<Frame> => {
    const frame = await (await tab.waitForSelector('iframe')).contentFrame()
    assert(frame, 'no app in a frame')
    return frame
  }
  const shows = async (tab: Page, words: string) => (await inner(tab)).getByText(words).first().waitFor()
  const add = async (tab: Page) => (await inner(tab)).getByRole('button', { name: '加一筆' }).click()
  const open = async (tab: Page, url: string) => {
    await tab.goto(url)
    await (await inner(tab)).getByRole('heading', { name: '訂餐' }).waitFor()
  }

  await script.step(page, '準備：一個資料庫、一個有後端的 APP，兩個人', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '團訂' })).id
    // What goes live here is what the owner puts live.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    orders = (await act<{ id: string }>('tree.create_node', { parentId: null, kind: 'database', title: '訂單' })).id
    node = (await act<{ id: string }>('tree.create_node', { parentId: null, kind: 'app', title: '訂餐' })).id
    const agent = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
    const { token } = await call<{ token: string }>(page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      expiresAt: null,
    })
    agentToken = token
    const app = await get()
    folder = app.folder
    await git(work, ['clone', '-q', app.repo.replace('://', `://agent:${token}@`), clone])
    await push({
      'aina.json': ainaJson({ write: [orders] }),
      'src/main.tsx': main,
      'server/index.ts': server(orders, ''),
    })
    const { versions } = await get()
    assert(versions[0]?.server && versions[0].number === 2, JSON.stringify(versions))
    await act('apps.publish', { nodeId: node, buildId: versions[0].buildId })
    await call(page, 'apps.set_access', {
      projectId,
      nodeId: node,
      level: 'members',
      buildId: versions[0].buildId,
      shown: [orders],
    })
    live = (await get()).live?.url ?? ''

    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
    await bob.page.goto(`${BASE}${invite.path}`)
    await bob.page.locator('input[name="displayName"]').fill('小布')
    await bob.page.locator('input[name="password"]').fill('correct horse battery')
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await call(page, 'members.add', { projectId, username: 'bob', role: 'use' })
  })

  await script.step(page, '兩個人透過後端寫同一個資料庫，看得到彼此的', async () => {
    await open(page, `${BASE}/p/${projectId}/n/${node}`)
    await open(bob.page, live)
    // The signed address of a picture loads inside the page that has no origin.
    const wide = await (await inner(page)).locator('#badge').evaluate(async (img: HTMLImageElement) => {
      await img.decode()
      return img.naturalWidth
    })
    assert(wide === 40, `the picture is ${wide} wide`)
    await add(page)
    await shows(page, '小安 點了便當')
    await open(bob.page, live)
    await shows(bob.page, '小安 點了便當')
    await add(bob.page)
    await shows(bob.page, '小布 點了便當')
    await open(page, `${BASE}/p/${projectId}/n/${node}`)
    await shows(page, '小布 點了便當')
    await script.shot(page, 'two-people')
  })

  await script.step(page, '預覽版的後端只能讀；上線後畫面和後端一起換，舊畫面被告知重新整理', async () => {
    await push({ 'server/index.ts': server(orders, '（新版）') })
    const { versions } = await get()
    const next = versions[0]
    assert(next && next.number === 3 && next.server, JSON.stringify(versions))
    const preview = await script.open(browser, { state: await ann.context.storageState() })
    await open(preview.page, next.previewUrl)
    await shows(preview.page, '小布 點了便當')
    await add(preview.page)
    await shows(preview.page, 'not_allowed')
    await preview.context.close()
    // Bob's page is still of the version before.
    await act('apps.publish', { nodeId: node, buildId: next.buildId })
    await add(bob.page)
    await shows(bob.page, 'updated APP 有新版本了')
    await open(bob.page, live)
    await add(bob.page)
    await shows(bob.page, '小布 點了便當（新版）')
  })

  await script.step(page, '換回上一版，後端也一起回去', async () => {
    const { versions } = await get()
    const before = versions.find((v) => v.number === 2)
    assert(before, JSON.stringify(versions))
    await act('apps.publish', { nodeId: node, buildId: before.buildId })
    await open(bob.page, live)
    const count = async () => (await inner(bob.page)).getByText('小布 點了便當', { exact: true }).count()
    await shows(bob.page, '小布 點了便當')
    const had = await count()
    await add(bob.page)
    await shows(bob.page, '點好了')
    for (let i = 0; i < 50 && (await count()) === had; i++) await bob.page.waitForTimeout(100)
    assert((await count()) === had + 1, 'the old program wrote the old words')
  })

  await script.step(
    page,
    '詳細資訊的後端日誌：出錯看得出來，展開看輸出，更新後還開著；沒有後端和不是開發者的沒有',
    async () => {
      await open(page, `${BASE}/p/${projectId}/n/${node}`)
      for (const name of ['弄壞', '印很多', '印很多']) {
        const answered = page.waitForResponse(
          (r) => /\/api\/(boom|loud)/.test(r.url()) && r.request().method() === 'GET',
        )
        await (await inner(page)).getByRole('button', { name }).click()
        await answered
      }
      const entry = page.locator('#node-details').getByRole('button', { name: '後端日誌' })
      await toPage(await openDetails(page), 'automation')
      await entry.click()
      const dialog = page.getByRole('dialog', { name: '後端日誌' })
      const rows = dialog.locator('.app-run')
      const boom = rows.filter({ hasText: 'GET /api/boom' }).first()
      await boom.getByText('程式出錯').waitFor()
      await boom.locator('summary').click()
      await boom.locator('pre').filter({ hasText: '<b>不是標籤</b>' }).waitFor()
      await boom.locator('pre').filter({ hasText: 'server/index.ts' }).waitFor()
      const font = await boom
        .locator('pre')
        .first()
        .evaluate((e) => getComputedStyle(e).fontFamily)
      assert(font.startsWith('ui-monospace'), `the output is in ${font}`)
      // Nothing here measures what a run used, so nothing is said of it.
      assert(!(await boom.getByText(/CPU|記憶體/).count()), 'says what was not measured')
      // The list leaves out what is past 64 KB, and the row reads it when it is opened.
      const older = rows.filter({ hasText: 'GET /api/loud' }).nth(1)
      await older.locator('summary').click()
      await older.locator('pre').filter({ hasText: '結尾' }).waitFor()
      await older.locator('summary').click()
      await checkNoOverflow(page, '[role="dialog"]')
      await add(bob.page)
      await rows.first().filter({ hasText: '/api/orders' }).waitFor()
      assert(await boom.locator('pre').first().isVisible(), 'the open run closed when the list was read again')
      await script.shot(page, 'logs')
      const first = await rows.count()
      await dialog.getByRole('button', { name: '顯示更多' }).click()
      await rows.nth(first).waitFor()
      const all = await rows.count()
      await page.route('**/api/actions/apps.logs', (route) => route.abort('connectionrefused'))
      await dialog.getByRole('alert').getByText('讀取失敗。').waitFor()
      assert((await rows.count()) === all, 'what was read went away with a read that failed')
      assert(await boom.locator('pre').first().isVisible(), 'the open run closed')
      await page.unroute('**/api/actions/apps.logs')
      await dialog.getByRole('alert').waitFor({ state: 'detached' })
      await dialog.getByRole('checkbox', { name: '只看出錯的' }).check()
      await rows.filter({ hasText: '/api/loud' }).first().waitFor({ state: 'detached' })
      assert((await rows.count()) === (await dialog.locator('.app-run[data-failed]').count()), 'one did not fail')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await entry.and(page.locator(':focus')).waitFor()

      const phone = await script.open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
      await open(phone.page, `${BASE}/p/${projectId}/n/${node}`)
      await phone.page.getByRole('button', { name: '詳細資訊', exact: true }).tap()
      await toPage(phone.page.locator('#node-details'), 'automation')
      await phone.page.getByRole('button', { name: '後端日誌' }).tap()
      const sheet = phone.page.getByRole('dialog', { name: '後端日誌' })
      await sheet.locator('.app-run').filter({ hasText: 'GET /api/boom' }).first().locator('summary').tap()
      await sheet.locator('pre').first().waitFor()
      await checkNoOverflow(phone.page, '[role="dialog"]:has(.app-logs)')
      // It slides up, so wait until it is where it stays.
      await phone.page.waitForFunction(() => {
        const box = document.querySelector('.app-logs')?.closest('.aina-dialog')?.getBoundingClientRect()
        return !!box && box.top < 1 && box.height >= window.innerHeight - 1
      })
      await script.shot(phone.page, 'logs-mobile-dark')
      await phone.context.close()

      await bob.page.goto(`${BASE}/p/${projectId}/n/${node}`)
      await (await inner(bob.page)).getByRole('heading', { name: '訂餐' }).waitFor()
      await bob.page.getByRole('button', { name: '詳細資訊', exact: true }).click()
      await bob.page
        .locator('#node-details')
        .getByRole('heading', { name: /第 \d+ 版/ })
        .waitFor()
      assert((await bob.page.locator('#node-details [data-row="automation"]').count()) === 0, 'a member sees the logs')
      await open(bob.page, live)

      const plain = (await act<{ id: string }>('tree.create_node', { parentId: null, kind: 'app', title: '沒有後端' }))
        .id
      const { folder: its } = await call<App>(page, 'apps.get', { projectId, nodeId: plain })
      await git(clone, ['pull', '-q', '--rebase', 'origin', 'main'])
      mkdirSync(join(clone, its, 'src'), { recursive: true })
      writeFileSync(join(clone, its, 'src/main.tsx'), "document.body.textContent = '只有畫面'\n")
      await git(clone, ['add', '-A'])
      await git(clone, ['commit', '-qm', '只有畫面'])
      await git(clone, ['push', '-q', 'origin', 'main'])
      await page.goto(`${BASE}/p/${projectId}/n/${plain}`)
      const details = await openDetails(page)
      await toPage(details, 'dev')
      await details.getByRole('button', { name: '複製資料夾' }).waitFor()
      await toPage(details, 'first')
      await details.locator('[data-row="versions"]').waitFor()
      assert(!(await details.locator('[data-row="automation"]').count()), 'an app without a server side has logs')
    },
  )

  /** The page of this app's details with its automations and logs. */
  const automations = async (p: Page = page) => {
    // Not `open`: there may be no live version, and then no frame to wait for.
    await p.goto(`${BASE}/p/${projectId}/n/${node}`)
    const details = await openDetails(p)
    await toPage(details, 'automation')
    return details
  }

  await script.step(page, '自動化在 APP 的詳細資訊：排程執行 scheduled()，紀錄和日誌都在旁邊', async () => {
    const details = await automations()
    await details.getByText('還沒有自動化').waitFor()
    await details.getByRole('button', { name: '新增', exact: true }).click()
    const form = page.getByRole('dialog', { name: '新增自動化' })
    const name = form.getByLabel('名稱', { exact: true })
    await name.and(page.locator(':focus')).waitFor()
    await name.fill('填到一半')
    await page.keyboard.press('Escape')
    await page.getByRole('alertdialog').getByRole('button', { name: '取消' }).click()
    await page.getByRole('alertdialog').waitFor({ state: 'hidden' })
    await name.fill('每天早上結單')
    for (const asked of ['網址', 'APP'])
      assert(!(await form.getByLabel(asked, { exact: true }).count()), `it asks for ${asked}`)
    await script.shot(page, 'automation-form')
    await form.getByRole('button', { name: '儲存' }).click()
    await details.getByRole('heading', { name: '每天早上結單' }).waitFor()
    await details.getByRole('button', { name: '現在執行' }).click()
    await details.locator('.automation-runs [data-state="done"]').waitFor()
    await dismissToasts(page)
    await script.shot(page, 'automation-one')
    await details.locator('.panel-back').click()
    await details.getByRole('button', { name: '每天早上結單' }).and(page.locator(':focus')).waitFor()
    await details.getByText('每天 09:00').waitFor()
    await script.shot(page, 'automation-list')
    await details.getByRole('button', { name: '後端日誌' }).click()
    const logs = page.getByRole('dialog', { name: '後端日誌' })
    await logs.locator('.app-run').filter({ hasText: '排程執行' }).first().waitFor()
    await page.keyboard.press('Escape')
    await logs.waitFor({ state: 'hidden' })
    await toPage(details, 'first')
    await details.locator('[data-row="automation"]').filter({ hasText: '1 個' }).waitFor()
    await script.shot(page, 'details')
    await open(bob.page, live)
    await shows(bob.page, '定時結單 0 9 * * *')
    const { changes } = await call<{ changes: { reason: string | null }[] }>(page, 'history.recent', { projectId })
    assert(changes[0]?.reason === '自動化執行 APP', JSON.stringify(changes[0]))
  })

  await script.step(page, '自動化：webhook 送到 APP 的 /api/hooks/orders，下線後寫明原因', async () => {
    const details = await automations()
    await details.getByRole('button', { name: '新增', exact: true }).click()
    const form = page.getByRole('dialog', { name: '新增自動化' })
    await form.getByLabel('名稱', { exact: true }).fill('外面的訂單')
    await form.getByLabel('Webhook').check()
    await form.getByLabel('收件路徑').fill('/orders')
    await form.getByRole('button', { name: '儲存' }).click()
    await form.getByText('小寫英文、數字和 -，例如 payments').waitFor()
    await form.getByLabel('收件路徑').and(page.locator(':focus')).waitFor()
    await form.getByLabel('收件路徑').fill('orders')
    await form.getByRole('button', { name: '儲存' }).click()
    const url = await details.getByLabel('Webhook 網址').inputValue()
    const sent = await fetch(url, { method: 'POST', body: '{"item":"珍奶"}' })
    assert(sent.status === 200, `answered ${sent.status}`)
    const run = details.locator('.automation-runs [data-state="done"]')
    await run.click()
    await details.getByRole('heading', { name: 'APP 的回應' }).waitFor()
    await details.getByText('{"took":"珍奶"}').waitFor()
    await script.shot(page, 'automation-webhook')
    await act('apps.publish', { nodeId: node, buildId: null })
    await details.getByText('APP 沒有上線的版本。自動化只執行上線的版本').first().waitFor()
    assert((await fetch(url, { method: 'POST', body: '{}' })).status === 503, 'takes what it cannot run')
    const phone = await script.open(browser, { mobile: true, dark: true, state: await ann.context.storageState() })
    const sheet = await automations(phone.page)
    await sheet.getByRole('button', { name: '外面的訂單', exact: true }).waitFor()
    await checkNoOverflow(phone.page, '#node-details')
    await script.shot(phone.page, 'automation-list-mobile-dark')
    await sheet.getByRole('button', { name: '外面的訂單', exact: true }).tap()
    await sheet.getByText('POST /api/hooks/orders').waitFor()
    await checkNoOverflow(phone.page, '#node-details')
    await script.shot(phone.page, 'automation-mobile-dark')
    await phone.context.close()
    const before = (await get()).versions.find((v) => v.number === 2)
    await act('apps.publish', { nodeId: node, buildId: before?.buildId })
  })

  await script.step(
    page,
    '自動化：AI 夥伴設的寫是誰設的，從專案的自動化頁和通知都到得了那個 APP，關得掉、刪得掉',
    async () => {
      const mcp = await connect(`${BASE}/mcp`, agentToken)
      const action = { kind: 'app', nodeId: node }
      const source = { kind: 'cron', cron: '0 18 * * *' }
      const made = must(
        await tool<{ id: string }>(mcp, 'save_trigger', {
          ...{ projectId, name: '晚上結單', source, action, reason: '小安要晚上也結一次' },
        }),
      )
      await mcp.close()
      const list = `${BASE}/p/${projectId}/automation`
      const main = page.getByRole('main')
      const details = page.locator('#node-details')
      await page.goto(list)
      await main.getByText('由 Rakazo，你的 AI 夥伴 設定').waitFor()
      await main.getByText('每天 18:00 · 執行「訂餐」').waitFor()
      await main.getByRole('button', { name: '新增', exact: true }).click()
      await main.getByText('要執行 APP 的話').waitFor()
      await main.getByLabel('網址', { exact: true }).waitFor()
      await main.getByRole('button', { name: '取消' }).click()
      await script.shot(page, 'automation-project')
      await main.getByRole('link', { name: '晚上結單', exact: true }).click()
      await details.getByRole('heading', { name: '晚上結單' }).waitFor()
      assert(new URL(page.url()).pathname === `/p/${projectId}/n/${node}`, page.url())
      await details.getByText('用 小安 的權限').waitFor()
      await details.getByRole('button', { name: '現在執行' }).click()
      await details.locator('.automation-runs').getByText('手動 · 小安').waitFor()
      await script.shot(page, 'automation-by-agent')

      // What a notification opens. Going back does not come by the list it went through.
      await page.goto(BASE)
      await page.goto(`${list}?show=${made.id}`)
      await details.getByRole('heading', { name: '晚上結單' }).waitFor()
      assert(new URL(page.url()).pathname === `/p/${projectId}/n/${node}`, page.url())

      await details.locator('.panel-back').click()
      await details.getByRole('switch', { name: '開啟「晚上結單」' }).click()
      await page.getByText('已暫停「晚上結單」').waitFor()
      await call(page, 'automation.pause_all', { projectId, paused: true })
      await details.getByRole('button', { name: '全部繼續' }).click()
      await details.getByText('這個專案的自動化全部暫停中。').waitFor({ state: 'detached' })
      await details.getByRole('button', { name: '晚上結單', exact: true }).click()
      await details.getByRole('button', { name: '刪除' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: '刪除' }).click()
      await details.getByRole('button', { name: '每天早上結單', exact: true }).waitFor()
      assert(!(await details.getByRole('button', { name: '晚上結單', exact: true }).count()), 'it is still listed')

      // One whose app is deleted is the project's again, and can be given another.
      const { id: old } = await act<{ id: string }>('tree.create_node', {
        parentId: null,
        kind: 'app',
        title: '舊訂餐',
      })
      const lost = { kind: 'app', nodeId: old }
      await call(page, 'automation.save', { projectId, name: '舊的結單', source, action: lost })
      await act('tree.delete_node', { nodeId: old })
      await page.goto(list)
      await main.getByText('執行已刪除的 APP').waitFor()
      await main.getByRole('button', { name: '舊的結單', exact: true }).click()
      await page.getByRole('complementary', { name: '舊的結單' }).getByRole('button', { name: '編輯' }).click()
      await main.getByLabel('APP', { exact: true }).selectOption({ label: '訂餐' })
      await main.getByRole('button', { name: '儲存' }).click()
      await main.getByRole('link', { name: '舊的結單', exact: true }).and(page.locator(':focus')).waitFor()
    },
  )

  await script.step(page, '設定 → 終端機：看得到後端能不能執行，開關就在下面，關掉馬上寫明', async () => {
    await page.goto(`${BASE}/admin/terminal`)
    const status = page.getByRole('region', { name: 'APP 的後端', exact: true })
    await status.getByText('可以執行。').waitFor()
    const own = page.getByRole('form', { name: 'APP 後端的開關和上限' })
    const terminals = page.getByRole('form', { name: '開關和上限', exact: true })
    const on = own.getByRole('switch', { name: '執行 APP 的後端' })
    assert(
      (await on.count()) === 1 && !(await terminals.getByRole('switch', { name: '執行 APP 的後端' }).count()),
      'its own form',
    )
    await on.click()
    await status.getByText('已經關掉。APP 的畫面照常打開，後端不執行。').waitFor()
    assert(!(await status.getByRole('link').count()), 'nothing to repair when it was turned off')
    await on.click()
    await status.getByText('可以執行。').waitFor()
    await status.scrollIntoViewIfNeeded()
    await script.shot(page, 'admin-ready')
  })

  await script.step(page, '沒有執行程式的伺服器：節點寫原因，api() 回沒有開，設定寫同一句並附說明', async () => {
    // The real server on the same data: nothing here runs programs.
    // Pages left open ask again while there is no server, which the console reports.
    await bob.context.close()
    await page.goto('about:blank')
    await stopServer(running)
    running = startServer(join(work, 'data'), PORT, {})
    await running.ready
    await open(page, `${BASE}/p/${projectId}/n/${node}`)
    await page
      .getByRole('status')
      .filter({ hasText: /沒有開終端機服務|AINA_TERMINAL=macos/ })
      .waitFor()
    await add(page)
    await shows(page, 'unavailable')
    await script.shot(page, 'no-runner')
    const said = await call<{ problem: string }>(page, 'admin.backend', {})
    for (const opts of [{}, { mobile: true, dark: true }]) {
      const admin = await script.open(browser, { ...opts, state: await ann.context.storageState() })
      await admin.page.goto(`${BASE}/admin/terminal`)
      const status = admin.page.getByRole('region', { name: 'APP 的後端', exact: true })
      await status.getByText(said.problem).waitFor()
      const guide = await status.getByRole('link', { name: '看使用說明（在新分頁開啟）' }).getAttribute('href')
      assert(guide?.endsWith('/docs/guide/zh-TW/terminal.md#app-的後端'), String(guide))
      await status.scrollIntoViewIfNeeded()
      await checkNoOverflow(admin.page, 'body')
      await script.shot(admin.page, opts.mobile ? 'admin-problem-mobile-dark' : 'admin-problem')
      await admin.context.close()
    }
  })

  if (refused.length) console.log(refused.join('\n'))
  await browser.close()
} finally {
  await stopServer(running)
  rmSync(work, { recursive: true, force: true })
}
script.finish()

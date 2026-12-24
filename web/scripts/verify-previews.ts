/**
 * The cards of a project's own page for its browser and its terminal (docs/decisions/52), with a real
 * server, a real Chromium as the project's browser and, on macOS, real commands. 小安 and 阿寶 each see
 * what is theirs to see; a phone in the dark theme; the browser switched off.
 *
 * Screenshots go to web/out/previews/, the chosen ones to docs/decisions/assets/previews-*.png.
 *
 *   VERIFY_PORT=9600 bun scripts/verify-previews.ts
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { chromium, type Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  must,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
  tool,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3996)
const BASE = `http://localhost:${PORT}`
/** Commands run with sandbox-exec, which only macOS has. */
const TERMINAL = process.platform === 'darwin'

const { step, open, shot, finish } = createScript({
  name: 'previews',
  expected: /WebSocket connection to .* failed|Failed to load resource: net::ERR_CONNECTION_REFUSED/,
  pictures: {
    home: 'previews-home',
    'home-dark': 'previews-home-dark',
    tabs: 'previews-tabs',
    mobile: 'previews-mobile',
    'mobile-dark': 'previews-mobile-dark',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-previews-'))
const dataDir = join(work, 'data')

const shop = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: () =>
    new Response(
      `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>木與光燈具</title>
      <style>body{margin:0;font:28px/1.6 sans-serif;background:#faf6ef;color:#33291c}header{padding:28px 48px;background:#3c5a4a;color:#fff}
      main{padding:32px 48px}.lamp{width:520px;height:300px;border-radius:16px;background:linear-gradient(#f3d9a4,#d99a4e)}</style>
      <header>木與光</header><main><h1>落地燈</h1><div class="lamp"></div><p>橡木立燈，NT$1,290</p></main>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    ),
})
const SITE = `http://localhost:${shop.port}/`

const start = (browser: 'auto' | 'off') =>
  startServer(dataDir, PORT, {
    AINA_BROWSER: browser,
    AINA_BROWSER_ALLOW_PRIVATE: `localhost:${shop.port}`,
    AINA_TERMINAL: TERMINAL ? 'macos' : 'off',
  })
let server = start('auto')

/** Chromiums of the project's browser, not the one the people here use. */
const chromiums = () =>
  execFileSync('ps', ['-axo', 'command='], { maxBuffer: 1 << 26 })
    .toString()
    .split('\n')
    .filter((l) => l.includes(`--user-data-dir=${work}`) || l.includes(`--user-data-dir=/private${work}`)).length

const card = (page: Page, name: string) => page.getByRole('main').getByRole('link', { name: new RegExp(`^${name}`) })
/** What a card holds once it has asked: the answer is waited for, since an icon is also what it shows before. */
async function home(page: Page, url: string) {
  const asked = page.waitForResponse((r) => r.url().endsWith('/api/actions/browser.preview'))
  await page.goto(url)
  const answer = await asked
  assert(answer.headers()['cache-control'] === 'no-store', `cached: ${answer.headers()['cache-control']}`)
  await page.waitForTimeout(500)
}

try {
  const setup = await setupLink(server)
  const people = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(people)
  const { page } = ann
  let projectId = ''
  let homeUrl = ''
  let browserNode = ''
  const clients: Client[] = []
  const shotCard = () => card(page, '瀏覽器').locator('img.thumb-shot')
  const lines = (p: Page) => card(p, '終端機').locator('.thumb-terminal')

  await step(page, '還沒有內容時，兩張卡片都是圖示', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '新家佈置' })).id
    for (const [kind, title] of [
      ['browser', '瀏覽器'],
      ['terminal', '終端機'],
    ] as const) {
      const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
      const made = await call<{ id: string }>(page, 'tree.create_node', {
        ...{ projectId, basis, parentId: null },
        ...{ kind, title },
      })
      if (kind === 'browser') browserNode = made.id
    }
    homeUrl = `${BASE}/p/${projectId}`
    await home(page, homeUrl)
    assert((await page.locator('.thumb .thumb-plain').count()) === 2, 'not two icons')
    assert(chromiums() === 0, 'looking at the cards started a browser')
  })

  if (TERMINAL) {
    await step(page, '終端機的卡片是最後幾行輸出', async () => {
      const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })).id
      const { token } = await call<{ token: string }>(page, 'agents.issue_token', {
        ...{ agentId, name: null },
        expiresAt: null,
      })
      const mcp = await connect(`${BASE}/mcp`, token)
      clients.push(mcp)
      must(
        await tool(mcp, 'run_command', {
          projectId,
          command: `printf '量好尺寸\\n\\033[32m完成\\033[0m 客廳\\n\\033[32m完成\\033[0m 臥室\\n共 2 間，書房還沒量\\n'`,
          reason: '整理尺寸',
        }),
      )
      await home(page, homeUrl)
      await lines(page).getByText('共 2 間，書房還沒量').waitFor()
      const said = await lines(page).innerText()
      assert(said.startsWith('$ printf') && !said.includes('\u001b'), JSON.stringify(said))
    })
  }

  await step(page, '看過自己的瀏覽器之後，卡片是最後那個畫面', async () => {
    await page.goto(`${homeUrl}/n/${browserNode}`)
    await page.getByRole('button', { name: '新分頁', exact: true }).click()
    await page.getByRole('textbox', { name: '網址', exact: true }).fill(SITE)
    await page.keyboard.press('Enter')
    await page.getByText('木與光燈具').first().waitFor()
    // The picture of the loaded page, not of the blank one before it.
    await page.waitForTimeout(2500)
    await home(page, homeUrl)
    await shotCard().waitFor()
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('img.thumb-shot')?.naturalWidth)
    assert((await checkIconsOpaque(page)).length === 0, 'translucent icons')
    await shot(page, 'home')
  })

  const bob = await open(people)
  await step(page, '阿寶看到的是自己的瀏覽器：沒有小安的畫面', async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
    await bob.page.goto(BASE + invite.path)
    await bob.page.locator('input[name="displayName"]').fill('阿寶')
    await bob.page.locator('input[name="password"]').fill('correct horse battery 8')
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await call(page, 'members.add', { projectId, username: 'bob', role: 'develop' })
    await home(bob.page, homeUrl)
    assert((await bob.page.locator('img.thumb-shot, .thumb-tabs').count()) === 0, 'sees another person’s browser')
    if (TERMINAL) await lines(bob.page).waitFor()
  })

  await step(page, '不能開發之後，終端機的卡片回到圖示', async () => {
    const { members } = await call<{ members: { userId: string }[] }>(page, 'members.list', { projectId })
    await call(page, 'members.set_role', { projectId, userId: members[0]?.userId, role: 'use' })
    await home(bob.page, homeUrl)
    assert((await bob.page.locator('.thumb-terminal').count()) === 0, 'still sees the output')
    // Asked past the page, which no longer does.
    const refused = await bob.context.request.post(`${BASE}/api/actions/terminal.preview`, {
      headers: { origin: BASE },
      data: { projectId },
    })
    assert(refused.status() === 404, `answered ${refused.status()}`)
  })

  await step(page, '深色和手機', async () => {
    const state = await ann.context.storageState()
    for (const [name, screen] of [
      ['home-dark', { dark: true }],
      ['mobile', { mobile: true }],
      ['mobile-dark', { mobile: true, dark: true }],
    ] as const) {
      const other = await open(people, { ...screen, state })
      await home(other.page, homeUrl)
      await other.page.locator('img.thumb-shot').waitFor()
      if (TERMINAL) await lines(other.page).waitFor()
      await checkNoOverflow(other.page, '.home')
      await shot(other.page, name)
      await other.context.close()
    }
  })

  await step(page, '伺服器重開後畫面沒有留下，列出分頁，也不為此開瀏覽器', async () => {
    await stopServer(server)
    server = start('auto')
    await server.ready
    await home(page, homeUrl)
    await card(page, '瀏覽器').locator('.thumb-tabs').getByText('木與光燈具').waitFor()
    assert((await shotCard().count()) === 0, 'the picture was kept somewhere')
    assert(chromiums() === 0, 'looking at the card started a browser')
    await shot(page, 'tabs')
  })

  await step(page, '清除瀏覽資料後，卡片回到圖示', async () => {
    await call(page, 'browser.wipe', { projectId })
    await home(page, homeUrl)
    await card(page, '瀏覽器').locator('.thumb-plain').waitFor()
  })

  await step(page, '沒有瀏覽器服務時是圖示', async () => {
    await stopServer(server)
    server = start('off')
    await server.ready
    await home(page, homeUrl)
    await card(page, '瀏覽器').locator('.thumb-plain').waitFor()
  })

  await Promise.all(clients.map((c) => c.close().catch(() => undefined)))
  await people.close()
} finally {
  await stopServer(server)
  shop.stop(true)
  rmSync(work, { recursive: true, force: true })
}
finish()

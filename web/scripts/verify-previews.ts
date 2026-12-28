/**
 * The cards of a project's own page for its browser, its terminal and an app (docs/decisions/52), with a real
 * server, a real Chromium as the project's browser, a real `git push` and, on macOS, real commands. 小安 and 阿寶 each see
 * what is theirs to see; a phone in the dark theme; the browser switched off.
 *
 * Screenshots go to web/out/previews/, the chosen ones to docs/decisions/assets/previews-*.png.
 *
 *   VERIFY_PORT=9600 bun scripts/verify-previews.ts
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import {
  assert,
  call,
  calm,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  must,
  removeSamples,
  signUp,
  startWorkspace,
  tool,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3996)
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

const {
  base: BASE,
  setup,
  browser: people,
  dataDir,
  stop,
  start,
} = await startWorkspace(PORT, {
  env: {
    AINA_BROWSER: 'auto',
    AINA_BROWSER_ALLOW_PRIVATE: `localhost:${shop.port}`,
    AINA_TERMINAL: TERMINAL ? 'macos' : 'off',
  },
})

/** Chromiums of the project's browser, not the one the people here use. */
const chromiums = () =>
  execFileSync('ps', ['-axo', 'command='], { maxBuffer: 1 << 26 })
    .toString()
    .split('\n')
    .filter((l) => l.includes(`--user-data-dir=${dataDir}`) || l.includes(`--user-data-dir=/private${dataDir}`)).length

const card = (page: Page, name: string) => page.getByRole('main').getByRole('link', { name: new RegExp(`^${name}`) })
/** The agent's own git on the agent's own computer. */
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    stdio: 'pipe',
    env: {
      PATH: process.env.PATH ?? '',
      HOME: work,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Rakazo',
      GIT_AUTHOR_EMAIL: 'agent@example.test',
      GIT_COMMITTER_NAME: 'Rakazo',
      GIT_COMMITTER_EMAIL: 'agent@example.test',
    },
  })

/** What a card holds once it has asked: the answer is waited for, since an icon is also what it shows before. */
async function home(page: Page, url: string) {
  const asked = page.waitForResponse((r) => r.url().endsWith('/api/actions/browser.preview'))
  await page.goto(url)
  const answer = await asked
  assert(answer.headers()['cache-control'] === 'no-store', `cached: ${answer.headers()['cache-control']}`)
  await calm(page, 500)
}

try {
  const ann = await open(people)
  const { page } = ann
  let projectId = ''
  let homeUrl = ''
  let browserNode = ''
  const clients: Client[] = []
  const shotCard = (p: Page = page) => card(p, '瀏覽器').locator('img.thumb-shot')
  const liveApp = (p: Page) => card(p, '茶會名單').locator('.thumb-meta').getByText('上線中')
  /** All of the cover is there: it has words on it. */
  const cover = async (p: Page) => {
    const img = card(p, '茶會名單').locator('img.thumb-cover')
    await img.waitFor()
    const [fit, wide] = await img.evaluate((i: HTMLImageElement) => [getComputedStyle(i).objectFit, i.naturalWidth])
    assert(fit === 'contain' && wide === 1200, `the cover is ${wide} wide and drawn as ${fit}`)
    return img.getAttribute('src')
  }
  const drawn = (p: Page) =>
    p.waitForFunction(() =>
      [...document.querySelectorAll<HTMLImageElement>('img.thumb-shot')].every((i) => i.naturalWidth),
    )
  let agent: { id: string; token: string } | null = null
  const rakazo = async () => {
    if (agent) return agent
    const id = (await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })).id
    const issued = await call<{ token: string }>(page, 'agents.issue_token', {
      agentId: id,
      name: null,
      expiresAt: null,
    })
    agent = { id, token: issued.token }
    return agent
  }
  const lines = (p: Page) => card(p, '終端機').locator('.thumb-terminal')

  const bob = await open(people)
  let joining: Promise<void> | undefined
  /** 阿寶 makes his account while 小安 goes on. */
  const enters = async (invite: string) => {
    await bob.page.goto(BASE + invite)
    await bob.page.locator('input[name="displayName"]').fill('阿寶')
    await bob.page.locator('input[name="password"]').fill('correct horse battery 8')
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
  }

  await step(page, '還沒有內容時，兩張卡片都是圖示', async () => {
    await signUp(page, setup)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '新家佈置' })).id
    // What goes live here is what the owner puts live.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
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
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
    joining = enters(invite.path)
    // A failure is told where he is waited for.
    joining.catch(() => undefined)
  })

  if (TERMINAL) {
    await step(page, '終端機的卡片是最後幾行輸出', async () => {
      const { token } = await rakazo()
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

  await step(page, 'APP 的卡片是封面和上線狀態，上線後換成那一版的封面', async () => {
    const { token } = await rakazo()
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const made = await call<{ id: string }>(page, 'tree.create_node', {
      ...{ projectId, basis, parentId: null },
      ...{ kind: 'app', title: '茶會名單' },
    })
    const mcp = await connect(`${BASE}/mcp`, token)
    clients.push(mcp)
    const get = async () =>
      must(
        await tool<{ repo: string; folder: string; versions: { buildId: string }[] }>(mcp, 'get_app', {
          projectId,
          nodeId: made.id,
        }),
      )
    const app = await get()
    const clone = join(work, 'clone')
    git(work, 'clone', '-q', app.repo.replace('://', `://agent:${token}@`), clone)
    writeFileSync(join(clone, app.folder, 'src/main.tsx'), "document.body.append('喬遷茶會')\n")
    const says = { template: 'points', color: 'pink', line: '誰會來、帶什麼', points: ['出席名單', '點心分工', '座位'] }
    writeFileSync(join(clone, app.folder, 'aina.json'), ainaJson({ read: [], write: [], cover: says }))
    git(clone, 'commit', '-qam', '名單')
    git(clone, 'push', '-q', 'origin', 'main')
    await home(page, homeUrl)
    await card(page, '茶會名單').locator('.thumb-meta').getByText('還沒有上線').waitFor()
    const before = await cover(page)
    const buildId = (await get()).versions[0]?.buildId
    const now = await call<{ basis: number }>(page, 'projects.get', { projectId })
    await call(page, 'apps.publish', { projectId, nodeId: made.id, buildId, basis: now.basis })
    await home(page, homeUrl)
    await liveApp(page).waitFor()
    assert((await cover(page)) !== before, 'still the cover from before it was live')
    await checkNoOverflow(page, '.home')
  })

  await step(bob.page, '阿寶看到 APP 上線中，終端機也看得到', async () => {
    await joining
    await call(page, 'members.add', { projectId, username: 'bob', role: 'develop' })
    await home(bob.page, homeUrl)
    await liveApp(bob.page).waitFor()
    if (TERMINAL) await lines(bob.page).waitFor()
  })

  await step(page, '看過自己的瀏覽器之後，卡片是最後那個畫面', async () => {
    await page.goto(`${homeUrl}/n/${browserNode}`)
    await page.getByRole('button', { name: '新分頁', exact: true }).click()
    await page.getByRole('combobox', { name: '網址', exact: true }).fill(SITE)
    await page.keyboard.press('Enter')
    await page.getByText('木與光燈具').first().waitFor()
    // What is kept is the last that she was shown: the loaded page with its green head, not the blank one before it.
    await page.waitForFunction(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('.browser-screen canvas')
      const pen = new OffscreenCanvas(1, 1).getContext('2d')
      if (!canvas?.width || !pen) return false
      pen.drawImage(canvas, -canvas.width / 2, -8)
      const [red = 0, green = 0] = pen.getImageData(0, 0, 1, 1).data
      return green > 70 && green < 110 && red < 80
    })
    await home(page, homeUrl)
    await shotCard().waitFor()
    await drawn(page)
    assert((await checkIconsOpaque(page)).length === 0, 'translucent icons')
    await shot(page, 'home')
  })

  await step(bob.page, '阿寶看到的是自己的瀏覽器：沒有小安的畫面', async () => {
    await home(bob.page, homeUrl)
    await liveApp(bob.page).waitFor()
    const theirs = card(bob.page, '瀏覽器').locator('img.thumb-shot, .thumb-tabs')
    assert((await theirs.count()) === 0, 'sees another person’s browser')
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
      await shotCard(other.page).waitFor()
      await liveApp(other.page).waitFor()
      await cover(other.page)
      await drawn(other.page)
      if (TERMINAL) await lines(other.page).waitFor()
      await checkNoOverflow(other.page, '.home')
      await shot(other.page, name)
      await other.context.close()
    }
  })

  await step(page, '伺服器重開後畫面沒有留下，列出分頁，也不為此開瀏覽器', async () => {
    await stop()
    await start()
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
    await stop()
    await start({ AINA_BROWSER: 'off' })
    await home(page, homeUrl)
    await card(page, '瀏覽器').locator('.thumb-plain').waitFor()
    await liveApp(page).waitFor()
  })

  await Promise.all(clients.map((c) => c.close().catch(() => undefined)))
  await people.close()
} finally {
  await stop()
  shop.stop(true)
  rmSync(work, { recursive: true, force: true })
}
finish()

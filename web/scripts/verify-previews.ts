/**
 * A project's own page for its terminal, its browser and an app (docs/decisions/52 and 84), with a real server
 * and a real `git push`: the app is a card with its cover, the terminal and the browser are rows below. 小安 and
 * 阿寶 each see what their role lets them open; a phone in the dark theme; the browser switched off.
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
    mobile: 'previews-mobile',
    'mobile-dark': 'previews-mobile-dark',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-previews-'))

const {
  base: BASE,
  setup,
  browser: people,
  dataDir,
  stop,
  start,
} = await startWorkspace(PORT, {
  env: { AINA_BROWSER: 'auto', AINA_TERMINAL: TERMINAL ? 'macos' : 'off' },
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

/** The project's page once the server has said what it offers: a row is there or not by then. */
async function home(page: Page, url: string) {
  await page.goto(url)
  await page.getByRole('main').getByRole('link', { name: '打開「新家佈置」的檔案' }).waitFor()
  await calm(page, 500)
}

/** Which of the two the page leads to. Both are offered until the server has answered, so a row may yet go. */
async function rows(page: Page, expected: readonly string[]) {
  for (const tool of ['瀏覽器', '終端機']) {
    const row = page.getByRole('main').getByRole('link', { name: `打開「新家佈置」的${tool}` })
    await row.waitFor({ state: expected.includes(tool) ? 'visible' : 'detached' })
  }
}
const BOTH = TERMINAL ? ['瀏覽器', '終端機'] : ['瀏覽器']

try {
  const ann = await open(people)
  const { page } = ann
  let projectId = ''
  let homeUrl = ''
  const clients: Client[] = []
  const liveApp = (p: Page) => card(p, '茶會名單').locator('.thumb-meta').getByText('上線中')
  /** All of the cover is there: it has words on it. */
  const cover = async (p: Page) => {
    const img = card(p, '茶會名單').locator('img.thumb-cover')
    await img.waitFor()
    const [fit, wide] = await img.evaluate((i: HTMLImageElement) => [getComputedStyle(i).objectFit, i.naturalWidth])
    assert(fit === 'contain' && wide === 1200, `the cover is ${wide} wide and drawn as ${fit}`)
    return img.getAttribute('src')
  }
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

  await step(page, '新專案的頁面有瀏覽器和終端機的列，看它們不會開瀏覽器', async () => {
    await signUp(page, setup)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '新家佈置' })).id
    // What goes live here is what the owner puts live.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    homeUrl = `${BASE}/p/${projectId}`
    await home(page, homeUrl)
    await rows(page, BOTH)
    assert((await page.locator('.thumb').count()) === 0, 'there is a card with nothing to show')
    assert(chromiums() === 0, 'looking at the page started a browser')
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
    joining = enters(invite.path)
    // A failure is told where he is waited for.
    joining.catch(() => undefined)
  })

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

  await step(bob.page, '阿寶能開發時看到 APP 上線中和兩列；只能使用時沒有終端機，只能檢視時都沒有', async () => {
    await joining
    await call(page, 'members.add', { projectId, username: 'bob', role: 'develop' })
    await home(bob.page, homeUrl)
    await liveApp(bob.page).waitFor()
    await rows(bob.page, BOTH)
    const { members } = await call<{ members: { userId: string }[] }>(page, 'members.list', { projectId })
    for (const [role, expected] of [
      ['use', ['瀏覽器']],
      ['view', []],
    ] as const) {
      await call(page, 'members.set_role', { projectId, userId: members[0]?.userId, role })
      await home(bob.page, homeUrl)
      await rows(bob.page, expected)
    }
  })

  await step(page, '深色和手機', async () => {
    await home(page, homeUrl)
    await liveApp(page).waitFor()
    await cover(page)
    assert((await checkIconsOpaque(page)).length === 0, 'translucent icons')
    await shot(page, 'home')
    const state = await ann.context.storageState()
    for (const [name, screen] of [
      ['home-dark', { dark: true }],
      ['mobile', { mobile: true }],
      ['mobile-dark', { mobile: true, dark: true }],
    ] as const) {
      const other = await open(people, { ...screen, state })
      await home(other.page, homeUrl)
      await liveApp(other.page).waitFor()
      await cover(other.page)
      await rows(other.page, BOTH)
      await checkNoOverflow(other.page, '.home')
      await shot(other.page, name)
      await other.context.close()
    }
  })

  await step(page, '沒有瀏覽器服務時沒有瀏覽器那一列', async () => {
    await stop()
    await start({ AINA_BROWSER: 'off' })
    await home(page, homeUrl)
    await liveApp(page).waitFor()
    await rows(page, TERMINAL ? ['終端機'] : [])
  })

  await Promise.all(clients.map((c) => c.close().catch(() => undefined)))
  await people.close()
} finally {
  await stop()
  rmSync(work, { recursive: true, force: true })
}
finish()

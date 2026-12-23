/**
 * The 「連接」 of an app in headless Chromium, against a real server, with a real `git push`. The agent
 * declares what the app calls, 小安 as its owner agrees and pastes keys, 小布 as a member pastes his own on
 * a phone. No app has a server side here, so nothing is called: src/actions/app-connections.test.ts is
 * where calls are tried.
 *
 * Screenshots go to web/out/app-connections/, the chosen ones to docs/decisions/assets/app-connections-*.png.
 * Exits non-zero on any failed step or console error.
 *
 *   VERIFY_PORT=4000 bun scripts/verify-app-connections.ts    when the default port is taken
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium, type Page } from 'playwright'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  must,
  removeSamples,
  setupLink,
  startServer,
  stopServer,
  tool,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3987)
const BASE = `http://localhost:${PORT}`
const AGENT = 'Rakazo'
const BOB = { username: 'bob', displayName: '小布', password: 'verify-only-password-1' }
const ANN_KEY = 'verify-only-key-of-ann-0001'
const SHARED_KEY = 'verify-only-key-for-everyone-0002'
const BOB_KEY = 'verify-only-key-of-bob-0003'

const { step, open, shot, finish } = createScript({
  name: 'app-connections',
  // On purpose: a key that is refused.
  expected: /Failed to load resource: the server responded with a status of 422/,
  pictures: {
    'owner-asked': 'app-connections-owner',
    'owner-set-dark': 'app-connections-set-dark',
    'member-mobile': 'app-connections-member-mobile',
    'member-mobile-dark': 'app-connections-member-mobile-dark',
  },
})
const work = mkdtempSync(join(tmpdir(), 'aina-verify-app-connections-'))

const gitEnv = {
  PATH: process.env.PATH ?? '',
  HOME: work,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: AGENT,
  GIT_AUTHOR_EMAIL: 'agent@example.test',
  GIT_COMMITTER_NAME: AGENT,
  GIT_COMMITTER_EMAIL: 'agent@example.test',
}
const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((resolve, reject) => {
    const proc = spawn('git', args, { cwd, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    proc.stdout.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.stderr.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`git ${args[0]}: ${out}`))))
  })
const clone = join(work, 'clone')
async function push(files: Record<string, string>, message: string): Promise<string> {
  await git(clone, 'pull', '-q', '--rebase')
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(clone, path)), { recursive: true })
    writeFileSync(join(clone, path), body)
  }
  await git(clone, 'add', '-A')
  await git(clone, 'commit', '-qm', message)
  return git(clone, 'push', 'origin', 'main')
}

const main = `import { createRoot } from 'react-dom/client'
createRoot(document.body.appendChild(document.createElement('div'))).render(<h1>相簿</h1>)
`
const connections = {
  immich: { url: 'https://photos.example.com', key: 'each', header: 'x-api-key' },
  library: {
    url: 'https://library.example.com',
    key: 'project',
    header: 'authorization',
    prefix: 'Bearer ',
    write: true,
  },
  nas: { url: 'http://10.0.0.5:2283' },
}

const server = startServer(join(work, 'data'), PORT, {})

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  let projectId = ''
  let album = ''
  let folder = ''

  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const act = async <T>(name: string, input: object) =>
    call<T>(page, name, { projectId, basis: await basis(), ...input })

  const details = (p: Page) => p.locator('#node-details')
  const row = (p: Page, name: string) => details(p).locator(`[data-connection="${name}"]`)
  const toApp = (p: Page) => p.goto(`${BASE}/p/${projectId}/n/${album}`)
  const openConnections = async (p: Page) => {
    const button = p.getByRole('button', { name: '詳細資訊', exact: true })
    await button.waitFor()
    if (!(await details(p).isVisible())) await button.click()
    await details(p).getByRole('heading', { name: '連接', exact: true }).waitFor()
  }
  const clean = async (p: Page) => {
    // Waits out the column sliding in, too.
    const faded = await checkIconsOpaque(p)
    assert(faded.length === 0, faded.join(', '))
    await checkNoOverflow(p, '#node-details')
  }
  const hasNoKey = async (p: Page) => {
    const shown = await p.evaluate(
      () => document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((i) => i.value).join(' '),
    )
    for (const key of [ANN_KEY, SHARED_KEY, BOB_KEY]) assert(!shown.includes(key), 'a key is on the page')
  }

  await step(page, '小安建好 APP，AI 夥伴在 aina.json 寫它要連哪裡，推送後上線', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    album = (await act<{ id: string }>('tree.create_node', { parentId: null, kind: 'app', title: '相簿' })).id
    const agent = await call<{ id: string }>(page, 'agents.create', { name: AGENT })
    const issued = await call<{ token: string; mcpUrl: string }>(page, 'agents.issue_token', {
      agentId: agent.id,
      name: null,
      projects: [projectId],
      expiresAt: null,
    })
    const mcp = await connect(issued.mcpUrl, issued.token)
    const app = async () =>
      must(
        await tool<{ repo: string; folder: string; versions: { buildId: string }[] }>(mcp, 'get_app', {
          projectId,
          nodeId: album,
        }),
      )
    const { repo, ...rest } = await app()
    folder = rest.folder
    await git(work, 'clone', '-q', repo.replace('://', `://agent:${issued.token}@`), clone)
    const said = await push(
      { [`${folder}/aina.json`]: JSON.stringify({ connect: connections }), [`${folder}/src/main.tsx`]: main },
      '連到相簿',
    )
    assert(said.includes('建置成功'), said)
    await act('apps.publish', { nodeId: album, buildId: (await app()).versions[0]?.buildId })
  })

  await step(page, '擁有者打開 APP：上面一行說在等同意，按「看看」到「連接」，寫明網址、讀寫和誰的金鑰', async () => {
    await toApp(page)
    await page.getByText('這個 APP 要連到別的服務，等你同意').waitFor()
    await page.getByRole('button', { name: '看看', exact: true }).click()
    const immich = row(page, 'immich')
    await immich.getByText('https://photos.example.com').waitFor()
    await immich.getByText('只讀取', { exact: true }).waitFor()
    await immich.getByText('每個人用自己的金鑰').waitFor()
    await immich.getByText('它看不到金鑰，但看得到用金鑰讀到的內容').waitFor()
    await row(page, 'library').getByText('讀取和修改', { exact: true }).waitFor()
    await row(page, 'nas').getByText('管理員先在「設定」把它開放給「平台代發」').waitFor()
    assert((await details(page).locator('input[type="password"]').count()) === 0, 'no key before agreeing')
    await clean(page)
    await shot(page, 'owner-asked')
  })

  await step(page, '同意後貼金鑰：太短的被退回並說原因，存好後欄位收起，畫面上沒有金鑰', async () => {
    for (const name of ['immich', 'library', 'nas'])
      await details(page)
        .getByRole('button', { name: `同意：${name}`, exact: true })
        .click()
    await page.getByText('連接你的 immich，這個 APP 才看得到你的資料').waitFor()
    const immich = row(page, 'immich')
    await immich.getByLabel('你的 immich 金鑰').fill('有空白的 金鑰值一二三')
    await immich.getByRole('button', { name: '儲存金鑰' }).click()
    await immich.getByRole('alert').waitFor()
    await immich.getByLabel('你的 immich 金鑰').fill(ANN_KEY)
    await immich.getByLabel('你的 immich 金鑰').press('Enter')
    await immich.getByText('已貼上你的金鑰').waitFor()
    const library = row(page, 'library')
    await library.getByLabel('給大家用的 library 金鑰').fill(SHARED_KEY)
    await library.getByRole('button', { name: '儲存金鑰' }).click()
    await library.getByText('已放好給大家用的金鑰').waitFor()
    await page.getByText('連接你的 immich，這個 APP 才看得到你的資料').waitFor({ state: 'detached' })
    await hasNoKey(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await clean(page)
    await shot(page, 'owner-set-dark')
    await page.emulateMedia({ colorScheme: 'light' })
  })

  await step(page, '專案成員在手機上：只能貼自己的那一把，看得到別人放的已放好，不能同意或收回', async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: BOB.username, isAdmin: false })
    const bob = await open(browser, { mobile: true })
    await bob.page.goto(`${BASE}${invite.path}`)
    await bob.page.locator('input[name="displayName"]').fill(BOB.displayName)
    await bob.page.locator('input[name="password"]').fill(BOB.password)
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await call(page, 'members.add', { projectId, username: BOB.username, role: 'use' })
    const seen = await call<{ live: { buildId: string }; access: { exposes: { id: string }[] } }>(page, 'apps.get', {
      projectId,
      nodeId: album,
    })
    await call(page, 'apps.set_access', {
      projectId,
      nodeId: album,
      level: 'members',
      buildId: seen.live.buildId,
      shown: seen.access.exposes.map((e) => e.id),
    })
    await toApp(bob.page)
    await bob.page.getByText('連接你的 immich，這個 APP 才看得到你的資料').waitFor()
    await shot(bob.page, 'member-bar-mobile')
    await bob.page.getByRole('button', { name: '連接', exact: true }).click()
    const immich = row(bob.page, 'immich')
    await immich.getByLabel('你的 immich 金鑰').waitFor()
    await immich.getByText('它看不到金鑰，但看得到用金鑰讀到的內容').waitFor()
    await row(bob.page, 'library').getByText('已放好給大家用的金鑰').waitFor()
    assert((await details(bob.page).locator('input[type="password"]').count()) === 1, 'only his own')
    assert(
      (await details(bob.page)
        .getByRole('button', { name: /^(同意|收回同意)/ })
        .count()) === 0,
      'not his to agree',
    )
    await dismissToasts(bob.page)
    await immich.scrollIntoViewIfNeeded()
    await clean(bob.page)
    await shot(bob.page, 'member-mobile')
    await immich.getByLabel('你的 immich 金鑰').fill(BOB_KEY)
    await immich.getByRole('button', { name: '儲存金鑰' }).click()
    await immich.getByText('已貼上你的金鑰').waitFor()
    await hasNoKey(bob.page)
    await bob.page.emulateMedia({ colorScheme: 'dark' })
    await clean(bob.page)
    await shot(bob.page, 'member-mobile-dark')
  })

  await step(page, '新版改了網址：畫面列出新的和上線版用的，原本的金鑰要重貼', async () => {
    const moved = { ...connections, immich: { ...connections.immich, url: 'https://pictures.example.com' } }
    const said = await push({ [`${folder}/aina.json`]: JSON.stringify({ connect: moved }) }, '換網址')
    assert(said.includes('建置成功'), said)
    await toApp(page)
    await openConnections(page)
    const immich = row(page, 'immich')
    await immich.getByText('https://pictures.example.com').waitFor()
    await immich.getByText('上線版用的是 https://photos.example.com（只讀取），現在照常能連').waitFor()
    await immich.getByRole('button', { name: '同意：immich', exact: true }).click()
    await immich.getByText('連接的設定改過了，原本的金鑰不能用，請重新貼一次。').waitFor()
    await immich.getByText('上線版用的是 https://photos.example.com（只讀取），現在連不到').waitFor()
    await immich.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'owner-moved')
  })

  await step(page, '移除金鑰和收回同意', async () => {
    await details(page).getByRole('button', { name: '移除：immich', exact: true }).click()
    await details(page).getByRole('button', { name: '移除：immich', exact: true }).waitFor({ state: 'detached' })
    await details(page).getByRole('button', { name: '收回同意：library', exact: true }).click()
    await details(page).getByRole('button', { name: '同意：library', exact: true }).waitFor()
    await details(page).getByRole('button', { name: '移除：library', exact: true }).waitFor()
    await hasNoKey(page)
    for (const key of [ANN_KEY, SHARED_KEY, BOB_KEY]) assert(!server.log().includes(key), 'a key is in the log')
  })

  await browser.close()
} finally {
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

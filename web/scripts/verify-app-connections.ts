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
import { chromium, type Locator, type Page } from 'playwright'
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
    'owner-moved': 'app-connections-moved',
    'member-moved-mobile': 'app-connections-moved-mobile',
    'member-moved-mobile-dark': 'app-connections-moved-mobile-dark',
    'owner-live-uses': 'app-connections-live-uses',
    'owner-kept': 'app-connections-kept',
    'owner-kept-dark': 'app-connections-kept-dark',
    'member-mobile': 'app-connections-member-mobile',
    'member-mobile-dark': 'app-connections-member-mobile-dark',
    'publish-both': 'app-connections-publish',
    'publish-both-mobile-dark': 'app-connections-publish-mobile-dark',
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

/** What a button says of a connection: where it leads, and then what the agent called it. */
const at = (name: 'immich' | 'library', host = `${name === 'immich' ? 'photos' : name}.example.com`) =>
  `${host}（${name}）`

const server = startServer(join(work, 'data'), PORT, {})

try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const { page } = ann
  let projectId = ''
  let album = ''
  let folder = ''
  let mcp: Awaited<ReturnType<typeof connect>> | undefined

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
  const button = (p: Page, name: string) => details(p).getByRole('button', { name, exact: true })
  /** An address stands out from the name beside it. */
  const addressFirst = async (p: Page, name: string) => {
    const [address, called] = await Promise.all(
      [row(p, name).locator('strong').first(), row(p, name).getByText('AI 夥伴取的名稱')].map((l) =>
        l.evaluate((e) => ({
          weight: Number(getComputedStyle(e).fontWeight),
          size: Number.parseFloat(getComputedStyle(e).fontSize),
        })),
      ),
    )
    assert(address && called && address.weight > called.weight && address.size > called.size, 'the address stands out')
  }
  const goLive = async () => {
    const { versions } = await call<{ versions: { buildId: string }[] }>(page, 'apps.get', { projectId, nodeId: album })
    await act('apps.publish', { nodeId: album, buildId: versions[0]?.buildId })
  }
  let bob: Awaited<ReturnType<typeof open>> | undefined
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
      expiresAt: null,
    })
    const agentMcp = await connect(issued.mcpUrl, issued.token)
    const app = async () =>
      must(
        await tool<{ repo: string; folder: string; versions: { buildId: string }[] }>(agentMcp, 'get_app', {
          projectId,
          nodeId: album,
        }),
      )
    const { repo, ...rest } = await app()
    folder = rest.folder
    mcp = agentMcp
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
    await addressFirst(page, 'immich')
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
    for (const name of [at('immich'), at('library'), '10.0.0.5:2283（nas）'])
      await button(page, `同意：${name}`).click()
    await page.getByText('連接你的 photos.example.com，這個 APP 才看得到你的資料').waitFor()
    const immich = row(page, 'immich')
    await immich.getByLabel('你的 photos.example.com 金鑰').fill('有空白的 金鑰值一二三')
    await immich.getByRole('button', { name: '儲存金鑰' }).click()
    await immich.getByRole('alert').waitFor()
    await immich.getByLabel('你的 photos.example.com 金鑰').fill(ANN_KEY)
    await immich.getByLabel('你的 photos.example.com 金鑰').press('Enter')
    await immich.getByText('已貼上你的金鑰').waitFor()
    const library = row(page, 'library')
    await library.getByLabel('給大家用的 library.example.com 金鑰').fill(SHARED_KEY)
    await library.getByRole('button', { name: '儲存金鑰' }).click()
    await library.getByText('已放好給大家用的金鑰').waitFor()
    await page.getByText('連接你的 photos.example.com，這個 APP 才看得到你的資料').waitFor({ state: 'detached' })
    await hasNoKey(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await clean(page)
    await shot(page, 'owner-set-dark')
    await page.emulateMedia({ colorScheme: 'light' })
  })

  await step(page, '專案成員在手機上：只能貼自己的那一把，看得到別人放的已放好，不能同意或收回', async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: BOB.username, isAdmin: false })
    bob = await open(browser, { mobile: true })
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
    await bob.page.getByText('連接你的 photos.example.com，這個 APP 才看得到你的資料').waitFor()
    await shot(bob.page, 'member-bar-mobile')
    await bob.page.getByRole('button', { name: '連接', exact: true }).click()
    const immich = row(bob.page, 'immich')
    await immich.getByLabel('你的 photos.example.com 金鑰').waitFor()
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
    await immich.getByLabel('你的 photos.example.com 金鑰').fill(BOB_KEY)
    await immich.getByRole('button', { name: '儲存金鑰' }).click()
    await immich.getByText('已貼上你的金鑰').waitFor()
    await hasNoKey(bob.page)
    await bob.page.emulateMedia({ colorScheme: 'dark' })
    await clean(bob.page)
    await shot(bob.page, 'member-mobile-dark')
  })

  await step(page, 'AI 夥伴把網址換掉：擁有者同意前看得到原本和現在的網址，金鑰欄位旁邊也是', async () => {
    const moved = { ...connections, immich: { ...connections.immich, url: 'https://pictures.example.com' } }
    const said = await push({ [`${folder}/aina.json`]: JSON.stringify({ connect: moved }) }, '換網址')
    assert(said.includes('建置成功'), said)
    await toApp(page)
    await page.getByText('這個 APP 要改連別的網址，等你同意').waitFor()
    await openConnections(page)
    const immich = row(page, 'immich')
    const both = async (p: Page, before: string) => {
      const notice = row(p, 'immich').locator('.app-moved')
      const words = (await notice.innerText()).split(/\s+/).join(' ')
      assert(words.includes('原本是 https://photos.example.com 現在改成 https://pictures.example.com'), words)
      assert(words.includes(`確定 pictures.example.com 是你的服務再${before}`), words)
    }
    await immich.getByText('上線版用的是 https://photos.example.com（只讀取），現在照常能連').waitFor()
    await both(page, '同意')
    await immich.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'owner-moved')
    await button(page, `同意：${at('immich', 'pictures.example.com')}`).click()
    await immich.getByLabel('你的 pictures.example.com 金鑰').waitFor()
    await both(page, '貼')
    await immich.getByText('上線版用的是 https://photos.example.com（只讀取），現在連不到').waitFor()

    // 上線後，成員在手機上看到同一句。
    await goLive()
    if (!bob) throw new Error('小布 is not here')
    await toApp(bob.page)
    await bob.page.getByText('這個 APP 改連別的網址了，看過再決定要不要貼金鑰').waitFor()
    await bob.page.getByRole('button', { name: '看看', exact: true }).click()
    await row(bob.page, 'immich').getByLabel('你的 pictures.example.com 金鑰').waitFor()
    await both(bob.page, '貼')
    await row(bob.page, 'immich').scrollIntoViewIfNeeded()
    for (const [colorScheme, name] of [
      ['dark', 'member-moved-mobile-dark'],
      ['light', 'member-moved-mobile'],
    ] as const) {
      await bob.page.emulateMedia({ colorScheme })
      await clean(bob.page)
      await shot(bob.page, name)
    }
  })

  await step(page, '收回同意後金鑰還移除得了', async () => {
    await button(page, `收回同意：${at('library')}`).click()
    await button(page, `同意：${at('library')}`).waitFor()
    await button(page, `移除：${at('library')}`).waitFor()
    await button(page, `同意：${at('library')}`).click()
    await button(page, `收回同意：${at('library')}`).waitFor()
  })

  await step(page, '還沒上線的新版：上線版還在用的金鑰有註明，不用重貼的成員不會被叫去貼', async () => {
    if (!bob) throw new Error('小布 is not here')
    const { page: his } = bob
    const same = { url: 'https://library.example.com', header: 'authorization', prefix: 'Bearer ', write: true }
    const each = { ...connections, library: { ...same, key: 'each' } }
    const first = await push({ [`${folder}/aina.json`]: JSON.stringify({ connect: each }) }, '各用各的')
    assert(first.includes('建置成功'), first)
    await toApp(page)
    await openConnections(page)
    const kept = details(page).locator('[data-kept="shared library"]')
    await kept.getByText('上線版還在用').waitFor()
    await kept.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'owner-live-uses')

    // immich is back where his key is for, and the key of library is not his.
    const notice = async (name: string, was: string, now: string) => {
      const row_ = row(his, name)
      await row_.getByText('等專案擁有者同意').waitFor()
      const words = (await row_.locator('.app-moved').innerText()).split(/\s+/).join(' ')
      assert(words === `原本是 https://${was} 現在改成 https://${now}`, words)
    }
    const elsewhere = { ...connections, library: { ...connections.library, url: 'https://books.example.com' } }
    const said = await push({ [`${folder}/aina.json`]: JSON.stringify({ connect: elsewhere }) }, '書庫換網址')
    assert(said.includes('建置成功'), said)
    await goLive()
    await toApp(bob.page)
    await openConnections(bob.page)
    await notice('immich', 'pictures.example.com', 'photos.example.com')
    await notice('library', 'library.example.com', 'books.example.com')
    await row(bob.page, 'library').scrollIntoViewIfNeeded()
    await clean(bob.page)
    await shot(bob.page, 'member-waiting-mobile')
  })

  await step(page, '新版不再連任何地方，APP 也不開放了：各自還看得到留著的金鑰和同意，移除得了', async () => {
    const said = await push({ [`${folder}/aina.json`]: '{}' }, '不連了')
    assert(said.includes('建置成功'), said)
    await goLive()
    const app = await call<{ live: { buildId: string } }>(page, 'apps.get', { projectId, nodeId: album })
    await call(page, 'apps.set_access', {
      ...{ projectId, nodeId: album, level: 'private', buildId: app.live.buildId, shown: [] },
    })
    await toApp(page)
    await openConnections(page)
    await details(page).getByText('還留著的', { exact: true }).waitFor()
    assert((await details(page).locator('[data-kept]').count()) === 5, 'two keys and three consents')
    await details(page).locator('.app-kept').scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'owner-kept')
    await page.emulateMedia({ colorScheme: 'dark' })
    await clean(page)
    await shot(page, 'owner-kept-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    for (const name of [
      `移除：你的金鑰 ${at('immich')}`,
      `移除：你放給大家用的金鑰 ${at('library')}`,
      `收回同意：你同意過的連接 ${at('immich', 'pictures.example.com')}`,
      `收回同意：你同意過的連接 ${at('library')}`,
      '收回同意：你同意過的連接 10.0.0.5:2283（nas）',
    ]) {
      await button(page, name).click()
      await button(page, name).waitFor({ state: 'detached' })
    }
    await details(page).getByRole('heading', { name: '連接', exact: true }).waitFor({ state: 'detached' })

    if (!bob) throw new Error('小布 is not here')
    await toApp(bob.page)
    await openConnections(bob.page)
    await clean(bob.page)
    await shot(bob.page, 'member-kept-mobile')
    await button(bob.page, `移除：你的金鑰 ${at('immich')}`).click()
    await details(bob.page).getByRole('heading', { name: '連接', exact: true }).waitFor({ state: 'detached' })
    for (const p of [page, bob.page]) await hasNoKey(p)
    for (const key of [ANN_KEY, SHARED_KEY, BOB_KEY]) assert(!server.log().includes(key), 'a key is in the log')
  })

  await step(page, '畫面連外部網站、後端連服務的版本：從上線連結打開，一個對話框列出兩種，一次同意並上線', async () => {
    if (!mcp) throw new Error('no agent')
    type Seen = {
      live: { buildId: string } | null
      sites: { agreed: string[] }
      versions: { buildId: string; number: number; connects: { name: string; agreed: boolean }[] }[]
    }
    const seen = () => call<Seen>(page, 'apps.get', { projectId, nodeId: album })
    const asks = async (connect: object) => {
      const before = (await seen()).versions[0]?.buildId
      const files = { [`${folder}/aina.json`]: JSON.stringify({ connect, sites: ['tiles.example.com'] }) }
      const said = await push(files, '連相簿和地圖')
      assert(said.includes('建置成功'), said)
      assert((await seen()).versions[0]?.buildId !== before, 'a new version')
    }
    const { immich } = connections
    await asks({ immich })
    const { url } = must(
      await tool<{ url: string }>(mcp, 'request_app_publish', {
        ...{ projectId, nodeId: album, note: '看得到相簿和地圖', reason: '做好了' },
      }),
    )
    await page.goto(url)
    const strip = page.locator('.app-stage').getByRole('button', { name: /^把第 \d+ 版上線$/ })
    await strip.waitFor()
    // Opening the link starts nothing: neither the preview nor its server side.
    const frames = await page.locator('.app-frame iframe').evaluateAll((all) => all.map((f) => f.getAttribute('src')))
    assert(
      frames.every((src) => !src?.includes('preview')),
      String(frames),
    )
    const column = page.getByRole('button', { name: '詳細資訊', exact: true })
    if (await details(page).isVisible()) await column.click()
    await details(page).waitFor({ state: 'hidden' })
    // The question is asked once, when it is put live.
    assert(!(await page.getByText('這個 APP 要連到別的服務，等你同意').isVisible()), 'no second line asks for the same')
    await strip.click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByText('它要連到這些外部網站').waitFor()
    await dialog.getByText('tiles.example.com', { exact: true }).waitFor()
    await dialog.getByText('它的後端要連到這些服務').waitFor()
    const asked = dialog.locator('[data-connection="immich"]')
    await asked.getByText('photos.example.com', { exact: true }).waitFor()
    await asked.getByText('這個 APP 會用你的金鑰讀取 photos.example.com').waitFor()
    assert((await dialog.getByText('還沒同意', { exact: true }).count()) === 2, 'both are marked')
    assert((await page.getByRole('alertdialog').count()) === 1, 'one dialog')
    await dialog.getByRole('button', { name: '上線，先不連' }).waitFor()
    await checkNoOverflow(page, '[role="alertdialog"]')
    await shot(page, 'publish-both')
    // On a phone it is a sheet.
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await strip.click()
    await asked.scrollIntoViewIfNeeded()
    await checkNoOverflow(page, '[role="alertdialog"]')
    await shot(page, 'publish-both-mobile-dark')
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1360, height: 860 })
    await strip.click()
    await dialog.getByRole('button', { name: '同意並上線' }).click()
    await dialog.waitFor({ state: 'detached' })
    const first = await seen()
    const [version] = first.versions
    assert(version && first.live?.buildId === version.buildId, 'it is live')
    assert(first.sites.agreed.includes('tiles.example.com') && version.connects[0]?.agreed, 'both are agreed to')
    // What is left is their own key.
    await page.getByText('連接你的 photos.example.com，這個 APP 才看得到你的資料').waitFor()

    // Another address asks again, beside the one it was. The site was agreed to and is not marked.
    await asks({ immich: { ...immich, url: 'https://pictures.example.com' } })
    await toApp(page)
    await openConnections(page)
    await details(page)
      .getByRole('button', { name: `把第 ${version.number + 1} 版上線`, exact: true })
      .click()
    await dialog.getByText('還沒同意', { exact: true }).waitFor()
    assert((await dialog.getByText('還沒同意', { exact: true }).count()) === 1, 'only the address that is new')
    const words = (await asked.locator('.app-moved').innerText()).split(/\s+/).join(' ')
    assert(words.includes('原本是 https://photos.example.com 現在改成 https://pictures.example.com'), words)
    await shot(page, 'publish-moved')
    await dialog.getByRole('button', { name: '同意並上線' }).click()
    await dialog.waitFor({ state: 'detached' })
    // Going back is one press only while what that version asks for is still agreed to.
    await details(page)
      .getByRole('button', { name: `回到第 ${version.number} 版`, exact: true })
      .click()
    await dialog.getByRole('button', { name: '同意並上線' }).click()
    await dialog.waitFor({ state: 'detached' })
    const back = await seen()
    assert(back.live?.buildId === version.buildId, 'the earlier version is live again')
    assert(back.versions.find((v) => v.buildId === version.buildId)?.connects[0]?.agreed, 'and connects again')

    // Whom it is open to and what it may reach stand among the edits of the project, and of the app itself.
    const history = page.getByRole('dialog', { name: /修改紀錄/ })
    const line = (words: string | RegExp) => history.locator('.change').filter({ hasText: words }).first()
    const told = [
      '同意「相簿」連到 tiles.example.com',
      '同意「相簿」的後端連到 photos.example.com（immich）',
      /收回「相簿」的後端連到 \S+（immich） 的同意/,
      '把「相簿」開放給專案成員',
    ]
    const openHistory = async (menu: Locator) => {
      await menu.getByRole('button', { name: /的動作$/ }).click()
      await page.getByRole('menuitem', { name: '修改紀錄' }).click()
      for (const words of told) {
        await line(words).waitFor()
        assert(!(await line(words).getByRole('button').count()), `nothing to press at ${words}`)
      }
    }
    await openHistory(details(page))
    await history.getByRole('button', { name: '關閉' }).click()
    await history.waitFor({ state: 'detached' })
    await page.goto(`${BASE}/p/${projectId}`)
    await openHistory(page.locator('.titlebar'))
    assert(await history.getByRole('button', { name: /^撤銷/ }).count(), 'edits are still undoable')
    await line(told[1] ?? '').scrollIntoViewIfNeeded()
    await checkNoOverflow(page, '[role="dialog"]')
    await shot(page, 'history')
  })

  await browser.close()
} finally {
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

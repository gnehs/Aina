/**
 * What an app's server side connects to, in headless Chromium, against a real server, with a real `git push`.
 * The agent declares what the app calls, 小安 as its owner publishes it, pastes keys, says whether the app
 * may change things with one and closes an address, 小布 as a member pastes his own on a phone. 小安 publishes
 * each version herself here: what goes live by itself is verify-next-steps.ts's. No app has a server side
 * here, so nothing is called: src/actions/app-connections.test.ts is where calls are tried.
 * Then connections that sign in: 小安 adds items where they are asked for, is told which fields one lacks, and
 * 小布 sees no account of hers. Last, the cards on the project's own page: what the agent suggested, what Aina
 * itself would pick, one that lacks the site, and one press that binds. Six tracks at the same time, each with a
 * server and an album of its own.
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
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Locator, Page } from 'playwright'
import { ainaJson } from '../../server/src/testing/aina-json'
import {
  assert,
  call,
  checkIconsOpaque,
  checkNoOverflow,
  connect,
  createScript,
  dismissToasts,
  fromVersion,
  must,
  openDetails,
  readAgain,
  removeSamples,
  signUp,
  startWorkspace,
  tool,
  toPage,
  type Viewer,
} from './harness'
import { closeSettings, itemDialog, settingsDialog } from './settings'

const PORT = Number(process.env.VERIFY_PORT ?? 3987)
const AGENT = 'Rakazo'
const BOB = { username: 'bob', displayName: '小布', password: 'verify-only-password-1' }
const ANN_KEY = 'verify-only-key-of-ann-0001'
const SHARED_KEY = 'verify-only-key-for-everyone-0002'
const BOB_KEY = 'verify-only-key-of-bob-0003'
const PASSWORD = 'verify-only-login-password-4'
const ANN_ACCOUNT = 'invoice-ann@example.com'

const { track, open, shot, finish } = createScript({
  name: 'app-connections',
  // On purpose: a key that is refused.
  expected: /Failed to load resource: the server responded with a status of 422/,
  pictures: {
    'owner-asked': 'app-connections-owner',
    'key-may': 'app-connections-key',
    'key-may-mobile-dark': 'app-connections-key-mobile-dark',
    'owner-set-dark': 'app-connections-set-dark',
    'owner-moved': 'app-connections-moved',
    'member-moved-mobile': 'app-connections-moved-mobile',
    'member-moved-mobile-dark': 'app-connections-moved-mobile-dark',
    'owner-closed': 'app-connections-closed',
    'owner-live-uses': 'app-connections-live-uses',
    'owner-kept': 'app-connections-kept',
    'owner-kept-dark': 'app-connections-kept-dark',
    'member-mobile': 'app-connections-member-mobile',
    'member-mobile-dark': 'app-connections-member-mobile-dark',
    'login-add': 'app-connections-login',
    'login-add-dark': 'app-connections-login-dark',
    'login-set-mobile': 'app-connections-login-mobile',
    'login-choose': 'app-connections-login-choose',
    'home-cards': 'app-connections-home',
    'home-cards-mobile-dark': 'app-connections-home-mobile-dark',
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

/** One of them at another address. */
const moved = { ...connections, immich: { ...connections.immich, url: 'https://pictures.example.com' } }

/** What a button says of a connection: where it leads, and then what the agent called it. */
const at = (name: 'immich' | 'library', host = `${name === 'immich' ? 'photos' : name}.example.com`) =>
  `${host}（${name}）`

const details = (p: Page) => p.locator('#node-details')
const row = (p: Page, name: string) => details(p).locator(`[data-connection="${name}"]`)
const item = (p: Page, address: string) => details(p).locator(`[data-address="${address}"]`)
const toggle = (p: Page, host: string) => details(p).getByRole('switch', { name: host, exact: true })
/** Fills the form that adds an item in place: its site and the fields the app asks for are there already. */
const fill = async (at: Locator, name: string, username: string) => {
  await at.getByLabel('名稱', { exact: true }).fill(name)
  await at.getByLabel('「帳號」的內容', { exact: true }).fill(username)
  await at.getByLabel('「密碼」的內容', { exact: true }).fill(PASSWORD)
}
const hasNoKey = async (p: Page) => {
  const shown = await p.evaluate(
    () => document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((i) => i.value).join(' '),
  )
  for (const key of [ANN_KEY, SHARED_KEY, BOB_KEY, PASSWORD]) {
    assert(!shown.includes(key), 'a key or a password is on the page')
  }
}

/** An album of 小安's that connects to these, live, on a server of its own. */
async function begin(nth: number, name: string, uses: object = connections) {
  const step = track()
  const { base, setup, browser, log } = await startWorkspace(PORT + nth)
  const ann = await open(browser)
  const { page } = ann
  let projectId = ''
  let album = ''
  let folder = ''
  let mcp: Client | undefined
  const clone = join(work, `clone-${nth}`)
  /** Puts these into the app, and says what the push said. */
  const push = async (files: Record<string, string>, message: string): Promise<string> => {
    await git(clone, 'pull', '-q', '--rebase')
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(clone, path)), { recursive: true })
      writeFileSync(join(clone, path), body)
    }
    await git(clone, 'add', '-A')
    await git(clone, 'commit', '-qm', message)
    return git(clone, 'push', 'origin', 'main')
  }

  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const act = async <T>(name: string, input: object) =>
    call<T>(page, name, { projectId, basis: await basis(), ...input })

  const toApp = (p: Page) => p.goto(`${base}/p/${projectId}/n/${album}`)
  const openConnections = async (p: Page) => {
    await openDetails(p)
    await toPage(details(p), 'reach')
  }
  /** Nothing is connected to any more: the page is gone, and so is its row on the first one. */
  const noConnections = async (p: Page) => {
    await details(p).locator('.panel-head:not([data-page])').waitFor()
    await details(p).locator('[data-row="reach"]').waitFor({ state: 'detached' })
  }
  const button = (p: Page, name: string) => details(p).getByRole('button', { name, exact: true })
  /** An address stands out from the name under it. */
  const addressFirst = async (p: Page) => {
    const of = item(p, 'https://photos.example.com')
    const [address, called] = await Promise.all(
      [of.locator('strong').first(), of.getByText('可以連 · 只讀取')].map((l) =>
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
  const clean = async (p: Page) => {
    // Waits out the column sliding in, too.
    const faded = await checkIconsOpaque(p)
    assert(faded.length === 0, faded.join(', '))
    await checkNoOverflow(p, '#node-details')
  }
  /** 小布, who is a member, on his phone. */
  const joins = async () => {
    const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: BOB.username, isAdmin: false })
    const bob = await open(browser, { mobile: true })
    await bob.page.goto(`${base}${invite.path}`)
    await bob.page.locator('input[name="displayName"]').fill(BOB.displayName)
    await bob.page.locator('input[name="password"]').fill(BOB.password)
    await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(bob.page)
    await call(page, 'members.add', { projectId, username: BOB.username, role: 'use' })
    return bob
  }
  /** Lets the members open what is live. */
  const openToMembers = async () => {
    const app = await call<{ live: { buildId: string }; access: { exposes: { id: string }[] } }>(page, 'apps.get', {
      projectId,
      nodeId: album,
    })
    await call(page, 'apps.set_access', {
      ...{ projectId, nodeId: album, level: 'members', buildId: app.live.buildId },
      shown: app.access.exposes.map((e) => e.id),
    })
  }
  /** What a connection is, as the page was told, for giving it something without the page. */
  const detailOf = async (name: string) => {
    const { connections: all } = await call<{ connections: { name: string; detail: string }[] }>(
      page,
      'apps.connections',
      { projectId, nodeId: album },
    )
    const found = all.find((c) => c.name === name)
    assert(found, `no connection ${name}`)
    return { projectId, nodeId: album, name, detail: found.detail }
  }

  /** Both keys pasted by 小安, and 小布 a member who may open the album. */
  const keysAndBob = async () => {
    await call(page, 'apps.set_connection_key', { ...(await detailOf('immich')), value: ANN_KEY, write: false })
    await call(page, 'apps.set_connection_key', { ...(await detailOf('library')), value: SHARED_KEY, write: true })
    const bob = await joins()
    await openToMembers()
    return bob
  }

  await step(page, name, async () => {
    await signUp(page, setup)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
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
      { [`${folder}/aina.json`]: ainaJson({ connect: uses }), [`${folder}/src/main.tsx`]: main },
      '連到相簿',
    )
    assert(said.includes('建置成功'), said)
    await act('apps.publish', { nodeId: album, buildId: (await app()).versions[0]?.buildId })
  })
  const agent = () => {
    assert(mcp, 'no agent')
    return mcp
  }
  return {
    ...{ step, base, browser, log, ann, page, projectId, album, folder, agent, push, act },
    ...{
      toApp,
      openConnections,
      noConnections,
      button,
      addressFirst,
      goLive,
      clean,
      joins,
      openToMembers,
      keysAndBob,
      detailOf,
    },
  }
}

/** What the owner is asked for, her keys, and an address she closes. */
async function pasting() {
  const { step, browser, log, ann, page, toApp, openConnections, button, addressFirst, clean } = await begin(
    0,
    '小安建好 APP，AI 夥伴在 aina.json 寫它要連哪裡，推送後上線',
  )

  await step(page, '上線就打開它宣告的網址；上面一行請人貼金鑰，按「連接」看到網址、讀寫和誰的金鑰', async () => {
    await toApp(page)
    await page.getByText('連接你的 photos.example.com，這個 APP 才看得到你的資料').waitFor()
    await page.getByRole('button', { name: '連接', exact: true }).click()
    const immich = row(page, 'immich')
    for (const host of ['photos.example.com', 'library.example.com']) {
      assert(await toggle(page, host).isChecked(), `${host} is not open`)
    }
    await addressFirst(page)
    await item(page, 'https://photos.example.com').getByText('可以連 · 只讀取', { exact: true }).waitFor()
    // One service at an address needs no name of its own.
    assert((await immich.getByText('AI 夥伴取的名稱').count()) === 0, 'named though alone')
    await immich.getByText('每個人用自己的金鑰').waitFor()
    await immich.getByText('它看不到金鑰，但看得到用金鑰讀到的內容').waitFor()
    assert((await immich.getByRole('radio').count()) === 0, 'a choice for what only reads')
    const library = row(page, 'library')
    await item(page, 'https://library.example.com').getByText('可以連 · 讀取和修改', { exact: true }).waitFor()
    assert(await library.getByRole('radio', { name: '只能讀取' }).isChecked(), 'not the safe one by default')
    await library.getByText('送出去的收不回來').waitFor()
    await row(page, 'nas').getByText('管理員先在「設定」把它開放給「平台代發」').waitFor()
    await clean(page)
    await shot(page, 'owner-asked')
    await library.scrollIntoViewIfNeeded()
    await shot(page, 'key-may')
    const state = await ann.context.storageState()
    const looks = (
      [
        ['key-may-dark', { dark: true, mobile: false }],
        ['key-may-mobile-light', { dark: false, mobile: true }],
        ['key-may-mobile-dark', { dark: true, mobile: true }],
      ] as const
    ).map(async ([name, look]) => {
      const other = await open(browser, { ...look, state })
      await toApp(other.page)
      await openConnections(other.page)
      await dismissToasts(other.page)
      await row(other.page, 'library').getByRole('button', { name: '儲存金鑰' }).scrollIntoViewIfNeeded()
      await clean(other.page)
      await shot(other.page, name)
      await other.context.close()
    })
    await Promise.all(looks)
  })

  await step(page, '第一頁的「連線」寫著要做的事；打到一半的金鑰，重新讀取不會清掉', async () => {
    await toPage(details(page), 'first')
    await details(page).locator('[data-row="reach"]').getByText('要貼金鑰').waitFor()
    await dismissToasts(page)
    await shot(page, 'first-needs')
    await toPage(details(page), 'reach')
    const field = row(page, 'immich').getByLabel('你的 photos.example.com 金鑰')
    await field.fill('打到一半')
    for (let i = 0; i < 2; i++) await readAgain(page, 'apps.connections')
    assert((await field.inputValue()) === '打到一半', 'what was being typed is gone')
    await details(page).locator('.panel-head[data-page="reach"]').waitFor()
  })

  await step(page, '貼金鑰：太短的被退回並說原因，存好後欄位收起，畫面上沒有金鑰', async () => {
    const immich = row(page, 'immich')
    await immich.getByLabel('你的 photos.example.com 金鑰').fill('有空白的 金鑰值一二三')
    await immich.getByRole('button', { name: '儲存金鑰' }).click()
    await immich.getByRole('alert').waitFor()
    await immich.getByLabel('你的 photos.example.com 金鑰').fill(ANN_KEY)
    await immich.getByLabel('你的 photos.example.com 金鑰').press('Enter')
    await immich.getByText('已貼上你的金鑰').waitFor()
    const library = row(page, 'library')
    await library.getByLabel('給大家用的 library.example.com 金鑰').fill(SHARED_KEY)
    await library.getByRole('radio', { name: '也能修改' }).check()
    await library.getByRole('button', { name: '儲存金鑰' }).click()
    await library.getByText('已放好給大家用的金鑰（也能修改）').waitFor()
    await page.getByText('連接你的 photos.example.com，這個 APP 才看得到你的資料').waitFor({ state: 'detached' })
    await readAgain(page, 'apps.connections')
    await details(page).locator('.panel-head[data-page="reach"]').waitFor()
    await hasNoKey(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await clean(page)
    await shot(page, 'owner-set-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    for (const key of [ANN_KEY, SHARED_KEY]) assert(!log().includes(key), 'a key is in the log')
  })

  await step(page, '擁有者關掉一個網址：先說後果，金鑰還移除得了，再打開就能用', async () => {
    await toApp(page)
    await openConnections(page)
    await toggle(page, 'library.example.com').click()
    const asked = page.getByRole('alertdialog', { name: '不讓 APP 連到 library.example.com？' })
    await asked.getByText('也不會再打開').waitFor()
    await asked.getByRole('button', { name: '不讓它連' }).click()
    const closed = item(page, 'https://library.example.com')
    await closed.getByText('已關掉，之後的新版也不會打開').waitFor()
    await button(page, `移除：${at('library')}`).waitFor()
    await closed.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'owner-closed')
    await toggle(page, 'library.example.com').click()
    await closed.getByText('可以連 · 讀取和修改', { exact: true }).waitFor()
  })
}

/** A member with a key of his own, and what both are asked for once the app connects elsewhere. */
async function changing() {
  const { step, base, log, page, projectId, folder, push, toApp, goLive, clean, keysAndBob } = await begin(
    1,
    '小安建好 APP，AI 夥伴在 aina.json 寫它要連哪裡，推送後上線（成員）',
  )

  let bob!: Viewer
  await step(page, '兩把金鑰都貼好了，小布加入，APP 開放給成員', async () => {
    bob = await keysAndBob()
  })

  await step(page, '專案成員在手機上：只能貼自己的那一把，看得到別人放的已放好，沒有開關', async () => {
    // On the project's page too, and only what is his own to give.
    await bob.page.goto(`${base}/p/${projectId}`)
    const asked = bob.page.locator('.asks .ask')
    await asked.filter({ hasText: '「相簿」要連接 photos.example.com' }).waitFor()
    assert((await asked.count()) === 1, 'asked for what is not his to give')
    await checkNoOverflow(bob.page, '.asks')
    await dismissToasts(bob.page)
    await shot(bob.page, 'home-member-key-mobile')
    await asked.getByRole('button', { name: /^連接/ }).click()
    await row(bob.page, 'immich').getByLabel('你的 photos.example.com 金鑰').waitFor()
    await toApp(bob.page)
    await bob.page.getByText('連接你的 photos.example.com，這個 APP 才看得到你的資料').waitFor()
    await shot(bob.page, 'member-bar-mobile')
    await bob.page.getByRole('button', { name: '連接', exact: true }).click()
    const immich = row(bob.page, 'immich')
    await immich.getByLabel('你的 photos.example.com 金鑰').waitFor()
    await immich.getByText('它看不到金鑰，但看得到用金鑰讀到的內容').waitFor()
    await row(bob.page, 'library').getByText('已放好給大家用的金鑰').waitFor()
    assert((await details(bob.page).locator('input[type="password"]').count()) === 1, 'only his own')
    assert((await details(bob.page).getByRole('switch').count()) === 0, 'not his to open or close')
    await dismissToasts(bob.page)
    await immich.scrollIntoViewIfNeeded()
    await clean(bob.page)
    await shot(bob.page, 'member-mobile')
    await immich.getByLabel('你的 photos.example.com 金鑰').fill(BOB_KEY)
    await immich.getByRole('button', { name: '儲存金鑰' }).click()
    await immich.getByText('已貼上你的金鑰').waitFor()
    await hasNoKey(bob.page)
    assert(!log().includes(BOB_KEY), 'a key is in the log')
    await bob.page.emulateMedia({ colorScheme: 'dark' })
    await clean(bob.page)
    await shot(bob.page, 'member-mobile-dark')
  })

  await step(page, 'AI 夥伴把網址換掉：原本的金鑰不能用，金鑰欄位旁邊寫出原本和現在的網址', async () => {
    const said = await push({ [`${folder}/aina.json`]: ainaJson({ connect: moved }) }, '換網址')
    assert(said.includes('建置成功'), said)
    await toApp(page)
    await page.getByText('這個 APP 的連接改過了，要重貼金鑰').waitFor()
    await page.getByRole('button', { name: '看看', exact: true }).click()
    const immich = row(page, 'immich')
    const both = async (p: Page) => {
      const words = (await row(p, 'immich').locator('.app-moved').innerText()).split(/\s+/).join(' ')
      assert(words.includes('原本的金鑰是貼給 photos.example.com 現在改成 pictures.example.com'), words)
      assert(words.includes('這個連接改過了，要重貼。'), words)
      assert(words.includes('確定 pictures.example.com 是你的服務再貼'), words)
    }
    await item(page, 'https://pictures.example.com').getByText('上線後會連').waitFor()
    await immich.getByText('上線版用的是 photos.example.com（只讀取），現在照常能連').waitFor()
    await both(page)
    await immich.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'owner-moved')

    // 上線後，成員在手機上看到同一句。
    await goLive()
    await toApp(bob.page)
    await bob.page.getByText('這個 APP 的連接改過了，要重貼金鑰').waitFor()
    await bob.page.getByRole('button', { name: '看看', exact: true }).click()
    await row(bob.page, 'immich').getByLabel('你的 pictures.example.com 金鑰').waitFor()
    await both(bob.page)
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
}

/** Keys that are kept: what is live still uses them, or nothing does any more. */
async function keeping() {
  const w = await begin(5, '小安建好 APP，AI 夥伴在 aina.json 寫它要連哪裡，推送後上線（留著的金鑰）')
  const { step, log, page, projectId, album, folder, push, toApp, openConnections, noConnections, button } = w
  const { goLive, clean, keysAndBob, detailOf } = w

  let bob!: Viewer
  await step(page, '三把金鑰都貼好了，其中一個連接換到別的網址', async () => {
    bob = await keysAndBob()
    await call(bob.page, 'apps.set_connection_key', { ...(await detailOf('immich')), value: BOB_KEY, write: false })
    const said = await push({ [`${folder}/aina.json`]: ainaJson({ connect: moved }) }, '換網址')
    assert(said.includes('建置成功'), said)
    await goLive()
  })

  await step(page, '還沒上線的新版：上線版還在用的金鑰有註明，沒有要重貼的成員不會被叫去貼', async () => {
    const same = { url: 'https://library.example.com', header: 'authorization', prefix: 'Bearer ', write: true }
    const each = { ...connections, library: { ...same, key: 'each' } }
    const first = await push({ [`${folder}/aina.json`]: ainaJson({ connect: each }) }, '各用各的')
    assert(first.includes('建置成功'), first)
    await toApp(page)
    await openConnections(page)
    const kept = details(page).locator('[data-kept="shared library"]')
    await kept.getByText('上線版還在用').waitFor()
    await kept.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'owner-live-uses')

    // immich is back where his key is for, and the key of library is not his to paste.
    const elsewhere = { ...connections, library: { ...connections.library, url: 'https://books.example.com' } }
    const said = await push({ [`${folder}/aina.json`]: ainaJson({ connect: elsewhere }) }, '書庫換網址')
    assert(said.includes('建置成功'), said)
    await goLive()
    await toApp(bob.page)
    await openConnections(bob.page)
    await row(bob.page, 'immich').getByText('已貼上你的金鑰').waitFor()
    await row(bob.page, 'library').getByText('擁有者還沒放金鑰').waitFor()
    assert((await bob.page.getByText('要重貼金鑰').count()) === 0, 'told to paste what is not his')
  })

  await step(page, '新版不再連任何地方，APP 也不開放了：各自還看得到留著的金鑰，移除得了', async () => {
    const said = await push({ [`${folder}/aina.json`]: ainaJson() }, '不連了')
    assert(said.includes('建置成功'), said)
    await goLive()
    const app = await call<{ live: { buildId: string } }>(page, 'apps.get', { projectId, nodeId: album })
    await call(page, 'apps.set_access', {
      ...{ projectId, nodeId: album, level: 'private', buildId: app.live.buildId, shown: [] },
    })
    await toApp(page)
    await openConnections(page)
    await details(page).getByRole('heading', { name: '還留著的金鑰', exact: true }).waitFor()
    assert((await details(page).locator('[data-kept]').count()) === 2, 'her own key and the shared one')
    await details(page).locator('.app-kept').scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'owner-kept')
    await page.emulateMedia({ colorScheme: 'dark' })
    await clean(page)
    await shot(page, 'owner-kept-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    for (const name of [`移除：你的金鑰 ${at('immich')}`, `移除：你放給大家用的金鑰 ${at('library')}`]) {
      await button(page, name).click()
      await button(page, name).waitFor({ state: 'detached' })
    }
    await noConnections(page)

    await toApp(bob.page)
    await openConnections(bob.page)
    await clean(bob.page)
    await shot(bob.page, 'member-kept-mobile')
    await button(bob.page, `移除：你的金鑰 ${at('immich')}`).click()
    await noConnections(bob.page)
    for (const p of [page, bob.page]) await hasNoKey(p)
    for (const key of [ANN_KEY, SHARED_KEY, BOB_KEY]) assert(!log().includes(key), 'a key is in the log')
  })
}

/** A version that goes to new places, and what the edits of the project say of it all. */
async function publishing() {
  const { step, base, page, projectId, album, folder, agent, push, toApp, goLive, openToMembers } = await begin(
    2,
    '小安建好 APP，AI 夥伴在 aina.json 寫它要連哪裡，推送後上線（上線）',
  )

  await step(page, '一個網址關掉又打開，APP 開放給成員又收回，不再連任何地方', async () => {
    for (const open of [false, true]) {
      await call(page, 'apps.set_reach', { projectId, nodeId: album, address: 'https://library.example.com', open })
    }
    await openToMembers()
    const said = await push({ [`${folder}/aina.json`]: ainaJson() }, '不連了')
    assert(said.includes('建置成功'), said)
    await goLive()
    const app = await call<{ live: { buildId: string } }>(page, 'apps.get', { projectId, nodeId: album })
    await call(page, 'apps.set_access', {
      ...{ projectId, nodeId: album, level: 'private', buildId: app.live.buildId, shown: [] },
    })
  })

  await step(page, '畫面連外部網站、後端連服務的版本：從上線連結打開，一個清單列出新打開的網址', async () => {
    type Seen = {
      live: { buildId: string } | null
      reach: { open: string[] }
      versions: { buildId: string; number: number }[]
    }
    const seen = () => call<Seen>(page, 'apps.get', { projectId, nodeId: album })
    const asks = async (url: string) => {
      const before = (await seen()).versions[0]?.buildId
      const connect = { immich: { ...connections.immich, url } }
      const files = { [`${folder}/aina.json`]: ainaJson({ connect, sites: ['tiles.example.com'] }) }
      const said = await push(files, '連相簿和地圖')
      assert(said.includes('建置成功'), said)
      assert((await seen()).versions[0]?.buildId !== before, 'a new version')
    }
    await asks('https://albums.example.com')
    const { url } = must(
      await tool<{ url: string }>(agent(), 'publish_app', {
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
    await strip.click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByText('上線後新增連到').waitFor()
    await dialog.getByText('tiles.example.com', { exact: true }).waitFor()
    await dialog.getByText('albums.example.com', { exact: true }).waitFor()
    await dialog.getByText('後端服務 immich，只讀取').waitFor()
    await checkNoOverflow(page, '[role="alertdialog"]')
    await shot(page, 'publish-both')
    // On a phone it is a sheet.
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await strip.click()
    await dialog.getByText('albums.example.com', { exact: true }).scrollIntoViewIfNeeded()
    await checkNoOverflow(page, '[role="alertdialog"]')
    await shot(page, 'publish-both-mobile-dark')
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1360, height: 860 })
    await strip.click()
    await dialog.getByRole('button', { name: '上線', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    const first = await seen()
    const [version] = first.versions
    assert(version && first.live?.buildId === version.buildId, 'it is live')
    for (const address of ['https://tiles.example.com', 'https://albums.example.com']) {
      assert(first.reach.open.includes(address), `${address} is not open`)
    }
    // What is left is their own key.
    await page.getByText('連接你的 albums.example.com，這個 APP 才看得到你的資料').waitFor()

    // Another address is listed by itself: the site is open already.
    await asks('https://gallery.example.com')
    await toApp(page)
    await openDetails(page)
    await toPage(details(page), 'versions')
    await details(page)
      .getByRole('button', { name: `把第 ${version.number + 1} 版上線`, exact: true })
      .click()
    await dialog.getByText('gallery.example.com', { exact: true }).waitFor()
    assert((await dialog.getByText('tiles.example.com').count()) === 0, 'an open site is listed')
    await dialog.getByRole('button', { name: '上線', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    // Going back is one press: what that version names is still open.
    await fromVersion(details(page), version.number, '回到這版')
    await toPage(details(page), 'first')
    await details(page)
      .getByRole('region', { name: new RegExp(`^第 ${version.number} 版\\s*上線中`) })
      .waitFor()
    assert((await seen()).live?.buildId === version.buildId, 'the earlier version is live again')

    // Whom it is open to and what it may reach stand among the edits of the project, and of the app itself.
    const history = page.getByRole('dialog', { name: /修改紀錄/ })
    const line = (words: string | RegExp) => history.locator('.change').filter({ hasText: words }).first()
    const published = /把「相簿」的第 \d+ 版上線，新增連到 .*tiles\.example\.com/
    const told = [
      '不讓「相簿」連到 library.example.com',
      /^.{0,3}讓「相簿」連到 library\.example\.com/,
      '把「相簿」開放給專案成員',
    ]
    const openHistory = async (menu: Locator) => {
      await menu.getByRole('button', { name: /^「.*」的動作$/ }).click()
      await page.getByRole('menuitem', { name: '修改紀錄' }).click()
      await line(published).waitFor()
      for (const words of told) {
        await line(words).waitFor()
        assert(!(await line(words).getByRole('button').count()), `nothing to press at ${words}`)
      }
    }
    await openHistory(details(page))
    await history.getByRole('button', { name: '關閉' }).click()
    await history.waitFor({ state: 'detached' })
    await page.goto(`${base}/p/${projectId}`)
    await openHistory(page.locator('.titlebar'))
    assert(await history.getByRole('button', { name: /^撤銷/ }).count(), 'edits are still undoable')
    await line(published).scrollIntoViewIfNeeded()
    await checkNoOverflow(page, '[role="dialog"]')
    await shot(page, 'history')
  })
}

const signIn = {
  einvoice: { url: 'https://einvoice.example.com', login: 'project', write: true },
  shop: { url: 'https://shop.example.com', login: 'each', write: true },
}

/** Connections that sign in. */
async function signingIn() {
  const { step, log, page, folder, push, toApp, openConnections, button, goLive, clean, joins, openToMembers } =
    await begin(3, '小安建好 APP，AI 夥伴在 aina.json 寫它要連哪裡，推送後上線（登入）', signIn)

  let bob!: Viewer
  await step(page, '小布加入，APP 開放給成員', async () => {
    bob = await joins()
    await openToMembers()
  })

  await step(page, '要登入的連接：擁有者在原地新增項目，存好就選用', async () => {
    await toApp(page)
    await page.getByText('選一個 einvoice.example.com 的項目給大家用').waitFor()
    await page.getByRole('button', { name: '連接', exact: true }).click()
    const einvoice = row(page, 'einvoice')
    await einvoice.getByText('大家用擁有者選的項目').waitFor()
    await einvoice.getByText('這個 APP 會把這些欄位送到 einvoice.example.com，但看不到內容').waitFor()
    await einvoice.getByText('打得開 APP 的人都用這一項').waitFor()
    await einvoice.getByText('要的欄位：帳號、密碼').waitFor()
    assert((await einvoice.getByLabel('網站', { exact: true }).inputValue()) === 'einvoice.example.com', 'the site')
    assert(await einvoice.getByRole('radio', { name: '這個專案' }).isChecked(), 'not this project by default')
    await fill(einvoice, '電子發票', ANN_ACCOUNT)
    await einvoice.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'login-add')
    await page.emulateMedia({ colorScheme: 'dark' })
    await clean(page)
    await shot(page, 'login-add-dark')
    await page.emulateMedia({ colorScheme: 'light' })
    await einvoice.getByRole('button', { name: '儲存並使用' }).click()
    await einvoice.getByText('大家用這一項').waitFor()
    await einvoice.getByText(ANN_ACCOUNT).waitFor()

    // Her own for the connection each person signs in to by themselves: nowhere else to keep it.
    const shop = row(page, 'shop')
    assert((await shop.getByRole('radio', { name: '這個專案' }).count()) === 0, 'a place to keep what is only hers')
    await fill(shop, '購物網站', 'shop-ann@example.com')
    await shop.getByRole('button', { name: '儲存並使用' }).click()
    await shop.getByText('用你選的項目').waitFor()
    await hasNoKey(page)
    await dismissToasts(page)
  })

  await step(page, '換一組：清單列出能用的，也能再新增；移除後要重新選', async () => {
    const einvoice = row(page, 'einvoice')
    await einvoice.getByRole('button', { name: /^換一項/ }).click()
    await einvoice.getByRole('radio', { name: /電子發票/ }).waitFor()
    await einvoice.getByRole('button', { name: '新增一項' }).click()
    await fill(einvoice, '備用帳號', 'second@example.com')
    await einvoice.getByRole('radio', { name: '我的所有專案' }).check()
    await einvoice.getByRole('button', { name: '儲存並使用' }).click()
    await einvoice.getByText('second@example.com').waitFor()
    await einvoice.getByRole('button', { name: /^移除/ }).click()
    await einvoice.getByText('大家用這一項').waitFor({ state: 'detached' })
    assert((await einvoice.getByRole('radio').count()) === 2, 'both can be chosen')
    await einvoice.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'login-choose')
    await einvoice.getByRole('radio', { name: /電子發票/ }).check()
    await einvoice.getByRole('button', { name: '用這一項' }).click()
    await einvoice.getByText('大家用這一項').waitFor()
    await dismissToasts(page)
  })

  await step(page, 'APP 多要一欄：缺的項目標出來、選不了，到密碼管理器補了才能選', async () => {
    const wants = {
      einvoice: {
        url: 'https://einvoice.example.com',
        login: 'project',
        write: true,
        fields: ['身分證字號', 'username', 'password'],
      },
      shop: { url: 'https://shop.example.com', login: 'each', write: true },
    }
    const said = await push({ [`${folder}/aina.json`]: ainaJson({ connect: wants }) }, '多要一欄')
    assert(said.includes('建置成功'), said)
    await goLive()
    await toApp(page)
    await openConnections(page)
    const einvoice = row(page, 'einvoice')
    await einvoice.getByText('要的欄位：身分證字號、帳號、密碼').waitFor()
    await einvoice.getByText('缺「身分證字號」欄位').first().waitFor()
    const chosen = einvoice.getByRole('radio', { name: /電子發票/ })
    assert(await chosen.isDisabled(), 'one without the field can be chosen')

    // The shortcut begins with what is asked for.
    await einvoice.getByRole('button', { name: '新增一項' }).click()
    const form = einvoice.locator('form.secret-form')
    const names = await form.locator('.secret-field').evaluateAll((all) => all.map((e) => e.getAttribute('data-field')))
    assert(names.join() === '身分證字號,帳號,密碼', `begins with ${names}`)
    await form.getByRole('button', { name: '取消' }).click()
    await einvoice.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'login-choose')
    await page.emulateMedia({ colorScheme: 'dark' })
    await shot(page, 'login-choose-dark')
    await page.emulateMedia({ colorScheme: 'light' })

    // Hers for every project is kept in the settings.
    await einvoice.getByRole('button', { name: '到密碼管理器補「備用帳號」' }).click()
    const dialog = settingsDialog(page)
    await dialog.getByRole('button', { name: '修改「備用帳號」' }).click()
    const editor = itemDialog(page)
    await editor.getByRole('button', { name: '加欄位' }).click()
    const added = editor.locator('.secret-field').last()
    // The new field takes the focus a frame later, which would take what is typed into the next one.
    await added.getByLabel('欄位名稱').and(page.locator(':focus')).waitFor()
    await added.getByLabel('欄位名稱').fill('身分證字號')
    await added.locator('input[type="password"]').fill('made-up-id-1')
    await editor.getByRole('button', { name: '儲存' }).click()
    await editor.waitFor({ state: 'hidden' })
    await closeSettings(page)
    // Read again as the settings close.
    const spare = einvoice.getByRole('radio', { name: /備用帳號/ })
    await spare.and(page.locator(':enabled')).waitFor()
    await spare.check()
    await einvoice.getByRole('button', { name: '用這一項' }).click()
    await einvoice.getByText('大家用這一項').waitFor()
    await dismissToasts(page)
  })

  await step(page, '成員看得到大家的那組有沒有選好，看不到帳號；自己的自己新增', async () => {
    await toApp(bob.page)
    await bob.page.getByText('選你的 shop.example.com 項目').waitFor()
    await bob.page.getByRole('button', { name: '連接', exact: true }).click()
    await row(bob.page, 'einvoice').getByText('大家用這一項').waitFor()
    const shop = row(bob.page, 'shop')
    await fill(shop, '我的購物帳號', 'bob@example.com')
    await shop.getByRole('button', { name: '儲存並使用' }).click()
    await shop.getByText('用你選的項目').waitFor()
    const shown = await bob.page.content()
    for (const hers of [ANN_ACCOUNT, 'shop-ann@example.com', 'second@example.com']) {
      assert(!shown.includes(hers), `${hers} is shown to a member`)
    }
    await hasNoKey(bob.page)
    await bob.page.emulateMedia({ colorScheme: 'light' })
    await dismissToasts(bob.page)
    await shop.scrollIntoViewIfNeeded()
    await clean(bob.page)
    await shot(bob.page, 'login-set-mobile')
  })

  await step(page, '網址換掉後要重新選；不再連的，留著的項目移除得了', async () => {
    const moved = { einvoice: { url: 'https://invoice.example.com', login: 'project', write: true } }
    const said = await push({ [`${folder}/aina.json`]: ainaJson({ connect: moved }) }, '換網址')
    assert(said.includes('建置成功'), said)
    await goLive()
    await toApp(page)
    await page.getByText('這個 APP 的連接改過了，要重新選項目').waitFor()
    await page.getByRole('button', { name: '看看', exact: true }).click()
    const einvoice = row(page, 'einvoice')
    await einvoice.getByText('原本的項目是選給').waitFor()
    await einvoice.scrollIntoViewIfNeeded()
    await clean(page)
    await shot(page, 'login-moved')
    await details(page).getByText('還留著的項目', { exact: true }).waitFor()
    const gone = `移除：你選的項目 shop.example.com（shop）`
    await button(page, gone).click()
    await button(page, gone).waitFor({ state: 'detached' })
    assert(!log().includes(PASSWORD), 'the password is in the log')
  })
}

/** The cards on the project's own page. */
async function onTheHome() {
  const { step, base, browser, ann, page, projectId, album, folder, agent, push, goLive, detailOf } = await begin(
    4,
    '小安建好 APP，AI 夥伴在 aina.json 寫它要連哪裡，推送後上線（首頁）',
    { einvoice: signIn.einvoice },
  )

  await step(page, '專案首頁：AI 夥伴推薦的、Aina 推薦的和缺網站的各一張卡片，按一下就綁好', async () => {
    const keep = async (name: string, site: string) =>
      (
        await call<{ id: string }>(page, 'secrets.save_project', {
          ...{ projectId, kind: 'login', name, sites: [`${site}.example.com`], agents: true },
          fields: [
            { name: '帳號', kind: 'text', role: 'username', value: `${site}@example.com` },
            { name: '密碼', kind: 'hidden', role: 'password', value: PASSWORD },
          ],
        })
      ).id
    // The one chosen for an address that the app has left.
    const old = await keep('電子發票', 'einvoice')
    await call(page, 'apps.set_connection_login', { ...(await detailOf('einvoice')), secretId: old })
    const signIn = (host: string) => ({ url: `https://${host}.example.com`, login: 'project', write: true })
    const wants = { bank: signIn('bank'), einvoice: signIn('invoice'), tax: signIn('tax') }
    const said = await push({ [`${folder}/aina.json`]: ainaJson({ connect: wants }) }, '首頁')
    assert(said.includes('建置成功'), said)
    await goLive()
    const bank = await keep('網路銀行', 'bank')
    await keep('報稅', 'tax')
    const listed = must(await tool<{ secrets: { id: string; name: string }[] }>(agent(), 'list_secrets', {}))
    assert(
      listed.secrets.some((x) => x.id === old && x.name === '電子發票'),
      'the agent does not see the item',
    )
    const suggest = async (name: string, secretId: string, note: string) =>
      must(
        await tool<{ ready: boolean }>(agent(), 'suggest_login', {
          ...{ projectId, nodeId: album, name, secretId, note, reason: '讓 APP 登入' },
        }),
      )
    assert((await suggest('bank', bank, '這是你平常登入網銀用的那一組')).ready, 'not ready')
    assert(!(await suggest('einvoice', old, '名稱是電子發票')).ready, 'the site is not listed')

    await page.goto(`${base}/p/${projectId}`)
    const card = (p: Page, title: string) => p.locator('.asks .ask').filter({ hasText: title })
    const bankCard = card(page, `${AGENT} 推薦讓「相簿」用「網路銀行」登入 bank.example.com`)
    const lacking = card(page, `用「電子發票」登入 invoice.example.com`)
    const own = card(page, '「相簿」要登入 tax.example.com')
    await bankCard.getByText('這是你平常登入網銀用的那一組').waitFor()
    await bankCard.getByText('這個 APP 會把這些欄位送到 bank.example.com，但看不到內容').waitFor()
    await bankCard.getByText('要的欄位：帳號、密碼').waitFor()
    await lacking.getByText('這一項能用的網站沒有 invoice.example.com').waitFor()
    assert(!(await lacking.getByRole('button', { name: /^用這一項/ }).count()), 'one press on what cannot be used')
    await own.getByText('Aina 推薦').waitFor()
    await checkNoOverflow(page, '.asks')
    assert((await checkIconsOpaque(page)).length === 0, 'faded icons')
    await dismissToasts(page)
    await shot(page, 'home-cards')
    await own.scrollIntoViewIfNeeded()
    await shot(page, 'home-aina')
    const state = await ann.context.storageState()
    for (const [name, look] of [
      ['home-cards-mobile', { dark: false, mobile: true }],
      ['home-cards-mobile-dark', { dark: true, mobile: true }],
    ] as const) {
      const phone = await open(browser, { ...look, state })
      await phone.page.goto(`${base}/p/${projectId}`)
      await card(phone.page, '「相簿」要登入 tax.example.com').waitFor()
      await dismissToasts(phone.page)
      await checkNoOverflow(phone.page, '.asks')
      await shot(phone.page, name)
      // Choosing another one lands on the app, with its details at the connections.
      await card(phone.page, '「相簿」要登入 tax.example.com')
        .getByRole('button', { name: /^換一項/ })
        .click()
      await row(phone.page, 'tax').waitFor()
      assert(await row(phone.page, 'tax').getByRole('radio', { name: /報稅/ }).isChecked(), 'not preselected')
      await shot(phone.page, `${name}-choose`)
      await phone.context.close()
    }

    await lacking.getByRole('button', { name: /^到密碼管理器補/ }).click()
    await page.getByRole('dialog').getByText('電子發票').first().waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await bankCard.getByRole('button', { name: /^換一項/ }).click()
    await row(page, 'bank')
      .getByRole('radio', { name: /網路銀行/ })
      .waitFor()
    await details(page).getByRole('button', { name: '回到詳細資訊' }).and(page.locator(':focus')).waitFor()
    await page.goBack()

    await bankCard.getByRole('button', { name: /^用這一項/ }).click()
    await bankCard.waitFor({ state: 'detached' })
    await own.getByRole('button', { name: /^用這一項/ }).click()
    await own.waitFor({ state: 'detached' })
    await lacking.waitFor()
    await hasNoKey(page)
    await shot(page, 'home-lacking')
    await dismissToasts(page)
  })
}

await Promise.all([pasting(), changing(), keeping(), publishing(), signingIn(), onTheHome()])
rmSync(work, { recursive: true, force: true })
finish()

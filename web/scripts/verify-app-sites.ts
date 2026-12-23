/**
 * An APP that reaches outside sites (docs/decisions/46), in headless Chromium against a real server. The
 * outside is one https server of this script's own: Chromium is told that every *.example.test name is
 * there and to take its certificate, so what gets through is decided by the headers Aina sends and nothing
 * else. 小安 publishes without agreeing, agrees, publishes a version that asks for one more, takes a site
 * back, and lets the holders of a link reach it.
 *
 *   VERIFY_PORT=4000 bun scripts/verify-app-sites.ts    takes that port and the next
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chromium, type Frame, type Page } from 'playwright'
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

const PORT = Number(process.env.VERIFY_PORT ?? 3996)
const BASE = `http://localhost:${PORT}`
const TILES = 'tiles.example.test'
const API = 'api.example.test'
const work = mkdtempSync(join(tmpdir(), 'aina-verify-app-sites-'))
const script = createScript({
  name: 'app-sites',
  // What the browser says when it keeps the app from one of these, which is what is being checked.
  expected: /example\.test|status of 401/,
  pictures: {
    publish: 'app-sites-publish',
    details: 'app-sites-details',
    'link-dialog': 'app-sites-link',
    'link-mobile-dark': 'app-sites-link-mobile-dark',
    'publish-mobile-dark': 'app-sites-publish-mobile-dark',
    'details-mobile-dark': 'app-sites-details-mobile-dark',
  },
})
const run = (cwd: string, command: string, args: readonly string[]) =>
  new Promise<void>((resolve, reject) => {
    const env = {
      PATH: process.env.PATH ?? '',
      HOME: work,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Rakazo',
      GIT_AUTHOR_EMAIL: 'agent@example.test',
      GIT_COMMITTER_NAME: 'Rakazo',
      GIT_COMMITTER_EMAIL: 'agent@example.test',
    }
    const proc = spawn(command, [...args], { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] })
    let out = ''
    proc.stderr.on('data', (b: Buffer) => {
      out += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args[0]}: ${out}`))))
  })

/** The outside: it writes down who came, and with what. */
const names = `subjectAltName=DNS:${TILES},DNS:${API},DNS:other.example.test`
await run(work, 'openssl', [
  ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=example.test'],
  ...['-addext', names, '-keyout', 'key.pem', '-out', 'cert.pem'],
])
const visits: { host: string; referer: string | null; origin: string | null; cookie: string | null }[] = []
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
const outside = createServer(
  { key: readFileSync(join(work, 'key.pem')), cert: readFileSync(join(work, 'cert.pem')) },
  (req, res) => {
    const { host = '', referer = null, origin = null, cookie = null } = req.headers
    visits.push({ host, referer, origin, cookie })
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('cache-control', 'no-store')
    if (req.url?.startsWith('/tile')) {
      res.setHeader('content-type', 'image/png')
      return res.end(Buffer.from(PNG, 'base64'))
    }
    res.end('ok')
  },
)
await new Promise<void>((r) => outside.listen(PORT + 1, '127.0.0.1', r))

/** Tries each place once and says what came of it. */
const source = (heading: string) => `
const results: Record<string, string> = {}
const picture = (src: string) =>
  new Promise<string>((ok) => {
    const image = new Image()
    image.onload = () => ok('loaded')
    image.onerror = () => ok('blocked')
    image.src = src
  })
const ask = (url: string) => fetch(url).then((r) => r.text(), () => 'blocked')
results.tile = await picture('https://${TILES}/tile.png?' + Math.random())
results.api = await ask('https://${API}/weather')
results.other = await ask('https://other.example.test/')
const show = document.createElement('div')
show.innerHTML = '<h1>${heading}</h1><pre id="results"></pre>'
document.body.append(show)
document.querySelector('#results')!.textContent = JSON.stringify(results)
export {}
`

const server = startServer(join(work, 'data'), PORT, {})
try {
  const setup = await setupLink(server)
  const browser = await chromium.launch({
    args: [
      '--proxy-server=direct://',
      `--host-resolver-rules=MAP *.example.test 127.0.0.1:${PORT + 1}`,
      '--ignore-certificate-errors',
    ],
  })
  const ann = await script.open(browser)
  const { page } = ann
  let projectId = ''
  let node = ''
  let live = ''
  let token = ''
  let version: (heading: string, sites: readonly string[]) => Promise<void>

  type App = {
    repo: string
    folder: string
    live: { url: string } | null
    sites: { agreed: string[] }
    access: { link: string | null }
  }
  const get = () => call<App>(page, 'apps.get', { projectId, nodeId: node })
  const nodeUrl = () => `${BASE}/p/${projectId}/n/${node}`
  const details = page.locator('#node-details')
  const openDetails = async (on: Page = page) => {
    await on.getByRole('button', { name: '詳細資訊', exact: true }).waitFor()
    const panel = on.locator('#node-details')
    if (!(await panel.isVisible())) await on.getByRole('button', { name: '詳細資訊', exact: true }).click()
    await panel.waitFor()
  }
  /** What the app in the only frame of this tab got, asked again until it is what is wanted. */
  const gets = async (tab: Page, want: { tile: string; api: string; other: string }) => {
    let got = ''
    for (let i = 0; i < 100 && got !== JSON.stringify(want); i++) {
      await tab.waitForTimeout(100)
      const frame: Frame | null | undefined = await (await tab.$('iframe'))?.contentFrame()
      got =
        (await frame
          ?.locator('#results')
          .textContent({ timeout: 500 })
          .catch(() => got)) ?? got
    }
    assert(got === JSON.stringify(want), `the app got ${got}, not ${JSON.stringify(want)}`)
  }
  const nothing = { tile: 'blocked', api: 'blocked', other: 'blocked' }
  const one = { tile: 'loaded', api: 'blocked', other: 'blocked' }
  const both = { tile: 'loaded', api: 'ok', other: 'blocked' }
  const came = () => [...new Set(visits.map((v) => v.host))].sort()
  const settled = async (on: Page) => {
    const bad = await checkIconsOpaque(on)
    assert(!bad.length, bad.join('；'))
    await checkNoOverflow(on, '.aina-dialog, #node-details')
  }

  await script.step(page, '準備：一個宣告要連地圖圖磚的 APP，推送好了還沒上線', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const made = { projectId, basis, parentId: null, kind: 'app', title: '行程地圖' }
    node = (await call<{ id: string }>(page, 'tree.create_node', made)).id
    const agent = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
    const asked = { agentId: agent.id, name: null, expiresAt: null }
    token = (await call<{ token: string }>(page, 'agents.issue_token', asked)).token
    const { repo, folder } = await get()
    const clone = join(work, 'clone')
    await run(work, 'git', ['clone', '-q', repo.replace('://', `://agent:${token}@`), clone])
    version = async (heading, sites) => {
      const put = (path: string, body: string) => {
        mkdirSync(dirname(join(clone, folder, path)), { recursive: true })
        writeFileSync(join(clone, folder, path), body)
      }
      put('aina.json', JSON.stringify({ read: [], write: [], sites }))
      put('src/main.tsx', source(heading))
      await run(clone, 'git', ['add', '-A'])
      await run(clone, 'git', ['commit', '-qm', heading])
      await run(clone, 'git', ['push', '-q', 'origin', 'main'])
    }
    await version('第一版', [TILES])
    // 小安 is logged in at both sites, with a cookie for that site's own pages and one that any page may bring.
    for (const domain of [TILES, API]) {
      const at = { domain, path: '/', secure: true, value: '1' }
      await ann.context.addCookies([
        { ...at, name: 'own', sameSite: 'Lax' },
        { ...at, name: 'anywhere', sameSite: 'None' },
      ])
    }
  })

  await script.step(page, '上線時看得到要連哪些網站；先不連的話，什麼都連不出去', async () => {
    await page.goto(nodeUrl())
    await openDetails()
    await details.getByRole('button', { name: '把第 2 版上線' }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByText('它要連到這些外部網站').waitFor()
    await dialog.getByText(TILES).waitFor()
    await dialog.getByText('APP 讀得到的資料和檔案，都能送到這些網站。').waitFor()
    await settled(page)
    await script.shot(page, 'publish')
    await dialog.getByRole('button', { name: '上線，先不連' }).click()
    await details.getByRole('heading', { name: '上線版：第 2 版' }).waitFor()
    live = (await get()).live?.url ?? ''
    await gets(page, nothing)
    assert(!visits.length, `the outside heard ${came()}`)
  })

  await script.step(page, '在詳細資訊同意之後連得到那一個，其他照舊連不到', async () => {
    await dismissToasts(page)
    await details.getByRole('button', { name: `同意連到 ${TILES}` }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '同意', exact: true }).click()
    await gets(page, one)
    assert(came().join() === TILES, `came: ${came()}`)
    const sent = visits[0]
    // A picture brings the cookie its site lets any page bring (docs/decisions/46), and nothing of where it was shown.
    assert(sent && !sent.referer && sent.cookie === 'anywhere=1', `with: ${JSON.stringify(sent)}`)
  })

  await script.step(page, '新版多要一個網站：沒同意就只有它連不到，同意並上線後才連得到', async () => {
    await version('第二版', [TILES, API])
    await page.reload()
    await openDetails()
    await details.getByRole('button', { name: '把第 3 版上線' }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByText('還沒同意').waitFor()
    await dialog.getByRole('button', { name: '上線，先不連' }).click()
    await details.getByRole('heading', { name: '上線版：第 3 版' }).waitFor()
    await gets(page, one)
    await details
      .getByRole('button', { name: '把第 2 版上線' })
      .or(details.getByRole('button', { name: '回到第 2 版' }))
      .click()
    await details.getByRole('heading', { name: '上線版：第 2 版' }).waitFor()
    // Going back to a version that was live is one press; going forward to one asking for more asks again.
    await details.getByRole('button', { name: '回到第 3 版' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '同意並上線' }).click()
    await gets(page, both)
    await dismissToasts(page)
    await details.getByRole('button', { name: `收回連到 ${API} 的同意` }).waitFor()
    await settled(page)
    await script.shot(page, 'details')
    const asked = visits.find((v) => v.host === API)
    assert(asked?.origin === 'null' && !asked.cookie, `with: ${JSON.stringify(asked)}`)
  })

  await script.step(page, '收回之後新開的畫面連不到，已經開著的下一次向 Aina 拿資料就失效', async () => {
    const tab = await script.openTab(ann.context)
    await tab.goto(live)
    await gets(tab, both)
    await details.getByRole('button', { name: `收回連到 ${TILES} 的同意` }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '收回', exact: true }).click()
    const without = { tile: 'blocked', api: 'ok', other: 'blocked' }
    await gets(page, without)
    const before = visits.filter((v) => v.host === TILES).length
    await tab.reload()
    await gets(tab, without)
    assert(visits.filter((v) => v.host === TILES).length === before, 'the taken back site was still reached')
    await tab.close()
    assert(!came().includes('other.example.test'), `came: ${came()}`)
  })

  await script.step(page, '有連結的訪客預設連不到；勾選之後才連得到', async () => {
    await details.getByRole('radio', { name: '有連結的人' }).click()
    const dialog = page.getByRole('alertdialog')
    const box = dialog
      .getByRole('group', { name: '有連結的人打開時，也讓它連到這些網站' })
      .getByRole('checkbox', { name: API })
    await box.waitFor()
    assert(!(await box.isChecked()), 'ticked by itself')
    await settled(page)
    await dialog.getByRole('button', { name: '開放', exact: true }).click()
    await details.getByText('訪客打開時，APP 不能連到外部網站。').waitFor()
    const link = (await get()).access.link ?? ''
    const { page: guest } = await script.open(browser)
    const before = visits.length
    await guest.goto(link)
    await gets(guest, nothing)
    assert(visits.length === before, 'a visitor reached outside')
    await details.getByRole('button', { name: '更改訪客能連的網站' }).click()
    await box.check()
    await dialog.getByRole('button', { name: '開放', exact: true }).click()
    await details.getByText(`訪客打開時，APP 可以連到 ${API}。`).waitFor()
    await guest.reload()
    const given = { tile: 'blocked', api: 'ok', other: 'blocked' }
    await gets(guest, given)

    // One more is agreed to for members: the owner is told, and leaves visitors with what they had.
    await details.getByRole('button', { name: `同意連到 ${TILES}` }).click()
    await dialog.getByRole('button', { name: '同意', exact: true }).click()
    const told = details.getByText('訪客還連不到新加的網站')
    await told.waitFor()
    await settled(page)
    await script.shot(page, 'link-more')
    await details.getByRole('button', { name: '看看是哪些' }).click()
    const added = dialog.getByRole('checkbox', { name: TILES })
    await added.waitFor()
    assert((await box.isChecked()) && !(await added.isChecked()), 'not ticked as it was for visitors')
    await dialog.getByText('訪客還連不到', { exact: true }).waitFor()
    await settled(page)
    await script.shot(page, 'link-dialog')
    const state = await ann.context.storageState()
    for (const [name, look] of [
      ['link-dark', { dark: true, mobile: false }],
      ['link-mobile-light', { dark: false, mobile: true }],
      ['link-mobile-dark', { dark: true, mobile: true }],
    ] as const) {
      const { page: other } = await script.open(browser, { ...look, state })
      await other.goto(nodeUrl())
      await openDetails(other)
      await other.locator('#node-details').getByRole('button', { name: '看看是哪些' }).click()
      await other.getByRole('alertdialog').getByText('訪客還連不到', { exact: true }).waitFor()
      await settled(other)
      await script.shot(other, name)
      await other.context().close()
    }
    await dialog.getByRole('button', { name: '開放', exact: true }).click()
    await told.waitFor({ state: 'detached' })
    await details.getByText(`訪客打開時，APP 可以連到 ${API}。`).waitFor()
    await guest.reload()
    await gets(guest, given)
    await guest.context().close()
    await details.getByRole('button', { name: `收回連到 ${TILES} 的同意` }).click()
    await dialog.getByRole('button', { name: '收回', exact: true }).click()
    await details.getByRole('button', { name: `同意連到 ${TILES}` }).waitFor()
  })

  await script.step(page, '手機、深色：從 AI 夥伴給的上線連結按上線，一樣列出網站，同意之後才連得到', async () => {
    await version('第三版', [TILES, API])
    const mcp = await connect(`${BASE}/mcp`, token)
    const ask = { projectId, nodeId: node, note: '換了標題', reason: '改好了' }
    const { url } = must(await tool<{ url: string }>(mcp, 'request_app_publish', ask))
    await mcp.close()
    const state = await ann.context.storageState()
    const { page: phone } = await script.open(browser, { mobile: true, dark: true, state })
    await phone.goto(url)
    const publish = phone.getByRole('button', { name: '把第 4 版上線' }).first()
    await publish.click()
    const dialog = phone.getByRole('alertdialog')
    await dialog.getByText(TILES).waitFor()
    await dialog.getByText('還沒同意').waitFor()
    await settled(phone)
    await script.shot(phone, 'publish-mobile-dark')
    await dialog.getByRole('button', { name: '取消' }).click()
    await openDetails(phone)
    await phone.getByRole('button', { name: `同意連到 ${TILES}` }).scrollIntoViewIfNeeded()
    await settled(phone)
    await script.shot(phone, 'details-mobile-dark')
    assert((await get()).sites.agreed.join() === API, 'agreed to by looking')
    await phone.goto(url)
    await publish.click()
    await dialog.getByRole('button', { name: '同意並上線' }).click()
    await dialog.waitFor({ state: 'detached' })
    await gets(phone, both)
    assert((await get()).sites.agreed.join() === `${API},${TILES}`, 'not agreed to')
    await phone.context().close()
  })
} finally {
  await stopServer(server)
  outside.close()
}
script.finish()

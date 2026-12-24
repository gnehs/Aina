/**
 * The two addresses an AI partner hands its person (decision 50), in a browser against a real server with a
 * real MCP client: one to turn a draft project on, one to put an app's version live. Each is opened signed
 * out, leads through the login back to itself, changes and runs nothing by being opened, leaves what the person
 * is doing alone, and says so once there is nothing left to press. The project has each version published by
 * its owner until the last steps, where the partner's push goes live by itself (decision 54): the owner is
 * told, sees what changed above the app and goes back with one press. Desktop and phone, light and dark.
 *
 * Screenshots go to web/out/next-steps/, the chosen ones to docs/decisions/assets/next-steps-*.png. Exits
 * non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify     build, then check
 *   VERIFY_PORT=4000 bun scripts/verify-next-steps.ts    when the default port is taken
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

const PORT = Number(process.env.VERIFY_PORT ?? 3995)
const BASE = `http://localhost:${PORT}`
const PASSWORD = 'verify-only-password-1'

const variants = [
  { name: 'light', dark: false, mobile: false },
  { name: 'dark', dark: true, mobile: false },
  { name: 'mobile-light', dark: false, mobile: true },
  { name: 'mobile-dark', dark: true, mobile: true },
] as const

const { step, open, shot, finish } = createScript({
  name: 'next-steps',
  // Asked who is there before anyone is.
  expected: /401|Unauthorized/,
  pictures: {
    'draft-light': 'next-steps-draft',
    'draft-mobile-dark': 'next-steps-draft-mobile-dark',
    'publish-light': 'next-steps-publish',
    'publish-mobile-dark': 'next-steps-publish-mobile-dark',
    'notice-light': 'next-steps-notice',
    'notice-mobile-dark': 'next-steps-notice-mobile-dark',
    'bar-light': 'next-steps-published',
    'bar-mobile-dark': 'next-steps-published-mobile-dark',
  },
})

const work = mkdtempSync(join(tmpdir(), 'aina-verify-next-steps-'))
const server = startServer(join(work, 'data'), PORT, { AINA_BROWSER: 'off', AINA_TERMINAL: 'off' })

const clone = join(work, 'clone')
const gitEnv = {
  PATH: process.env.PATH ?? '',
  HOME: work,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Rakazo',
  GIT_AUTHOR_EMAIL: 'agent@example.test',
  GIT_COMMITTER_NAME: 'Rakazo',
  GIT_COMMITTER_EMAIL: 'agent@example.test',
}
const git = (cwd: string, ...args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const proc = spawn('git', args, { cwd, env: gitEnv, stdio: ['ignore', 'ignore', 'pipe'] })
    let said = ''
    proc.stderr.on('data', (b: Buffer) => {
      said += b.toString()
    })
    proc.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`git ${args[0]}: ${said}`))))
  })
/** A new version of the app, from the partner's own computer. */
async function push(folder: string, code: string, message = '改版', sites?: readonly string[]) {
  await git(clone, 'pull', '-q', '--rebase')
  writeFileSync(join(clone, folder, 'src/main.tsx'), code)
  if (sites) writeFileSync(join(clone, folder, 'aina.json'), JSON.stringify({ read: [], write: [], sites }))
  await git(clone, 'add', '-A')
  await git(clone, 'commit', '-qm', message)
  await git(clone, 'push', '-q', 'origin', 'main')
}
const notebook = `document.body.innerHTML = '<input aria-label="筆記">'`
const telling = `import '@aina/sdk'
document.body.textContent = '第三版'
// An event, not a throw: the app hears it and tells Aina, and the browser's console does not.
setTimeout(() => window.dispatchEvent(new ErrorEvent('error', { message: 'third-ran' })))`

const fourth = `document.body.textContent = '第四版'`

async function signIn(page: Page) {
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole('button', { name: '登入', exact: true }).click()
}

async function look(page: Page, name: string) {
  await checkNoOverflow(page, '.main')
  const faint = await checkIconsOpaque(page)
  assert(faint.length === 0, faint.join(', '))
  await shot(page, name)
}

const chrome = await chromium.launch()
try {
  const setup = await setupLink(server)
  const desk = await open(chrome)
  const { page } = desk
  let projectId = ''
  let nodeId = ''
  let draftUrl = ''
  let publishUrl = ''
  let token = ''

  const lifecycle = async () => {
    const { projects } = await call<{ projects: { id: string; lifecycle: string }[] }>(page, 'projects.list', {})
    return projects.find((p) => p.id === projectId)?.lifecycle
  }
  type Seen = {
    live: { number: number } | null
    repo: string
    folder: string
    basis: number
    versions: { number: number; buildId: string }[]
    runtimeErrors: { message: string }[]
  }
  const seen = () => call<Seen>(page, 'apps.get', { projectId, nodeId })
  const live = async () => (await seen()).live

  await step(page, 'over MCP an AI partner makes a draft with an app and asks for both', async () => {
    await page.goto(setup)
    await page.locator('input[name="username"]').fill('ann')
    await page.locator('input[name="displayName"]').fill('小安')
    await page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(page)
    await call(page, 'account.set_password', { newPassword: PASSWORD })
    const { id: agentId } = await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })
    const issue = { agentId, name: null, expiresAt: null }
    token = (await call<{ token: string }>(page, 'agents.issue_token', issue)).token
    const mcp = await connect(`${BASE}/mcp`, token)
    const made = must(
      await tool<{ id: string; url: string }>(mcp, 'create_project', { name: '京都旅行', reason: '整理這趟旅行' }),
    )
    projectId = made.id
    draftUrl = made.url
    // Asking is what the owner's agent does where it may not put a version live itself.
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    const node = { projectId, basis: 0, parentId: null, kind: 'app', title: '行程表', reason: '做一個行程表' }
    nodeId = must(await tool<{ id: string }>(mcp, 'create_node', node)).id
    must(await tool(mcp, 'get_app', { projectId, nodeId }))
    const note = '列出每天的行程，可以新增和打勾。'
    publishUrl = must(
      await tool<{ url: string }>(mcp, 'publish_app', { projectId, nodeId, note, reason: '第一版做好了' }),
    ).url
    assert(draftUrl === `${BASE}/p/${projectId}?draft`, draftUrl)
    assert(publishUrl === `${BASE}/p/${projectId}/n/${nodeId}?ask=1`, publishUrl)
    await mcp.close()
  })

  const signedIn = await desk.context.storageState()

  for (const v of variants) {
    await step(page, `${v.name}: both addresses lead through the login back to themselves`, async () => {
      for (const [url, button, picture] of [
        [draftUrl, '啟用', 'draft'],
        [publishUrl, '把第 1 版上線', 'publish'],
      ] as const) {
        const out = await open(chrome, v)
        await out.page.goto(url)
        await out.page.locator('input[name="password"]').waitFor()
        assert(out.page.url() === url, `the login page stays at the address, not ${out.page.url()}`)
        await signIn(out.page)
        await out.page.getByRole('button', { name: button, exact: true }).waitFor()
        assert(out.page.url() === url, `back to ${url}, not ${out.page.url()}`)
        if (picture === 'publish') {
          await out.page.getByText('列出每天的行程').waitFor()
          await out.page.getByRole('button', { name: '預覽第 1 版' }).waitFor()
          await out.page.waitForTimeout(1000)
          assert((await out.page.locator('iframe').count()) === 0, 'opening the address ran the version')
          assert((await seen()).runtimeErrors.length === 0, 'something ran and failed')
        }
        await look(out.page, `${picture}-${v.name}`)
        await out.context.close()
      }
      assert((await lifecycle()) === 'draft', 'opening the address turned the draft on')
      assert((await live()) === null, 'opening the address put the app live')
    })
  }

  await step(page, '按「啟用」, and the same address then says it is on', async () => {
    await page.goto(draftUrl)
    await page.getByRole('button', { name: '啟用', exact: true }).click()
    await page.getByText('已啟用「京都旅行」').waitFor()
    assert((await lifecycle()) === 'active', 'still a draft')
    assert(page.url() === `${BASE}/p/${projectId}`, `the address still asks: ${page.url()}`)
    await page.goto(draftUrl)
    await page.getByText('這個專案已經啟用了').waitFor()
    await look(page, 'draft-again')
  })

  await step(page, '按「上線」, and the same address then says it is live', async () => {
    const phone = await open(chrome, { mobile: true, state: signedIn })
    await phone.page.goto(publishUrl)
    await phone.page.getByRole('button', { name: '把第 1 版上線', exact: true }).click()
    await phone.page.getByRole('alertdialog').getByRole('button', { name: '上線', exact: true }).click()
    await phone.page.getByRole('alertdialog').waitFor({ state: 'detached' })
    await phone.page.waitForURL(`${BASE}/p/${projectId}/n/${nodeId}`)
    assert((await live())?.number === 1, 'not live')
    await phone.page.goto(publishUrl)
    await phone.page.getByText('第 1 版已經上線了').waitFor()
    await look(phone.page, 'publish-again')
    await phone.context.close()
  })

  await step(page, 'a new request leaves the live app and what is typed in it, and runs nothing', async () => {
    const { repo, folder } = await seen()
    await git(work, 'clone', '-q', repo.replace('://', `://agent:${token}@`), clone)
    await push(folder, notebook)
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    await page.getByRole('button', { name: '詳細資訊' }).waitFor()
    const { basis, versions } = await seen()
    const buildId = versions.find((v) => v.number === 2)?.buildId
    assert(buildId, 'no second version')
    await call(page, 'apps.publish', { projectId, nodeId, basis, buildId })
    // The address of the first request, which has been passed by.
    await page.goto(publishUrl)
    await page.getByText('第 1 版不用上線了').waitFor()
    const typed = page.frameLocator('.app-frame iframe').getByRole('textbox', { name: '筆記' })
    await typed.fill('打到一半的字')

    await push(folder, telling)
    const mcp = await connect(`${BASE}/mcp`, token)
    must(await tool(mcp, 'publish_app', { projectId, nodeId, note: '第三版好了', reason: '改好了' }))
    await mcp.close()
    await page.getByText('第三版好了').waitFor()
    await page.getByText('這個連結要你上線第 1 版，後來改成第 3 版').waitFor()
    assert((await typed.inputValue()) === '打到一半的字', 'what was typed is gone')
    await shot(page, 'typing')

    const other = await open(chrome, { state: signedIn })
    await other.page.goto(`${BASE}/p/${projectId}/n/${nodeId}?ask=999`)
    await other.page.getByText('沒有第 999 版的上線請求。現在等你上線的是第 3 版。').waitFor()
    await other.page.locator('.app-cover').waitFor({ state: 'detached' })
    await other.page.waitForTimeout(1000)
    const src = await other.page.locator('.app-frame iframe').getAttribute('src')
    assert(!src?.includes('/preview/'), `the frame runs ${src}`)
    assert((await seen()).runtimeErrors.length === 0, 'the version asked for ran')
    // Pressing 預覽 is what runs it, and then its failure is heard: the two checks above can fail.
    await other.page.getByRole('button', { name: '預覽第 3 版' }).click()
    for (const end = Date.now() + 10_000; (await seen()).runtimeErrors.length === 0; ) {
      assert(Date.now() < end, 'the preview reports nothing')
      await other.page.waitForTimeout(200)
    }
    await other.context.close()
  })

  const title = '「行程表」第 4 版上線了'
  const bar = (p: Page) => p.getByRole('region', { name: 'Rakazo 把第 4 版上線了' })
  const toast = (p: Page) => p.locator('.aina-toast').filter({ hasText: title })
  const notices = async () => (await call<{ notices: unknown[] }>(page, 'apps.notices', {})).notices.length

  await step(page, '在「成員與分享」打開自動上線，AI 夥伴推上去就自己上線', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    await page.getByRole('button', { name: '成員與分享' }).click()
    const dialog = page.getByRole('dialog', { name: '成員與分享', exact: true })
    const auto = dialog.getByRole('switch', { name: 'AI 夥伴的新版自動上線' })
    assert(!(await auto.isChecked()), 'on though it was turned off')
    await auto.click()
    await page.getByText('之後推上來的新版會自己上線').waitFor()
    assert(await auto.isChecked(), 'not turned on')
    await dismissToasts(page)
    await look(page, 'auto-switch')
    await dialog.getByRole('button', { name: '關閉' }).first().click()
    const { folder } = await seen()
    await push(folder, fourth, '行程表加上地圖', ['tiles.example.com'])
    assert((await live())?.number === 4, `live is ${(await live())?.number}`)
    assert((await notices()) === 1, 'no notice')
  })

  await step(page, '擁有者回到 Aina 就看到通知；「看看」到 APP，通知還算沒看過', async () => {
    await page.goto(`${BASE}/`)
    await toast(page).getByText('Rakazo 上線的，新增連到 tiles.example.com').waitFor()
    await look(page, 'notice-light')
    await toast(page).getByRole('button', { name: '看看' }).click()
    await page.waitForURL(`${BASE}/p/${projectId}/n/${nodeId}`)
    await bar(page).getByText('「行程表加上地圖」').waitFor()
    await bar(page).getByRole('listitem').filter({ hasText: 'tiles.example.com' }).waitFor()
    await bar(page).getByRole('button', { name: '回到第 2 版' }).waitFor()
    assert((await notices()) === 1, 'looking counted as seen')
  })

  for (const v of variants) {
    await step(page, `${v.name}: 通知和上面的提示列`, async () => {
      const other = await open(chrome, { ...v, state: signedIn })
      await other.page.goto(`${BASE}/`)
      await toast(other.page).waitFor()
      await look(other.page, `notice-${v.name}`)
      await other.page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
      await bar(other.page).waitFor()
      await other.page.waitForLoadState('networkidle')
      assert((await toast(other.page).count()) === 0, 'the app says it twice')
      await look(other.page, `bar-${v.name}`)
      await other.context.close()
    })
  }

  const gone = async () => {
    await page.locator('.aina-toast').filter({ hasText: '版上線了' }).waitFor({ state: 'detached' })
    assert((await notices()) === 0, 'the notice is still there')
  }

  await step(page, '一鍵回到上一版，提示列和通知都消失', async () => {
    await bar(page).getByRole('button', { name: '回到第 2 版' }).click()
    await bar(page).waitFor({ state: 'detached' })
    assert((await live())?.number === 2, `live is ${(await live())?.number}`)
    await gone()
  })

  await step(page, '之後推上去的照樣自己上線；按「知道了」，提示列和通知都消失', async () => {
    const { folder } = await seen()
    await push(folder, notebook, '改回筆記本')
    await page.goto(`${BASE}/p/${projectId}`)
    await page.locator('.aina-toast').filter({ hasText: '第 5 版上線了' }).waitFor()
    await page.goto(`${BASE}/p/${projectId}/n/${nodeId}`)
    const shown = page.getByRole('region', { name: 'Rakazo 把第 5 版上線了' })
    await shown.getByRole('button', { name: '知道了' }).click()
    await shown.waitFor({ state: 'detached' })
    await gone()
    assert((await live())?.number === 5, 'seeing it changed what is live')
  })

  await step(page, '修改紀錄寫著誰上線了第幾版、新增連到哪裡', async () => {
    await page.goto(`${BASE}/p/${projectId}`)
    await page
      .locator('.titlebar')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const history = page.getByRole('dialog', { name: /^修改紀錄/ })
    for (const words of [
      '打開「AI 夥伴的新版自動上線」',
      '把「行程表」的第 4 版上線，新增連到 tiles.example.com',
      '把「行程表」回到第 2 版',
    ]) {
      await history.locator('.change').filter({ hasText: words }).first().waitFor()
    }
    await look(page, 'history')
  })

  await step(page, 'an address to nothing says what one to something kept from you says', async () => {
    await page.goto(`${BASE}/p/${projectId}/n/nd_01JEXAMPLE0000000000000000?ask=1`)
    await page.getByRole('heading', { name: '找不到這個頁面' }).waitFor()
  })
} finally {
  await chrome.close()
  await stopServer(server)
  rmSync(work, { recursive: true, force: true })
}
finish()

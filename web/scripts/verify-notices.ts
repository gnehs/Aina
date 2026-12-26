/**
 * The page of notifications (docs/decisions/76), in headless Chromium against a real server, with a real MCP
 * client and `git push`: the number in the sidebar, answering what waits with one press, what went wrong and
 * the way to its log, the changes of all projects, someone who may only use a project, and a phone's width.
 *
 * Screenshots go to web/out/notices/, the chosen ones to docs/decisions/assets/notices-*.png.
 * Exits non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify notices     build, then check
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContextOptions, chromium } from 'playwright'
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

const PORT = Number(process.env.VERIFY_PORT ?? 3941)

const { step, openTab, shot, finish } = createScript({
  name: 'notices',
  expected: /Failed to load resource|using link preload/,
  pictures: {
    waiting: 'notices-waiting',
    errors: 'notices-errors',
    changes: 'notices-changes',
    'mobile-dark': 'notices-mobile-dark',
  },
})

async function viewer(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    ...options,
  })
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} at ${e.sourceFile}:${e.lineNumber}`)
    })
  })
  return { context, page: await openTab(context) }
}

async function until(what: string, ok: () => Promise<boolean>, within = 15_000) {
  const end = Date.now() + within
  while (!(await ok())) {
    assert(Date.now() < end, `timed out: ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** What an automation calls: it says no, which is not tried again. */
const service = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('no', { status: 400 }) })
const allowed = `127.0.0.1:${service.port}`
/** A site nobody agreed to yet. Its automation is never run. */
const unallowed = 'hooks.example.com'

const work = mkdtempSync(join(tmpdir(), 'aina-verify-notices-'))
const server = startServer(join(work, 'data'), PORT, {
  AINA_BROWSER: 'off',
  AINA_TERMINAL: 'off',
  AINA_AUTOMATION_ALLOW_PRIVATE: allowed,
})
const base = `http://localhost:${PORT}`
const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })

const git = (cwd: string, ...args: string[]) => {
  const ran = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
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
  assert(ran.status === 0, `git ${args[0]}: ${ran.stderr}`)
}

try {
  const setup = await setupLink(server)
  const { page, context } = await viewer(browser)
  await page.goto(setup)
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(page)
  const sidebar = page.getByRole('navigation', { name: '側邊欄' })
  await sidebar.waitFor()
  const link = page.locator('.sidebar-notices')
  const main = page.locator('#main')
  const asks = main.locator('.notices-project')
  const tab = (name: RegExp) => main.getByRole('tab', { name })

  const invite = await call<{ path: string }>(page, 'admin.create_invite', { username: 'bob', isAdmin: false })
  const bob = await viewer(browser)
  await bob.page.goto(`${base}${invite.path}`)
  await bob.page.locator('input[name="displayName"]').fill('阿柏')
  await bob.page.locator('input[name="password"]').fill('correct horse battery')
  await bob.page.getByRole('button', { name: '用密碼建立帳號' }).click()
  await removeSamples(bob.page)

  const projectId = (await call<{ id: string }>(page, 'projects.create', { name: '京都旅行' })).id
  await call(page, 'members.add', { projectId, username: 'bob', role: 'use' })
  const basis = async () => (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis
  const create = async (kind: string, title: string) =>
    (
      await call<{ id: string }>(page, 'tree.create_node', {
        ...{ projectId, basis: await basis(), parentId: null, kind, title },
      })
    ).id

  const agentId = (await call<{ id: string }>(page, 'agents.create', { name: 'Rakazo' })).id
  await call(page, 'agents.update', { agentId, name: 'Rakazo', canCreateProjects: true, canBrowse: false })
  const issued = await call<{ token: string }>(page, 'agents.issue_token', { agentId, name: null, expiresAt: null })
  const mcp = await connect(`${base}/mcp`, issued.token)

  await step(page, '沒有事的時候：側邊欄沒有數字，三個分頁各說一句話，網址記得分頁', async () => {
    await link.click()
    await page.waitForURL(`${base}/notices`)
    await main.getByText('沒有事等你處理。').waitFor()
    assert((await link.locator('.count, .new-dot').count()) === 0, 'nothing to mark')
    await tab(/^錯誤/).click()
    await page.waitForURL(`${base}/notices?tab=errors`)
    await main.getByText('沒有新的錯誤。').waitFor()
    await page.reload()
    await main.getByText('沒有新的錯誤。').waitFor()
    await page.goto(`${base}/p/${projectId}`)
  })

  await step(page, '請你上線、新網站、草稿、建置失敗和自動化失敗出現：側邊欄有數字，⌘K 找得到', async () => {
    await call(page, 'apps.set_auto_publish', { projectId, on: false })
    const app = await create('app', '訂位')
    const { repo, folder } = must(
      await tool<{ repo: string; folder: string }>(mcp, 'get_app', { projectId, nodeId: app }),
    )
    const clone = join(work, 'clone')
    git(work, 'clone', '-q', repo.replace('://', `://agent:${issued.token}@`), clone)
    const push = (message: string) => {
      git(clone, 'add', '-A')
      git(clone, 'commit', '-qm', message)
      git(clone, 'push', 'origin', 'main')
    }
    appendFileSync(join(clone, folder, 'src/main.tsx'), '\nconsole.log("二")\n')
    push('第二版')
    must(await tool(mcp, 'publish_app', { projectId, nodeId: app, note: '可以訂位了', reason: '做好了' }))
    writeFileSync(join(clone, folder, 'src/main.tsx'), 'export default (\n')
    push('壞掉的版本')

    must(await tool(mcp, 'create_project', { name: '菜單草稿', reason: '整理菜單' }))

    // The owner naming a site agrees to it: only the assistant's one asks.
    const callTo = (url: string) => ({ kind: 'call', method: 'POST', url, body: '{}' })
    const failing = await call<{ id: string }>(page, 'automation.save', {
      ...{ projectId, name: '訂位通知', source: { kind: 'webhook' }, action: callTo(`http://${allowed}/in`) },
    })
    await call(page, 'automation.run', { projectId, triggerId: failing.id })
    must(
      await tool(mcp, 'save_trigger', {
        ...{ projectId, name: '備份', source: { kind: 'webhook' }, action: callTo(`https://${unallowed}/in`) },
        reason: '每天備份',
      }),
    )

    await until('three wait', async () => (await link.locator('.count').textContent()) === '3')
    assert((await link.getAttribute('aria-label')) === '通知，3 件事等你處理', 'the link says how many')
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('option', { name: /通知.*所有專案/ }).click()
    await page.waitForURL(`${base}/notices`)
    await asks.getByRole('region', { name: 'Rakazo 請你把「訂位」第 2 版上線' }).waitFor()
    await asks.getByRole('button', { name: `允許送到 ${unallowed}` }).waitFor()
    await asks.filter({ hasText: '菜單草稿' }).getByRole('button', { name: '啟用' }).waitFor()
    await checkNoOverflow(page, '#main')
    const faded = await checkIconsOpaque(page)
    assert(faded.length === 0, faded.join(', '))
    await shot(page, 'waiting')
  })

  await step(page, '能一鍵決定的直接在這裡按，按完就不見', async () => {
    await asks.getByRole('button', { name: /^允許送到/ }).click()
    await until('two wait', async () => (await link.locator('.count').textContent()) === '2')
    await asks.filter({ hasText: '菜單草稿' }).getByRole('button', { name: '啟用' }).click()
    await until('one waits', async () => (await link.locator('.count').textContent()) === '1')
    await asks.getByRole('button', { name: '把第 2 版上線' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: /上線/ }).click()
    await main.getByText('沒有事等你處理。').waitFor()
    await dismissToasts(page)
    await until('only a dot is left', async () => (await link.locator('.new-dot').count()) === 1)
    assert((await link.locator('.count').count()) === 0, 'no number')
  })

  await step(page, '錯誤合成一項一項；按下去到紀錄，「知道了」之後不再列', async () => {
    await tab(/^錯誤/).click()
    const rows = main.locator('.change[data-what]')
    await until('both errors', async () => (await rows.count()) === 2)
    await rows.filter({ hasText: '「訂位」建置失敗' }).waitFor()
    await rows.filter({ hasText: '自動化「訂位通知」失敗' }).waitFor()
    await checkNoOverflow(page, '#main')
    await shot(page, 'errors')

    await rows.getByRole('link', { name: '「訂位」建置失敗' }).click()
    await page.waitForURL(/\/n\//)
    await page.getByText('建置失敗').first().waitFor()
    await page.goBack()
    await rows.getByRole('link', { name: '自動化「訂位通知」失敗' }).click()
    await page.waitForURL(/\/automation/)
    await page.getByRole('heading', { name: '訂位通知' }).waitFor()
    await page.goBack()

    await rows.getByRole('button', { name: '知道了：「訂位」建置失敗' }).click()
    await until('one left', async () => (await rows.count()) === 1)
    await main.getByRole('button', { name: '全部知道了' }).click()
    await main.getByText('沒有新的錯誤。').waitFor()
    await until('no mark', async () => (await link.locator('.count, .new-dot').count()) === 0)
    await page.reload()
    await main.getByText('沒有新的錯誤。').waitFor()
  })

  await step(
    page,
    '修改紀錄：所有專案、預設不含自己改的、有上次看到的線、可以載入更多、「紀錄」打開原本的紀錄',
    async () => {
      must(
        await tool(mcp, 'create_node', {
          ...{ projectId, basis: await basis(), parentId: null, kind: 'doc', title: '住宿清單', reason: '整理住宿' },
        }),
      )
      await create('doc', '自己的筆記')
      await tab(/^修改紀錄/).click()
      const rows = main.locator('.change')
      await rows.filter({ hasText: '住宿清單' }).first().waitFor()
      await rows.filter({ hasText: '京都旅行' }).first().waitFor()
      assert((await rows.filter({ hasText: '自己的筆記' }).count()) === 0, 'not what one did oneself')
      await main.getByRole('checkbox', { name: '包含我自己改的' }).check()
      await rows.filter({ hasText: '自己的筆記' }).first().waitFor()

      // Away, something new happens, and back: the line stands between.
      await main.getByRole('checkbox', { name: '包含我自己改的' }).uncheck()
      await tab(/^等你處理/).click()
      must(
        await tool(mcp, 'create_node', {
          ...{ projectId, basis: await basis(), parentId: null, kind: 'doc', title: '行前提醒', reason: '出發前' },
        }),
      )
      await tab(/^修改紀錄/).click()
      await main.getByText('上次看到這裡').waitFor()
      const order = await main.locator('.change-list > li').allTextContents()
      const line = order.indexOf('上次看到這裡')
      assert(order.findIndex((t) => t.includes('行前提醒')) < line, 'the new one is over the line')
      assert(order.findIndex((t) => t.includes('住宿清單')) > line, 'the old one is under it')
      await shot(page, 'changes')

      await rows
        .filter({ hasText: '行前提醒' })
        .getByRole('button', { name: /^看紀錄/ })
        .click()
      await page.waitForURL(/\/n\//)
      await page.getByRole('dialog').getByText('出發前').first().waitFor()
      await page.keyboard.press('Escape')

      for (let i = 0; i < 55; i++) await create('doc', `筆記 ${i}`)
      await page.goto(`${base}/notices?tab=changes`)
      await main.getByRole('checkbox', { name: '包含我自己改的' }).check()
      await until('a page', async () => (await rows.count()) === 50)
      await main.getByRole('button', { name: '載入更多' }).click()
      await until('the rest', async () => (await rows.count()) > 55)
    },
  )

  await step(page, '只能使用專案的人：看得到修改紀錄，看不到錯誤和別人要處理的事', async () => {
    await bob.page.goto(`${base}/notices`)
    await bob.page.getByText('沒有事等你處理。').waitFor()
    await bob.page.getByRole('tab', { name: /^錯誤/ }).click()
    await bob.page.getByText('沒有新的錯誤。').waitFor()
    await bob.page.getByRole('tab', { name: /^修改紀錄/ }).click()
    // The newest fifty are what others, to him, did: the owner's notes among them.
    await bob.page.locator('.change').filter({ hasText: '筆記 54' }).waitFor()
    assert((await bob.page.locator('.change').filter({ hasText: '菜單草稿' }).count()) === 0, 'not their project')
  })

  await step(page, '收起側邊欄和手機上看得到有事在等；窄畫面不撐破', async () => {
    must(await tool(mcp, 'create_project', { name: '伴手禮草稿', reason: '整理' }))
    await page.goto(`${base}/p/${projectId}`)
    await page.getByRole('button', { name: '收起側邊欄' }).click()
    await page.getByRole('button', { name: '京都旅行，切換專案和頁面，有事等你處理' }).locator('.new-dot').waitFor()
    await page.getByRole('button', { name: '展開側邊欄' }).click()

    const state = await context.storageState()
    for (const dark of [false, true]) {
      const phone = await viewer(browser, {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        storageState: state,
        colorScheme: dark ? 'dark' : 'light',
      })
      await phone.page.goto(`${base}/notices`)
      await phone.page.getByRole('button', { name: '打開側邊欄，有事等你處理' }).locator('.new-dot').waitFor()
      await phone.page.locator('.notices-project').filter({ hasText: '伴手禮草稿' }).waitFor()
      await checkNoOverflow(phone.page, '#main')
      await dismissToasts(phone.page)
      await shot(phone.page, dark ? 'mobile-dark' : 'mobile')
      await phone.page.getByRole('tab', { name: /^修改紀錄/ }).click()
      await phone.page.locator('.change').first().waitFor()
      await checkNoOverflow(phone.page, '#main')
      await shot(phone.page, dark ? 'mobile-changes-dark' : 'mobile-changes')
      await phone.context.close()
    }
    const night = await viewer(browser, { storageState: state, colorScheme: 'dark' })
    await night.page.goto(`${base}/notices`)
    await night.page.locator('.notices-project').first().waitFor()
    await shot(night.page, 'dark')
    await night.context.close()
  })
  await mcp.close()
  await bob.context.close()
} finally {
  await browser.close()
  await stopServer(server)
  service.stop(true)
  rmSync(work, { recursive: true, force: true })
}
finish()

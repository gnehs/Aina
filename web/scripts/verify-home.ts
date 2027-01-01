/**
 * The home page that took the place of the page of notifications (docs/decisions/90 and 76), in headless
 * Chromium against a real server, with a real MCP client and `git push`: what waits and what went wrong,
 * answered with one press; the changes of all projects; pins, put there from menus and reordered with a mouse,
 * the card's menu and a finger; the pages opened last; the old addresses; and a phone's width.
 *
 * Its two parts have a server each, at the same time: VERIFY_PORT and the one after it.
 *
 * Screenshots go to web/out/home/, the chosen ones to docs/decisions/assets/home*.png.
 * Exits non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify home     build, then check
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContextOptions, chromium, type Request } from 'playwright'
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
  signUp,
  startServer,
  startWorkspace,
  stopServer,
  tool,
} from './harness'

const PORT = Number(process.env.VERIFY_PORT ?? 3941)

const { step, track, openTab, shot, finish } = createScript({
  name: 'home',
  expected: /Failed to load resource|using link preload/,
  pictures: {
    home: 'home',
    'home-phone-dark': 'home-phone-dark',
    'home-quiet': 'home-quiet',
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

const work = mkdtempSync(join(tmpdir(), 'aina-verify-home-'))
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

async function notices() {
  const setup = await setupLink(server)
  const { page, context } = await viewer(browser)
  await page.goto(setup)
  await page.locator('input[name="username"]').fill('ann')
  await page.locator('input[name="displayName"]').fill('小安')
  await page.getByRole('button', { name: '建立並登入' }).click()
  await removeSamples(page)
  const sidebar = page.getByRole('navigation', { name: '側邊欄' })
  await sidebar.waitFor()
  const link = page.locator('.sidebar-home')
  const main = page.locator('#main')
  const asks = main.locator('.start-project')
  const errors = main.locator('.start-error')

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

  await step(page, '沒有事的時候：側邊欄沒有數字，首頁沒有「等你處理」這一塊', async () => {
    await link.click()
    await page.waitForURL(`${base}/`)
    await main.getByRole('heading', { name: '釘選' }).waitFor()
    assert((await main.getByRole('heading', { name: /^等你處理/ }).count()) === 0, 'no empty block')
    assert((await link.locator('.count').count()) === 0, 'nothing to mark')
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

    await until('three wait, two went wrong', async () => (await link.locator('.count').textContent()) === '5')
    assert((await link.getAttribute('aria-label')) === '首頁，5 件事等你處理', 'the link says how many')
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('option', { name: /首頁.*所有專案/ }).click()
    await page.waitForURL(`${base}/`)
    await asks.getByRole('region', { name: 'Rakazo 請你把「訂位」第 2 版上線' }).waitFor()
    await asks.getByRole('button', { name: `允許送到 ${unallowed}` }).waitFor()
    await asks.filter({ hasText: '菜單草稿' }).getByRole('button', { name: '啟用' }).waitFor()
    await checkNoOverflow(page, '#main')
    const faded = await checkIconsOpaque(page)
    assert(faded.length === 0, faded.join(', '))
    await shot(page, 'waiting')
  })

  await step(page, '能一鍵決定的直接在這裡按，按完就不見；剩下建置和自動化的錯誤', async () => {
    const count = (n: number) => until(`${n} left`, async () => (await link.locator('.count').textContent()) === `${n}`)
    await asks.getByRole('button', { name: /^允許送到/ }).click()
    await count(4)
    await asks.filter({ hasText: '菜單草稿' }).getByRole('button', { name: '啟用' }).click()
    await count(3)
    await asks.getByRole('button', { name: '把第 2 版上線' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: /上線/ }).click()
    await asks.first().waitFor({ state: 'detached' })
    await dismissToasts(page)
    await count(2)
  })

  await step(page, '錯誤一件一張卡，超過三件先收起；按下去到紀錄，「知道了」之後不再列', async () => {
    await until('both errors', async () => (await errors.count()) === 2)
    await errors.filter({ hasText: '「訂位」建置失敗' }).waitFor()
    await errors.filter({ hasText: '自動化「訂位通知」失敗' }).waitFor()
    for (const name of ['更新天氣', '整理收據', '寄出提醒']) {
      const made = await call<{ id: string }>(page, 'automation.save', {
        ...{ projectId, name, source: { kind: 'webhook' } },
        action: { kind: 'call', method: 'POST', url: `http://${allowed}/in`, body: '{}' },
      })
      await call(page, 'automation.run', { projectId, triggerId: made.id })
    }
    await until('five', async () => (await link.locator('.count').textContent()) === '5')
    await main.getByRole('button', { name: '顯示其他 2 個錯誤' }).waitFor()
    assert((await errors.count()) === 3, 'three are shown')
    await checkNoOverflow(page, '#main')
    await shot(page, 'errors')
    await main.getByRole('button', { name: '顯示其他 2 個錯誤' }).click()
    await until('all five', async () => (await errors.count()) === 5)

    await errors.getByRole('link', { name: '「訂位」建置失敗' }).click()
    await page.waitForURL(/\/n\//)
    await page.getByText('建置失敗').first().waitFor()
    await page.goBack()
    // Coming back, they are folded again.
    await main.getByRole('button', { name: '顯示其他 2 個錯誤' }).click()
    await errors.getByRole('link', { name: '自動化「訂位通知」失敗' }).click()
    await page.waitForURL(/\/automation/)
    await page.getByRole('heading', { name: '訂位通知' }).waitFor()
    await page.goBack()
    await main.getByRole('button', { name: '顯示其他 2 個錯誤' }).click()

    await errors.getByRole('button', { name: '知道了：「訂位」建置失敗' }).click()
    await until('four left', async () => (await link.locator('.count').textContent()) === '4')
    await main.getByRole('button', { name: '全部知道了' }).click()
    await main.getByRole('heading', { name: /^等你處理/ }).waitFor({ state: 'detached' })
    await until('no mark', async () => (await link.locator('.count').count()) === 0)
    await page.reload()
    await main.getByRole('heading', { name: '釘選' }).waitFor()
    assert((await errors.count()) === 0, 'they stay said')
  })

  await step(page, '讀不到通知時說出來，可以再試一次', async () => {
    await page.route('**/api/actions/notices.current', (route) => route.fulfill({ status: 500, body: '' }))
    await page.reload()
    await main.getByText('讀不到通知。').waitFor()
    await page.unroute('**/api/actions/notices.current')
    await main.getByRole('button', { name: '再試一次' }).click()
    await main.getByText('讀不到通知。').waitFor({ state: 'detached' })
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
      await main.getByRole('link', { name: '看全部改動' }).click()
      await page.waitForURL(`${base}/changes`)
      const rows = main.locator('.change')
      await rows.filter({ hasText: '住宿清單' }).first().waitFor()
      await rows.filter({ hasText: '京都旅行' }).first().waitFor()
      assert((await rows.filter({ hasText: '自己的筆記' }).count()) === 0, 'not what one did oneself')
      await main.getByRole('checkbox', { name: '包含我自己改的' }).check()
      await rows.filter({ hasText: '自己的筆記' }).first().waitFor()

      // Away, something new happens, and back: the line stands between.
      await main.getByRole('checkbox', { name: '包含我自己改的' }).uncheck()
      await page.goBack()
      await page.waitForURL(`${base}/`)
      must(
        await tool(mcp, 'create_node', {
          ...{ projectId, basis: await basis(), parentId: null, kind: 'doc', title: '行前提醒', reason: '出發前' },
        }),
      )
      await main.getByRole('link', { name: '看全部改動' }).click()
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
      await page.goto(`${base}/changes`)
      await main.getByRole('checkbox', { name: '包含我自己改的' }).check()
      await until('a page', async () => (await rows.count()) === 50)
      await main.getByRole('button', { name: '載入更多' }).click()
      await until('the rest', async () => (await rows.count()) > 55)
    },
  )

  await step(page, '只能使用專案的人：看得到修改紀錄，看不到錯誤和別人要處理的事', async () => {
    await bob.page.goto(base)
    await bob.page.getByRole('heading', { name: '釘選' }).waitFor()
    assert((await bob.page.getByRole('heading', { name: /^等你處理/ }).count()) === 0, 'nothing of theirs waits')
    await bob.page.goto(`${base}/changes`)
    // The newest fifty are what others, to him, did: the owner's notes among them.
    await bob.page.locator('.change').filter({ hasText: '筆記 54' }).waitFor()
    assert((await bob.page.locator('.change').filter({ hasText: '菜單草稿' }).count()) === 0, 'not their project')
  })

  await step(page, '收起側邊欄和手機上看得到有事在等', async () => {
    must(await tool(mcp, 'create_project', { name: '伴手禮草稿', reason: '整理' }))
    await page.goto(`${base}/p/${projectId}`)
    await page.getByRole('button', { name: '收起側邊欄' }).click()
    await page.getByRole('button', { name: '京都旅行，切換專案和頁面，有事等你處理' }).locator('.new-dot').waitFor()
    await page.getByRole('button', { name: '展開側邊欄' }).click()

    const phone = await viewer(browser, { ...narrow, storageState: await context.storageState() })
    await phone.page.goto(base)
    await phone.page.getByRole('button', { name: '打開側邊欄，有事等你處理' }).locator('.new-dot').waitFor()
    await phone.page.locator('.start-project').filter({ hasText: '伴手禮草稿' }).waitFor()
    await checkNoOverflow(phone.page, '#main')
    await phone.page.goto(`${base}/changes`)
    await phone.page.locator('.change').first().waitFor()
    await checkNoOverflow(phone.page, '#main')
    await shot(phone.page, 'changes-phone')
    await phone.context.close()
  })
  await mcp.close()
  await bob.context.close()
}

async function pins(step: ReturnType<typeof track>) {
  const {
    base,
    setup,
    browser: own,
    stop,
  } = await startWorkspace(PORT + 1, {
    env: { AINA_BROWSER: 'off', AINA_TERMINAL: 'off', AINA_AUTOMATION_ALLOW_PRIVATE: allowed },
  })
  const { page, context } = await viewer(own)
  await signUp(page, setup)
  const main = page.locator('#main')
  const link = page.locator('.sidebar-home')
  const cards = main.locator('.start-pins > li')
  const titles = () => main.locator('.start-pins .thumb-name').allTextContents()
  const order = (...names: string[]) => until(names.join(), async () => (await titles()).join() === names.join())

  const project = async (name: string) => (await call<{ id: string }>(page, 'projects.create', { name })).id
  const create = async (projectId: string, kind: string, title: string) => {
    const { basis } = await call<{ basis: number }>(page, 'projects.get', { projectId })
    const made = { projectId, basis, parentId: null, kind, title }
    return (await call<{ id: string }>(page, 'tree.create_node', made)).id
  }
  const basisOf = async (projectId: string) =>
    (await call<{ basis: number }>(page, 'projects.get', { projectId })).basis

  await step(page, '什麼都沒釘、沒有事在等：一句話說怎麼釘，沒打開過就沒有「最近打開」', async () => {
    await project('讀書會')
    await page.goto(base)
    await main.getByText('就會出現在這裡').waitFor()
    assert((await cards.count()) === 0, 'no empty cards')
    await main.getByRole('region', { name: '專案' }).getByRole('link', { name: '讀書會' }).waitFor()
    assert((await main.getByRole('heading').count()) === 3, 'the hidden title, the pins and the projects')
    assert((await link.getAttribute('aria-current')) === 'page', 'the row of the home page is the one')
    await checkNoOverflow(page, '#main')
    await shot(page, 'home-quiet')
  })

  /** The menu of a row of the sidebar, opened as a right click opens it. */
  const rowMenu = (name: string) =>
    page.locator('.sidebar [role="treeitem"]').filter({ hasText: name }).first().click({ button: 'right' })
  await step(page, '從側邊欄的 ⋯、頁面自己的 ⋯、併成一列的專案的 ⋯ 釘選', async () => {
    const trip = await project('京都旅行')
    const doc = await create(trip, 'doc', '住宿比較')
    await call(page, 'doc.insert_blocks', {
      ...{ projectId: trip, nodeId: doc, afterBlockId: null, basis: await basisOf(trip) },
      markdown: '## 第一晚\n\n京都車站附近的兩間。\n\n- 走路五分鐘\n- 有寄放行李',
    })
    const list = await create(trip, 'database', '採買清單')
    const camp = await project('週末露營')
    const app = await create(camp, 'app', '行程表')

    await page.goto(`${base}/p/${trip}/n/${doc}`)
    await rowMenu('住宿比較')
    await page.getByRole('menuitem', { name: '釘到首頁' }).click()
    await page.getByText('已把「住宿比較」釘到首頁').waitFor()

    await page.goto(`${base}/p/${trip}/n/${list}`)
    const own = page.locator('#main, header, aside').getByRole('button', { name: '「採買清單」的動作' })
    if (!(await own.first().isVisible())) await page.getByRole('button', { name: '詳細資訊' }).first().click()
    await own.first().click()
    await page.getByRole('menuitem', { name: '釘到首頁' }).click()
    await page.getByText('已把「採買清單」釘到首頁').waitFor()

    await page.goto(`${base}/p/${camp}/n/${app}`)
    await rowMenu('週末露營')
    await page.getByRole('menuitem', { name: '釘到首頁' }).click()
    await page.getByText('已把「行程表」釘到首頁').waitFor()
    await dismissToasts(page)

    await link.click()
    await order('住宿比較', '採買清單', '行程表')
    assert((await main.locator('.start-pin-of').allTextContents()).join() === '京都旅行,京都旅行,週末露營', 'projects')
  })

  const more = (name: string) => main.getByRole('button', { name: `「${name}」的動作` })
  const choose = async (name: string, item: string) => {
    await cards.filter({ hasText: name }).hover()
    await more(name).click()
    await page.getByRole('menuitem', { name: item }).click()
  }

  await step(page, '排順序：卡片的 ⋯、鍵盤、滑鼠拖；換一頁回來還是這樣', async () => {
    await choose('住宿比較', '往後移')
    await order('採買清單', '住宿比較', '行程表')
    // The focus comes back a moment after the card has moved, and would take the next key elsewhere.
    await until('the focus went with it', () => more('住宿比較').evaluate((el) => el === document.activeElement))
    await more('行程表').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: '往前移' }).focus()
    await page.keyboard.press('Enter')
    await order('採買清單', '行程表', '住宿比較')
    await until('the focus went with the card', () => more('行程表').evaluate((el) => el === document.activeElement))

    const from = await cards.nth(0).locator('.thumb-frame').boundingBox()
    const to = await cards.nth(2).locator('.thumb-frame').boundingBox()
    assert(from && to, 'both cards are drawn')
    await page.mouse.move(from.x + 40, from.y + 40)
    await page.mouse.down()
    await page.mouse.move(to.x + 40, to.y + 40, { steps: 12 })
    await page.mouse.up()
    await order('行程表', '住宿比較', '採買清單')
    assert(new URL(page.url()).pathname === '/', 'the press that ends a drag opens nothing')
    await page.reload()
    await order('行程表', '住宿比較', '採買清單')
  })

  await step(page, '取消釘選；最近打開列出剛看過的頁和時間', async () => {
    await choose('採買清單', '取消釘選')
    await order('行程表', '住宿比較')
    const rows = main.locator('.start-list li')
    await until('three pages', async () => (await rows.count()) === 3)
    assert((await rows.first().textContent())?.includes('行程表'), 'the newest first')
    assert((await rows.locator('time').count()) === 3, 'each says when')
    await choose('行程表', '打開')
    await page.waitForURL(/\/n\//)
    await page.goBack()
    await order('行程表', '住宿比較')

    // For the picture: one more card, and something that went wrong.
    const { projects } = await call<{ projects: { id: string; name: string }[] }>(page, 'projects.list', {})
    const club = projects.find((p) => p.name === '讀書會')?.id ?? ''
    const notes = await create(club, 'doc', '讀書筆記')
    await call(page, 'doc.insert_blocks', {
      ...{ projectId: club, nodeId: notes, afterBlockId: null, basis: await basisOf(club) },
      markdown: '## 第三章\n\n作者用三個例子說明習慣怎麼養成。\n\n- 從很小的動作開始\n- 固定時間和地點',
    })
    await call(page, 'pins.add', { projectId: club, nodeId: notes })
    const weather = await call<{ id: string }>(page, 'automation.save', {
      ...{ projectId: club, name: '每天更新天氣', source: { kind: 'webhook' } },
      action: { kind: 'call', method: 'POST', url: `http://${allowed}/in`, body: '{}' },
    })
    await call(page, 'automation.run', { projectId: club, triggerId: weather.id })
    await page.reload()
    await main.locator('.start-error').waitFor()
    await order('行程表', '住宿比較', '讀書筆記')
    await main.getByText('固定時間和地點').waitFor()
    const faded = await checkIconsOpaque(page)
    assert(faded.length === 0, faded.join(', '))
    await checkNoOverflow(page, '#main')
    const card = await cards.first().boundingBox()
    const of = await cards.first().locator('.start-pin-of').boundingBox()
    const name = await cards.first().locator('.thumb-name').boundingBox()
    assert(card && of && name && of.y >= name.y + name.height && card.width > 150, 'the project stands under the name')
    await shot(page, 'home')
  })

  await step(page, '別處改名或刪掉，開著的首頁跟著變；別的專案的縮圖不重讀，閒著只問有沒有變', async () => {
    const { projects } = await call<{ projects: { id: string; name: string }[] }>(page, 'projects.list', {})
    const idOf = (name: string) => projects.find((p) => p.name === name)?.id ?? ''
    const club = idOf('讀書會')
    const other = await viewer(own, { storageState: await context.storageState() })
    await other.page.goto(`${base}/healthz`)
    const { tree } = await call<{ tree: { id: string; title: string }[] }>(other.page, 'projects.get', {
      projectId: club,
    })
    const nodeId = tree.find((n) => n.title === '讀書筆記')?.id

    const asked: { action: string; body: string }[] = []
    const note = (r: Request) => {
      const action = r.url().split('/api/actions/')[1]
      if (action) asked.push({ action, body: r.postData() ?? '' })
    }
    const doomed = await create(club, 'doc', '要刪掉的')
    await call(page, 'pins.add', { projectId: club, nodeId: doomed })
    const round = () => page.waitForResponse((r) => r.url().endsWith('/projects.versions'))
    await page.goto(base)
    await order('行程表', '住宿比較', '讀書筆記', '要刪掉的')
    await main.getByText('固定時間和地點').waitFor()
    await main.getByText('京都車站附近').waitFor()
    await round()
    page.on('request', note)
    await round()
    await round()
    const idle = asked.filter((a) => a.action !== 'projects.versions').map((a) => a.action)
    assert(!idle.length, `an idle home page asks ${idle.join()}`)

    const basis = await basisOf(club)
    await call(other.page, 'tree.rename_node', { projectId: club, basis, nodeId, title: '讀書心得' })
    await order('行程表', '住宿比較', '讀書心得', '要刪掉的')
    await main.locator('.start-list li').filter({ hasText: '採買清單' }).waitFor()
    const elsewhere = asked.filter(
      (a) => a.action !== 'home.read' && a.action !== 'projects.versions' && a.body.includes(idOf('京都旅行')),
    )
    assert(!elsewhere.length, `read again though nothing changed there: ${elsewhere.map((a) => a.action).join()}`)

    const gone = { projectId: club, basis: await basisOf(club), nodeId: doomed }
    await call(other.page, 'tree.delete_node', gone)
    await order('行程表', '住宿比較', '讀書心得')
    await call(other.page, 'tree.rename_node', {
      projectId: club,
      basis: await basisOf(club),
      nodeId,
      title: '讀書筆記',
    })
    await order('行程表', '住宿比較', '讀書筆記')
    page.off('request', note)
    await other.context.close()
  })

  await step(page, '什麼都沒打開過的瀏覽器：列出使用中的專案，照側邊欄的順序，按下去和那一列一樣', async () => {
    const { cookies } = await context.storageState()
    for (const [name, options] of [
      ['home-new-phone', narrow],
      ['home-new', {}],
    ] as const) {
      const fresh = await viewer(own, { ...options, storageState: { cookies, origins: [] } })
      await fresh.page.goto(base)
      const listed = fresh.page.locator('#main').getByRole('region', { name: '專案' }).getByRole('link')
      await listed.first().waitFor()
      assert((await listed.allTextContents()).join() === '讀書會,京都旅行,週末露營', 'in the sidebar’s order')
      assert((await fresh.page.getByRole('region', { name: '最近打開' }).count()) === 0, 'nothing opened yet')
      await checkNoOverflow(fresh.page, '#main')
      await dismissToasts(fresh.page)
      await shot(fresh.page, name)
      // The project whose only top page is an app opens the app.
      await listed.filter({ hasText: '週末露營' }).click()
      await fresh.page.waitForURL(/\/n\//)
      await fresh.context.close()
    }
  })

  await step(page, '舊網址換到新的位置，不多一步上一頁', async () => {
    await page.goto(`${base}/changes`)
    for (const [old, now] of [
      ['/notices', '/'],
      ['/notices?tab=errors', '/'],
      ['/notices?tab=changes', '/changes'],
    ] as const) {
      await page.goto(`${base}${old}`)
      await page.waitForURL(`${base}${now}`)
      await page.goBack()
      await page.waitForURL(`${base}/changes`)
    }
    await main.getByRole('checkbox', { name: '包含我自己改的' }).waitFor()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('option', { name: /修改紀錄.*所有專案/ }).waitFor()
    await page.keyboard.press('Escape')
  })

  await step(page, '手機：兩欄，長按拖動，長按不動打開選單，深色', async () => {
    for (const name of ['京都旅行', '週末露營']) {
      const { projects } = await call<{ projects: { id: string; name: string }[] }>(page, 'projects.list', {})
      const projectId = projects.find((p) => p.name === name)?.id ?? ''
      const id = await create(projectId, 'doc', name === '京都旅行' ? '行前提醒' : '裝備清單')
      await call(page, 'pins.add', { projectId, nodeId: id })
    }
    const phone = await viewer(own, { ...narrow, storageState: await context.storageState(), colorScheme: 'dark' })
    const cdp = await phone.context.newCDPSession(phone.page)
    await phone.page.goto(base)
    const small = phone.page.locator('.start-pins > li')
    await until('five cards', async () => (await small.count()) === 5)
    const boxes = await Promise.all([0, 1, 2].map((i) => small.nth(i).boundingBox()))
    const [first, second, third] = boxes
    assert(first && second && third, 'drawn')
    assert(Math.abs(first.y - second.y) < 2 && third.y > first.y + 50, 'two to a row')
    await checkNoOverflow(phone.page, '#main')
    await dismissToasts(phone.page)
    await shot(phone.page, 'home-phone-dark')

    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    const names = () => small.locator('.thumb-name').allTextContents()
    const before = await names()
    await touch('touchStart', first.x + 60, first.y + 40)
    await small.first().and(phone.page.locator('[data-lifted]')).waitFor()
    for (let i = 1; i <= 8; i++) await touch('touchMove', first.x + 60 + ((second.x - first.x) * i) / 8, first.y + 40)
    await touch('touchEnd')
    await until('swapped', async () => (await names()).slice(0, 2).join() === [before[1], before[0]].join())
    assert(new URL(phone.page.url()).pathname === '/', 'nothing opened')

    await touch('touchStart', first.x + 60, first.y + 40)
    await small.first().and(phone.page.locator('[data-lifted]')).waitFor()
    await touch('touchEnd')
    await phone.page.getByRole('menuitem', { name: '取消釘選' }).waitFor()
    assert(new URL(phone.page.url()).pathname === '/', 'nothing opened')
    await shot(phone.page, 'home-phone-menu')
    await phone.context.close()

    for (const [name, options] of [
      ['home-dark', { colorScheme: 'dark' }],
      ['home-phone', narrow],
    ] as const) {
      const other = await viewer(own, { ...options, storageState: await context.storageState() })
      await other.page.goto(base)
      await other.page.getByText('固定時間和地點').waitFor()
      await checkNoOverflow(other.page, '#main')
      await dismissToasts(other.page)
      await shot(other.page, name)
      await other.context.close()
    }
  })

  await own.close()
  await stop()
}

/** A phone. */
const narrow: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }

try {
  await Promise.all([notices(), pins(track())])
} finally {
  await browser.close()
  await stopServer(server)
  service.stop(true)
  rmSync(work, { recursive: true, force: true })
}
finish()

/**
 * Sharing and agents in headless Chromium against a real server, with a real MCP client: 小安 shares a
 * project with 小明 as 檢視 and then 使用, creates an agent, lets it into the project, issues a token
 * limited to that project, and an MCP client from @modelcontextprotocol/sdk connects over HTTP with it,
 * lists tools, reads the tree and creates a node with a reason. The browser shows the node and the
 * agent's reason in the change list; a revoked token
 * fails on the next call; a removed member loses the project on the next action. 小明 is told who added
 * him; he cannot bring his own agent until 小安 allows member agents, nor bring it back after 小安 takes
 * it out; the agent reading the log over MCP gets no member's name. Screenshots go to
 * web/out/members/, the chosen ones to docs/decisions/assets/members-*.png. The MCP calls and answers
 * are written to web/out/members/mcp.log. Exits non-zero on any failed step or console error.
 *
 *   bun run --cwd web verify     build, then check (this runs after scripts/verify-auth.ts)
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type Browser, chromium, type Locator, type Page } from 'playwright'
import { checkIconsOpaque, dismissToasts, removeSamples, takePicture } from './harness'
import { agentRow, closeSettings, createAgent, invitePerson, issueToken, openAgent, pickMore } from './settings'

const WEB = new URL('..', import.meta.url).pathname
const REPO = join(WEB, '..')
const OUT = join(WEB, 'out', 'members')
const MCP_LOG = join(OUT, 'mcp.log')
const ASSETS = process.env.VERIFY_PICTURES ? join(REPO, 'docs/decisions/assets') : join(REPO, 'web/out/for-docs')
const PORT = Number(process.env.VERIFY_PORT ?? 3917) + 3
const BASE = `http://localhost:${PORT}`
// Test values for a throwaway data folder.
const MING = { username: 'ming', displayName: '小明', password: 'verify-only-password-3' }
const PROJECT = '家庭旅行'
const AGENT = 'Rakazo'

/** Statuses the app gets on purpose: no login yet, an unknown username, a viewer's write, a project 小明 can no longer see. */
const EXPECTED_HTTP = /Failed to load resource: the server responded with a status of (401|403|404|409)/

const PUBLISH: Record<string, string> = {
  'share-dialog': 'members-share',
  'ming-added-notice': 'members-added-notice',
  'share-private': 'members-agents-private',
  'ming-view-only': 'members-view-only',
  'agents-issued': 'members-token-issued',
  'agents-tokens': 'members-tokens',
  'changes-agent': 'members-agent-change',
  'ming-removed': 'members-removed',
  'share-one-agent': 'members-share-one-agent',
  'agents-one-project': 'members-agents-one-project',
  'share-mobile-dark': 'members-share-mobile-dark',
  'agents-mobile-dark': 'members-agents-mobile-dark',
}

type StepResult = { step: string; ok: boolean; detail?: string }

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

function startServer(dataDir: string): { proc: ChildProcess; setupLink: Promise<string> } {
  const proc = spawn('bun', ['server/src/main.ts'], {
    cwd: REPO,
    env: { ...process.env, AINA_DATA: dataDir, PORT: String(PORT), AINA_ORIGIN: BASE },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  const setupLink = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no setup link in the startup log:\n${log}`)), 15000)
    const onData = (chunk: Buffer) => {
      log += chunk.toString()
      const m = log.match(/https?:\/\/\S+\/auth\/setup\/\S+/)
      if (m) {
        clearTimeout(timer)
        resolve(m[0])
      }
    }
    proc.stdout?.on('data', onData)
    proc.stderr?.on('data', onData)
  })
  return { proc, setupLink }
}

type Viewer = { page: Page; close: () => Promise<void> }
const consoleErrors: string[] = []
let expectedHttp = 0

async function open(browser: Browser, opts: { scheme?: 'light' | 'dark'; mobile?: boolean } = {}): Promise<Viewer> {
  const mobile = opts.mobile ?? false
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 860 },
    colorScheme: opts.scheme ?? 'light',
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: 1,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
  })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  const page = await context.newPage()
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warning') return
    if (EXPECTED_HTTP.test(m.text())) expectedHttp++
    else consoleErrors.push(`${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))
  return { page, close: () => context.close() }
}

const shot = (page: Page, name: string) => takePicture(page, join(OUT, `${name}.png`), 250)

/** No horizontal scrolling at this width: everything wraps inside the viewport. */
async function checkNoOverflow(page: Page, selector: string): Promise<void> {
  const over = await page.evaluate((sel) => {
    const out: string[] = []
    for (const root of document.querySelectorAll(sel)) {
      for (const el of root.querySelectorAll('*')) {
        const r = el.getBoundingClientRect()
        if (r.width && r.right > window.innerWidth + 1) out.push(`${el.tagName.toLowerCase()}.${el.className}`)
      }
    }
    return out.slice(0, 5)
  }, selector)
  assert(over.length === 0, `overflows the viewport: ${over.join(', ')}`)
}

async function signedIn(page: Page) {
  await page.getByRole('navigation', { name: '側邊欄' }).waitFor()
}

/** One action through the same endpoint the app uses, as the signed-in person. */
async function call(page: Page, name: string, input: unknown): Promise<{ status: number; body: string }> {
  return page.evaluate(
    async ([n, i]) => {
      const r = await fetch(`/api/actions/${n}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(i),
      })
      return { status: r.status, body: await r.text() }
    },
    [name, input] as const,
  )
}

function logMcp(label: string, value: unknown) {
  appendFileSync(MCP_LOG, `## ${label}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n\n`)
}

async function connect(url: string, token: string): Promise<Client> {
  const client = new Client({ name: 'aina-verify', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'aina-verify/1.0' } },
  })
  await client.connect(transport)
  return client
}

type ToolText = { content: { type: string; text: string }[]; isError?: boolean }
async function tool(client: Client, name: string, args: Record<string, unknown>) {
  const r = (await client.callTool({ name, arguments: args })) as ToolText
  const text = r.content.map((c) => c.text).join('')
  logMcp(`callTool ${name} ${JSON.stringify(args)}`, text)
  return { isError: r.isError ?? false, outcome: JSON.parse(text) }
}

async function until(holds: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 100; i++) {
    if (await holds()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`never: ${what}`)
}

const steps: StepResult[] = []
let broken = false
async function step(name: string, fn: () => Promise<void>) {
  if (broken) {
    steps.push({ step: name, ok: false, detail: 'skipped after an earlier failure' })
    return
  }
  try {
    await fn()
    steps.push({ step: name, ok: true })
  } catch (e) {
    broken = true
    steps.push({ step: name, ok: false, detail: (e as Error).message.replace(/\s+/g, ' ').slice(0, 300) })
  }
}

const dataDir = mkdtempSync(join(tmpdir(), 'aina-verify-members-'))
const server = startServer(dataDir)
let failed = false
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
try {
  const setup = await server.setupLink
  const browser = await chromium.launch({ args: ['--proxy-server=direct://'] })
  const ann = await open(browser)
  const ming = await open(browser)
  let projectId = ''
  let projectUrl = ''
  let mcpUrl = ''
  let token = ''
  let mcp: Client | null = null

  /** The control of one agent here, in the project's settings and in 設定 alike. */
  const oneAgent = (root: Locator, agent: string) =>
    root.getByRole('combobox', { name: `「${agent}」在「${PROJECT}」的權限` })
  const saved = `已更新「${AGENT}」在「${PROJECT}」的權限`
  const reachOf = async (page: Page, agent = AGENT) => {
    await page.goto(`${BASE}/agents`)
    await openAgent(page, agent)
    const row = agentRow(page, agent)
    await row.getByText('各專案的權限').click()
    return oneAgent(row, agent)
  }

  const shareDialog = (page: Page) => page.getByRole('dialog', { name: /^「.*」的設定$/ })
  const openShare = async (page: Page) => {
    await page.getByRole('button', { name: '成員與分享' }).click()
    await shareDialog(page).getByRole('list', { name: '成員' }).waitFor()
  }

  await step('小安建立帳號，邀請小明，小明用密碼加入', async () => {
    await ann.page.goto(setup)
    await ann.page.locator('input[name="username"]').fill('ann')
    await ann.page.locator('input[name="displayName"]').fill('小安')
    await ann.page.getByRole('button', { name: '建立並登入' }).click()
    await removeSamples(ann.page)
    await signedIn(ann.page)
    const invite = await invitePerson(ann.page, MING.username)
    await ming.page.goto(invite)
    await ming.page.locator('input[name="displayName"]').fill(MING.displayName)
    await ming.page.locator('input[name="password"]').fill(MING.password)
    await ming.page.getByRole('button', { name: '用密碼建立帳號' }).click()
    await removeSamples(ming.page)
    await signedIn(ming.page)
  })

  await step('小安建立專案和兩個節點', async () => {
    await closeSettings(ann.page)
    await signedIn(ann.page)
    await ann.page.getByRole('button', { name: '新增專案' }).click()
    const dialog = ann.page.getByRole('dialog', { name: '新增專案' })
    await dialog.getByLabel('專案名稱').fill(PROJECT)
    await dialog.getByRole('button', { name: '建立' }).click()
    await ann.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
    projectUrl = ann.page.url()
    projectId = projectUrl.split('/p/')[1]?.split('/')[0] ?? ''
    assert(projectId.startsWith('prj_'), `project id from the address: ${projectUrl}`)
    for (const title of ['行程', '私人筆記']) {
      const got = JSON.parse((await call(ann.page, 'projects.get', { projectId })).body)
      const r = await call(ann.page, 'tree.create_node', {
        projectId,
        basis: got.value.basis,
        parentId: null,
        kind: 'doc',
        title,
      })
      assert(r.status === 200, `created ${title}: ${r.body}`)
    }
    await ann.page.reload()
    await ann.page.getByRole('link', { name: '私人筆記' }).first().waitFor()
  })

  await step('小安在「成員與分享」把小明加為「檢視」', async () => {
    await ann.page.getByRole('button', { name: `換「${PROJECT}」的圖示` }).click()
    const picker = ann.page.getByRole('dialog', { name: '選擇圖示' })
    await picker.getByRole('searchbox').fill('行李')
    await picker.getByRole('group', { name: '搜尋結果' }).getByRole('option', { name: 'suitcase', exact: true }).click()
    await picker.waitFor({ state: 'hidden' })
    await ann.page.locator('.tree-row[data-kind="project"] svg[data-icon="suitcase"]').waitFor()
    await openShare(ann.page)
    const dialog = shareDialog(ann.page)
    await dialog.getByRole('combobox', { name: '帳號名稱' }).fill('nobody')
    await dialog.getByRole('button', { name: '加入' }).click()
    await dialog.getByRole('alert').getByText('沒有這個帳號').waitFor()
    await dialog.getByRole('combobox', { name: '帳號名稱' }).fill(MING.displayName)
    await dialog.getByRole('button', { name: '加入' }).click()
    await dialog.getByRole('alert').getByText(`沒有「${MING.displayName}」這個帳號`).waitFor()
    await dialog.getByRole('combobox', { name: '帳號名稱' }).fill(MING.username)
    await dialog.getByRole('combobox', { name: '角色' }).selectOption('view')
    await dialog.getByRole('button', { name: '加入' }).click()
    const row = dialog.getByRole('list', { name: '成員' }).getByRole('listitem').filter({ hasText: MING.displayName })
    await row.waitFor()
    assert(
      (await row.getByRole('combobox', { name: `${MING.displayName}的角色` }).inputValue()) === 'view',
      'listed as view',
    )
    await dismissToasts(ann.page)
    const bad = await checkIconsOpaque(ann.page)
    assert(bad.length === 0, bad.join('; '))
    await shot(ann.page, 'share-dialog')
  })

  await step('小明下次打開時看到誰把他加進哪個專案，按打開就進專案，不再出現', async () => {
    await ming.page.reload()
    await signedIn(ming.page)
    const notice = ming.page.locator('.aina-toast').filter({ hasText: `小安把你加進了「${PROJECT}」` })
    await notice.waitFor()
    await notice.getByText('你的角色是「檢視」').waitFor()
    await shot(ming.page, 'ming-added-notice')
    await notice.getByRole('button', { name: '打開' }).click()
    await ming.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
    await notice.waitFor({ state: 'detached' })
    await ming.page.reload()
    await signedIn(ming.page)
    await ming.page.waitForTimeout(800)
    assert((await ming.page.locator('.aina-toast').filter({ hasText: '把你加進了' }).count()) === 0, 'notice gone')
  })

  await step('小明看得到專案，但不能改', async () => {
    await ming.page.getByRole('treeitem', { name: PROJECT }).first().click()
    await ming.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
    await ming.page.getByText('你只能檢視').waitFor()
    assert(
      (await ming.page
        .getByRole('main')
        .getByRole('button', { name: /^在「.*」裡面新增$/ })
        .count()) === 0,
      'no add buttons for a viewer',
    )
    const got = JSON.parse((await call(ming.page, 'projects.get', { projectId })).body)
    const r = await call(ming.page, 'tree.create_node', {
      projectId,
      basis: got.value.basis,
      parentId: null,
      kind: 'doc',
      title: '偷改',
    })
    assert(r.status !== 200, `a viewer cannot create: ${r.status} ${r.body}`)
    await openShare(ming.page)
    const dialog = shareDialog(ming.page)
    await dialog.getByRole('list', { name: '成員' }).getByText('擁有者').waitFor()
    assert((await dialog.getByRole('combobox', { name: '帳號名稱' }).count()) === 0, 'only the owner adds people')
    await shot(ming.page, 'ming-view-only')
    await dialog.getByRole('button', { name: '關閉' }).click()
  })

  await step('小安把小明升為「使用」，小明可以新增文件', async () => {
    const dialog = shareDialog(ann.page)
    await dialog.getByRole('combobox', { name: `${MING.displayName}的角色` }).selectOption('use')
    await ann.page.getByText(`${MING.displayName}現在是「使用」`).first().waitFor()
    await dialog.getByRole('button', { name: '關閉' }).click()
    await ming.page.reload()
    await ming.page
      .getByRole('main')
      .getByRole('button', { name: /^在「.*」裡面新增$/ })
      .click()
    await ming.page.getByRole('menuitem', { name: '文件', exact: true }).click()
    const title = ming.page.locator('.page-title-input')
    await title.waitFor()
    await title.fill('小明的備忘')
    await title.press('Enter')
    await ming.page.getByRole('heading', { name: '小明的備忘', level: 1 }).waitFor()
  })

  const mingsAgent = '小明的助理'
  const mingSees = async () =>
    (await tool(mingMcp, 'list_projects', {})).outcome.value.projects.some((p: { name: string }) => p.name === PROJECT)
  let mingMcp: Client
  /** What 小安 sets for every agent in the project, in 成員與分享. */
  const setAccess = async (to: string, said: string) => {
    await openShare(ann.page)
    await shareDialog(ann.page)
      .getByRole('radio', { name: new RegExp(`^${to}`) })
      .click()
    await ann.page.getByText(said).first().waitFor()
    await dismissToasts(ann.page)
  }

  await step('擁有者沒開放前，小明的 AI 夥伴進不來，分享視窗說明找誰', async () => {
    await ming.page.goto(projectUrl)
    await openShare(ming.page)
    await shareDialog(ming.page).getByText('你的 AI 夥伴還進不來。需要的話，請小安在這裡打開').waitFor()
    await shot(ming.page, 'ming-agents-closed')
    await shareDialog(ming.page).getByRole('button', { name: '關閉' }).click()
    await createAgent(ming.page, mingsAgent)
    const { agents } = JSON.parse((await call(ming.page, 'agents.list', {})).body).value
    const wanted = { agentId: agents[0]?.id, name: null, expiresAt: null }
    const issued = JSON.parse((await call(ming.page, 'agents.issue_token', wanted)).body).value
    mingMcp = await connect(issued.mcpUrl, issued.token)
    assert(!(await mingSees()), 'the project does not exist for his agent')
  })

  await step('小安打開「成員可以帶自己的 AI 夥伴進來」，小明的 AI 夥伴就看得到', async () => {
    await ann.page.goto(projectUrl)
    await openShare(ann.page)
    const dialog = shareDialog(ann.page)
    await dialog.getByRole('switch', { name: /成員可以帶自己的 AI 夥伴進來/ }).click()
    await ann.page.getByText('成員現在可以帶自己的 AI 夥伴進來').first().waitFor()
    await dialog.getByRole('button', { name: '關閉' }).click()
    assert(await mingSees(), 'his agent sees it now')

    // While he may only view, his agent only reads, and both places say so.
    const { members } = JSON.parse((await call(ann.page, 'members.list', { projectId })).body).value
    const setRole = async (role: 'view' | 'use') => {
      const r = await call(ann.page, 'members.set_role', { projectId, userId: members[0]?.userId, role })
      assert(r.status === 200, `role set to ${role}: ${r.body}`)
    }
    const onlyReads = async (control: Locator, where: string) => {
      await control.waitFor()
      assert((await control.inputValue()) === 'read', `a viewer's agent reads, ${where}`)
      assert(await control.locator('option[value="write"]').isDisabled(), `no write for a viewer, ${where}`)
    }
    await setRole('view')
    await ming.page.goto(projectUrl)
    await openShare(ming.page)
    await onlyReads(oneAgent(shareDialog(ming.page), mingsAgent), 'in the dialog')
    await shareDialog(ming.page).getByRole('button', { name: '關閉' }).click()
    await onlyReads(await reachOf(ming.page, mingsAgent), 'in the settings')
    await agentRow(ming.page, mingsAgent).getByText('你在這裡只能檢視').waitFor()
    await closeSettings(ming.page)
    await setRole('use')
  })

  await step('AI 夥伴能不能用終端機和瀏覽器，只有擁有者看得到、能切，切了就存下來', async () => {
    const switches = (page: Page) => shareDialog(page).getByRole('switch', { name: /^AI 夥伴可以使用/ })
    const allowed = async () =>
      JSON.stringify(JSON.parse((await call(ann.page, 'members.list', { projectId })).body).value.agentTools)
    await ming.page.goto(projectUrl)
    await openShare(ming.page)
    assert((await switches(ming.page).count()) === 0, 'a member sees the owner’s switches')
    await shareDialog(ming.page).getByRole('button', { name: '關閉' }).click()

    await ann.page.goto(projectUrl)
    await openShare(ann.page)
    await switches(ann.page).first().waitFor()
    assert((await switches(ann.page).count()) === 2, 'not two switches')
    assert((await allowed()) === '{"terminal":true,"browser":true}', `a new project has ${await allowed()}`)
    for (const tool of ['終端機', '瀏覽器']) {
      const one = shareDialog(ann.page).getByRole('switch', { name: new RegExp(`^AI 夥伴可以使用${tool}`) })
      await one.click()
      await ann.page.getByText(`AI 夥伴現在不能使用${tool}`).first().waitFor()
    }
    assert((await allowed()) === '{"terminal":false,"browser":false}', `after turning off: ${await allowed()}`)
    await dismissToasts(ann.page)
    await switches(ann.page).last().scrollIntoViewIfNeeded()
    await shot(ann.page, 'agent-tools')
    await ann.page.emulateMedia({ colorScheme: 'dark' })
    await shot(ann.page, 'agent-tools-dark')
    await ann.page.emulateMedia({ colorScheme: 'light' })
    const phone = await open(browser, { mobile: true })
    await phone.page.context().addCookies(await ann.page.context().cookies())
    await phone.page.goto(projectUrl)
    await openShare(phone.page)
    await switches(phone.page).last().scrollIntoViewIfNeeded()
    await checkNoOverflow(phone.page, '.share')
    await shot(phone.page, 'agent-tools-mobile')
    await phone.close()
    for (const tool of ['終端機', '瀏覽器']) {
      await shareDialog(ann.page)
        .getByRole('switch', { name: new RegExp(`^AI 夥伴可以使用${tool}`) })
        .click()
      await ann.page.getByText(`AI 夥伴現在可以使用${tool}`).first().waitFor()
    }
    assert((await allowed()) === '{"terminal":true,"browser":true}', `after turning on again: ${await allowed()}`)
    await dismissToasts(ann.page)
    await shareDialog(ann.page).getByRole('button', { name: '關閉' }).click()
  })

  await step('小安改成「私人」，小明的 AI 夥伴馬上看不到；小明看得到原因，側邊欄有鎖頭', async () => {
    await setAccess('私人', 'AI 夥伴現在看不到這個專案')
    await shareDialog(ann.page)
      .getByRole('switch', { name: /成員可以帶自己/ })
      .scrollIntoViewIfNeeded()
    await shot(ann.page, 'share-private')
    await shareDialog(ann.page).getByRole('button', { name: '關閉' }).click()
    assert(!(await mingSees()), 'it is gone for his agent')
    await ann.page.getByRole('treeitem', { name: `${PROJECT}，AI 夥伴看不到` }).waitFor()
    await shot(ann.page, 'private-lock')
    await ming.page.goto(projectUrl)
    await openShare(ming.page)
    await shareDialog(ming.page).getByText('擁有者設成「私人」，比較嚴的算數。').waitFor()
    const his = oneAgent(shareDialog(ming.page), mingsAgent)
    assert((await his.inputValue()) === 'private' && (await his.isDisabled()), 'nothing to pick for his agent')
    await shareDialog(ming.page).getByRole('button', { name: '關閉' }).click()
  })

  await step('從側邊欄的「專案設定」改回「可以寫入」', async () => {
    await ann.page.getByRole('treeitem', { name: `${PROJECT}，AI 夥伴看不到` }).click({ button: 'right' })
    await ann.page.getByRole('menuitem', { name: '專案設定…' }).click()
    await shareDialog(ann.page).getByRole('navigation').getByRole('button', { name: '成員與 AI 夥伴' }).click()
    const choices = shareDialog(ann.page).getByRole('radio')
    await choices.first().waitFor()
    assert(await shareDialog(ann.page).getByRole('radio', { name: /^私人/ }).isChecked(), '私人 is marked')
    await shareDialog(ann.page)
      .getByRole('radio', { name: /^可以寫入/ })
      .click()
    await ann.page.getByText('AI 夥伴現在可以寫入').first().waitFor()
    await dismissToasts(ann.page)
    await shareDialog(ann.page).getByRole('button', { name: '關閉' }).click()
    await ann.page.getByRole('treeitem', { name: PROJECT, exact: true }).waitFor()
    assert(await mingSees(), 'his agent sees it again')
    await mingMcp.close()
  })

  await step('小安建立 AI 夥伴，發 token', async () => {
    await createAgent(ann.page, AGENT)
    await issueToken(ann.page, AGENT, { name: '筆電上的 Claude', days: 30 })
    const issued = agentRow(ann.page, AGENT).getByRole('region', { name: `新的 token：${AGENT}` })
    await issued.waitFor()
    token = await issued.getByRole('textbox', { name: 'Token' }).inputValue()
    mcpUrl = await issued.getByRole('textbox', { name: 'MCP 網址' }).inputValue()
    assert(mcpUrl === `${BASE}/mcp`, `MCP address from the public URL: ${mcpUrl}`)
    assert(token.length >= 32, 'a token')
    const header = await issued.getByRole('textbox', { name: '標頭' }).inputValue()
    assert(header === `Authorization: Bearer ${token}`, 'the header carries the token')
    await issued.getByRole('button', { name: '複製設定' }).click()
    await issued.getByRole('status').filter({ hasText: '已複製' }).first().waitFor()
    const pasted = JSON.parse(await ann.page.evaluate(() => navigator.clipboard.readText()))
    assert(pasted.mcpServers.aina.url === mcpUrl, 'copied config has the URL')
    assert(pasted.mcpServers.aina.headers.Authorization === `Bearer ${token}`, 'copied config has the header')
    await dismissToasts(ann.page)
    const bad = await checkIconsOpaque(ann.page)
    assert(bad.length === 0, bad.join('; '))
    await issued.scrollIntoViewIfNeeded()
    await shot(ann.page, 'agents-issued')
  })

  await step('MCP 客戶端用 token 列出工具、讀樹、帶理由新增節點', async () => {
    mcp = await connect(mcpUrl, token)
    const { tools } = await mcp.listTools()
    const names = tools.map((t) => t.name).sort()
    logMcp('listTools', names)
    for (const need of ['get_project', 'create_node', 'list_projects', 'list_changes']) {
      assert(names.includes(need), `tool ${need} listed`)
    }
    for (const forbidden of ['members.add', 'agents.issue_token', 'members.set_agent_access']) {
      assert(!names.includes(forbidden), `${forbidden} is not offered to agents`)
    }
    const listed = await tool(mcp, 'list_projects', {})
    assert(JSON.stringify(listed.outcome).includes(PROJECT), 'the project is listed')
    const read = await tool(mcp, 'get_project', { projectId })
    assert(!read.isError, 'read the tree')
    const titles = read.outcome.value.tree.map((n: { title: string }) => n.title)
    assert(titles.includes('行程') && titles.includes('私人筆記'), `tree: ${titles}`)
    const changes = await tool(mcp, 'list_changes', { projectId })
    assert(!changes.isError, 'the agent reads the log')
    const seen = JSON.stringify(changes.outcome)
    for (const secret of ['"ming"', 'member_set', 'agent_access', '小明的助理']) {
      assert(!seen.includes(secret), `the agent's log has no membership event: found ${secret}`)
    }
    const made = await tool(mcp, 'create_node', {
      projectId,
      basis: read.outcome.value.basis,
      parentId: null,
      kind: 'doc',
      title: 'AI 夥伴整理的清單',
      reason: '把行程拆成待辦清單，方便出發前檢查',
      model: 'claude-test',
    })
    assert(!made.isError, `created over MCP: ${JSON.stringify(made.outcome)}`)
  })

  await step('瀏覽器看得到新節點，修改紀錄寫著哪個 AI 夥伴（誰的）和理由', async () => {
    await ann.page.goto(projectUrl)
    await ann.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
    await ann.page.getByRole('link', { name: 'AI 夥伴整理的清單' }).first().waitFor()
    await ann.page
      .locator('.titlebar')
      .getByRole('button', { name: /的動作$/ })
      .click()
    await ann.page.getByRole('menuitem', { name: '修改紀錄' }).click()
    const change = ann.page.locator('.change').filter({ hasText: 'AI 夥伴整理的清單' }).first()
    await change.getByText(`${AGENT}，你的 AI 夥伴`).waitFor()
    await change.getByText('它說：「把行程拆成待辦清單，方便出發前檢查」').waitFor()
    await change.scrollIntoViewIfNeeded()
    await shot(ann.page, 'changes-agent')
    await ann.page
      .getByRole('dialog', { name: /^修改紀錄/ })
      .getByRole('button', { name: '關閉' })
      .click()
  })

  await step('AI 夥伴的權限只在專案設定：頁面上沒有開關', async () => {
    await ann.page.getByRole('link', { name: '私人筆記' }).first().click()
    await ann.page.getByRole('heading', { name: '私人筆記', level: 1 }).waitFor()
    await ann.page.getByRole('button', { name: '詳細資訊', exact: true }).click()
    const details = ann.page.locator('#node-details')
    await details.getByText('類型').waitFor()
    assert(
      (await details
        .locator('dl')
        .getByText(/AI 夥伴/)
        .count()) === 0,
      'no agent setting on a page',
    )
    const bad = await checkIconsOpaque(ann.page)
    assert(bad.length === 0, bad.join('; '))
  })

  await step('分享視窗和設定頁改的是同一個 AI 夥伴的同一個值', async () => {
    await ann.page.goto(projectUrl)
    await openShare(ann.page)
    const inShare = oneAgent(shareDialog(ann.page), AGENT)
    assert((await inShare.inputValue()) === 'write', 'can edit to start with')
    await inShare.selectOption('read')
    await ann.page.getByText(saved).first().waitFor()
    await dismissToasts(ann.page)
    await shareDialog(ann.page).getByRole('button', { name: '關閉' }).click()

    const inSettings = await reachOf(ann.page)
    assert((await inSettings.inputValue()) === 'read', 'settings shows what the dialog set')
    await inSettings.selectOption('write')
    await ann.page.getByText(saved).first().waitFor()
    await dismissToasts(ann.page)
    await closeSettings(ann.page)
    await ann.page.goto(projectUrl)
    await openShare(ann.page)
    await until(async () => (await inShare.inputValue()) === 'write', 'the dialog follows the settings')
  })

  await step('「所有 AI 夥伴」是只讀時，兩邊都不能選「可以寫入」，顯示實際拿到的', async () => {
    const dialog = shareDialog(ann.page)
    const inShare = oneAgent(dialog, AGENT)
    await dialog.getByRole('radio', { name: /^只讀/ }).click()
    await ann.page.getByText('AI 夥伴現在只能讀').first().waitFor()
    await until(async () => (await inShare.inputValue()) === 'read', 'shows read')
    assert(await inShare.locator('option[value="write"]').isDisabled(), 'no write in the dialog')
    assert(await inShare.locator('option[value="private"]').isEnabled(), 'it can still be kept out')
    await dismissToasts(ann.page)
    let bad = await checkIconsOpaque(ann.page)
    assert(bad.length === 0, bad.join('; '))
    await shot(ann.page, 'share-one-agent')
    await dialog.getByRole('button', { name: '關閉' }).click()

    const inSettings = await reachOf(ann.page)
    assert((await inSettings.inputValue()) === 'read', 'shows read in the settings')
    assert(await inSettings.locator('option[value="write"]').isDisabled(), 'no write in the settings')
    await agentRow(ann.page, AGENT).getByText('所有 AI 夥伴設成只讀').waitFor()
    await inSettings.scrollIntoViewIfNeeded()
    bad = await checkIconsOpaque(ann.page)
    assert(bad.length === 0, bad.join('; '))
    await shot(ann.page, 'agents-one-project')

    const phone = await open(browser, { mobile: true })
    try {
      await phone.page.context().addCookies(await ann.page.context().cookies())
      await phone.page.goto(projectUrl)
      await phone.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
      await openShare(phone.page)
      const small = oneAgent(shareDialog(phone.page), AGENT)
      // A dialog is a little smaller while it comes in.
      await until(async () => ((await small.boundingBox())?.height ?? 0) >= 44, 'tall enough to touch')
      await checkNoOverflow(phone.page, '.share')
      await dismissToasts(phone.page)
      await shot(phone.page, 'share-one-agent-mobile')
      await shareDialog(phone.page).getByRole('button', { name: '關閉' }).click()
      const there = await reachOf(phone.page)
      await until(async () => ((await there.boundingBox())?.height ?? 0) >= 44, 'tall enough to touch in the settings')
      await dismissToasts(phone.page)
      await there.scrollIntoViewIfNeeded()
      await checkNoOverflow(phone.page, '.settings-body')
      await shot(phone.page, 'agents-one-project-mobile')
    } finally {
      await phone.close()
    }
    await closeSettings(ann.page)
    await ann.page.goto(projectUrl)
    await openShare(ann.page)
    await dialog.getByRole('radio', { name: /^可以寫入/ }).click()
    await ann.page.getByText('AI 夥伴現在可以寫入').first().waitFor()
    await until(async () => (await inShare.inputValue()) === 'write', 'what was chosen for it holds again')
    await dismissToasts(ann.page)
  })

  await step('Token 列表顯示最近使用和來源，作廢後 MCP 下一個呼叫失敗', async () => {
    await ann.page.goto(`${BASE}/agents`)
    const section = agentRow(ann.page, AGENT)
    await openAgent(ann.page, AGENT)
    const tokens = section.getByRole('list', { name: `${AGENT}：Token` })
    const row = tokens.getByRole('listitem').filter({ hasText: '筆電上的 Claude' })
    await row.getByText(/最近使用：.*MCP · .*aina-verify/).waitFor()
    await row.scrollIntoViewIfNeeded()
    await shot(ann.page, 'agents-tokens')
    await row.getByRole('button', { name: '作廢 token「筆電上的 Claude」' }).click()
    await ann.page.getByText('已作廢 token，下一個請求就失效').first().waitFor()
    await row.waitFor({ state: 'detached' })
    assert(mcp, 'connected')
    let refused = ''
    try {
      await mcp.listTools()
    } catch (e) {
      refused = (e as Error).message
    }
    logMcp('listTools after revoking', refused || 'no error')
    assert(refused, 'a revoked token is refused')
    let reconnect = ''
    try {
      await connect(mcpUrl, token)
    } catch (e) {
      reconnect = (e as Error).message
    }
    logMcp('connect again after revoking', reconnect || 'no error')
    assert(reconnect, 'a revoked token cannot reconnect')
  })

  await step('小安移除小明，小明下一個動作就看不到專案', async () => {
    await ann.page.goto(projectUrl)
    await openShare(ann.page)
    const dialog = shareDialog(ann.page)
    await pickMore(ann.page, MING.displayName, '移除')
    await ann.page.getByText(`已把${MING.displayName}移出專案`).first().waitFor()
    assert(
      (await dialog.getByRole('list', { name: '成員' }).getByText(MING.displayName).count()) === 0,
      '小明 is no longer listed',
    )
    await dialog.getByRole('button', { name: '關閉' }).click()
    const r = await call(ming.page, 'projects.get', { projectId })
    const ghost = await call(ming.page, 'projects.get', { projectId: 'prj_00000000000000000000000000' })
    assert(r.status === 404 && r.status === ghost.status, `removed answers not found: ${r.status} ${r.body}`)
    assert(r.body === ghost.body, `same bytes as a project that does not exist: ${r.body} / ${ghost.body}`)
    await ming.page.goto(BASE)
    await signedIn(ming.page)
    await ming.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor({ state: 'detached' })
    assert(
      (await ming.page.getByRole('navigation', { name: '側邊欄' }).getByText(PROJECT).count()) === 0,
      'gone from the sidebar',
    )
    await shot(ming.page, 'ming-removed')
  })

  await step('手機深色：分享視窗和 AI 夥伴頁', async () => {
    const phone = await open(browser, { scheme: 'dark', mobile: true })
    try {
      await phone.page.context().addCookies(await ann.page.context().cookies())
      await phone.page.goto(projectUrl)
      await phone.page.getByRole('heading', { name: PROJECT, level: 1 }).waitFor()
      await openShare(phone.page)
      await checkNoOverflow(phone.page, '.share')
      let bad = await checkIconsOpaque(phone.page)
      assert(bad.length === 0, bad.join('; '))
      await shot(phone.page, 'share-mobile-dark')
      await shareDialog(phone.page).getByRole('button', { name: '關閉' }).click()
      await phone.page.goto(`${BASE}/agents`)
      const section = agentRow(phone.page, AGENT)
      await issueToken(phone.page, AGENT, { name: '手機' })
      await section.getByRole('textbox', { name: 'Token', exact: true }).waitFor()
      await checkNoOverflow(phone.page, '.settings-body')
      bad = await checkIconsOpaque(phone.page)
      assert(bad.length === 0, bad.join('; '))
      await dismissToasts(phone.page)
      await section.getByRole('textbox', { name: 'MCP 網址' }).scrollIntoViewIfNeeded()
      await shot(phone.page, 'agents-mobile-dark')
    } finally {
      await phone.close()
    }
  })

  await ann.close()
  await ming.close()
  await browser.close()

  const okCount = steps.filter((s) => s.ok).length
  console.log(
    `\nmembers: ${okCount}/${steps.length} steps, ${consoleErrors.length} console errors, ${expectedHttp} expected 401/404 responses`,
  )
  for (const s of steps) console.log(`  ${s.ok ? 'PASS' : 'FAIL'} ${s.step}${s.detail ? ` (${s.detail})` : ''}`)
  for (const e of consoleErrors) console.log(`  CONSOLE ${e}`)
  console.log(`  MCP log: ${MCP_LOG}`)
  if (okCount !== steps.length || consoleErrors.length) failed = true

  mkdirSync(ASSETS, { recursive: true })
  for (const [from, to] of Object.entries(PUBLISH)) {
    const src = join(OUT, `${from}.png`)
    try {
      statSync(src)
    } catch {
      console.log(`  ASSET missing ${from}.png`)
      failed = true
      continue
    }
    const dest = join(ASSETS, `${to}.png`)
    copyFileSync(src, dest)
    const kb = statSync(dest).size / 1024
    if (kb > 200) {
      console.log(`  ASSET ${to}.png is ${kb.toFixed(0)} KB, over the 200 KB limit`)
      failed = true
    }
  }
} finally {
  server.proc.kill()
  rmSync(dataDir, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
